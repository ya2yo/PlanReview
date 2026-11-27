import { useState } from 'react'
import type { Category, Course, CourseMeeting, ScheduleFreq, ScheduleRule } from '@shared/types'
import { calendarMonday, localCalendarKey, parseCalendarDate } from '@shared/calendarDate'
import { combineDateClock } from '@shared/plan'
import { shiftDay } from '@shared/time'
import { Dialog, type Mutate } from '../ui'
import { CategorySelect } from './TaskDetail'
import { textToWeeks, weeksToText } from './ImportDialog'
import './ScheduleDialog.css'

const WEEKDAYS = [
  { value: 1, short: '一', label: '周一' },
  { value: 2, short: '二', label: '周二' },
  { value: 3, short: '三', label: '周三' },
  { value: 4, short: '四', label: '周四' },
  { value: 5, short: '五', label: '周五' },
  { value: 6, short: '六', label: '周六' },
  { value: 7, short: '日', label: '周日' }
]

function weekdayOf(day: string): number {
  const d = parseCalendarDate(day)
  if (!d) return 1
  return ((d.getUTCDay() + 6) % 7) + 1
}

export function FixedScheduleDialog({
  initialDate,
  rule,
  categories,
  mutate,
  onDone,
  onClose
}: {
  initialDate: string
  /** 传入则编辑该重复规则 */
  rule?: ScheduleRule
  categories: Category[]
  mutate: Mutate
  onDone: (msg: string) => void
  onClose: () => void
}) {
  const [mode, setMode] = useState<'single' | 'repeat'>(rule ? 'repeat' : 'single')
  const [title, setTitle] = useState(rule?.title ?? '')
  const [categoryId, setCategoryId] = useState<string | null>(rule?.categoryId ?? null)
  const [location, setLocation] = useState(rule?.location ?? '')
  const [date, setDate] = useState(rule?.startDate ?? initialDate)
  const [startClock, setStartClock] = useState(rule?.startClock ?? '14:00')
  const [endClock, setEndClock] = useState(rule?.endClock ?? '15:00')
  const [remind, setRemind] = useState(rule ? rule.remind : true)

  const [freq, setFreq] = useState<ScheduleFreq>(rule?.freq ?? 'weekly')
  const [weekdays, setWeekdays] = useState<number[]>(rule?.weekdays.length ? rule.weekdays : [weekdayOf(initialDate)])
  const [startDate, setStartDate] = useState(rule?.startDate ?? initialDate)
  const [endDate, setEndDate] = useState(rule?.endDate ?? shiftDay(initialDate, 90))
  const [error, setError] = useState<string | null>(null)

  const toggleWeekday = (wd: number) =>
    setWeekdays((list) => (list.includes(wd) ? list.filter((x) => x !== wd) : [...list, wd].sort((a, b) => a - b)))

  const save = async () => {
    setError(null)
    if (!title.trim()) {
      setError('请填写日程名称')
      return
    }
    if (mode === 'single') {
      const s = combineDateClock(date, startClock)
      let e = combineDateClock(date, endClock)
      if (e <= s) e = new Date(e.getTime() + 86_400_000)
      const ok = await mutate(() =>
        window.api.plan.create({
          taskId: null,
          title: title.trim(),
          categoryId,
          location: location.trim(),
          startAt: s.toISOString(),
          endAt: e.toISOString(),
          fixed: true,
          remind
        })
      )
      if (ok) onDone(`已添加固定日程「${title.trim()}」`)
      return
    }
    if (freq === 'weekly' && !weekdays.length) {
      setError('按周重复时至少选择一天')
      return
    }
    if (startClock >= endClock) {
      setError('重复日程的结束时间要晚于开始时间')
      return
    }
    const payload = {
      title: title.trim(),
      categoryId,
      location: location.trim(),
      freq,
      weekdays: freq === 'weekly' ? weekdays : [],
      startClock,
      endClock,
      startDate,
      endDate,
      remind
    }
    const res = await mutate(() => (rule ? window.api.scheduleRules.update(rule.id, payload) : window.api.scheduleRules.create(payload)))
    if (res) onDone(rule ? `已更新重复日程，生成 ${res.blocks} 次安排` : `已添加重复日程，生成 ${res.blocks} 次安排`)
  }

  const remove = async () => {
    if (!rule) return
    if (!confirm(`删除重复日程「${rule.title}」及其生成的全部安排？`)) return
    const res = await mutate(() => window.api.scheduleRules.remove(rule.id))
    if (res) onDone(`已删除重复日程及 ${res.blocks} 次安排`)
  }

  return (
    <Dialog title={rule ? '编辑重复日程' : '新建固定日程'} onClose={onClose}>
      <p className="dialog-lead">固定日程只占时间轴、AI 排程会自动避开，不强迫计时，也不计入复盘跳过计划。</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        {!rule && (
          <div className="segmented" role="radiogroup" aria-label="重复方式">
            <button type="button" role="radio" aria-checked={mode === 'single'} className={mode === 'single' ? 'on' : ''} onClick={() => setMode('single')}>
              单次日程
            </button>
            <button type="button" role="radio" aria-checked={mode === 'repeat'} className={mode === 'repeat' ? 'on' : ''} onClick={() => setMode('repeat')}>
              重复日程
            </button>
          </div>
        )}

        <div className="field-row">
          <label className="field">
            <span>名称</span>
            <input autoFocus required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="如：期末考、每周组会、健身" />
          </label>
          <label className="field">
            <span>类别</span>
            <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} />
          </label>
        </div>

        <label className="field">
          <span>地点（可选）</span>
          <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="如：教三 201、腾讯会议" />
        </label>

        {mode === 'single' ? (
          <div className="field-row">
            <label className="field">
              <span>日期</span>
              <input type="date" required value={date} max="9999-12-31" onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="field">
              <span>开始</span>
              <input type="time" required value={startClock} onChange={(e) => setStartClock(e.target.value)} />
            </label>
            <label className="field">
              <span>结束</span>
              <input type="time" required value={endClock} onChange={(e) => setEndClock(e.target.value)} />
            </label>
          </div>
        ) : (
          <>
            <div className="field-row">
              <label className="field">
                <span>频率</span>
                <select value={freq} onChange={(e) => setFreq(e.target.value as ScheduleFreq)}>
                  <option value="weekly">按周重复</option>
                  <option value="daily">每天重复</option>
                </select>
              </label>
              <label className="field">
                <span>开始</span>
                <input type="time" required value={startClock} onChange={(e) => setStartClock(e.target.value)} />
              </label>
              <label className="field">
                <span>结束</span>
                <input type="time" required value={endClock} onChange={(e) => setEndClock(e.target.value)} />
              </label>
            </div>

            {freq === 'weekly' && (
              <div className="field">
                <span>重复星期</span>
                <div className="weekday-picks" role="group" aria-label="重复星期">
                  {WEEKDAYS.map((w) => (
                    <button
                      key={w.value}
                      type="button"
                      className={`weekday-pick ${weekdays.includes(w.value) ? 'is-on' : ''}`}
                      aria-pressed={weekdays.includes(w.value)}
                      onClick={() => toggleWeekday(w.value)}
                    >
                      {w.short}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="field-row">
              <label className="field">
                <span>开始日期</span>
                <input type="date" required value={startDate} max="9999-12-31" onChange={(e) => setStartDate(e.target.value)} />
              </label>
              <label className="field">
                <span>结束日期</span>
                <input type="date" required value={endDate} max="9999-12-31" onChange={(e) => setEndDate(e.target.value)} />
              </label>
            </div>
            <div className="preset-row">
              <span className="muted">快捷跨度：</span>
              <button type="button" className="preset" onClick={() => setEndDate(shiftDay(startDate, 30))}>
                1 个月
              </button>
              <button type="button" className="preset" onClick={() => setEndDate(shiftDay(startDate, 90))}>
                3 个月
              </button>
              <button type="button" className="preset" onClick={() => setEndDate(shiftDay(startDate, 180))}>
                半年
              </button>
            </div>
          </>
        )}

        <label className="check">
          <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} />
          到点提醒（不催促计时）
        </label>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <div className="dialog-actions">
          {rule && (
            <button type="button" className="danger-btn" onClick={remove}>
              删除
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit">保存</button>
        </div>
      </form>
    </Dialog>
  )
}

interface MeetingRow {
  weekday: number
  start: string
  end: string
  weeksText: string
  location: string
}

const DEFAULT_MEETING = (): MeetingRow => ({
  weekday: 1,
  start: '08:00',
  end: '09:35',
  weeksText: '1-16',
  location: ''
})

export function CourseDialog({
  course,
  defaultTermStart,
  mutate,
  onDone,
  onClose
}: {
  course?: Course
  defaultTermStart?: string
  mutate: Mutate
  onDone: (msg: string) => void
  onClose: () => void
}) {
  const todayMonday = calendarMonday(parseCalendarDate(localCalendarKey(new Date()))!)
  const [name, setName] = useState(course?.name ?? '')
  const [teacher, setTeacher] = useState(course?.teacher ?? '')
  const [location, setLocation] = useState(course?.location ?? '')
  const [termStart, setTermStart] = useState(course?.termStart || defaultTermStart || todayMonday)
  const [remind, setRemind] = useState(course?.remind ?? false)
  const [rows, setRows] = useState<MeetingRow[]>(
    course?.meetings.length
      ? course.meetings.map((m) => ({
          weekday: m.weekday,
          start: m.start,
          end: m.end,
          weeksText: weeksToText(m.weeks),
          location: m.location
        }))
      : [DEFAULT_MEETING()]
  )
  const [error, setError] = useState<string | null>(null)

  const setRow = (i: number, patch: Partial<MeetingRow>) =>
    setRows((list) => list.map((r, idx) => (idx === i ? { ...r, ...patch } : r)))

  const save = async () => {
    setError(null)
    if (!name.trim()) {
      setError('请填写课程名称')
      return
    }
    const parsedDate = parseCalendarDate(termStart)
    if (!parsedDate) {
      setError('请填写有效的第一周日期')
      return
    }
    const meetings: CourseMeeting[] = []
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      const weeks = textToWeeks(r.weeksText)
      if (!weeks) {
        setError(`第 ${i + 1} 行的周次格式不对（例：1-16 或 1,3,5-9）`)
        return
      }
      if (r.start >= r.end) {
        setError(`第 ${i + 1} 行的结束时间要晚于开始时间`)
        return
      }
      meetings.push({ weekday: r.weekday, start: r.start, end: r.end, weeks, location: r.location.trim() })
    }
    const input = {
      name: name.trim(),
      teacher: teacher.trim(),
      location: location.trim(),
      termStart: calendarMonday(parsedDate),
      remind,
      meetings
    }
    const res = await mutate(() => (course ? window.api.courses.update(course.id, input) : window.api.courses.create(input)))
    if (res) onDone(course ? `已更新课程「${input.name}」，生成 ${res.blocks} 次上课` : `已添加课程「${input.name}」，生成 ${res.blocks} 次上课`)
  }

  const remove = async () => {
    if (!course) return
    if (!confirm(`删除课程「${course.name}」及其生成的全部上课时段？`)) return
    const res = await mutate(() => window.api.courses.remove(course.id))
    if (res) onDone(`已删除课程「${course.name}」及 ${res.blocks} 次上课`)
  }

  return (
    <Dialog title={course ? '编辑课程' : '手动添加课程'} onClose={onClose}>
      <div className="course-dialog">
        <p className="dialog-lead">不依赖 AI，直接按周次批量生成整学期的上课时段，自动归入「课程」类别。</p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <div className="field-row">
            <label className="field">
              <span>课程名称</span>
              <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="如：高等数学" />
            </label>
            <label className="field">
              <span>教师（可选）</span>
              <input value={teacher} onChange={(e) => setTeacher(e.target.value)} placeholder="如：张老师" />
            </label>
          </div>

          <div className="field-row">
            <label className="field">
              <span>默认地点（可选）</span>
              <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="如：教一 302" />
            </label>
            <label className="field">
              <span>第一周的周一</span>
              <input type="date" required value={termStart} max="9999-12-31" onChange={(e) => setTermStart(e.target.value)} />
            </label>
          </div>

          <div className="field">
            <div className="head-row">
              <span>上课时段</span>
              <button type="button" className="link" onClick={() => setRows((list) => [...list, DEFAULT_MEETING()])}>
                + 添加时段
              </button>
            </div>
            <div className="preview-scroll">
              <table className="preview">
                <thead>
                  <tr>
                    <th>星期</th>
                    <th>时间</th>
                    <th>周次</th>
                    <th>地点（留空用默认）</th>
                    <th aria-label="操作" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      <td>
                        <select aria-label="星期" value={r.weekday} onChange={(e) => setRow(i, { weekday: Number(e.target.value) })}>
                          {WEEKDAYS.map((w) => (
                            <option key={w.value} value={w.value}>
                              {w.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="nowrap">
                        <input aria-label="开始" type="time" value={r.start} onChange={(e) => setRow(i, { start: e.target.value })} />–
                        <input aria-label="结束" type="time" value={r.end} onChange={(e) => setRow(i, { end: e.target.value })} />
                      </td>
                      <td>
                        <input
                          aria-label="周次"
                          className="weeks"
                          value={r.weeksText}
                          aria-invalid={!textToWeeks(r.weeksText)}
                          placeholder="1-16"
                          title="如 1-16 或 1,3,5-9"
                          onChange={(e) => setRow(i, { weeksText: e.target.value })}
                        />
                      </td>
                      <td>
                        <input aria-label="地点" value={r.location} placeholder="默认" onChange={(e) => setRow(i, { location: e.target.value })} />
                      </td>
                      <td>
                        {rows.length > 1 && (
                          <button type="button" className="link" onClick={() => setRows((list) => list.filter((_, idx) => idx !== i))}>
                            删
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <label className="check">
            <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} />
            上课到点提醒
          </label>

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          <div className="dialog-actions">
            {course && (
              <button type="button" className="danger-btn" onClick={remove}>
                删除课程
              </button>
            )}
            <span className="spacer" />
            <button type="button" className="secondary" onClick={onClose}>
              取消
            </button>
            <button type="submit">保存</button>
          </div>
        </form>
      </div>
    </Dialog>
  )
}
