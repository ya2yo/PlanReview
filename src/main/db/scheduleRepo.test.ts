import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { migrate } from './schema'
import { Repo } from './repo'
import { TimeRepo } from './timeRepo'
import { CourseRepo } from './courseRepo'
import { ScheduleRuleRepo, expandRuleDates } from './scheduleRepo'
import { ReviewRepo } from './reviewRepo'
import { WeeklyRepo } from './weeklyRepo'
import { candidates, reminderSnapshot } from '../reminders'

let db: DatabaseSync
let repo: Repo
let time: TimeRepo
let courses: CourseRepo
let rules: ScheduleRuleRepo
let review: ReviewRepo
let weekly: WeeklyRepo
let clock: Date

const local = (y: number, mo: number, d: number, h: number, m = 0) => new Date(y, mo - 1, d, h, m)

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  migrate(db)
  clock = local(2026, 10, 15, 20, 0)
  repo = new Repo(db, () => clock)
  time = new TimeRepo(db, () => clock)
  courses = new CourseRepo(db)
  rules = new ScheduleRuleRepo(db)
  review = new ReviewRepo(db, repo, time, () => clock)
  weekly = new WeeklyRepo(db, repo, time, () => clock)
})

afterEach(() => db.close())

describe('ScheduleRuleRepo', () => {
  it('按周与按天展开重复固定日程，更新与删除同步维护 plan_blocks', () => {
    // 2026-10-12 是周一，到 2026-10-25 共两周
    expect(expandRuleDates('weekly', [1, 3], '2026-10-12', '2026-10-25')).toHaveLength(4)
    expect(expandRuleDates('daily', [], '2026-10-12', '2026-10-14')).toHaveLength(3)

    const [study] = repo.listCategories()
    const created = rules.create({
      title: '每周组会',
      categoryId: study.id,
      location: '会议室 301',
      freq: 'weekly',
      weekdays: [1, 4],
      startClock: '14:00',
      endClock: '15:30',
      startDate: '2026-10-12',
      endDate: '2026-10-25',
      remind: true
    })
    expect(created.blocks).toBe(4)
    expect(rules.list()).toHaveLength(1)

    const blocks = time.listBlocks(local(2026, 10, 1, 0).toISOString(), local(2026, 11, 1, 0).toISOString())
    expect(blocks).toHaveLength(4)
    expect(blocks[0]).toMatchObject({
      title: '每周组会',
      location: '会议室 301',
      fixed: true,
      remind: true,
      ruleId: created.rule.id
    })

    const updated = rules.update(created.rule.id, {
      ...created.rule,
      title: '周会（改时间）',
      weekdays: [2],
      remind: false
    })
    expect(updated.blocks).toBe(2)
    const afterUpdate = time.listBlocks(local(2026, 10, 1, 0).toISOString(), local(2026, 11, 1, 0).toISOString())
    expect(afterUpdate.map((b) => [b.title, b.remind])).toEqual([
      ['周会（改时间）', false],
      ['周会（改时间）', false]
    ])

    expect(rules.remove(created.rule.id)).toEqual({ blocks: 2 })
    expect(rules.list()).toHaveLength(0)
    expect(time.listBlocks(local(2026, 10, 1, 0).toISOString(), local(2026, 11, 1, 0).toISOString())).toHaveLength(0)
  })

  it('校验非法日期、跨越上限与空星期', () => {
    expect(() =>
      rules.create({
        title: 'x',
        categoryId: null,
        location: '',
        freq: 'weekly',
        weekdays: [],
        startClock: '09:00',
        endClock: '10:00',
        startDate: '2026-10-12',
        endDate: '2026-10-20',
        remind: true
      })
    ).toThrow(/至少选择一天/)

    expect(() =>
      rules.create({
        title: 'x',
        categoryId: null,
        location: '',
        freq: 'daily',
        weekdays: [],
        startClock: '09:00',
        endClock: '10:00',
        startDate: '2026-01-01',
        endDate: '2027-06-01',
        remind: true
      })
    ).toThrow(/最多跨越/)
  })
})

describe('手动课程管理', () => {
  it('支持单门课新增、编辑、删除且互不影响，支持上课提醒开关', () => {
    const a = courses.create({
      name: '高等数学',
      teacher: '张老师',
      location: '教一 101',
      termStart: '2026-09-07',
      remind: true,
      meetings: [{ weekday: 1, start: '08:00', end: '09:35', weeks: [1, 2], location: '' }]
    })
    const b = courses.create({
      name: '大学物理',
      teacher: '',
      location: '教二 202',
      termStart: '2026-09-07',
      remind: false,
      meetings: [{ weekday: 2, start: '10:00', end: '11:35', weeks: [1], location: '' }]
    })
    expect(a.blocks).toBe(2)
    expect(a.course).toMatchObject({ name: '高等数学', termStart: '2026-09-07', remind: true })
    expect(courses.list()).toHaveLength(2)

    const blocks = time.listBlocks(local(2026, 9, 1, 0).toISOString(), local(2026, 10, 1, 0).toISOString())
    expect(blocks.filter((x) => x.courseId === a.course.id).every((x) => x.fixed && x.remind)).toBe(true)

    const upd = courses.update(a.course.id, {
      name: '高等数学 A',
      teacher: '张老师',
      location: '教一 102',
      termStart: '2026-09-07',
      remind: false,
      meetings: [{ weekday: 3, start: '14:00', end: '15:35', weeks: [1], location: '' }]
    })
    expect(upd.blocks).toBe(1)
    expect(courses.remove(a.course.id)).toEqual({ blocks: 1 })
    expect(courses.list().map((c) => c.id)).toEqual([b.course.id])
  })
})

describe('固定日程与复盘、提醒联动', () => {
  it('固定日程不计入每日跳过、周计划兑现和活跃周', () => {
    time.createBlock({
      title: '期末考试',
      location: 'A101',
      startAt: local(2026, 10, 15, 9, 0).toISOString(),
      endAt: local(2026, 10, 15, 11, 0).toISOString(),
      fixed: true,
      remind: true
    })
    expect(review.summary('2026-10-15').skipped).toEqual([])
    expect(review.get('2026-10-16').yesterdayUnreviewed).toBe(false)
    expect(weekly.activeWeeks()).toEqual([])
    const stats = weekly.stats('2026-10-12')
    expect(stats.plannedMin).toBe(0)
    expect(stats.fulfilment).toBeNull()
  })

  it('固定日程按 remind 开关决定是否触发 event-start，且不触发 block-end', () => {
    time.updateSettings({ blockReminders: false, leaveEnabled: false })
    time.createBlock({
      title: '需要提醒的会议',
      location: '腾讯会议',
      startAt: local(2026, 10, 15, 14, 0).toISOString(),
      endAt: local(2026, 10, 15, 15, 0).toISOString(),
      fixed: true,
      remind: true
    })
    time.createBlock({
      title: '安静占位',
      startAt: local(2026, 10, 15, 14, 0).toISOString(),
      endAt: local(2026, 10, 15, 15, 0).toISOString(),
      fixed: true,
      remind: false
    })

    clock = local(2026, 10, 15, 14, 2)
    const list = candidates(reminderSnapshot(time, clock))
    expect(list.map((c) => [c.kind, c.title])).toEqual([['event-start', '日程开始：需要提醒的会议']])
    expect(list[0].body).toContain('腾讯会议')

    // 结束时不触发 block-end
    time.updateSettings({ blockReminders: true })
    clock = local(2026, 10, 15, 15, 3)
    expect(candidates(reminderSnapshot(time, clock))).toEqual([])
  })
})
