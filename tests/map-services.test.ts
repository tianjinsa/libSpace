import { describe, expect, it } from 'vitest'
import { effects, zoneService } from '../packages/algorithms'
import { byId, floorPlaces, poweredSeats } from '../packages/spatial'
import { darkZones, isLit, lit, shelfColors } from '../apps/web/src/map/model'
import { capacity, shelfReadings, shelfTotals } from '../apps/web/src/map/information'

const id = 'F06-Z01'
const zone = byId.get(id)!
const seat = byId.get('F06-T001-S01')!
const normal = { closed: [], emergency: null, faults: [] }
const setting = (light: boolean, power: boolean) => ({
  ...normal,
  utilities: { [id]: { light, power } },
})

describe('分区照明与供电', () => {
  it('手动关灯保留插座供电，区域断电强制熄灯，复电沿用记忆开关', () => {
    const off = setting(false, true)
    expect(zoneService(id, off)).toMatchObject({ supplied: true, lit: false })
    expect(effects(seat.id, off).power).toBe(true)
    const outage = setting(true, false)
    expect(zoneService(id, outage)).toMatchObject({ light: true, lit: false, supplied: false })
    expect(effects(seat.id, outage)).toMatchObject({ power: false, blocked: false })
    const dark = darkZones(floorPlaces('F06'), outage)
    expect(dark.size).toBe(1)
    expect(isLit(zone, dark)).toBe(false)
    expect(isLit(seat, dark)).toBe(false)
    expect(isLit(byId.get('F06-Z02')!, dark)).toBe(true)
    expect(lit('#f0f4ff', false)).not.toBe('#f0f4ff')
    outage.utilities[id].power = true
    expect(zoneService(id, outage).lit).toBe(true)
    expect(lit('#f0f4ff', true)).toBe('#f0f4ff')
    expect(poweredSeats(id)).toContain(seat)
    expect(poweredSeats('F01-Z01')).toHaveLength(0)
  })

  it('插座故障只影响该席，楼层故障不被重新打开的分区供电开关覆盖', () => {
    const fault = (target: string) => ({
      ...setting(true, true),
      faults: [{ kind: '供电', target, blocking: 0 }],
    })
    expect(effects(seat.id, fault(seat.id)).power).toBe(false)
    expect(zoneService(id, fault(seat.id)).lit).toBe(true)
    expect(zoneService(id, fault('F06'))).toMatchObject({
      lit: false,
      power: true,
      supplied: false,
      fault: true,
    })
    expect(effects(seat.id, fault('F06')).power).toBe(false)
  })
})
describe('地图馆藏圆环', () => {
  it('库存按在架数除以分配数，容量按已分配格数除以实际格数', () => {
    const { stock, space } = shelfReadings({ allocated: 54, available: 27 }, capacity)
    expect(stock).toEqual({ fraction: 0.5, text: '27', ink: shelfColors.stocked })
    expect(space).toEqual({ fraction: 0.75, text: '75%', ink: shelfColors.near })
    const full = shelfReadings({ allocated: capacity, available: 4 }, capacity)
    expect(full.stock.ink).toBe(shelfColors.low)
    expect(full.space).toMatchObject({ fraction: 1, ink: shelfColors.full })
  })
  it('空架不显示满环，内部书库只有在库册数', () => {
    const empty = shelfReadings({ allocated: 0, available: 0 }, capacity)
    expect(empty.stock).toMatchObject({ fraction: 0, ink: shelfColors.empty })
    expect(empty.space?.fraction).toBe(0)
    const internal = shelfReadings({ allocated: 0, available: 32 }, null)
    expect(internal.stock).toMatchObject({ text: '32', fraction: null })
    expect(internal.space).toBeUndefined()
  })
  it('分区按总册数加权且不跨楼层合并，汇总环与点开时使用同一份统计', () => {
    const snapshot = {
      floor: 'F03',
      internal: false,
      state: {
        shelves: [
          { shelf: 'F03-BK001', available: 3, allocated: 3 },
          { shelf: 'F03-BK002', available: 6, allocated: 33 },
          { shelf: 'F05-BK001', available: 20, allocated: 20 },
        ],
      },
    }
    const totals = shelfTotals(snapshot)
    expect(shelfTotals(snapshot)).toBe(totals)
    expect(totals.size).toBe(1)
    const summary = totals.get('F03-Z01')!
    expect(summary).toEqual({ available: 9, allocated: 36, count: 2, slots: 144 })
    expect(shelfReadings(summary, summary.slots).stock.fraction).toBe(0.25)
  })
})
