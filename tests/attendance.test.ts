import { afterAll, expect, test } from 'vitest'
import { db, exec, insert, one, uid, world } from '../apps/server/src/db'
import {
  attendance,
  endDueShifts,
  globalSchedule,
  punch,
  reviewClockOut,
  schedule,
  shiftColumns,
  shiftRecords,
} from '../apps/server/src/attendance'
import { lockTerminal, terminalCode, validCode, validPunchScan } from '../apps/server/src/terminal'
import type { Context } from '../apps/server/src/context'
import { day, hour, libraryDay, minute, punchWindow, shiftTimes, terminal } from '../packages/shared'
import { csvText } from '../packages/shared/csv'

afterAll(() => db.end())

const hours = {
  startMinute: 480,
  endMinute: 1320,
  lateGraceMinutes: 5,
  earlyStartMinute: 240,
  requirePunchScan: false,
}
const date = libraryDay(Date.now())
const at = (h: number, m = 0) => date + h * hour + m * minute

// Isolate staff, schedule, terminal availability and notices inside the same rollback.
async function fixture(check: (admin: Context, worker: Context) => Promise<void>) {
  expect(['127.0.0.1', 'localhost']).toContain(process.env.DB_HOST)
  const c = await db.getConnection()
  try {
    await c.beginTransaction()
    const w = await world(c, true)
    w.emergency = null
    w.policy.terminalSeconds = 30
    const make = async (role: 'admin' | 'staff'): Promise<Context> => {
      const user = { id: uid(), name: '考勤回归', role, bot: 0, skills: '巡检', duty: '下班' }
      await insert(c, 'user', user)
      return { c, w, user, topics: new Set(), now: at(0) }
    }
    const admin = await make('admin')
    await globalSchedule(admin, hours)
    await check(admin, await make('staff'))
  } finally {
    await c.rollback()
    c.release()
  }
}

test('北京时间分界点与个人班次按较早者开放，跨日后回到加班窗口', () => {
  expect(punchWindow(at(3, 59), hours)).toMatchObject({ mode: '加班', nextOpen: at(4) })
  expect(punchWindow(at(4), hours).mode).toBe('提前')
  expect(punchWindow(at(8), hours)).toMatchObject({ mode: '常规', lateAfter: at(8, 5) })
  expect(punchWindow(at(22), hours)).toMatchObject({ mode: '加班', nextOpen: at(4) + day })
  expect(punchWindow(at(3), { ...hours, startMinute: 180 }).mode).toBe('常规')
})

test('公共终端刷新间隔、跨终端隔离、锁定、过期与人工输入权限', () => {
  const now = Date.now()
  const session = uid(),
    other = uid()
  const a = terminalCode(session, now + day, now, 5)
  const b = terminalCode(other, now + day, now + 1, 5)
  const proof = a.qr.split(':')[2],
    otherProof = b.qr.split(':')[2]
  expect(a.code).toBe(b.code)
  expect(proof).not.toBe(otherProof)
  expect(a.expires).toBe(now + 5000)
  expect(terminalCode(session, now + day, now + 3000, 5).qr).toBe(a.qr)
  expect(validCode(a.code, a.expires - 1, 5)).toBe(true)
  expect(validCode(a.code, a.expires, 5)).toBe(false)
  expect(validPunchScan(a.code, now, 5)).toBe(false)
  expect(validPunchScan(proof, now, 5)).toBe(true)
  expect(validPunchScan(proof, now, 60)).toBe(false)
  expect(validPunchScan(proof, a.expires, 5)).toBe(false)
  lockTerminal(session)
  expect(validPunchScan(proof, now + 1, 5)).toBe(false)
  expect(validPunchScan(otherProof, now + 1, 5)).toBe(true)
  const shortened = terminalCode(other, now + 4000, now + 2, 300)
  expect(shortened.expires).toBe(now + 4000)
  expect(validPunchScan(shortened.qr.split(':')[2], now + 4000, 300)).toBe(false)
  lockTerminal(other)
})

test('宽限的最后一毫秒正常，超过才迟到，改设置不回改，早退再上班不重复判定', () =>
  fixture(async (admin, worker) => {
    const {
      c,
      user: { id },
    } = worker
    const query = { staff: id, page: 1 }
    worker.now = at(8, 5)
    expect(await punch(worker, '上班')).toMatchObject({ isLate: false })
    worker.now = at(9)
    await expect(punch(worker, '加班')).rejects.toThrow(/已经在岗/)
    await expect(punch(worker, '下班', { reviewReason: '   ' })).rejects.toThrow(/早退原因/)
    await punch(worker, '下班', { reviewReason: '  突发情况  ' })
    const pending = await shiftRecords(c, { ...query, state: '待审核', reviewKind: '早退' })
    expect(pending).toMatchObject({
      total: 1,
      pendingReviews: 1,
      shifts: [{ reviewReason: '突发情况', isLate: 0, outScanned: 0, reviewDecision: '待审核' }],
    })
    const shiftId = pending.shifts[0].id
    await expect(reviewClockOut(worker, { shiftId, decision: '合理' })).rejects.toThrow(/管理员/)
    admin.now = at(9, 1)
    await reviewClockOut(admin, { shiftId, decision: '合理', note: '已核实' })
    await expect(reviewClockOut(admin, { shiftId, decision: '不合理' })).rejects.toThrow(/已审核/)
    expect(await shiftRecords(c, { ...query, state: '审核合理' })).toMatchObject({
      pendingReviews: 0,
      shifts: [{ reviewer: admin.user.id, reviewNote: '已核实', ended: at(9) }],
    })
    worker.now = at(10)
    await expect(punch(worker, '加班')).rejects.toThrow(/不能单独/)
    expect(await punch(worker, '上班')).toMatchObject({ resumed: true, isLate: false })
    worker.now = at(11)
    expect((await attendance(c, 1, id, worker.now)).totals[0]).toMatchObject({
      workMs: 115 * minute,
      late: 0,
      early: 1,
    })
    worker.now = at(8, 5) + day + 1
    expect(await punch(worker, '上班')).toMatchObject({ isLate: true })
    await globalSchedule(admin, { ...hours, lateGraceMinutes: 0 })
    expect(await shiftRecords(c, { ...query, state: '迟到' })).toMatchObject({
      total: 1,
      shifts: [{ lateGraceMinutes: 5 }],
    })
    await schedule(admin, { id, startMinute: 9 * 60, endMinute: 17 * 60, skills: ['巡检'] })
    worker.now = at(9) + day * 2 + 1
    expect(await punch(worker, '上班')).toMatchObject({ isLate: true })
    expect((await shiftRecords(c, query)).shifts[0]).toMatchObject({
      scheduleKind: '个人班次',
      lateGraceMinutes: 0,
      planned: at(17) + day * 2,
    })
  }))

test('单独加班在提前打卡分界结束，延时下班只补实际时间，不重复结算或覆盖新班次', () =>
  fixture(async (admin, worker) => {
    const {
      c,
      user: { id },
    } = worker
    const query = { staff: id, page: 1 }
    worker.now = at(3, 50)
    await punch(worker, '加班', { minutes: 60 })
    worker.now = at(4)
    await punch(worker, '上班')
    const [regular, night] = (await shiftRecords(c, query)).shifts
    expect(night).toMatchObject({ ended: at(4), reason: '加班结束', isLate: null })
    expect(shiftTimes(night, worker.now).extraMs).toBe(10 * minute)
    expect(regular.isLate).toBe(0)
    worker.now = at(12)
    await punch(worker, '休息')
    worker.now = at(12, 20)
    await punch(worker, '返岗')
    worker.now = at(22, 30)
    await endDueShifts(worker)
    expect((await attendance(c, 1, id, worker.now)).delayedClockOut?.shiftId).toBe(regular.id)
    await expect(punch(worker, '下班', { shiftId: night.id })).rejects.toThrow(/班次/)
    expect(await punch(worker, '下班', { shiftId: regular.id })).toMatchObject({
      delayedMs: 30 * minute,
    })
    await expect(punch(worker, '下班', { shiftId: regular.id })).rejects.toThrow(/班次/)
    const {
      shifts: [supplement],
    } = await shiftRecords(c, { ...query, state: '延时下班' })
    expect(shiftTimes(supplement, worker.now)).toMatchObject({
      workMs: 18 * hour + 10 * minute,
      extraMs: 30 * minute,
      restMs: 20 * minute,
    })
    worker.now = at(8) + day
    await punch(worker, '上班')
    worker.now = at(2) + 2 * day
    await endDueShifts(worker)
    expect((await attendance(c, 1, id, worker.now)).delayedClockOut?.planned).toBe(at(22) + day)
    worker.now = at(4) + 2 * day
    expect((await attendance(c, 1, id, worker.now)).delayedClockOut).toBeNull()
    await expect(punch(worker, '下班')).rejects.toThrow(/班次/)
    await globalSchedule(admin, { ...hours, earlyStartMinute: 300 })
    await punch(worker, '加班')
    await expect(punch(worker, '下班', { shiftId: regular.id })).rejects.toThrow(/班次/)
  }))

test('扫码打卡拦截旁路，早退免扫，未扫码下班必须有独立的审核记录，扫码下班不误入待审', () =>
  fixture(async (admin, worker) => {
    const {
      c,
      user: { id },
    } = worker
    const query = { staff: id, page: 1 }
    const session = uid()
    const proof = () => terminalCode(session, worker.now + day, worker.now).qr.split(':')[2]
    await exec(c, 'DELETE FROM ls_closed WHERE target IN (?)', [['ALL', 'F01', terminal]])
    await exec(c, 'UPDATE ls_issue SET blocking=0 WHERE target IN (?)', [['ALL', 'F01', terminal]])
    await globalSchedule(admin, { ...hours, requirePunchScan: true })
    await globalSchedule(admin, { startMinute: 480, endMinute: 1320 })
    worker.now = at(8)
    await expect(punch(worker, '上班', { withoutScan: true, reviewReason: '提前到馆' })).rejects.toThrow(
      /仅下班/,
    )
    await expect(punch(worker, '上班')).rejects.toThrow(/扫码|扫描/)
    const stale = proof()
    worker.now += 31000
    await expect(punch(worker, '上班', { scanToken: stale })).rejects.toThrow(/扫描/)
    await insert(c, 'closed', { target: terminal, created: worker.now })
    await expect(punch(worker, '上班', { scanToken: proof() })).rejects.toThrow(/关闭/)
    await exec(c, 'DELETE FROM ls_closed WHERE target=?', [terminal])
    await punch(worker, '上班', { scanToken: proof() })
    worker.now = at(10)
    await insert(c, 'closed', { target: terminal, created: worker.now })
    await punch(worker, '下班', { reviewReason: '临时病假' })
    await exec(c, 'DELETE FROM ls_closed WHERE target=?', [terminal])
    await expect(punch(worker, '上班')).rejects.toThrow(/扫描/)
    await punch(worker, '上班', { scanToken: proof() })
    worker.now = at(22, 15)
    await endDueShifts(worker)
    await expect(punch(worker, '下班', { reviewReason: '试图绕过扫码' })).rejects.toThrow(/扫描/)
    await expect(punch(worker, '下班', { withoutScan: true })).rejects.toThrow(/未扫码下班原因/)
    await punch(worker, '下班', { withoutScan: true, reviewReason: '设备故障' })
    const review = await shiftRecords(c, { ...query, state: '待审核', reviewKind: '未扫码下班' })
    expect(review).toMatchObject({
      total: 1,
      pendingReviews: 2,
      shifts: [{ inScanned: 1, outScanned: 0, reviewReason: '设备故障', reason: '延时下班' }],
    })
    admin.now = worker.now + 1000
    await reviewClockOut(admin, {
      shiftId: review.shifts[0].id,
      decision: '不合理',
      note: '未找到故障记录',
    })
    const reviewed = await shiftRecords(c, { ...query, state: '审核不合理' })
    expect(reviewed.total).toBe(1)
    expect(csvText(reviewed.shifts, shiftColumns(admin.now))).toContain('未找到故障记录')
    await expect(punch(worker, '加班', { withoutScan: true })).rejects.toThrow(/仅下班/)
    worker.now = at(23)
    await punch(worker, '加班', { scanToken: proof() })
    worker.now += 10 * minute
    await expect(punch(worker, '下班')).rejects.toThrow(/扫描/)
    await punch(worker, '下班', { scanToken: proof() })
    const last = await shiftRecords(c, query)
    expect(last.shifts[0]).toMatchObject({ outScanned: 1, inScanned: 1, reviewKind: null })
    expect(last.pendingReviews).toBe(1)
    expect((await attendance(c, 1, id, worker.now)).totals[0]).toMatchObject({
      early: 1,
      late: 0,
      extraMs: 25 * minute,
    })
    expect(
      await one(c, 'SELECT COUNT(*) n FROM ls_clock_out_review WHERE reviewer=?', [admin.user.id]),
    ).toMatchObject({ n: 1 })
    lockTerminal(session)
  }))
