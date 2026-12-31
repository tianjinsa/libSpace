import {
  attendancePageSize,
  reviewDecisions,
  reviewKinds,
  punchWindow,
  terminal,
  type ClockPolicy,
  type WorkHours,
  type AttendanceHistory,
  type AttendanceQuery,
  type AttendanceShift,
  type AttendanceChange,
  shiftTimes,
  libraryDay,
  day,
  minute,
  type Shift,
  type StaffTotals,
  type Attendance,
  type DelayedClockOut,
  type Task,
} from '../../../packages/shared'
import { ensure, exec, insert, notice, one, rows, uid, type Conn } from './db'
import { change, requireOpen, type Context } from './context'
import { validPunchScan } from './terminal'
import { csvTime, type CsvColumns } from '../../../packages/shared/csv'
import { assignPending } from './dispatch'

const readShift = (c: Conn, id: string) =>
  one<Shift>(c, 'SELECT * FROM ls_shift WHERE activeUser=?', [id])
async function workHours(c: Conn, id: string) {
  const hours = await one<
    WorkHours & ClockPolicy & { independent: number; workPost: string; requirePunchScan: number }
  >(
    c,
    `SELECT COALESCE(s.startMinute,d.startMinute) startMinute,COALESCE(s.endMinute,d.endMinute) endMinute,
   d.lateGraceMinutes,d.earlyStartMinute,d.requirePunchScan, COALESCE(u.workPost,'未设置') workPost, s.userId IS NOT NULL independent
    FROM ls_shift_default d JOIN ls_user u ON u.id=? LEFT JOIN ls_schedule s ON s.userId=u.id WHERE d.id=1`,
    [id],
  )
  ensure(hours, '未配置全馆工作时间')
  return hours
}
function rest(s: Shift, at: number) {
  return {
    restMs: s.restMs + (s.resting ? Math.max(0, at - s.resting) : 0),
    restExtra: s.restExtra + (s.resting ? Math.max(0, at - Math.max(s.resting, s.planned)) : 0),
    resting: null,
  }
}

// A batch can contain different shift boundaries. Keep each worker's own
// effective pause time and reason in both the task and its history.
type Pause = { userId: string; reason: string; at: number }
async function pauseWork(ctx: Context, pauses: Pause[]) {
  const byUser = new Map(pauses.map((p) => [p.userId, p]))
  const tasks = await rows<Pick<Task, 'id' | 'kind' | 'target' | 'version'> & { assignee: string }>(
    ctx.c,
    "SELECT id,assignee,version,kind,target FROM ls_task WHERE assignee IN (?) AND status='执行中'",
    [[...byUser.keys()]],
  )
  const stopped = new Map<string, number>()
  if (!tasks.length) return stopped
  const history = [],
    notices = []
  const snapshot = JSON.stringify({ status: '执行中', automatic: true })
  for (const t of tasks) {
    const { userId, reason, at } = byUser.get(t.assignee)!
    stopped.set(userId, (stopped.get(userId) ?? 0) + 1)
    history.push([uid(), t.id, userId, reason + '暂停', at, t.version + 1, snapshot])
    notices.push([
      uid(),
      userId,
      t.target + ' · ' + t.kind + '因' + reason + '已暂停，可重新上班或加班后继续。',
      ctx.now,
      t.id,
    ])
  }
  const match = tasks.map(() => 'WHEN ? THEN ?').join(' ')
  await exec(
    ctx.c,
    `UPDATE ls_task SET status='已暂停',version=version+1,changed=CASE id ${match} END WHERE id IN (?)`,
    [...tasks.flatMap((t) => [t.id, byUser.get(t.assignee)!.at]), tasks.map((t) => t.id)],
  )
  await exec(ctx.c, 'INSERT INTO ls_history(id,taskId,actor,action,created,version,snapshot) VALUES ?', [
    history,
  ])
  await exec(ctx.c, 'INSERT INTO ls_notice(id,recipient,body,created,linkId) VALUES ?', [notices])
  change(ctx, 'news')
  return stopped
}

type Departure = { shift: Shift; reason: string; at: number; outScanned?: number | null }
async function finish(ctx: Context, departures: Departure[]) {
  const pauses = departures.map(({ shift, reason, at }) => ({ userId: shift.userId, reason, at }))
  const stopped = await pauseWork(ctx, pauses)
  const changes = departures.map(({ shift, reason, at, outScanned }) => ({
    id: shift.id,
    ...rest(shift, at),
    ended: at,
    reason,
    stopped: stopped.get(shift.userId) ?? 0,
    outScanned: outScanned ?? null,
  }))
  const changed = await exec(
    ctx.c,
    `UPDATE ls_shift s JOIN JSON_TABLE(?, '$[*]' COLUMNS(
    id CHAR(36) CHARACTER SET utf8mb4 PATH '$.id', restMs BIGINT PATH '$.restMs', restExtra BIGINT PATH '$.restExtra',
    ended BIGINT PATH '$.ended', reason VARCHAR(40) PATH '$.reason', stopped INT PATH '$.stopped',
    outScanned INT PATH '$.outScanned'
  )) d ON d.id=s.id SET s.restMs=d.restMs,s.restExtra=d.restExtra,s.resting=NULL,
    s.ended=d.ended,s.reason=d.reason,s.stopped=d.stopped,s.outScanned=d.outScanned
    WHERE s.ended IS NULL`,
    [JSON.stringify(changes)],
  )
  ensure(changed === departures.length, '班次已结束或变更，请刷新考勤')
  await exec(ctx.c, "UPDATE ls_user SET duty='下班' WHERE id IN (?)", [pauses.map((p) => p.userId)])
  change(ctx, 'staff', 'attendance')
}

export async function endDueShifts(ctx: Context) {
  const list = await rows<Shift>(ctx.c, 'SELECT * FROM ls_shift WHERE ended IS NULL AND untilAt<=?', [
    ctx.now,
  ])
  for (let i = 0; i < list.length; i += 300)
    await finish(
      ctx,
      list.slice(i, i + 300).map((shift) => ({
        shift,
        reason: shift.untilAt > shift.planned ? '加班结束' : '到点下班',
        at: shift.untilAt,
      })),
    )
}
export async function ensureOnDuty(ctx: Context) {
  if (ctx.user.bot) return
  const s = await readShift(ctx.c, ctx.user.id)
  ensure(s && s.untilAt > ctx.now, '请先打卡上班或开启加班')
  ensure(!s.resting, '请先结束休息')
}

// The scheduler still stops work on time. A staff member who actually stayed
// can confirm the end of the most recent shift until the next clock-in window.
// Do not search past another shift or let a later start overlap this interval.
async function delayedClockOut(c: Conn, id: string, now: number): Promise<DelayedClockOut | null> {
  const s = await one<Shift>(
    c,
    'SELECT id,planned,plannedStart,ended,reason,earlyStartMinute FROM ls_shift WHERE userId=? ORDER BY started DESC,id DESC LIMIT 1',
    [id],
  )
  if (
    !s ||
    s.reason !== '到点下班' ||
    s.ended !== s.planned ||
    s.plannedStart == null ||
    s.earlyStartMinute == null ||
    s.planned > now
  )
    return null
  const expires = Math.min(s.plannedStart, libraryDay(s.planned) + s.earlyStartMinute * minute) + day
  if (now >= expires) return null
  const current = punchWindow(now, await workHours(c, id))
  if (current.mode !== '加班' || (current.opens > s.planned && now >= current.opens)) return null
  return { shiftId: s.id, planned: s.planned, expires: Math.min(expires, current.nextOpen) }
}

// This projection is refreshed in the same transaction as an operation,
// reassignment or undo. Accepted jobs stay distinct from jobs awaiting acceptance.
export async function refreshDuties(ctx: Context) {
  if (ctx.user.bot || !ctx.topics.has('staff')) return
  await exec(
    ctx.c,
    `UPDATE ls_user u LEFT JOIN ls_shift s ON s.activeUser=u.id
    SET u.duty=CASE WHEN s.id IS NULL OR s.untilAt<=? THEN '下班'
    WHEN s.resting IS NOT NULL THEN '休息'
    WHEN EXISTS(SELECT 1 FROM ls_task t WHERE t.assignee=u.id AND t.status IN ('待执行','执行中')) THEN '工作中'
    ELSE '空闲' END WHERE u.role='staff' AND u.bot=0`,
    [ctx.now],
  )
  change(ctx, 'attendance')
}
type PunchInput = {
  minutes?: number
  reviewReason?: string
  withoutScan?: boolean
  shiftId?: string
  scanToken?: string
}
type Hours = Awaited<ReturnType<typeof workHours>>

async function verifyPunch(ctx: Context, hours: Hours, input: PunchInput) {
  if (!hours.requirePunchScan) return 0
  ensure(
    validPunchScan(input.scanToken ?? '', ctx.now, ctx.w.policy.terminalSeconds),
    '请扫描公共终端当前的签到二维码，旧码或手输数字无效',
    400,
  )
  await requireOpen(ctx, terminal)
  return 1
}

async function arrive(ctx: Context, hours: Hours, extra: boolean, input: PunchInput) {
  const {
    c,
    now,
    user: { id },
  } = ctx
  const minutes = input.minutes ?? 60
  const scan = await verifyPunch(ctx, hours, input)
  let isLate = false,
    resumed = false
  const { start, close, mode, nextOpen } = punchWindow(now, hours)
  ensure(!extra || mode === '加班', '当前可打卡上班，不能单独开启加班')
  ensure(
    extra || mode !== '加班',
    now < start ? '尚未到提前打卡时间，可选择加班' : '已过今日下班时间，可选择加班',
  )
  // Returning after a recorded early departure starts a new work interval.
  // Keep the first arrival verdict and do not count the off-site gap as work.
  if (!extra)
    resumed = !!(await one(
      c,
      `SELECT 1 FROM ls_shift s JOIN ls_clock_out_review e ON e.shiftId=s.id
     WHERE e.kind='早退' AND s.userId=? AND s.started>=? AND s.plannedStart=? AND s.planned=? LIMIT 1`,
      [id, libraryDay(now), start, close],
    ))
  const planned = extra ? now : close
  await insert(c, 'shift', {
    id: uid(),
    userId: id,
    started: now,
    workPost: hours.workPost,
    plannedStart: extra ? null : start,
    lateGraceMinutes: extra ? null : hours.lateGraceMinutes,
    earlyStartMinute: hours.earlyStartMinute,
    inScanned: scan,
    resumed,
    scheduleKind: extra ? '单独加班' : hours.independent ? '个人班次' : '全馆班次',
    planned,
    untilAt: extra ? Math.min(now + minutes * minute, nextOpen) : planned,
  })
  if (!extra) isLate = !!(await readShift(c, id)).isLate
  await exec(c, "UPDATE ls_user SET duty='空闲' WHERE id=?", [id])
  return { isLate, resumed }
}

// A review records an exception to the usual process, never an approval
// requirement for leaving. Use the server's shift snapshot to choose its kind.
async function depart(ctx: Context, s: Shift | undefined, hours: Hours, input: PunchInput) {
  const {
    c,
    now,
    user: { id },
  } = ctx
  const last = s ? null : await delayedClockOut(c, id, now)
  const shiftId = s?.id ?? last?.shiftId
  ensure(shiftId, '没有可打卡下班的班次，请刷新考勤')
  ensure(!input.shiftId || input.shiftId === shiftId, '班次已结束或变更，请刷新考勤')
  const early = !!s && s.scheduleKind !== '单独加班' && now < s.planned
  const reviewKind = early ? '早退' : input.withoutScan ? '未扫码下班' : null
  if (input.withoutScan)
    ensure(hours.requirePunchScan && !input.scanToken, '扫码规则有变，请刷新考勤后重试', 400)
  const reason = input.reviewReason?.trim()
  if (reviewKind)
    ensure(reason && reason.length <= 300, '请填写' + reviewKind + '原因（最多 300 字）', 400)
  const scan = reviewKind ? 0 : await verifyPunch(ctx, hours, input)
  const delayedMs = last ? now - last.planned : 0
  if (s) await finish(ctx, [{ shift: s, reason: '打卡下班', at: now, outScanned: scan }])
  else {
    const updated = await exec(
      c,
      "UPDATE ls_shift SET ended=?,untilAt=?,reason=?,outScanned=? WHERE id=? AND userId=? AND reason='到点下班'",
      [now, now, delayedMs > 0 ? '延时下班' : '打卡下班', scan, shiftId, id],
    )
    ensure(updated, '该班次已完成下班打卡')
  }
  if (reviewKind) {
    await insert(c, 'clock_out_review', { shiftId, kind: reviewKind, reason })
    await exec(
      c,
      "INSERT INTO ls_notice(id,recipient,body,created) SELECT UUID(),id,?,? FROM ls_user WHERE role='admin' AND bot=0",
      [ctx.user.name + ' 已提交' + reviewKind + '原因，请到考勤档案审核。', now],
    )
    change(ctx, 'news')
  }
  return { early, reviewKind, delayedMs }
}

export async function punch(ctx: Context, action: string, input: PunchInput = {}) {
  const {
    c,
    now,
    user: { id },
  } = ctx
  ensure(ctx.user.role === 'staff' && !ctx.user.bot, '仅工作人员可打卡', 403)
  ensure(action === '下班' || (!input.withoutScan && !input.reviewReason), '仅下班可填写免扫码原因', 400)
  await endDueShifts(ctx)
  const s = await readShift(c, id)
  let result
  if (action === '下班') {
    result = await depart(ctx, s, await workHours(c, id), input)
  } else if (action === '上班' || action === '加班') {
    ensure(!input.shiftId && !s, '已经在岗，无需重复打卡')
    result = await arrive(ctx, await workHours(c, id), action === '加班', input)
  } else {
    ensure(s && (!input.shiftId || s.id === input.shiftId), '请先打卡上班')
    if (action === '休息') {
      ensure(!s.resting, '已在休息')
      await pauseWork(ctx, [{ userId: id, reason: '休息', at: now }])
      await exec(c, 'UPDATE ls_shift SET resting=? WHERE id=?', [now, s.id])
    } else {
      ensure(action === '返岗' && s.resting, '当前未在休息')
      await exec(c, 'UPDATE ls_shift SET ? WHERE id=?', [rest(s, now), s.id])
    }
  }
  change(ctx, 'staff', 'attendance')
  await refreshDuties(ctx)
  if (action === '上班' || action === '返岗') await assignPending(ctx)
  return { ok: true, ...result }
}
export async function reviewClockOut(
  ctx: Context,
  b: { shiftId: string; decision: string; note?: string },
) {
  ensure(ctx.user.role === 'admin', '仅管理员可审核下班记录', 403)
  const note = b.note?.trim() || null
  ensure(
    reviewDecisions.some((d) => d === b.decision) && (!note || note.length <= 300),
    '无效的审核结果',
    400,
  )
  const record = await one<{ userId: string; kind: string }>(
    ctx.c,
    `SELECT s.userId,e.kind FROM ls_shift s JOIN ls_clock_out_review e ON e.shiftId=s.id
      WHERE s.id=? AND s.ended<=? AND e.decision='待审核' FOR UPDATE`,
    [b.shiftId, ctx.now],
  )
  ensure(record, '该记录已审核或不在待审列表中')
  await exec(
    ctx.c,
    'UPDATE ls_clock_out_review SET decision=?,reviewer=?,reviewedAt=?,reviewNote=? WHERE shiftId=?',
    [b.decision, ctx.user.id, ctx.now, note, b.shiftId],
  )
  await notice(
    ctx.c,
    record.userId,
    record.kind + '原因已标记为“' + b.decision + '”，可在考勤档案查看审核详情。',
  )
  change(ctx, 'attendance', 'news')
}
function validHours(hours: WorkHours) {
  ensure(
    hours.startMinute >= 0 && hours.startMinute < hours.endMinute && hours.endMinute < 1440,
    '下班时间应晚于同日上班时间',
    400,
  )
}
export async function globalSchedule(
  ctx: Context,
  hours: WorkHours & Partial<ClockPolicy> & { requirePunchScan?: boolean },
) {
  validHours(hours)
  const { startMinute, endMinute } = hours
  // Older clients may update hours only. Keep the existing policy in that case.
  const current = await one<ClockPolicy & { requirePunchScan: number }>(
    ctx.c,
    'SELECT lateGraceMinutes,earlyStartMinute,requirePunchScan FROM ls_shift_default WHERE id=1',
  )
  const requirePunchScan = Number(hours.requirePunchScan ?? current.requirePunchScan)
  const { lateGraceMinutes = current.lateGraceMinutes, earlyStartMinute = current.earlyStartMinute } =
    hours
  ensure(
    Number.isInteger(lateGraceMinutes) && lateGraceMinutes >= 0 && lateGraceMinutes < 1440,
    '迟到宽限须为 0 至 1439 的整数分钟',
    400,
  )
  ensure(
    Number.isInteger(earlyStartMinute) && earlyStartMinute >= 0 && earlyStartMinute < 1440,
    '分界时间无效',
    400,
  )
  const settings = { startMinute, endMinute, lateGraceMinutes, earlyStartMinute, requirePunchScan }
  await exec(ctx.c, 'UPDATE ls_shift_default SET ? WHERE id=1', [settings])
  await insert(ctx.c, 'schedule_change', {
    actor: ctx.user.id,
    created: ctx.now,
    kind: '全馆班次',
    ...settings,
  })
  change(ctx, 'staff', 'attendance')
}
export async function schedule(
  ctx: Context,
  b: {
    id: string
    startMinute?: number
    endMinute: number
    inherit?: boolean
    workPost?: string
    skills: string[]
  },
) {
  const { c } = ctx,
    { id, skills } = b
  ensure(
    await one(c, "SELECT id FROM ls_user WHERE id=? AND role='staff' AND bot=0", [id]),
    '人员不存在',
  )
  const prev = await workHours(c, id)
  const start = b.startMinute ?? prev.startMinute,
    end = b.endMinute
  if (b.inherit) await exec(c, 'DELETE FROM ls_schedule WHERE userId=?', [id])
  else {
    validHours({ startMinute: start, endMinute: end })
    await exec(
      c,
      'INSERT INTO ls_schedule(userId,startMinute,endMinute) VALUES (?,?,?) ON DUPLICATE KEY UPDATE startMinute=?,endMinute=?',
      [id, start, end, start, end],
    )
  }
  const workPost = b.workPost ?? prev.workPost
  const rescheduled = b.inherit
    ? prev.independent
    : !prev.independent || prev.startMinute !== start || prev.endMinute !== end
  if (rescheduled || prev.workPost !== workPost) {
    const { startMinute, endMinute } = await workHours(c, id)
    await insert(c, 'schedule_change', {
      actor: ctx.user.id,
      userId: id,
      created: ctx.now,
      kind: !rescheduled ? '岗位调整' : b.inherit ? '恢复全馆' : '个人班次',
      previousPost: prev.workPost !== workPost ? prev.workPost : null,
      workPost,
      startMinute,
      endMinute,
      lateGraceMinutes: prev.lateGraceMinutes,
      earlyStartMinute: prev.earlyStartMinute,
      requirePunchScan: prev.requirePunchScan,
    })
  }
  await exec(c, 'UPDATE ls_user SET skills=?,workPost=? WHERE id=?', [skills.join(','), workPost, id])
  change(ctx, 'staff', 'attendance')
  await assignPending(ctx)
}
export function attendanceQuery(q: AttendanceQuery) {
  const { changes, staff, from, until } = q
  ensure(from == null || until == null || from < until, '起始日期不能晚于结束日期', 400)
  const at = changes ? 's.created' : 's.started',
    table = changes ? 'ls_schedule_change' : 'ls_shift'
  const filters: string[] = [],
    args: unknown[] = []
  if (staff) {
    filters.push('s.userId=?')
    args.push(staff)
  }
  if (q.q?.trim()) {
    filters.push('(LOCATE(?,s.userId)>0 OR LOCATE(?,u.name)>0)')
    args.push(q.q.trim(), q.q.trim())
  }
  // A pre-migration shift has no recorded post. Its fallback is labelled in the UI and CSV.
  if (q.post) {
    filters.push(
      "(s.workPost=? OR (s.workPost IS NULL AND s.userId IS NOT NULL AND COALESCE(u.workPost,'未设置')=?))",
    )
    args.push(q.post, q.post)
  }
  if (q.kind) {
    if (!changes && q.kind === '历史班次') filters.push('s.scheduleKind IS NULL')
    else if (changes && q.kind === '岗位调整') filters.push('s.previousPost IS NOT NULL')
    else {
      filters.push(changes ? 's.kind=?' : 's.scheduleKind=?')
      args.push(q.kind)
    }
  }
  if (q.reviewKind && !changes) {
    filters.push('e.kind=?')
    args.push(q.reviewKind)
  }
  if (q.state && !changes) {
    if (q.state === '在岗' || q.state === '休息')
      filters.push('s.ended IS NULL AND s.resting IS ' + (q.state === '休息' ? 'NOT ' : '') + 'NULL')
    else if (q.state === '迟到') filters.push('s.isLate=1')
    else if (reviewKinds.some((kind) => q.state === kind)) {
      filters.push('e.kind=?')
      args.push(q.state)
    } else if (q.state === '待审核' || q.state.startsWith('审核')) {
      filters.push('e.decision=?')
      args.push(q.state === '待审核' ? q.state : q.state.slice(2))
    } else {
      filters.push('s.ended IS NOT NULL AND s.reason=?')
      args.push(q.state)
    }
  }
  if (from != null) {
    filters.push(at + '>=?')
    args.push(from)
  }
  if (until != null) {
    filters.push(at + '<?')
    args.push(until)
  }
  const where = filters.length ? ' WHERE ' + filters.join(' AND ') : ''
  const dir = q.order === 'asc' ? 'ASC' : 'DESC'
  const source =
    ' FROM ' +
    table +
    ' s LEFT JOIN ls_user u ON u.id=s.userId' +
    (changes
      ? ' LEFT JOIN ls_user h ON h.id=s.actor'
      : ' LEFT JOIN ls_clock_out_review e ON e.shiftId=s.id LEFT JOIN ls_user h ON h.id=e.reviewer') +
    where
  const sql =
    'SELECT s.*,u.name staffName,u.workPost currentPost' +
    (changes
      ? ',h.name actorName'
      : ',e.kind reviewKind,e.reason reviewReason,e.decision reviewDecision,e.reviewer,h.name reviewerName,e.reviewedAt,e.reviewNote') +
    source +
    ' ORDER BY ' +
    at +
    ' ' +
    dir +
    ',s.id ' +
    dir
  return { sql, args, source }
}
export async function shiftRecords(c: Conn, q: AttendanceQuery): Promise<AttendanceHistory> {
  const { sql, source, args } = attendanceQuery(q)
  const { total } = await one<{ total: number }>(c, 'SELECT COUNT(*) total' + source, args)
  const { pendingReviews } = await one<{ pendingReviews: number }>(
    c,
    "SELECT COUNT(*) pendingReviews FROM ls_clock_out_review e JOIN ls_shift s ON s.id=e.shiftId WHERE e.decision='待审核'" +
      (q.staff ? ' AND s.userId=?' : ''),
    q.staff ? [q.staff] : [],
  )
  const tail = sql + ' LIMIT ? OFFSET ?'
  args.push(attendancePageSize, (q.page - 1) * attendancePageSize)
  return {
    total,
    pendingReviews,
    shifts: q.changes ? [] : await rows<AttendanceShift>(c, tail, args),
    changes: q.changes ? await rows<AttendanceChange>(c, tail, args) : [],
  }
}

const hm = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
const person: CsvColumns<AttendanceShift | AttendanceChange> = {
  工号: (r) => r.userId,
  员工: (r) => (r.userId ? r.staffName : '全馆'),
  工作岗位: (r) => (r.userId ? (r.workPost ?? r.currentPost ?? '未设置') : ''),
  岗位依据: (r) => (!r.userId ? '' : r.workPost ? '当时岗位' : '参考现岗'),
}
export const changeColumns: CsvColumns<AttendanceChange> = {
  记录号: (r) => r.id,
  变更时间: (r) => csvTime(r.created),
  ...person,
  原岗位: (r) => r.previousPost,
  变更类型: (r) => r.kind,
  上班时间: (r) => hm(r.startMinute),
  下班时间: (r) => hm(r.endMinute),
  提前打卡分界: (r) => (r.earlyStartMinute == null ? '' : hm(r.earlyStartMinute)),
  '迟到宽限（分钟）': (r) => r.lateGraceMinutes,
  上下班需扫码: (r) => (r.requirePunchScan == null ? '' : r.requirePunchScan ? '是' : '否'),
  操作人工号: (r) => r.actor,
  操作人: (r) => r.actorName,
}
export function shiftColumns(now: number): CsvColumns<AttendanceShift> {
  const seconds = (n: number) => Math.floor(n / 1000)
  return {
    班次编号: (r) => r.id,
    ...person,
    班次: (r) => r.scheduleKind || '历史班次',
    计划上班: (r) => csvTime(r.plannedStart),
    计划下班: (r) => (r.scheduleKind === '单独加班' ? '' : csvTime(r.planned)),
    最晚下班: (r) => csvTime(r.untilAt),
    上班时间: (r) => csvTime(r.started),
    上班方式: (r) => (r.inScanned == null ? '' : r.inScanned ? '扫码' : '直接打卡'),
    下班时间: (r) => csvTime(r.ended),
    下班方式: (r) =>
      r.reviewKind ||
      (r.outScanned == null
        ? ['到点下班', '加班结束'].includes(r.reason)
          ? '自动'
          : ''
        : r.outScanned
          ? '扫码'
          : '直接打卡'),
    状态: (r) => r.reason || (r.resting ? '休息' : '在岗'),
    '迟到宽限（分钟）': (r) => r.lateGraceMinutes,
    提前打卡分界: (r) => (r.earlyStartMinute == null ? '' : hm(r.earlyStartMinute)),
    到岗判定: (r) =>
      r.resumed
        ? '恢复上班'
        : r.isLate == null
          ? ''
          : r.isLate
            ? '迟到'
            : r.plannedStart && r.started < r.plannedStart
              ? '提前上班'
              : '正常',
    '早退时长（秒）': (r) => (r.reviewKind === '早退' && r.ended ? seconds(r.planned - r.ended) : ''),
    下班原因: (r) => r.reviewReason,
    审核结果: (r) => r.reviewDecision,
    审核人工号: (r) => r.reviewer,
    审核人: (r) => r.reviewerName,
    审核时间: (r) => csvTime(r.reviewedAt),
    审核意见: (r) => r.reviewNote,
    '净工时（秒）': (r) => seconds(shiftTimes(r, now).workMs),
    '休息（秒）': (r) => seconds(shiftTimes(r, now).restMs),
    '其中加班（秒）': (r) => seconds(shiftTimes(r, now).extraMs),
    下班暂停任务数: (r) => r.stopped,
  }
}

// A shift is attributed to the day it started, including any overtime past midnight.
export async function attendance(
  c: Conn,
  days: number,
  staff?: string,
  at = Date.now(),
): Promise<Attendance> {
  const from = libraryDay(at) - (days - 1) * day
  const args = staff ? [from, staff] : [from]
  const shifts = await rows<Shift & { early: number }>(
    c,
    `SELECT s.id,s.userId,s.started,s.plannedStart,s.scheduleKind,s.planned,s.untilAt,s.ended,s.resting,s.restMs,
      s.restExtra,s.reason,s.stopped,s.lateGraceMinutes,s.earlyStartMinute,s.resumed,s.isLate,s.inScanned,s.outScanned,IF(e.kind='早退',1,0) early
      FROM ls_shift s LEFT JOIN ls_clock_out_review e ON e.shiftId=s.id WHERE s.started>=?` +
      (staff ? ' AND s.userId=?' : '') +
      ' ORDER BY s.started DESC',
    args,
  )
  const totals = await rows<StaffTotals>(
    c,
    `SELECT u.id userId,COALESCE(SUM(h.action='接收'),0) accepted,
    COALESCE(SUM(h.action='完成' AND t.status='已完成' AND t.version=h.version),0) finished,
    COALESCE(SUM(h.action='完成' AND t.status='已完成' AND t.version=h.version AND h.created<=t.due),0) onTime,
    COALESCE(SUM(h.action IN ('到点下班暂停','加班结束暂停','打卡下班暂停')),0) pauses
    FROM ls_user u LEFT JOIN ls_history h ON h.actor=u.id AND h.undone=0 AND h.created>=?
    LEFT JOIN ls_task t ON t.id=h.taskId WHERE u.role='staff' AND u.bot=0 ` +
      (staff ? 'AND u.id=? ' : '') +
      'GROUP BY u.id ORDER BY u.id',
    args,
  )
  const byUser = new Map(totals.map((t) => [t.userId, t]))
  for (const t of totals) t.workMs = t.extraMs = t.shifts = t.late = t.early = 0
  for (const s of shifts) {
    const t = byUser.get(s.userId)
    if (!t) continue
    const { workMs, extraMs } = shiftTimes(s, at)
    t.shifts++
    t.late += s.isLate ?? 0
    t.early += s.early
    t.workMs += workMs
    t.extraMs += extraMs
  }
  return {
    at,
    from,
    totals,
    history: shifts.slice(0, 100),
    delayedClockOut: staff ? await delayedClockOut(c, staff, at) : null,
  }
}
