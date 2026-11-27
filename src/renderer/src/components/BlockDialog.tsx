import { useState } from 'react'
import type { Category, Task } from '@shared/types'
import { Dialog, type Mutate } from '../ui'
import { combineDateClock, resolveEndAt, withClock } from '@shared/plan'
import { dateKey, hhmm } from '@shared/time'
import { CategorySelect } from './TaskDetail'

export interface BlockDraft {
  kind: 'plan' | 'entry'
  /** 有 id 表示编辑已有条目 */
  id?: string
  taskId?: string | null
  title?: string
  categoryId?: string | null
  startAt: string
  /** null：正在计时 */
  endAt: string | null
  location?: string
  fixed?: boolean
  remind?: boolean
  courseId?: string | null
  ruleId?: string | null
}

interface Props {
  draft: BlockDraft
  tasks: Task[]
  categories: Category[]
  mutate: Mutate
  onClose: () => void
}

type PlanMode = 'task' | 'free' | 'fixed'

export function BlockDialog({ draft, tasks, categories, mutate, onClose }: Props) {
  const isPlan = draft.kind === 'plan'
  const live = draft.endAt === null
  const isFixedInitial = Boolean(draft.fixed || draft.courseId)
  const initialMode: PlanMode = !isPlan
    ? draft.taskId || (!draft.id && tasks.length)
      ? 'task'
      : 'free'
    : isFixedInitial
      ? 'fixed'
      : draft.taskId || (!draft.id && tasks.length)
        ? 'task'
        : 'free'

  const [mode, setMode] = useState<PlanMode>(initialMode)
  const [taskId, setTaskId] = useState(draft.taskId ?? tasks[0]?.id ?? '')
  const [title, setTitle] = useState(draft.taskId ? '' : (draft.title ?? ''))
  const [categoryId, setCategoryId] = useState(draft.categoryId ?? '')
  const [location, setLocation] = useState(draft.location ?? '')
  const [remind, setRemind] = useState(draft.id ? Boolean(draft.remind) : true)
  const [date, setDate] = useState(() => dateKey(new Date(draft.startAt)))
  const [start, setStart] = useState(hhmm(draft.startAt))
  const [end, setEnd] = useState(draft.endAt ? hhmm(draft.endAt) : '')

  // 编辑时任务列表里可能没有这个任务（已完成），补上
  const taskOptions = draft.taskId && !tasks.some((t) => t.id === draft.taskId) ? [{ id: draft.taskId, title: draft.title ?? '' }, ...tasks] : tasks

  const save = async () => {
    const s = isPlan ? combineDateClock(date, start) : withClock(draft.startAt, start)
    const e = live ? null : resolveEndAt(s, isPlan ? s : draft.endAt!, end)
    const subject =
      mode === 'task'
        ? { taskId, title: undefined, categoryId: undefined, fixed: false, remind: false }
        : {
            taskId: null,
            title,
            categoryId: categoryId || null,
            ...(isPlan ? { fixed: mode === 'fixed', remind: mode === 'fixed' ? remind : false } : {})
          }
    const extra = isPlan ? { location } : {}
    const times = { startAt: s.toISOString(), ...(e ? { endAt: e.toISOString() } : {}) }
    const api = isPlan ? window.api.plan : window.api.entries
    const ok = await mutate(() =>
      draft.id
        ? (api.update as (id: string, p: object) => Promise<unknown>)(draft.id, { ...subject, ...extra, ...times })
        : (api.create as (p: object) => Promise<unknown>)({ ...subject, ...extra, ...times, endAt: e!.toISOString() })
    )
    if (ok) onClose()
  }

  const remove = async () => {
    const api = isPlan ? window.api.plan : window.api.entries
    await mutate(() => api.remove(draft.id!))
    onClose()
  }

  const heading = `${draft.id ? '编辑' : '新建'}${isPlan ? (mode === 'fixed' ? '固定日程' : '计划') : '实际记录'}`

  return (
    <Dialog title={heading} onClose={onClose}>
      {!isPlan && !draft.id && <p className="dialog-lead">补录一段已经做过的事，和计时产生的记录同等对待。</p>}
      {isPlan && !draft.id && (
        <p className="dialog-lead">
          {mode === 'fixed'
            ? '固定日程只占位、不强迫计时、不计入复盘的跳过计划，AI 排程会自动避开。'
            : '计划只是安排，之后实际做了多久另外记录，原计划不会被改掉。'}
        </p>
      )}
      {isPlan && draft.id && (draft.courseId || draft.ruleId) && (
        <p className="dialog-lead">这里只修改这一次安排；要改整门课或整组重复日程，请前往「日程」页。</p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div className="segmented" role="radiogroup" aria-label="类型">
          <button type="button" role="radio" aria-checked={mode === 'task'} className={mode === 'task' ? 'on' : ''} onClick={() => setMode('task')} disabled={!taskOptions.length}>
            关联任务
          </button>
          <button type="button" role="radio" aria-checked={mode === 'free'} className={mode === 'free' ? 'on' : ''} onClick={() => setMode('free')}>
            {isPlan ? '保留时段' : '其他活动'}
          </button>
          {isPlan && (
            <button type="button" role="radio" aria-checked={mode === 'fixed'} className={mode === 'fixed' ? 'on' : ''} onClick={() => setMode('fixed')}>
              固定日程
            </button>
          )}
        </div>

        {mode === 'task' ? (
          <label className="field">
            <span>任务</span>
            <select value={taskId} onChange={(e) => setTaskId(e.target.value)} required>
              {taskOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="field-row">
            <label className="field">
              <span>名称</span>
              <input
                autoFocus
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={mode === 'fixed' ? '如：期末考、组会、看牙医' : isPlan ? '如：打游戏、看番、吃饭' : '如：午饭、看番'}
              />
            </label>
            <label className="field">
              <span>类别</span>
              <CategorySelect categories={categories} value={categoryId || null} onChange={(id) => setCategoryId(id ?? '')} />
            </label>
          </div>
        )}

        {isPlan && (
          <div className="field-row">
            <label className="field">
              <span>日期</span>
              <input type="date" required value={date} max="9999-12-31" onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="field">
              <span>地点（可选）</span>
              <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="如：A101、腾讯会议" />
            </label>
          </div>
        )}

        <div className="field-row">
          <label className="field">
            <span>开始</span>
            <input type="time" required value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="field">
            <span>结束</span>
            {live ? <input disabled value="计时中" /> : <input type="time" required value={end} onChange={(e) => setEnd(e.target.value)} />}
          </label>
        </div>

        {isPlan && mode === 'fixed' && (
          <label className="check">
            <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} />
            到点提醒
          </label>
        )}

        <div className="dialog-actions">
          {draft.id && (
            <button type="button" className="danger-btn" onClick={remove} disabled={live}>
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
