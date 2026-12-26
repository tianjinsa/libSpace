import {
  ancestors,
  byId,
  center,
  corners,
  levels,
  tierCapacity,
  type Place,
} from '../../../../packages/spatial'
import { effects, zoneService } from '../../../../packages/algorithms'
import {
  facility,
  facilities,
  functions,
  useOf,
  palette,
  serviceColors,
  shelfColors,
  contents,
  type Scene,
} from './model'

export const seats = [palette.free, palette.reserved, palette.busy, palette.off]
export const sockets = [serviceColors.on, serviceColors.off, serviceColors.none]
export const capacity = levels * tierCapacity

export type Gauge = { ink: string; fraction: number | null; text: string }
type Stock = { available: number; allocated: number }
type Total = Stock & { count: number; slots: number }
type ShelfSnapshot = Pick<Scene, 'floor' | 'internal'> & { state: Pick<Scene['state'], 'shelves'> }
const summaries = new WeakMap<ShelfSnapshot, Map<string, Total>>()

// The compact gauges and their inspector must count the very same stacks.
// Weight by actual books and slots, never by the number of shelf markers.
export function shelfTotals(scene: ShelfSnapshot) {
  const cached = summaries.get(scene)
  if (cached) return cached
  const zones = new Map<string, Total>()
  for (const row of scene.state.shelves) {
    const p = byId.get(row.shelf)
    if (!p || p.floor !== scene.floor || (p.private && !scene.internal)) continue
    const id = ancestors(p.id).find((id) => byId.get(id)?.kind === 'zone')
    if (!id) continue
    const t = zones.get(id) ?? { count: 0, available: 0, allocated: 0, slots: 0 }
    t.count++
    t.available += row.available
    if (!p.private) {
      t.allocated += row.allocated
      t.slots += capacity
    }
    zones.set(id, t)
  }
  summaries.set(scene, zones)
  return zones
}

/** Use the actual allocation as the inventory denominator, not shelf capacity.
 * Internal stacks have a count only, never invent a percentage for them. */
export function shelfReadings({ available, allocated }: Stock, slots: number | null) {
  const stock: Gauge = {
    ink: !available
      ? shelfColors.empty
      : slots && available < allocated / 2
        ? shelfColors.low
        : shelfColors.stocked,
    fraction: !slots ? null : allocated ? Math.min(1, available / allocated) : 0,
    text: String(available),
  }
  const ratio = slots ? Math.min(1, allocated / slots) : 0
  const space: Gauge | undefined = slots
    ? {
        ink: ratio >= 1 ? shelfColors.full : ratio >= 0.75 ? shelfColors.near : shelfColors.space,
        fraction: ratio,
        text: Math.round(100 * ratio) + '%',
      }
    : undefined
  return { stock, space }
}

// Snapshot to display data. This stage never runs on camera movement or actor ticks.
export function information(scene: Scene) {
  const has = (l: Scene['layers'][number]) => scene.layers.includes(l)
  const usage = has('座位使用'),
    power = has('供电服务'),
    inventory = has('图书库存'),
    space = has('书架容量')
  const areas = scene.objects
    .filter((p) => p.kind === 'zone' || p.kind === 'office')
    .map((p) => {
      const key = useOf(p)
      return {
        p,
        at: center(p),
        outline: corners(p),
        category: key && has('功能区域') ? functions[key] : undefined,
        open: has('开放状态') && !effects(p.id, scene.state).blocked,
        usage: [0, 0, 0, 0],
        sockets: [0, 0, 0],
        outage: power && p.kind === 'zone' && !zoneService(p.id, scene.state).supplied,
      }
    })
  const groups = new Map(areas.map((z) => [z.p.id, z]))
  const places: { p: Place; at: ReturnType<typeof center>; state: number; socket: number }[] = []
  const books: (ReturnType<typeof shelfReadings> & { p: Place; at: ReturnType<typeof center> })[] = []
  const devices: { at: ReturnType<typeof center>; p: Place; ink: string }[] = []
  for (const p of scene.objects) {
    if (p.private && !scene.internal) continue
    if ((usage || power) && (p.kind === 'seat' || p.kind === 'room')) {
      const data = contents(p, scene.state, scene.now),
        status = effects(p.id, scene.state)
      const state = status.blocked ? 3 : data.used ? 2 : data.slot ? 1 : 0
      const socket = !p.power ? 2 : status.power ? 0 : 1
      const z = groups.get(ancestors(p.id).find((id) => groups.has(id)) ?? '')
      if (z) {
        z.usage[state]++
        if (p.kind === 'seat') z.sockets[socket]++
      }
      places.push({ at: center(p), p, state, socket })
    }
    if ((inventory || space) && p.kind === 'shelf') {
      const data = contents(p, scene.state, scene.now).shelf
      if (!data) continue
      books.push({ p, at: center(p), ...shelfReadings(data, p.private ? null : capacity) })
    }
    if (has('设施环境')) {
      const k = facility(p)
      if (k) devices.push({ p, at: center(p), ink: facilities[k][0] })
    }
  }
  const totals = inventory || space ? shelfTotals(scene) : undefined
  const bookAreas = areas.flatMap(({ p, at }) => {
    const stock = totals?.get(p.id)
    return stock ? [{ p, at, ...shelfReadings(stock, stock.slots || null) }] : []
  })
  return { areas, devices, places, books, bookAreas, usage, power, space, inventory }
}
