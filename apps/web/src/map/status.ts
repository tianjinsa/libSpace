import polygonClipping, { type Polygon } from 'polygon-clipping'
import polylabel from 'polylabel'
import {
  ancestors,
  byId,
  center,
  contains,
  corners,
  court,
  floorOutline,
  floorPlaces,
  liftCode,
  liftStops,
  nameOf,
  ringPoint,
  visible,
  type Place,
  type Point,
} from '../../../../packages/spatial'
import type { Overview } from '../../../../packages/shared'

// All colours here describe a direct report. Inherited restrictions belong to
// effects() and never become paint instructions for the objects in that space.
export const states = {
  emergency: { text: '紧急封锁', ink: '#b32d3f', fill: '#d03446', wash: 0.1, stripe: 0.28 },
  fault: { text: '故障停用', ink: '#bf3046', fill: '#d5374d', wash: 0.08, stripe: 0.23 },
  maintenance: { text: '维修中', ink: '#96520b', fill: '#c5780e', wash: 0.085, stripe: 0.25 },
  closed: { text: '暂停开放', ink: '#405875', fill: '#506b8b', wash: 0.078, stripe: 0.23 },
  limited: { text: '服务受限', ink: '#966016', fill: '#bd811f', wash: 0.065, stripe: 0.2 },
}
export type Status = keyof typeof states
type Snapshot = Pick<Overview, 'closed' | 'faults' | 'emergency'>
export type StatusIndex = Map<string, Status[]>
const cached = new WeakMap<Snapshot, StatusIndex>()
const priority = Object.keys(states) as Status[]
const spatial = (p?: Place) =>
  !p || ['atrium', 'zone', 'room', 'office', 'restroom', 'aisle', 'stair'].includes(p.kind)

export function statusIndex(snapshot: Snapshot) {
  const hit = cached.get(snapshot)
  if (hit) return hit
  const out: StatusIndex = new Map()
  function add(target: string, status: Status) {
    const code = liftCode(target)
    for (const id of code ? liftStops(code) : [target]) {
      const list = out.get(id) ?? []
      if (!list.includes(status)) list.push(status)
      out.set(id, list)
    }
  }
  for (const id of snapshot.emergency?.blocked ?? []) add(id, 'emergency')
  for (const f of snapshot.faults) {
    const area = !liftCode(f.target) && spatial(byId.get(f.target))
    const service = f.kind === '卫生' || f.kind === '噪声'
    add(f.target, !f.blocking ? 'limited' : area || service ? 'maintenance' : 'fault')
  }
  for (const id of snapshot.closed) add(id, 'closed')
  for (const list of out.values()) list.sort((a, b) => priority.indexOf(a) - priority.indexOf(b))
  cached.set(snapshot, out)
  return out
}

export function statusSources(id: string, index: StatusIndex) {
  return ancestors(id).flatMap((source) =>
    (index.get(source) ?? []).map((status) => ({ source, status })),
  )
}
export function floorStatus(id: string, index: StatusIndex) {
  return priority.filter((s) => index.get('ALL')?.includes(s) || index.get(id)?.includes(s))
}
export function statusText(list: Status[]) {
  return list.map((s) => states[s].text).join(' · ')
}
export type Footprint = { outer: Point[]; holes: Point[][] }
export const hatchDegrees = (s: Status) =>
  s === 'emergency' ? 22.5 : s === 'limited' ? -22.5 : s === 'closed' ? 45 : -45
export const voidRadius = 9.65
function arc(c: Point, r: number, start: number, sweep: number, steps: number) {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((start + (sweep * i) / steps) * Math.PI) / 180
    return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) }
  })
}
// These rings are consumed by both renderers, including the actual 3D slab.
const slabs = new Map<string, Footprint>()
export function floorFootprint(floor: string): Footprint {
  let plan = slabs.get(floor)
  if (!plan) {
    const holes = floorPlaces(floor)
      .filter((p) => p.kind === 'lift')
      .map((p) => corners(p, -0.12))
    if (floor !== 'B01' && floor !== 'F01') holes.push(arc(court, voidRadius, 0, 360, 128).slice(0, -1))
    plan = { outer: floorOutline(floor), holes }
    slabs.set(floor, plan)
  }
  return plan
}
function region(p: Place): Footprint {
  const outer =
    p.design === 'arc'
      ? [
          ...arc(court, court.radius + court.width / 2, p.angle - 45, 90, 32),
          ...arc(court, court.radius - court.width / 2, p.angle + 45, -90, 32),
        ]
      : p.kind === 'atrium'
        ? arc(center(p), p.w / 2, 0, 360, 128).slice(0, -1)
        : corners(p)
  return { outer, holes: [] }
}
export type StatusMark = {
  id: string
  statuses: Status[]
  title: string
  shape?: Footprint
  anchor?: Point
  height: number
  taskCount?: number
  taskState?: 'todo' | 'active' | 'waiting'
  clearance?: number
  target?: string
}
const heights: Partial<Record<Place['kind'], number>> = {
  seat: 2.6,
  desk: 2.5,
  shelf: 8.7,
  storage: 5.9,
  lift: 7,
  printer: 2.8,
  kiosk: 4,
  counter: 4,
  water: 4.7,
  locker: 4,
  door: 7,
  freight: 5.4,
  entrance: 7.8,
  exit: 7.8,
}

// Work orders have their own optional numeric badge; they never paint a
// second copy of a closed zone or change its incident classification.
export function taskMarks(floor: string, jobs: Overview['jobs']): StatusMark[] {
  return jobs.flatMap(({ target, count, active = 0, waiting = 0 }) => {
    const p = byId.get(target)
    if (p?.floor !== floor || !count) return []
    return [
      {
        id: 'task-' + target,
        target,
        taskCount: count,
        taskState: waiting ? ('waiting' as const) : active ? ('active' as const) : ('todo' as const),
        statuses: [],
        title: p.name + ' · ' + count + ' 项未完成任务，执行中 ' + active + '，等待 ' + waiting,
        height: heights[p.kind] ?? 0.2,
        anchor: p.design === 'arc' ? ringPoint(p.angle) : corners(p)[1],
      },
    ]
  })
}

// Snap only the floating-point noise from the rotated wing and arc endpoints.
// Never buffer regions to bridge a real path, even a very narrow one.
function polygon(f: Footprint): Polygon {
  const snap = (v: number) => Math.round(v * 1e7) / 1e7
  return [f.outer, ...f.holes].map((r) => r.map(({ x, y }) => [snap(x), snap(y)]))
}
export function mergedAreas(shapes: Footprint[], slab: Footprint) {
  if (!shapes.length) return []
  const [first, ...others] = shapes.map(polygon)
  const union = others.length ? polygonClipping.union(first, ...others) : first
  return polygonClipping.intersection(union, polygon(slab)).map((poly) => {
    // Pick a point inside the connected component, even for concave rooms and rings.
    const label = polylabel(poly, 0.25)
    const [x, y] = label
    const [outer, ...holes] = poly.map((ring) => ring.slice(0, -1).map(([x, y]) => ({ x, y })))
    return { shape: { outer, holes }, anchor: { x, y }, clearance: label.distance }
  })
}

// If a long concourse merges into the annulus, a pole on the ring can
// place half of the caption across the void. Use a straight stretch of
// that same connected component when one exists.
function inside(shape: Footprint, q: Point) {
  let hit = false
  for (const r of [shape.outer, ...shape.holes]) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[j],
        b = r[i]
      if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
    }
  }
  return hit
}
function clearTitle(anchor: Point, areas: Place[], shape: Footprint) {
  if (Math.hypot(anchor.x - court.x, anchor.y - court.y) < court.radius + court.width / 2) {
    const straight = areas.find((p) => p.kind === 'aisle' && p.w > 45 && inside(shape, center(p)))
    if (straight) anchor = center(straight)
    else if (inside(shape, ringPoint(270))) anchor = ringPoint(270)
  }
  for (const p of areas) {
    if (p.design === 'arc' || !contains(p, anchor.x, anchor.y)) continue
    const c = center(p)
    const aisle = p.kind === 'aisle'
    const room = ['office', 'room', 'restroom'].includes(p.kind)
    if (!aisle && !room) continue
    if (Math.hypot(c.x - anchor.x, c.y - anchor.y) > Math.max(p.w, p.h) * 0.16) continue
    const u = aisle && p.w >= p.h ? p.w * 0.26 : 0
    const v = room ? (p.angle === 180 ? -1 : 1) * p.h * 0.24 : aisle && p.h > p.w ? p.h * 0.26 : 0
    const cos = Math.cos(p.rotation),
      sin = Math.sin(p.rotation)
    const point = { x: c.x + cos * u - sin * v, y: c.y + sin * u + cos * v }
    if (inside(shape, point)) return point
  }
  return anchor
}
// One entry per theme in the active viewport. A new device fault cannot
// invalidate the clipped geometry of unrelated areas.
type SurfaceCache = Map<Status, { key: string; parts: StatusMark[] }>
export const createSurfaceCache = (): SurfaceCache => new Map()
export function mapMarks(floor: string, index: StatusIndex, internal: boolean, cache?: SurfaceCache) {
  const marks: StatusMark[] = []
  const slab = floorFootprint(floor)
  const whole = floorStatus(floor, index)
  for (const status of whole)
    marks.push({
      id: floor + '-' + status,
      statuses: [status],
      title: floor + ' · ' + states[status].text,
      shape: slab,
      height: 0,
    })
  const regions = new Map<Status, Place[]>()
  // Iterate explicit events, not thousands of descendants. The index remains
  // intact, so a hidden local closure can reappear as soon as its parent opens.
  for (const [id, list] of index) {
    const p = byId.get(id)
    if (p?.floor !== floor || !visible(id, internal)) continue
    const parents = ancestors(id).slice(1)
    const statuses = list.filter((s) => !parents.some((a) => index.get(a)?.includes(s)))
    if (!statuses.length) continue
    if (spatial(p)) {
      for (const status of statuses) {
        if (!regions.has(status)) regions.set(status, [])
        regions.get(status)!.push(p)
      }
    } else {
      marks.push({
        id,
        statuses,
        target: id,
        title: nameOf(id) + ' · ' + statusText(statuses),
        anchor: center(p),
        height: heights[p.kind] ?? 2.6,
      })
    }
  }
  for (const [status, areas] of regions) {
    const key = areas
      .map((p) => p.id)
      .sort()
      .join('|')
    const prev = cache?.get(status)
    if (prev?.key === key) {
      marks.push(...prev.parts)
      continue
    }
    const parts: StatusMark[] = mergedAreas(areas.map(region), slab).map(
      ({ shape, anchor, clearance }, i) => {
        const point = clearTitle(anchor, areas, shape)
        const target = areas.find((p) => contains(p, point.x, point.y))?.id
        return {
          id: floor + '-' + status + '-' + i,
          statuses: [status],
          title: states[status].text,
          height: 0.2,
          shape,
          anchor: point,
          clearance,
          target,
        }
      },
    )
    cache?.set(status, { key, parts })
    marks.push(...parts)
  }
  return marks
}
