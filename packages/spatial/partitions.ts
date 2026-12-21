import type { Builders, AddPlace } from './index'

// Each opening is a real gap in the collision geometry. The centres are expressed
// in the wing's own axes and line up with the corresponding paths in study/wings.
export function partitions(f: string, { west, east, global, next, path }: Builders) {
  type Opening = number | [number, number]
  function run(
    add: AddPlace,
    vertical: boolean,
    line: number,
    start: number,
    end: number,
    gates: Opening[],
    design: string,
  ) {
    const t = design === 'glazed' ? 0.64 : 0.78
    let a = start
    const piece = (b: number) => {
      if (b - a < 1.05) return
      add(
        next('PT'),
        'partition',
        design === 'glazed' ? '隔音玻璃墙' : '分区墙',
        vertical ? line - t / 2 : a,
        vertical ? a : line - t / 2,
        vertical ? t : b - a,
        vertical ? b - a : t,
        f,
        { design },
      )
    }
    for (const opening of gates) {
      const [c, w] = typeof opening === 'number' ? [opening, 6] : opening
      piece(c - w / 2)
      a = c + w / 2
    }
    piece(end)
  }
  const h = (a: AddPlace, y: number, l: number, r: number, g: Opening[] = [], style = 'solid') =>
    run(a, false, y, l, r, g, style)
  const v = (a: AddPlace, x: number, t: number, b: number, g: Opening[] = [], style = 'solid') =>
    run(a, true, x, t, b, g, style)
  // Bound the stair landings and the recessed drinking points.
  h(west, 20.36, 0.15, 15.8, [[7.8, 6.4]])
  v(west, 15.8, 0.2, 20.7)
  v(west, 28.92, 0.2, 44, [[23, 7.6]])
  h(west, 32.59, 24.32, 28.92)
  h(west, 37.93, 24.32, 28.92)
  v(east, 14.17, 0.08, 19.6, [[9.625, 6]])
  h(east, 19.36, 0.28, 14.5)
  h(east, 33.34, -11.06, 0.08, [], 'glazed')
  // The dispenser sits inside the recess and shares the washroom's flush frontage.
  h(global, 51.6, 155, 161.75)
  v(global, 161.75, 40.5, 51.6)
  h(global, 40.5, 155, 161.75)
  v(global, 161.75, 51.6, 55)
  v(global, 155.3, 51.25, 55, [], 'glazed')
  v(global, 175.57, 162.7, 177.9)
  h(global, 162.64, 175.3, 189.35, [[182.5, 6.4]])
  v(global, 189.42, 162.3, 177.14)
  if (f === 'B01') {
    // Wide openings for book carts. Packing, repair and storage face different aisles.
    h(global, 99.75, 71.5, 122.5, [
      [81.3, 8],
      [107.7, 8],
    ])
    v(global, 71.5, 56.3, 100, [62, 79])
    v(global, 122.5, 56.3, 100, [62, 79])
    h(global, 109.5, 2.35, 122.4, [7, [29, 9], 68.3, 101.3, 114.5])
    h(global, 152.2, 2.35, 122.4, [7, 68.3, 101.3, 114.5])
    v(global, 58.92, 109.5, 152.2, [[134, 9]])
    v(global, 122.4, 109.5, 152.2, [114, 131, 149])
    h(global, 68.55, 133.8, 189.2)
    h(global, 99.67, 133.8, 189.2, [[164, 9]])
    for (const x of [133.8, 189.2]) v(global, x, 68.5, 99.7, [[87.6, 8]])
    h(global, 109.5, 133.5, 189, [
      [147.9, 8],
      [174.3, 8],
    ])
    h(global, 152.55, 133.5, 189, [
      [147.9, 8],
      [174.3, 8],
    ])
    v(global, 199.5, 22.6, 58.5, [
      [29, 9],
      [47, 9],
    ])
    h(global, 58.5, 199.2, 268.7, [
      [214.9, 9],
      [247.9, 9],
    ])
    h(global, 68.65, 199.5, 268.7, [
      [214.9, 9],
      [247.9, 9],
    ])
    h(global, 99.65, 199.5, 268.7, [
      [214.9, 9],
      [247.9, 9],
    ])
    v(global, 199.5, 68.65, 99.65, [74, 94])
    v(global, 199.45, 110.4, 152, [[129, 8]])
    h(global, 110.4, 199.45, 227.6)
    h(global, 152, 199.45, 227.6, [213])
    return
  }
  if (f === 'F01') {
    h(west, 43.75, 60.2, 107.2, [[91.5, 10]], 'glazed')
    v(west, 107.2, 0.6, 44, [29], 'glazed')
    h(west, 53.28, 0.12, 106.4, [[14.5, 9], 26, 38, [65, 13], 98], 'glazed')
    v(west, 30.22, 53.4, 97.55, [[77, 9]])
    h(west, 97.55, 0.15, 106.4, [26, [65, 13], 98], 'glazed')
    v(west, 106.41, 53.3, 97.55, [[76, 12]], 'glazed')
    h(east, 68, 12.6, 89.75, [[17, 8], [50, 12], [74, 6], 81], 'glazed')
    v(east, 12.6, 67.65, 107.1, [88, 109])
    return
  }
  if (f === 'F08') {
    // Extend the shared party walls into the library facade and rear reading galleries.
    v(west, 106.4, 0.4, 23, [[19, 5.5]], 'glazed')
    v(west, 106.4, 74.6, 97.65, [79], 'glazed')
    h(west, 97.65, 0.2, 106.7, [[27, 8], 39.3, 64.3, 89.3, 102.5], 'glazed')
    v(west, 22, 71.6, 78.65, [[77, 4]])
    v(
      east,
      19.44,
      0.32,
      32.5,
      [
        [9, 6],
        [29, 5.6],
      ],
      'glazed',
    )
    v(east, 19.44, 92, 121.65, [97, 119], 'glazed')
    return
  }
  // Full return across the rear of the reading bar, tied to the columns and
  // the end facade. No study desk may face the open lift concourse.
  h(east, 133.02, 18.7, 89.88)
  const quiet = f === 'F06' || f === 'F07'
  const finish = quiet ? 'solid' : 'glazed'
  h(
    west,
    43.6,
    29,
    107.2,
    [
      [39, 7],
      [64, 7],
      [92, 7],
    ],
    finish,
  )
  v(west, 107.1, 0.65, 43.95, [[9.8, 6], 40.5], 'glazed')
  const gaps: Opening[] = [8.65, 22, 34.8, 73.6, 89.65, 103]
  h(west, 53.25, 0.2, 106.78, gaps, finish)
  h(west, 97.55, 0.2, 106.78, gaps, 'glazed')
  for (const x of [30.2, 78.1]) v(west, x, 53.25, 97.55, [[75.9, 7]], finish)
  v(west, 106.68, 63.6, 97.55, [[75.9, 7]], 'glazed')
  // East reading rooms. The middle transverse door lines stay open between the rows.
  h(
    east,
    56.06,
    18.86,
    89.8,
    [
      [24, 6.6],
      [49.6, 7.2],
      [70, 6.6],
    ],
    finish,
  )
  h(
    east,
    68,
    11.2,
    89.8,
    [
      [17, 6],
      [37, 6],
      [57, 6],
      [77, 6],
    ],
    finish,
  )
  v(east, 15.45, 19.4, 56.1, [26.55, 47.5], finish)
  v(east, 11.17, 67.6, 106.9, [87.25, 104.75], 'glazed')
  // Separate collection-only bays from the reading desks while leaving chair backs clear.
  if (['F03', 'F04', 'F05'].includes(f)) {
    v(
      east,
      35.46,
      11.6,
      56.06,
      [
        [24.8, 5.4],
        [40.15, 5.4],
      ],
      'glazed',
    )
    const u = f === 'F05' ? 55.46 : 58.54
    v(
      east,
      u,
      68,
      121.5,
      [
        [87.25, 5.6],
        [104.75, 5.6],
      ],
      'glazed',
    )
  }
  // A continuous inner aisle behind the new gallery walls.
  for (const y of [55.48, 94.6])
    path(west, [
      [2, y],
      [103, y],
    ])
}
