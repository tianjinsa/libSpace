import { describe, it, expect } from 'vitest'
import {
  allocate,
  validateAllocation,
  route,
  routeBlocks,
  dispatch,
  conflict,
  effects,
} from '../packages/algorithms'
import {
  places,
  floors,
  resources,
  publicShelves,
  byId,
  center,
  contains,
  floorPlaces,
  floorOutline,
  wallThickness,
  court,
  metres,
  toEast,
} from '../packages/spatial'
import { journey, locateWalker } from '../packages/algorithms/journeys'
import {
  bookingBounds,
  bookingStep,
  day,
  minute,
  landingPose,
  liftDoorTime,
  rideWindow,
  liftLoad,
  liftPose,
  type Lift,
} from '../packages/shared'
import type { ShelfAllocation, User } from '../packages/shared'
import { catalogue } from '../database/seeds/catalogue'
it('按图书馆自然日开放至第七天的 23:45，同时处理跨年和午夜', () => {
  const t = Date.UTC(2026, 11, 31, 2, 8)
  const last = Date.UTC(2027, 0, 7, 15, 45)
  expect(bookingBounds(t)).toEqual({ first: t + 7 * minute, last })
  expect(bookingBounds(t + 7 * minute)).toEqual({ first: t + 7 * minute, last })
  expect(bookingBounds(Date.UTC(2026, 11, 31, 15, 59))).toEqual({
    first: Date.UTC(2026, 11, 31, 16, 0),
    last,
  })
  expect(bookingBounds(Date.UTC(2026, 11, 31, 16, 0)).last).toBe(last + day)
  expect(bookingBounds(t + 1).first % bookingStep).toBe(0)
})
describe('建筑和路线', () => {
  it('所有坐标可追溯，编号不重复，资源和楼层一一关联', () => {
    expect(floors).toHaveLength(9)
    expect(new Set(places.map((p) => p.id)).size).toBe(places.length)
    expect(places.filter((p) => !byId.has(p.parent) && p.parent !== p.floor)).toEqual([])
    expect(resources.filter((p) => p.kind === 'room')).toHaveLength(19)
  })
  it('可从交通节点到达办公、书架、阅读桌椅、研讨室和内部仓库，疏散不走电梯', () => {
    const targets = places.filter((p) =>
      [
        'zone',
        'desk',
        'seat',
        'shelf',
        'room',
        'office',
        'storage',
        'kiosk',
        'restroom',
        'counter',
        'water',
      ].includes(p.kind),
    )
    const unreachable = targets.filter((p) => !route(p.id, [], false, true)).map((p) => p.id)
    expect(unreachable).toEqual([])
    for (const z of places.filter((p) => p.kind === 'zone')) {
      const path = route(z.id, [], true, true)
      if (z.id === 'F01-Z90') expect(path?.origin.id).toBe('F01-LD01')
      else expect(path?.origin.kind).toMatch(/exit|stair|entrance/)
      expect(path?.points.length).toBeGreaterThan(1)
    }
    expect(route('B01-Z01')).toBeNull()
    expect(route('F03-BK001', ['F03-Z01'])).toBeNull()
    expect(route('F01-OF001', ['F01-OF001'])).toBeNull()
    const first = route('F03-Z01', [], true)!
    expect(route('F03-Z01', [first.origin.id], true)?.origin.id).not.toBe(first.origin.id)
    expect(route('F03-Z01', ['F03-ST01', 'F03-ST02', 'F03-ST03'], true)).toBeNull()
  })
  it('东馆隔板席从开口进入，止于椅背，设备故障与通道封闭分开处理', () => {
    const target = 'F07-T016-S01',
      p = byId.get(target)!
    const status = { closed: [], emergency: null, faults: [{ kind: '家具', blocking: 1, target }] }
    expect(effects(target, status).blocked).toBe(true)
    const guide = route(target, routeBlocks(status, 'F07'))!
    expect(guide.origin.id).toBe('F07-ST02')
    expect(guide.points[0].x).toBeCloseTo(toEast(15.08, 9.68).x)
    expect(guide.points[0].y).toBeCloseTo(toEast(15.08, 9.68).y)
    const end = guide.points.at(-1)!
    const behind = toEast(p.localX + p.w + 1.1, p.localY + p.h / 2)
    expect(end.x).toBeCloseTo(behind.x)
    expect(end.y).toBeCloseTo(behind.y)
    expect(route(target, routeBlocks({ ...status, closed: [target] }, 'F07'))).toBeNull()
    const obstacles = floorPlaces('F07').filter((v) => !['aisle', 'zone', 'door'].includes(v.kind))
    const fromSouth = (skip: string[] = []) => route(target, skip, false, false, 'F07-EL03')!
    const eastArc = byId.get('F07-C05')!
    const usesArc = (pt: { x: number; y: number }) => contains(eastArc, pt.x, pt.y)
    expect(fromSouth().points.some(usesArc)).toBe(true)
    const detour = fromSouth(['F07-C05'])
    expect(detour.points.some(usesArc)).toBe(false)
    expect(detour.distance).toBeGreaterThan(fromSouth().distance)
    for (const path of [guide, fromSouth(), detour]) {
      const hits = new Set<string>()
      for (let i = 1; i < path.points.length; i++) {
        const a = path.points[i - 1],
          b = path.points[i],
          n = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) * 3)
        for (let j = 0; j <= n; j++)
          for (const o of obstacles)
            if (contains(o, a.x + ((b.x - a.x) * j) / n, a.y + ((b.y - a.y) * j) / n, 1)) hits.add(o.id)
      }
      expect([...hits]).toEqual([])
    }
  })
  it('楼上中庭贯通，地库独立，收货专梯直通卸货口且不向公众开放', () => {
    const goods = byId.get('F01-FR01')!
    expect(center(goods)).toEqual(center(byId.get('B01-FR01')!))
    expect(route(goods.id)).toBeNull()
    expect(route(goods.id, [], false, true)?.origin.kind).toBe('dock')
    const employee = 'F01-SD01'
    expect(route(employee, [], false, false, 'F01-EL01')).toBeNull()
    expect(route(goods.id, [], false, true, 'F01-ENT')).not.toBeNull()
    const path = route(goods.id, [], false, true, 'F01-EL01')!.points
    const door = center(byId.get(employee)!)
    expect(
      path.some(
        (p, i) =>
          i && p.y === door.y && path[i - 1].y === door.y && p.x > door.x && path[i - 1].x < door.x,
      ),
    ).toBe(true)
    expect(route(goods.id, [employee], false, true, 'F01-EL01')).toBeNull()
    expect(route(goods.id, [employee], false, true)?.origin.kind).toBe('dock')
    expect(route('F01-WC01', [], true)?.origin.id).toBe('F01-EX04')
    expect(route('F01-WC01', ['F01-EX04'], true)?.origin.id).not.toBe('F01-EX04')
    expect(floorOutline('B01')).not.toEqual(floorOutline('F01'))
    expect(byId.has('B01-AT01')).toBe(false)
    expect(byId.get('F01-AT01')?.design).toBe('garden')
    for (const { id: f } of floors) {
      const list = floorPlaces(f)
      expect(list.some((p) => p.kind === 'office')).toBe(true)
      expect(list.filter((p) => p.kind === 'restroom')).toHaveLength(2)
      const structure = (id: string) =>
        floorPlaces(id)
          .filter((p) => ['lift', 'column', 'stair'].includes(p.kind))
          .map(center)
      expect(structure(f)).toEqual(structure('F01'))
      const [west, east, south] = ['EL01', 'EL02', 'EL03'].map((id) => byId.get(f + '-' + id)!)
      const stair = byId.get(f + '-ST01')!
      expect(west.localX - stair.localX - stair.w).toBeCloseTo(wallThickness)
      expect(west.localY).toBeCloseTo(stair.localY)
      expect(east.localX + east.w).toBeCloseTo(byId.get(f + '-C08')!.localX)
      expect(south.localX + south.w + wallThickness).toBeCloseTo(byId.get(f + '-ST03')!.localX)
      expect(south.localY + south.h + wallThickness / 2).toBeCloseTo(178)
      if (['F01', 'B01'].includes(f)) continue
      expect(byId.get(f + '-AT01')?.design).toBe('void')
      const seats = list.filter((p) => p.kind === 'seat')
      for (const p of seats) {
        const q = center(p)
        expect(Math.hypot(q.x - court.x, q.y - court.y)).toBeGreaterThan(court.radius + court.width / 2)
      }
      if (f !== 'F08') expect(seats.length).toBeGreaterThan(0)
    }
    expect(new Set(publicShelves.map((p) => [p.w, p.h].join(','))).size).toBe(1)
    for (const p of resources.filter((p) => p.kind === 'room'))
      expect(p.w * p.h * metres ** 2).toBeLessThan(40)
  })
  it('九层每个楼梯或安全出口都有独立电梯，同一部电梯跨层联动且疏散禁用', () => {
    for (const f of floors) {
      const stops = places.filter((p) => p.floor === f.id && p.kind === 'lift')
      expect(stops).toHaveLength(3)
      for (const p of stops) {
        const stair = byId.get(p.id.replace('-EL', '-ST'))!
        expect(stair.kind).toMatch(/stair|exit/)
        // The east entrance hall sits between the lift and stair. Measure facade clearance in metres.
        const dx = Math.max(
          0,
          Math.abs(stair.localX + stair.w / 2 - p.localX - p.w / 2) - (stair.w + p.w) / 2,
        )
        const dy = Math.max(
          0,
          Math.abs(stair.localY + stair.h / 2 - p.localY - p.h / 2) - (stair.h + p.h) / 2,
        )
        expect(Math.hypot(dx, dy) * metres).toBeLessThanOrEqual(4.5)
      }
    }
    const fault = {
      closed: [],
      emergency: null,
      faults: [{ kind: '电梯', blocking: 1, target: 'F02-EL02' }],
    }
    expect(effects('F07-EL02', fault).blocked).toBe(true)
    expect(effects('F07-EL03', fault).blocked).toBe(false)
    expect(route('F06-T054-S04', [], false, false, 'F06-EL02')?.origin.id).toBe('F06-EL02')
    expect(route('F06-T054-S04', ['F02-EL02'], false, false, 'F06-EL02')).toBeNull()
    expect(route('F06-T054-S04', ['F02-EL02'], false, false, 'F06-EL03')?.origin.id).toBe('F06-EL03')
    expect(route('F06-T054-S04', ['F06-C09'], false, false, 'F06-EL03')).toBeNull()
    expect(route('F06-T054-S04', [], true, false, 'F06-EL02')).toBeNull()
  })
  it('临窗每个书架间只有一张四人桌，每侧为两人沙发，自习区以电源席为主', () => {
    for (const f of floors.filter((f) => f.id !== 'B01')) {
      const group = places.filter((p) => p.floor === f.id && p.design === 'alcove')
      expect(group).toHaveLength(4)
      for (const desk of group) {
        const cushions = places.filter((p) => p.parent === desk.id)
        expect(cushions).toHaveLength(4)
        for (const angle of [90, 270])
          expect(cushions.filter((s) => s.design === 'sofa' && s.angle === angle)).toHaveLength(2)
      }
      const study = resources.filter((p) => p.floor === f.id && p.kind === 'seat')
      if (study.length) expect(study.filter((p) => p.power).length / study.length).toBeGreaterThan(0.8)
    }
  })
  it('预约区间首尾相接不冲突，同一区域的多个故障可以叠加', () => {
    expect(conflict(1, 4, 4, 7)).toBe(false)
    expect(conflict(1, 5, 4, 9)).toBe(true)
    const seat = resources.find((p) => p.power)!
    const state = effects(seat.id, {
      closed: [],
      emergency: null,
      faults: [
        { kind: '供电', blocking: 0, target: seat.parent },
        { kind: '网络', blocking: 0, target: seat.floor },
      ],
    })
    expect(state.power).toBe(false)
    expect(state.blocked).toBe(false)
    expect(state.faults).toHaveLength(2)
  })
})
describe('仿真地图', () => {
  it('轿厢关门后离站，在楼层间连续运动，停止后再开门', () => {
    const start = 10000,
      end = start + 2 * liftDoorTime + 4000
    const car: Lift = {
      floor: 'B01',
      direction: '上行',
      door: '关',
      people: 7,
      trip: { to: 'F06', start, end },
    }
    expect(liftPose(car, start)).toMatchObject({ level: 0, open: 1 })
    expect(liftPose(car, start + liftDoorTime / 2)).toMatchObject({
      level: 0,
      open: 0.5,
      phase: '关门中',
    })
    expect(liftPose(car, (start + end) / 2)).toMatchObject({
      floor: 'F03',
      level: 3,
      open: 0,
      phase: '上行',
    })
    expect(liftPose(car, end - liftDoorTime / 2)).toMatchObject({ level: 6, open: 0.5, phase: '开门中' })
    expect(liftPose(car, end)).toMatchObject({ level: 6, open: 1, moving: false })
    // A car at F03 is 7.2 m above F01. Its doors cannot open in F01's hall.
    const atF03 = liftPose({ ...car, trip: { to: 'F03', start, end } }, end)
    expect(landingPose(atF03, 'F01')).toEqual({ relative: 2, open: 0, docked: false })
    expect(landingPose(atF03, 'F03')).toEqual({ relative: 0, open: 1, docked: true })
    expect(landingPose(atF03, 'F03', true).open).toBe(0)
    const stopped = liftPose(car, end - liftDoorTime - 200)
    expect(stopped).toMatchObject({ level: 6, phase: '平层停稳', open: 0 })
    expect(landingPose(liftPose(car, (start + end) / 2), 'F03').docked).toBe(false)
    const down: Lift = { ...car, floor: 'F06', direction: '下行', trip: { to: 'B01', start, end } }
    expect(liftPose(down, end)).toMatchObject({ level: 0, floor: 'B01', open: 1 })
  })
  it('五门各有多条通行道，读者从室外经闸机到目的地并沿路离开', () => {
    const doors = floorPlaces('F01').filter((p) => ['entrance', 'exit'].includes(p.kind))
    expect(doors).toHaveLength(5)
    const at = 123456,
      target = 'F07-T016-S01'
    for (const door of doors) {
      const gates = floorPlaces('F01').filter((p) => p.parent === door.id && p.kind === 'gate')
      expect(gates.filter((p) => p.design === 'reader')).toHaveLength(door.capacity!)
      expect(door.capacity).toBeGreaterThan(1)
      const closed = doors.filter((p) => p !== door).map((p) => p.id)
      const trip = journey({ at, target, kind: 'visit' }, closed)!
      expect(trip.steps.at(-1)!.b).toEqual(trip.steps[0].a)
      expect(trip.steps.some((s) => s.floor === 'F07')).toBe(true)
      expect(locateWalker(trip, 'F01', at + 20)).toBeDefined()
      expect(locateWalker(trip, 'F07', at + 20)).toBeUndefined()
      expect(locateWalker(trip, 'F01', trip.end)).toBeUndefined()
      const leg = trip.steps.find((s) => s.floor === 'F07')!
      expect(locateWalker(trip, 'F07', leg.start - 20)).toBeUndefined()
      expect(locateWalker(trip, 'F07', leg.start + 1)).toBeDefined()
      const hits = new Set<string>()
      for (const { a, b, floor } of trip.steps) {
        if (floor !== 'F01') continue
        const total = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) * 6) || 1
        for (let i = 0; i <= total; i++)
          for (const gate of gates) {
            if (contains(gate, a.x + ((b.x - a.x) * i) / total, a.y + ((b.y - a.y) * i) / total, 0.85))
              hits.add(gate.id)
          }
      }
      expect([...hits]).toEqual([])
    }
    expect(
      journey(
        { at, target, kind: 'in' },
        doors.map((v) => v.id),
      ),
    ).toBeNull()
    expect(journey({ at, target, kind: 'in' }, ['F07'])).toBeNull()
    expect(journey({ at, target: 'B01-FR01', kind: 'visit' }, [])).toBeNull()
    const loop = journey({ at, target, kind: 'break', via: 'F07-WT02' }, [])!
    expect(loop.steps.at(-1)!.b).toEqual(loop.steps[0].a)
    expect(loop.steps.every((s) => s.floor === 'F07')).toBe(true)
    expect(journey({ at, target, kind: 'break', via: 'F07-WT02' }, ['F07-WT02'])).toBeNull()
  })
  it('同一个匿名读者通过电梯轿厢、厅门和书桌，开门前不下梯', () => {
    const at = 120000,
      target = 'F07-T016-S01'
    for (const code of ['EL01', 'EL02', 'EL03'] as const)
      for (const kind of ['in', 'out'] as const) {
        const down = kind === 'out',
          ride = { code, start: at + 28000, end: at + 36000, slot: 11 }
        const trip = journey({ at, target, kind, ride, end: at + 66000 }, [])!
        expect(trip).toBeTruthy()
        const w = rideWindow(ride)
        expect(w.boarded).toBeLessThan(ride.start)
        expect(w.exit).toBeGreaterThan(ride.end)
        expect(locateWalker(trip, 'F03', ride.start + 3400)?.cabin).toBe(code)
        const car: Lift = {
          floor: down ? 'F07' : 'F01',
          door: '关',
          direction: down ? '下行' : '上行',
          people: 12,
          trip: { ...ride, to: down ? 'F01' : 'F07' },
        }
        expect(liftLoad(car, at)).toBe(0)
        expect(liftLoad(car, ride.start)).toBe(12)
        expect(liftLoad(car, ride.end + 4100)).toBe(0)
        expect(locateWalker(trip, car.trip!.to, w.exit + 1)?.cabin).toBeUndefined()
        expect(locateWalker(trip, car.trip!.to, w.exit + 1)).toBeDefined()
        const chair = center(byId.get(target)!)
        expect(down ? trip.steps[0].a : trip.steps.at(-1)!.b).toEqual(chair)
        expect(trip.end).toBe(at + 66000)
      }
  })
  it('三个服务区有十组相向双人沙发与茶几，南连廊两侧不占用预约名额', () => {
    const first = floorPlaces('F01')
    const tea = first.filter((p) => p.design === 'waiting-tea')
    expect(tea).toHaveLength(10)
    for (const t of tea) {
      const pair = first.filter((p) => p.parent === t.id && p.design === 'waiting-sofa')
      expect(pair.map((p) => p.angle)).toEqual([0, 180])
      expect(pair[0].localY).toBeLessThan(t.localY)
      expect(pair[1].localY).toBeGreaterThan(t.localY)
    }
    for (const { id } of floors.filter((f) => f.id !== 'B01')) {
      expect(floorPlaces(id).filter((p) => p.design === 'salon')).toHaveLength(2)
      expect(floorPlaces(id).filter((p) => p.design?.startsWith('soft-'))).toHaveLength(16)
    }
  })
})
describe('公开分配', () => {
  const row: ShelfAllocation = { id: 'A', shelf: 'F05-BK001', tier: 2, span: 1, allocated: 4 }
  it('共享、跨架、跨层独占和容量约束', () => {
    const ok = (edit: Partial<ShelfAllocation>) =>
      validateAllocation([row], { ...row, id: 'B', ...edit })
    expect(ok({ allocated: 8 })).toBe(true)
    expect(ok({ allocated: 9 })).toBe(false)
    expect(ok({ id: 'A', shelf: publicShelves[1].id })).toBe(false)
    expect(ok({ id: 'A', tier: 5 })).toBe(false)
    expect(ok({ tier: 1, span: 2, allocated: 18 })).toBe(false)
    expect(ok({ tier: 3, span: 4, allocated: 48 })).toBe(true)
    expect(ok({ tier: 5, span: 3, allocated: 36 })).toBe(false)
    expect(allocate([row], 'B', 8, '自然科学')?.tier).toBe(2)
    expect(allocate([row], 'B', 73, '自然科学')).toBeNull()
  })
  it('种子分配全部合法', () => {
    const { books, copies } = catalogue()
    expect(new Set(copies.map((c) => c[0])).size).toBe(copies.length)
    const rows: ShelfAllocation[] = []
    for (const b of books)
      if (b.shelf) {
        expect(validateAllocation(rows, b)).toBe(true)
        rows.push(b)
      }
  })
})
it('派单考虑工作状态、能力及已有负载', () => {
  const worker: User & { load: number } = {
    id: 'a',
    role: 'staff',
    skills: '图书,维修',
    name: 'A',
    bot: 0,
    duty: '空闲',
    load: 4,
  }
  expect(
    dispatch(
      [worker, { ...worker, id: 'b', load: 1 }, { ...worker, id: 'c', load: 0, duty: '下班' }],
      '维修',
    ),
  ).toBe('b')
  expect(dispatch([worker], '保洁')).toBeNull()
})
