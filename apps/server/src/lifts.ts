import { effects, route, routeBlocks } from '../../../packages/algorithms'
import { byId, metres, publicEntrances } from '../../../packages/spatial'
import {
  liftCodes,
  readerSeed,
  readerSpeed,
  scheduleLift,
  rideWindow,
  pickupTime,
  type LiftCode,
  type LiftStates,
  type Overview,
} from '../../../packages/shared'

import type { VisitRequest } from './context'

type Conditions = Pick<Overview, 'closed' | 'faults' | 'emergency' | 'utilities'>
type Option = {
  v: VisitRequest
  code: LiftCode
  from: string
  to: string
  gate: string
  ready: number
  after: number
  cost: number
}
const gates: Record<LiftCode, string> = {
  EL01: 'F01-EX01',
  EL02: 'F01-EX03',
  EL03: 'F01-ENT',
}

/** Only uncommitted walks are eligible. A later passenger cannot change
 * another reader's route or a previously published car timetable. */
export function assignRides(cars: LiftStates, visits: VisitRequest[], state: Conditions) {
  if (state.emergency) return false
  const blocked = routeBlocks(state, 'F01')
  const open = (id: string) => !effects(id, state).blocked
  const requests = visits.filter(
    (v) =>
      !v.ride &&
      v.kind !== 'break' &&
      byId.has(v.target) &&
      /^F0[2-8]-/.test(v.target) &&
      open(v.target),
  )
  if (!requests.length) return false

  // Use the distance of both actual walks, including blocked aisles. Only
  // ticket times and endpoints leave the server, never routes or coordinates.
  const preferred = new Map<VisitRequest, Option>()
  for (const code of liftCodes) {
    const car = cars[code]
    if (car.trip || !open('F01-' + code)) continue
    const lobby = (down: boolean) => {
      for (const gate of new Set([gates[code], ...publicEntrances])) {
        if (!open(gate)) continue
        const path = route('F01-' + code, blocked, false, false, gate, { returning: down })
        if (path && path.points.length > 1) return path
      }
    }
    const entry = lobby(false),
      exit = lobby(true)
    for (const v of requests) {
      const floor = byId.get(v.target)!.floor
      const down = v.kind === 'out'
      const lower = down ? exit : entry
      if (!lower || !open(floor + '-' + code)) continue
      const upper = route(v.target, blocked, false, false, floor + '-' + code, { returning: down })
      if (!upper) continue
      const speed = readerSpeed(readerSeed(v.target))
      const ms = (distance: number) => Math.ceil((1000 * distance * metres) / speed)
      // The turnstile has its own animation. Exclude the section from the
      // gate access point to the far side of the scanner from the free walk.
      const ground = (down ? 1690 : 1830) + ms(Math.max(3, lower.distance - 6.44))
      const aisle = ms(upper.distance + 1.6)
      const from = down ? floor : 'F01',
        to = down ? 'F01' : floor
      const cost = ground + aisle + pickupTime(car.floor, from)
      if ((preferred.get(v)?.cost ?? Infinity) <= cost) continue
      preferred.set(v, {
        v,
        code,
        from,
        to,
        cost,
        gate: lower.origin.id,
        ready: v.at + (down ? aisle : ground),
        after: down ? ground : aisle,
      })
    }
  }

  // Serve the first caller at each landing. Match only nearby passengers
  // going to the same floor. The other readers retain their stair route.
  for (const code of liftCodes) {
    const car = cars[code]
    const queue = [...preferred.values()]
      .filter((p) => p.code === code)
      .sort((a, b) => a.ready - b.ready)
    if (!queue.length) continue
    const { from, to, ready } = queue[0]
    const batch = queue
      .filter((p) => p.from === from && p.to === to && p.ready <= ready + 3600)
      .slice(0, 12)
    const trip = scheduleLift(
      car.floor,
      from,
      to,
      batch.map((p) => p.ready),
    )
    car.trip = trip
    car.people = batch.length
    car.direction = from === 'F01' ? '上行' : '下行'
    car.door = '关'
    for (const [slot, { v, gate, ready, after }] of batch.entries()) {
      v.gate = gate
      v.ride = { code, start: trip.start, end: trip.end, slot, size: batch.length, ready }
      v.end = Math.max(v.earliest ?? 0, rideWindow(v.ride).clear + after + (v.returnTime ?? 0))
    }
  }
  return preferred.size > 0
}
