import { test, expect, afterAll } from 'vitest'
import { db, exec, one, world, uid, insert } from '../apps/server/src/db'
import { operationRecords, periodReport } from '../apps/server/src/operations'
import { release } from '../apps/server/src/study'
import { day, hour, minute, type Booking, type User } from '../packages/shared'
import { type Period, type Breakdown, recordSize } from '../packages/shared/operations'
import { resources } from '../packages/spatial'

afterAll(() => db.end())

test('运营统计按北京时间切分时段，来源、期间、类型与实际明细一致', async () => {
  expect(['127.0.0.1', 'localhost']).toContain(process.env.DB_HOST)
  const c = await db.getConnection()
  try {
    await c.beginTransaction()
    // A leap day far away from running simulations. No reset, committed fixtures or live task edits.
    const from = Date.parse('2004-02-29T00:00:00+08:00'),
      until = from + day
    const period: Period = { from, until, source: 'all' }
    const actors = [uid(), uid()]
    await exec(c, 'INSERT INTO ls_user(id,name,role,bot) VALUES ?', [
      actors.map((id, i) => [id, '期间统计测试' + i, 'student', i]),
    ])
    const target = resources.find((p) => p.kind === 'seat')!.id
    const room = resources.find((p) => p.kind === 'room')!.id
    const book = async (
      bot: number,
      start: number,
      end: number,
      check: number | null,
      status: Booking['status'],
      place = target,
    ) => {
      const id = uid()
      await insert(c, 'booking', {
        id,
        userId: actors[bot],
        target: place,
        starts: from + start,
        ends: from + end,
        people: 1,
        checked: check === null ? null : from + check,
        status,
        created: from + start - hour,
      })
      return id
    }
    await book(0, -hour, 15 * minute, -hour, '已完成')
    await book(1, 15 * minute, 90 * minute, 30 * minute, '已完成')
    const early = await book(0, 2 * hour, 4 * hour, 2 * hour - 10 * minute, '已签到')
    await release(
      {
        c,
        w: await world(c),
        now: from + 2 * hour + 20 * minute,
        user: await one<User>(c, 'SELECT * FROM ls_user WHERE id=?', [actors[0]]),
        topics: new Set(),
      },
      early,
    )
    await book(0, 5 * hour, 6 * hour, 5 * hour, '已取消')
    await book(0, 6 * hour, 7 * hour, 6 * hour, '系统取消')
    await book(1, 7 * hour, 8 * hour, null, '未到')
    await book(1, 8 * hour, 9 * hour, null, '已预约')
    await book(1, 9 * hour, 10 * hour, 9 * hour, '已完成', room)
    await book(0, 10 * hour, 12 * hour, 11 * hour - 1, '已完成')
    await book(0, day, day + hour, day, '已完成')

    const copy = await one<{ id: string; bookId: string; category: string }>(
      c,
      'SELECT c.id,c.bookId,b.category FROM ls_copy c JOIN ls_book b ON b.id=c.bookId LIMIT 1',
    )
    async function loan(stamp: number, bot: number) {
      await insert(c, 'loan', {
        id: uid(),
        copyId: copy.id,
        userId: actors[bot],
        created: stamp,
        due: stamp + day,
        returned: stamp + 1,
      })
    }
    for (let i = 0; i < recordSize; i++) await loan(from + i * minute, 0)
    await loan(until - 1, 1)
    await loan(until, 1)
    const task = async (bot: number, changed: number, due: number, status = '已完成') => {
      await insert(c, 'task', {
        id: uid(),
        target,
        kind: bot ? '上架' : '保洁',
        status,
        simulated: bot,
        assignee: actors[1 - bot],
        created: changed - (bot ? 15 : 5) * minute,
        changed,
        due,
        detail: '期间测试',
      })
    }
    await task(0, from, from)
    await task(1, until - 1, until - 2)
    await task(0, until, until - 1)
    await task(1, until - 10, until - 20, '已取消')
    const all = await periodReport(c, period, until)
    const human = await periodReport(c, { ...period, source: 'human' }, until)
    const sim = await periodReport(c, { ...period, source: 'sim' }, until)
    expect(all.hours[0]).toMatchObject({
      human: 15 * minute,
      sim: 30 * minute,
      possible: all.seats * hour,
    })
    expect(all.hours[1].sim).toBe(30 * minute)
    expect(all.hours[2].human).toBe(20 * minute)
    expect(all.hours[10].human).toBe(1)
    expect(all.hours[11].human).toBe(hour)
    expect(all.hours.reduce((n, s) => n + s.human + s.sim, 0)).toBe(155 * minute + 1)
    expect(all.bookings.reduce((n, s) => n + s.human + s.sim, 0)).toBe(7)
    expect(all.bookings.find((s) => s.status === '已完成')).toMatchObject({ human: 2, sim: 1 })
    expect(all.days).toEqual([
      { date: from, human: recordSize, sim: 1, tasks: { total: 2, overdue: 1, elapsed: 20 * minute } },
    ])
    expect(all.popular[0]).toMatchObject({ id: copy.bookId, total: recordSize + 1 })
    expect(all.categories[0]).toEqual({ name: copy.category, total: recordSize + 1 })
    expect(human.days[0]).toMatchObject({
      sim: 0,
      human: recordSize,
      tasks: { total: 1, overdue: 0, elapsed: 5 * minute },
    })
    expect(sim.days[0]).toMatchObject({
      sim: 1,
      human: 0,
      tasks: { total: 1, overdue: 1, elapsed: 15 * minute },
    })
    expect(all.completions.sim).toEqual(sim.days[0].tasks)
    expect(all.completions.human).toEqual(human.days[0].tasks)
    expect(human.hours[0]).toMatchObject({ sim: 0, possible: all.hours[0].possible })
    expect(sim.hours[0]).toMatchObject({ human: 0, possible: all.hours[0].possible })

    const partial = await periodReport(c, period, from + 45 * minute)
    expect(partial.hours[0]).toMatchObject({
      human: 15 * minute,
      sim: 15 * minute,
      possible: all.seats * 45 * minute,
    })
    expect(partial.hours[1].possible).toBe(0)
    const records = (filter: Breakdown, page = 1, p = period) =>
      operationRecords(c, { ...p, ...filter, through: all.through, page }, until)
    const used = await records({ metric: 'seats', hour: 0 })
    expect(used.total).toBe(2)
    expect(used.items.reduce((n, s) => n + s.overlap!, 0)).toBe(45 * minute)
    expect((await records({ metric: 'seats', hour: 2 })).items[0]).toMatchObject({
      id: early,
      finishedAt: from + 2 * hour + 20 * minute,
    })
    expect((await records({ metric: 'bookings', status: '系统取消' })).total).toBe(1)
    expect((await records({ metric: 'bookings' })).total).toBe(7)
    expect((await records({ metric: 'loans', date: from, book: copy.bookId })).total).toBe(
      recordSize + 1,
    )
    expect(
      (await records({ metric: 'loans', category: copy.category }, 2)).items.map((r) => r.at),
    ).toEqual([from])
    expect((await records({ metric: 'overdue', kind: '上架' })).items).toMatchObject([
      { simulated: 1, at: until - 1 },
    ])
    expect(
      (await records({ metric: 'completed', date: from }, 1, { ...period, source: 'human' })).total,
    ).toBe(1)
    expect((await records({ metric: 'overdue' }, 1, { ...period, source: 'human' })).total).toBe(0)
    await expect(records({ metric: 'loans', date: until })).rejects.toThrow('日期超出统计区间')
    await expect(periodReport(c, { ...period, from: from + 1 }, until)).rejects.toThrow('自然日')
    await expect(periodReport(c, { ...period, from: from - 31 * day }, until)).rejects.toThrow('自然日')
    await expect(periodReport(c, { ...period, until: until + day }, until - 1)).rejects.toThrow('自然日')
    const empty = await periodReport(
      c,
      { ...period, from: from - 3 * day, until: from - 2 * day },
      until,
    )
    expect(empty.kinds).toEqual([])
    expect(empty.bookings).toEqual([])
    expect(empty.days[0]).toMatchObject({ sim: 0, human: 0 })
  } finally {
    await c.rollback()
    c.release()
  }
})
