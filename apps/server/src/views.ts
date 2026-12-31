import { traffic } from './traffic'
import type { Conn } from './db'
import { one, rows } from './db'
import type {
  World,
  Overview,
  OverviewPatch,
  OverviewTopic,
  FloorUsage,
  User,
  Booking,
  Loan,
  Personal,
  StudyInfo,
  Issue,
} from '../../../packages/shared'
import { day, minute, overviewTopics, slotKey, type Slot } from '../../../packages/shared'
import {
  visible,
  liftCode,
  levels,
  tierCapacity,
  publicShelves,
  internalShelves,
  resources,
} from '../../../packages/spatial'
import { effects } from '../../../packages/algorithms'
import { availability } from './context'
import { active, statistics } from './study'
import { unfinished, workers } from './dispatch'
import { shareRead, trackChanges } from './overviewCache'

const mapStatus = shareRead<Awaited<ReturnType<typeof availability>>>()
const staffJobs = shareRead<Overview['jobs']>()
const calendar = shareRead<(at: number) => Slot[]>()
const slotChanges = trackChanges<Slot>(
  slotKey,
  (a, b) => a.ends === b.ends && a.checked === b.checked && a.people === b.people,
)
async function readSlots(c: Conn, revision: number, now: number) {
  // Include both ends of the rolling window in the shared query. A booking
  // can expire or enter the eight-day view before the next database write.
  const until = now + minute
  const read = await calendar(
    revision,
    async () => {
      const slots = await rows<Slot>(
        c,
        'SELECT target,starts,ends,checked,people FROM ls_booking WHERE ' +
          active +
          ' AND ends>? AND starts<? ORDER BY starts',
        [now, until + 8 * day],
      )
      if (slots.every((s) => s.ends >= until && s.starts < now + 8 * day)) return () => slots
      return (at) => slots.filter((s) => s.ends > at && s.starts < at + 8 * day)
    },
    now,
    until,
  )
  return read(now)
}

// A public shelf and its zero count always exist in the layout, even after
// the last book moves away. Each visibility scope owns a separate cursor.
type Shelf = Overview['shelves'][number]
const publicInventory = shareRead<Shelf[]>()
const staffInventory = shareRead<Shelf[]>()
function shelfChanges() {
  return trackChanges<Shelf>(
    (s) => s.shelf,
    (a, b) =>
      a.allocated === b.allocated &&
      a.available === b.available &&
      a.tiers?.length === b.tiers?.length &&
      (!a.tiers || a.tiers.every((n, i) => n === b.tiers?.[i])),
  )
}
const publicChanges = shelfChanges()
const staffChanges = shelfChanges()
const tierSums = Array.from(
  { length: levels },
  (_, i) =>
    `SUM(IF(tier<=${i + 1} AND tier+span>${i + 1},GREATEST(0,LEAST(${tierCapacity},n-(${i + 1}-tier)*${tierCapacity})),0))`,
).join(',')
async function inventory(c: Conn, revision: number, internal: boolean) {
  const shelves = await publicInventory(revision, async () => {
    const counts = await rows<Shelf>(
      c,
      `SELECT shelf,SUM(allocated) allocated,SUM(n) available,JSON_ARRAY(${tierSums}) tiers
 FROM (SELECT b.id,b.shelf,b.allocated,b.tier,b.span,COUNT(c.id) n
 FROM ls_book b LEFT JOIN ls_copy c ON c.bookId=b.id AND c.status='公开在架'
 WHERE b.shelf IS NOT NULL GROUP BY b.id) q GROUP BY shelf`,
    )
    const lookup = new Map(counts.map((p) => [p.shelf, p]))
    return publicShelves.map(
      (p) =>
        lookup.get(p.id) ?? { shelf: p.id, allocated: 0, available: 0, tiers: Array(levels).fill(0) },
    )
  })
  if (!internal) return shelves
  return staffInventory(revision, async () => {
    const counts = await rows<{ shelf: string; available: number }>(
      c,
      "SELECT location shelf,COUNT(*) available FROM ls_copy WHERE status='内部在库' GROUP BY location",
    )
    const lookup = new Map(counts.map((x) => [x.shelf, x.available]))
    return shelves.concat(
      internalShelves.map((p) => ({
        shelf: p.id,
        allocated: 0,
        available: lookup.get(p.id) ?? 0,
      })),
    )
  })
}

export async function studyInfo(c: Conn, userId: string): Promise<StudyInfo> {
  const result = await rows<StudyInfo['bookings'][number] & { banUntil: number }>(
    c,
    `SELECT u.banUntil,b.target,b.starts,b.ends,b.status FROM ls_user u
     LEFT JOIN ls_booking b ON b.userId=u.id AND b.${active}
     WHERE u.id=? ORDER BY b.starts`,
    [userId],
  )
  return {
    stats: { banUntil: result[0].banUntil },
    bookings: result.flatMap(({ target, starts, ends, status }) =>
      target ? [{ target, starts, ends, status }] : [],
    ),
  }
}
export async function overview(
  c: Conn,
  w: World,
  user?: User,
  topics: readonly OverviewTopic[] = overviewTopics,
  since?: number,
  slotSince?: number,
  shelfSince?: string,
  mine = false,
): Promise<OverviewPatch> {
  const internal = user?.role === 'admin' || user?.role === 'staff',
    now = Date.now()
  const out: OverviewPatch = { revision: w.revision }
  if (topics.includes('map')) {
    const { closed, faults } = await mapStatus(w.revision, () => availability(c, w))
    const publicTargets = (ids: string[]) =>
      ids.flatMap((id) => {
        if (visible(id, internal)) return [id]
        const code = liftCode(id)
        return code ? [code] : []
      })
    out.emergency = w.emergency
      ? { text: w.emergency.text, blocked: publicTargets(w.emergency.blocked) }
      : null
    out.closed = publicTargets(closed)
    out.utilities = Object.fromEntries(
      Object.entries(w.utilities ?? {}).filter(([id]) => visible(id, internal)),
    )
    out.faults = faults.flatMap((f) => publicTargets([f.target]).map((target) => ({ ...f, target })))
  }
  if (topics.includes('traffic'))
    out.traffic = traffic(w.simulation.running && !w.emergency, w.simulation.movement !== false, since)
  if (topics.includes('lifts')) out.lifts = w.lifts
  if (topics.includes('study')) {
    const slots = await readSlots(c, w.revision, now)
    const patch = slotChanges(slots, w.revision, slotSince, now)
    out.slots = patch.rows
    out.slotCursor = patch.cursor
    if (patch.removed) out.removedSlots = patch.removed
    if (mine && user?.role === 'student') out.myStudy = await studyInfo(c, user.id)
  }
  if (topics.includes('books')) {
    const shelves = await inventory(c, w.revision, internal)
    const scope = internal ? 'staff-' : 'public-'
    const cursor = shelfSince?.startsWith(scope) ? Number(shelfSince.slice(scope.length)) : undefined
    const patch = (internal ? staffChanges : publicChanges)(shelves, w.revision, cursor)
    out.shelves = patch.rows
    if (patch.cursor) out.shelfCursor = scope + patch.cursor
    if (patch.removed) out.shelfDelta = true
  }
  if (topics.includes('staff'))
    out.jobs = internal
      ? await staffJobs(w.revision, () =>
          rows<Overview['jobs'][number]>(
            c,
            "SELECT target,COUNT(*) count,CAST(SUM(status='执行中') AS UNSIGNED) active,CAST(SUM(status IN ('已暂停','等待转派','等待协助')) AS UNSIGNED) waiting FROM ls_task WHERE " +
              unfinished +
              ' GROUP BY target',
          ),
        )
      : []
  if (topics.includes('news'))
    out.notices = await rows(
      c,
      'SELECT id,recipient,body,created FROM ls_notice WHERE recipient IS NULL OR recipient=? ORDER BY created DESC LIMIT 40',
      [user?.id ?? ''],
    )
  return out
}
export const personalQueries = {
  bookings:
    'SELECT * FROM ls_booking WHERE userId=? ORDER BY (' + active + ') DESC,created DESC,id DESC',
  loans: `SELECT l.*,b.title,b.id bookId,x.status lossStatus,x.compensation,x.fine,x.changed lossChanged,
    (SELECT e.note FROM ls_loss_event e WHERE e.loanId=x.loanId AND e.action='驳回' ORDER BY e.id DESC LIMIT 1) lossNote
    FROM ls_loan l JOIN ls_copy cp ON l.copyId=cp.id JOIN ls_book b ON b.id=cp.bookId
    LEFT JOIN ls_loss x ON x.loanId=l.id WHERE l.userId=?
    ORDER BY (l.activeCopy IS NOT NULL OR x.status='待赔付') DESC,l.created DESC,l.id DESC`,
  issues: 'SELECT * FROM ls_issue WHERE userId=? ORDER BY created DESC,id DESC',
  holds:
    "SELECT b.id,b.title,c.id copyId,IF(c.status='待领取','待领取','正在取书') status FROM ls_copy c JOIN ls_book b ON b.id=c.bookId WHERE c.reservedFor=? ORDER BY c.id",
}
export async function personal(c: Conn, w: World, id: string): Promise<Personal> {
  const stats = (await statistics(c, w.policy, id))[0]
  const bookings = await rows<Booking>(c, personalQueries.bookings + ' LIMIT 100', [id])
  const loans = await rows<Loan>(c, personalQueries.loans + ' LIMIT 100', [id])
  const issues = await rows<Issue>(c, personalQueries.issues + ' LIMIT 100', [id])
  const holds = await rows<Personal['holds'][number]>(c, personalQueries.holds, [id])
  return { stats, bookings, loans, issues, holds }
}
function groups(c: Conn, table: string, column: string, where = '1=1') {
  return rows<{ name: string; value: number }>(
    c,
    'SELECT ?? name,COUNT(*) value FROM ?? WHERE ' + where + ' GROUP BY ?? ORDER BY value DESC',
    [column, 'ls_' + table, column],
  )
}

export async function currentStatistics(c: Conn, w: World, now = Date.now()) {
  const books = await groups(c, 'copy', 'status')
  const issues = await groups(c, 'issue', 'kind', "status<>'已解决'")
  const service = await one<{ restricted: number; low: number; allocated: number }>(
    c,
    `SELECT (SELECT COUNT(*) FROM ls_user WHERE role='student' AND banUntil>?) restricted,
      (SELECT COUNT(*) FROM ls_supply WHERE qty<=warn) low,
      (SELECT COALESCE(SUM(allocated),0) FROM ls_book) allocated`,
    [now],
  )
  const live = await rows<{ target: string; checked: number | null }>(
    c,
    'SELECT target,checked FROM ls_booking WHERE ' + active + ' AND starts<=? AND ends>?',
    [now, now],
  )
  const occupied = new Map(live.map((p) => [p.target, p]))
  const status = await availability(c, w)
  const usage = new Map<string, FloorUsage>()
  for (const p of resources) {
    const row = usage.get(p.floor) ?? {
      floor: p.floor,
      capacity: 0,
      occupied: 0,
      reserved: 0,
      free: 0,
      blocked: 0,
      powered: 0,
    }
    const state = effects(p.id, status)
    const booking = occupied.get(p.id)
    row.capacity++
    if (state.blocked) row.blocked++
    else if (booking?.checked) row.occupied++
    else if (booking) row.reserved++
    else row.free++
    if (state.power && !state.blocked) row.powered++
    usage.set(p.floor, row)
  }

  const bySource = await rows(
    c,
    `SELECT IF(simulated,'仿真任务','人工任务') name,COUNT(*) value FROM ls_task
 WHERE ${unfinished} GROUP BY simulated`,
  )

  return {
    books,
    issues,
    service: { ...service, occupied: live.filter((b) => b.checked !== null).length },
    workers: await workers(c, now),
    usage: [...usage.values()],
    bySource,
  }
}

export async function allTimeStatistics(c: Conn) {
  const bookings = await groups(c, 'booking', 'status')
  const tasks = await groups(c, 'task', 'status')
  const service = await one<{ avgMinutes: number; late: number }>(
    c,
    `SELECT (SELECT COALESCE(ROUND(AVG(changed-created)/60000,1),0) FROM ls_task WHERE status='已完成') avgMinutes,
      (SELECT COUNT(*) FROM ls_booking WHERE late=1) late`,
  )
  const hot = await rows(
    c,
    'SELECT b.title name,COUNT(*) value,b.shelf FROM ls_loan l JOIN ls_copy cp ON cp.id=l.copyId JOIN ls_book b ON b.id=cp.bookId GROUP BY b.id ORDER BY value DESC LIMIT 8',
  )

  const consumption = await rows(
    c,
    `SELECT s.name,SUM(IF(m.kind='消耗',m.qty,-m.qty)) value FROM ls_movement m
 JOIN ls_supply s ON s.id=m.supplyId WHERE m.kind IN ('消耗','撤销消耗') GROUP BY s.id HAVING value>0 ORDER BY value DESC`,
  )
  const genres = await rows(
    c,
    `SELECT b.category name,COUNT(*) value FROM ls_loan l JOIN ls_copy c ON c.id=l.copyId
 JOIN ls_book b ON b.id=c.bookId GROUP BY b.category ORDER BY value DESC LIMIT 8`,
  )

  return { bookings, tasks, service, hot, consumption, genres }
}

// Preserve the existing combined payload for the demo scripts and older clients.
export async function analytics(c: Conn, w: World, now = Date.now()) {
  const current = await currentStatistics(c, w, now)
  const allTime = await allTimeStatistics(c)
  return { ...current, ...allTime, service: { ...current.service, ...allTime.service } }
}
