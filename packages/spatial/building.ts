import { courtLounges } from './salon'
import {
  eastCore,
  eastLiftY,
  eastReturn,
  freightBay,
  inset,
  liftDepth,
  liftWidth,
  southCore,
  southLiftX,
  wallThickness,
  westCore,
  westLiftX,
} from './structure'
import { waterWall, ringPoint, toEast, type Builders, type AddPlace, type Place, type XY } from './index'

export function enclosed(
  b: Builders,
  add: AddPlace,
  z: string,
  id: string,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  bottom: boolean,
  capacity = 0,
  sharedLeft = false,
) {
  const room = add(id, capacity ? 'room' : 'office', name, x, y, w, h, z, {
    angle: bottom ? 0 : 180,
    capacity: capacity || undefined,
    services: capacity
      ? ['无线投影', '无线网络', '白板', '空调', ...(capacity >= 8 ? ['会议音响'] : [])]
      : [],
  })
  const wall = (xx: number, yy: number, ww: number, hh: number) =>
    add(b.next('W'), 'wall', '隔墙', xx, yy, ww, hh, room.id)
  const front = bottom ? y + h - 0.55 : y,
    opening = 4
  if (!sharedLeft) wall(x, y, 0.55, h)
  wall(x + w - 0.55, y, 0.55, h)
  wall(x, bottom ? y : y + h - 0.55, w, 0.55)
  wall(x, front, (w - opening) / 2, 0.55)
  wall(x + (w + opening) / 2, front, (w - opening) / 2, 0.55)
  add(b.next('D'), 'door', name + '房门', x + (w - opening) / 2, front, opening, 0.55, room.id, {
    angle: room.angle,
  })
  return room
}

function cores(f: string, b: Builders) {
  const { west, east, global, next } = b
  const westLeft = westCore.stairWall + inset,
    westRight = westCore.hallWall - inset,
    westFront = inset + liftDepth
  const southLeft = southCore.stairWall - inset - liftWidth,
    southFront = southCore.front + inset
  const eastTop = eastCore.north + inset,
    eastWidth = eastReturn - eastCore.north - wallThickness
  west(
    'ST01',
    'stair',
    '西疏散楼梯间',
    inset,
    inset,
    westCore.stairWall - wallThickness,
    westCore.stairFront - wallThickness,
  )
  east('ST02', 'stair', '东疏散楼梯间', inset, inset, 14.17 - wallThickness, 19.36 - wallThickness, f, {
    angle: 90,
  })
  global(
    'ST03',
    'stair',
    '南疏散楼梯间',
    southCore.stairWall + inset,
    southFront,
    southCore.outerWall - southCore.stairWall - wallThickness,
    liftDepth,
    f,
    { angle: 180 },
  )
  west('EL01', 'lift', '1 号电梯 · 西馆', westLeft, inset, liftWidth, liftDepth, f, { capacity: 12 })
  east(
    'EL02',
    'lift',
    '2 号电梯 · 东馆',
    eastCore.back + inset,
    eastTop,
    -eastCore.back - inset,
    eastWidth,
    f,
    { capacity: 12, angle: 90 },
  )
  global('EL03', 'lift', '3 号电梯 · 南厅', southLeft, southFront, liftWidth, liftDepth, f, {
    capacity: 12,
    angle: 180,
  })
  west(
    'C07',
    'aisle',
    '西馆电梯厅',
    westLeft,
    westFront,
    liftWidth,
    westCore.officeBack - westFront,
    f,
    { design: 'landing' },
  )
  west(
    'C19',
    'aisle',
    '西楼梯前室',
    inset,
    westCore.stairFront + inset,
    westCore.stairWall,
    westCore.officeBack - westCore.stairFront - inset,
    f,
    { design: 'landing' },
  )
  east('C08', 'aisle', '东馆电梯厅', 0, eastTop, 14.1, eastWidth, f, { design: 'landing' })
  global('C09', 'aisle', '南厅电梯厅', southLeft, 155.2, liftWidth, southFront - 155.2, f, {
    design: 'landing',
  })
  west('WC01', 'restroom', '西馆卫生间', inset, 107.8, 30.25 - inset, 122 - inset - 107.8, f, {
    angle: 180,
  })
  global('WC02', 'restroom', '东馆卫生间', 125 + inset, 38 + inset, 30 - inset, 17 - inset)
  const { point, angle: rotation, lo, hi, depth, length } = waterWall
  for (const [id, a, b] of [
    ['WS02', 0.82, lo],
    ['WS04', hi, length - 0.25],
  ] as const) {
    const c = point((a + b) / 2, inset)
    global(id, 'partition', '给水管井', c.x - inset, c.y - (b - a) / 2, wallThickness, b - a, f, {
      rotation,
      design: 'solid',
    })
  }
  const c = point((lo + hi) / 2, depth / 2)
  global(
    'WT02',
    'water',
    f === 'B01' ? '库区饮水点' : '东馆嵌墙饮水机',
    c.x - depth / 2,
    c.y - (hi - lo) / 2,
    depth,
    hi - lo,
    f,
    { rotation, design: 'recess', angle: 90 },
  )
  west(
    'WT01',
    'water',
    '西馆饮水区',
    24.3,
    32.59 + inset,
    westRight - 24.3,
    37.93 - 32.59 - wallThickness,
    f,
    { angle: 270 },
  )
  const office = f === 'F01' ? 'OF007' : 'OF001'
  enclosed(
    b,
    west,
    f,
    office,
    f === 'B01' ? '后勤办公室' : f.slice(2) + ' 层值班办公室',
    inset,
    westCore.officeBack,
    19.1 - inset,
    44.5 - westCore.officeBack,
    true,
  )
  for (const x of [1.6, 31.3, 57.1, 76.1, 105])
    for (const y of [0.43, 52.6, 96.9, 119.7]) {
      if ((x < 31 && y > 100) || (x === 1.6 && y === 0.43)) continue
      west(next('CL'), 'column', '结构柱', x, y, 1.32, 1.32)
    }
  for (const x of [18.7, 40.6, 60.6, 87.8])
    for (const y of [0.95, 55.4, 67.4, 132.45]) east(next('CL'), 'column', '结构柱', x, y, 1.25, 1.25)
}
function landings({ west, east, global, path }: Builders) {
  // The drinking station is a destination off the through aisle. Walkers
  // from the stairs to the atrium must not turn on the dispenser apron.
  path(
    east,
    [
      [9, 47.5],
      [6.5, 62],
    ],
    'main',
  )
  const water = waterWall.point((waterWall.lo + waterWall.hi) / 2, -1.3)
  const branch = toEast(7.75, 54.75)
  path(global, [
    [branch.x, branch.y],
    [water.x, water.y],
  ])

  path(
    west,
    [
      [westCore.stairWall / 2, westCore.stairFront - inset + 1.3],
      [westCore.stairWall / 2, westCore.cross],
      [westLiftX, westCore.cross],
      [westLiftX, inset + liftDepth + 1.3],
    ],
    'main',
  )
  path(
    west,
    [
      [westLiftX, westCore.cross],
      [westLiftX, 48.5],
    ],
    'main',
  )
  path(
    east,
    [
      [14.17 - inset + 1.3, 9.68],
      [17, 9.68],
      [17, 25.5],
    ],
    'main',
  )
  path(
    east,
    [
      [1.3, eastLiftY],
      [9, eastLiftY],
      [9, 47.5],
      [17, 47.5],
    ],
    'main',
  )
  path(
    east,
    [
      [9, eastLiftY],
      [9, 26.55],
      [17, 26.55],
    ],
    'main',
  )
  path(
    global,
    [
      [southLiftX, southCore.front + inset - 1.3],
      [southLiftX, 159],
      [(southCore.stairWall + southCore.outerWall) / 2, 159],
      [(southCore.stairWall + southCore.outerWall) / 2, southCore.front + inset - 1.3],
    ],
    'main',
  )
}
function freight(f: string, { west, path, next }: Builders) {
  const upper = f === 'F01'
  const bay = west(
    'Z90',
    'zone',
    upper ? '外部收货区' : '入库缓冲区',
    upper ? westCore.hallWall + inset : 32.9,
    upper ? inset : 0.4,
    upper ? freightBay.east - westCore.hallWall - wallThickness : 27.25,
    upper ? freightBay.south - wallThickness : 40,
    f,
    { private: true, design: 'freight' },
  )
  // Deliveries still travel straight from the shutter to the goods lift.
  west('FR01', 'freight', '收货专梯 · F01 ↔ B01', 40, 21, 12, 10, bay.id, { private: true, angle: 180 })
  if (upper) {
    west('LD01', 'dock', '室外卸货口', 38, 0.45, 16, 4, bay.id, { private: true })
    west(
      'SD01',
      'door',
      '收货区员工门',
      westCore.hallWall - inset,
      westCore.cross - freightBay.opening / 2,
      wallThickness,
      freightBay.opening,
      bay.id,
      { private: true, design: 'staff', angle: 270 },
    )
    path(
      west,
      [
        [westLiftX, westCore.cross],
        [38.5, westCore.cross],
        [38.5, 13],
      ],
      'freight',
    )
    path(
      west,
      [
        [38.5, 19.7],
        [46, 19.7],
      ],
      'freight',
    )
    path(
      west,
      [
        [46, 5.75],
        [46, 19.7],
      ],
      'freight',
    )
  } else {
    path(
      west,
      [
        [46, 19.7],
        [46, 5],
        [61, 5],
        [61, 35],
      ],
      'freight',
    )
  }
  for (const x of [34.3, 55.3]) {
    west(next('WHX'), 'storage', '到货周转架', x, 8.4, 2.7, 10.8, bay.id, { private: true })
    path(
      west,
      [
        [46, 13],
        [x < 45 ? 38.5 : 53.5, 13],
      ],
      'freight',
    )
  }
}
export function publicFloor(f: string, b: Builders) {
  cores(f, b)
  landings(b)
  const { west, east, global, next, path } = b
  const xy = (a: number): XY => {
    const p = ringPoint(a)
    return [p.x, p.y]
  }
  global('AT01', 'atrium', f === 'F01' ? '一层庭园' : '中庭挑空 · 俯瞰一层', 118, 94.5, 20, 20, f, {
    design: f === 'F01' ? 'garden' : 'void',
  })
  for (const [i, name] of ['北', '西', '东', '南'].entries())
    global('C0' + (i + 3), 'aisle', '中庭' + name + '环廊', 110, 86.5, 36, 36, f, {
      design: 'arc',
      angle: [270, 180, 0, 90][i],
    })
  path(
    global,
    Array.from({ length: 49 }, (_, i) => xy(i * 7.5)),
    'main',
  )
  west('C01', 'aisle', '西馆阅览长廊', 1, 44.5, 108, 8, f, { design: 'main' })
  east('C02', 'aisle', '东馆书香长廊', 2.5, 58, 86.5, 8, f, { design: 'main' })
  global(
    'C10',
    'aisle',
    '南窗过道',
    2 + inset,
    155.2,
    southCore.outerWall - 2 - wallThickness,
    southCore.front - inset - 155.2,
    f,
    { design: 'gallery' },
  )
  global('C12', 'aisle', '中庭南连廊', 124, 121, 8, 34.35, f, { design: 'link' })
  east('C13', 'aisle', '东馆连廊', 2.5, 65.9, 8, 44.1, f, { design: 'link' })
  west(
    'C14',
    'aisle',
    '西馆门厅',
    19.1,
    westCore.officeBack,
    westCore.hallWall - inset - 19.1,
    44.5 - westCore.officeBack,
    f,
    { design: 'link' },
  )
  global('C15', 'aisle', '北服务廊', 124, 62, 8, 26, f, { design: 'link' })
  path(global, [[7, 104.5], xy(180)], 'main')
  path(global, [xy(90), [128, 159]], 'main')
  path(
    global,
    [
      [7, 159],
      [(southCore.stairWall + southCore.outerWall) / 2, 159],
    ],
    'main',
  )
  path(global, [xy(270), [128, 62], [151, 62]], 'main')
  path(
    east,
    [
      [6.5, 62],
      [87, 62],
    ],
    'main',
  )
  path(
    east,
    [
      [17, 9],
      [17, 62],
    ],
    'main',
  )
  path(
    east,
    [
      [6.5, 62],
      [6.5, 108],
    ],
    'main',
  )
  const elbow = toEast(6.5, 108),
    corner = toEast(6.5, 62)
  path(global, [[elbow.x, elbow.y], xy(330)], 'main')
  path(
    global,
    [
      [151, 62],
      [corner.x, corner.y],
    ],
    'main',
  )
  // Link the east and west service cores to the concourse, without inserting pods in the path.
  global('C17', 'aisle', '东馆前厅', 127.8, 58.2, 35.7, 7.6, f, { design: 'foyer' })
  east('C18', 'aisle', '东侧门厅', 14.1, 19.7, 4.8, 38.35, f, { design: 'link' })
  global('K01', 'kiosk', '查询与签到', 114, 76.5, 7, 5)
  global('P01', 'printer', '打印与复印', 135, 76.5, 7, 5)
  path(global, [
    [117.5, 83.3],
    [138.5, 83.3],
  ])
  path(global, [
    [140.3, 56.3],
    [140.3, 62],
  ])
  for (const x of [114.9, 136]) global(next('BTH'), 'booth', '环形阅读卡座', x, 65.8, 7.2, 7.2)
  path(global, [
    [124, 69.4],
    [134.5, 69.4],
  ])
  global('LK01', 'locker', '自助储物柜', 111.4, 57.5, 10.5, 3.2)
  path(global, [
    [116.6, 62.2],
    [128, 62.2],
  ])
  for (const [x, y] of [
    [113, 84],
    [140.3, 85],
    [113, 122],
    [136, 122.4],
    [109.6, 148],
    [160.5, 154],
    [194, 167],
    [190, 171],
  ])
    global(next('PL'), 'planter', '绿植', x, y, 2.55, 2.55)
  if (f === 'F01') {
    freight(f, b)
    // The facade opening and reader lanes share an axis. Each clear lane
    // lies between two pedestals and has its own scan position.
    function entry(
      add: AddPlace,
      id: string,
      title: string,
      x: number,
      y: number,
      angle: number,
      count: number,
    ) {
      const lateral = angle !== 180
      const pitch = lateral ? 2.48 : 4.14,
        span = count * pitch + 0.48
      const dx = angle === 90 ? 1 : angle === 270 ? -1 : 0,
        dy = lateral ? 0 : -1
      const w = lateral ? 0.96 : span,
        h = lateral ? span : 0.96
      const p = add(
        id,
        lateral ? 'exit' : 'entrance',
        title,
        x + dx * 0.56 - w / 2,
        y + dy * 0.56 - h / 2,
        w,
        h,
        f,
        { angle, capacity: count },
      )
      for (let i = 0; i <= count; i++) {
        const u = (i - count / 2) * pitch
        const xx = x + dx * 5.18 + (lateral ? 0 : u),
          yy = y + dy * 5.18 + (lateral ? u : 0)
        const gw = lateral ? 3.65 : 0.43,
          gh = lateral ? 0.43 : 3.65
        add(next('GT'), 'gate', '人脸通行闸机', xx - gw / 2, yy - gh / 2, gw, gh, p.id, {
          angle,
          design: i < count ? 'reader' : 'end',
        })
      }
      path(
        add,
        [
          [x + dx * 2.34, y + dy * 2.34],
          [x + dx * (lateral ? 9 : 19), y + dy * (lateral ? 9 : 19)],
        ],
        'main',
      )
    }
    entry(west, 'EX01', '西馆出入口', 0, 48.5, 90, 3)
    entry(east, 'EX02', '东馆出入口', 90, 62, 270, 3)
    entry(east, 'EX03', '东侧门厅出入口', 0, 26.55, 90, 3)
    entry(west, 'EX04', '西南出入口', 0, 103, 90, 3)
    entry(global, 'ENT', '图书馆正门', 142, 178, 180, 5)
    global('SV004', 'counter', '迎宾及问询', 147.3, 149.2, 15.6, 4)
    path(global, [
      [155.1, 154.5],
      [155.1, 159],
    ])
  } else {
    global(next('BTH'), 'booth', '圆窗阅读角', 135, 166, 8, 8)
    path(global, [
      [139, 159],
      [139, 164.6],
    ])
  }
  courtLounges(f, b)
  for (let j = 0; j < 9; j++) {
    if (f !== 'F01' || j >= 3) west(next('GL'), 'window', '北窗', 31 + j * 10, 0.12, 8.5, 0.57)
    west(next('GL'), 'window', '南窗', 34 + j * 10, 121.27, 8.4, 0.57)
  }
  for (let j = 0; j < 6; j++) east(next('GL'), 'window', '东馆北窗', 18 + j * 12, 0.12, 10.5, 0.56)
  for (let j = 0; j < 13; j++)
    if (f !== 'F01' || (j !== 5 && j !== 6))
      east(next('GL'), 'window', '东窗', 89.24, j * 10 + 1, 0.57, 8.5)
  for (let j = f === 'F01' ? 1 : 0; j < 5; j++)
    west(next('GL'), 'window', '西窗', 0.1, 46 + 10 * j, 0.55, 8.5)
}
export function basement(f: string, names: string[], b: Builders) {
  cores(f, b)
  landings(b)
  freight(f, b)
  const { global, west, path, next } = b
  const zone = (i: number, x: number, y: number, w: number, h: number, name = names[i - 1]) =>
    global('Z0' + i, 'zone', name, x, y, w, h, f, { design: 'warehouse' })
  const corridor = (i: number, name: string, x: number, y: number, w: number, h: number) => {
    global('C0' + i, 'aisle', name, x, y, w, h, f, { design: 'main' })
    if (w > h)
      path(
        global,
        [
          [x, y + h / 2],
          [x + w, y + h / 2],
        ],
        'main',
      )
    else
      path(
        global,
        [
          [x + w / 2, y],
          [x + w / 2, y + h],
        ],
        'main',
      )
  }
  corridor(1, '入库分拣主道', 6, 100.5, 251, 8)
  corridor(2, '周转运输通道', 123, 60, 10, 99)
  corridor(3, '备品配送主道', 7, 155.2, 211, 7.6)
  corridor(4, '收货通道', 63, 64, 8, 40.5)
  corridor(5, '东库运输通道', 190, 50, 8, 109)
  corridor(6, '库房横向主道', 127, 60, 130, 8)
  path(west, [
    [61, 35],
    [65, 35],
  ])
  const stock = zone(1, 72, 57, 50, 42)
  const transfer = zone(2, 134, 69, 54, 30)
  const repair = zone(3, 4, 111, 54, 40)
  const supplies = zone(4, 200, 69, 63, 30)
  const compact = zone(5, 60, 111, 62, 40, '密集书库')
  const kits = zone(6, 134, 111, 54, 40, '备品拣选区')
  const fast = zone(7, 199, 7, 67, 50, '高频周转库')
  const dispatch = zone(8, 200, 112, 26, 39, '出库复核')
  const returns = zone(9, 126, 6, 30, 30.5, '退库分检')
  global('SV004', 'counter', '回收分拣台', 128, 14, 23, 5, returns.id)
  for (let i = 0; i < 3; i++)
    global(next('CAB'), 'locker', '回收周转柜', 128 + i * 8.85, 28, 7.4, 4, returns.id)
  global('C10', 'aisle', '退库通道', 175.1, 19.5, 5.8, 36.5, f, { design: 'link' })
  path(
    global,
    [
      [129, 23],
      [156.1, 23],
      [156.1, 19.5],
      [178, 19.5],
      [178, 56],
    ],
    'main',
  )
  path(global, [
    [158.4, 56.22],
    [178, 56.22],
    [178, 56],
    [194, 56],
  ])
  const packing = global('Z10', 'zone', '配送待发区', 36, 164, 119, 12, f, { design: 'warehouse' })
  for (let i = 0; i < 8; i++) {
    const x = 40 + i * 14.3
    global(next('CAB'), 'locker', '配送周转笼 ' + (i + 1), x, 169, 11.6, 4.7, packing.id)
    path(global, [
      [x + 5.8, 159],
      [x + 5.8, 167.6],
    ])
  }
  global(next('CAB'), 'locker', '复核暂存柜', 203, 136, 18, 5, dispatch.id)
  path(global, [
    [213, 129],
    [213, 134.7],
  ])
  function rows(
    parent: Place,
    start: number,
    yy: number[],
    count: number,
    storage: boolean,
    step = 6.6,
  ) {
    for (const y of yy) {
      for (let i = 0; i < count; i++) {
        // The upper wing is rotated over this orthogonal grid. Leave each column bay clear.
        if (
          (parent === kits && y === 136 && [3, 6].includes(i)) ||
          (parent === fast && ((y === 15 && i === 3) || (y === 32 && i === 6)))
        )
          continue
        const id = next(storage ? 'WH' : 'BK')
        global(
          id,
          storage ? 'storage' : 'shelf',
          (storage ? '备品货位 ' : '内部书架 ') + id.slice(-3),
          start + i * step - 1.2,
          y,
          2.4,
          11,
          parent.id,
          { angle: 90 },
        )
      }
    }
  }
  rows(stock, 78, [65, 82], 7, false)
  rows(compact, 65, [118, 135], 9, false)
  rows(supplies, 205, [79], 9, true)
  rows(kits, 138, [119, 136], 7, true)
  rows(fast, 204, [15, 32], 9, true)
  for (let i = 0; i <= 7; i++)
    path(global, [
      [74.7 + 6.6 * i, 62],
      [74.7 + 6.6 * i, 104.5],
    ])
  for (let i = 0; i <= 9; i++) {
    path(global, [
      [61.7 + 6.6 * i, 104.5],
      [61.7 + 6.6 * i, 159],
    ])
    path(global, [
      [201.7 + 6.6 * i, 12],
      [201.7 + 6.6 * i, 104.5],
    ])
  }
  for (let i = 0; i <= 7; i++)
    path(global, [
      [134.7 + 6.6 * i, 104.5],
      [134.7 + 6.6 * i, 159],
    ])
  for (const y of [62, 79])
    path(global, [
      [67, y],
      [128, y],
    ])
  for (const y of [114, 131, 149])
    path(global, [
      [58, y],
      [194, y],
    ])
  for (const y of [29, 47, 74, 94])
    path(global, [
      [194, y],
      [264, y],
    ])
  global('SV001', 'counter', '图书周转工作台', 141, 78, 40, 5, transfer.id)
  global('SV002', 'counter', '馆藏修复台', 12, 120, 36, 6, repair.id)
  global('SV003', 'counter', '出库复核台', 203, 120, 19, 5, dispatch.id)
  for (let i = 0; i < 3; i++) {
    global(next('CAB'), 'locker', '分类周转柜', 141 + i * 15, 92, 10, 4, transfer.id)
    global(next('CAB'), 'locker', '修复周转柜', 10 + i * 15, 139, 10, 5, repair.id)
  }
  path(global, [
    [128, 87.6],
    [194, 87.6],
  ])
  path(global, [
    [164, 104.5],
    [164, 87.6],
  ])
  path(global, [
    [29, 104.5],
    [29, 117.8],
  ])
  path(global, [
    [7, 104.5],
    [7, 159],
  ])
  path(global, [
    [7, 135],
    [63, 135],
  ])
  path(global, [
    [194, 129],
    [222, 129],
  ])
  path(global, [
    [158.4, 56.22],
    [158.4, 64],
  ])
  const stair = toEast(17, 25.5),
    lift = toEast(17, 47.5)
  path(
    global,
    [
      [stair.x, stair.y],
      [194, stair.y],
      [194, 64],
    ],
    'main',
  )
  path(
    global,
    [
      [lift.x, lift.y],
      [194, lift.y],
    ],
    'main',
  )
  path(global, [
    [140.3, 56.3],
    [140.3, 64],
  ])
}
