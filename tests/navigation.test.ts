import { describe, expect, it } from 'vitest'
import { laneGraph } from '../packages/algorithms/lanes'
import { movementSpace, route } from '../packages/algorithms/routing'
import { dist, mix } from '../packages/algorithms/walkspace'
import { makeCrowd } from '../packages/algorithms/crowd'
import { Passages, journey, type Walker } from '../packages/algorithms/journeys'
import { arrows } from '../apps/web/src/map/model'
import { type Point } from '../packages/spatial'

describe('预埋路网接入及方向', () => {
  it('同一单向边上的两个接入点只计中间路段，保留进出支线的实际代价', () => {
    const graph = laneGraph(
      [{ a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, main: true, private: false, oneWay: true }],
      () => true,
    )
    const [start] = graph.access({ x: 4.235, y: 1 }, 6.5)
    const [end] = graph.access({ x: 5.47, y: -2 }, 6.5)
    const nodes = graph.finish()
    const out = nodes[start.node].out
    expect(nodes[start.node].pt.x).toBeCloseTo(4.235)
    expect(nodes[end.node].pt.x).toBeCloseTo(5.47)
    expect(out).toHaveLength(1)
    expect(out[0].to).toBe(end.node)
    expect(start.cost + out[0].cost + end.cost).toBeCloseTo(4.235)
    expect(nodes[end.node].incoming[0].to).toBe(start.node)
    expect(nodes[end.node].out.some((e) => e.to === start.node)).toBe(false)
  })

  it('区间边界切入支路，不能跨越封锁段或穿过障碍物接入', () => {
    const g = laneGraph(
      [{ a: { x: 0, y: 0 }, b: { x: 14, y: 0 }, main: false, private: false }],
      (a, b) => a.y <= 1 && b.y <= 1 && !(Math.min(a.x, b.x) < 7 && Math.max(a.x, b.x) > 6),
    )
    g.area({ x: 6.5, y: 0, w: 0.5, h: 2, cos: 1, sin: 0 })
    expect(g.access({ x: 4, y: 2 }, 6.5)).toHaveLength(0)
    const nodes = g.finish()
    const near = nodes.find((n) => n.pt.x === 6)!
    expect(near.out.map((e) => nodes[e.to].pt.x)).toEqual([0])
  })

  it.each([
    ['F05-BK001', 77.36, 18.3173],
    ['F05-BK002', 84.64, 22.1069],
  ] as const)('从西馆电梯去 %s 不越过书架回头，返程费用一致、箭头同向', (id, y, length) => {
    const path = route(id, [], false, false, 'F05-EL01')!
    const end = path.points.at(-1)!
    expect(end.y).toBeCloseTo(y)
    expect(path.distance).toBeCloseTo(length, 3)
    const back = route(id, [], false, false, 'F05-EL01', { returning: true, targetAt: end })!
    expect(back.distance).toBeCloseTo(path.distance)
    const clear = movementSpace('F05', [])
    for (const [trip, dir] of [
      [path, 1],
      [back, -1],
    ] as const) {
      for (let i = 1; i < trip.points.length; i++) {
        const a = trip.points[i - 1],
          b = trip.points[i]
        expect((b.x - a.x) * dir).toBeGreaterThanOrEqual(-1e-6)
        expect(clear(a, b)).toBe(true)
      }
      const markers = arrows(trip.points)
      expect(markers.length).toBeGreaterThan(0)
      for (const m of markers) expect(Math.cos(m.angle) * dir).toBeGreaterThan(0.99)
    }
    expect(route(id, ['F05-Z01'], false, false, 'F05-EL01')).toBeNull()
  })
})

describe('行人通行与排队', () => {
  it('优先使用空闲闸机或相邻时隙，等待窗口不会推迟固定行程', () => {
    const p = new Passages()
    const slot = { at: 1000, gap: 400, duration: 750 }
    expect(p.book(['A', 'B'], slot)).toEqual({ lane: 0, delay: 0 })
    expect(p.book(['A', 'B'], slot)).toEqual({ lane: 1, delay: 0 })
    expect(p.book(['A'], { ...slot, early: 1200, late: 300 })).toEqual({ lane: 0, delay: -1150 })
    expect(p.book(['A'], { ...slot, at: 1800, late: 600 }).delay).toBe(350)
    p.discardBefore(3000)
    expect(p.book(['A'], slot).delay).toBe(0)
  })

  it('同一自助机的访客能分开停留，前后衔接可通行且离馆时间不变', () => {
    const queue = new Passages()
    const clear = movementSpace('F01', [])
    const stops: Point[] = []
    for (const at of [1000, 1100]) {
      const tr = journey(
        { kind: 'visit', target: 'F01-K02', at, end: at + 40000, gate: 'F01-EX03' },
        [],
        queue,
      )!
      expect(tr.end).toBeCloseTo(at + 40000)
      const pause = tr.steps.find((s) => s.end - s.start > 1000 && dist(s.a, s.b) < 1e-6)!
      stops.push(pause.a)
      for (const [i, s] of tr.steps.entries()) {
        if (i) {
          expect(dist(tr.steps[i - 1].b, s.a)).toBeLessThan(1e-6)
          expect(s.start).toBeCloseTo(tr.steps[i - 1].end)
        }
        if (s.path) expect(clear(s.a, s.b)).toBe(true)
      }
    }
    expect(dist(stops[0], stops[1])).toBeGreaterThan(2)
  })

  it('西馆走廊允许超越、迎面错身和并排通行，每一步均检查净空', () => {
    const clear = movementSpace('F01', [])
    const crowd = makeCrowd(clear)
    const paths = [
      [1, 6, 12, 3],
      [1, 19, 8, 11],
      [-1, 12, 11, 8],
    ].map(([dir, start, speed, preference]) => ({
      speed,
      start,
      path: {
        points: [
          { x: dir > 0 ? 11 : 107, y: 104.5 },
          { x: dir > 0 ? 107 : 11, y: 104.5 },
        ],
        length: 96,
        startDistance: 0,
        preference,
      },
    }))
    let previous: Walker[] = [],
      closest = Infinity,
      blocked = false
    for (let ms = 0; ms <= 6000; ms += 40) {
      const readers = paths.map(({ speed, start, path }): Walker => {
        const along = start + (ms * speed) / 1000
        return {
          ...mix(path.points[0], path.points[1], along / path.length),
          guide: { path, along, speed },
          seed: path.preference,
          phase: 0,
          moving: true,
          angle: 0,
          height: 0,
          fade: 1,
        }
      })
      crowd(readers, ms)
      for (const [i, p] of readers.entries()) {
        if (!clear(previous[i] ?? p, p)) blocked = true
        for (const other of readers.slice(0, i)) closest = Math.min(closest, dist(p, other))
      }
      previous = readers
    }
    expect(blocked).toBe(false)
    expect(closest).toBeGreaterThan(1.8)
    expect(previous[0].x).toBeGreaterThan(previous[1].x)
    expect(previous[2].x).toBeLessThan(previous[1].x)
  })
})
