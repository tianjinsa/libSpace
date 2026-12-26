import type { Point } from '../spatial'
import { dist, mix, type Clear } from './walkspace'
import type { Walker, WalkPath } from './journeys'

// Coordinates are in plan units (0.30 m). Lateral distances refer to body
// centres, after the same clearance used by global routing has been removed.
const spread = 3.55,
  spacing = 2.08
const clamp = (x: number, l: number, h: number) => Math.max(l, Math.min(h, x))
type Section = Point & { s: number; dx: number; dy: number; left: number; right: number }
const shift = (p: Section, d: number) => ({ x: p.x - p.dy * d, y: p.y + p.dx * d })

/** Sample the connected cross-section through the guide at each station.
 * Sweep the whole ray: an empty spot behind a shelf is not part of this aisle.
 * Two slope-limited passes merge lanes before doors and reopen them gradually. */
function corridor(path: WalkPath, clear: Clear) {
  const list: Section[] = []
  let length = 0
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1],
      b = path.points[i],
      d = dist(a, b)
    if (d < 1e-6) continue
    const dx = (b.x - a.x) / d,
      dy = (b.y - a.y) / d
    const corner = list.length > 0
    const steps = Math.ceil(d / 1.2)
    for (let j = corner ? 1 : 0; j <= steps; j++) {
      list.push({
        ...mix(a, b, j / steps),
        s: length + (d * j) / steps,
        dx,
        dy,
        left: spread,
        right: spread,
      })
    }
    length += d
  }
  const width = (p: Section, side: number) => {
    if (clear(p, shift(p, spread * side))) return spread
    let lo = 0,
      hi = spread
    for (let i = 0; i < 6; i++) {
      const mid = (lo + hi) / 2
      if (clear(p, shift(p, mid * side))) lo = mid
      else hi = mid
    }
    return Math.max(0, lo - 0.06)
  }
  const taper = (p: Section, q: Section) => {
    const delta = Math.abs(q.s - p.s) * 0.46
    p.left = Math.min(p.left, q.left + delta)
    p.right = Math.min(p.right, q.right + delta)
  }
  // Use a short centred chord around turns, so parallel walkers can round
  // a corner together. Limit the *inside* offset by the local turn radius.
  for (const p of list) {
    const a = section(list, p.s - 3.3),
      b = section(list, p.s + 3.3)
    const d = dist(a, b)
    if (d > 1e-4) {
      p.dx = (b.x - a.x) / d
      p.dy = (b.y - a.y) / d
    }
  }
  list[0].left = list[0].right = list.at(-1)!.left = list.at(-1)!.right = 0
  for (let i = 1; i < list.length; i++) {
    const p = list[i]
    if (p.left) {
      p.left = width(p, -1)
      p.right = width(p, 1)
    }
    const prev = list[i - 1]
    const turn = prev.dx * p.dy - prev.dy * p.dx
    if (Math.abs(turn) > 0.001) {
      const side = turn > 0 ? 'right' : 'left'
      const radius = (p.s - prev.s) / Math.abs(turn)
      const outer = side === 'right' ? 'left' : 'right'
      for (const item of [prev, p]) {
        item[side] = Math.min(item[side], radius * 0.72)
        // On the outside a long offset would whip around the bend in one frame.
        item[outer] = Math.min(item[outer], radius * 0.66)
      }
    }
    // A column can sit between two sample rays. The outside edge of a
    // passing lane must also be swept, otherwise the profile promises
    // room that requires coming to a complete stop part-way through.
    for (const side of ['left', 'right'] as const) {
      const sign = side === 'left' ? -1 : 1
      if (clear(shift(prev, sign * prev[side]), shift(p, sign * p[side]))) continue
      let lo = 0,
        hi = 1
      for (let j = 0; j < 6; j++) {
        const scale = (lo + hi) / 2
        if (clear(shift(prev, sign * prev[side] * scale), shift(p, sign * p[side] * scale))) lo = scale
        else hi = scale
      }
      prev[side] *= lo
      p[side] *= lo
    }
    taper(p, prev)
  }
  for (let i = list.length - 2; i >= 0; i--) taper(list[i], list[i + 1])
  return list
}

function section(list: Section[], s: number): Section {
  let lo = 0,
    hi = list.length - 1
  while (hi - lo > 1) {
    const i = (lo + hi) >> 1
    if (list[i].s > s) hi = i
    else lo = i
  }
  const a = list[lo],
    b = list[hi],
    t = clamp((s - a.s) / (b.s - a.s), 0, 1)
  const dx = a.dx + (b.dx - a.dx) * t,
    dy = a.dy + (b.dy - a.dy) * t
  const m = Math.hypot(dx, dy) || 1
  return {
    ...mix(a, b, t),
    s,
    dx: dx / m,
    dy: dy / m,
    left: a.left + (b.left - a.left) * t,
    right: a.right + (b.right - a.right) * t,
  }
}

type Pose = Point & { side: number; s: number; angle: number; time: number }
type Neighbour = Point & { vx: number; vy: number; priority: number; destinationOf?: Agent }
type Agent = Neighbour & {
  walker: Walker
  prev?: Pose
  section: Section
  preferred: number
  side: number
  dt: number
  low: number
  high: number
  list: Section[]
  proposed: number
}

const radius = 12
function nearby(people: Neighbour[]) {
  const cells = new Map<number, Neighbour[]>()
  const key = (p: Point) => Math.floor(p.y / radius) * 64 + Math.floor(p.x / radius)
  for (const p of people) {
    const k = key(p)
    if (!cells.has(k)) cells.set(k, [])
    cells.get(k)!.push(p)
  }
  return (a: Agent) => {
    const k = key(a),
      out: Neighbour[] = []
    for (const row of [-64, 0, 64])
      for (let col = -1; col <= 1; col++) {
        const cell = cells.get(k + row + col)
        if (cell)
          for (const b of cell)
            if (
              b !== a &&
              b.destinationOf !== a &&
              (b.x - a.x) ** 2 + (b.y - a.y) ** 2 < radius * radius
            )
              out.push(b)
      }
    return out
  }
}

// Compare lateral choices at predicted encounters. Right-hand passing for
// opposing flows, a stable side for overtaking and a short yield in single file.
function steer(a: Agent, others: Neighbour[]) {
  const q = a.section,
    { dx, dy } = q
  const encounters: { side: number; weight: number; front: number; yield: boolean }[] = []
  for (const b of others) {
    const x = b.x - a.x,
      y = b.y - a.y
    const front = x * dx + y * dy,
      lateral = y * dx - x * dy
    if (front < -spacing) continue
    const u = a.vx - b.vx,
      v = a.vy - b.vy
    const time = clamp((x * u + y * v) / (u * u + v * v || 1), 0, 0.72)
    const ahead = front - time * (u * dx + v * dy)
    if (Math.abs(ahead) > 3.1) continue
    const side = a.side + lateral + time * (u * dy - v * dx)
    const along = b.vx * dx + b.vy * dy
    const same = along > 0.65 * Math.hypot(b.vx, b.vy)
    if (same && front < -0.25) continue
    encounters.push({
      side,
      front,
      weight: 1 - 0.35 * time,
      yield: same ? front > 0.25 || a.priority > b.priority : a.priority > b.priority,
    })
  }
  let best = Infinity,
    choice = a.preferred
  const consider = (value: number) => {
    const d = clamp(value, -q.left, q.right)
    let cost = (d - a.preferred) ** 2 * 0.36 + (d - a.side) ** 2 * 0.68
    for (const c of encounters) {
      cost += c.weight * Math.max(0, spacing + 0.34 - Math.abs(d - c.side)) ** 2 * 8
    }
    if (cost < best) {
      choice = d
      best = cost
    }
  }
  consider(a.preferred)
  for (const c of encounters) {
    consider(c.side + spacing + 0.34)
    consider(c.side - spacing - 0.34)
  }
  const lateralRate = Math.min(5.7, Math.hypot(a.vx, a.vy) * 0.54 + 0.8)
  const amount = a.prev ? lateralRate * a.dt : spread * 2
  a.proposed = a.side + clamp(choice - a.side, -amount, amount)
  for (const c of encounters) {
    if (!c.yield || Math.abs(c.side - choice) > spacing - 0.1 || c.front < 0) continue
    const slow = clamp((spacing + 2.4 - c.front) / 4, 0, 1)
    a.high = Math.max(a.low, a.high - slow * Math.hypot(a.vx, a.vy) * a.dt)
  }
}

function sideStep(a: Agent) {
  return a.prev ? a.dt * (Math.hypot(a.vx, a.vy) * 0.78 + 1.1) : spread * 2
}

function place(a: Agent, s: number, side: number, clear: Clear) {
  const q = section(a.list, clamp(s, a.low, a.high))
  const prev = a.prev,
    step = sideStep(a)
  const desired = prev ? clamp(side, prev.side - step, prev.side + step) : side
  const d = clamp(desired, -q.left, q.right)
  // Interpolated widths can overestimate the space at an oblique wall or
  // post. Sweep from the last pose as well as from the current guide.
  const valid = (p: Point) => clear(q, p) && (!prev || clear(prev, p))
  const set = (station: Section, offset: number, p = shift(station, offset)) => {
    a.section = station
    a.x = p.x
    a.y = p.y
    a.side = offset
  }
  const p = shift(q, d)
  if (valid(p)) return set(q, d, p)
  // Clip to the last reachable offset rather than snapping to the centre.
  if (!prev || clear(prev, q)) {
    let lo = 0,
      hi = d
    for (let i = 0; i < 7; i++) {
      const mid = (lo + hi) / 2
      if (valid(shift(q, mid))) lo = mid
      else hi = mid
    }
    if (!prev || Math.abs(prev.side - lo) <= step + 0.01) return set(q, lo)
  }
  if (prev) {
    // A corner hides the entire next section. Move in along the already
    // validated cross-section, then resume forward motion on the next tick.
    a.low = a.high = prev.s
    set(section(a.list, prev.s), prev.side - clamp(prev.side, -step, step))
  }
}

// When two cross-sections meet at an angle, lateral steering alone can
// pin both walkers in the same corner. Compare a short wait, a sidestep
// and an earlier passage against *all* nearby bodies, on the same guide.
function separate(a: Agent, others: Neighbour[], clear: Clear) {
  const prev = a.prev
  if (!prev || !a.dt || !others.length) return
  const space = (p: Point) => {
    let gap = spacing * spacing
    for (const b of others) gap = Math.min(gap, (b.x - p.x) ** 2 + (b.y - p.y) ** 2)
    return gap
  }
  let best = space(a)
  if (best >= 1.9 ** 2) return
  const { path, along, speed } = a.walker.guide!
  const remaining = path.length - along
  const min = Math.max(prev.s, along - Math.min(5, remaining * 0.22))
  const max = Math.min(prev.s + speed * a.dt * 1.55, along + Math.min(2.2, remaining * 0.35))
  const reach = sideStep(a),
    desired = a.section.s,
    side = a.side
  for (const s of [desired, min, max]) {
    if (s < prev.s || s > prev.s + speed * a.dt * 1.55) continue
    const q = section(a.list, s)
    for (const d of [side, prev.side - reach, prev.side + reach]) {
      const offset = clamp(d, -q.left, q.right)
      const p = shift(q, offset)
      const score = space(p) - 0.18 * ((s - desired) ** 2 + (offset - side) ** 2)
      if (
        score <= best ||
        dist(p, prev) > a.dt * (speed * 1.74 + 1.1) ||
        !clear(q, p) ||
        !clear(prev, p)
      )
        continue
      a.section = q
      a.side = offset
      a.x = p.x
      a.y = p.y
      best = score
    }
  }
}

/** One solver per mounted floor. Only visible walkers participate. Profiles
 * and history use path identity, so completed trips do not accumulate. */
export function makeCrowd(clear: Clear) {
  const profiles = new WeakMap<WalkPath, Section[]>()
  const previous = new WeakMap<WalkPath, Pose>()
  return (walkers: Walker[], now: number) => {
    const agents: Agent[] = [],
      people: Neighbour[] = []
    for (const walker of walkers) {
      const g = walker.guide
      if (!g) {
        if (!walker.cabin && walker.height < 1) people.push({ ...walker, vx: 0, vy: 0, priority: -1 })
        continue
      }
      const { path, along, speed } = g
      let list = profiles.get(path)
      if (!list) {
        list = corridor(path, clear)
        profiles.set(path, list)
      }
      const last = previous.get(path)
      const prev = last && now >= last.time && now - last.time < 400 ? last : undefined
      const dt = prev ? (now - prev.time) / 1000 : 0
      // Small time debt is recoverable, and falls to zero at scheduled transfers.
      const high = prev ? clamp(along, prev.s, prev.s + dt * speed * 1.32) : along
      // Start repaying delay well before a shared doorway so the person
      // whose appointment is first doesn't get overtaken at the threshold.
      const debt = Math.min(5, along * 0.5, (path.length - along) * 0.18)
      const low = clamp(along - debt, prev?.s ?? 0, high)
      const q = section(list, high)
      const priority = Math.imul(path.preference ^ (path.preference >>> 15), 0x9e3779b1) >>> 0
      const preferred =
        Math.min(q.right * 0.86, 0.42 + (2.35 * priority) / 0x100000000) -
        0.33 * Math.max(0, q.left - q.right - 1.1)
      const side = clamp(prev?.side ?? preferred, -q.left, q.right)
      const a: Agent = {
        walker,
        prev,
        list,
        section: q,
        ...shift(q, side),
        side,
        preferred,
        priority: (priority * Math.min(1, (path.length - along) / 10)) / (1 + Math.max(0, along - high)),
        dt,
        vx: speed * q.dx,
        vy: speed * q.dy,
        low,
        high,
        proposed: side,
      }
      people.push(a)
      // Keep the last step clear before an imminent arrival at a service
      // point. Otherwise a through walker can yield right on the destination.
      if (path.stop && path.length - along < Math.min(6, speed * 0.9)) {
        people.push({ ...path.points.at(-1)!, vx: 0, vy: 0, priority: -1, destinationOf: a })
      }
      agents.push(a)
    }
    // Read all neighbours from the same time slice before applying choices.
    const neighbours = nearby(people)
    for (const a of agents) steer(a, neighbours(a))
    for (const a of agents) place(a, a.high, a.proposed, clear)
    // Project residual overlaps back onto the available cross-section. A
    // follower can also wait, never move backwards or miss the trip deadline.
    for (let pass = 0; pass < 3; pass++) {
      const local = nearby(people)
      for (const a of agents) {
        for (const b of local(a)) {
          const x = a.x - b.x,
            y = a.y - b.y,
            d = Math.hypot(x, y)
          if (d >= spacing) continue
          const q = a.section,
            lat = y * q.dx - x * q.dy,
            along = x * q.dx + y * q.dy
          const sign = Math.abs(lat) > 0.05 ? Math.sign(lat) : a.priority > b.priority ? 1 : -1
          const need = Math.sqrt(Math.max(0, spacing ** 2 - along ** 2)) - Math.abs(lat)
          const side = clamp(a.side + sign * need * (b.priority < 0 ? 1 : 0.6), -q.left, q.right)
          const step = sideStep(a)
          const available = a.prev ? clamp(side, a.prev.side - step, a.prev.side + step) : side
          const gap = Math.abs(lat + available - a.side)
          const yieldBy =
            along < 0 ? Math.max(0, Math.sqrt(Math.max(0, spacing ** 2 - gap ** 2)) + along) : 0
          place(a, q.s - yieldBy, side, clear)
        }
      }
    }
    const final = nearby(people)
    for (const a of agents) separate(a, final(a), clear)
    for (const a of agents) {
      const { walker: p, prev, side, section: q } = a
      if (prev && a.dt > 0) {
        const dx = a.x - prev.x,
          dy = a.y - prev.y
        const heading = Math.hypot(dx, dy) > 0.005 ? Math.atan2(dx, dy) : prev.angle
        const turn = heading - prev.angle
        p.angle = prev.angle + Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, a.dt * 10)
        p.moving = Math.hypot(dx, dy) > 0.005
      }
      p.x = a.x
      p.y = a.y
      p.phase += ((q.s - p.guide!.along) * Math.PI) / 2.15
      previous.set(p.guide!.path, { x: p.x, y: p.y, s: q.s, side, angle: p.angle, time: now })
    }
  }
}
