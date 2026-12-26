import { watch, onBeforeUnmount } from 'vue'
import {
  useApp,
  liftCodes,
  liftLoad,
  liftFinish,
  liftPose,
  landingPose,
  routeBlocks,
  effects,
  directlyClosed,
  sameLift,
  type LiftCode,
} from '../store'
import type { Scene } from './model'
import { makeCrowd } from '../../../../packages/algorithms/crowd'
import { movementSpace } from '../../../../packages/algorithms/routing'
import {
  journey,
  Passages,
  locateWalker,
  type Journey,
  type Walker,
} from '../../../../packages/algorithms/journeys'
export type { Walker }
export const shirts = ['#3768bf', '#9e583c', '#247567', '#8359af', '#cc7d30', '#416376', '#b74964']
export type Cabin = ReturnType<typeof liftPose> & {
  code: LiftCode
  people: number
  disabled: boolean
  relative: number
  docked: boolean
  label: string
  direction: string
}
export type Motion = { cars: Cabin[]; readers: Walker[]; away: Set<string> }

/** A single clock per mounted canvas. Static geometry is unaffected by motion.
 * Sleep while parked, hidden or paused and sample authoritative time on return. */
export function useMotion(scene: () => Scene, paint: (frame: Motion) => void) {
  const app = useApp()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let raf = 0,
    last = -100,
    sleeping = false
  let trips = new Map<string, Journey | null>(),
    closureKey = ''
  let passages = new Passages()
  let crowd: ReturnType<typeof makeCrowd> | undefined
  let walkList: { trip: Journey; seat?: string; arriving: boolean }[] = []
  const offset = () => app.serverOffset
  function plan() {
    const sc = scene(),
      state = app.state,
      traffic = state.traffic
    const blocked = routeBlocks(state, sc.floor)
    const key = [sc.floor, ...blocked.slice().sort()].join('|')
    if (key !== closureKey) {
      trips.clear()
      passages = new Passages()
      crowd = undefined
      closureKey = key
    }
    const next = new Map<string, Journey | null>()
    walkList = []
    if (traffic?.running && traffic.enabled && !state.emergency && !sc.escape && sc.floor !== 'B01') {
      passages.discardBefore(traffic.at - 1500)
      for (const v of traffic.visits) {
        if (v.kind === 'break' && !v.target.startsWith(sc.floor)) continue
        if (!v.ride && Number(sc.floor.slice(1)) > Number(v.target.slice(1, 3))) continue
        const k = [
          v.kind,
          v.at,
          v.target,
          v.via,
          v.end,
          v.gate,
          v.ride?.code,
          v.ride?.slot,
          v.ride?.start,
          v.ride?.end,
          v.ride?.ready,
          v.ride?.size,
        ].join(':')
        const trip = trips.has(k) ? trips.get(k)! : journey(v, blocked, passages)
        next.set(k, trip)
        if (trip)
          walkList.push({
            trip,
            arriving: v.kind === 'in',
            seat: v.kind === 'in' || v.kind === 'break' ? v.target : undefined,
          })
      }
    }
    trips = next
    if (walkList.length) crowd ??= makeCrowd(movementSpace(sc.floor, blocked))
    else crowd = undefined
    refresh()
  }
  function tick(t: number) {
    raf = 0
    if (sleeping || document.hidden) return
    if (t - last < (reduced.matches ? 800 : 32)) {
      raf = requestAnimationFrame(tick)
      return
    }
    last = t
    const sc = scene(),
      now = Date.now() + offset()
    const state = app.state
    const cars = liftCodes.map((code) => {
      const lift = state.lifts[code]
      // A closed floor is not a failed lift. Keep showing the car that
      // serves the other landings, without opening its door on this floor.
      const id = sc.floor + '-' + code
      const disabled =
        sc.escape ||
        !!state.emergency ||
        directlyClosed(id, state.closed) ||
        state.faults.some((f) => f.blocking && sameLift(id, f.target))
      const pose = liftPose(lift, now)
      const direction = pose.phase === '上行' ? ' ↑' : pose.phase === '下行' ? ' ↓' : ''
      return {
        ...pose,
        code,
        people: liftLoad(lift, now),
        disabled,
        ...landingPose(pose, sc.floor, disabled || effects(id, state).blocked),
        direction,
        label: disabled ? '停用' : pose.floor + direction,
      }
    })
    const readers: Walker[] = [],
      away = new Set<string>()
    let running = cars.some(
      (car) => !car.disabled && (car.moving || liftFinish(state.lifts[car.code]) > now),
    )
    for (const { trip, seat, arriving } of walkList) {
      if (trip.end <= now) {
        // Bridge the last walking frame to the next authoritative check-in.
        if (
          arriving &&
          seat?.startsWith(sc.floor) &&
          now < trip.end + 5000 &&
          state.slots.some((s) => s.target === seat && !s.checked && s.starts <= now && s.ends > now)
        ) {
          const p = locateWalker(trip, sc.floor, trip.end - 1)
          if (p) readers.push({ ...p, moving: false, guide: undefined })
          running = true
        }
        continue
      }
      running = true
      if (seat && now >= trip.steps[0].start) away.add(seat)
      const p = locateWalker(trip, sc.floor, now)
      if (p?.cabin) {
        const car = cars.find((c) => c.code === p.cabin)
        if (!car || car.disabled) continue
      }
      if (p) readers.push(p)
    }
    if (readers.length) crowd?.(readers, now)
    paint({ cars, readers, away })
    if (running) raf = requestAnimationFrame(tick)
  }
  function refresh() {
    if (raf) cancelAnimationFrame(raf)
    last = -1000
    if (!sleeping) raf = requestAnimationFrame(tick)
  }
  watch(
    [
      () => app.state.traffic,
      () => app.state.closed,
      () => app.state.faults,
      () => app.state.emergency,
      () => scene().floor,
      () => scene().escape,
    ],
    plan,
    { immediate: true },
  )
  watch(() => app.state.lifts, refresh)
  document.addEventListener('visibilitychange', refresh)
  onBeforeUnmount(() => {
    sleeping = true
    cancelAnimationFrame(raf)
    document.removeEventListener('visibilitychange', refresh)
    trips.clear()
    walkList = []
  })
  return refresh
}
