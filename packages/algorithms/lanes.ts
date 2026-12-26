import type { Lane, Point } from '../spatial'
import { clipRect, dist, mix, type Clear, type Box } from './walkspace'

export type Link = { node: number; door: Point; cost: number }
type Edge = { to: number; cost: number }
type Node = { pt: Point; out: Edge[]; incoming: Edge[] }
const diff = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const clamp = (t: number) => Math.max(0, Math.min(1, t))

/** Split authored segments at crossings and at the exact feet of their access
 * points, before building the shared shortest-path trees. A terminal spur is
 * never itself an edge: readers cannot cut through another seat or doorway. */
export function laneGraph(lines: Lane[], clear: Clear) {
  const nodes: Node[] = [],
    index = new Map<string, number>()
  function node(pt: Point) {
    const key = Math.round(pt.x * 1e6) + ',' + Math.round(pt.y * 1e6)
    if (!index.has(key)) {
      index.set(key, nodes.length)
      nodes.push({ pt, out: [], incoming: [] })
    }
    return index.get(key)!
  }
  const roads = lines
    .filter((r) => dist(r.a, r.b) > 1e-6)
    .map((r) => {
      const u = diff(r.b, r.a),
        size = dot(u, u)
      function project(p: Point) {
        return clamp(dot(diff(p, r.a), u) / size)
      }
      const cuts = new Map<number, number>()
      function split(t: number) {
        const at = clamp(t)
        if (!cuts.has(at)) cuts.set(at, node(mix(r.a, r.b, at)))
        return cuts.get(at)!
      }
      split(0)
      split(1)
      return { ...r, u, project, cuts, split }
    })
  for (const [i, r] of roads.entries()) {
    for (let j = 0; j < i; j++) {
      const s = roads[j],
        q = diff(s.a, r.a),
        det = cross(r.u, s.u)
      if (Math.abs(det) < 1e-8) {
        if (Math.abs(cross(r.u, q)) > 1e-7) continue
        for (const x of [s.a, s.b]) r.split(r.project(x))
        for (const x of [r.a, r.b]) s.split(s.project(x))
      } else {
        const t = cross(q, s.u) / det,
          w = cross(q, r.u) / det
        if (t >= -1e-8 && t <= 1.00000001 && w >= -1e-8 && w <= 1.00000001) {
          r.split(t)
          s.split(w)
        }
      }
    }
  }

  function access(door: Point, reach: number) {
    const links: Link[] = []
    for (const r of roads) {
      const t = r.project(door),
        foot = mix(r.a, r.b, t)
      const cost = dist(door, foot)
      if (cost > reach || !clear(door, foot)) continue
      const n = r.split(t)
      // Already standing on a lane. Never bypass its direction or a junction
      // by treating a walk along it as an off-network approach.
      if (cost < 1e-6) {
        links.length = 0
        links.push({ node: n, door, cost: 0 })
        // Split coincident lanes too so no directed edge skips this vertex.
        reach = 1e-6
        continue
      }
      if (!links.some((l) => l.node === n)) links.push({ node: n, door, cost })
    }
    return links
  }
  function area(rect: Box) {
    for (const r of roads) {
      const range = clipRect(rect, r.a, r.b)
      if (!range) continue
      r.split(range.lo)
      r.split(range.hi)
      r.split(Math.max(range.lo, Math.min(range.hi, r.project(rect))))
    }
  }
  function join(a: number, b: number, cost: number) {
    if (nodes[a].out.some((e) => e.to === b)) return
    nodes[a].out.push({ to: b, cost })
    nodes[b].incoming.push({ to: a, cost })
  }
  function finish() {
    for (const r of roads) {
      let last = -1
      for (const [, n] of [...r.cuts].sort(([a], [b]) => a - b)) {
        if (n === last) continue
        if (last !== -1 && clear(nodes[last].pt, nodes[n].pt)) {
          const length = dist(nodes[last].pt, nodes[n].pt)
          join(last, n, length)
          if (!r.oneWay) join(n, last, length)
        }
        last = n
      }
    }
    return nodes
  }
  return { access, area, finish }
}
