import {
  attendancePageSize,
  type WorkHours,
  type AttendanceHistory,
  type ScheduleChange,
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
import { assignPending } from './dispatch'

const readShift = (c: Conn, id: string) =>
  one<Shift>(c, 'SELECT * FROM ls_shift WHERE activeUser=?', [id])
async function workHours(c: Conn, id: string) {
  const hours = await one<WorkHours & { independent: number }>(
    c,
    `SELECT COALESCE(s.startMinute,d.startMinute) startMinute,COALESCE(s.endMinute,d.endMinute) endMinute,
   s.userId IS NOT NULL independent FROM ls_shift_default d LEFT JOIN ls_schedule s ON s.userId=? WHERE d.id=1`,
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
  b: { id: string; startMinute?: number; endMinute: number; inherit?: boolean; skills: string[] },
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
  if (
    b.inherit
      ? prev.independent
      : !prev.independent || prev.startMinute !== start || prev.endMinute !== end
  ) {
    const { startMinute, endMinute } = await workHours(c, id)
    await insert(c, 'schedule_change', {
      actor: ctx.user.id,
      userId: id,
      created: ctx.now,
      kind: b.inherit ? '恢复全馆' : '个人班次',
      startMinute,
      endMinute,
    })
  }
  await exec(c, 'UPDATE ls_user SET skills=? WHERE id=?', [skills.join(','), id])
  change(ctx, 'staff', 'attendance')
  await assignPending(ctx)
}
export async function shiftRecords(
  c: Conn,
  q: { staff?: string; from?: number; until?: number; changes?: boolean; page: number },
): Promise<AttendanceHistory> {
  const { changes, staff, from, until, page } = q
  ensure(from == null || until == null || from < until, '起始日期不能晚于结束日期', 400)
  const at = changes ? 's.created' : 's.started',
    table = changes ? 'ls_schedule_change' : 'ls_shift'
  const filters: string[] = [],
    args: unknown[] = []
  if (staff) {
    filters.push('s.userId=?')
    args.push(staff)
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
  const { total } = await one<{ total: number }>(
    c,
    'SELECT COUNT(*) total FROM ' + table + ' s' + where,
    args,
  )
  const tail = where + ' ORDER BY ' + at + ' DESC,s.id DESC LIMIT ? OFFSET ?'
  args.push(attendancePageSize, (page - 1) * attendancePageSize)
  return {
    total,
    shifts: changes ? [] : await rows<Shift>(c, 'SELECT s.* FROM ls_shift s' + tail, args),
    changes: changes
      ? await rows<ScheduleChange>(
          c,
          'SELECT s.*,u.name actorName FROM ls_schedule_change s JOIN ls_user u ON u.id=s.actor' + tail,
          args,
        )
      : [],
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
  for (const t of totals) {
    t.workMs = t.extraMs = t.shifts = 0
    for (const s of shifts)
      if (s.userId === t.userId) {
        const end = s.ended ?? Math.min(at, s.untilAt)
        const breaks = rest(s, end)
        t.shifts++
        t.workMs += Math.max(0, end - s.started - breaks.restMs)
        t.extraMs += Math.max(0, end - s.planned - breaks.restExtra)
      }
  }
  return { at, from, totals, history: shifts.slice(0, 100) }
}
