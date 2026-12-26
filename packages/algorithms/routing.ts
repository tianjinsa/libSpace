import {
  byId,
  floorPlaces,
  ancestors,
  center,
  contains,
  corners,
  inBuilding,
  liftCode,
  lanes,
  ringPoint,
  type Point,
  type Place,
  type Lane,
} from '../spatial'

export type Route = { origin: Place; target: Place; points: Point[]; distance: number }
const gates = ['stair', 'lift', 'exit', 'entrance', 'dock']
const walkable = ['zone', 'aisle', 'door']
const clearance = 1.02 // metres per unit = .30, leave room for the body either side of the centreline
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const diff = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const mix = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
})
const near = (a: Point, b: Point) => dist(a, b) < 0.0001
const direction = (p: Place, angle = p.angle) => {
  const t = (angle * Math.PI) / 180 - p.rotation
  return { x: Math.sin(t), y: Math.cos(t) }
}
function front(p: Place, angle = p.angle, shift = 0, margin = 1.3) {
  const c = center(p),
    v = direction(p, angle),
    d = (angle % 180 === 0 ? p.h : p.w) / 2 + margin
  return { x: c.x + v.x * d + v.y * shift, y: c.y + v.y * d - v.x * shift }
}
function doors(p: Place): Point[] {
  if (p.kind === 'lounge' && p.design?.startsWith('soft-')) return [front(p, p.angle, 0, 1.16)]
  if (p.kind === 'water' && p.design === 'recess') return [front(p)]
  if (p.kind === 'seat' || p.design === 'sofa') {
    if (p.design === 'sofa') return [front(p, p.y < center(byId.get(p.parent)!).y ? 180 : 0, 0, 1.1)]
    return [front(p, p.angle, 0, 1.1)]
  }
  if (p.kind === 'desk' || p.design === 'alcove') {
    if (p.design === 'alcove') return [front(p, 180), front(p, 0)]
    return floorPlaces(p.floor)
      .filter((v) => v.parent === p.id && v.kind === 'seat')
      .flatMap(doors)
  }
  if (p.kind === 'shelf' || p.kind === 'storage' || p.kind === 'periodical')
    return [90, 270].flatMap((a) => [0, p.h * 0.26, -p.h * 0.26].map((s) => front(p, a, s, 1.1)))
  if (p.kind === 'atrium') return [0, 90, 180, 270].map(ringPoint)
  if (gates.includes(p.kind) || ['restroom', 'room', 'office', 'freight'].includes(p.kind))
    return [front(p)]
  return [0, 180, 90, 270].map((angle) => front(p, angle, 0, 1.1))
}

// All navigation, including dead-end branches, is authored with the floor plan. Geometry
// may remove an edge but can never create a shortcut through a gap in the furniture.
function obstacles(floor: string, closed: Place[]) {
  const cells = new Map<number, Place[]>()
  function scan(a: Point, b: Point, pad: number, fn: (key: number) => boolean) {
    const x0 = Math.floor((Math.min(a.x, b.x) - pad) / 10),
      x1 = Math.floor((Math.max(a.x, b.x) + pad) / 10)
    const y0 = Math.floor((Math.min(a.y, b.y) - pad) / 10),
      y1 = Math.floor((Math.max(a.y, b.y) + pad) / 10)
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (fn(y * 64 + x)) return true
    return false
  }
  for (const p of floorPlaces(floor)) {
    if (walkable.includes(p.kind)) continue
    const pts = corners(p, clearance)
    const xs = pts.map((v) => v.x),
      ys = pts.map((v) => v.y)
    scan(
      { x: Math.min(...xs), y: Math.min(...ys) },
      { x: Math.max(...xs), y: Math.max(...ys) },
      0,
      (key) => {
        if (!cells.has(key)) cells.set(key, [])
        cells.get(key)!.push(p)
        return false
      },
    )
  }
  // Inverse-transform the segment into the wing frame and clip against the expanded footprint.
  function intersects(p: Place, a: Point, b: Point, r: number) {
    if (p.design === 'arc') {
      const steps = Math.ceil(dist(a, b) * 2)
      for (let i = 0; i <= steps; i++) {
        const q = mix(a, b, i / Math.max(1, steps))
        if (contains(p, q.x, q.y, r)) return true
      }
      return false
    }
    const c = center(p)
    const v = diff(b, a),
      q = diff(a, c)
    if (p.kind === 'atrium' || p.kind === 'booth') {
      const t = Math.min(1, Math.max(0, -dot(q, v) / (dot(v, v) || 1)))
      return Math.hypot(q.x + t * v.x, q.y + t * v.y) < p.w / 2 + r
    }
    const cos = Math.cos(p.rotation),
      sin = Math.sin(p.rotation)
    let lo = 0,
      hi = 1
    function clip(x: number, d: number, h: number) {
      if (Math.abs(d) < 1e-9) return Math.abs(x) < h
      const u = (-h - x) / d,
        w = (h - x) / d
      lo = Math.max(lo, Math.min(u, w))
      hi = Math.min(hi, Math.max(u, w))
      return lo <= hi
    }
    return (
      clip(q.x * cos + q.y * sin, v.x * cos + v.y * sin, p.w / 2 + r) &&
      clip(q.y * cos - q.x * sin, v.y * cos - v.x * sin, p.h / 2 + r)
    )
  }
  return (a: Point, b: Point) =>
    inBuilding(a.x, a.y, floor) &&
    inBuilding(b.x, b.y, floor) &&
    !closed.some((p) => intersects(p, a, b, 0.05)) &&
    !scan(a, b, 0, (key) => cells.get(key)?.some((p) => intersects(p, a, b, clearance)) ?? false)
}

type Node = { pt: Point; adj: { to: number; cost: number }[] }
type Street = Lane & { nodes: number[]; cuts: number[] }
function streets(floor: string, internal: boolean, clear: (a: Point, b: Point) => boolean) {
  const roads: Street[] = (lanes.get(floor) ?? [])
    .filter((r) => internal || !r.private)
    .map((r) => ({ ...r, nodes: [], cuts: [0, 1] }))
  // Split at physical crossings, including shared ends of collinear aisles.
  for (const [i, r] of roads.entries()) {
    const u = diff(r.b, r.a)
    for (let j = 0; j < i; j++) {
      const s = roads[j],
        v = diff(s.b, s.a),
        q = diff(s.a, r.a)
      const det = cross(u, v)
      if (Math.abs(det) < 1e-8) {
        if (Math.abs(cross(u, q)) > 1e-7) continue
        for (const x of [s.a, s.b]) r.cuts.push(dot(diff(x, r.a), u) / dot(u, u))
        for (const x of [r.a, r.b]) s.cuts.push(dot(diff(x, s.a), v) / dot(v, v))
      } else {
        const t = cross(q, v) / det,
          w = cross(q, u) / det
        if (t >= -1e-7 && t <= 1.0000001 && w >= -1e-7 && w <= 1.0000001) {
          r.cuts.push(t)
          s.cuts.push(w)
        }
      }
    }
  }
  const nodes: Node[] = [],
    index = new Map<string, number>()
  function node(pt: Point) {
    const k = Math.round(pt.x * 10000) + ',' + Math.round(pt.y * 10000)
    if (!index.has(k)) {
      index.set(k, nodes.length)
      nodes.push({ pt, adj: [] })
    }
    return index.get(k)!
  }
  for (const r of roads) {
    const steps = Math.ceil(dist(r.a, r.b) / 1.5)
    for (let i = 1; i < steps; i++) r.cuts.push(i / steps)
    let previous = -1
    for (const t of r.cuts.sort((a, b) => a - b)) {
      if (t < 0 || t > 1) continue
      const pt = mix(r.a, r.b, t),
        n = node(pt)
      if (previous === n) continue
      if (previous !== -1 && clear(nodes[previous].pt, pt)) {
        const cost = dist(nodes[previous].pt, pt) * (r.main ? 1 : 1.18)
        nodes[n].adj.push({ to: previous, cost })
        nodes[previous].adj.push({ to: n, cost })
      }
      r.nodes.push(n)
      previous = n
    }
  }
  type Link = { node: number; foot: Point; door: Point; cost: number }
  // A terminal spur can only reach the nearest marked lane. It is never used for through traffic.
  function spur(door: Point, p: Place) {
    const links: Link[] = []
    let reach = p.kind === 'seat' || p.kind === 'desk' ? 3.6 : 6.5
    for (const r of roads) {
      const u = diff(r.b, r.a)
      const t = Math.max(0, Math.min(1, dot(diff(door, r.a), u) / (dot(u, u) || 1)))
      const foot = mix(r.a, r.b, t),
        d = dist(foot, door)
      if (d > reach + 0.001 || !clear(door, foot)) continue
      let closest = Infinity
      const options: number[] = []
      for (const n of r.nodes) {
        if (!nodes[n].adj.length) continue
        const length = dist(foot, nodes[n].pt)
        if (length > 1.55 || !clear(foot, nodes[n].pt)) continue
        if (length < closest - 0.001) {
          options.length = 0
          closest = length
        }
        if (length <= closest + 0.001) options.push(n)
      }
      if (!options.length) continue
      if (d < reach - 0.001) {
        links.length = 0
        reach = d
      }
      for (const n of options) links.push({ node: n, foot, door, cost: d + closest })
    }
    return links
  }
  return { nodes, spur }
}
function build(floor: string, blocked: Set<string>, internal: boolean) {
  const disabled = new Set([...blocked].map(liftCode).filter(Boolean))
  const off = (p: Place) =>
    ancestors(p.id).some((id) => blocked.has(id)) ||
    (p.kind === 'lift' && disabled.has(liftCode(p.id))) ||
    !!(p.private && !internal)
  const closed = floorPlaces(floor).filter((p) => walkable.includes(p.kind) && off(p))
  const clear = obstacles(floor, closed)
  const { nodes, spur } = streets(floor, internal, clear)
  const cached = new Map<string, ReturnType<typeof spur>>()
  function access(p: Place) {
    if (off(p)) return []
    if (!cached.has(p.id)) {
      const links: ReturnType<typeof spur> = []
      if (walkable.includes(p.kind)) {
        const c = p.design === 'arc' ? ringPoint(p.angle) : center(p)
        for (const [node, { pt, adj }] of nodes.entries()) {
          if (adj.length && contains(p, pt.x, pt.y, 0.08))
            links.push({ node, foot: pt, door: pt, cost: dist(c, pt) * 5 })
        }
        if (!links.length && p.kind === 'door') links.push(...spur(front(p, p.angle, 0, 1.3), p))
      } else {
        for (const pt of doors(p)) links.push(...spur(pt, p))
      }
      cached.set(p.id, links)
    }
    return cached.get(p.id)!
  }
  return { off, nodes, access, clear }
}
type Network = ReturnType<typeof build>
function shortest(
  graph: Network,
  floor: string,
  evacuate: boolean,
  exclude: string,
  from: string,
  allowDock: boolean,
) {
  const { nodes, access } = graph
  const costs = new Float64Array(nodes.length).fill(Infinity),
    prev = new Int32Array(nodes.length).fill(-1)
  const roots = new Map<number, { origin: Place; start: Point; foot: Point }>()
  const heap: { n: number; cost: number }[] = []
  function push(n: number, cost: number, parent: number) {
    costs[n] = cost
    prev[n] = parent
    let i = heap.length
    while (i > 0) {
      const p = (i - 1) >> 1
      if (heap[p].cost <= cost) break
      heap[i] = heap[p]
      i = p
    }
    heap[i] = { n, cost }
  }
  for (const p of floorPlaces(floor)) {
    if (
      !(
        gates.includes(p.kind) ||
        (p.kind === 'freight' && exclude === 'F01-LD01' && !evacuate) ||
        (!evacuate &&
          from === p.id &&
          ['water', 'restroom', 'lounge', 'shelf', 'kiosk', 'printer', 'counter'].includes(p.kind))
      ) ||
      // The goods shutter is never a shortcut into the public library.
      (p.kind === 'dock' && !allowDock) ||
      p.id === exclude ||
      (from && p.id !== from) ||
      (evacuate && (p.kind === 'lift' || (p.floor === 'F01' && p.kind === 'stair')))
    )
      continue
    for (const a of access(p)) {
      if (a.cost >= costs[a.node]) continue
      push(a.node, a.cost, -1)
      roots.set(a.node, { origin: p, start: a.door, foot: a.foot })
    }
  }
  while (heap.length) {
    const { n, cost } = heap[0],
      last = heap.pop()!
    if (heap.length) {
      let i = 0
      while (2 * i + 1 < heap.length) {
        let ch = i * 2 + 1
        if (ch + 1 < heap.length && heap[ch + 1].cost < heap[ch].cost) ch++
        if (heap[ch].cost >= last.cost) break
        heap[i] = heap[ch]
        i = ch
      }
      heap[i] = last
    }
    if (cost > costs[n]) continue
    for (const edge of nodes[n].adj) {
      const next = cost + edge.cost
      if (next < costs[edge.to]) push(edge.to, next, n)
    }
  }
  return { costs, prev, roots }
}
function compact(points: Point[]) {
  const out: Point[] = []
  for (const p of points) {
    const b = out.at(-1),
      a = out.at(-2)
    if (b && near(p, b)) continue
    if (a && b && Math.abs(cross(diff(b, a), diff(p, b))) < 1e-6) out.pop()
    out.push(p)
  }
  return out
}
const networks = new Map<string, { graph: Network; search: Map<string, ReturnType<typeof shortest>> }>()
export function route(
  id: string,
  blocked: string[] = [],
  evacuate = false,
  internal = false,
  from = '',
): Route | null {
  const target = byId.get(id)
  if (!target || (target.private && !internal)) return null
  const floor = target.floor
  const key = [
    floor,
    internal,
    ...blocked.filter((k) => k === 'ALL' || k.startsWith(floor) || liftCode(k)).sort(),
  ].join('|')
  if (!networks.has(key)) {
    // Readers may traverse every public floor. Keep one graph per floor plus a spare for closures.
    if (networks.size >= 10) networks.delete(networks.keys().next().value!)
    networks.set(key, { graph: build(floor, new Set(blocked), internal), search: new Map() })
  }
  const { graph, search } = networks.get(key)!
  if (graph.off(target)) return null
  const exclude = gates.includes(target.kind) ? id : ''
  const allowDock = floor === 'F01' && !!target.private
  const signature = [evacuate, exclude, from, allowDock].join('|')
  if (!search.has(signature)) {
    // Limit per-floor origin trees when readers take trips to different shelves.
    if (search.size >= 18) search.delete(search.keys().next().value!)
    search.set(signature, shortest(graph, floor, evacuate, exclude, from, allowDock))
  }
  const { costs, prev, roots } = search.get(signature)!
  let pick: ReturnType<typeof graph.access>[number] | undefined,
    best = Infinity
  for (const a of graph.access(target)) {
    const cost = costs[a.node] + a.cost
    if (cost < best) {
      best = cost
      pick = a
    }
  }
  if (!pick) return null
  const end = [pick.door, pick.foot]
  let n = pick.node
  while (n !== -1) {
    end.push(graph.nodes[n].pt)
    if (prev[n] === -1) break
    n = prev[n]
  }
  const root = roots.get(n)!
  end.push(root.foot, root.start)
  const points = compact(evacuate ? end : end.reverse())
  const distance = points.reduce((sum, p, i) => sum + (i ? dist(points[i - 1], p) : 0), 0)
  return { target, origin: root.origin, points, distance }
}
