import type { DatabaseSync } from 'node:sqlite'
import type { ScheduleFreq, ScheduleRule, ScheduleRuleInput } from '@shared/types'
import { parseCalendarDate } from '@shared/calendarDate'
import { atClock } from './courseRepo'

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/
const MAX_SPAN_DAYS = 366

interface ScheduleRuleRow {
  id: string
  title: string
  category_id: string | null
  location: string
  freq: ScheduleFreq
  weekdays: string
  start_clock: string
  end_clock: string
  start_date: string
  end_date: string
  remind: number
}

function toRule(r: ScheduleRuleRow): ScheduleRule {
  return {
    id: r.id,
    title: r.title,
    categoryId: r.category_id,
    location: r.location,
    freq: r.freq,
    weekdays: JSON.parse(r.weekdays) as number[],
    startClock: r.start_clock,
    endClock: r.end_clock,
    startDate: r.start_date,
    endDate: r.end_date,
    remind: Boolean(r.remind)
  }
}

/** 根据重复规则展开本地日期列表 */
export function expandRuleDates(freq: ScheduleFreq, weekdays: number[], startDate: string, endDate: string): Date[] {
  const s = parseCalendarDate(startDate)
  const e = parseCalendarDate(endDate)
  if (!s || !e) throw new Error('请填写有效的开始和结束日期（YYYY-MM-DD）')
  if (e < s) throw new Error('结束日期不能早于开始日期')
  const spanDays = Math.round((e.getTime() - s.getTime()) / 86_400_000) + 1
  if (spanDays > MAX_SPAN_DAYS) throw new Error(`重复日程单次最多跨越 ${MAX_SPAN_DAYS} 天`)
  const wdSet = new Set(weekdays)
  const dates: Date[] = []
  for (let i = 0; i < spanDays; i++) {
    const cur = new Date(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() + i)
    const wd = ((cur.getDay() + 6) % 7) + 1 // 1=周一 … 7=周日
    if (freq === 'daily' || wdSet.has(wd)) dates.push(cur)
  }
  return dates
}

export class ScheduleRuleRepo {
  constructor(private db: DatabaseSync) {}

  list(): ScheduleRule[] {
    const rows = this.db
      .prepare('SELECT * FROM schedule_rules ORDER BY start_date, start_clock, title')
      .all() as unknown as ScheduleRuleRow[]
    return rows.map(toRule)
  }

  get(id: string): ScheduleRule | null {
    const row = this.db.prepare('SELECT * FROM schedule_rules WHERE id = ?').get(id) as ScheduleRuleRow | undefined
    return row ? toRule(row) : null
  }

  private validate(input: ScheduleRuleInput) {
    const title = input.title.trim()
    if (!title) throw new Error('请填写日程名称')
    if (title.length > 100) throw new Error('日程名称不能超过 100 字')
    if (input.freq !== 'daily' && input.freq !== 'weekly') throw new Error('重复频率不对')
    const weekdays =
      input.freq === 'weekly'
        ? [...new Set(input.weekdays.map(Number).filter((w) => Number.isInteger(w) && w >= 1 && w <= 7))].sort((a, b) => a - b)
        : []
    if (input.freq === 'weekly' && !weekdays.length) throw new Error('按周重复时至少选择一天')
    if (!CLOCK.test(input.startClock) || !CLOCK.test(input.endClock) || input.startClock >= input.endClock) {
      throw new Error('结束时间要晚于开始时间')
    }
    const dates = expandRuleDates(input.freq, weekdays, input.startDate, input.endDate)
    if (!dates.length) throw new Error('所选日期范围内没有符合重复规则的日期')
    const categoryId = input.categoryId || null
    if (categoryId && !this.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) {
      throw new Error('所选类别不存在')
    }
    return {
      title,
      categoryId,
      location: input.location.trim().slice(0, 100),
      freq: input.freq,
      weekdays,
      startClock: input.startClock,
      endClock: input.endClock,
      startDate: input.startDate,
      endDate: input.endDate,
      remind: Boolean(input.remind),
      dates
    }
  }

  private insertBlocks(
    ruleId: string,
    v: ReturnType<ScheduleRuleRepo['validate']>,
    now: string
  ): number {
    const ins = this.db.prepare(
      `INSERT INTO plan_blocks (id, task_id, title, category_id, start_at, end_at, location, fixed, remind, rule_id, updated_at)
       VALUES (?, NULL, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    for (const day of v.dates) {
      ins.run(
        crypto.randomUUID(),
        v.title,
        v.categoryId,
        atClock(day, v.startClock).toISOString(),
        atClock(day, v.endClock).toISOString(),
        v.location,
        v.remind ? 1 : 0,
        ruleId,
        now
      )
    }
    return v.dates.length
  }

  create(input: ScheduleRuleInput): { rule: ScheduleRule; blocks: number } {
    const v = this.validate(input)
    const id = crypto.randomUUID()
    const now = new Date().toISOString()
    this.db.exec('BEGIN')
    try {
      this.db
        .prepare(
          `INSERT INTO schedule_rules (id, title, category_id, location, freq, weekdays, start_clock, end_clock, start_date, end_date, remind, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          v.title,
          v.categoryId,
          v.location,
          v.freq,
          JSON.stringify(v.weekdays),
          v.startClock,
          v.endClock,
          v.startDate,
          v.endDate,
          v.remind ? 1 : 0,
          now
        )
      const blocks = this.insertBlocks(id, v, now)
      this.db.exec('COMMIT')
      return { rule: this.get(id)!, blocks }
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  update(id: string, input: ScheduleRuleInput): { rule: ScheduleRule; blocks: number } {
    if (!this.get(id)) throw new Error('重复日程不存在')
    const v = this.validate(input)
    const now = new Date().toISOString()
    this.db.exec('BEGIN')
    try {
      this.db
        .prepare(
          `UPDATE schedule_rules
           SET title = ?, category_id = ?, location = ?, freq = ?, weekdays = ?, start_clock = ?, end_clock = ?, start_date = ?, end_date = ?, remind = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          v.title,
          v.categoryId,
          v.location,
          v.freq,
          JSON.stringify(v.weekdays),
          v.startClock,
          v.endClock,
          v.startDate,
          v.endDate,
          v.remind ? 1 : 0,
          now,
          id
        )
      this.db.prepare('DELETE FROM plan_blocks WHERE rule_id = ?').run(id)
      const blocks = this.insertBlocks(id, v, now)
      this.db.exec('COMMIT')
      return { rule: this.get(id)!, blocks }
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  remove(id: string): { blocks: number } {
    if (!this.get(id)) throw new Error('重复日程不存在')
    const { b } = this.db.prepare('SELECT COUNT(*) AS b FROM plan_blocks WHERE rule_id = ?').get(id) as { b: number }
    this.db.prepare('DELETE FROM schedule_rules WHERE id = ?').run(id)
    return { blocks: b }
  }
}
