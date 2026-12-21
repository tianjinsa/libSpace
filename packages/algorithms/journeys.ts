import { byId, center, metres, storeyHeight, type Point, type Place } from '../spatial'
import {
  floorAt,
  levelOf,
  readerSeed,
  rideWindow,
  type LiftCode,
  type Ride,
  type Visit,
} from '../shared'
import { route } from './routing'

export type Walk = {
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
  angle: number
  phase: number
  seed: number
  moving: boolean
  fade: number
  height: number
  cabin?: LiftCode
}
const portals = ['ENT', 'EX01', 'EX02', 'EX03']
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

// Each client solves the aisle graph once per action. The shared trip clock
// anchors boarding and alighting, even when a map opens while a car is moving.
export function journey(v: Visit, blocked: string[]): Journey | null {
  const target = byId.get(v.target)
  if (!target || target.private) return null
  const seed = readerSeed(v.target)
  const ground = target.floor === 'F01'
  const preferred = target.rotation ? 1 : target.y > 135 ? 2 : 0
  const gates = circuit(portals, (v.at + seed) % 4)
  if (v.gate) gates.sort((a, b) => Number('F01-' + b === v.gate) - Number('F01-' + a === v.gate))
  const speed = 2.42 + (seed % 9) * 0.084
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
  function follow(floor: string, points: Point[], reverse = false) {
    const path = reverse ? [...points].reverse() : points
    for (let i = 1; i < path.length; i++) walk(floor, path[i - 1], path[i])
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
  // Follow both flights of each switchback stair, including the rear landing.
  function climb(core: string, down: boolean) {
    const n = levelOf(target!.floor)
    for (let i = 1; i < n; i++) {
      const floor = floorAt(down ? n - i : i),
        p = byId.get(floor + '-' + core)!
      const d = depth(p),
        u = ((p.angle % 180 ? p.h : p.w) - 0.85) / 4
      const nodes: [Point, number][] = [
        [approach(p, d / 2 + 1.3), 0],
        [approach(p, d / 2 - 1.6), 0],
        [approach(p, d / 2 - 3.2, -u), 0],
        [approach(p, -d / 2 + 2.3, -u), storeyHeight / 2],
        [approach(p, -d / 2 + 1.2, -u), storeyHeight / 2],
        [approach(p, -d / 2 + 1.2, u), storeyHeight / 2],
        [approach(p, -d / 2 + 2.3, u), storeyHeight / 2],
        [approach(p, d / 2 - 3.2, u), storeyHeight],
        [approach(p, d / 2 - 1.6), storeyHeight],
        [approach(p, d / 2 + 1.3), storeyHeight],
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
    fit(enter, true)
    walk(from, port, sill, 440)
    walk(from, sill, slot, boarded - enter - 440)
    heading = (lift.angle * Math.PI) / 180 - lift.rotation
    walk(from, slot, slot, exit - boarded, 0, 0, r.code)
    walk(to, slot, sill, clear - exit - 440)
    walk(to, sill, port, 440)
    anchor = steps.length
  }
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
      const upper = ground ? null : route(target!.id, blocked, false, false, target!.floor + '-' + core)
      if (!ground && !upper) continue
      for (const suffix of gates) {
        const path = route(ground ? target!.id : 'F01-' + core, blocked, false, false, 'F01-' + suffix)
        if (!path || path.points.length < 2) continue
        const door = path.origin,
          lanes = door.capacity ?? 1
        const lane =
          ((((v.at + seed) % lanes) - (lanes - 1) / 2) * (Math.max(door.w, door.h) - 0.48)) / lanes
        const threshold = approach(door, 1.8, lane),
          scan = approach(door, 2.46, lane),
          outside = approach(door, -4.3, lane)
        const through = [scan, approach(door, 7.74, lane), approach(door, 7.74), ...path.points.slice(1)]
        const last = upper?.points.at(-1) ?? path.points.at(-1)!
        const chair = target!.kind === 'seat' && v.kind !== 'visit' ? center(target!) : last
        if (!down) {
          walk('F01', outside, threshold)
          walk('F01', threshold, scan)
          walk('F01', scan, scan, 520)
          follow('F01', through)
          if (upper) {
            if (ride) rideCar(ride, false)
            else climb(core, false)
            follow(target!.floor, upper.points)
          }
          walk(target!.floor, last, chair)
        } else {
          walk(target!.floor, chair, last)
          if (upper) {
            follow(target!.floor, upper.points, true)
            if (ride) rideCar(ride, true)
            else climb(core, true)
          }
          follow('F01', through, true)
          walk('F01', scan, scan, 300)
          walk('F01', scan, outside)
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
    walk(target.floor, seat, door)
    follow(target.floor, trip.points, true)
    walk(target.floor, trip.points[0], trip.points[0], 3500 + (seed % 9) * 990)
    follow(target.floor, trip.points)
    walk(target.floor, door, seat)
  } else {
    if (v.kind !== 'out' && !leg(false, v.ride)) return null
    if (v.kind === 'visit') {
      const last = steps.at(-1)!
      walk(target.floor, last.b, last.b, 3800 + (seed % 5) * 700)
    }
    if (v.kind !== 'in' && !leg(true, v.kind === 'out' ? v.ride : undefined)) return null
  }
  if (v.end) fit(v.end)
  return { steps, seed, end: time }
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
  const { a, b, start, end, heading, distance, floor: level, base, top, cabin } = trip.steps[l]
  if (now < start || (!cabin && level !== floor)) return
  const t = (now - start) / (end - start),
    d = len(a, b)
  const phase = ((distance + d * t) * Math.PI) / 2.15
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: heading,
    phase,
    seed: trip.seed,
    moving: d > 0.001,
    height: base + (top - base) * t,
    cabin,
    fade: 1,
  }
}
