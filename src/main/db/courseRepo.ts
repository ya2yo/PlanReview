import type { DatabaseSync } from 'node:sqlite'
import type { Course, CourseInput, CourseMeeting, ScheduleDraft } from '@shared/types'
import { calendarMonday, parseCalendarDate } from '@shared/calendarDate'
import { withClock } from '@shared/plan'

const CATEGORY_NAME = '课程'
const CATEGORY_COLOR = '#4a3aa7'

interface CourseRow {
  id: string
  name: string
  location: string
  teacher: string
  term_start: string
  remind: number
  meetings: string
}

function toCourse(r: CourseRow): Course {
  return {
    id: r.id,
    name: r.name,
    location: r.location,
    teacher: r.teacher,
    termStart: r.term_start,
    remind: Boolean(r.remind),
    meetings: JSON.parse(r.meetings) as CourseMeeting[]
  }
}

/** termStart 所在周的周一 + (week-1) 周 + (weekday-1) 天，本地时间 */
export function meetingDate(termStart: string, week: number, weekday: number): Date {
  const date = parseCalendarDate(termStart)
  if (!date) throw new Error('请填写有效的第一周日期（YYYY-MM-DD）')
  const [year, month, day] = calendarMonday(date).split('-').map(Number)
  const result = new Date(0)
  result.setFullYear(year, month - 1, day + (week - 1) * 7 + (weekday - 1))
  result.setHours(0, 0, 0, 0)
  return result
}

export function atClock(day: Date, clock: string): Date {
  return withClock(day, clock)
}

export class CourseRepo {
  constructor(private db: DatabaseSync) {}

  list(): Course[] {
    const rows = this.db.prepare('SELECT * FROM courses ORDER BY name').all() as unknown as CourseRow[]
    return rows.map(toCourse)
  }

  get(id: string): Course | null {
    const row = this.db.prepare('SELECT * FROM courses WHERE id = ?').get(id) as CourseRow | undefined
    return row ? toCourse(row) : null
  }

  private validateMeetings(name: string, meetings: CourseMeeting[]): void {
    if (!name.trim()) throw new Error('有课程没有名字')
    if (!meetings.length) throw new Error(`「${name}」至少需要一个上课时段`)
    for (const m of meetings) {
      if (!(m.weekday >= 1 && m.weekday <= 7) || !/^\d{2}:\d{2}$/.test(m.start) || !/^\d{2}:\d{2}$/.test(m.end) || m.start >= m.end)
        throw new Error(`「${name}」的上课时间不对`)
      if (!m.weeks.length) throw new Error(`「${name}」没有填上课周次`)
    }
  }

  private insertCourseBlocks(
    courseId: string,
    name: string,
    defaultLocation: string,
    meetings: CourseMeeting[],
    termStart: string,
    cat: string,
    remind: boolean,
    now: string
  ): number {
    const insBlock = this.db.prepare(
      'INSERT INTO plan_blocks (id, task_id, title, category_id, start_at, end_at, location, fixed, remind, updated_at, course_id) VALUES (?, NULL, ?, ?, ?, ?, ?, 1, ?, ?, ?)'
    )
    let blocks = 0
    for (const m of meetings) {
      for (const w of m.weeks) {
        const day = meetingDate(termStart, w, m.weekday)
        const loc = m.location?.trim() || defaultLocation.trim()
        insBlock.run(
          crypto.randomUUID(),
          name.trim(),
          cat,
          atClock(day, m.start).toISOString(),
          atClock(day, m.end).toISOString(),
          loc,
          remind ? 1 : 0,
          now,
          courseId
        )
        blocks++
      }
    }
    return blocks
  }

  create(input: CourseInput): { course: Course; blocks: number } {
    const date = parseCalendarDate(input.termStart)
    if (!date) throw new Error('请填写有效的第一周日期（YYYY-MM-DD），该日期必须实际存在')
    const termStart = calendarMonday(date)
    this.validateMeetings(input.name, input.meetings)
    const id = crypto.randomUUID()
    const now = new Date().toISOString()
    const remind = Boolean(input.remind)
    this.db.exec('BEGIN')
    try {
      const cat = this.categoryId()
      this.db
        .prepare('INSERT INTO courses (id, name, location, teacher, meetings, term_start, remind, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, input.name.trim(), input.location.trim(), input.teacher.trim(), JSON.stringify(input.meetings), termStart, remind ? 1 : 0, now)
      const blocks = this.insertCourseBlocks(id, input.name, input.location, input.meetings, termStart, cat, remind, now)
      this.db.exec('COMMIT')
      return { course: this.get(id)!, blocks }
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  update(id: string, input: CourseInput): { course: Course; blocks: number } {
    if (!this.get(id)) throw new Error('课程不存在')
    const date = parseCalendarDate(input.termStart)
    if (!date) throw new Error('请填写有效的第一周日期（YYYY-MM-DD），该日期必须实际存在')
    const termStart = calendarMonday(date)
    this.validateMeetings(input.name, input.meetings)
    const now = new Date().toISOString()
    const remind = Boolean(input.remind)
    this.db.exec('BEGIN')
    try {
      const cat = this.categoryId()
      this.db
        .prepare('UPDATE courses SET name = ?, location = ?, teacher = ?, meetings = ?, term_start = ?, remind = ?, updated_at = ? WHERE id = ?')
        .run(input.name.trim(), input.location.trim(), input.teacher.trim(), JSON.stringify(input.meetings), termStart, remind ? 1 : 0, now, id)
      this.db.prepare('DELETE FROM plan_blocks WHERE course_id = ?').run(id)
      const blocks = this.insertCourseBlocks(id, input.name, input.location, input.meetings, termStart, cat, remind, now)
      this.db.exec('COMMIT')
      return { course: this.get(id)!, blocks }
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  remove(id: string): { blocks: number } {
    if (!this.get(id)) throw new Error('课程不存在')
    const { b } = this.db.prepare('SELECT COUNT(*) AS b FROM plan_blocks WHERE course_id = ?').get(id) as { b: number }
    this.db.prepare('DELETE FROM courses WHERE id = ?').run(id)
    return { blocks: b }
  }

  /** 课程用一个专门的大类，方便在时间轴上一眼认出来 */
  private categoryId(): string {
    const row = this.db.prepare('SELECT id FROM categories WHERE name = ?').get(CATEGORY_NAME) as { id: string } | undefined
    if (row) return row.id
    const id = crypto.randomUUID()
    const { n } = this.db.prepare('SELECT COUNT(*) AS n FROM categories').get() as { n: number }
    this.db
      .prepare('INSERT INTO categories (id, name, color, sort, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, CATEGORY_NAME, CATEGORY_COLOR, n, new Date().toISOString())
    return id
  }

  commit(draft: ScheduleDraft, replace: boolean): { courses: number; blocks: number } {
    const date = parseCalendarDate(draft.termStart)
    if (!date) throw new Error('请填写有效的第一周日期（YYYY-MM-DD），该日期必须实际存在')
    const termStart = calendarMonday(date)
    if (!draft.courses.length) throw new Error('没有可导入的课程')
    for (const c of draft.courses) {
      if (!c.name.trim()) throw new Error('有课程没有名字')
      for (const m of c.meetings) {
        if (!(m.weekday >= 1 && m.weekday <= 7) || !/^\d{2}:\d{2}$/.test(m.start) || !/^\d{2}:\d{2}$/.test(m.end) || m.start >= m.end)
          throw new Error(`「${c.name}」的上课时间不对`)
        if (!m.weeks.length) throw new Error(`「${c.name}」没有填上课周次`)
      }
    }

    this.db.exec('BEGIN')
    try {
      if (replace) this.db.exec('DELETE FROM courses')
      const cat = this.categoryId()
      const now = new Date().toISOString()
      const insCourse = this.db.prepare('INSERT INTO courses (id, name, location, teacher, meetings, term_start, remind, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)')
      let blocks = 0
      for (const c of draft.courses) {
        const id = crypto.randomUUID()
        insCourse.run(id, c.name.trim(), c.location.trim(), c.teacher.trim(), JSON.stringify(c.meetings), termStart, now)
        blocks += this.insertCourseBlocks(id, c.name, c.location, c.meetings, termStart, cat, false, now)
      }
      this.db.exec('COMMIT')
      return { courses: draft.courses.length, blocks }
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  removeAll(): { courses: number; blocks: number } {
    const { b } = this.db.prepare('SELECT COUNT(*) AS b FROM plan_blocks WHERE course_id IS NOT NULL').get() as { b: number }
    const { c } = this.db.prepare('SELECT COUNT(*) AS c FROM courses').get() as { c: number }
    this.db.exec('DELETE FROM courses')
    return { courses: c, blocks: b }
  }
}
