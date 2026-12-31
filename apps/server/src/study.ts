import { visit } from './traffic'
import { byId } from '../../../packages/spatial'
import {
  day,
  hour,
  minute,
  terminal,
  bookingStep,
  bookingBounds,
  studentPageSize,
  studentSorts,
} from '../../../packages/shared'
import type { Booking, StudentInfo, Policy } from '../../../packages/shared'
import { ensure, exec, insert, notice, one, rows, uid } from './db'
import type { Conn } from './db'
import { effects } from '../../../packages/algorithms'
import { affected, availability, change, requireOpen } from './context'
import type { Context } from './context'
import { validCode } from './terminal'

export function missedQuery(q: string) {
  const term = q.trim()
  const from =
    " FROM ls_booking b JOIN ls_user u ON u.id=b.userId WHERE b.status='未到'" +
    (term ? ' AND (LOCATE(?,b.target)>0 OR LOCATE(?,b.userId)>0 OR LOCATE(?,u.name)>0)' : '')
  return {
    from,
    sql: 'SELECT b.*,u.name studentName' + from + ' ORDER BY b.starts DESC,b.id DESC',
    args: term ? [term, term, term] : [],
  }
}
export const active = "status IN ('已预约','已签到')"
type Student = { id: string; banUntil: number; penaltyAfter: number }
export async function reserve(
  ctx: Context,
  target: string,
  starts: number,
  ends: number,
  people: number,
  needPower = false,
) {
  const { c, user, now } = ctx
  const place = byId.get(target)
  ensure(place && (place.kind === 'seat' || place.kind === 'room'), '请选择自习座位或研讨室', 400)
  const { first, last } = bookingBounds(now)
  ensure(
    Number.isSafeInteger(starts) &&
      Number.isSafeInteger(ends) &&
      starts % bookingStep === 0 &&
      ends % bookingStep === 0,
    '开始和结束时间须按 15 分钟对齐',
    400,
  )
  ensure(starts >= first && starts <= last, '最多提前 7 个自然日预约，请选择尚未过期的开始时间')
  ensure(ends - starts >= 30 * minute && ends - starts <= 6 * hour, '预约时长应为 30 分钟至 6 小时')
  ensure(Number.isInteger(people) && people >= 1 && people <= place.capacity!, '超过资源容纳人数')
  const status = await requireOpen(ctx, target)
  ensure(!needPower || status.power, '此位置无法提供电源服务')
  const u = await one<Student>(c, 'SELECT banUntil FROM ls_user WHERE id=?', [user.id])
  ensure(u.banUntil <= now, '当前处于预约限制期，请查看个人记录')
  const records = await rows<Booking>(
    c,
    'SELECT id,userId,target,starts,ends FROM ls_booking WHERE ' +
      active +
      ' AND (userId=? OR (target=? AND starts<? AND ends>?))',
    [user.id, target, ends, starts],
  )
  ensure(
    !records.some((r) => r.starts < ends && starts < r.ends),
    '资源已被预约，或与您已有的预约时间重叠',
  )
  ensure(records.length < 5, '最多保留 5 条有效预约')
  const id = uid()
  await insert(c, 'booking', { id, userId: user.id, target, starts, ends, people, created: now })
  change(ctx, 'study')
  return { id }
}
export async function release(ctx: Context, id: string) {
  const { c, now, user } = ctx
  const b = await one<Booking>(c, 'SELECT * FROM ls_booking WHERE id=? AND userId=?', [id, user.id])
  ensure(b && ['已预约', '已签到'].includes(b.status), '预约不存在或已结束')
  ensure(b.status === '已签到' || (now <= b.starts + 30 * minute && now < b.ends), '已过签到期限')
  const status = b.status === '已签到' && now >= b.starts ? '已完成' : '已取消'
  await exec(c, 'UPDATE ls_booking SET status=?,reason=?,finishedAt=? WHERE id=?', [
    status,
    status === '已完成' ? '提前结束' : '主动取消',
    status === '已完成' ? Math.min(now, b.ends) : null,
    id,
  ])
  change(ctx, 'study')
}
export async function checkIn(ctx: Context, id: string, code: string) {
  const { c, user, now } = ctx
  ensure(
    user.bot === 1 || validCode(code, now, ctx.w.policy.terminalSeconds),
    '公共终端动态码无效或已过期',
    400,
  )
  if (!user.bot) await requireOpen(ctx, terminal)
  const b = await one<Booking>(c, 'SELECT * FROM ls_booking WHERE userId=? AND id=?', [user.id, id])
  ensure(b && b.status === '已预约', '预约不存在、已签到或已失效')
  ensure(
    now >= b.starts - 15 * minute && now <= b.starts + 30 * minute && now < b.ends,
    '可在开始前 15 分钟至开始后 30 分钟内签到，且不能超过结束时间',
  )
  await requireOpen(ctx, b.target)
  await exec(c, "UPDATE ls_booking SET status='已签到',checked=?,late=? WHERE id=?", [
    now,
    Number(now > b.starts),
    id,
  ])
  change(ctx, 'study')
}
export async function cancelAffected(ctx: Context, targets: string[], reason: string) {
  if (!targets.length) return
  const { c } = ctx
  const selected = (
    await rows<Booking>(c, 'SELECT id,userId,target FROM ls_booking WHERE ' + active)
  ).filter((b) => targets.some((t) => affected(b.target, t)))
  if (!selected.length) return
  await exec(c, "UPDATE ls_booking SET status='系统取消',reason=? WHERE id IN (?)", [
    reason,
    selected.map((x) => x.id),
  ])
  await exec(c, 'INSERT INTO ls_notice (id,recipient,body,created) VALUES ?', [
    selected.map((b) => [
      uid(),
      b.userId,
      b.target + ' 预约因' + reason + '取消，不计入违规。',
      ctx.now,
    ]),
  ])
  change(ctx, 'study', 'news')
}
async function penalize(ctx: Context, userIds: string[]) {
  const {
    c,
    now,
    w: { policy: p },
  } = ctx
  const counts = await rows<{ id: string; banUntil: number; missed: string[] }>(
    c,
    `SELECT u.id,u.banUntil,JSON_ARRAYAGG(b.id) missed
 FROM ls_user u JOIN ls_booking b ON u.id=b.userId
 WHERE u.id IN (?) AND b.status='未到' AND b.starts>GREATEST(?,u.penaltyAfter) GROUP BY u.id`,
    [userIds, now - day * p.period],
  )
  const until = now + day * p.banDays,
    penalties = counts.filter((row) => row.missed.length >= p.threshold && row.banUntil <= now)
  if (penalties.length) {
    await exec(c, 'UPDATE ls_user SET banUntil=?,penaltyAfter=? WHERE id IN (?)', [
      until,
      now,
      penalties.map((r) => r.id),
    ])
    await exec(c, 'INSERT INTO ls_penalty (id,userId,created,untilAt,bookings,thresholdAt) VALUES ?', [
      penalties.map((r) => [uid(), r.id, now, until, JSON.stringify(r.missed), p.threshold]),
    ])
  }
  if (counts.length)
    await exec(c, 'INSERT INTO ls_notice(id,recipient,body,created) VALUES ?', [
      counts.map((r) => {
        const n = r.missed.length
        const message = penalties.includes(r)
          ? '已累计 ' + n + ' 次未到，暂停预约 ' + p.banDays + ' 天。其他服务不受影响。'
          : '预约超时未签到，已释放资源。当前周期新增未到 ' +
            n +
            ' 次。' +
            (n >= p.warning ? ' 请留意预约限制。' : '')
        return [uid(), r.id, message, now]
      }),
    ])
}
export async function expire(ctx: Context, heartbeat: number) {
  const { c, now } = ctx
  if (ctx.w.simulation.running && ctx.visits) {
    const leaving = await rows<{ target: string }>(
      c,
      `SELECT target FROM ls_booking b JOIN ls_user u ON b.userId=u.id
      WHERE u.bot=1 AND b.status='已签到' AND b.ends<=? AND b.ends>? ORDER BY b.id`,
      [now, now - 20000],
    )
    for (const row of leaving) visit(ctx, row.target, 'out')
  }
  const ended = await exec(
    c,
    "UPDATE ls_booking SET status='已完成',finishedAt=ends WHERE status='已签到' AND ends<=?",
    [now],
  )
  const list = await rows<Booking & { bot: number }>(
    c,
    `SELECT b.id,b.userId,b.starts,b.ends,b.target,u.bot
 FROM ls_booking b JOIN ls_user u ON b.userId=u.id
 WHERE b.status='已预约' AND (b.starts<? OR b.ends<=?) ORDER BY b.starts LIMIT 300`,
    [now - 30 * minute, now],
  )
  if (list.length || ended) change(ctx, 'study')
  if (!list.length) return
  const state = await availability(c, ctx.w)
  const terminalDown = effects(terminal, state).blocked
  const cancelled: Booking[] = [],
    missed: Booking[] = []
  for (const b of list) {
    const outage =
      !b.bot &&
      (terminalDown || (now - heartbeat > 90000 && heartbeat < Math.min(b.ends, b.starts + 30 * minute)))
    if (outage || effects(b.target, state).blocked) cancelled.push(b)
    else missed.push(b)
  }
  if (cancelled.length) {
    await exec(
      c,
      "UPDATE ls_booking SET status='系统取消',reason='签到或资源服务中断' WHERE id IN (?)",
      [cancelled.map((b) => b.id)],
    )
    await exec(c, 'INSERT INTO ls_notice(id,recipient,body,created) VALUES ?', [
      cancelled.map((b) => [uid(), b.userId, b.target + ' 因服务中断自动取消，不计入未到。', now]),
    ])
  }
  if (missed.length) {
    await exec(c, "UPDATE ls_booking SET status='未到',reason='超过签到时间' WHERE id IN (?)", [
      missed.map((b) => b.id),
    ])
    await penalize(ctx, [...new Set(missed.map((b) => b.userId))])
  }
  change(ctx, 'news')
}
export async function correct(ctx: Context, id: string, reason: string) {
  const { c, now } = ctx
  const b = await one<Booking>(c, "SELECT * FROM ls_booking WHERE status='未到' AND id=?", [id])
  ensure(b, '仅可纠正未到记录')
  await exec(c, "UPDATE ls_booking SET status='系统取消',reason=? WHERE id=?", [
    '主管纠正 · ' + reason,
    id,
  ])
  const penalty = await one<{ id: string; bookings: string[]; created: number; thresholdAt: number }>(
    c,
    'SELECT id,bookings,created,thresholdAt FROM ls_penalty WHERE userId=? AND revoked IS NULL AND untilAt>? ORDER BY created DESC LIMIT 1',
    [b.userId, now],
  )
  if (penalty?.bookings.includes(id)) {
    const remaining = await one<{ n: number }>(
      c,
      "SELECT COUNT(*) n FROM ls_booking WHERE status='未到' AND id IN (?)",
      [penalty.bookings],
    )
    if (remaining.n < penalty.thresholdAt) {
      await exec(c, 'UPDATE ls_penalty SET revoked=? WHERE id=?', [now, penalty.id])
      const earlier = await one<{ lastTime: number }>(
        c,
        'SELECT COALESCE(MAX(created),0) lastTime FROM ls_penalty WHERE userId=? AND revoked IS NULL',
        [b.userId],
      )
      await exec(c, 'UPDATE ls_user SET banUntil=0,penaltyAfter=? WHERE id=?', [
        earlier.lastTime,
        b.userId,
      ])
    }
  }
  await notice(c, b.userId, '未到记录已更正为系统取消。原因 · ' + reason)
  change(ctx, 'news', 'study')
}
type StudentFilter = {
  userId?: string
  q?: string
  restricted?: boolean
  sort?: string
  order?: string
  page?: number
}
export function studentQuery(policy: Policy, filter: StudentFilter = {}, now = Date.now()) {
  const where = ["u.role='student'"]
  const params: (string | number)[] = []
  if (filter.userId) {
    where.push('u.id=?')
    params.push(filter.userId)
  }
  const term = filter.q?.trim()
  if (term) {
    where.push('(LOCATE(CAST(? AS BINARY),u.id)>0 OR LOCATE(CAST(? AS BINARY),u.name)>0)')
    params.push(term, term)
  }
  if (filter.restricted) {
    where.push('u.banUntil>?')
    params.push(now)
  }
  const from = ' FROM ls_user u WHERE ' + where.join(' AND ')
  const sort = studentSorts.find((s) => s === filter.sort)
  const order =
    ' ORDER BY ' +
    (sort ? `\`${sort}\` ${filter.order === 'desc' ? 'DESC' : 'ASC'},` : '') +
    'u.bot,u.banUntil DESC,u.id'
  const paging = filter.page ? ' LIMIT ? OFFSET ?' : ''
  const range = filter.page ? [studentPageSize, (filter.page - 1) * studentPageSize] : []
  // Page people before joining their histories unless sorting by an aggregate.
  const early = paging && (!sort || sort === 'name')
  const users = 'SELECT u.id,u.name,u.bot,u.banUntil' + from + (early ? order + paging : '')
  const sql = `SELECT u.id,u.name,u.banUntil,? AS warning,? AS threshold,? AS period,
 COALESCE(SUM(b.status='未到'),0) missed,COALESCE(SUM(b.checked IS NOT NULL AND b.late=0),0) normal,
 COALESCE(SUM(b.late=1),0) late,COALESCE(SUM(b.status='已取消'),0) cancelled
 FROM (${users}) u LEFT JOIN ls_booking b ON b.userId=u.id AND b.starts>=?
 GROUP BY u.id,u.name,u.bot,u.banUntil${order}${early ? '' : paging}`
  const args = [
    policy.warning,
    policy.threshold,
    policy.period,
    ...params,
    ...(early ? range : []),
    now - policy.period * day,
    ...(early ? [] : range),
  ]
  const countSql = 'SELECT COUNT(*) total,MIN(u.banUntil) nextExpiry' + from
  return { sql, args, countSql, params }
}
export async function studentPage(c: Conn, policy: Policy, filter: StudentFilter, now = Date.now()) {
  const { sql, args, countSql, params } = studentQuery(policy, filter, now)
  const { total, nextExpiry } = await one<{ total: number; nextExpiry: number | null }>(
    c,
    countSql,
    params,
  )
  const students = total ? await rows<StudentInfo>(c, sql, args) : []
  return { students, total, period: policy.period, nextExpiry: filter.restricted ? nextExpiry : null }
}
export async function statistics(c: Conn, policy: Policy, userId?: string) {
  const { sql, args } = studentQuery(policy, { userId })
  return rows<StudentInfo>(c, sql, args)
}
