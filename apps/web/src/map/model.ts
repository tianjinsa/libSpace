import { states, statusIndex, statusSources, type StatusMark } from './status'
import { effects, zoneService } from '../../../../packages/algorithms'
import {
  isFixture,
  isRoomDoor,
  contains,
  ancestors,
  type Place,
  type Point,
} from '../../../../packages/spatial'
import type { Overview } from '../../../../packages/shared'

export const glazingBays = 20
export type MapViewpoint = Point & { floor: string; zoom: number; bearing: number; tilt: number }
export type Path = { origin: Place; target: Place; points: Point[]; distance: number }
export type Scene = {
  signature: string
  marks: StatusMark[]
  floor: string
  objects: Place[]
  internal: boolean
  selected: string
  layers: Layer[]
  darkZones: ReadonlySet<string>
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
] as const
export type Layer = (typeof layers)[number]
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
// A single neutral base for all lens combinations. Switching between
// combinations only updates the independent information surface.
export const thematic = (s: Pick<Scene, 'escape' | 'layers'>) => s.escape || s.layers.length > 0
export function darkZones(objects: Place[], state: Pick<Overview, 'faults' | 'utilities'>) {
  const out = new Set<string>()
  for (const p of objects) if (p.kind === 'zone' && !zoneService(p.id, state).lit) out.add(p.id)
  return out
}
export function isLit(p: Place, dark: Scene['darkZones']) {
  return !dark.size || !ancestors(p.id).some((id) => dark.has(id))
}
// Retain ambient light so the room stays readable when its lamps are off.
const shades = new Map<string, string>()
export function lit(ink: string, on: boolean) {
  if (on) return ink
  const existing = shades.get(ink)
  if (existing) return existing
  const c = parseInt(ink.length === 4 ? ink.slice(1).replace(/./g, (ch) => ch + ch) : ink.slice(1), 16)
  const value =
    '#' +
    [c >> 16, (c >> 8) & 255, c & 255]
      .map((v, i) =>
        Math.round(v * 0.35 + [11, 18, 32][i])
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  shades.set(ink, value)
  return value
}
const greys = new Map<string, string>()
export function neutral(ink: string) {
  const hit = greys.get(ink)
  if (hit) return hit
  const c = parseInt(ink.length === 4 ? ink.slice(1).replace(/./g, (c) => c + c) : ink.slice(1), 16)
  const l = 0.2126 * (c >> 16) + 0.7152 * ((c >> 8) & 255) + 0.0722 * (c & 255)
  const v = Math.round(23 + 0.89 * l)
  const grey = '#' + ((v - 3) * 65536 + v * 256 + v + 4).toString(16).padStart(6, '0')
  greys.set(ink, grey)
  return grey
}

export const functions = {
  reading: ['#0e9c83', '阅览研习'],
  stacks: ['#3674cb', '馆藏书库'],
  meeting: ['#8350c7', '研讨空间'],
  service: ['#ce7a18', '公共服务'],
  lounge: ['#cc588a', '休息区'],
  staff: ['#526489', '办公后勤'],
} as const
export function useOf(p: Place): keyof typeof functions | undefined {
  if (p.kind === 'room') return 'meeting'
  if (p.kind === 'office') return 'staff'
  if (p.kind !== 'zone') return
  if (p.design === 'salon' || (p.design === 'gallery' && (p.floor === 'F01' || p.floor === 'F08')))
    return 'lounge'
  if (p.floor === 'B01') return p.name.includes('书库') ? 'stacks' : 'staff'
  if (p.private || (p.floor === 'F01' && p.id.endsWith('Z02'))) return 'staff'
  if (p.floor === 'F01') return p.id.endsWith('Z01') ? 'stacks' : 'service'
  if (p.design === 'rooms') return 'meeting'
  return p.design === 'stacks' ? 'stacks' : 'reading'
}
export const facilities = {
  lift: ['#7055cb', '垂直交通'],
  service: ['#156ec6', '自助与服务'],
  water: ['#26bcd7', '饮水点'],
  restroom: ['#53c39d', '卫生间'],
} as const
export function facility(p: Place): keyof typeof facilities | undefined {
  if (['lift', 'stair', 'freight'].includes(p.kind)) return 'lift'
  if (['printer', 'kiosk', 'counter', 'locker'].includes(p.kind)) return 'service'
  if (p.kind === 'water' || p.kind === 'restroom') return p.kind
}
// An overview is immutable. Index it once to keep drawing and touch inspection linear.
const catalogs = new WeakMap<
  Overview,
  {
    slots: Map<string, Overview['slots']>
    shelves: Map<string, Overview['shelves'][number]>
  }
>()
function catalog(state: Overview) {
  let index = catalogs.get(state)
  if (!index) {
    const slots = new Map<string, Overview['slots']>()
    for (const s of state.slots) {
      if (!slots.has(s.target)) slots.set(s.target, [])
      slots.get(s.target)!.push(s)
    }
    index = { slots, shelves: new Map(state.shelves.map((s) => [s.shelf, s])) }
    catalogs.set(state, index)
  }
  return index
}
export function contents(place: Place, state: Overview, now: number) {
  const index = catalog(state)
  const slot = index.slots.get(place.id)?.find((s) => s.starts <= now && s.ends > now)
  const shelf = index.shelves.get(place.id)
  const used = !!slot?.checked
  return { slot, used, shelf }
}
export function info(place: Place, state: Overview, now: number) {
  const f = effects(place.id, state)
  const content = contents(place, state, now)
  const sources = statusSources(place.id, statusIndex(state))
  const primary =
    sources.find((v) => v.status === 'emergency') ??
    sources.find((v) => v.status !== 'limited') ??
    sources[0]
  const inherited = primary && primary.source !== place.id
  const status = primary
    ? (inherited ? (primary.source === 'ALL' ? '全馆' : primary.source) + ' · ' : '') +
      states[primary.status].text
    : content.used
      ? '使用中'
      : content.slot
        ? '已预约'
        : ['seat', 'room'].includes(place.kind)
          ? '空闲'
          : '正常开放'
  const color = primary
    ? states[primary.status].fill
    : content.used
      ? palette.busy
      : content.slot
        ? palette.reserved
        : palette.free
  return { ...f, ...content, sources, status, color }
}
export function accent(p: Place, scene: Scene): string | undefined {
  if (!scene.escape && p.id === scene.selected)
    return ['zone', 'room', 'office', 'aisle'].includes(p.kind)
      ? isLit(p, scene.darkZones)
        ? '#b8c3ff'
        : '#495688'
      : palette.primary
  if (scene.escape)
    return ['exit', 'stair', 'entrance'].includes(p.kind)
      ? '#059669'
      : p.kind === 'lift'
        ? '#fca5a5'
        : undefined
  if (scene.layers.length) return
  if (p.kind === 'seat' || p.kind === 'room') {
    const s = contents(p, scene.state, scene.now)
    return s.used ? palette.busy : s.slot ? palette.reserved : palette.free
  }
}
export const serviceColors = { on: '#027f96', off: '#d24e49', none: '#8694aa' }
export const shelfColors = {
  stocked: '#029d87',
  low: '#db840b',
  empty: '#de4758',
  space: '#2776db',
  near: '#9251ce',
  full: '#c73360',
}
export const jobColors = { todo: '#b5680b', active: '#127caa', waiting: '#9e4f94' }
export function legend(layer: Layer, objects: Place[]): [string, string][] {
  if (layer === '供电服务')
    return [
      [serviceColors.on, '有电'],
      [serviceColors.off, '停供'],
      [serviceColors.none, '无插座'],
    ]
  if (layer === '图书库存') {
    const internal = objects.some((p) => p.kind === 'shelf' && p.private)
    return internal
      ? [
          [shelfColors.stocked, '内部在库'],
          [shelfColors.empty, '无库存'],
        ]
      : [
          [shelfColors.stocked, '在架 ≥ 50%'],
          [shelfColors.low, '在架不足一半'],
          [shelfColors.empty, '无在架'],
        ]
  }
  if (layer === '书架容量')
    return objects.some((p) => p.kind === 'shelf' && !p.private)
      ? [
          [shelfColors.space, '分配 < 75%'],
          [shelfColors.near, '分配 ≥ 75%'],
          [shelfColors.full, '已满'],
        ]
      : []
  if (layer === '开放状态') return [['#16846d', '开放']]
  if (layer === '后勤任务')
    return [
      [jobColors.todo, '待处理'],
      [jobColors.active, '执行中'],
      [jobColors.waiting, '暂停或等待'],
    ]
  if (layer === '功能区域') {
    const keys = new Set(objects.map(useOf))
    return (Object.keys(functions) as (keyof typeof functions)[])
      .filter((k) => keys.has(k))
      .map((k) => [...functions[k]])
  }
  if (layer === '设施环境') return Object.values(facilities).map(([c, l]) => [c, l])
  if (layer === '座位使用')
    return [
      [palette.free, '空闲'],
      [palette.reserved, '已预约'],
      [palette.busy, '使用中'],
      [palette.off, '不可用'],
    ]
  return []
}
// Place arrows by distance, so bends around the atrium and long straight runs both have direction.
export function arrows(points: Point[]) {
  const result: { x: number; y: number; angle: number }[] = []
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y))
  const total = lengths.reduce((a, b) => a + b, 0)
  if (total < 4) return result
  const n = Math.max(1, Math.round(total / 16))
  const step = total / n
  let remaining = step / 2
  for (const [i, len] of lengths.entries()) {
    const dx = points[i + 1].x - points[i].x,
      dy = points[i + 1].y - points[i].y
    while (remaining < len) {
      // Keep the entire arrowhead on its outgoing straight. The short
      // chords of a circular gallery share a smooth tangent.
      const angle = Math.atan2(dy, dx)
      const bend = (j: number) =>
        !points[j + 1] ||
        !points[j] ||
        Math.cos(angle - Math.atan2(points[j + 1].y - points[j].y, points[j + 1].x - points[j].x)) < 0.93
      const start = bend(i - 1) ? 2.4 : 0,
        stop = bend(i + 1) ? len - 1.1 : len
      const t = Math.max(start, Math.min(stop, remaining)) / len
      if (stop >= start && len > 0)
        result.push({
          x: points[i].x + dx * t,
          y: points[i].y + dy * t,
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
    if (p.design === 'staff' && scene.internal && contains(p, pt.x, pt.y, 0.7)) return p
    if (p.kind === 'gate' && contains(p, pt.x, pt.y, 0.24))
      return scene.objects.find((o) => o.id === p.parent)
    if (
      isFixture(p) ||
      isRoomDoor(p) ||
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
