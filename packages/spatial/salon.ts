import { stackSize, type AddPlace, type Builders, type Place } from './index'

// Two small conversation groups on each side of the concourse. Keep old resource
// addresses for repairs and booking history while removing them from reservable seats.
export function courtLounges(f: string, { global, next, path }: Builders) {
  const former: Record<string, string[]> = {
    F02: ['T108', 'T111', 'T112'],
    F06: ['T116', 'T120', 'T110'],
    F07: ['T029', 'T122', 'T110'],
  }
  const codes = former[f]
  const paired = !codes && f !== 'F01' ? [next('SO'), next('SO')] : []
  for (const side of [0, 1]) {
    const x = side ? 138.65 : 116.65,
      start = side ? 129.5 : 126.6
    const z = global(
      'Z0' + (side + 7),
      'zone',
      side ? '庭畔东休息区' : '庭畔西休息区',
      x - 5.8,
      start - 0.75,
      11.6,
      26.5,
      f,
      { design: 'salon' },
    )
    for (let pair = 0; pair < 2; pair++) {
      const y = start + pair * 12.7
      const parent = codes ? codes[side ? pair + 1 : 0] : undefined
      const table =
        parent && (side || !pair) ? parent : paired[side] && !pair ? paired[side] : next('CT')
      global(table, 'lounge', '庭畔茶几', x - 1.92, y + 5.14, 3.84, 1.48, z.id, { design: 'tea' })
      for (const row of [0, 1]) {
        const pos = y + row * 9.1
        for (const half of [0, 1]) {
          const n = (side ? 0 : pair * 4) + row * 2 + half + 1
          const key = parent ? parent + '-S0' + n : next('RS')
          global(
            key,
            'lounge',
            '庭畔双人沙发',
            x + (half - 1) * 3.32,
            pos,
            3.32,
            2.72,
            f + '-' + (parent ?? table),
            {
              angle: row ? 180 : 0,
              design: half ? 'soft-right' : 'soft-left',
            },
          )
        }
        const approach = pos + (row ? -1.16 : 3.88)
        path(global, [
          [128, approach],
          [x + (side ? 1.66 : -1.66), approach],
        ])
      }
    }
    if (side && f !== 'F01') {
      const historic = codes && f !== 'F02'
      const table = global(next('CT'), 'lounge', '单椅边几', 147.62, 142.03, 2.08, 1.68, z.id, {
        design: 'tea',
      })
      for (const seat of [0, 1]) {
        global(
          seat && historic ? 'T110-S05' : next('RS'),
          'lounge',
          '庭畔单人沙发',
          146.95,
          seat ? 146.1 : 136.65,
          3.42,
          3,
          seat && historic ? f + '-T110' : table.id,
          { design: 'armchair', angle: seat ? 180 : 0 },
        )
      }
      path(global, [
        [145.22, 140.82],
        [145.22, 159],
      ])
      for (const y of [140.82, 144.86])
        path(global, [
          [145.22, y],
          [148.66, y],
        ])
    }
  }
}

// Separate number range keeps existing catalogue and shelf addresses intact.
export function divider(add: AddPlace, number: number, x: number, y: number, parent: string) {
  const id = 'BK' + String(number).padStart(3, '0')
  return add(id, 'shelf', '分隔书架 ' + number, x, y, stackSize.w, stackSize.h, parent, {
    capacity: 72,
    angle: 90,
    design: 'divider',
  })
}

/** One four-place table between each pair of stacks. The windows are on the south edge,
 * with one continuous cross-aisle on the interior side of the reading bays. */
export function salon({ west, next, path }: Builders, left: Place, right = left, desks?: number[]) {
  const shelfX = 36.8,
    width = stackSize.w,
    step = 19.6,
    top = 109.9,
    pitch = 3.45
  path(west, [
    [34.45, 103],
    [34.45, 118],
  ])
  west('C11', 'aisle', '西侧过道', 32.55, 106.8, 3.8, 12.9, left.floor, { design: 'side' })
  for (let i = 0; i <= 4; i++)
    divider(west, 100 + i, shelfX + i * step, 108.2, i < 2 ? left.id : right.id)
  for (let i = 0; i < 4; i++) {
    const z = i < 2 ? left : right,
      cx = shelfX + width / 2 + step * (i + 0.5)
    for (const sign of [-1, 1]) {
      const access = cx + sign * 7.15
      path(west, [
        [access, 103],
        [access, 118.7],
        [cx + sign * 4.17, 118.7],
      ])
    }
    path(west, [
      [cx, 103],
      [cx, 108],
    ])
    const number = desks?.[i]
    const code = number ? 'T' + String(number).padStart(3, '0') : next('SO')
    const desk = west(
      code,
      number ? 'desk' : 'lounge',
      number ? '临窗沙发长桌 · ' + code : '窗边长桌',
      cx - 2.06,
      top - 0.15,
      4.12,
      2 * pitch + 0.3,
      z.id,
      { design: 'alcove', angle: 90, capacity: 4, power: z.power },
    )
    for (const sign of [-1, 1])
      for (let j = 0; j < 2; j++) {
        const id = number ? code + '-S0' + (1 + j + (sign === 1 ? 2 : 0)) : next('SO')
        west(
          id,
          number ? 'seat' : 'lounge',
          number ? '临窗沙发席 ' + id : '临窗沙发',
          cx + sign * 4.17 - 1.62,
          top + j * pitch,
          3.24,
          pitch,
          desk.id,
          { design: 'sofa', capacity: 1, power: z.power, angle: sign === 1 ? 90 : 270 },
        )
      }
  }
}
