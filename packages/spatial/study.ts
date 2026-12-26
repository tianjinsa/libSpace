import { westCore, westLiftX } from './structure'
import { salon } from './salon'
import { stackSize, type AddPlace, type Builders, type Place } from './index'

export const deskStyles = {
  sofa: '临窗沙发席',
  stall: '独立隔板席',
  lamp: '书灯长台',
  bar: '沿窗阅读席',
  wallBar: '靠墙阅读席',
  outlet: '插座研读席',
  stack: '书架旁研读席',
  pair: '双人阅览席',
}
type Style = keyof typeof deskStyles
const three = (n: number) => String(n).padStart(3, '0')

// 0.30 m per unit. Keep a single 63 cm module for every chair and outlet,
// irrespective of the number of seats, the orientation or the furniture style.
export const readingPitch = 2.1
export function readingDesk(
  add: AddPlace,
  z: Place,
  number: number,
  x: number,
  y: number,
  count: number,
  style: Style,
  direction = 0,
  power = true,
) {
  const pitch = readingPitch
  const code = 'T' + three(number)
  const vertical = direction === 90 || direction === 270,
    double = style === 'lamp'
  const n = double ? count / 2 : count
  const length = n * pitch,
    depth = double ? 3.6 : 2.05
  const w = vertical ? depth : length,
    h = vertical ? length : depth
  const desk = add(code, 'desk', deskStyles[style] + ' · ' + code, x - w / 2, y - h / 2, w, h, z.id, {
    power,
    angle: direction,
    design: style,
    capacity: count,
  })
  // A desk in the stacks has a continuous acoustic backing on its reading
  // edge. Keep the service aisle on the other side of that wall clear.
  const perimeter = z.rotation && (x === 86.4 || x === 12.8)
  if (vertical && !perimeter) {
    const front = direction === 90 ? -1 : 1
    const t = 0.28
    add(
      'AW' + three(number),
      'partition',
      '阅览隔音墙',
      x + front * (w / 2 + t / 2) - t / 2,
      y - h / 2,
      t,
      h,
      desk.id,
      { design: 'reading' },
    )
  }
  for (let i = 0; i < count; i++) {
    const off = ((i % n) + 0.5 - n / 2) * pitch
    const dir = double && i < n ? -1 : direction === 180 || direction === 270 ? -1 : 1
    const sx = vertical ? x + dir * (depth / 2 + 0.94) : x + off
    const sy = vertical ? y + off : y + dir * (depth / 2 + 0.94)
    const id = code + '-S' + String(i + 1).padStart(2, '0'),
      sw = vertical ? 1.38 : 1.58,
      sh = vertical ? 1.58 : 1.38
    add(id, 'seat', deskStyles[style] + ' ' + id, sx - sw / 2, sy - sh / 2, sw, sh, desk.id, {
      power,
      capacity: 1,
      angle: vertical ? (dir === 1 ? 90 : 270) : dir === 1 ? 0 : 180,
      design: style,
    })
  }
}

export function mixedFloor(f: string, names: string[], b: Builders) {
  const { west, east, path } = b
  const open = f === 'F02',
    high = f === 'F07',
    quiet = high || f === 'F06',
    thematic = !quiet && !open
  const zone = (
    a: AddPlace,
    n: number,
    x: number,
    y: number,
    w: number,
    h: number,
    title = names[n - 1],
    design = 'study',
    power = true,
  ) => a('Z' + String(n).padStart(2, '0'), 'zone', title, x, y, w, h, f, { design, power })
  const nw = zone(west, 1, 31.8, 10.6, 74.8, 30.8)
  const ne = zone(east, 2, 17.4, 10.6, 71, 45)
  const sw = zone(west, 3, 28.2, 54.2, 51.2, 42)
  const se = zone(east, 4, 11.4, 68.8, 77, 54.6)
  const westSide = zone(
    west,
    5,
    1.15,
    54.2,
    26.6,
    42,
    open ? '报刊与新刊' : thematic ? '本层期刊' : '静音参考',
    'stacks',
  )
  const bookEnd = zone(west, 13, 79.7, 54.2, 26.9, 42, thematic ? '专题参考' : '书间阅览')
  // Preserve legacy addresses even when a work bay changes shape. Subsequent additions use BK2xx.
  let extension = 200
  const sequence = (first: number, n: number) => Array.from({ length: n }, (_, i) => first + i)
  const old = thematic ? [] : [...sequence(1, open ? 18 : 10), ...sequence(105, open ? 8 : 18)]
  const genres: Record<string, number[]> = {
    [nw.id]: sequence(1, 6),
    [ne.id]: [...sequence(7, 6), ...sequence(25, 6), 37, 38],
    [sw.id]: sequence(13, 6),
    [se.id]: [...sequence(19, 6), ...sequence(31, 6), 39, 40],
  }
  const shelf = (add: AddPlace, z: Place, x: number, y: number) => {
    const code = (thematic ? genres[z.id] : old)?.shift() ?? extension++
    const category = thematic && !!genres[z.id] ? z.name : '学习参考'
    add(
      'BK' + three(code),
      'shelf',
      category + '书架 ' + three(code),
      x - stackSize.w / 2,
      y,
      stackSize.w,
      stackSize.h,
      z.id,
      {
        angle: 90,
        capacity: 72,
        design:
          thematic && code >= 37 && code <= 40
            ? 'reserve'
            : category === '学习参考'
              ? code >= 100 && code < 200
                ? 'divider'
                : 'reference'
              : 'stacks',
      },
    )
  }
  // One bay = two lecterns with a six-tier stack at their centre, or three parallel runs.
  // All service lanes lead to actual cross-aisles. Seats are always reached from the back.
  function bay(
    add: AddPlace,
    z: Place,
    x: number,
    rows: number[],
    cross: number[],
    ids: number[],
    size: number,
    style: Style,
    stackOnly = false,
  ) {
    const edge = (u: number) =>
      path(add, [
        [x + u, cross[0]],
        [x + u, cross.at(-1)!],
      ])
    edge(0)
    edge(20)
    if (stackOnly) {
      edge(6.65)
      edge(13.35)
      for (const dx of [3.35, 10, 16.65]) for (const y of rows) shelf(add, z, x + dx, y - 5.5)
      return
    }
    edge(7.4)
    edge(12.6)
    for (const [i, y] of rows.entries()) {
      shelf(add, z, x + 10, y - 5.5)
      for (let j = 0; j < 2; j++) {
        const code = ids[j * rows.length + i]
        if (code) {
          const half =
            quiet &&
            (high
              ? [3, 4, 7, 9, 13, 14, 15, 32, 33, 34, 36, 37, 44, 46, 102, 103]
              : [4, 6, 9, 11, 14, 17, 18, 32, 34, 38, 41, 42, 43, 44, 102]
            ).includes(code)
          // A six-seat run leaves both cross-aisles clear in the east wing.
          const seats = add === east ? Math.min(size, 6) : half ? 4 : size
          readingDesk(
            add,
            z,
            code,
            x + (j ? 15 : 5),
            y,
            seats,
            style,
            j ? 90 : 270,
            (!open || z !== westSide) && (!quiet || z !== bookEnd),
          )
        }
      }
    }
  }
  function windowRow(
    a: AddPlace,
    id: number,
    title: string,
    x: number,
    width: number,
    y: number,
    reverse: boolean,
    ids: number[],
  ) {
    const z = zone(a, id, x, reverse ? 123.15 : 1, width, 9.4, title, 'window')
    for (const [i, n] of ids.entries()) {
      const cx = x + (width * (i + 0.5)) / ids.length
      if (n) readingDesk(a, z, n, cx, y, 5, reverse ? 'wallBar' : 'bar', reverse ? 180 : 0)
      else
        a(b.next('SO'), 'lounge', '临窗双人软座', cx - 3.8, y - (reverse ? 2.4 : 1.75), 7.6, 3.5, z.id, {
          angle: reverse ? 180 : 0,
        })
    }
  }
  const w = high ? 52 : 54
  windowRow(
    west,
    9,
    '西翼北窗',
    32,
    74,
    4,
    false,
    quiet ? [w + 4, w + 5, 0, 0, 108, 109] : open ? [113, 0, 115, 116, 25, 118] : [0, 0, 1, 2, 0, 0],
  )
  windowRow(
    east,
    10,
    '东翼北窗',
    18,
    70,
    4,
    false,
    quiet ? [w + 8, w + 9, w + 10, w + 11, 0, 0] : open ? [120, 0, 0, 0, 124, 125] : [0, 0, 7, 8, 0, 0],
  )
  windowRow(
    east,
    11,
    '东翼靠墙阅读廊',
    18,
    70,
    131.3,
    true,
    quiet
      ? [w + 12, w + 13, w + 14, w + 15, 0, 0]
      : open
        ? [133, 0, 0, 136, 0, 138]
        : [0, 0, 13, 14, 0, 0],
  )
  // Meet the actual through aisle. A parallel stub here would force a trip
  // to the north window and back when approaching the first stacks.
  const firstAisle = 32
  for (const y of [9.8, 40.5])
    path(west, [
      [firstAisle, y],
      [105.2, y],
    ])
  path(west, [
    [westLiftX, westCore.cross],
    [firstAisle, westCore.cross],
  ])
  for (let i = 0; i < 3; i++) {
    const stacks = thematic && i !== Number(f.slice(-1)) % 3
    const x = firstAisle + 20 * i
    if (stacks) {
      for (const dx of [0, 6.65, 13.35, 20])
        path(west, [
          [x + dx, 9.8],
          [x + dx, 48.5],
        ])
      for (const dx of [3.35, 10, 16.65]) for (const y of [13, 26]) shelf(west, nw, x + dx, y)
    } else {
      for (const dx of [0, 7.4, 12.6, 20])
        path(west, [
          [x + dx, 9.8],
          [x + dx, 48.5],
        ])
      for (const y of [13, 26]) shelf(west, nw, x + 10, y)
      for (let j = 0; j < 2; j++)
        readingDesk(
          west,
          nw,
          (thematic ? 19 : 1) + 2 * i + j,
          x + (j ? 15 : 5),
          25,
          quiet && i !== 1 ? 8 : 6,
          quiet ? 'stall' : 'stack',
          j ? 90 : 270,
        )
    }
  }
  for (const x of [95.3, 101.9]) for (const y of [13, 26]) shelf(west, nw, x, y)
  for (const x of [98.6, 105.2])
    path(west, [
      [x, 9.8],
      [x, 48.5],
    ])
  // West reading gallery. Three lamp spines and tall stacks in place of solid partitions.
  const leftIds = quiet ? [7, 8, 9, 100] : open ? [7, 8, 9, 10] : [25, 26, 27, 28]
  const rightIds = quiet ? [40, 41, 42, 43] : open ? [20, 21, 22, 23] : [29, 30, 31, 32]
  for (const y of [55.7, 75.9, 96])
    for (const x of [2, 83])
      path(west, [
        [x, y],
        [x + 20, y],
      ])
  bay(
    west,
    westSide,
    2,
    [65.8, 86],
    [48.5, 103],
    leftIds,
    quiet ? 8 : 6,
    open ? 'pair' : 'stall',
    thematic,
  )
  bay(west, bookEnd, 83, [65.8, 86], [48.5, 103], rightIds, quiet ? 8 : 6, 'stack', thematic)
  for (const x of [25.3, 31.9, 76.5]) {
    for (const y of [58.6, 70.8, 83]) shelf(west, sw, x, y)
  }
  for (const x of [22, 28.6, 34.8, 73.6, 79.8])
    path(west, [
      [x, 48.5],
      [x, 103],
    ])
  const lampIds = quiet
    ? [19, 20, 21, 22, 23, 25, 26, high ? 28 : 29, high ? 27 : 30]
    : open
      ? [12, 13, 14, 15, 16, 17, 18, 19, 109]
      : sequence(33, 9)
  for (const [i, y] of [63, 75, 87].entries()) {
    if (thematic && i !== 1) {
      for (let j = 0; j < 5; j++) {
        const x = 40.9 + j * 6.6
        shelf(west, sw, x, y - 5.5)
        path(west, [
          [x - 3.3, y - 8.5],
          [x - 3.3, y + 8.5],
        ])
      }
      path(west, [
        [70.6, y - 8.5],
        [70.6, y + 8.5],
      ])
      continue
    }
    for (let j = 0; j < 3; j++) readingDesk(west, sw, lampIds[i * 3 + j], 42.2 + j * 12, y, 8, 'lamp')
  }
  for (const y of thematic ? [55.3, 70, 80, 94.7] : [57.4, 69, 81, 93])
    path(west, [
      [34.8, y],
      [73.6, y],
    ])
  // The diagonal wing has its own axes. Paths are transformed along with the furniture.
  for (const y of [9.6, 24.8, 40.15, 62, 70, 87.25, 104.75, 123.2])
    path(east, [
      [17, y],
      [87, y],
    ])
  // The reading counter backs onto the structural spine of the south gallery.
  path(east, [
    [17, 123.2],
    [17, 126.12],
    [87, 126.12],
    [87, 123.2],
  ])
  const north = quiet
    ? [10, 11, 12, 13, 14, 15, 16, 17, 18, 101, 44, 45]
    : open
      ? [26, 27, 28, 29, 30, 31, 32, 33, 34, 103, 104, 105]
      : sequence(42, 12)
  const south = quiet
    ? [31, 32, 33, 34, 35, 36, 37, 38, 39, 102, 103, 104]
    : open
      ? [35, 36, 37, 38, 39, 40, 41, 42, 43, 100, 101, 102]
      : sequence(54, 12)
  for (let i = 0; i < 3; i++) {
    const x = 17 + 20 * i
    bay(
      east,
      ne,
      x,
      [17.15, 47.85],
      [9.6, 62],
      north.slice(i * 4, i * 4 + 4),
      quiet ? 8 : open ? 4 : 6,
      high ? 'stall' : open ? 'pair' : 'outlet',
      (thematic && i !== 1) || (open && i === 2),
    )
    bay(
      east,
      se,
      x,
      [78.5, 113.5],
      [62, 123.2],
      south.slice(i * 4, i * 4 + 4),
      high ? 8 : 6,
      'stack',
      thematic && i !== Number(f.slice(-1)) % 3,
    )
  }
  if (quiet) {
    for (const [i, y] of [17.15, 47.85, 78.5, 113.5].entries()) {
      readingDesk(east, i < 2 ? ne : se, 46 + i, 86.4, y, 6, 'stack', 270)
      shelf(east, i < 2 ? ne : se, 80, y - 5.5)
    }
    path(east, [
      [82.45, 9.6],
      [82.45, 123.2],
    ])
    for (const [i, y] of [78.4, 96.05].entries())
      readingDesk(east, se, high ? 50 + i : i ? 52 : 50, 12.8, y, high ? 6 : 4, 'stall', 90)
    path(east, [
      [17, 62],
      [17, 123.2],
    ])
  } else {
    for (const x of [80.3, 86.9]) {
      for (const y of [15, 38]) shelf(east, ne, x, y)
      for (const y of [74, 88, 102]) shelf(east, se, x, y)
    }
    for (const x of [83.6, 89])
      path(east, [
        [x, 9.6],
        [x, 123.2],
      ])
  }
  // The inserted middle run uses a separate address range to preserve every previous book and desk.
  extension = 300
  for (const [k, z] of [ne, se].entries()) {
    const y = k ? 96 : 32.45
    for (let i = 0; i < 3; i++) {
      const x = 17 + 20 * i
      const dense = k
        ? thematic && i !== Number(f.slice(-1)) % 3
        : (thematic && i !== 1) || (open && i === 2)
      shelf(east, z, x + 10, y - 5.5)
      if (dense) for (const dx of [3.35, 16.65]) shelf(east, z, x + dx, y - 5.5)
      else
        for (let j = 0; j < 2; j++)
          readingDesk(
            east,
            z,
            300 + k * 6 + i * 2 + j,
            x + (j ? 15 : 5),
            y,
            6,
            high ? 'stall' : 'stack',
            j ? 90 : 270,
          )
    }
  }
  const gallery = zone(west, 14, 36.5, 107.7, 81.65, 12.1, '南窗阅览廊', 'gallery', !open)
  salon(b, gallery, gallery, quiet ? sequence(w, 4) : open ? sequence(126, 4) : sequence(66, 4))
}
