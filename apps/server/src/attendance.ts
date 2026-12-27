import {
  attendancePageSize,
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
  type Task,
} from '../../../packages/shared'
import { ensure, exec, insert, notice, one, rows, uid, type Conn } from './db'
import { change, type Context } from './context'
import { csvTime, type CsvColumns } from '../../../packages/shared/csv'
import { assignPending } from './dispatch'

const readShift = (c: Conn, id: string) =>
  one<Shift>(c, 'SELECT * FROM ls_shift WHERE activeUser=?', [id])
async function workHours(c: Conn, id: string) {
  const hours = await one<WorkHours & { independent: number; workPost: string }>(
    c,
    `SELECT COALESCE(s.startMinute,d.startMinute) startMinute,COALESCE(s.endMinute,d.endMinute) endMinute,
   COALESCE(u.workPost,'未设置') workPost, s.userId IS NOT NULL independent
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

// Exactly one running job is allowed per worker. A clock-out preserves the
// assignment, the report, all stock reservations and the prior action history.
async function pauseWork(ctx: Context, id: string, reason: string, at: number) {
  const tasks = await rows<Task>(
    ctx.c,
    "SELECT id,version,kind,target FROM ls_task WHERE assignee=? AND status='执行中'",
    [id],
  )
  for (const t of tasks) {
    await exec(ctx.c, "UPDATE ls_task SET status='已暂停',version=version+1,changed=? WHERE id=?", [
      at,
      t.id,
    ])
    await insert(ctx.c, 'history', {
      id: uid(),
      taskId: t.id,
      actor: id,
      action: reason + '暂停',
      created: at,
      version: t.version + 1,
      snapshot: JSON.stringify({ status: '执行中', automatic: true }),
    })
    await notice(
      ctx.c,
      id,
      t.target + ' · ' + t.kind + '因' + reason + '已暂停，可重新上班或加班后继续。',
      t.id,
    )
    change(ctx, 'news')
  }
  return tasks.length
}

async function finish(ctx: Context, s: Shift, reason: string, at = ctx.now) {
  const stopped = await pauseWork(ctx, s.userId, reason, at)
  await exec(ctx.c, 'UPDATE ls_shift SET ? WHERE id=?', [
    { ...rest(s, at), ended: at, reason, stopped },
    s.id,
  ])
  await exec(ctx.c, "UPDATE ls_user SET duty='下班' WHERE id=?", [s.userId])
  change(ctx, 'staff', 'attendance')
}

export async function endDueShifts(ctx: Context) {
  const list = await rows<Shift>(ctx.c, 'SELECT * FROM ls_shift WHERE ended IS NULL AND untilAt<=?', [
    ctx.now,
  ])
  for (const s of list) await finish(ctx, s, s.untilAt > s.planned ? '加班结束' : '到点下班', s.untilAt)
}
export async function ensureOnDuty(ctx: Context) {
  if (ctx.user.bot) return
  const s = await readShift(ctx.c, ctx.user.id)
  ensure(s && s.untilAt > ctx.now, '请先打卡上班或开启加班')
  ensure(!s.resting, '请先结束休息')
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
export async function punch(ctx: Context, action: string, minutes = 60) {
  const {
    c,
    now,
    user: { id },
  } = ctx
  await endDueShifts(ctx)
  const s = await readShift(c, id)
  if (action === '上班' || (action === '加班' && !s)) {
    ensure(!s, '已经在岗，无需重复打卡')
    const hours = await workHours(c, id)
    const start = libraryDay(now) + hours.startMinute * minute,
      close = libraryDay(now) + hours.endMinute * minute
    const extra = action === '加班'
    ensure(extra || now >= start, '尚未到上班时间，需要提前工作可选择加班')
    ensure(extra || close > now, '已过今日下班时间，可以手动开启加班')
    const planned = extra ? now : close
    await insert(c, 'shift', {
      id: uid(),
      userId: id,
      started: now,
      workPost: hours.workPost,
      plannedStart: extra ? null : start,
      scheduleKind: extra ? '单独加班' : hours.independent ? '个人班次' : '全馆班次',
      planned,
      untilAt: planned + (extra ? minutes * minute : 0),
    })
    await exec(c, "UPDATE ls_user SET duty='空闲' WHERE id=?", [id])
  } else {
    ensure(s, '请先打卡上班')
    if (action === '下班') {
      await finish(ctx, s, '打卡下班')
    } else if (action === '加班') {
      ensure(s.untilAt === s.planned, '已经选择加班')
      await exec(c, 'UPDATE ls_shift SET untilAt=? WHERE id=?', [s.planned + minutes * minute, s.id])
    } else if (action === '休息') {
      ensure(!s.resting, '已在休息')
      await pauseWork(ctx, id, '休息', now)
      await exec(c, 'UPDATE ls_shift SET resting=? WHERE id=?', [now, s.id])
    } else {
      ensure(s.resting, '当前未在休息')
      await exec(c, 'UPDATE ls_shift SET ? WHERE id=?', [rest(s, now), s.id])
    }
  }
  change(ctx, 'staff', 'attendance')
  await refreshDuties(ctx)
  if (action === '上班' || action === '返岗') await assignPending(ctx)
}
function validHours(hours: WorkHours) {
  ensure(
    hours.startMinute >= 0 && hours.startMinute < hours.endMinute && hours.endMinute < 1440,
    '下班时间应晚于同日上班时间',
    400,
  )
}
export async function globalSchedule(ctx: Context, hours: WorkHours) {
  validHours(hours)
  const { startMinute, endMinute } = hours
  await exec(ctx.c, 'UPDATE ls_shift_default SET startMinute=?,endMinute=? WHERE id=1', [
    startMinute,
    endMinute,
  ])
  await insert(ctx.c, 'schedule_change', {
    actor: ctx.user.id,
    created: ctx.now,
    kind: '全馆班次',
    startMinute,
    endMinute,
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
  if (q.state && !changes) {
    if (q.state === '在岗' || q.state === '休息')
      filters.push('s.ended IS NULL AND s.resting IS ' + (q.state === '休息' ? 'NOT ' : '') + 'NULL')
    else {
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
    (changes ? ' LEFT JOIN ls_user h ON h.id=s.actor' : '') +
    where
  const sql =
    'SELECT s.*,u.name staffName,u.workPost currentPost' +
    (changes ? ',h.name actorName' : '') +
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
  const tail = sql + ' LIMIT ? OFFSET ?'
  args.push(attendancePageSize, (q.page - 1) * attendancePageSize)
  return {
    total,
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
    下班时间: (r) => csvTime(r.ended),
    状态: (r) => r.reason || (r.resting ? '休息' : '在岗'),
    '净工时（秒）': (r) => seconds(shiftTimes(r, now).workMs),
    '休息（秒）': (r) => seconds(shiftTimes(r, now).restMs),
    '其中加班（秒）': (r) => seconds(shiftTimes(r, now).extraMs),
    下班暂停任务数: (r) => r.stopped,
  }
}

// A shift is attributed to the day it started, including any overtime past midnight.
export async function attendance(c: Conn, days: number, staff?: string): Promise<Attendance> {
  const at = Date.now(),
    from = libraryDay(at) - (days - 1) * day
  const args = staff ? [from, staff] : [from]
  const shifts = await rows<Shift>(
    c,
    'SELECT id,userId,started,plannedStart,scheduleKind,planned,untilAt,ended,resting,restMs,restExtra,reason,stopped FROM ls_shift WHERE started>=?' +
      (staff ? ' AND userId=?' : '') +
      ' ORDER BY started DESC',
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
  for (const t of totals) t.workMs = t.extraMs = t.shifts = 0
  for (const s of shifts) {
    const t = byUser.get(s.userId)
    if (!t) continue
    const { workMs, extraMs } = shiftTimes(s, at)
    t.shifts++
    t.workMs += workMs
    t.extraMs += extraMs
  }
  return { at, from, totals, history: shifts.slice(0, 100) }
}
