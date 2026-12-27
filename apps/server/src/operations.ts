import { day, hour, libraryDay, libraryOffset, type Booking } from '../../../packages/shared'
import {
  maxReportDays,
  recordSize,
  type Period,
  type Breakdown,
  type Split,
  type PeriodReport,
  type OperationRecords,
  type OperationRow,
  type Finished,
} from '../../../packages/shared/operations'
import { resources } from '../../../packages/spatial'
import { ensure, rows, type Conn } from './db'

const seatCount = resources.filter((p) => p.kind === 'seat').length
const emptySplit = (): Split => ({ human: 0, sim: 0 })
const emptyFinished = (): Finished => ({ total: 0, overdue: 0, elapsed: 0 })
const dateBucket = (field: string) => `((${field}+${libraryOffset}) DIV ${day})*${day}-${libraryOffset}`
const totals = `COUNT(*) total,SUM(t.changed>t.due) overdue,SUM(t.changed-t.created) elapsed`
const seatTable = 'ls_booking b JOIN ls_user u ON u.id=b.userId'
const loanTable = 'ls_loan l JOIN ls_user u ON u.id=l.userId'
const catalogue = ' JOIN ls_copy c ON c.id=l.copyId JOIN ls_book k ON k.id=c.bookId'
const seat = "b.target LIKE '%-T%-S%'"
type Scope = { where: string; args: unknown[] }
function scopes(p: Period, through: number) {
  // Source is the initiating reader or the recorded task origin, never the assigned worker.
  function between(field: string, origin: string, from = p.from): Scope {
    const scope: Scope = { where: field + '>=? AND ' + field + '<?', args: [from, through] }
    if (p.source !== 'all') add(scope, origin + '=?', Number(p.source === 'sim'))
    return scope
  }
  const bookings = between('b.starts', 'u.bot')
  add(bookings, seat)
  const loans = between('l.created', 'u.bot')
  const tasks = between('t.changed', 't.simulated')
  add(tasks, "t.status='已完成'")
  // The booking API limits reservations to six hours. Include carry-in from the previous date.
  const spans = between('b.starts', 'u.bot', p.from - 6 * hour)
  add(
    spans,
    seat + " AND b.status IN ('已签到','已完成') AND b.checked IS NOT NULL AND b.ends>?",
    p.from,
  )
  return { bookings, loans, tasks, spans }
}
function add(q: Scope, condition: string, ...values: unknown[]) {
  q.where += ' AND ' + condition
  q.args.push(...values)
}

// Split only the eligible spans at the next hour. A booking crossing midnight contributes
// to both clock hours without being counted twice in the start-date cohort.
function slices(q: Scope, from: number, through: number) {
  const boundary = `((s DIV ${hour})+1)*${hour}`
  return {
    sql: `WITH RECURSIVE spans AS (
    SELECT b.id,u.bot,CAST(GREATEST(b.starts,b.checked,?) AS SIGNED) s,
      CAST(LEAST(b.ends,COALESCE(b.finishedAt,b.ends),?) AS SIGNED) e
    FROM ${seatTable} WHERE ${q.where}
    UNION ALL SELECT id,bot,${boundary},e FROM spans WHERE ${boundary}<e
  ), slices AS (
    SELECT id,bot,MOD((s+${libraryOffset}) DIV ${hour},24) h,LEAST(e,${boundary})-s duration
    FROM spans WHERE s<e
  ) `,
    args: [from, through, ...q.args],
  }
}

function bounds(p: Period, now: number) {
  ensure(
    libraryDay(p.from) === p.from &&
      libraryDay(p.until) === p.until &&
      p.from < p.until &&
      p.until - p.from <= maxReportDays * day &&
      p.until <= libraryDay(now) + day,
    '请选择截至今天、最多 31 个自然日的有效日期范围',
    400,
  )
  return Math.min(p.until, now)
}
type Count = { bot: number; total: number }
type TaskGroup = Finished & { date: number; kind: string; bot: number }
function accumulate(row: Finished, t: Finished) {
  row.total += t.total
  row.overdue += t.overdue
  row.elapsed += t.elapsed
}
const origin = (bot: number) => (bot ? 'sim' : 'human')
export async function periodReport(c: Conn, p: Period, now = Date.now()): Promise<PeriodReport> {
  const through = bounds(p, now)
  const { bookings, loans, tasks, spans } = scopes(p, through)
  const hours = Array.from({ length: 24 }, (_, hour) => ({ ...emptySplit(), hour, possible: 0 }))
  const days: PeriodReport['days'] = []
  for (let date = p.from; date < p.until; date += day) {
    days.push({ ...emptySplit(), date, tasks: emptyFinished() })
    for (const slot of hours)
      slot.possible += seatCount * Math.max(0, Math.min(hour, through - date - slot.hour * hour))
  }
  const segments = slices(spans, p.from, through)
  for (const r of await rows<Count & { h: number }>(
    c,
    segments.sql + 'SELECT h,bot,SUM(duration) total FROM slices GROUP BY h,bot',
    segments.args,
  ))
    hours[r.h][origin(r.bot)] = r.total

  const cohorts = new Map<Booking['status'], Split>()
  for (const r of await rows<Count & { status: Booking['status'] }>(
    c,
    `SELECT b.status,u.bot,COUNT(*) total FROM ${seatTable} WHERE ${bookings.where} GROUP BY b.status,u.bot`,
    bookings.args,
  )) {
    const group = cohorts.get(r.status) ?? emptySplit()
    group[origin(r.bot)] = r.total
    cohorts.set(r.status, group)
  }
  for (const r of await rows<Count & { date: number }>(
    c,
    `SELECT ${dateBucket('l.created')} date,u.bot,COUNT(*) total FROM ${loanTable} WHERE ${loans.where} GROUP BY date,u.bot`,
    loans.args,
  ))
    days[(r.date - p.from) / day][origin(r.bot)] = r.total
  const ranking = `FROM ${loanTable}${catalogue} WHERE ${loans.where}`
  const popular = await rows<PeriodReport['popular'][number]>(
    c,
    `SELECT k.id,k.title,k.shelf,COUNT(*) total ${ranking} GROUP BY k.id ORDER BY total DESC,k.id LIMIT 8`,
    loans.args,
  )
  const categories = await rows<PeriodReport['categories'][number]>(
    c,
    `SELECT k.category name,COUNT(*) total ${ranking} GROUP BY k.category ORDER BY total DESC,k.category LIMIT 8`,
    loans.args,
  )
  const completions = { human: emptyFinished(), sim: emptyFinished() },
    kinds = new Map<string, Finished>()
  for (const r of await rows<TaskGroup>(
    c,
    `SELECT ${dateBucket('t.changed')} date,t.kind,t.simulated bot,${totals} FROM ls_task t
 WHERE ${tasks.where} GROUP BY date,t.kind,t.simulated`,
    tasks.args,
  )) {
    accumulate(days[(r.date - p.from) / day].tasks, r)
    const group = kinds.get(r.kind) ?? emptyFinished()
    accumulate(group, r)
    kinds.set(r.kind, group)
    accumulate(completions[origin(r.bot)], r)
  }
  return {
    from: p.from,
    until: p.until,
    source: p.source,
    through,
    seats: seatCount,
    hours,
    days,
    popular,
    categories,
    completions,
    bookings: [...cohorts].map(([status, count]) => ({ status, ...count })),
    kinds: [...kinds]
      .map(([kind, group]) => ({ kind, ...group }))
      .sort((a, b) => b.total - a.total || a.kind.localeCompare(b.kind)),
  }
}

type RecordFilter = Period & Breakdown & { through: number; page: number }
export function operationQuery(p: RecordFilter, now = Date.now()) {
  ensure(p.through >= p.from && p.through <= bounds(p, now), '无效的统计截止时间', 400)
  const { bookings, loans, tasks, spans } = scopes(p, p.through)
  const daily = (q: Scope, field: string) => {
    if (p.date === undefined) return
    ensure(
      libraryDay(p.date) === p.date && p.date >= p.from && p.date < p.until,
      '日期超出统计区间',
      400,
    )
    add(q, field + '>=? AND ' + field + '<?', p.date, p.date + day)
  }
  let sql: string, args: unknown[]
  const bookingFields =
    'b.id,b.starts atTime,b.target,b.status,b.ends,b.checked,b.finishedAt,u.name actor,u.bot simulated'
  switch (p.metric) {
    case 'seats': {
      const segments = slices(spans, p.from, p.through)
      sql =
        segments.sql +
        `SELECT ${bookingFields},x.overlapMs overlap FROM
       (SELECT id,SUM(duration) overlapMs FROM slices ${p.hour === undefined ? '' : 'WHERE h=?'} GROUP BY id) x
       JOIN ls_booking b ON b.id=x.id JOIN ls_user u ON u.id=b.userId`
      args = segments.args
      if (p.hour !== undefined) args.push(p.hour)
      break
    }
    case 'bookings':
      if (p.status) add(bookings, 'b.status=?', p.status)
      sql = `SELECT ${bookingFields} FROM ${seatTable} WHERE ${bookings.where}`
      args = bookings.args
      break
    case 'loans':
      daily(loans, 'l.created')
      if (p.book) add(loans, 'k.id=?', p.book)
      if (p.category) add(loans, 'k.category=?', p.category)
      sql = `SELECT l.id,l.created atTime,l.copyId,k.title,k.shelf target,l.returned,u.name actor,u.bot simulated,
     CASE WHEN l.returned IS NOT NULL THEN '已归还' WHEN l.lostAt IS NOT NULL THEN '已遗失' WHEN x.status='待核实' THEN '遗失待核实' ELSE '借阅中' END status FROM ${loanTable}${catalogue} LEFT JOIN ls_loss x ON x.loanId=l.id WHERE ${loans.where}`
      args = loans.args
      break
    default:
      daily(tasks, 't.changed')
      if (p.kind) add(tasks, 't.kind=?', p.kind)
      if (p.metric === 'overdue') add(tasks, 't.changed>t.due')
      sql = `SELECT t.id,t.changed atTime,t.kind,t.target,t.due,t.created,u.name actor,t.simulated,
      IF(t.changed>t.due,'逾期完成','按时完成') status FROM ls_task t LEFT JOIN ls_user u ON u.id=t.assignee WHERE ${tasks.where}`
      args = tasks.args
  }
  return { sql: sql + ' ORDER BY atTime DESC,id DESC', base: sql, args }
}
export async function operationRecords(
  c: Conn,
  p: RecordFilter,
  now = Date.now(),
): Promise<OperationRecords> {
  const { base: sql, args } = operationQuery(p, now)
  // A single statement gives the page and count the same snapshot, even while the simulator writes.
  const result = await rows<Omit<OperationRow, 'at'> & { atTime: number; matched: number }>(
    c,
    `SELECT q.*,COUNT(*) OVER() matched FROM (${sql}) q ORDER BY atTime DESC,id DESC LIMIT ? OFFSET ?`,
    [...args, recordSize, (p.page - 1) * recordSize],
  )
  return {
    total: result[0]?.matched ?? 0,
    items: result.map(({ matched, atTime, ...row }) => ({ ...row, at: atTime })),
  }
}
