import {
  center,
  court,
  floorOutline,
  floorPlaces,
  inBuilding,
  wallThickness,
  type Place,
  type Point,
} from '../spatial'

export const clearance = 1.02 // 30.6 cm on each side of the walker's centre
export const walkable = (p: Place) => p.kind === 'zone' || p.kind === 'aisle' || p.kind === 'door'
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const mix = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
})

export type Box = Point & { w: number; h: number; cos: number; sin: number }
export function box(p: Place): Box {
  return { ...center(p), w: p.w / 2, h: p.h / 2, cos: Math.cos(p.rotation), sin: Math.sin(p.rotation) }
}

// Inverse transform the segment to the local wing. Return the actual interval,
// so an area can be reached at its edge, including at a rotated entrance.
export function clipRect(o: Box, a: Point, b: Point, pad = 0) {
  const dx = a.x - o.x,
    dy = a.y - o.y,
    vx = b.x - a.x,
    vy = b.y - a.y
  let lo = 0,
    hi = 1
  function clip(x: number, d: number, h: number) {
    if (Math.abs(d) < 1e-10) return Math.abs(x) <= h
    const u = (-h - x) / d,
      w = (h - x) / d
    lo = Math.max(lo, Math.min(u, w))
    hi = Math.min(hi, Math.max(u, w))
    return lo <= hi
  }
  if (
    clip(dx * o.cos + dy * o.sin, vx * o.cos + vy * o.sin, o.w + pad) &&
    clip(dy * o.cos - dx * o.sin, vy * o.cos - vx * o.sin, o.h + pad)
  )
    return { lo, hi }
}

// Intersect a segment with the two radial half-planes of a 90° gallery,
// then check the range of radii over the remaining interval.
function crossesArc(o: Box, a: Point, b: Point, pad: number) {
  const x = a.x - o.x,
    y = a.y - o.y,
    u = b.x - a.x,
    v = b.y - a.y
  let lo = 0,
    hi = 1
  for (const sign of [-1, 1]) {
    const nx = o.cos - sign * o.sin,
      ny = o.sin + sign * o.cos
    const k = nx * u + ny * v,
      s = nx * x + ny * y + Math.SQRT2 * pad
    if (Math.abs(k) < 1e-10) {
      if (s < 0) return false
    } else if (k > 0) lo = Math.max(lo, -s / k)
    else hi = Math.min(hi, -s / k)
    if (lo > hi) return false
  }
  const r = (t: number) => (x + t * u) ** 2 + (y + t * v) ** 2
  const near = Math.max(lo, Math.min(hi, -(x * u + y * v) / (u * u + v * v || 1)))
  return (
    r(near) <= (court.radius + court.width / 2 + pad) ** 2 &&
    Math.max(r(lo), r(hi)) >= (court.radius - court.width / 2 - pad) ** 2
  )
}

type Obstacle = Box & { shape: 'box' | 'disk' | 'arc'; pad: number; stamp: number }
export type Clear = (a: Point, b: Point) => boolean

/** Shared swept-segment test for route edges, terminal access and local motion.
 * Buckets contain expanded footprints, including the concave outer facade.
 * A narrow gap may constrain a walk but never generates a new routing edge. */
export function walkSpace(floor: string, closed: Place[]): Clear {
  const cells = new Map<number, Obstacle[]>()
  function add(o: Box, shape: Obstacle['shape'] = 'box', pad = clearance) {
    const item: Obstacle = { ...o, shape, pad, stamp: 0 }
    const c = Math.abs(o.cos),
      s = Math.abs(o.sin)
    const w = shape === 'box' ? c * (o.w + pad) + s * (o.h + pad) : o.w + pad
    const h = shape === 'box' ? s * (o.w + pad) + c * (o.h + pad) : o.w + pad
    for (let y = Math.floor((o.y - h) / 10); y <= Math.floor((o.y + h) / 10); y++)
      for (let x = Math.floor((o.x - w) / 10); x <= Math.floor((o.x + w) / 10); x++) {
        const key = y * 64 + x
        if (!cells.has(key)) cells.set(key, [])
        cells.get(key)!.push(item)
      }
  }
  for (const p of floorPlaces(floor)) {
    if (!walkable(p)) add(box(p), p.kind === 'atrium' || p.kind === 'booth' ? 'disk' : 'box')
  }
  for (const p of closed) {
    if (p.design === 'arc') {
      const angle = (p.angle * Math.PI) / 180
      add({ ...box(p), cos: Math.cos(angle), sin: Math.sin(angle) }, 'arc', 0.05)
    } else add(box(p), 'box', 0.05)
  }
  const outline = floorOutline(floor)
  for (const [i, a] of outline.entries()) {
    const b = outline[(i + 1) % outline.length],
      d = dist(a, b)
    add({
      ...mix(a, b, 0.5),
      cos: (b.x - a.x) / d,
      sin: (b.y - a.y) / d,
      w: d / 2,
      h: wallThickness / 2,
    })
  }
  let stamp = 0
  return (a, b) => {
    if (!inBuilding(a.x, a.y, floor) || !inBuilding(b.x, b.y, floor)) return false
    stamp++
    const x0 = Math.floor(Math.min(a.x, b.x) / 10),
      x1 = Math.floor(Math.max(a.x, b.x) / 10)
    const y0 = Math.floor(Math.min(a.y, b.y) / 10),
      y1 = Math.floor(Math.max(a.y, b.y) / 10)
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const list = cells.get(y * 64 + x)
        if (!list) continue
        for (const p of list) {
          if (p.stamp === stamp) continue
          p.stamp = stamp
          if (p.shape === 'box') {
            if (clipRect(p, a, b, p.pad)) return false
          } else if (p.shape === 'arc') {
            if (crossesArc(p, a, b, p.pad)) return false
          } else {
            const dx = a.x - p.x,
              dy = a.y - p.y,
              u = b.x - a.x,
              v = b.y - a.y
            const t = Math.min(1, Math.max(0, -(dx * u + dy * v) / (u * u + v * v || 1)))
            if ((dx + u * t) ** 2 + (dy + v * t) ** 2 <= (p.w + p.pad) ** 2) return false
          }
        }
      }
    return true
  }
}
