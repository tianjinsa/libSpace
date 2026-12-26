import {
  byId,
  floorPlaces,
  ancestors,
  center,
  contains,
  isFixture,
  liftCode,
  lanes,
  ringPoint,
  type Point,
  type Place,
} from '../spatial'
import { laneGraph, type Link } from './lanes'
import { box, dist, walkSpace, walkable } from './walkspace'

export type Route = { origin: Place; target: Place; points: Point[]; distance: number }
const gates = ['stair', 'lift', 'exit', 'entrance', 'dock']
const near = (a: Point, b: Point) => dist(a, b) < 1e-6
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
  if (p.design === 'alcove') return [front(p, 180), front(p, 0)]
  if (p.kind === 'shelf' || p.kind === 'storage' || p.kind === 'periodical')
    return [90, 270].flatMap((a) => [0, p.h * 0.26, -p.h * 0.26].map((s) => front(p, a, s, 1.1)))
  if (p.kind === 'atrium') return [0, 90, 180, 270].map(ringPoint)
  if (gates.includes(p.kind) || ['restroom', 'room', 'office', 'freight'].includes(p.kind))
    return [front(p)]
  return [0, 180, 90, 270].map((angle) => front(p, angle, 0, 1.1))
}

function build(floor: string, blocked: Set<string>, internal: boolean) {
  const disabled = new Set([...blocked].map(liftCode).filter(Boolean))
  const off = (p: Place) =>
    ancestors(p.id).some((id) => blocked.has(id)) ||
    (p.kind === 'lift' && disabled.has(liftCode(p.id))) ||
    !!(p.private && !internal)
  const places = floorPlaces(floor)
  const clear = walkSpace(
    floor,
    places.filter((p) => walkable(p) && off(p)),
  )
  const roads = laneGraph(
    (lanes.get(floor) ?? []).filter((r) => internal || !r.private),
    clear,
  )
  const terminals = new Map<string, Link[]>()
  for (const p of places) {
    if (isFixture(p) || off(p)) continue
    if (walkable(p)) {
      if (p.design !== 'arc') roads.area(box(p))
      if (p.kind === 'door') terminals.set(p.id, roads.access(front(p), 6.5))
      continue
    }
    // Desk targets use the back of any of their actual accessible seats.
    if (p.kind === 'desk' && p.design !== 'alcove') continue
    const reach = p.kind === 'seat' || p.kind === 'desk' ? 3.6 : 6.5
    const links = doors(p).flatMap((door) => roads.access(door, reach))
    terminals.set(p.id, links)
    if (p.kind === 'seat' && p.design !== 'sofa') {
      if (!terminals.has(p.parent)) terminals.set(p.parent, [])
      terminals.get(p.parent)!.push(...links)
    }
  }
  const nodes = roads.finish()
  function access(p: Place) {
    if (off(p)) return []
    if (walkable(p)) {
      const links: Link[] = []
      for (const [node, { pt, out, incoming }] of nodes.entries()) {
        if ((out.length || incoming.length) && contains(p, pt.x, pt.y, 1e-6)) {
          links.push({ node, door: pt, cost: 0 })
        }
      }
      if (links.length) return links
    }
    return terminals.get(p.id) ?? []
  }
  return { nodes, access, off, clear }
}
type Network = ReturnType<typeof build>
function shortest(
  graph: Network,
  floor: string,
  evacuate: boolean,
  exclude: string,
  from: string,
  allowDock: boolean,
  reverse: boolean,
  originAt?: Point,
) {
  const { nodes, access } = graph
  const costs = new Float64Array(nodes.length).fill(Infinity),
    prev = new Int32Array(nodes.length).fill(-1)
  const roots = new Map<number, { origin: Place; start: Point }>()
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
      if (originAt && !near(originAt, a.door)) continue
      if (a.cost >= costs[a.node]) continue
      push(a.node, a.cost, -1)
      roots.set(a.node, { origin: p, start: a.door })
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
    for (const edge of reverse ? nodes[n].incoming : nodes[n].out) {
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
    if (a && b) {
      const x = b.x - a.x,
        y = b.y - a.y,
        u = p.x - b.x,
        v = p.y - b.y
      if (x * u + y * v > 0 && Math.abs(x * v - y * u) < 1e-8 * Math.hypot(x, y) * Math.hypot(u, v))
        out.pop()
    }
    out.push(p)
  }
  return out
}
const networks = new Map<string, { graph: Network; search: Map<string, ReturnType<typeof shortest>> }>()
function network(floor: string, blocked: string[], internal: boolean) {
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
  return networks.get(key)!
}

export function movementSpace(floor: string, blocked: string[]) {
  return network(floor, blocked, false).graph.clear
}

export function route(
  id: string,
  blocked: string[] = [],
  evacuate = false,
  internal = false,
  from = '',
  options: { returning?: boolean; targetAt?: Point; originAt?: Point } = {},
): Route | null {
  const target = byId.get(id)
  if (!target || (target.private && !internal)) return null
  const floor = target.floor
  const { graph, search } = network(floor, blocked, internal)
  if (graph.off(target)) return null
  const reverse = evacuate || !!options.returning
  const exclude = gates.includes(target.kind) ? id : ''
  const allowDock = floor === 'F01' && !!target.private
  const signature = [
    evacuate,
    exclude,
    from,
    allowDock,
    reverse,
    options.originAt?.x,
    options.originAt?.y,
  ].join('|')
  if (!search.has(signature)) {
    // Limit per-floor origin trees when readers take trips to different shelves.
    if (search.size >= 18) search.delete(search.keys().next().value!)
    search.set(
      signature,
      shortest(graph, floor, evacuate, exclude, from, allowDock, reverse, options.originAt),
    )
  }
  const { costs, prev, roots } = search.get(signature)!
  let pick: Link | undefined,
    best = Infinity,
    nearest = Infinity
  // A visitor has arrived on entering a zone. An evacuation instead starts
  // from a representative reachable point near the centre of each zone.
  const representative =
    evacuate && walkable(target)
      ? target.design === 'arc'
        ? ringPoint(target.angle)
        : center(target)
      : undefined
  for (const a of graph.access(target)) {
    if (options.targetAt && !near(options.targetAt, a.door)) continue
    const cost = costs[a.node] + a.cost
    if (!Number.isFinite(cost)) continue
    const offset = representative ? dist(representative, a.door) : 0
    if (offset < nearest - 1e-6 || (offset <= nearest + 1e-6 && cost < best)) {
      best = cost
      nearest = offset
      pick = a
    }
  }
  if (!pick) return null
  const end = [pick.door]
  let n = pick.node
  while (n !== -1) {
    end.push(graph.nodes[n].pt)
    if (prev[n] === -1) break
    n = prev[n]
  }
  const root = roots.get(n)!
  end.push(root.start)
  const points = compact(reverse ? end : end.reverse())
  const distance = points.reduce((sum, p, i) => sum + (i ? dist(points[i - 1], p) : 0), 0)
  return { target, origin: root.origin, points, distance }
}
