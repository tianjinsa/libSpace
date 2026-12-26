import { byId, center, metres, publicEntrances, storeyHeight, type Point, type Place } from '../spatial'
import {
  floorAt,
  levelOf,
  readerSeed,
  readerSpeed,
  rideWindow,
  type LiftCode,
  type Ride,
  type Visit,
} from '../shared'
import { movementSpace, route } from './routing'
import { mix } from './walkspace'

// Only continuous, level stretches of the authored route permit steering.
// Stairs, gates, seat transfers and car door timings retain their own poses.
export type WalkPath = {
  points: Point[]
  startDistance: number
  length: number
  preference: number
  stop?: boolean
}
export type Walk = {
  path?: WalkPath
  floor: string
  a: Point
  b: Point
  start: number
  end: number
  heading: number
  distance: number
  base: number
  top: number
  cabin?: LiftCode
}
export type Journey = { steps: Walk[]; seed: number; end: number }
export type Walker = Point & {
  guide?: { path: WalkPath; along: number; speed: number }
  angle: number
  phase: number
  seed: number
  moving: boolean
  fade: number
  height: number
  cabin?: LiftCode
}
const stairs = ['ST01', 'ST02', 'ST03']
const len = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)
const depth = (p: Place) => (p.angle % 180 ? p.w : p.h)
function approach(gate: Place, d: number, lateral = 0): Point {
  const c = center(gate),
    angle = (gate.angle * Math.PI) / 180 - gate.rotation
  return {
    x: c.x + Math.sin(angle) * d + Math.cos(angle) * lateral,
    y: c.y + Math.cos(angle) * d - Math.sin(angle) * lateral,
  }
}
function circuit<T>(list: T[], start: number) {
  return list.slice(start).concat(list.slice(0, start))
}

type PassageSlot = { start: number; end: number }
type Window = {
  at: number
  early?: number
  late?: number
  gap: number
  duration?: number
}

/** Reserve a physical lane and time together. The closest free window may
 * precede the nominal crossing if the approach has enough time. Clamping a
 * long queue to a deadline would stack everyone on its last frame. */
export class Passages {
  private slots = new Map<string, PassageSlot[]>()
  discardBefore(time: number) {
    for (const [key, slots] of this.slots) {
      const keep = slots.filter((s) => s.end >= time)
      if (keep.length) this.slots.set(key, keep)
      else this.slots.delete(key)
    }
  }

  book(lanes: string[], { at, early = 0, late = 0, gap, duration = 0 }: Window) {
    let lane = 0,
      start = at,
      clearance = -Infinity
    const min = at - early,
      max = at + late
    for (const [index, name] of lanes.entries()) {
      const slots = this.slots.get(name) ?? []
      let left = -Infinity
      for (let i = 0; i <= slots.length; i++) {
        const right = i < slots.length ? slots[i].start - duration : Infinity
        const lo = Math.max(min, left + gap),
          hi = Math.min(max, right - gap)
        // If every lane is saturated, use the widest remaining interval
        // without breaking a lift appointment or changing the trip's end.
        const middle = !Number.isFinite(left) ? min : !Number.isFinite(right) ? max : (left + right) / 2
        const t = lo <= hi ? Math.max(lo, Math.min(at, hi)) : Math.max(min, Math.min(max, middle))
        const room = lo <= hi ? gap : Math.min(t - left, right - t)
        if (room > clearance || (room === clearance && Math.abs(t - at) < Math.abs(start - at))) {
          lane = index
          start = t
          clearance = room
        }
        if (right > max + gap || i === slots.length) break
        left = Math.max(left, slots[i].end)
      }
      if (clearance === gap && start === at) break
    }
    const id = lanes[lane]
    const slots = this.slots.get(id) ?? []
    slots.push({ start, end: start + duration })
    this.slots.set(
      id,
      slots.sort((a, b) => a.start - b.start),
    )
    return { lane, delay: start - at }
  }
}

// Each client solves the aisle graph once per action. The shared trip clock
// anchors boarding and alighting, even when a map opens while a car is moving.
export function journey(v: Visit, blocked: string[], passages?: Passages): Journey | null {
  const target = byId.get(v.target)
  if (!target || target.private) return null
  const seed = readerSeed(v.target)
  const ground = target.floor === 'F01'
  const preferred = target.rotation ? 1 : target.y > 135 ? 2 : 0
  const gates = circuit(publicEntrances, (v.at + seed) % publicEntrances.length)
  if (v.gate) gates.sort((a, b) => Number(b === v.gate) - Number(a === v.gate))
  const speed = readerSpeed(seed)
  const steps: Walk[] = []
  let time = v.at,
    distance = 0,
    heading = 0
  function walk(floor: string, a: Point, b: Point, wait = 0, base = 0, top = base, cabin?: LiftCode) {
    const d = len(a, b)
    if (!wait && d < 0.001) return
    const duration = wait || (1000 * Math.hypot(d, top - base) * metres) / speed
    if (d > 0.001) heading = Math.atan2(b.x - a.x, b.y - a.y)
    steps.push({ floor, a, b, start: time, end: time + duration, heading, distance, base, top, cabin })
    time += duration
    distance += d
  }
  const preference = readerSeed(v.target + ':' + v.at)
  function follow(floor: string, points: Point[]) {
    const path: WalkPath = { points, startDistance: distance, length: 0, preference }
    for (let i = 1; i < points.length; i++) {
      const n = steps.length
      walk(floor, points[i - 1], points[i])
      if (steps.length > n) steps[n].path = path
    }
    path.length = distance - path.startDistance
  }
  let anchor = 0
  function fit(end: number, wait = false) {
    const first = steps[anchor]
    if (!first || end <= first.start) return
    if (wait && time < end) {
      const last = steps.at(-1)!
      walk(last.floor, last.b, last.b, end - time)
    } else {
      const k = (end - first.start) / (time - first.start)
      const start = first.start
      for (let i = anchor; i < steps.length; i++) {
        const s = steps[i]
        s.start = start + (s.start - start) * k
        s.end = start + (s.end - start) * k
      }
      steps.at(-1)!.end = end
      time = end
    }
    anchor = steps.length
  }
  let stop = -1
  const stairsTiming: { core: string; from: number; cross: number; to: number; down: boolean }[] = []
  // Keep opposing flows on separate sides of the same landing. All
  // storeys use the same axis and the landing meets the level guide exactly.
  const stairSide = (down: boolean) => (down ? -1 : 1) * (1.03 + (preference % 5) * 0.035)
  function stairPort(p: Place, down: boolean) {
    return approach(p, depth(p) / 2 + 1.3, stairSide(down))
  }
  // Follow both flights of each switchback stair, including the rear landing.
  function climb(core: string, down: boolean) {
    const n = levelOf(target!.floor)
    for (let i = 1; i < n; i++) {
      const floor = floorAt(down ? n - i : i),
        p = byId.get(floor + '-' + core)!
      const d = depth(p),
        u = ((p.angle % 180 ? p.h : p.w) - 0.85) / 4
      const side = stairSide(down)
      const nodes: [Point, number][] = [
        [stairPort(p, down), 0],
        [approach(p, d / 2 - 1.6, side), 0],
        [approach(p, d / 2 - 3.2, -u + side), 0],
        [approach(p, -d / 2 + 2.3, -u + side), storeyHeight / 2],
        [approach(p, -d / 2 + 1.42, -u + side), storeyHeight / 2],
        [approach(p, -d / 2 + 1.42, u - side), storeyHeight / 2],
        [approach(p, -d / 2 + 2.3, u - side), storeyHeight / 2],
        [approach(p, d / 2 - 3.2, u - side), storeyHeight],
        [approach(p, d / 2 - 1.6, side), storeyHeight],
        [stairPort(p, down), storeyHeight],
      ]
      if (down) nodes.reverse()
      for (let j = 1; j < nodes.length; j++) {
        const [a, h] = nodes[j - 1],
          [b, t] = nodes[j]
        walk(floor, a, b, 0, h, t)
      }
    }
  }
  function rideCar(r: Ride, down: boolean) {
    const from = down ? target!.floor : 'F01',
      to = down ? 'F01' : target!.floor
    const lift = byId.get(from + '-' + r.code)!
    const { enter, boarded, exit, clear } = rideWindow(r)
    const port = approach(lift, depth(lift) / 2 + 1.3)
    const sill = approach(lift, depth(lift) / 2 - 1, (r.slot % 2 ? 1 : -1) * 0.75)
    const slot = approach(lift, (Math.floor(r.slot / 4) - 1) * 2.17, ((r.slot % 4) - 1.5) * 1.85)
    if (r.ready !== undefined) {
      // End the walk at the landing before pressing the call button. The
      // passenger faces the door while the car responds and others board.
      fit(r.ready)
      const q = steps.at(-1)!.b
      heading = Math.atan2(sill.x - q.x, sill.y - q.y)
      if (time < enter) walk(from, q, q, enter - time)
    } else fit(enter, true)
    walk(from, steps.at(-1)!.b, sill, 440)
    walk(from, sill, slot, boarded - enter - 440)
    heading = (lift.angle * Math.PI) / 180 - lift.rotation
    walk(from, slot, slot, exit - boarded, 0, 0, r.code)
    walk(to, slot, sill, clear - exit - 440)
    walk(to, sill, port, 440)
    anchor = steps.length
  }
  // Join a gate lane or a waiting position to the first visible part of
  // the approach. Never pull every reader through the same point first.
  function merge(floor: string, start: Point, path: Point[]) {
    const clear = movementSpace(floor, blocked)
    let length = 0,
      cut = 0,
      join = path[0]
    for (let i = 1; i < path.length && length < 8; i++) {
      const d = len(path[i - 1], path[i])
      const t = d > 0 ? Math.min(1, (8 - length) / d) : 1
      const q = mix(path[i - 1], path[i], t)
      if (!clear(start, q)) break
      join = q
      cut = t < 1 ? i - 1 : i
      length += d
    }
    return [start, join, ...path.slice(cut + 1)].filter((p, i, a) => !i || len(a[i - 1], p) > 0.001)
  }
  function stairJoin(p: Place, down: boolean, port: Point, points: Point[]) {
    // Keep to the right through the first bend after the landing. A straight
    // diagonal from both sides of the door would merge the opposing streams.
    const clear = movementSpace(p.floor, blocked)
    const turn = approach(p, depth(p) / 2 + 1.3 + (down ? 0.92 : 2.9), stairSide(down))
    if (clear(port, turn) && clear(turn, points[0])) {
      const joined = merge(p.floor, turn, points)
      if (joined.length > 1 && len(joined[1], points[0]) > 3) return [port, ...joined]
    }
    return merge(p.floor, port, points)
  }
  function queue(ride: Ride, floor: string, points: Point[]) {
    const lift = byId.get(floor + '-' + ride.code)!
    const q = approach(
      lift,
      depth(lift) / 2 + 1.42 + Math.floor(ride.slot / 4) * 2.13,
      [-1.06, 1.06, -3.18, 3.18][ride.slot % 4],
    )
    if (!movementSpace(floor, blocked)(points.at(-1)!, q)) return points
    return merge(floor, q, [...points].reverse()).reverse()
  }
  let browsing: Point | undefined
  function leg(down: boolean, ride?: Ride) {
    const cores = ride ? [ride.code] : circuit(stairs, preferred)
    for (const core of cores) {
      if (
        !ground &&
        !ride &&
        Array.from({ length: levelOf(target!.floor) }, (_, i) => floorAt(i + 1) + '-' + core).some(
          (k) => blocked.includes(k) || blocked.includes(k.slice(0, 3)),
        )
      )
        continue
      const options = { returning: down, targetAt: browsing }
      const upper = ground
        ? null
        : route(target!.id, blocked, false, false, target!.floor + '-' + core, options)
      if (!ground && !upper) continue
      for (const gate of gates) {
        const path = route(
          ground ? target!.id : 'F01-' + core,
          blocked,
          false,
          false,
          gate,
          ground ? options : { returning: down },
        )
        if (!path || path.points.length < 2) continue
        const door = path.origin,
          lanes = door.capacity ?? 1
        // Reserve opposing turnstiles for entry and exit. Rejoin the same
        // exterior point, with the change of direction outside the facade.
        const entryCount = Math.ceil(lanes / 2)
        const count = down && lanes > 1 ? lanes - entryCount : entryCount
        const first = (ride?.slot ?? preference) % count
        const deadline = down ? v.end : ride ? (ride.ready ?? rideWindow(ride).enter) : v.end
        // The exit scanner may only borrow time from the walk after
        // alighting. The longer ride and wait before it are already fixed.
        const earliest = down && ride ? rideWindow(ride).clear : v.at
        const slack = deadline ? Math.min(5400, Math.max(0, (deadline - earliest - 3600) * 0.28)) : 0
        const gateOrder = Array.from({ length: count }, (_, i) => (first + i) % count)
        const pass = passages?.book(
          gateOrder.map((i) => door.id + (down ? ':out:' : ':in:') + i),
          {
            at: down ? (v.end ?? time) : v.at,
            gap: 680,
            early: down ? slack : 0,
            late: down ? 0 : slack,
          },
        )
        const index = (down && lanes > 1 ? entryCount : 0) + gateOrder[pass?.lane ?? 0]
        const lane = ((index - (lanes - 1) / 2) * (Math.max(door.w, door.h) - 0.48)) / lanes
        const threshold = approach(door, 1.8, lane),
          scan = approach(door, 2.46, lane),
          outside = approach(door, -4.3, v.kind === 'visit' ? ((preference % 7) - 3) * 0.38 : lane)
        const entry = down ? [...path.points].reverse() : path.points
        const beyond = approach(door, 7.74, lane)
        let through = merge('F01', beyond, [approach(door, 7.74), ...entry.slice(1)])
        let landing = upper?.points
        if (upper && !ride) {
          const lowerPort = stairPort(path.target, down),
            upperPort = stairPort(upper.origin, down)
          if (
            !movementSpace('F01', blocked)(through.at(-1)!, lowerPort) ||
            !movementSpace(target!.floor, blocked)(
              down ? upper.points.at(-1)! : upper.points[0],
              upperPort,
            )
          )
            continue
          through = stairJoin(path.target, down, lowerPort, through.reverse()).reverse()
          landing = stairJoin(
            upper.origin,
            down,
            upperPort,
            down ? [...upper.points].reverse() : upper.points,
          )
          if (down) landing.reverse()
        }
        const dest = upper?.points ?? path.points
        const last = down ? dest[0] : dest.at(-1)!
        if (!down && v.kind === 'visit') browsing = last
        const chair = target!.kind === 'seat' && v.kind !== 'visit' ? center(target!) : last
        if (!down) {
          // The scanner clock is independent of how far the destination
          // is. A short delay at the street end keeps the turnstile clear.
          time += pass?.delay ?? 0
          walk('F01', outside, threshold, 730)
          walk('F01', threshold, scan, 80)
          walk('F01', scan, scan, 410)
          walk('F01', scan, beyond, 610)
          anchor = steps.length
          follow('F01', ride ? queue(ride, 'F01', through) : through)
          if (upper) {
            if (ride) rideCar(ride, false)
            else {
              const cross = steps.length
              climb(core, false)
              stairsTiming.push({ core, from: anchor, cross, to: steps.length, down })
            }
            follow(target!.floor, landing!)
          }
          walk(target!.floor, last, chair)
        } else {
          walk(target!.floor, chair, last)
          const from = steps.length
          if (upper) {
            follow(target!.floor, ride ? queue(ride, target!.floor, upper.points) : landing!)
            if (ride) rideCar(ride, true)
            else climb(core, true)
          }
          const cross = steps.length
          follow('F01', through.reverse())
          if (upper && !ride) stairsTiming.push({ core, from, cross, to: steps.length, down })
          const wait = -(pass?.delay ?? 0)
          if (v.end) fit(v.end - 1690 - wait)
          walk('F01', beyond, scan, 610)
          walk('F01', scan, scan, 300)
          walk('F01', scan, threshold, 80)
          walk('F01', threshold, outside, 700 + wait)
          anchor = steps.length
        }
        return true
      }
    }
    return false
  }
  if (v.kind === 'break') {
    const via = v.via && byId.get(v.via)
    if (!via || via.private || via.floor !== target.floor) return null
    const trip = route(target.id, blocked, false, false, via.id)
    if (!trip || trip.points.length < 2) return null
    const door = trip.points.at(-1)!
    const seat = target.kind === 'seat' ? center(target) : door
    const outward = route(target.id, blocked, false, false, via.id, {
      returning: true,
      targetAt: door,
      originAt: trip.points[0],
    })
    if (!outward) return null
    walk(target.floor, seat, door)
    follow(target.floor, outward.points)
    stop = steps.length
    walk(target.floor, trip.points[0], trip.points[0], 3500 + (seed % 9) * 990)
    follow(target.floor, trip.points)
    walk(target.floor, door, seat)
  } else {
    if (v.kind !== 'out' && !leg(false, v.ride)) return null
    if (v.kind === 'visit') {
      const last = steps.at(-1)!
      stop = steps.length
      walk(target.floor, last.b, last.b, 3800 + (seed % 5) * 700)
    }
    if (v.kind !== 'in' && !leg(true, v.kind === 'out' ? v.ride : undefined)) return null
  }
  if (v.end) fit(v.end)
  // Shift the crossing within the two adjoining stretches, pinning their
  // outer endpoints. Stair queues never change lift or seat appointments.
  if (passages)
    for (const { core, from, cross, to, down } of stairsTiming) {
      const start = steps[from].start,
        at = steps[cross].start,
        end = steps[to - 1].end
      const { delay } = passages.book([core + (down ? ':down' : ':up')], {
        at,
        gap: 380,
        early: Math.min(2200, (at - start) * 0.22, (end - at) * 0.45),
        late: Math.min(4200, (at - start) * 0.68, (end - at) * 0.22),
      })
      if (!delay) continue
      const adjust = (t: number) =>
        t + delay * (t < at ? (t - start) / (at - start) : (end - t) / (end - at))
      for (let i = from; i < to; i++) {
        steps[i].start = adjust(steps[i].start)
        steps[i].end = adjust(steps[i].end)
      }
    }
  if (passages && stop > 0) {
    const destination = v.kind === 'break' && v.via ? byId.get(v.via)! : target
    reserveStop(steps, stop, passages, destination, blocked)
  }
  return { steps, seed, end: time }
}
// Visitors pause for several seconds at the same machine, tap or stack.
// Book the whole dwell interval, including room to depart. Only stretch
// the adjoining walking guides, leaving gates, lifts and stairs pinned.
function reserveStop(steps: Walk[], i: number, passages: Passages, target: Place, blocked: string[]) {
  const s = steps[i],
    before = steps[i - 1].path,
    after = steps[i + 1]?.path
  if (!before || !after) return
  before.stop = true
  let from = i - 1,
    to = i + 1
  while (steps[from - 1]?.path === before) from--
  while (steps[to + 1]?.path === after) to++
  const start = steps[from].start,
    end = steps[to].end
  // At a wide counter, use only positions on its actual front, reachable
  // from both guides. A sideways shift must not bypass a wall or corner.
  const spots = [s.a]
  if (target.kind === 'kiosk' || target.kind === 'water') {
    const c = center(target),
      d = len(c, s.a)
    const clear = movementSpace(s.floor, blocked)
    for (const offset of [-2.22, 2.22]) {
      const p = { x: s.a.x - ((s.a.y - c.y) * offset) / d, y: s.a.y + ((s.a.x - c.x) * offset) / d }
      if (clear(s.a, p) && clear(steps[i - 1].a, p) && clear(p, steps[i + 1].b)) spots.push(p)
    }
  }
  const { lane, delay } = passages.book(
    spots.map((p) => s.floor + ':' + p.x.toFixed(2) + ':' + p.y.toFixed(2)),
    {
      at: s.start,
      duration: s.end - s.start,
      gap: 900,
      early: Math.min(5600, (s.start - start) * 0.28),
      late: Math.min(5600, (end - s.end) * 0.28),
    },
  )
  if (!delay && !lane) return
  if (lane) {
    const p = spots[lane]
    steps[i - 1].b = s.a = s.b = steps[i + 1].a = p
    before.points = [...before.points.slice(0, -1), p]
    after.points = [p, ...after.points.slice(1)]
    // Re-index arc lengths, including later trips across a landing. The
    // steering profile and gait phase both use the absolute distance.
    for (let j = i - 1; j < steps.length; j++) {
      const leg = steps[j],
        prev = steps[j - 1]
      leg.distance = prev ? prev.distance + len(prev.a, prev.b) : 0
      if (leg.path) {
        if (leg.path !== prev?.path) leg.path.startDistance = leg.distance
        leg.path.length = leg.distance - leg.path.startDistance + len(leg.a, leg.b)
      }
      if (j <= i + 1)
        leg.heading = j === i ? steps[i - 1].heading : Math.atan2(leg.b.x - leg.a.x, leg.b.y - leg.a.y)
    }
  }
  s.start += delay
  s.end += delay
  function retime(lo: number, hi: number, path: WalkPath, begin: number, finish: number) {
    const rate = (finish - begin) / path.length
    for (let j = lo; j <= hi; j++) {
      const leg = steps[j]
      leg.start = begin + (leg.distance - path.startDistance) * rate
      leg.end = j === hi ? finish : begin + (steps[j + 1].distance - path.startDistance) * rate
    }
  }
  retime(from, i - 1, before, start, s.start)
  retime(i + 1, to, after, s.end, end)
}

export function locateWalker(trip: Journey, floor: string, now: number): Walker | undefined {
  if (now < trip.steps[0].start || now >= trip.end) return
  let l = 0,
    r = trip.steps.length - 1
  while (l < r) {
    const mid = (l + r) >> 1
    if (trip.steps[mid].end <= now) l = mid + 1
    else r = mid
  }
  const { a, b, start, end, heading, distance, floor: level, base, top, cabin, path } = trip.steps[l]
  if (now < start || (!cabin && level !== floor)) return
  const t = (now - start) / (end - start),
    d = len(a, b)
  const phase = ((distance + d * t) * Math.PI) / 2.15
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    guide: path
      ? { path, along: distance - path.startDistance + d * t, speed: (d * 1000) / (end - start) }
      : undefined,
    angle: heading,
    phase,
    seed: trip.seed,
    moving: d > 0.001,
    height: base + (top - base) * t,
    cabin,
    fade: 1,
  }
}
