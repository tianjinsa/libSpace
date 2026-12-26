import { describe, expect, it } from 'vitest'
import { assignRides } from '../apps/server/src/lifts'
import { journey, locateWalker, Passages } from '../packages/algorithms/journeys'
import {
  initialLifts,
  landingPose,
  liftDoorTime,
  liftFinish,
  liftLoad,
  liftPose,
  rideWindow,
  scheduleLift,
  type Visit,
} from '../packages/shared'

const conditions = { closed: [] as string[], faults: [], emergency: null }
const westOnly = { ...conditions, closed: ['F01-EL02', 'F01-EL03'] }
const base = 600000
const passenger = (kind: Visit['kind'] = 'in', at = base): Visit => ({
  target: 'F07-T016-S01',
  at,
  kind,
  end: at + 50000,
  ...(kind === 'visit' ? { returnTime: 42000 } : {}),
})
describe('候梯与进出轿厢共用行程时钟', () => {
  it('无乘梯请求、封层、停梯不派车', () => {
    for (const visits of [[], [passenger('break')], [{ ...passenger(), target: 'F01-K01' }]]) {
      const cars = initialLifts()
      expect(assignRides(cars, visits, conditions)).toBe(false)
      expect(liftPose(cars.EL01, base)).toMatchObject({ open: 0, moving: false })
    }
    for (const closed of [['F07'], ['F01-EL01', 'F04-EL02', 'F03-EL03']])
      expect(assignRides(initialLifts(), [passenger()], { ...conditions, closed })).toBe(false)
  })
  for (const kind of ['in', 'out', 'visit'] as const)
    for (const floor of ['F01', 'F05', 'F07'])
      it(kind + ' · 停在 ' + floor + '，抵厅呼梯后才接客', () => {
        const cars = initialLifts(),
          car = cars.EL01
        car.floor = floor
        const v = passenger(kind)
        expect(assignRides(cars, [v], westOnly)).toBe(true)
        const trip = car.trip!,
          pickup = trip.pickup!,
          ride = v.ride!
        const path = journey(v, [])!
        const w = rideWindow(ride)
        expect(pickup.called).toBe(ride.ready)
        expect(pickup.called).toBeGreaterThan(base)
        const waiting = locateWalker(path, pickup.floor, pickup.called)!
        expect(waiting.moving).toBe(false)
        expect(locateWalker(path, pickup.floor, pickup.called - 1)?.moving).toBe(true)
        expect(locateWalker(path, pickup.floor, w.enter - 1)).toMatchObject({
          x: waiting.x,
          y: waiting.y,
          moving: false,
        })
        expect(liftPose(car, pickup.called - 1)).toMatchObject({ open: 0, phase: '待命', floor })
        expect(liftPose(car, pickup.called + 1)).toMatchObject({ open: 0, floor })
        expect(liftPose(car, pickup.openAt)).toMatchObject({ floor: pickup.floor, open: 0 })
        expect(liftPose(car, w.enter)).toMatchObject({ floor: pickup.floor, open: 1 })
        expect(liftLoad(car, pickup.called)).toBe(0)
        expect(liftLoad(car, trip.start)).toBe(1)
        expect(locateWalker(path, 'F03', trip.start + 2000)?.cabin).toBe('EL01')
        for (let t = base; t < liftFinish(car); t += 79) {
          const pos = liftPose(car, t)
          if (pos.open > 0) {
            const f = t < trip.start + liftDoorTime ? pickup.floor : trip.to
            expect(landingPose(pos, f).docked).toBe(true)
            expect(landingPose(pos, 'F04').open).toBe(0)
          }
        }
        expect(liftPose(car, w.clear)).toMatchObject({ floor: trip.to, open: 1 })
        expect(liftLoad(car, w.clear)).toBe(0)
        expect(liftPose(car, liftFinish(car))).toMatchObject({
          floor: trip.to,
          phase: '待命',
          open: 0,
          moving: false,
        })
      })
  it('同一出口多人离馆时，闸机排队只调整下梯后的行走时间', () => {
    const cars = initialLifts()
    const group = Array.from({ length: 12 }, (_, i) => ({
      ...passenger('out', base + i * 20),
      target: 'F04-T302-S04',
    }))
    assignRides(cars, group, { ...conditions, closed: ['F01-EL01', 'F01-EL03'] })
    const passages = new Passages()
    for (const v of group) {
      expect(v.ride?.code).toBe('EL02')
      const path = journey(v, [], passages)!
      expect(path.end).toBe(v.end)
      const { clear } = rideWindow(v.ride!)
      expect(path.steps.some((s) => s.end === clear)).toBe(true)
      expect(path.steps.every((s) => s.end > s.start)).toBe(true)
    }
  })
  it('封层和载客状态不影响选择其他可用的近端电梯', () => {
    const cars = initialLifts()
    cars.EL01.floor = 'F08'
    cars.EL02.floor = 'F01'
    const v = passenger()
    assignRides(cars, [v], conditions)
    expect(v.ride?.code).toBe('EL02')
    const next = passenger('out')
    assignRides(cars, [next], { ...conditions, closed: ['F07-EL03'] })
    expect(next.ride?.code).toBe('EL01')
  })
  it('满载顺序进出，关门不夹人，已安排的批次不被下一次请求替换', () => {
    const cars = initialLifts(),
      car = cars.EL01
    const visitors = Array.from({ length: 13 }, (_, i) => passenger('in', base + i * 200))
    assignRides(cars, visitors, westOnly)
    const original = car.trip
    expect(car.people).toBe(12)
    for (const v of visitors.slice(0, 12)) {
      const r = v.ride!,
        w = rideWindow(r)
      expect(w.enter).toBeGreaterThan(r.ready!)
      expect(liftPose(car, w.enter).open).toBe(1)
      expect(liftPose(car, w.boarded).open).toBe(1)
      expect(liftPose(car, w.exit).open).toBe(1)
      expect(liftPose(car, w.clear).open).toBe(1)
    }
    assignRides(cars, [passenger('out')], conditions)
    expect(car.trip).toBe(original)
    expect(() => scheduleLift('F01', 'F01', 'F07', [])).toThrow()
  })
})
