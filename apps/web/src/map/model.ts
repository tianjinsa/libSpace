import { effects, isFixture, contains, levels, tierCapacity } from '../store'
import type { Overview, Place, Point } from '../store'
export type MapViewpoint = Point & { floor: string; zoom: number; bearing: number; tilt: number }
export type Path = { origin: Place; target: Place; points: Point[]; distance: number }
export type Scene = {
  signature?: string
  floor: string
  objects: Place[]
  internal: boolean
  selected: string
  layer: string
  routes: Path[]
  state: Overview
  now: number
  escape: boolean
}
/** Local u runs across the object, v points out of its front. */
export function face(p: Place) {
  const lateral = p.angle % 180 !== 0
  const s = p.angle === 90 ? 1 : p.angle === 270 ? -1 : 0
  const c = p.angle === 0 ? 1 : p.angle === 180 ? -1 : 0
  const offset = (u: number, v: number) => ({ x: u * c + v * s, y: v * c - u * s })
  return {
    lateral,
    width: lateral ? p.h : p.w,
    depth: lateral ? p.w : p.h,
    offset,
    arm: (sign: number) => !p.design?.startsWith('soft-') || sign * c < 0 === (p.design === 'soft-left'),
    cushions: p.design?.startsWith('soft-') || p.design === 'armchair' ? 1 : 2,
  }
}
export const palette = {
  free: '#22c55e',
  busy: '#8b5cf6',
  reserved: '#3b82f6',
  off: '#94a3b8',
  warn: '#f59e0b',
  bad: '#ef4444',
  power: '#14b8a6',
  primary: '#4f46e5',
}
export const layers = [
  '综合状态',
  '功能区域',
  '座位使用',
  '供电服务',
  '设施环境',
  '图书库存',
  '书架容量',
  '开放状态',
  '后勤任务',
]
export const zoneFills = [
  '#e7edfd',
  '#def4f1',
  '#faf0df',
  '#edeafb',
  '#e6eef5',
  '#dff3fa',
  '#faeae0',
  '#e8f2f0',
  '#e6effc',
  '#e0f3f5',
  '#f1ebfa',
]
export const zoneInks = [
  '#4159a6',
  '#16786a',
  '#9b622a',
  '#7252af',
  '#425c76',
  '#176186',
  '#85462d',
  '#196468',
  '#4159a6',
  '#176186',
  '#7252af',
]
// An overview is immutable. Index it once to keep drawing and touch inspection linear.
const catalogs = new WeakMap<
  Overview,
  {
    slots: Map<string, Overview['slots']>
    shelves: Map<string, Overview['shelves'][number]>
    jobs: Map<string, Overview['jobs']>
  }
>()
function catalog(state: Overview) {
  let index = catalogs.get(state)
  if (!index) {
    const slots = new Map<string, Overview['slots']>(),
      jobs = new Map<string, Overview['jobs']>()
    for (const s of state.slots) {
      if (!slots.has(s.target)) slots.set(s.target, [])
      slots.get(s.target)!.push(s)
    }
    for (const j of state.jobs) {
      if (!jobs.has(j.target)) jobs.set(j.target, [])
      jobs.get(j.target)!.push(j)
    }
    index = { slots, jobs, shelves: new Map(state.shelves.map((s) => [s.shelf, s])) }
    catalogs.set(state, index)
  }
  return index
}
export function info(place: Place, state: Overview, now: number) {
  const f = effects(place.id, state),
    index = catalog(state)
  const slot = index.slots.get(place.id)?.find((s) => s.starts <= now && s.ends > now)
  const shelf = index.shelves.get(place.id)
  const tasks = index.jobs.get(place.id) ?? []
  const used = !!slot?.checked
  const status = f.closed
    ? '暂停开放'
    : f.blocked
      ? '故障停用'
      : used
        ? '使用中'
        : slot
          ? '已预约'
          : f.faults.length
            ? '服务受限'
            : ['seat', 'room'].includes(place.kind)
              ? '空闲'
              : '正常开放'
  const color = f.closed
    ? palette.off
    : f.blocked
      ? palette.bad
      : used
        ? palette.busy
        : slot
          ? palette.reserved
          : f.faults.length
            ? palette.warn
            : palette.free
  return { ...f, slot, used, shelf, tasks, status, color }
}
export function tint(p: Place, scene: Scene, base: string) {
  if (!scene.escape && p.id === scene.selected)
    return ['zone', 'room', 'office', 'aisle'].includes(p.kind) ? '#b8c3ff' : palette.primary
  const s = info(p, scene.state, scene.now),
    layer = scene.layer
  if (s.blocked) return s.closed ? palette.off : palette.bad
  if (scene.escape)
    return ['exit', 'stair', 'entrance'].includes(p.kind)
      ? '#059669'
      : p.kind === 'lift'
        ? '#fca5a5'
        : base
  if (layer === '开放状态') return palette.free
  if (layer === '后勤任务' && s.tasks.length) return palette.warn
  if (layer === '供电服务' && ['seat', 'desk'].includes(p.kind))
    return s.power ? palette.power : p.power ? palette.bad : '#cbd5e1'
  if (layer === '设施环境' && s.faults.length) return palette.bad
  if (p.kind === 'shelf' && s.shelf) {
    if (p.private) return layer === '图书库存' ? (s.shelf.available ? palette.power : palette.off) : base
    if (layer === '图书库存')
      return !s.shelf.available
        ? palette.bad
        : s.shelf.available < s.shelf.allocated * 0.5
          ? palette.warn
          : palette.power
    if (layer === '书架容量')
      return s.shelf.allocated >= levels * tierCapacity
        ? palette.bad
        : s.shelf.allocated >= levels * tierCapacity * 0.75
          ? palette.warn
          : '#38bdf8'
  }
  if (layer !== '功能区域') {
    if (p.kind === 'seat' || p.kind === 'room') return s.color
    if (s.faults.length) return palette.warn
  }
  return base
}
export const legend = (layer: string, escape: boolean): [string, string][] =>
  escape
    ? [
        ['#059669', '疏散方向'],
        [palette.off, '不可通行'],
        ['#fca5a5', '禁用电梯'],
      ]
    : layer === '供电服务'
      ? [
          [palette.power, '有电源'],
          ['#cbd5e1', '普通座位'],
          [palette.bad, '供电异常'],
        ]
      : layer === '图书库存'
        ? [
            [palette.power, '充足'],
            [palette.warn, '低于一半'],
            [palette.bad, '缺货'],
          ]
        : layer === '书架容量'
          ? [
              ['#38bdf8', '可分配'],
              [palette.warn, '已分配 75% 以上'],
              [palette.bad, '已满'],
            ]
          : layer === '开放状态'
            ? [
                [palette.free, '开放'],
                [palette.off, '关闭'],
                [palette.bad, '故障'],
              ]
            : layer === '后勤任务'
              ? [
                  [palette.warn, '未完成任务'],
                  [palette.off, '关闭'],
                ]
              : layer === '设施环境'
                ? [
                    [palette.bad, '设施异常'],
                    [palette.off, '关闭'],
                  ]
                : layer === '功能区域'
                  ? [
                      ['#4159a6', '分区编号'],
                      ['#16786a', '公共服务'],
                      ['#7252af', '阅读空间'],
                    ]
                  : [
                      [palette.free, '空闲'],
                      [palette.reserved, '已预约'],
                      [palette.busy, '使用中'],
                      [palette.warn, '服务受限'],
                      [palette.off, '停用'],
                    ]
// Place arrows by distance, so bends around the atrium and long straight runs both have direction.
export function arrows(points: Point[]) {
  const result: { x: number; y: number; angle: number }[] = []
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y))
  const total = lengths.reduce((a, b) => a + b, 0)
  const n = total < 4 ? 0 : Math.max(1, Math.round(total / 16))
  const step = total / n
  let remaining = step / 2
  for (const [i, len] of lengths.entries()) {
    const dx = points[i + 1].x - points[i].x,
      dy = points[i + 1].y - points[i].y
    while (remaining < len) {
      result.push({
        x: points[i].x + (dx * remaining) / len,
        y: points[i].y + (dy * remaining) / len,
        angle: Math.atan2(dy, dx),
      })
      remaining += step
    }
    remaining -= len
  }
  return result
}

export function meetingLayout(p: Place) {
  const seatCount = p.capacity || 2
  const direction = p.angle === 180 ? 1 : -1
  const length = Math.min(p.h - 7, Math.max(5, seatCount * 0.96))
  return {
    width: 4.6,
    length,
    screen: direction * (p.h / 2 - 1.15),
    centers: Array.from({ length: seatCount }, (_, i) => ({
      x: i % 2 ? 3.38 : -3.38,
      z: ((Math.floor(i / 2) + 0.5) / (seatCount / 2) - 0.5) * length,
    })),
  }
}
export function hitTest(scene: Scene, pt: Point) {
  let zone: Place | undefined
  let aisle: Place | undefined
  for (let i = scene.objects.length - 1; i >= 0; i--) {
    const p = scene.objects[i]
    if ((p.kind === 'entrance' || p.kind === 'exit') && contains(p, pt.x, pt.y, 2.65)) return p
    if (p.kind === 'gate' && contains(p, pt.x, pt.y, 0.24))
      return scene.objects.find((o) => o.id === p.parent)
    if (
      isFixture(p) ||
      p.kind === 'door' ||
      (p.private && !scene.internal) ||
      !contains(p, pt.x, pt.y, 0.07)
    )
      continue
    if (p.kind === 'zone') zone = p
    else if (p.kind === 'aisle') {
      if (p.design === 'arc' || !aisle) aisle = p
    } else return p
  }
  return aisle ?? zone
}
