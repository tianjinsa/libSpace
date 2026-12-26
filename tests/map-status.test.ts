import { describe, expect, it } from 'vitest'
import { byId, center, court, floorOutline, type Point } from '../packages/spatial'
import { effects } from '../packages/algorithms'
import {
  createSurfaceCache,
  floorFootprint,
  floorStatus,
  mapMarks,
  mergedAreas,
  statusIndex,
  statusSources,
  type Footprint,
} from '../apps/web/src/map/status'

const seat = 'F07-T001-S01'
const snapshot = (closed: string[] = [], targets: string[] = [], blocked: string[] = []) => ({
  closed,
  faults: targets.map((target) => ({ target, kind: '供电', blocking: 1 })),
  emergency: blocked.length ? { text: '演示', blocked } : null,
})
const rect = (l: number, t: number, r: number, b: number): Footprint => ({
  outer: [
    { x: l, y: t },
    { x: r, y: t },
    { x: r, y: b },
    { x: l, y: b },
  ],
  holes: [],
})
function area(r: Point[]) {
  return Math.abs(
    r.reduce((total, p, i) => {
      const q = r[(i + 1) % r.length]
      return total + p.x * q.y - p.y * q.x
    }, 0) / 2,
  )
}
const size = (f: Footprint) => area(f.outer) - f.holes.reduce((n, h) => n + area(h), 0)

describe('地图状态的层级和来源', () => {
  it('整层停用只着色一次，仍保留桌、座、分区和全馆各自的原始记录', () => {
    const targets = ['F07', 'F07-Z01', 'F07-T001', seat]
    const data = snapshot(targets)
    const index = statusIndex(data)
    expect(mapMarks('F07', index, true).map((m) => m.id)).toEqual(['F07-closed'])
    expect(mapMarks('F06', index, true)).toEqual([])
    expect(statusSources(seat, index).map((m) => m.source)).toEqual([...targets].reverse())
    expect(data.closed).toEqual(targets)
    expect(effects(seat, data).blocked).toBe(true)
    for (const [i, id] of targets.entries()) {
      const current = statusIndex(snapshot(targets.slice(i)))
      const marks = mapMarks('F07', current, true)
      expect(marks).toHaveLength(1)
      if (i >= 2) expect(marks[0].id).toBe(id)
    }
    expect(mapMarks('F07', statusIndex(snapshot()), true)).toEqual([])
    expect(mapMarks('F07', statusIndex(snapshot(['ALL', ...targets])), true)).toHaveLength(1)
  })
  it('整层维修不重复画同型子区，暂停区内独立故障与应急封锁仍可见', () => {
    const index = statusIndex(snapshot(['F07-Z02'], ['F07', 'F07-Z01', seat], ['F07-C01']))
    const marks = mapMarks('F07', index, true)
    expect(marks.flatMap((m) => m.statuses).sort()).toEqual([
      'closed',
      'emergency',
      'fault',
      'maintenance',
    ])
    expect(marks.find((m) => m.id === seat)?.shape).toBeUndefined()
    expect(floorStatus('F07', index)).toEqual(['maintenance'])
    const closed = statusIndex(snapshot(['F07'], ['F07-Z02', 'F07-T016-S01']))
    expect(
      mapMarks('F07', closed, true)
        .flatMap((m) => m.statuses)
        .sort(),
    ).toEqual(['closed', 'fault', 'maintenance'])
  })
  it('跨层电梯故障按井道展开，私有门和非停用报障保留业务语义', () => {
    const data = snapshot(['F01-SD01'], ['F01-EL02'])
    data.faults.push({ target: 'F07-Z01', kind: '网络', blocking: 0 })
    const index = statusIndex(data)
    expect(mapMarks('F01', index, false).map((m) => m.id)).toEqual(['F01-EL02'])
    expect(mapMarks('F07', index, true).map((m) => m.id)).toContain('F07-EL02')
    expect(floorStatus('F07', index)).toEqual([])
    expect(statusSources(seat, index)).toEqual([{ source: 'F07-Z01', status: 'limited' }])
    expect(effects(seat, data).blocked).toBe(false)
  })
})
describe('地图状态的几何并集', () => {
  const slab = rect(0, 0, 100, 100)
  it('交叠、共边、重复、完全包含和间接连接不增加着色面积，留缝的两块仍分离', () => {
    const shapes = [
      rect(0, 0, 12, 10),
      rect(20, 0, 30, 10),
      rect(10, 0, 20, 10),
      rect(4, 4, 7, 7),
      rect(0, 0, 12, 10),
      rect(30.01, 0, 40, 10),
    ]
    const regions = mergedAreas(shapes, slab)
    expect(regions).toHaveLength(2)
    expect(regions[0].shape.outer).toHaveLength(4)
    expect(size(regions[0].shape)).toBeCloseTo(300)
    expect(size(regions[1].shape)).toBeCloseTo(99.9)
    expect(mergedAreas([shapes[0], shapes[1]], slab)).toHaveLength(2)
  })
  it('环廊四段并为一圈，标签位于环内，挑空、井道和地下楼板轮廓不串层', () => {
    const index = statusIndex(snapshot(['F07-C03', 'F07-C04', 'F07-C05', 'F07-C06']))
    const marks = mapMarks('F07', index, true)
    expect(marks).toHaveLength(1)
    expect(marks[0].shape?.holes).toHaveLength(1)
    const pt = marks[0].anchor!
    expect(Math.hypot(pt.x - court.x, pt.y - court.y)).toBeCloseTo(court.radius, 0)
    expect(floorFootprint('F07').holes).toHaveLength(4)
    expect(floorFootprint('F01').holes).toHaveLength(3)
    expect(floorFootprint('B01').outer).toEqual(floorOutline('B01'))
    const clipped = mergedAreas([rect(0, 0, 270, 180)], floorFootprint('F07'))
    expect(clipped[0].shape.holes).toHaveLength(4)
    expect(size(clipped[0].shape)).toBeCloseTo(size(floorFootprint('F07')), 3)
  })
  it('旋转区域按本身边界合并，设备变化复用区域几何，解封后能拆开和清空', () => {
    const cache = createSurfaceCache()
    const draw = (c: string[], f: string[] = []) =>
      mapMarks('F07', statusIndex(snapshot(c, f)), true, cache)
    const before = draw([], ['F07-Z01', 'F07-Z02'])
    expect(before).toHaveLength(2)
    const east = byId.get('F07-Z02')!
    const region = before.find((p) => p.anchor!.x > 150)!
    expect(size(region.shape!)).toBeCloseTo(east.w * east.h, 3)
    expect(region.anchor!.x).toBeCloseTo(center(east).x, 1)
    expect(draw([seat], ['F07-Z01', 'F07-Z02']).find((m) => m.id === region.id)?.shape).toBe(
      region.shape,
    )
    const concourse = draw(['F07-C01', 'F07-C03', 'F07-C04', 'F07-C05', 'F07-C06', 'F07-C12', 'F07-C10'])
    expect(concourse).toHaveLength(1)
    expect(concourse[0].shape?.holes).toHaveLength(1)
    expect(concourse[0].target).toBe('F07-C01')
    expect(draw(['F07-C01', 'F07-C04', 'F07-C06'])).toHaveLength(1)
    expect(draw(['F07-C01', 'F07-C06'])).toHaveLength(2)
    expect(draw([])).toEqual([])
  })
})
