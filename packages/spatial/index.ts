import { liftCodes, type LiftCode } from '../shared'
import { publicFloor, basement } from './building'
import { eastCore, eastOrigin, eastReturn, wingAngle } from './structure'
export { eastOrigin, wallThickness } from './structure'
import { partitions } from './partitions'
import { mixedFloor } from './study'
export { deskStyles } from './study'
import { otherFloor } from './wings'

export function liftCode(id: string): LiftCode | undefined {
  const code = id.slice(id.lastIndexOf('-') + 1)
  return liftCodes.find((k) => code === k)
}
export function sameLift(id: string, other: string) {
  const code = liftCode(id)
  return !!code && code === liftCode(other)
}
export const liftStops = (code: LiftCode) => floors.map((f) => f.id + '-' + code)
export const directlyClosed = (id: string, blocked: readonly string[]) =>
  blocked.includes(id) || (!!liftCode(id) && blocked.some((k) => sameLift(id, k)))
export const W = 270,
  H = 180,
  levels = 6,
  tierCapacity = 12
export const floors = [
  ['F08', '多媒体研讨', '小组研讨室', '多媒体自习室', '协作空间', '学术讨论室'],
  ['F07', '静音研读', '静音参考区', '数字研读区', '静音书灯长廊', '专注研习区'],
  ['F06', '综合阅览', '独立研读区', '插座研读区', '共读长廊', '综合参考区'],
  ['F05', '科学与工程', '自然科学', '计算机科学', '工程技术', '生命科学'],
  ['F04', '社会与管理', '社会科学', '经济学', '管理学', '哲学'],
  ['F03', '文学与艺术', '中国文学', '世界文学', '历史', '艺术'],
  ['F02', '开放阅读', '开放阅读区', '期刊阅览区', '长桌阅读区', '休闲速读区'],
  ['F01', '公共服务', '新书展示', '行政办公', '咨询服务', '图书领取'],
  ['B01', '内部运营', '内部书库', '图书周转', '整理修复', '备品仓库'],
].map(([id, name, ...zones]) => ({ id, name, zones }))
export const types = {
  window: '外窗',
  column: '结构柱',
  partition: '隔断',
  atrium: '中庭',
  planter: '绿植',
  periodical: '期刊架',
  printer: '打印机',
  zone: '区域',
  wall: '墙体',
  door: '门',
  aisle: '通道',
  stair: '疏散楼梯',
  lift: '电梯',
  entrance: '出入口',
  gate: '人脸通行闸机',
  kiosk: '公共终端',
  shelf: '书架',
  desk: '自习桌',
  seat: '座位',
  room: '多媒体室',
  office: '办公室',
  restroom: '卫生间',
  water: '饮水区',
  counter: '服务台',
  lounge: '休息区',
  storage: '仓储货架',
  exit: '安全出口',
  locker: '储物柜',
  freight: '专用货梯',
  dock: '卸货口',
  booth: '阅读卡座',
}
export type Kind = keyof typeof types
export type Point = { x: number; y: number }
export interface Place extends Point {
  id: string
  name: string
  floor: string
  kind: Kind
  w: number
  h: number
  parent: string
  power?: boolean
  capacity?: number
  services?: string[]
  private?: boolean
  angle: number
  design?: string
  rotation: number
  localX: number
  localY: number
}
export type AddPlace = (
  suffix: string,
  kind: Kind,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  parent?: string,
  extra?: Partial<Place>,
) => Place
export type Lane = { a: Point; b: Point; main: boolean; private: boolean; oneWay?: boolean }
export type XY = [number, number]
export const lanes = new Map<string, Lane[]>()
export const metres = 0.3
// The central void, lift shafts and landings share a single vertical scale (3.60 m).
export const storeyHeight = 12
export const stackSize = { w: 2.4, h: 11 }
export const court = { x: 128, y: 104.5, radius: 14, width: 8 }
export function ringPoint(degrees: number): Point {
  const a = (degrees * Math.PI) / 180
  return { x: court.x + court.radius * Math.cos(a), y: court.y + court.radius * Math.sin(a) }
}
export type Builders = {
  path: (add: AddPlace, points: XY[], type?: 'main' | 'branch' | 'freight', oneWay?: boolean) => void
  west: AddPlace
  east: AddPlace
  global: AddPlace
  next: (prefix: string, digits?: number) => string
}
export const pad = (n: number, size = 2) => String(n).padStart(size, '0')
export const center = (p: Place): Point => ({ x: p.x + p.w / 2, y: p.y + p.h / 2 })
export const rad = wingAngle,
  cos = Math.cos(rad),
  sin = Math.sin(rad)
export const westOrigin = { x: 2, y: 56 }
export const toEast = (x: number, y: number) => ({
  x: eastOrigin.x + x * cos - y * sin,
  y: eastOrigin.y + x * sin + y * cos,
})
const eastCorner = {
  x: eastOrigin.x - (eastCore.shaftY - eastOrigin.y) * Math.tan(rad) + eastCore.back / cos,
  y: eastCore.shaftY,
}
// Service wall from the washroom jamb to the actual east lift corner.
// s runs up the diagonal, d is depth into the plumbing chase.
const start = { x: 155, y: 55 },
  end = toEast(0, eastReturn)
const angle = Math.atan2(end.x - start.x, start.y - end.y)
function wallPoint(s: number, d = 0) {
  return {
    x: start.x + s * Math.sin(angle) - d * Math.cos(angle),
    y: start.y - s * Math.cos(angle) - d * Math.sin(angle),
  }
}
export const waterWall = {
  angle,
  point: wallPoint,
  length: Math.hypot(end.x - start.x, end.y - start.y),
  lo: 6.8,
  hi: 12.3,
  depth: 3.1,
}
export const eastJoint = [
  eastCorner,
  toEast(eastCore.back, eastReturn),
  wallPoint(waterWall.length, 0.65),
  wallPoint(waterWall.hi, 0.65),
  wallPoint(waterWall.hi, waterWall.depth),
  wallPoint(waterWall.lo, waterWall.depth),
  wallPoint(waterWall.lo, 0.65),
  wallPoint(0.82, 0.65),
  start,
  { x: start.x, y: eastCore.shaftY },
]
export const outline: Point[] = [
  { x: 2, y: 56 },
  { x: 125, y: 56 },
  { x: 125, y: 38 },
  // Project the east lift into a bay beyond the old facade. The entry stays flush with the stairs.
  eastCorner,
  toEast(eastCore.back, eastCore.north),
  toEast(0, eastCore.north),
  toEast(0, 0),
  toEast(90, 0),
  { x: toEast(90, 0).x - (178 - toEast(90, 0).y) * Math.tan(rad), y: 178 },
  { x: 2, y: 178 },
]
const lowerOutline: Point[] = [
  { x: 2, y: 56 },
  { x: 125, y: 56 },
  { x: 125, y: 1 },
  { x: 269, y: 1 },
  { x: 269, y: 126 },
  { x: 228, y: 126 },
  { x: 228, y: 178 },
  { x: 2, y: 178 },
]
export const floorOutline = (floor: string) => (floor === 'B01' ? lowerOutline : outline)
export function inBuilding(x: number, y: number, floor = '') {
  const outline = floorOutline(floor)
  let inside = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i],
      b = outline[j]
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}
/** Stored x/y are the top left of a local rectangle about its global centre. */
export function contains(p: Place, x: number, y: number, margin = 0) {
  const dx = x - p.x - p.w / 2,
    dy = y - p.y - p.h / 2
  if (p.design === 'arc') {
    const d = Math.hypot(dx, dy)
    const bearing = Math.atan2(dy, dx) - (p.angle * Math.PI) / 180
    return (
      Math.abs(d - court.radius) <= court.width / 2 + margin &&
      Math.cos(bearing) >= Math.SQRT1_2 - margin / court.radius - 1e-8
    )
  }
  if (p.kind === 'atrium' || p.kind === 'booth') return dx * dx + dy * dy <= (p.w / 2 + margin) ** 2
  const cos = Math.cos(p.rotation),
    sin = Math.sin(p.rotation)
  const u = p.rotation ? dx * cos + dy * sin : dx,
    v = p.rotation ? dy * cos - dx * sin : dy
  return Math.abs(u) <= p.w / 2 + margin && Math.abs(v) <= p.h / 2 + margin
}
export function corners(p: Place, pad = 0) {
  const c = center(p),
    cos = Math.cos(p.rotation),
    sin = Math.sin(p.rotation)
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([i, j]) => {
    const dx = i * (p.w / 2 + pad),
      dy = j * (p.h / 2 + pad)
    return {
      x: c.x + (p.rotation ? dx * cos - dy * sin : dx),
      y: c.y + (p.rotation ? dy * cos + dx * sin : dy),
    }
  })
}
export const places: Place[] = []
for (const { id: f, zones } of floors) {
  const ids: Record<string, number> = {}
  const next = (prefix: string, digits = 3) =>
    prefix + pad((ids[prefix] = (ids[prefix] ?? 0) + 1), digits)
  const builder =
    (wing: 'west' | 'east' | 'global'): AddPlace =>
    (suffix, kind, name, x, y, w, h, parent = f, extra = {}) => {
      const east = wing === 'east'
      const gx = wing === 'west' ? x + westOrigin.x : x,
        gy = wing === 'west' ? y + westOrigin.y : y
      const c = east ? toEast(x + w / 2, y + h / 2) : { x: gx + w / 2, y: gy + h / 2 }
      const p: Place = {
        id: f + '-' + suffix,
        kind,
        name,
        floor: f,
        x: c.x - w / 2,
        y: c.y - h / 2,
        w,
        h,
        parent,
        angle: 0,
        private: f === 'B01',
        rotation: east ? rad : 0,
        localX: gx,
        localY: gy,
        ...extra,
      }
      places.push(p)
      return p
    }
  const west = builder('west'),
    east = builder('east'),
    global = builder('global')
  const roads: Lane[] = []
  lanes.set(f, roads)
  const path: Builders['path'] = (add, points, type = 'branch', oneWay = false) => {
    const line = points.map(([x, y]) =>
      add === east
        ? toEast(x, y)
        : add === west
          ? { x: x + westOrigin.x, y: y + westOrigin.y }
          : { x, y },
    )
    for (let i = 1; i < line.length; i++)
      roads.push({
        a: line[i - 1],
        b: line[i],
        main: type === 'main',
        private: type === 'freight',
        oneWay,
      })
  }
  const b: Builders = { west, east, global, next, path }
  if (f === 'B01') basement(f, zones, b)
  else {
    publicFloor(f, b)
    if (f === 'F01' || f === 'F08') otherFloor(f, zones, b)
    else mixedFloor(f, zones, b)
  }
  partitions(f, b)
}
export const byId = new Map(places.map((p) => [p.id, p]))
const cachedFloors = new Map(floors.map((f) => [f.id, places.filter((p) => p.floor === f.id)]))
export const floorPlaces = (floor: string) => cachedFloors.get(floor) ?? []
/** Continuous perimeter runs, interrupted at real door jambs, including diagonal facades. */
export function facadeSegments(floor: string) {
  const polygon = floorOutline(floor)
  const doorways = floorPlaces(floor).filter((p) => ['entrance', 'exit', 'dock'].includes(p.kind))
  const result: [Point, Point][] = []
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % polygon.length]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const u = (b.x - a.x) / length,
      v = (b.y - a.y) / length
    const point = (d: number) => ({ x: a.x + u * d, y: a.y + v * d })
    const gaps = doorways
      .flatMap((p) => {
        const { x, y } = center(p),
          d = (x - a.x) * u + (y - a.y) * v
        const half = Math.max(p.w, p.h) / 2
        if (
          Math.abs((x - a.x) * v - (y - a.y) * u) > Math.min(p.w, p.h) / 2 + 0.6 ||
          d < half ||
          d + half > length
        )
          return []
        return [[d - half, d + half]]
      })
      .sort((p, q) => p[0] - q[0])
    let start = 0
    for (const [l, r] of gaps) {
      result.push([point(start), point(l)])
      start = r
    }
    result.push([point(start), b])
  }
  return result
}
export const publicEntrances = floorPlaces('F01')
  .filter((p) => p.kind === 'entrance' || p.kind === 'exit')
  .map((p) => p.id)
export const publicShelves = places.filter((p) => p.kind === 'shelf' && !p.private)
export const internalShelves = places.filter((p) => p.kind === 'shelf' && p.private)
export function shelfCategory(p: Place) {
  return p.design === 'reference' || p.design === 'divider' ? '学习参考' : nameOf(p.parent)
}
export const resources = places.filter((p) => p.kind === 'seat' || p.kind === 'room')
export function ancestors(id: string): string[] {
  const out: string[] = []
  while (id && id !== 'ALL') {
    out.push(id)
    id = byId.get(id)?.parent ?? ''
  }
  return [...out, 'ALL']
}
// Only actual seats with a socket count towards the zone supply summary.
const zoneSeats = new Map<string, Place[]>()
for (const seat of resources) {
  if (seat.kind !== 'seat' || !seat.power) continue
  for (const id of ancestors(seat.id)) {
    if (byId.get(id)?.kind !== 'zone') continue
    if (!zoneSeats.has(id)) zoneSeats.set(id, [])
    zoneSeats.get(id)!.push(seat)
  }
}
export const poweredSeats = (zone: string): readonly Place[] => zoneSeats.get(zone) ?? []
export const belongs = (id: string, scope: string) => ancestors(id).includes(scope)
export const visible = (id: string, internal: boolean) =>
  internal || (!id.startsWith('B01') && !byId.get(id)?.private)
export function nameOf(id: string) {
  return byId.get(id)?.name ?? floors.find((f) => f.id === id)?.name ?? (id === 'ALL' ? '全馆' : id)
}
export const isRoomDoor = (p: Place) => p.kind === 'door' && p.design !== 'staff'
export const isFixture = (p: Place) =>
  ['wall', 'window', 'column', 'partition', 'planter', 'gate'].includes(p.kind)
export const scopes = [
  'ALL',
  ...floors.map((f) => f.id),
  ...places.filter((p) => !isFixture(p)).map((p) => p.id),
]
