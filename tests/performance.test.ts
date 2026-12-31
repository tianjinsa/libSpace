import { afterAll, expect, test, vi } from 'vitest'
import { db, exec, insert, one, publicUser, rows, uid, world } from '../apps/server/src/db'
import type { Context } from '../apps/server/src/context'
import { overview } from '../apps/server/src/views'
import { studentPage, studentQuery } from '../apps/server/src/study'
import { endDueShifts } from '../apps/server/src/attendance'
import { persist } from '../apps/server/src/simulation'
import { processClaim, receive, consumption } from '../apps/server/src/inventory'
import { reassign } from '../apps/server/src/tasks'
import {
  day,
  hour,
  minute,
  slotKey,
  studentPageSize,
  type Claim,
  type StudentInfo,
  type User,
} from '../packages/shared'
import { publicShelves, internalShelves } from '../packages/spatial'

afterAll(() => db.end())

async function fixture(run: (ctx: Context) => Promise<void>) {
  expect(['127.0.0.1', 'localhost']).toContain(process.env.DB_HOST)
  const c = await db.getConnection()
  try {
    await c.beginTransaction()
    const w = await world(c, true)
    const user = await one<User>(c, 'SELECT ' + publicUser + " FROM ls_user WHERE id='admin'")
    await run({ c, w, user, now: Date.now(), topics: new Set() })
  } finally {
    vi.restoreAllMocks()
    await c.rollback()
    c.release()
  }
}

test('心跳与版本合并更新，普通借阅不回写全局配置，配置变更完整保存', () =>
  fixture(async (ctx) => {
    const { c, w, now, topics } = ctx
    const original = structuredClone(w)
    const query = vi.spyOn(c, 'query')
    await persist(ctx, true)
    expect(query).toHaveBeenCalledTimes(1)
    expect(await world(c, true)).toMatchObject({ revision: original.revision, heartbeat: now })
    query.mockClear()
    topics.add('books')
    ctx.now++
    await persist(ctx, true)
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0][1]).toEqual([{ revision: original.revision + 1, heartbeat: now + 1 }])
    expect(await world(c, true)).toEqual({
      ...original,
      revision: original.revision + 1,
      heartbeat: now + 1,
    })
    topics.clear()
    topics.add('terminal')
    w.policy.terminalSeconds = w.policy.terminalSeconds === 30 ? 60 : 30
    await persist(ctx)
    topics.clear()
    topics.add('sim')
    topics.add('map')
    topics.add('lifts')
    w.simulation.running = !w.simulation.running
    w.emergency = { text: '应急演练', blocked: [] }
    w.utilities = { F01: { light: false, power: true } }
    await persist(ctx)
    expect(await world(c, true)).toEqual({ ...w, heartbeat: now + 1 })
    w.emergency = null
    await persist(ctx)
    expect((await world(c)).emergency).toBeNull()
  }))

test('地图同版本只读一次公共数据，个人预约隔离，库存游标不能跨权限复用', () =>
  fixture(async ({ c, w, user, now }) => {
    const student: User = {
      id: uid(),
      name: '预约甲',
      role: 'student',
      duty: '空闲',
      bot: 0,
      skills: '',
    }
    const other = { ...student, id: uid(), name: '预约乙' }
    await insert(c, 'user', { ...student, banUntil: now + hour })
    await insert(c, 'user', other)
    const target = uid()
    const booking = {
      userId: student.id,
      target,
      starts: now - minute,
      ends: now + 100,
      created: now,
      people: 1,
    }
    await insert(c, 'booking', { ...booking, id: uid() })
    await insert(c, 'booking', {
      ...booking,
      id: uid(),
      starts: now + 8 * day,
      ends: now + 8 * day + hour,
    })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    const queries = vi.spyOn(c, 'query')
    const topics = ['study', 'books', 'staff', 'map'] as const
    const first = await overview(c, w, student, topics, undefined, undefined, undefined, true)
    expect(first.myStudy?.stats.banUntil).toBe(now + hour)
    expect(first.myStudy?.bookings).toHaveLength(2)
    expect(first.slots?.filter((s) => s.target === target)).toHaveLength(1)
    expect(first.shelves).toHaveLength(publicShelves.length)
    expect(first.shelfDelta).toBeUndefined()
    const next = await overview(
      c,
      w,
      other,
      topics,
      undefined,
      first.slotCursor,
      first.shelfCursor,
      true,
    )
    expect(next.myStudy).toEqual({ stats: { banUntil: 0 }, bookings: [] })
    expect(next).toMatchObject({ slots: [], removedSlots: [], shelves: [], shelfDelta: true })
    const staff = await overview(
      c,
      w,
      user,
      topics,
      undefined,
      first.slotCursor,
      first.shelfCursor,
      true,
    )
    expect(staff.myStudy).toBeUndefined()
    expect(staff.shelves).toHaveLength(publicShelves.length + internalShelves.length)
    expect(staff.shelfDelta).toBeUndefined()
    const publicView = await overview(
      c,
      w,
      undefined,
      topics,
      undefined,
      first.slotCursor,
      staff.shelfCursor,
      true,
    )
    expect(publicView.myStudy).toBeUndefined()
    expect(publicView.shelves).toEqual(first.shelves)
    expect(publicView.shelfDelta).toBeUndefined()
    expect(
      queries.mock.calls.filter(([sql]) => String(sql).includes('FROM ls_booking WHERE')),
    ).toHaveLength(1)
    expect(queries.mock.calls.filter(([sql]) => String(sql).includes('SUM(allocated)'))).toHaveLength(1)
    queries.mockClear()
    for (let i = 0; i < 16; i++)
      await overview(c, w, user, topics, undefined, first.slotCursor, staff.shelfCursor)
    expect(queries).not.toHaveBeenCalled()
    clock.mockReturnValue(now + 100)
    const shifted = await overview(c, w, student, ['study'], undefined, first.slotCursor)
    expect(shifted.removedSlots).toContain(slotKey(booking))
    expect(shifted.slots).toContainEqual(expect.objectContaining({ target, starts: now + 8 * day }))
    const shelf = first.shelves!.find((s) => s.available > 0)!
    await exec(
      c,
      "UPDATE ls_copy SET status='暂不可用' WHERE location=? AND status='公开在架' LIMIT 1",
      [shelf.shelf],
    )
    w.revision++
    const changed = await overview(c, w, other, ['books'], undefined, undefined, first.shelfCursor)
    expect(changed.shelfDelta).toBe(true)
    expect(changed.shelves).toHaveLength(1)
    expect(changed.shelves![0]).toMatchObject({ shelf: shelf.shelf, available: shelf.available - 1 })
    const full = await overview(c, w, other, ['books'], undefined, undefined, 'public-0')
    expect(full.shelfDelta).toBeUndefined()
    expect(full.shelves).toHaveLength(publicShelves.length)
    expect(JSON.stringify(changed).length).toBeLessThan(JSON.stringify(full).length / 100)
  }))

test('学生分页、排序和完整导出使用相同筛选条件，限制到期时及时移出', () =>
  fixture(async ({ c, w, now }) => {
    const q = '分页' + uid()
    const ids = Array.from({ length: studentPageSize + 2 }, () => uid())
    await exec(c, 'INSERT INTO ls_user(id,name,role,banUntil) VALUES ?', [
      ids.map((id, i) => [id, q + i, 'student', i === 1 ? now + 10 : 0]),
    ])
    await insert(c, 'booking', {
      id: uid(),
      userId: ids[5],
      target: uid(),
      starts: now - hour,
      ends: now,
      people: 1,
      created: now - hour,
      status: '未到',
    })
    for (const sort of [undefined, 'name', 'missed']) {
      const filter = { q, sort, order: 'desc' }
      const first = await studentPage(c, w.policy, { ...filter, page: 1 }, now)
      const second = await studentPage(c, w.policy, { ...filter, page: 2 }, now)
      const all = studentQuery(w.policy, filter, now)
      expect(first.total).toBe(ids.length)
      expect(second.students).toHaveLength(2)
      expect([...first.students, ...second.students]).toEqual(
        await rows<StudentInfo>(c, all.sql, all.args),
      )
      if (sort === 'missed') expect(first.students[0]).toMatchObject({ id: ids[5], missed: 1 })
    }
    const restricted = { q, restricted: true, page: 1 }
    expect(await studentPage(c, w.policy, restricted, now)).toMatchObject({
      total: 1,
      nextExpiry: now + 10,
    })
    expect((await studentPage(c, w.policy, restricted, now + 10)).total).toBe(0)
    expect((await studentPage(c, w.policy, { page: 1, q: q + '%' }, now)).students).toEqual([])
  }))

test.each([20, 301])('%i 人同时下班，保留每个班次的休息时长、任务暂停时间和通知', (size) =>
  fixture(async (ctx) => {
    const { c, now } = ctx
    const workers = Array.from({ length: size }, (_, i) => ({
      id: uid(),
      shift: uid(),
      task: uid(),
      planned: now - minute,
      until: now - minute + i * 100,
    }))
    await exec(c, 'INSERT INTO ls_user(id,name,role,duty) VALUES ?', [
      workers.map((w) => [w.id, '批量下班', 'staff', '工作中']),
    ])
    await exec(c, 'INSERT INTO ls_shift(id,userId,started,planned,untilAt,resting) VALUES ?', [
      workers.map((w, i) => [
        w.shift,
        w.id,
        now - hour,
        w.planned,
        w.until,
        i === size - 1 ? now - 2 * minute : null,
      ]),
    ])
    await exec(
      c,
      'INSERT INTO ls_task(id,assignee,status,kind,target,detail,created,changed,due) VALUES ?',
      [
        workers
          .slice(0, -1)
          .map((w) => [w.task, w.id, '执行中', '巡检', 'F01', '检查', now - hour, now - hour, now]),
      ],
    )
    const queries = vi.spyOn(c, 'query')
    await endDueShifts(ctx)
    expect(queries.mock.calls.length).toBeLessThanOrEqual(1 + 6 * Math.ceil(size / 300))
    const shifts = await rows<{
      userId: string
      ended: number
      reason: string
      stopped: number
      restMs: number
      restExtra: number
    }>(c, 'SELECT * FROM ls_shift WHERE userId IN (?)', [workers.map((w) => w.id)])
    const history = await rows<{
      actor: string
      created: number
      action: string
      changed: number
      recipient: string
    }>(
      c,
      `SELECT h.actor,h.created,h.action,t.changed,n.recipient FROM ls_task t
        JOIN ls_history h ON t.id=h.taskId AND h.version=t.version
        JOIN ls_notice n ON n.linkId=t.id WHERE t.status='已暂停' AND t.id IN (?)`,
      [workers.map((w) => w.task)],
    )
    expect(history).toHaveLength(size - 1)
    for (const w of workers) {
      const reason = w.until > w.planned ? '加班结束' : '到点下班'
      const s = shifts.find((s) => s.userId === w.id)
      expect(s).toMatchObject({ ended: w.until, reason })
      if (w === workers.at(-1)) {
        expect(s).toMatchObject({
          stopped: 0,
          restMs: w.until - now + 2 * minute,
          restExtra: w.until - w.planned,
        })
      } else {
        expect(s?.stopped).toBe(1)
        expect(history.find((h) => h.actor === w.id)).toMatchObject({
          created: w.until,
          changed: w.until,
          action: reason + '暂停',
          recipient: w.id,
        })
      }
    }
    queries.mockClear()
    await endDueShifts(ctx)
    expect(queries).toHaveBeenCalledTimes(1)
  }),
)

test.each([20, 401])('跨 %i 个批次发放和退回，逐笔余额、共享批次和取消任务保持一致', (size) =>
  fixture(async (ctx) => {
    const { c, now } = ctx
    const supplyId = uid(),
      taskId = uid(),
      actor = uid()
    await insert(c, 'user', { id: actor, name: '领用', role: 'staff' })
    await insert(c, 'supply', {
      id: supplyId,
      name: '测试',
      category: '测试',
      location: 'B01-WH001',
      qty: size,
      warn: 1,
    })
    await insert(c, 'task', {
      id: taskId,
      assignee: actor,
      status: '等待备品',
      kind: '维修',
      target: 'F01',
      detail: '维修',
      created: now,
      changed: now,
      due: now + hour,
    })
    const supplier = uid()
    await insert(c, 'supplier', { name: supplier, lastReceived: now })
    const supplierId = (
      await one<{ id: number }>(c, 'SELECT id FROM ls_supplier WHERE name=?', [supplier])
    ).id
    await exec(
      c,
      'INSERT INTO ls_receipt(id,supplyId,supplierId,supplier,batchNo,unitCents,qty,remaining,actor,created) VALUES ?',
      [
        Array.from({ length: size }, () => [
          uid(),
          supplyId,
          supplierId,
          supplier,
          uid(),
          100,
          1,
          1,
          ctx.user.id,
          now,
        ]),
      ],
    )
    const claim = async (qty: number) => {
      const id = uid()
      await insert(c, 'claim', {
        id,
        userId: actor,
        supplyId,
        taskId,
        status: '待处理',
        qty,
        created: now,
      })
      return id
    }
    const id = await claim(size)
    const batches = Math.ceil(size / 400)
    const queries = vi.spyOn(c, 'query')
    await processClaim(ctx, id, '发放')
    expect(queries.mock.calls.length).toBeLessThanOrEqual(11 + batches)
    const balances = async (kind: string) =>
      (
        await rows<{ balance: number }>(
          c,
          'SELECT balance FROM ls_movement WHERE claimId=? AND kind=? ORDER BY entryNo',
          [id, kind],
        )
      ).map((r) => r.balance)
    expect(await balances('领用')).toEqual(Array.from({ length: size }, (_, i) => size - 1 - i))
    const claims = await rows<Claim>(c, 'SELECT * FROM ls_claim WHERE id=?', [id])
    queries.mockClear()
    await consumption(ctx, claims)
    expect(queries.mock.calls.length).toBeLessThanOrEqual(2 + batches)
    expect(await balances('消耗')).toEqual(Array(size).fill(0))
    await consumption(ctx, claims, true)
    queries.mockClear()
    await processClaim(ctx, id, '归还')
    expect(queries.mock.calls.length).toBeLessThanOrEqual(7 + batches)
    expect(await balances('归还')).toEqual(Array.from({ length: size }, (_, i) => i + 1))

    const shared = await receive(ctx, { supplyId }, 10, {
      supplier: '共享',
      batchNo: uid(),
      unitCents: 100,
    })
    for (const qty of [4, 3]) {
      await exec(c, "UPDATE ls_task SET status='等待备品' WHERE id=?", [taskId])
      await processClaim(ctx, await claim(qty), '发放', { receiptId: shared.receiptId })
    }
    const waiting = await claim(1)
    await reassign(ctx, taskId, 3)
    expect(
      await one(c, 'SELECT remaining FROM ls_receipt WHERE id=?', [shared.receiptId]),
    ).toMatchObject({ remaining: 10 })
    expect(await one(c, 'SELECT qty FROM ls_supply WHERE id=?', [supplyId])).toMatchObject({
      qty: size + 10,
    })
    expect(await one(c, 'SELECT status FROM ls_claim WHERE id=?', [waiting])).toMatchObject({
      status: '已撤回',
    })
    expect(
      await one(
        c,
        "SELECT COUNT(*) n FROM ls_claim WHERE taskId=? AND status='已归还' AND returnedQty=qty",
        [taskId],
      ),
    ).toMatchObject({ n: 3 })
  }),
)
