import { useEffect, useMemo, useState } from 'react'
import type { Category, Course, PlanBlock, ScheduleRule, Settings, Task } from '@shared/types'
import { dateKey, dayOf, dayRange, hhmm, shiftDay } from '@shared/time'
import type { Mutate } from '../ui'
import { BlockDialog, type BlockDraft } from './BlockDialog'
import { CourseDialog, FixedScheduleDialog } from './ScheduleDialog'
import { weeksToText } from './ImportDialog'
import './ScheduleView.css'

const WD_SHORT = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const WD_CHAR = '日一二三四五六'

interface Props {
  settings: Settings
  categories: Category[]
  version: number
  mutate: Mutate
  onJumpToDay: (day: string) => void
  onOpenImport: () => void
  notify: (text: string, error?: boolean) => void
}

function monthOf(day: string): string {
  return day.slice(0, 7)
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** 生成 6 行 × 7 列（周一至周日）的月历日期网格 */
function monthGrid(ym: string): string[] {
  const [y, m] = ym.split('-').map(Number)
  const first = new Date(y, m - 1, 1)
  const offset = (first.getDay() + 6) % 7
  const start = dateKey(new Date(y, m - 1, 1 - offset))
  return Array.from({ length: 42 }, (_, i) => shiftDay(start, i))
}

function formatRuleFreq(rule: ScheduleRule): string {
  if (rule.freq === 'daily') return '每天'
  return `每${rule.weekdays.map((w) => WD_SHORT[w - 1]).join('、')}`
}

export function ScheduleView({ settings, categories, version, mutate, onJumpToDay, onOpenImport, notify }: Props) {
  const today = dayOf(new Date(), settings.dayStartHour)
  const [tab, setTab] = useState<'calendar' | 'rules'>('calendar')
  const [month, setMonth] = useState(() => monthOf(today))
  const [selectedDay, setSelectedDay] = useState(today)
  const [blocks, setBlocks] = useState<PlanBlock[]>([])
  const [upcomingBlocks, setUpcomingBlocks] = useState<PlanBlock[]>([])
  const [showUpcomingCourses, setShowUpcomingCourses] = useState(false)
  const [rules, setRules] = useState<ScheduleRule[]>([])
  const [courses, setCourses] = useState<Course[]>([])
  const [tasks, setTasks] = useState<Task[]>([])

  const [newFixedDay, setNewFixedDay] = useState<string | null>(null)
  const [editingRule, setEditingRule] = useState<ScheduleRule | null>(null)
  const [courseModal, setCourseModal] = useState<false | 'new' | Course>(false)
  const [blockDraft, setBlockDraft] = useState<BlockDraft | null>(null)

  const grid = useMemo(() => monthGrid(month), [month])
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])

  useEffect(() => {
    const gridFrom = dayRange(grid[0], settings.dayStartHour).start.toISOString()
    const gridTo = dayRange(grid[grid.length - 1], settings.dayStartHour).end.toISOString()
    const upFrom = dayRange(today, settings.dayStartHour).start.toISOString()
    const upTo = dayRange(shiftDay(today, 60), settings.dayStartHour).end.toISOString()
    Promise.all([
      window.api.plan.list(gridFrom, gridTo),
      window.api.plan.list(upFrom, upTo),
      window.api.scheduleRules.list(),
      window.api.courses.list(),
      window.api.tasks.list({ status: ['inbox', 'active'] })
    ]).then(([b, up, r, c, t]) => {
      setBlocks(b)
      setUpcomingBlocks(up)
      setRules(r)
      setCourses(c)
      setTasks(t)
    })
  }, [grid, today, settings.dayStartHour, version])

  const blocksByDay = useMemo(() => {
    const map = new Map<string, PlanBlock[]>()
    for (const b of blocks) {
      const k = dayOf(new Date(b.startAt), settings.dayStartHour)
      const list = map.get(k)
      if (list) list.push(b)
      else map.set(k, [b])
    }
    return map
  }, [blocks, settings.dayStartHour])

  const selectedBlocks = blocksByDay.get(selectedDay) ?? []

  const upcomingFixed = useMemo(() => {
    const nowIso = new Date().toISOString()
    return upcomingBlocks
      .filter((b) => (b.fixed || b.courseId) && b.endAt > nowIso && (showUpcomingCourses || !b.courseId))
      .slice(0, 30)
  }, [upcomingBlocks, showUpcomingCourses])

  const openBlockEdit = (b: PlanBlock) =>
    setBlockDraft({
      kind: 'plan',
      id: b.id,
      taskId: b.taskId,
      title: b.title,
      categoryId: b.categoryId,
      startAt: b.startAt,
      endAt: b.endAt,
      location: b.location,
      fixed: b.fixed,
      remind: b.remind,
      courseId: b.courseId,
      ruleId: b.ruleId
    })

  const openNewPlanOnDay = (day: string) => {
    const [y, mo, d] = day.split('-').map(Number)
    const start = new Date(y, mo - 1, d, 14, 0, 0, 0)
    const end = new Date(y, mo - 1, d, 15, 0, 0, 0)
    setBlockDraft({ kind: 'plan', startAt: start.toISOString(), endAt: end.toISOString() })
  }

  const removeRule = async (r: ScheduleRule) => {
    if (!confirm(`删除重复日程「${r.title}」及其生成的全部安排？`)) return
    const res = await mutate(() => window.api.scheduleRules.remove(r.id))
    if (res) notify(`已删除重复日程及 ${res.blocks} 次安排`)
  }

  const removeCourse = async (c: Course) => {
    if (!confirm(`删除课程「${c.name}」及其生成的全部上课时段？`)) return
    const res = await mutate(() => window.api.courses.remove(c.id))
    if (res) notify(`已删除课程「${c.name}」及 ${res.blocks} 次上课`)
  }

  const [ymYear, ymMonth] = month.split('-')
  const selectedWeekday = WD_CHAR[new Date(`${selectedDay}T12:00`).getDay()]
  const defaultTermStart = courses[0]?.termStart

  return (
    <div className="schedule-page">
      <header className="page-head">
        <div className="day-nav">
          <h1>
            日程
            <span className="sub">远期固定安排、重复日程与课表</span>
          </h1>
          <div className="segmented compact-seg" role="tablist" aria-label="日程视图">
            <button type="button" role="tab" aria-selected={tab === 'calendar'} className={tab === 'calendar' ? 'on' : ''} onClick={() => setTab('calendar')}>
              月历总览
            </button>
            <button type="button" role="tab" aria-selected={tab === 'rules'} className={tab === 'rules' ? 'on' : ''} onClick={() => setTab('rules')}>
              重复与课表 ({rules.length + courses.length})
            </button>
          </div>
        </div>
        <div className="schedule-actions">
          <button onClick={() => setNewFixedDay(selectedDay)}>+ 新建日程</button>
          <button className="secondary" onClick={() => setCourseModal('new')}>
            + 手动加课
          </button>
          <button className="secondary" onClick={onOpenImport}>
            AI 导入课表
          </button>
        </div>
      </header>

      {tab === 'calendar' ? (
        <div className="schedule-body">
          <section className="cal-main" aria-label="月历">
            <div className="cal-toolbar">
              <button className="secondary icon" aria-label="上个月" onClick={() => setMonth(shiftMonth(month, -1))}>
                ‹
              </button>
              <strong className="cal-month-title">
                {ymYear} 年 {Number(ymMonth)} 月
              </strong>
              <button className="secondary icon" aria-label="下个月" onClick={() => setMonth(shiftMonth(month, 1))}>
                ›
              </button>
              <input
                type="month"
                className="cal-month-jump"
                aria-label="跳转到指定月份"
                value={month}
                onChange={(e) => {
                  if (!e.target.value) return
                  setMonth(e.target.value)
                  setSelectedDay(`${e.target.value}-01`)
                }}
              />
              {month !== monthOf(today) && (
                <button
                  className="secondary"
                  onClick={() => {
                    setMonth(monthOf(today))
                    setSelectedDay(today)
                  }}
                >
                  回到本月
                </button>
              )}
              <span className="spacer" />
              <span className="muted">单击选中日期，双击新建日程</span>
            </div>

            <div className="cal-weekdays" aria-hidden>
              {WD_SHORT.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>

            <div className="cal-grid">
              {grid.map((d) => {
                const inMonth = monthOf(d) === month
                const isToday = d === today
                const isSelected = d === selectedDay
                const list = blocksByDay.get(d) ?? []
                return (
                  <div
                    key={d}
                    role="button"
                    tabIndex={0}
                    className={`cal-cell ${inMonth ? '' : 'is-out'} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => {
                      setSelectedDay(d)
                      if (!inMonth) setMonth(monthOf(d))
                    }}
                    onDoubleClick={() => {
                      setSelectedDay(d)
                      setNewFixedDay(d)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedDay(d)
                      }
                    }}
                  >
                    <div className="cal-day-num">
                      <span>{Number(d.slice(8))}</span>
                      {isToday && <span className="cal-today-tag">今</span>}
                    </div>
                    <div className="cal-events">
                      {list.slice(0, 3).map((b) => {
                        const c = b.categoryId ? catById.get(b.categoryId) : undefined
                        const isFixed = Boolean(b.fixed || b.courseId)
                        return (
                          <div
                            key={b.id}
                            className={`cal-pill ${isFixed ? 'is-fixed' : ''}`}
                            style={{ ['--c' as string]: c?.color ?? 'var(--accent)' }}
                            title={`${hhmm(b.startAt)}–${hhmm(b.endAt)} ${b.title}${b.location ? ` · ${b.location}` : ''}`}
                          >
                            <span className="cal-pill-time">{hhmm(b.startAt)}</span>
                            <span className="cal-pill-title">{b.title}</span>
                          </div>
                        )
                      })}
                      {list.length > 3 && <div className="cal-more">+{list.length - 3} 项</div>}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          <aside className="cal-side" aria-label="当日与近期日程">
            <div className="cal-side-sec">
              <div className="head-row">
                <h2>
                  {selectedDay === today ? '今天' : `${Number(selectedDay.slice(5, 7))}月${Number(selectedDay.slice(8))}日`}
                  <span className="muted"> 周{selectedWeekday}</span>
                </h2>
                <button className="link" onClick={() => onJumpToDay(selectedDay)}>
                  看时间轴 →
                </button>
              </div>
              <div className="cal-side-btns">
                <button className="secondary" onClick={() => setNewFixedDay(selectedDay)}>
                  + 固定日程
                </button>
                <button className="secondary" onClick={() => openNewPlanOnDay(selectedDay)}>
                  + 排待办/计划
                </button>
              </div>

              {selectedBlocks.length === 0 ? (
                <p className="muted cal-empty">这一天还没有安排。</p>
              ) : (
                <ul className="agenda-list">
                  {selectedBlocks.map((b) => {
                    const c = b.categoryId ? catById.get(b.categoryId) : undefined
                    const isFixed = Boolean(b.fixed || b.courseId)
                    const tag = b.courseId ? '课程' : b.ruleId ? '重复' : isFixed ? '固定' : b.taskId ? '任务' : '保留'
                    return (
                      <li key={b.id}>
                        <button className="agenda-item" style={{ ['--c' as string]: c?.color ?? 'var(--faint)' }} onClick={() => openBlockEdit(b)}>
                          <div className="agenda-top">
                            <span className="agenda-time">
                              {hhmm(b.startAt)}–{hhmm(b.endAt)}
                            </span>
                            <span className="badge">{tag}</span>
                            {isFixed && b.remind && (
                              <span className="muted" title="到点提醒">
                                🔔
                              </span>
                            )}
                          </div>
                          <div className="agenda-title">{b.title}</div>
                          {b.location && <div className="muted">{b.location}</div>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            <div className="cal-side-sec">
              <div className="head-row">
                <h2>未来 60 天固定日程</h2>
                <label className="check small">
                  <input type="checkbox" checked={showUpcomingCourses} onChange={(e) => setShowUpcomingCourses(e.target.checked)} />
                  含课表
                </label>
              </div>
              {upcomingFixed.length === 0 ? (
                <p className="muted cal-empty">未来 60 天内没有固定日程。</p>
              ) : (
                <ul className="agenda-list">
                  {upcomingFixed.map((b) => {
                    const d = dayOf(new Date(b.startAt), settings.dayStartHour)
                    const c = b.categoryId ? catById.get(b.categoryId) : undefined
                    const wd = WD_CHAR[new Date(`${d}T12:00`).getDay()]
                    return (
                      <li key={b.id}>
                        <button
                          className="agenda-item"
                          style={{ ['--c' as string]: c?.color ?? 'var(--faint)' }}
                          onClick={() => {
                            setSelectedDay(d)
                            setMonth(monthOf(d))
                          }}
                        >
                          <div className="agenda-top">
                            <span className="agenda-time">
                              {d.slice(5)} 周{wd} {hhmm(b.startAt)}–{hhmm(b.endAt)}
                            </span>
                            {b.remind && <span className="muted">🔔</span>}
                          </div>
                          <div className="agenda-title">{b.title}</div>
                          {b.location && <div className="muted">{b.location}</div>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </aside>
        </div>
      ) : (
        <div className="rules-body">
          <section className="rules-section">
            <div className="head-row">
              <div>
                <h2>重复固定日程</h2>
                <p className="muted">按天或按周自动展开的固定安排（如每周例会、固定锻炼）。修改或删除会同步更新所有生成的时段。</p>
              </div>
              <button className="secondary" onClick={() => setNewFixedDay(today)}>
                + 新建重复日程
              </button>
            </div>
            {rules.length === 0 ? (
              <p className="empty">还没有重复固定日程。</p>
            ) : (
              <ul className="rule-cards">
                {rules.map((r) => {
                  const c = r.categoryId ? catById.get(r.categoryId) : undefined
                  return (
                    <li key={r.id} className="rule-card" style={{ ['--c' as string]: c?.color ?? 'var(--accent)' }}>
                      <div className="rule-card-main">
                        <div className="rule-card-title">
                          <strong>{r.title}</strong>
                          {c && (
                            <span className="chip" style={{ borderColor: c.color, color: c.color }}>
                              {c.name}
                            </span>
                          )}
                          {r.remind && <span className="badge">🔔 到点提醒</span>}
                        </div>
                        <div className="muted">
                          {formatRuleFreq(r)} · {r.startClock}–{r.endClock} · {r.startDate} 至 {r.endDate}
                          {r.location ? ` · ${r.location}` : ''}
                        </div>
                      </div>
                      <div className="rule-card-actions">
                        <button className="secondary" onClick={() => setEditingRule(r)}>
                          编辑
                        </button>
                        <button className="link cat-del" onClick={() => removeRule(r)}>
                          删除
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section className="rules-section">
            <div className="head-row">
              <div>
                <h2>课程表</h2>
                <p className="muted">可手动逐门维护，也可以用 AI 批量导入截图、PDF 或 Excel 课表。</p>
              </div>
              <div className="schedule-actions">
                <button className="secondary" onClick={() => setCourseModal('new')}>
                  + 手动加课
                </button>
                <button className="secondary" onClick={onOpenImport}>
                  AI 导入课表
                </button>
              </div>
            </div>
            {courses.length === 0 ? (
              <p className="empty">还没有课程。点右上角「手动加课」或「AI 导入课表」。</p>
            ) : (
              <ul className="rule-cards">
                {courses.map((c) => (
                  <li key={c.id} className="rule-card" style={{ ['--c' as string]: '#4a3aa7' }}>
                    <div className="rule-card-main">
                      <div className="rule-card-title">
                        <strong>{c.name}</strong>
                        {c.teacher && <span className="muted">{c.teacher}</span>}
                        {c.remind && <span className="badge">🔔 上课提醒</span>}
                      </div>
                      <div className="muted">
                        第 1 周起 {c.termStart}
                        {c.location ? ` · 默认地点 ${c.location}` : ''}
                      </div>
                      <ul className="course-meetings">
                        {c.meetings.map((m, i) => (
                          <li key={i}>
                            {WD_SHORT[m.weekday - 1]} {m.start}–{m.end} · 第 {weeksToText(m.weeks)} 周
                            {m.location ? ` · ${m.location}` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="rule-card-actions">
                      <button className="secondary" onClick={() => setCourseModal(c)}>
                        编辑
                      </button>
                      <button className="link cat-del" onClick={() => removeCourse(c)}>
                        删除
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {newFixedDay && (
        <FixedScheduleDialog
          initialDate={newFixedDay}
          categories={categories}
          mutate={mutate}
          onClose={() => setNewFixedDay(null)}
          onDone={(msg) => {
            setNewFixedDay(null)
            notify(msg)
          }}
        />
      )}

      {editingRule && (
        <FixedScheduleDialog
          initialDate={editingRule.startDate}
          rule={editingRule}
          categories={categories}
          mutate={mutate}
          onClose={() => setEditingRule(null)}
          onDone={(msg) => {
            setEditingRule(null)
            notify(msg)
          }}
        />
      )}

      {courseModal && (
        <CourseDialog
          course={courseModal === 'new' ? undefined : courseModal}
          defaultTermStart={defaultTermStart}
          mutate={mutate}
          onClose={() => setCourseModal(false)}
          onDone={(msg) => {
            setCourseModal(false)
            notify(msg)
          }}
        />
      )}

      {blockDraft && (
        <BlockDialog draft={blockDraft} tasks={tasks} categories={categories} mutate={mutate} onClose={() => setBlockDraft(null)} />
      )}
    </div>
  )
}
