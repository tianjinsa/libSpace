import { freightBay, inset } from './structure'
import { enclosed } from './building'
import { salon } from './salon'
import { stackSize, type AddPlace, type Builders, type Place } from './index'

export function otherFloor(f: string, names: string[], b: Builders) {
  const { west, east, path, next } = b
  function zone(
    a: AddPlace,
    n: number,
    x: number,
    y: number,
    w: number,
    h: number,
    title = names[n - 1],
    design = 'rooms',
  ) {
    return a('Z' + String(n).padStart(2, '0'), 'zone', title, x, y, w, h, f, { design })
  }
  let extension = 200
  function stack(a: AddPlace, z: Place, x: number, y: number, number = extension++) {
    const id = 'BK' + String(number).padStart(3, '0')
    a(
      id,
      'shelf',
      (number < 200 ? '新书展示' : '学习参考') + '书架 ' + id.slice(-3),
      x - stackSize.w / 2,
      y,
      stackSize.w,
      stackSize.h,
      z.id,
      {
        angle: 90,
        capacity: 72,
        design: number < 200 ? 'stacks' : 'reference',
      },
    )
  }
  const lounge = (add: AddPlace, z: Place, x: number, y: number, w = 9, angle = 180) =>
    add(next('SO'), 'lounge', '双人阅览沙发', x + (w - 6.8) / 2, y, 6.8, 3.3, z.id, { angle })
  function row(add: AddPlace, z: Place, x: number, y: number, n: number, start: number, end: number) {
    for (let i = 0; i < n; i++) stack(add, z, x + 6.6 * i, y)
    for (let i = 0; i <= n; i++)
      path(add, [
        [x + 6.6 * i - 3.3, start],
        [x + 6.6 * i - 3.3, end],
      ])
  }
  const lobby = f === 'F01'
  const nw = zone(
    west,
    1,
    lobby ? freightBay.east + inset : 31.5,
    2,
    lobby ? 45 : 75,
    40,
    undefined,
    lobby ? 'stacks' : 'rooms',
  )
  const ne = zone(east, 2, 18, 3, 70.5, 52)
  const sw = zone(west, 3, 30.4, 54.6, 76.6, 41.6, undefined, lobby ? 'stacks' : 'rooms')
  const se = zone(east, 4, 13, 69.5, 75, 60.5, undefined, lobby ? 'stacks' : 'rooms')
  const end = zone(west, 5, 1.5, 54.6, 27.8, 41.6, lobby ? '无障碍服务' : '无障碍研讨', 'rooms')
  if (lobby) {
    for (let i = 0; i < 6; i++) stack(west, nw, 67 + 6.6 * i, 11, i + 1)
    for (let i = 0; i <= 6; i++)
      path(west, [
        [63.7 + 6.6 * i, 8],
        [63.7 + 6.6 * i, 27],
      ])
    path(west, [
      [63.7, 27],
      [103.3, 27],
    ])
    path(west, [
      [91.5, 27],
      [91.5, 48.5],
    ])
    west('K02', 'kiosk', '自助借还终端', 96, 32, 7, 6, nw.id)
    path(west, [
      [91.5, 34],
      [94.7, 34],
    ])
    for (const x of [66, 79]) west(next('BTH'), 'booth', '新书试读卡座', x, 31, 8, 8, nw.id)
    path(west, [
      [70, 27],
      [70, 29.6],
    ])
    path(west, [
      [83, 27],
      [83, 29.6],
    ])
    const offices = [
      '馆长办公室',
      '读者服务部办公室',
      '资源建设部',
      '信息技术部',
      '综合办公室',
      '学科服务部',
    ]
    const officeWidth = (90 - inset - 18.95) / 3
    // The external window bench spans the structural columns behind the offices.
    east('WS03', 'partition', '办公窗台', 18.95, inset, 3 * officeWidth, 2.3 - inset, f, {
      design: 'sill',
    })
    for (let i = 0; i < 6; i++)
      enclosed(
        b,
        east,
        ne.id,
        'OF00' + (i + 1),
        offices[i],
        18.95 + (i % 3) * officeWidth,
        i < 3 ? 2.3 : 32.5,
        officeWidth,
        i < 3 ? 21.7 : 22.5,
        i < 3,
        0,
        i % 3 !== 0,
      )
    east('C16', 'aisle', '办公内廊', 17, 24, 73 - inset, 8.5, f, { design: 'main' })
    path(
      east,
      [
        [17, 28.25],
        [86, 28.25],
      ],
      'main',
    )
    path(east, [
      [87.4, 28.25],
      [87.4, 62],
    ])
    path(east, [
      [86, 28.25],
      [87.4, 28.25],
    ])
    west('SV001', 'counter', '咨询服务台', 47, 66, 36, 6.3, sw.id)
    path(west, [
      [65, 48.5],
      [65, 63],
    ])
    // Conversation islands have their own cross-aisles, separated from the
    // queue in front of each service desk and from the pickup lockers.
    function waiting(
      a: AddPlace,
      z: Place,
      xs: number[],
      top: number,
      from: number,
      to: number,
      legacyCount: number,
    ) {
      for (const y of [top + 4.43, top + 8.37])
        path(a, [
          [from, y],
          [to, y],
        ])
      for (const [i, x] of xs.entries()) {
        const table = a(next('QT'), 'lounge', '等候区茶几', x - 1.92, top + 5.64, 3.84, 1.52, z.id, {
          design: 'waiting-tea',
        })
        for (const j of [0, 1]) {
          const id = j === 0 && i < legacyCount ? next('SO') : next('QS')
          a(id, 'lounge', '等候区双人沙发', x - 3.4, top + 9.55 * j, 6.8, 3.25, table.id, {
            angle: j ? 180 : 0,
            design: 'waiting-sofa',
          })
        }
        if (i < xs.length - 1) {
          const middle = (x + xs[i + 1]) / 2
          path(a, [
            [middle, top - 2.55],
            [middle, top + 15.35],
          ])
        }
      }
    }
    waiting(west, sw, [42.6, 59.4, 76.2, 93], 80.55, 38, 98, 4)
    path(west, [
      [38, 48.5],
      [38, 78],
      [98, 78],
      [98, 48.5],
    ])
    west('K03', 'kiosk', '办证及查询', 94, 67, 7, 6, sw.id)
    west('SV003', 'counter', '综合服务台', 6, 64, 17, 6, end.id)
    waiting(west, end, [7.55, 19.7], 80.55, 3.1, 26, 1)
    path(west, [
      [3.1, 77],
      [3.1, 95.9],
    ])
    path(west, [
      [3.1, 77],
      [14.5, 77],
    ])
    path(west, [
      [14.5, 48.5],
      [14.5, 62.7],
    ])
    path(west, [
      [26, 48.5],
      [26, 103],
    ])
    path(west, [
      [14.5, 77],
      [38, 77],
    ])
    east('SV002', 'counter', '图书领取台', 33, 84, 34, 6, se.id)
    for (let j = 0; j < 5; j++)
      east(next('CAB'), 'locker', '预约取书柜', 16 + j * 14.2, 119, 11, 7, se.id)
    waiting(east, se, [24, 40.6, 57.2, 73.8], 96.55, 17, 81, 3)
    path(east, [
      [50, 62],
      [50, 80],
    ])
    path(east, [
      [17, 62],
      [17, 114],
      [81, 114],
      [81, 62],
    ])
    path(east, [
      [17, 94],
      [81, 94],
    ])
    path(east, [
      [17, 111.9],
      [81, 111.9],
    ])
    for (const x of [71, 77]) stack(east, se, x, 77)
    path(east, [
      [74, 62],
      [74, 94],
    ])
    path(east, [
      [69, 62],
      [69, 94],
    ])
    path(east, [
      [14.5, 62],
      [14.5, 114],
    ])
  } else {
    // Contiguous rooms form two walls of each gallery. Doors face the common spine.
    function bank(
      add: AddPlace,
      z: Place,
      ids: number[],
      caps: number[],
      x: number,
      y: number,
      width: number,
      depth: number,
      bottom: boolean,
      title: string,
    ) {
      for (const [i, n] of ids.entries()) {
        const cx = x + width * (i + 0.5),
          front = bottom ? y + depth : y
        enclosed(
          b,
          add,
          z.id,
          'MR' + String(n).padStart(3, '0'),
          title + ' ' + (i + 1),
          x + i * width,
          y,
          width,
          depth,
          bottom,
          caps[i],
          i > 0,
        )
        path(add, [
          [cx, front + (bottom ? 1.3 : -1.3)],
          [cx, add === west ? 48.5 : 62],
        ])
      }
    }
    bank(west, nw, [1, 2, 9, 12, 13], [4, 6, 8, 6, 4], 31.8, 23, 15, 19, true, '研讨室')
    bank(west, sw, [5, 6, 10, 14, 15], [4, 6, 10, 6, 4], 31.8, 55.6, 15, 19, false, '协作室')
    enclosed(b, west, end.id, 'MR011', '无障碍研讨室', inset, 55.6, 22.25 - inset, 16, false, 4)
    path(west, [
      [11.25, 48.5],
      [11.25, 54.3],
    ])
    path(west, [
      [30.4, 48.5],
      [30.4, 19],
      [104.5, 19],
      [104.5, 48.5],
    ])
    for (const x of [54, 79])
      path(west, [
        [x, 19],
        [x, 48.5],
      ])
    for (const x of [36, 61, 86]) row(west, nw, x, 5, 3, 3, 19)
    path(west, [
      [27, 48.5],
      [27, 79],
      [104.5, 79],
      [104.5, 48.5],
    ])
    path(west, [
      [54, 48.5],
      [54, 79],
    ])
    path(west, [
      [79, 48.5],
      [79, 79],
    ])
    for (const x of [36, 61, 86]) row(west, sw, x, 82, 3, 79, 103)
    bank(east, ne, [3, 16, 4, 17], [8, 6, 10, 8], 19, 32.5, (71 - inset) / 4, 22, true, '多媒体室')
    bank(east, se, [7, 18, 8, 19], [8, 6, 12, 8], 19, 70, (71 - inset) / 4, 22, false, '学术讨论室')
    path(east, [
      [17, 29],
      [86, 29],
      [86, 62],
    ])
    path(east, [
      [51, 29],
      [51, 62],
    ])
    path(east, [
      [17, 62],
      [17, 97],
      [86, 97],
      [86, 62],
    ])
    path(east, [
      [51, 62],
      [51, 97],
    ])
    for (const x of [22, 59]) {
      row(east, ne, x, 12, 3, 9, 29)
      row(east, se, x, 102, 3, 97, 119)
      // Face one another across the short side aisle, keeping the access side open.
      for (const y of [10.5, 21]) lounge(east, ne, x + 18, y, 9, y === 21 ? 180 : 0)
      for (const y of [102, 112.5]) lounge(east, se, x + 18, y, 9, y === 102 ? 0 : 180)
      path(east, [
        [x + 23, 7],
        [x + 23, 29],
      ])
      path(east, [
        [x + 15, 7],
        [x + 15, 29],
      ])
      path(east, [
        [x + 15, 97],
        [x + 15, 119],
      ])
      path(east, [
        [x + 23, 97],
        [x + 23, 119],
      ])
      for (const y of [17, 109])
        path(east, [
          [x + 15, y],
          [x + 23, y],
        ])
    }
    path(east, [
      [17, 119],
      [86, 119],
      [86, 97],
    ])
    // South edge of the gallery. Pairs look across a low table instead of facing the wall.
    for (const x of [25, 59]) {
      for (const sign of [-1, 1]) {
        east(next('SO'), 'lounge', '书间双人沙发', x + sign * 5.1 - 1.55, 123.1, 3.1, 6.8, se.id, {
          angle: sign < 0 ? 90 : 270,
        })
        path(east, [
          [x + sign * 2.4, 119],
          [x + sign * 2.4, 127],
        ])
      }
      east(next('CT'), 'lounge', '书间茶几', x - 0.95, 125, 1.9, 3.35, se.id, { design: 'tea' })
    }
    path(west, [
      [4, 48.5],
      [4, 78],
      [27, 78],
      [27, 103],
    ])
    for (const x of [6, 17]) west(next('BTH'), 'booth', '讨论卡座', x, 82, 8, 8, end.id)
  }
  const gallery = zone(west, 6, 36.5, 107.7, 81.65, 12.1, '南窗阅读廊', 'gallery')
  salon(b, gallery)
}
