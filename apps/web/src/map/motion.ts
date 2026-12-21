import { watch, onBeforeUnmount } from 'vue'
import { useApp, liftCodes, liftPose, landingPose, routeBlocks, effects, type LiftCode } from '../store'
import type { Scene } from './model'
import {
  journey,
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
  let walkList: { trip: Journey; seat?: string }[] = []
  const offset = () => app.serverOffset
  function plan() {
    const sc = scene(),
      state = app.state,
      traffic = state.traffic
    const blocked = routeBlocks(state, sc.floor)
    const key = blocked.slice().sort().join('|')
    if (key !== closureKey) {
      trips.clear()
      closureKey = key
    }
    const next = new Map<string, Journey | null>()
    walkList = []
    if (traffic?.running && !state.emergency && !sc.escape && sc.floor !== 'B01') {
      for (const v of traffic.visits) {
        if ((sc.floor !== 'F01' || v.kind === 'break') && !v.target.startsWith(sc.floor)) continue
        const k = [v.kind, v.at, v.target, v.via].join(':')
        const trip = trips.has(k) ? trips.get(k)! : journey(v, blocked)
        next.set(k, trip)
        if (trip)
          walkList.push({ trip, seat: v.kind === 'in' || v.kind === 'break' ? v.target : undefined })
      }
    }
    trips = next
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
      const disabled = sc.escape || !!state.emergency || effects(sc.floor + '-' + code, state).blocked
      const pose = liftPose(lift, now)
      const direction = pose.phase === '上行' ? ' ↑' : pose.phase === '下行' ? ' ↓' : ''
      return {
        ...pose,
        code,
        people: lift.people,
        disabled,
        ...landingPose(pose, sc.floor, disabled),
        direction,
        label: disabled ? '停用' : pose.floor + direction,
      }
    })
    const readers: Walker[] = [],
      away = new Set<string>()
    let running = cars.some((car) => car.moving && !car.disabled)
    for (const { trip, seat } of walkList) {
      if (trip.end <= now) continue
      running = true
      if (seat && now >= trip.steps[0].start) away.add(seat)
      const p = locateWalker(trip, sc.floor, now)
      if (p) readers.push(p)
    }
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
