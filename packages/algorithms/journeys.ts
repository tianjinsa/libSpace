import { byId, center, metres, type Point, type Place } from '../spatial'
import { levelOf, type Visit } from '../shared'
import { route } from './routing'

export type Walk = {
  floor: string
  a: Point
  b: Point
  start: number
  end: number
  heading: number
  distance: number
}
export type Journey = { steps: Walk[]; seed: number; end: number }
export type Walker = Point & {
  angle: number
  phase: number
  seed: number
  moving: boolean
  fade: number
}
const portals = ['ENT', 'EX01', 'EX02', 'EX03']
const stairs = ['ST01', 'ST02', 'ST03']
const len = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)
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

/** A path is planned once, not on each frame. Only the short exterior apron
 * lies outside the indoor network. Transfers disappear between stair landings. */
export function journey(v: Visit, blocked: string[]): Journey | null {
  const target = byId.get(v.target)
  if (!target || target.private) return null
  let seed = v.at >>> 0
  for (const c of v.target) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0
  const ground = target.floor === 'F01'
  const preferred = target.rotation ? 1 : target.y > 135 ? 2 : 0
  const gates = circuit(portals, seed % 4)
  const cores = circuit(stairs, preferred)
  const speed = 2.42 + (seed % 9) * 0.084
  const steps: Walk[] = []
  let time = v.at,
    distance = 0,
    heading = 0
  function walk(floor: string, a: Point, b: Point, wait = 0) {
    const d = len(a, b)
    if (!wait && d < 0.001) return
    const duration = wait || (1000 * d * metres) / speed
    if (!wait) heading = Math.atan2(b.x - a.x, b.y - a.y)
    steps.push({ floor, a, b, start: time, end: time + duration, heading, distance })
    time += duration
    distance += d
  }
  function follow(floor: string, points: Point[], reverse = false) {
    const path = reverse ? [...points].reverse() : points
    for (let i = 1; i < path.length; i++) walk(floor, path[i - 1], path[i])
  }
  if (v.kind === 'break') {
    const via = v.via && byId.get(v.via)
    if (!via || via.private || via.floor !== target.floor) return null
    // Route from the common service point once and reuse that shortest path tree.
    const trip = route(target.id, blocked, false, false, via.id)
    if (!trip || trip.points.length < 2) return null
    follow(target.floor, trip.points, true)
    walk(target.floor, trip.points[0], trip.points[0], 3500 + (seed % 9) * 990)
    follow(target.floor, trip.points)
    return { steps, seed, end: time }
  }
  for (const core of cores) {
    if (
      !ground &&
      Array.from({ length: levelOf(target.floor) }, (_, i) => 'F0' + (i + 1) + '-' + core).some(
        (k) => blocked.includes(k) || blocked.includes(k.slice(0, 3)),
      )
    )
      continue
    const upper = ground ? null : route(target.id, blocked, false, false, target.floor + '-' + core)
    if (!ground && !upper) continue
    for (const suffix of gates) {
      const id = 'F01-' + suffix
      const path = route(ground ? target.id : 'F01-' + core, blocked, false, false, id)
      if (!path || path.points.length < 2) continue
      const door = path.origin,
        lanes = door.capacity ?? 1
      const lane = (((seed % lanes) - (lanes - 1) / 2) * (Math.max(door.w, door.h) - 0.48)) / lanes
      const threshold = approach(door, 1.8, lane),
        scan = approach(door, 2.46, lane),
        outside = approach(door, -4.3, lane)
      // Clear the ends of all pedestals before merging back onto the indoor path.
      const through = [scan, approach(door, 7.74, lane), approach(door, 7.74), ...path.points.slice(1)]
      const transfer = 1650 * (levelOf(target.floor) - 1)
      const last = upper?.points.at(-1) ?? path.points.at(-1)!
      if (v.kind !== 'out') {
        walk('F01', outside, threshold)
        walk('F01', threshold, scan)
        walk('F01', scan, scan, 520)
        follow('F01', through)
        if (upper) {
          time += transfer
          follow(target.floor, upper.points)
        }
      }
      if (v.kind === 'visit') walk(target.floor, last, last, 3800 + (seed % 5) * 700)
      if (v.kind !== 'in') {
        if (upper) {
          follow(target.floor, upper.points, true)
          time += transfer
        }
        follow('F01', through, true)
        walk('F01', scan, scan, 300)
        walk('F01', scan, outside)
      }
      return { steps, seed, end: time }
    }
    if (ground) break
  }
  return null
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
  const { a, b, start, end, heading, distance, floor: level } = trip.steps[l]
  if (now < start || level !== floor) return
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
    fade: Math.min(1, (now - trip.steps[0].start) / 280, (trip.end - now) / 280),
  }
}
