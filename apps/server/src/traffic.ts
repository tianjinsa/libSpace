import { levelOf, type Visit, type Traffic, type LiftCode } from '../../../packages/shared'
import { change, type Context } from './context'
import { byId } from '../../../packages/spatial'

// Only anonymous public endpoints and time windows go to maps. Booking keys
// remain here, and changes are published only after the transaction commits.
type Action = Visit & { booking?: string; seq: number }
let recent: Action[] = []
let sequence = Date.now() * 1000,
  resetAt = sequence
export function visit(
  ctx: Context,
  target: string,
  kind: Visit['kind'],
  offset = 0,
  via?: string,
  options: { booking?: string; earliest?: number; gate?: string } = {},
) {
  const p = byId.get(target)
  if (!ctx.visits || !p || p.private || !ctx.w.simulation.running || ctx.w.emergency) return false
  if (via && (byId.get(via)?.floor !== p.floor || byId.get(via)?.private)) return false
  const enabled = ctx.w.simulation.movement !== false
  if (!enabled && kind !== 'in') return false
  const at = ctx.now + offset,
    { booking, gate } = options
  const trip = 17600 + Math.max(0, levelOf(p.floor) - 1) * 4600 + (at % 6000)
  const returnTime = kind === 'visit' ? 5500 + trip : 0
  const end = Math.max(options.earliest ?? 0, kind === 'break' ? at + 31000 : at + trip + returnTime)
  ctx.visits.push({ target, kind, at, via, booking, end, gate, earliest: options.earliest, returnTime })
  if (enabled) change(ctx, 'traffic')
  return true
}
export function incoming(now: number) {
  return new Map(
    recent
      .filter((v) => v.booking && v.kind === 'in' && v.end! > now - 90000)
      .map((v) => [v.booking!, v.end!]),
  )
}
export function hasPassengers(code: LiftCode, start: number) {
  return recent.some((v) => v.ride?.code === code && v.ride.start === start)
}
export function walking(target: string, now: number) {
  return recent.some((v) => v.target === target && v.end! > now)
}
export function committedLoad(now: number) {
  return recent.filter((v) => v.end! > now).length
}
export function commitVisits(batch: NonNullable<Context['visits']>) {
  const now = Date.now()
  recent = recent.filter((v) => v.end! > now - (v.booking ? 90000 : 0))
  for (const { earliest, returnTime, ...v } of batch) recent.push({ ...v, seq: ++sequence })
}
export function traffic(running: boolean, enabled: boolean, since?: number): Traffic {
  const at = Date.now(),
    delta = running && enabled && since !== undefined && since >= resetAt && since <= sequence
  const visits =
    running && enabled
      ? recent
          .filter((v) => v.end! > at && (!delta || v.seq > since!))
          .map(({ target, kind, at, end, via, ride, gate }) => ({
            target,
            kind,
            at,
            end,
            via,
            ride,
            gate,
          }))
      : []
  return { running, enabled, at, cursor: sequence, visits, delta }
}
// Hiding movement only resets the public cursor. Pending arrivals keep their times.
export function resetVisits(keepTrips = false) {
  if (!keepTrips) recent = []
  resetAt = ++sequence
}
