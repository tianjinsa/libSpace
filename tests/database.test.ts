import { processClaim, receive } from '../apps/server/src/inventory'
import { test, expect, afterAll } from 'vitest'
import { db, world, rows, one, exec, uid } from '../apps/server/src/db'
import { type Context, availability } from '../apps/server/src/context'
import {
  getBook,
  borrow,
  giveBack,
  requestBook,
  restock,
  movePlan,
  intake,
} from '../apps/server/src/books'
import { operate, undo, reassign, reportIssue, relevant, taskList } from '../apps/server/src/tasks'
import {
  reserve,
  release,
  checkIn,
  correct,
  expire,
  statistics,
  cancelAffected,
} from '../apps/server/src/study'
import { issueCode } from '../apps/server/src/terminal'
import { day, minute, hour, bookingStep, bookingBounds, libraryDay } from '../packages/shared'
import { effects } from '../packages/algorithms'
import { createTask } from '../apps/server/src/dispatch'
import { punch, endDueShifts, refreshDuties, attendance } from '../apps/server/src/attendance'
import { configure } from '../apps/server/src/simulation'
import { assignRides } from '../apps/server/src/lifts'
import { admitReaders } from '../apps/server/src/admissions'
import { commitVisits, resetVisits, traffic } from '../apps/server/src/traffic'
import { overview } from '../apps/server/src/views'
import { resources, publicShelves } from '../packages/spatial'
import type { Booking, User, Task, Claim } from '../packages/shared'

afterAll(() => db.end())
test('开发库事务内合并验证预约、库存、任务、备品和撤回，结束时回滚', async () => {
  expect(['localhost', '127.0.0.1']).toContain(process.env.DB_HOST)
  const c = await db.getConnection()
  try {
    await c.beginTransaction()
    const w = await world(c, true),
      now = bookingBounds(Date.now()).first
    // Dedicated readers, worker, stock and titles exist only inside the rolled-back transaction.
    const keys: Record<string, string> = { student: uid(), student2: uid(), worker: uid() }
    await exec(c, 'INSERT INTO ls_user(id,name,role,skills) VALUES ?', [
      [
        [keys.student, '预约测试甲', 'student', ''],
        [keys.student2, '预约测试乙', 'student', ''],
        [keys.worker, '事务馆员', 'staff', '维修,巡检,图书,保洁'],
      ],
    ])
    await exec(c, "UPDATE ls_user SET duty='休息' WHERE role='staff' AND bot=0 AND id<>?", [keys.worker])
    // Future simulated reservations can cover every meeting room. Exclude them
    // only in this rollback transaction so the synthetic clock can advance safely.
    await exec(
      c,
      `UPDATE ls_booking b JOIN ls_user u ON u.id=b.userId SET b.status='系统取消'
       WHERE u.bot=1 AND b.status IN ('已预约','已签到')`,
    )
    await exec(c, "UPDATE ls_supply SET qty=2 WHERE id='S05'")
    const users = await rows<User>(c, 'SELECT id,name,role,bot,duty,skills FROM ls_user WHERE bot=0')
    const who = (id: string, time = now): Context => ({
      c,
      w,
      now: time,
      user: users.find((u) => u.id === (keys[id] ?? id))!,
      topics: new Set(),
    })
    const student = who('student'),
      another = who('student2'),
      admin = who('admin')
    w.policy = { period: 30, threshold: 3, warning: 2, banDays: 7 }
    w.simulation.running = false
    await exec(c, 'INSERT INTO ls_shift(id,userId,started,planned,untilAt) VALUES (?,?,?,?,?)', [
      uid(),
      keys.worker,
      now,
      now + 8 * hour,
      now + 8 * hour,
    ])
    const job = async (id: string) => one<Task>(c, 'SELECT * FROM ls_task WHERE id=?', [id])
    const step = async (id: string, action: string, options = {}) => {
      const t = await job(id)
      expect(t.assignee).toBeTruthy()
      await operate(who(t.assignee!), id, t.version, action, options)
    }
    const reverse = async (id: string) => {
      const t = await job(id)
      await undo(who(t.assignee!), id, t.version)
    }
    const begin = async (id: string) => {
      await step(id, '接收')
      await step(id, '开始')
    }
    const state = await availability(c, w)
    const busy = new Set(
      (
        await rows<{ target: string }>(
          c,
          "SELECT target FROM ls_booking WHERE status IN ('已预约','已签到')",
        )
      ).map((b) => b.target),
    )
    const clear = resources.filter(
      (p) => !busy.has(p.id) && !effects(p.id, state).blocked && !effects(p.id, state).faults.length,
    )
    const seat = clear.find((p) => p.kind === 'seat' && p.power)!,
      room = clear.find((p) => p.kind === 'room')!
    expect(seat && room).toBeTruthy()
    const code = issueCode(now)
    await expect(reserve(student, seat.id, now + 5 * minute, now + hour, 1)).rejects.toThrow(/15 分钟/)
    await expect(reserve(student, room.id, now, now + 46 * minute, 1)).rejects.toThrow(/15 分钟/)
    await expect(reserve(student, room.id, now - bookingStep, now + hour, 1)).rejects.toThrow(
      /7 个自然日/,
    )
    const finalStart = bookingBounds(now).last
    await expect(
      reserve(student, seat.id, finalStart + bookingStep, finalStart + hour, 1),
    ).rejects.toThrow(/7 个自然日/)
    const last = await reserve(student, seat.id, finalStart, finalStart + hour, 1)
    await release(student, last.id)
    const slot = await reserve(student, seat.id, now + bookingStep, now + hour, 1, true)
    const adjacent = await reserve(another, seat.id, now + hour, now + 2 * hour, 1)
    await release(another, adjacent.id)
    await expect(reserve(another, seat.id, now, now + hour, 1)).rejects.toThrow(/重叠/)
    await expect(reserve(student, room.id, now, now + hour, 2)).rejects.toThrow(/重叠/)
    await expect(checkIn(who('student', now + 31000), slot.id, code.code)).rejects.toThrow(/过期/)
    await expect(checkIn(another, slot.id, code.code)).rejects.toThrow()
    await checkIn(student, slot.id, code.code)
    await expect(checkIn(student, slot.id, code.code)).rejects.toThrow()
    await release(who('student', now + 15 * minute), slot.id)
    await expect(reserve(another, room.id, now, now + hour, 20)).rejects.toThrow(/容纳/)
    const meeting = await reserve(another, room.id, now, now + hour, 2)
    await checkIn(who('student2', now + 1000), meeting.id, code.code)
    const cancel = await reserve(student, seat.id, now + hour, now + 2 * hour, 1)
    await cancelAffected(admin, [seat.floor], '应急测试')
    expect((await one<Booking>(c, 'SELECT * FROM ls_booking WHERE id=?', [cancel.id])).status).toBe(
      '系统取消',
    )
    await expire(who('admin', now + hour), now + hour - 1000)
    expect((await one<Booking>(c, 'SELECT * FROM ls_booking WHERE id=?', [meeting.id])).status).toBe(
      '已完成',
    )
    const missed: string[] = []
    for (let i = 1; i <= 3; i++) {
      const start = now + i * day
      const b = await reserve(who('student', start), seat.id, start, start + hour, 1)
      missed.push(b.id)
      await expire(who('admin', start + 31 * minute), start + 31 * minute - 1000)
      await expire(who('admin', start + 32 * minute), start + 32 * minute - 1000)
    }
    expect((await statistics(c, w.policy, keys.student))[0].missed).toBe(3)
    await expect(reserve(student, seat.id, now, now + hour, 1)).rejects.toThrow(/限制/)
    const later = now + 12 * day
    await reserve(who('student', later), seat.id, later, later + hour, 1)
    await correct(who('admin', now + 4 * day), missed[2], '系统异常')
    expect((await statistics(c, w.policy, keys.student))[0].banUntil).toBe(0)
    const hold = await createTask(admin, {
      kind: '维修',
      target: seat.id,
      detail: '测试暂时离岗',
      assignee: keys.worker,
    })
    const backup = await createTask(admin, {
      kind: '维修',
      target: seat.id,
      detail: '测试多待办',
      assignee: keys.worker,
    })
    await step(hold, '申请转派', { report: '临时请假，请同事接替' })
    expect((await job(hold)).status).toBe('等待转派')
    await reverse(hold)
    expect((await job(hold)).status).toBe('待接收')
    await begin(hold)
    await step(backup, '接收')
    await expect(step(backup, '开始')).rejects.toThrow(/先暂停/)
    await step(hold, '申请转派', { report: '已断电，等待后续检查' })
    await step(backup, '开始')
    await expect(reverse(hold)).rejects.toThrow(/先暂停/)
    await step(backup, '完成')
    await reassign(admin, hold, (await job(hold)).version, 'staff')
    expect(await job(hold)).toMatchObject({ status: '待接收', assignee: 'staff', report: '' })
    await expect(operate(who('worker'), hold, (await job(hold)).version, '接收')).rejects.toThrow(/无权/)
    await reassign(admin, hold, (await job(hold)).version)
    const issue = await reportIssue(student, seat.parent, '供电', '桌面供电异常')
    await reportIssue(another, seat.floor, '网络', '网络不通')
    expect((await relevant(student, seat.id)).length).toBeGreaterThanOrEqual(2)
    const t = issue.task
    await step(t, '接收')
    await reverse(t)
    expect((await job(t)).status).toBe('待接收')
    await step(t, '接收')
    await step(t, '开始')
    await reverse(t)
    expect((await job(t)).status).toBe('待执行')
    await step(t, '开始')
    await step(t, '暂停')
    await reverse(t)
    expect((await job(t)).status).toBe('执行中')
    await step(t, '暂停')
    await step(t, '继续')
    await reverse(t)
    await step(t, '继续')
    const claim = () => one<Claim>(c, "SELECT * FROM ls_claim WHERE taskId=? AND status='待处理'", [t])
    await step(t, '申请备品', { supplyId: 'S01', qty: 2 })
    await reverse(t)
    expect(await claim()).toBeUndefined()
    await step(t, '申请备品', { supplyId: 'S05', qty: 3 })
    const r = await claim()
    await expect(processClaim(admin, r.id, '发放')).rejects.toThrow(/不足/)
    await receive(admin, { supplyId: 'S05' }, 5, {
      supplier: '事务供货商',
      batchNo: uid(),
      unitCents: 2500,
    })
    await processClaim(admin, r.id, '发放')
    await expect(processClaim(admin, r.id, '发放')).rejects.toThrow()
    await step(t, '继续')
    await step(t, '完成', { report: '替换电源模块' })
    expect((await availability(c, w)).faults.some((f) => f.target === seat.parent)).toBe(false)
    expect((await availability(c, w)).faults.some((f) => f.target === seat.floor)).toBe(true)
    await reverse(t)
    expect((await job(t)).report).toBe('替换电源模块')
    expect((await relevant(student, seat.id)).length).toBeGreaterThanOrEqual(2)
    await processClaim(who((await job(t)).assignee!), r.id, '归还')
    const cleanup = await reportIssue(student, room.id, '卫生', '检查桌面')
    await step(cleanup.task, '接收')
    await expect(step(cleanup.task, '开始')).rejects.toThrow(/暂停或完成/)
    await step(t, '完成', { report: '复查已通过' })
    const completed = await job(t)
    const search = {
      state: '已完成',
      page: 1,
      q: t,
      kind: completed.kind,
      from: completed.changed,
      until: completed.changed + 1,
      order: 'earliest',
    }
    expect(await taskList(c, undefined, search)).toMatchObject({
      total: 1,
      tasks: [{ id: t, completedAt: completed.changed, report: '复查已通过' }],
    })
    expect((await taskList(c, completed.assignee!, search)).total).toBe(1)
    expect((await taskList(c, keys.student, search)).total).toBe(0)
    expect(
      (await taskList(c, undefined, { ...search, from: undefined, until: completed.changed })).total,
    ).toBe(0)
    expect((await taskList(c, undefined, { ...search, kind: '保洁' })).total).toBe(0)
    const newTitle = (quantity: number, allocated: number) =>
      intake(admin, {
        title: '测试馆藏',
        purchase: { supplier: '事务供货商', batchNo: uid(), unitCents: 4350 },
        isbn: 'LS-' + uid(),
        category: '历史',
        publisher: '模拟',
        summary: '事务回滚测试',
        author: '测试',
        quantity,
        allocated,
      })
    const title = await newTitle(6, 6)
    const incoming = async (bookId: string) =>
      one<Task>(
        c,
        "SELECT * FROM ls_task WHERE bookId=? AND kind='上架' AND status NOT IN ('已完成','已取消')",
        [bookId],
      )
    const initial = await incoming(title.id)
    await begin(initial.id)
    await step(initial.id, '完成')
    const b = await getBook(c, title.id),
      l = await borrow(student, b.id)
    expect((await getBook(c, b.id)).available).toBe(b.available - 1)
    await giveBack(student, l.id)
    expect((await getBook(c, b.id)).pending).toBe(1)
    const shelve = await incoming(title.id)
    await begin(shelve.id)
    await step(shelve.id, '完成')
    expect((await getBook(c, b.id)).available).toBe(b.available)
    await reverse(shelve.id)
    expect((await getBook(c, b.id)).pending).toBe(1)
    await step(shelve.id, '完成')
    const loan = await borrow(student, b.id)
    expect(loan.copyId).toBe(l.copyId)
    await expect(reverse(shelve.id)).rejects.toThrow(/副本/)
    const internal = await newTitle(3, 0)
    const pickupRequest = await requestBook(student, internal.id)
    await begin(pickupRequest.id)
    await step(pickupRequest.id, '完成')
    const task = await job(pickupRequest.id)
    await expect(borrow(another, internal.id, task.copyId!)).rejects.toThrow()
    await borrow(student, internal.id, task.copyId!)
    const planned = await newTitle(9, 6)
    const delivery = await incoming(planned.id)
    await begin(delivery.id)
    await step(delivery.id, '完成', { actual: 3, report: '另三册转内部' })
    expect(await getBook(c, planned.id)).toMatchObject({ pending: 0, storage: 6, available: 3 })
    await reverse(delivery.id)
    expect(await getBook(c, planned.id)).toMatchObject({ pending: 6, storage: 3, available: 0 })
    await step(delivery.id, '完成', { actual: 3, report: '另三册转内部' })
    const other = await getBook(c, planned.id)
    const refill = await restock(admin, other, 3)
    expect(await getBook(c, other.id)).toMatchObject({ incoming: 3, storage: 3 })
    await expect(restock(admin, await getBook(c, other.id), 1)).rejects.toThrow(/空间/)
    await begin(refill!)
    await step(refill!, '完成', { actual: 2, report: '实际补充两册' })
    expect(await getBook(c, other.id)).toMatchObject({ available: 5, incoming: 0, storage: 4 })
    await reverse(refill!)
    expect(await getBook(c, other.id)).toMatchObject({ available: 3, storage: 3, incoming: 3 })
    await reassign(admin, refill!, (await job(refill!)).version)
    expect((await getBook(c, other.id)).storage).toBe(other.storage)
    const free = publicShelves.find(
      (p) => p.design === 'reserve' && p.id !== other.shelf && p.id !== b.shelf,
    )!
    const moving = await movePlan(admin, other.id, 18, free.id, 1)
    await expect(movePlan(admin, title.id, 7, free.id, 2)).rejects.toThrow(/连续/)
    await begin(moving.id!)
    await step(moving.id!, '完成')
    expect(await getBook(c, other.id)).toMatchObject({ allocated: 18, span: 2, shelf: free.id })
    await reverse(moving.id!)
    expect((await getBook(c, other.id)).shelf).toBe(other.shelf)
    const data = await newTitle(4, 3)
    expect(await getBook(c, data.id)).toMatchObject({ pending: 3, storage: 1 })
    const cancelled = await incoming(data.id)
    await reassign(admin, cancelled.id, cancelled.version)
    expect(await getBook(c, data.id)).toMatchObject({ pending: 0, storage: 4 })
    const partial = await overview(c, w, student.user, ['lifts'])
    expect(Object.keys(partial).sort()).toEqual(['lifts', 'revision'])
    expect(Object.keys(partial.lifts!)).toHaveLength(3)
    const failure = await reportIssue(another, 'F02-EL02', '电梯', '无法开门')
    expect((await relevant(student, 'F06-EL02')).some((i) => i.id === failure.id)).toBe(true)
    expect((await relevant(student, 'F06-EL03')).some((i) => i.id === failure.id)).toBe(false)
    const off = await reserve(
      who('student2', now + 6 * day),
      room.id,
      now + 6 * day,
      now + 6 * day + hour,
      3,
    )
    await exec(c, "INSERT IGNORE INTO ls_closed(target,created) VALUES ('F01-K01',?)", [now])
    await expire(who('admin', now + 6 * day + 31 * minute), now + 6 * day + 31 * minute - 5)
    expect((await one<Booking>(c, 'SELECT status FROM ls_booking WHERE id=?', [off.id])).status).toBe(
      '系统取消',
    )
    await step(moving.id!, '暂停')
    const shiftJob = await createTask(admin, {
      target: seat.id,
      kind: '巡检',
      detail: '下班暂停',
      assignee: keys.worker,
    })
    const shift = who('worker')
    await operate(shift, shiftJob, 0, '接收')
    await refreshDuties(shift)
    expect(await one(c, 'SELECT duty FROM ls_user WHERE id=?', [keys.worker])).toMatchObject({
      duty: '工作中',
    })
    await operate(shift, shiftJob, 1, '开始')
    // Exercise a genuine after-hours session, independent of the wall clock and local policies.
    await exec(c, 'UPDATE ls_shift_default SET requirePunchScan=0 WHERE id=1')
    await exec(c, 'INSERT INTO ls_schedule(userId,startMinute,endMinute) VALUES (?,480,1320)', [
      keys.worker,
    ])
    const after = who('worker', now + 8 * hour + 1)
    await endDueShifts(after)
    expect(await job(shiftJob)).toMatchObject({ status: '已暂停', assignee: keys.worker })
    await expect(operate(after, shiftJob, 3, '继续')).rejects.toThrow(/上班/)
    await expect(undo(after, shiftJob, 3)).rejects.toThrow(/考勤/)
    after.now = Math.max(after.now, libraryDay(after.now) + 23 * hour)
    await punch(after, '加班', { minutes: 30 })
    await operate(after, shiftJob, 3, '继续')
    await operate(after, shiftJob, 4, '完成', { report: '加班完成' })
    await punch(after, '下班')
    const report = await attendance(c, 1, keys.worker)
    expect(report.totals[0].pauses).toBe(1)
    expect(report.history.some((s) => s.reason === '到点下班' && s.stopped === 1)).toBe(true)
    await configure(admin, { running: true })
    const robot = await one<User>(
      c,
      "SELECT id,name,role,bot,duty,skills FROM ls_user WHERE role='student' AND bot=1 LIMIT 1",
    )
    const demo = await reportIssue({ ...student, user: robot }, room.id, '卫生', '测试 ' + uid())
    const before = await job(demo.task)
    expect(before.assignee).toMatch(/^worker/)
    await configure(admin, { running: false })
    expect((await job(demo.task)).assignee).toBe(before.assignee)

    // At 10:08 a walk-in and a reservation for a later day have different
    // lifetimes. Keep this clock beyond existing bookings in the fixture.
    const today = libraryDay(now) + 10 * day
    const at = today + 10 * hour + 8 * minute
    const mock: Context = { ...who('admin', at), visits: [] }
    await configure(mock, { running: true, mode: '考试周', population: 2400, speed: 10, movement: true })
    const sample = () => 0.47
    await admitReaders(mock, sample)
    const scheduledVisits = await rows<Booking>(
      c,
      'SELECT target,starts,ends,status,checked FROM ls_booking WHERE created=?',
      [at],
    )
    expect(
      scheduledVisits.every(
        (b) => b.status === '已预约' && b.checked == null && b.starts % bookingStep === 0,
      ),
    ).toBe(true)
    expect(scheduledVisits.some((b) => b.starts >= at + 15 * minute && b.starts < today + day)).toBe(
      true,
    )
    const days = new Set(scheduledVisits.map((b) => (libraryDay(b.starts) - today) / day))
    expect([...days].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(mock.visits).toHaveLength(0)
    mock.now += 1800
    await admitReaders(mock, sample)
    const inbound = mock.visits!.filter((v) => v.kind === 'in')
    expect(inbound.length).toBeGreaterThan(0)
    expect(assignRides(w.lifts, inbound, await availability(c, w))).toBe(true)
    const first = inbound.find((v) => v.ride)!
    expect(first.ride!.ready).toBeGreaterThan(first.at)
    commitVisits(inbound)
    const publicTrips = traffic(true, true)
    expect(
      publicTrips.visits.every(
        (v) => !('booking' in v) && !('userId' in v) && !('earliest' in v) && !('returnTime' in v),
      ),
    ).toBe(true)
    expect(traffic(true, true, publicTrips.cursor).visits).toHaveLength(0)
    expect(traffic(true, false).visits).toHaveLength(0)
    const seatState = () =>
      one<Booking>(c, 'SELECT status,checked FROM ls_booking WHERE id=?', [first.booking])
    expect(await seatState()).toMatchObject({ status: '已预约', checked: null })
    mock.now = first.end! + 1
    mock.visits = []
    await admitReaders(mock, sample)
    expect(await seatState()).toMatchObject({ status: '已签到', checked: mock.now })
  } finally {
    resetVisits()
    await c.rollback()
    c.release()
  }
})
