import {
  byId,
  levels,
  tierCapacity,
  ancestors,
  liftCode,
  sameLift,
  directlyClosed,
  publicShelves,
  shelfCategory,
} from '../spatial'
import { placementPresets, transferKinds } from '../shared'
import type { Overview, ShelfAllocation, User } from '../shared'

export function effects(
  id: string,
  state: Pick<Overview, 'faults' | 'closed' | 'emergency' | 'utilities'>,
) {
  const scopes = ancestors(id)
  const lift = liftCode(id)
  const faults = state.faults.filter(
    (x) => scopes.includes(x.target) || (lift && sameLift(id, x.target)),
  )
  const closed =
    scopes.some((s) => state.closed.includes(s) || state.emergency?.blocked.includes(s)) ||
    (!!lift && (directlyClosed(id, state.closed) || directlyClosed(id, state.emergency?.blocked ?? [])))
  return {
    closed,
    faults,
    blocked: closed || faults.some((f) => f.blocking),
    power:
      !!byId.get(id)?.power &&
      !scopes.some((scope) => state.utilities?.[scope]?.power === false) &&
      !faults.some((f) => f.kind === '供电'),
  }
}
/** A supply outage darkens the zone without changing the saved lamp switch.
 * A fault on a seat or desk is downstream and cannot darken its parent. */
export function zoneService(id: string, state: Pick<Overview, 'utilities' | 'faults'>) {
  const scopes = ancestors(id)
  const { light, power } = state.utilities?.[id] ?? { light: true, power: true }
  const fault = state.faults.some((f) => f.kind === '供电' && scopes.includes(f.target))
  const supplied = !fault && !scopes.some((s) => state.utilities?.[s]?.power === false)
  const lit = supplied && !scopes.some((s) => state.utilities?.[s]?.light === false)
  return { light, power, fault, supplied, lit }
}
export function conflict(a: number, b: number, c: number, d: number) {
  return a < d && c < b
}

export { route } from './routing'

/** A broken chair cannot be booked. Its access aisle must stay available for a repair visit.
 * Actual closures still take precedence, including emergency closures of any individual target. */
export function routeBlocks(state: Pick<Overview, 'closed' | 'faults' | 'emergency'>, floor: string) {
  const equipment = [
    'seat',
    'desk',
    'counter',
    'kiosk',
    'printer',
    'water',
    'locker',
    'shelf',
    'storage',
    'lounge',
    'booth',
    'periodical',
  ]
  return [
    ...state.closed,
    ...(state.emergency?.blocked ?? []),
    ...(state.emergency ? ['EL01', 'EL02', 'EL03'].map((id) => floor + '-' + id) : []),
    ...state.faults
      .filter((f) => f.blocking && !equipment.includes(byId.get(f.target)?.kind ?? ''))
      .map((f) => f.target),
  ]
}

export function validateAllocation(rows: ShelfAllocation[], candidate: ShelfAllocation) {
  const { id, shelf, tier, span, allocated } = candidate
  if (
    !shelf ||
    byId.get(shelf)?.kind !== 'shelf' ||
    byId.get(shelf)?.private ||
    ![tier, span, allocated].every(Number.isInteger) ||
    tier < 1 ||
    span < 1 ||
    tier + span - 1 > levels ||
    allocated < 1 ||
    allocated > span * tierCapacity
  )
    return false
  if (rows.some((r) => r.id === id)) return false
  const intersecting = rows.filter(
    (r) => r.shelf === shelf && conflict(r.tier, r.tier + r.span, tier, tier + span),
  )
  if (span > 1 || intersecting.some((r) => r.span > 1)) return !intersecting.length
  return intersecting.reduce((sum, r) => sum + r.allocated, allocated) <= tierCapacity
}
/** Best fit within the category followed by other public shelves. Prefer filling shared tiers to new fragments. */
export function allocate(
  rows: ShelfAllocation[],
  id: string,
  allocated: number,
  category: string,
  preferred?: string,
) {
  const span = Math.ceil(allocated / tierCapacity)
  let best: ShelfAllocation | null = null,
    score = Infinity
  const shelves = new Map<string, ShelfAllocation[]>()
  for (const row of rows)
    if (row.id !== id && row.shelf) {
      if (!shelves.has(row.shelf)) shelves.set(row.shelf, [])
      shelves.get(row.shelf)!.push(row)
    }
  for (const p of publicShelves) {
    if (preferred && p.id !== preferred) continue
    const others = shelves.get(p.id) ?? []
    for (let tier = 1; tier <= levels - span + 1; tier++) {
      const candidate = { id, shelf: p.id, tier, span, allocated }
      if (!validateAllocation(others, candidate)) continue
      const used = others.filter((r) => r.tier === tier).reduce((n, r) => n + r.allocated, 0)
      const cost =
        (shelfCategory(p) === category ? 0 : 1000) + span * tierCapacity - allocated - used + tier / 100
      if (cost < score) {
        score = cost
        best = candidate
      }
    }
  }
  return best
}
export function tierCount(tier: number, book: ShelfAllocation, count: number) {
  if (tier < book.tier || tier >= book.tier + book.span) return 0
  return Math.max(0, Math.min(tierCapacity, count - (tier - book.tier) * tierCapacity))
}
export function skillFor(kind: string) {
  if (transferKinds.includes(kind) || kind === '盘点' || placementPresets.some((p) => p.kind === kind))
    return '图书'
  if (['保洁', '维修'].includes(kind)) return kind
  return '巡检'
}
export function dispatch(workers: (User & { load: number })[], kind: string) {
  const skill = skillFor(kind)
  return (
    workers
      .filter((w) => ['空闲', '工作中'].includes(w.duty) && w.skills.split(',').includes(skill))
      .sort(
        (a, b) =>
          a.load + (a.duty === '工作中' ? 1 : 0) - (b.load + (b.duty === '工作中' ? 1 : 0)) ||
          a.id.localeCompare(b.id),
      )[0]?.id ?? null
  )
}
