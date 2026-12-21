import {
  readerPresets,
  bookingStep,
  minute,
  day,
  libraryDay,
  bookingBounds,
  liftCodes,
  readerSeed,
  type Ride,
  type LiftCode,
} from '../../../packages/shared'
import { floorPlaces, resources, byId } from '../../../packages/spatial'
import { effects, conflict } from '../../../packages/algorithms'
import { availability, change, type Context } from './context'
import { active } from './study'
import { rows, exec, uid } from './db'
import { visit, walking, incoming, committedLoad } from './traffic'

const seats = resources.filter((p) => p.kind === 'seat')
const seatIds = new Set(seats.map((p) => p.id))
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
  created: number
}
type State = Awaited<ReturnType<typeof availability>>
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

// Build an independent advance book for later quarters today and all seven
// following library days. Walk-ins may join the currently open quarter. The
// creation time is real. No reservation starts life as a checked-in reader.
async function plan(ctx: Context, current: Current[], state: State, random: () => number) {
  const {
    now,
    c,
    w: { simulation: s },
  } = ctx
  const size = demand(s.population, s.mode)
  const nowSlot = Math.floor(now / bookingStep) * bookingStep
  const { first } = bookingBounds(now)
  const today = libraryDay(now)
  const near = current.filter((b) => seatIds.has(b.target) && b.starts <= first)
  const later = current.filter((b) => b.bot && b.starts > first)
  const freeNow = Math.max(0, size - near.length)
  const advance = Math.max(0, Math.ceil(size * 0.32) - later.length)
  const limit = Math.min(85, 24 + 6 * s.speed)
  s.nextPlan = now + (freeNow + advance > limit ? Math.max(2100, 5000 / Math.sqrt(s.speed)) : 16900)
  if (!freeNow && !advance) return
  const people = await rows<{ id: string }>(
    c,
    "SELECT id FROM ls_user WHERE bot=1 AND role='student' AND banUntil<=? AND id LIKE 'sim%' ORDER BY id",
    [now],
  )
  const pool = shuffle(
    people.filter((p) => Number(p.id.slice(3)) <= s.population),
    random,
  )
  if (!pool.length) return
  const calendar = new Map<string, Current[]>()
  const index = (b: Current) => {
    for (const key of [b.target, b.userId]) {
      const list = calendar.get(key) ?? []
      list.push(b)
      calendar.set(key, list)
    }
  }
  current.forEach(index)
  const free = (key: string, a: number, b: number) =>
    !(calendar.get(key) ?? []).some((v) => conflict(a, b, v.starts, v.ends))
  const batch: unknown[][] = []
  let immediate = 0,
    planned = 0,
    person = 0
  for (const p of shuffle(seats.slice(), random)) {
    if (batch.length >= limit || (immediate >= freeNow && planned >= advance)) break
    if (effects(p.id, state).blocked) continue
    const future = planned < advance && (immediate >= freeNow || batch.length % 4 === 0)
    let starts = nowSlot
    if (future) {
      const n = later.length + planned
      const quartersLeft = Math.floor((today + day - first) / bookingStep) - 1
      starts =
        n % 3 === 0 && quartersLeft > 0
          ? first + (1 + Math.floor(random() * Math.min(quartersLeft, 16))) * bookingStep
          : today + (1 + (n % 7)) * day + (32 + Math.floor(random() * 51)) * bookingStep
    } else if (readerSeed(p.id) % 5 === 0) starts = first
    const ends = starts + (readerPresets[s.mode].steps + Math.floor(random() * 6)) * bookingStep
    if (!free(p.id, starts, ends) || (!future && walking(p.id, now))) continue
    let userId = ''
    for (let j = 0; j < Math.min(64, pool.length); j++) {
      const uid = pool[person++ % pool.length].id
      if ((calendar.get(uid)?.length ?? 0) < 5 && free(uid, starts, ends)) {
        userId = uid
        break
      }
    }
    if (!userId) continue
    const id = uid()
    index({ id, target: p.id, userId, starts, ends, bot: 1, created: now, checked: null })
    batch.push([id, userId, p.id, starts, ends, 1, now])
    if (future) planned++
    else immediate++
  }
  if (batch.length) {
    await exec(c, 'INSERT INTO ls_booking(id,userId,target,starts,ends,people,created) VALUES ?', [
      batch,
    ])
    change(ctx, 'study')
  }
}
const portals = ['F01-ENT', 'F01-EX01', 'F01-EX02', 'F01-EX03']
const gateFor: Record<LiftCode, string> = { EL01: 'F01-EX01', EL02: 'F01-EX03', EL03: 'F01-ENT' }
export async function admitReaders(ctx: Context, random: () => number) {
  const { w, c, now } = ctx,
    s = w.simulation
  const newCars = liftCodes.filter((code) => w.lifts[code].trip?.start === now + 200)
  if (!s.running || w.emergency || ((s.nextArrival ?? 0) > now && !newCars.length)) return
  const current = await rows<Current>(
    c,
    `SELECT b.id,b.userId,b.target,b.starts,b.ends,b.checked,b.created,u.bot
 FROM ls_booking b INNER JOIN ls_user u ON u.id=b.userId WHERE b.${active} AND b.ends>? ORDER BY b.starts,b.created,b.id`,
    [now],
  )
  const state = await availability(c, w)
  const open = (id: string) => !effects(id, state).blocked
  const gates = portals.filter(open)
  if (!gates.length) return
  if ((s.nextPlan ?? 0) <= now) await plan(ctx, current, state, random)
  const flights = incoming(now)
  const due = current.filter(
    (b) =>
      b.bot &&
      !b.checked &&
      b.starts <= now + 35000 &&
      b.starts >= now - 30 * minute &&
      open(b.target) &&
      byId.has(b.target),
  )
  const arrived = due.filter((b) => (flights.get(b.id) ?? Infinity) <= now && b.starts <= now)
  if (arrived.length) {
    await exec(
      c,
      "UPDATE ls_booking SET status='已签到',checked=?,late=(?>starts) WHERE id IN (?) AND status='已预约' AND ends>?",
      [now, now, arrived.map((b) => b.id), now],
    )
    change(ctx, 'study')
  }
  const used = current.filter((b) => b.checked && b.starts <= now)
  const target = demand(s.population, s.mode)
  const surplus = Math.max(0, used.filter((b) => seatIds.has(b.target)).length - target)
  const waiting = due.filter(
    (b) => !flights.has(b.id) && b.created <= now - 1100 && !walking(b.target, now),
  )
  const present = used.filter((b) => b.bot && b.checked! < now - 12000 && !walking(b.target, now))
  const leaving = present.filter((b) => b.ends - now <= 15000 + (readerSeed(b.id) % 300000))
  if (surplus)
    leaving.push(
      ...shuffle(
        present.filter((b) => b.ends - now > 315000),
        random,
      ).slice(0, Math.min(surplus, 12)),
    )
  const sent = new Set<string>(),
    exits: string[] = []
  const limit = Math.max(0, 175 - committedLoad(now))
  const send = (b: Current, out = false, offset = 0, ride?: Ride) => {
    if (sent.has(b.id)) return false
    const gate =
      ride && gates.includes(gateFor[ride.code])
        ? gateFor[ride.code]
        : gates[readerSeed(b.id) % gates.length]
    if (
      !visit(ctx, b.target, out ? 'out' : 'in', offset, undefined, {
        ride,
        gate,
        booking: out ? undefined : b.id,
        earliest: out ? undefined : b.starts + 200,
      })
    )
      return false
    sent.add(b.id)
    if (out) exits.push(b.id)
    return true
  }
  // Allocate real seats in a specific trip. Outbound readers use the same
  // dispatch at the upper landing. Hold the doors until the last rider boards.
  if (s.movement !== false)
    for (const code of newCars) {
      const car = w.lifts[code],
        trip = car.trip!
      const down = trip.to === 'F01',
        floor = down ? car.floor : trip.to
      if (
        !publicFloors.includes(floor) ||
        (!down && car.floor !== 'F01') ||
        !open(car.floor + '-' + code)
      )
        continue
      const group = (down ? leaving : waiting).filter(
        (b) => b.target.startsWith(floor) && !sent.has(b.id),
      )
      const start = now + (down ? 25800 : 13400),
        end = start + trip.end - trip.start
      const ride = (): Ride => ({ code, start, end, slot: car.people })
      for (const b of group) {
        if (car.people >= 12 || sent.size >= limit) break
        if (send(b, down, down ? 0 : car.people * 255, ride())) car.people++
      }
      // Readers without a study booking enter through a turnstile, browse the
      // stacks after their lift ride and return to the street by the stairs.
      if (!down && !car.people && limit > sent.size) {
        const shelves = bookStops.get(floor)!.filter(open)
        for (let i = 0; i < Math.min(3, shelves.length, limit - sent.size); i++) {
          const target = shelves[Math.floor(random() * shelves.length)]
          if (
            visit(ctx, target, 'visit', i * 370, undefined, {
              ride: ride(),
              gate: gates.includes(gateFor[code]) ? gateFor[code] : gates[0],
            })
          )
            car.people++
        }
      }
      if (car.people) Object.assign(trip, { start, end })
    }
  if ((s.nextArrival ?? 0) <= now) {
    const interval = Math.round(Math.max(1600, 3200 / Math.sqrt(s.speed)))
    s.nextArrival = now + interval
    for (const b of leaving) {
      if (exits.length >= 12) break
      send(b, true)
    }
    let n = 0
    for (const b of waiting) {
      if (sent.size >= limit || n >= 3 + s.speed) break
      if (send(b, false, Math.floor(random() * (interval - 100)))) n++
    }
  }
  if (exits.length) {
    await exec(
      c,
      "UPDATE ls_booking SET status='已完成',reason='仿真读者离座返程' WHERE id IN (?) AND status='已签到'",
      [exits],
    )
    change(ctx, 'study')
  }
  if (s.movement === false || (s.nextTrip ?? 0) > now || limit <= sent.size) return
  s.nextTrip = now + Math.max(7500, 17000 / Math.sqrt(s.speed))
  for (const f of publicFloors) {
    const group = shuffle(
      present.filter((b) => !sent.has(b.id) && b.target.startsWith(f) && b.ends > now + 380000),
      random,
    )
    const shelves = bookStops.get(f)!
    const stops = [
      f + '-WT01',
      f + '-WT02',
      f + '-WC01',
      f + '-WC02',
      f + '-P01',
      f + '-K01',
      shelves[Math.floor(random() * shelves.length)],
    ].filter(open)
    if (!stops.length) continue
    for (const b of group.slice(0, Math.min(2, Math.ceil(group.length / 105)))) {
      if (open(b.target))
        visit(
          ctx,
          b.target,
          'break',
          Math.floor(random() * 4000),
          stops[Math.floor(random() * stops.length)],
        )
    }
  }
}
