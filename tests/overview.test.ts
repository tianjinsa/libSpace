import { expect, test, vi } from 'vitest'
import { shareRead, trackChanges } from '../apps/server/src/overviewCache'
import { mergeOverview } from '../apps/web/src/overview'
import { initialLifts, slotKey, type Overview } from '../packages/shared'

test('同版本并发读取共用一次查询，超时、乱序和失败都能重新取数', async () => {
  const read = shareRead<number>()
  const query = vi.fn(async () => 42)
  const first = read(3, query, 100, 200)
  expect(read(3, query, 120, 220)).toBe(first)
  expect(await first).toBe(42)
  expect(await read(3, query, 199, 299)).toBe(42)
  expect(query).toHaveBeenCalledTimes(1)
  const latest = read(3, query, 200, 300)
  await read(2, query, 250, 350)
  expect(read(3, query, 210, 310)).toBe(latest)
  expect(query).toHaveBeenCalledTimes(3)
  await expect(
    read(4, async () => {
      throw new Error('临时失败')
    }),
  ).rejects.toThrow('临时失败')
  expect(await read(4, query)).toBe(42)
  expect(query).toHaveBeenCalledTimes(4)
})

test('跨多个版本合并更新与删除，较旧快照不能覆盖游标，超出保留范围回退全量', () => {
  const diff = trackChanges<{ id: string; n: number }>(
    (r) => r.id,
    (a, b) => a.n === b.n,
  )
  const a = { id: 'A', n: 1 },
    b = { id: 'B', n: 2 }
  const base = diff([a, b], 10)
  expect(base.removed).toBeUndefined()
  expect(diff([a], 11, base.cursor)).toMatchObject({ rows: [], removed: ['B'] })
  const changed = { ...b, n: 5 }
  const update = diff([changed], 12, base.cursor, 5)
  expect(update).toMatchObject({ rows: [changed], removed: ['A'] })
  expect(diff([a], 11, base.cursor)).toEqual({ rows: [a], cursor: 0 })
  expect(diff([a], 12, base.cursor, 4)).toEqual({ rows: [a], cursor: 0 })
  expect(diff([changed], 13, update.cursor)).toEqual({ rows: [], removed: [], cursor: update.cursor })
  expect(diff([changed], 14, update.cursor + 1).removed).toBeUndefined()
  const many = Array.from({ length: 4801 }, (_, n) => ({ id: String(n), n }))
  const reset = diff(many, 15, base.cursor)
  expect(reset.removed).toBeUndefined()
  expect(reset.rows).toBe(many)
  expect(diff(many.slice(1), 16, reset.cursor)).toMatchObject({ rows: [], removed: ['0'] })
})

test('空增量保持引用，书架清空保留原位，完整快照替换旧列表和游标', () => {
  const slot = { target: 'A', starts: 20, ends: 30, checked: null, people: 1 }
  const shelf = { shelf: 'B', allocated: 4, available: 1, tiers: [1, 0] }
  const before: Overview = {
    revision: 1,
    slots: [slot],
    slotCursor: 12,
    shelves: [shelf, { ...shelf, shelf: 'C' }],
    shelfCursor: 'public-7',
    closed: [],
    faults: [],
    jobs: [],
    emergency: null,
    lifts: initialLifts(),
    notices: [],
    myStudy: { stats: { banUntil: 0 }, bookings: [] },
  }
  const same = mergeOverview(before, {
    revision: 2,
    shelves: [],
    shelfDelta: true,
    shelfCursor: 'public-7',
    slots: [],
    removedSlots: [],
    slotCursor: 12,
  })
  expect(same.shelves).toBe(before.shelves)
  expect(same.slots).toBe(before.slots)
  const emptyShelf = { ...shelf, allocated: 0, available: 0, tiers: [0, 0] }
  const next = mergeOverview(before, {
    revision: 3,
    shelfDelta: true,
    shelves: [emptyShelf],
    shelfCursor: 'public-8',
    removedSlots: [slotKey(slot)],
    slots: [
      { ...slot, starts: 50 },
      { ...slot, starts: 5 },
    ],
    slotCursor: 13,
  })
  expect(next.shelves).toEqual([emptyShelf, before.shelves[1]])
  expect(next.shelves[1]).toBe(before.shelves[1])
  expect(next.slots.map((s) => s.starts)).toEqual([5, 50])
  expect(next).not.toHaveProperty('shelfDelta')
  expect(next).not.toHaveProperty('removedSlots')
  expect(before.shelves[0].available).toBe(1)
  const fresh = mergeOverview(next, { revision: 4, shelves: [], slots: [] })
  expect(fresh.shelves).toEqual([])
  expect(fresh.shelfCursor).toBeUndefined()
  expect(fresh.slotCursor).toBeUndefined()
  expect(fresh.myStudy).toBeUndefined()
  expect(() => mergeOverview(fresh, { revision: 5, shelfDelta: true, shelves: [] })).toThrow('游标')
})
