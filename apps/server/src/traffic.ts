import type { Visit, Traffic } from '../../../packages/shared'
import type { Context } from './context'
import { change } from './context'
import { byId } from '../../../packages/spatial'

// Only anonymous public endpoints go to maps. Commit the short replay buffer after
// the associated transaction succeeds. It isn't a second source of occupancy.
const lifetime = 150000
let recent: Visit[] = []
export function visit(ctx: Context, target: string, kind: Visit['kind'], offset = 0, via?: string) {
  const p = byId.get(target)
  if (!ctx.visits || !p || p.private || !ctx.w.simulation.running) return
  if (via && (byId.get(via)?.floor !== p.floor || byId.get(via)?.private)) return
  ctx.visits.push({ target, kind, at: ctx.now + offset, via })
  change(ctx, 'traffic')
}
export function walking(target: string, now: number) {
  return recent.some(
    (v) => v.target === target && v.at > now - 78000 && (v.kind === 'in' || v.kind === 'break'),
  )
}
export function commitVisits(batch: Visit[]) {
  if (!batch.length) return
  const oldest = Date.now() - lifetime
  // A departure ends the previous check-in or round trip for this seat.
  // Keep independent service visits, including multiple readers at the same shelf.
  const leaving = new Set(batch.filter((v) => v.kind === 'out').map((v) => v.target))
  recent = [...recent, ...batch]
    .filter((p) => p.at >= oldest && (!leaving.has(p.target) || p.kind === 'out' || p.kind === 'visit'))
    .slice(-320)
}
export function traffic(running: boolean): Traffic {
  const at = Date.now()
  return { running, at, visits: running ? recent.filter((p) => p.at >= at - lifetime) : [] }
}
export function clearVisits() {
  recent = []
}
