import { readerPresets, bookingStep } from '../../../packages/shared'
import { floorPlaces, resources } from '../../../packages/spatial'
import { effects } from '../../../packages/algorithms'
import { availability, change, type Context } from './context'
import { active } from './study'
import { rows, exec, uid } from './db'
import { visit, walking } from './traffic'

const seats = resources.filter((p) => p.kind === 'seat')
const seatsById = new Set(seats.map((p) => p.id))
const publicFloors = ['F02', 'F03', 'F04', 'F05', 'F06', 'F07']
const bookStops = new Map(
  publicFloors.map((f) => [
    f,
    floorPlaces(f)
      .filter((p) => p.kind === 'shelf' && !p.private)
      .map((p) => p.id),
  ]),
)
type Current = {
  id: string
  userId: string
  target: string
  starts: number
  ends: number
  checked: number | null
  bot: number
}
export function demand(population: number, mode: string) {
  return Math.min(
    Math.floor(population * 0.86),
    Math.round(seats.length * readerPresets[mode].occupancy),
  )
}
function shuffle<T>(list: T[], random: () => number) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}

/** A running library has readers already on site. Admit a bounded cohort at once
 * using the open quarter-hour and real check-in time. The world row is locked
 * just as in reserve(). Never pre-empt a planned booking, including a future slot.
 * No backdated human requests or bypass of the terminal API are exposed. */
export async function admitReaders(ctx: Context, random: () => number) {
  const { w, c, now } = ctx,
    s = w.simulation
  if (!s.running || w.emergency || Math.min(s.nextArrival ?? 0, s.nextTrip ?? 0) > now) return
  const size = demand(s.population, s.mode),
    preset = readerPresets[s.mode]
  const start = Math.floor(now / bookingStep) * bookingStep
  const current = await rows<Current>(
    c,
    `SELECT b.id,b.userId,b.target,b.starts,b.ends,b.checked,u.bot
    FROM ls_booking b INNER JOIN ls_user u ON u.id=b.userId WHERE b.${active} AND b.ends>?`,
    [now],
  )
  const used = current.filter((r) => r.checked && r.starts <= now && seatsById.has(r.target))
  const gap = size - used.length
  const tripDue = (s.nextTrip ?? 0) <= now
  if (tripDue) s.nextTrip = now + Math.max(7500, 17000 / Math.sqrt(s.speed))
  if (tripDue && gap >= -size * 0.1) {
    // Readers keep the booking on short trips. Never move an actual user's avatar.
    const status = await availability(c, w)
    for (const f of publicFloors) {
      const selected = shuffle(
        used.filter(
          (r) => r.bot && r.target.startsWith(f) && r.checked! < now - 8000 && r.ends > now + 80000,
        ),
        random,
      )
      let left = Math.min(3, Math.ceil(selected.length / 105))
      const shelves = bookStops.get(f)!
      for (const r of selected) {
        if (!left) break
        if (walking(r.target, now)) continue
        const stops = [
          f + '-WT01',
          f + '-WT02',
          f + '-WC01',
          f + '-WC02',
          f + '-P01',
          f + '-K01',
          shelves[Math.floor(random() * shelves.length)],
        ]
        const via = stops[Math.floor(random() * stops.length)]
        if (effects(via, status).blocked || effects(r.target, status).blocked) continue
        visit(ctx, r.target, 'break', Math.floor(random() * 5500), via)
        left--
      }
    }
  }
  if ((s.nextArrival ?? 0) > now) return
  const limit = 32 + Math.min(32, 4 * s.speed)
  s.nextArrival = now + (Math.abs(gap) > limit ? Math.max(1450, 3400 / Math.sqrt(s.speed)) : 22000)
  if (gap <= 0) {
    if (gap >= -Math.max(5, size * 0.015)) return
    const departures = shuffle(
      used.filter((r) => r.bot),
      random,
    ).slice(0, Math.min(limit, -gap))
    if (!departures.length) return
    await exec(
      c,
      "UPDATE ls_booking SET status='已完成',reason='仿真读者提前离馆' WHERE id IN (?) AND status='已签到'",
      [departures.map((r) => r.id)],
    )
    for (const [i, b] of departures.entries()) if (i < 6) visit(ctx, b.target, 'out', i * 230)
    change(ctx, 'study')
    return
  }
  const state = await availability(c, w)
  if (
    effects('F01', state).blocked ||
    ['ENT', 'EX01', 'EX02', 'EX03'].every((v) => effects('F01-' + v, state).blocked)
  )
    return
  const busyStudents = new Set(current.map((b) => b.userId)),
    busySeats = new Set(current.map((b) => b.target))
  const people = await rows<{ id: string }>(
    c,
    "SELECT id FROM ls_user WHERE bot=1 AND role='student' AND banUntil<=? AND id LIKE 'sim%' ORDER BY id",
    [now],
  )
  const free = shuffle(
    people.filter((p) => !busyStudents.has(p.id) && Number(p.id.slice(3)) <= s.population),
    random,
  )
  const batch: unknown[][] = []
  for (const seat of shuffle(seats.slice(), random)) {
    if (!free.length || batch.length >= Math.min(gap, limit)) break
    if (busySeats.has(seat.id) || effects(seat.id, state).blocked) continue
    const duration = preset.steps + Math.floor(random() * 6)
    const id = free.pop()!.id
    // A warm-start reader already attending this period checked in at the
    // aligned start. Actual late arrivals carry their own check-in timestamp.
    const check = batch.length < 5 ? now : start
    batch.push([
      uid(),
      id,
      seat.id,
      start,
      start + duration * bookingStep,
      1,
      '已签到',
      check,
      Number(check > start),
      start,
    ])
  }
  if (!batch.length) {
    s.nextArrival = now + 30000
    return
  }
  await exec(
    c,
    'INSERT INTO ls_booking (id,userId,target,starts,ends,people,status,checked,late,created) VALUES ?',
    [batch],
  )
  // Model current arrivals among readers already seated in this simulated period.
  for (const [i, row] of batch.slice(0, 5).entries()) visit(ctx, String(row[2]), 'in', i * 295)
  change(ctx, 'study')
}
