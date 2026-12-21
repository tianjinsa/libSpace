import {
  places,
  floors,
  cos,
  sin,
  center,
  corners,
  contains,
  inBuilding,
  resources,
} from '../packages/spatial'
import type { Place } from '../packages/spatial'
import { route } from '../packages/algorithms'
import { writeFileSync, mkdirSync } from 'node:fs'
import { readingPitch } from '../packages/spatial/study'
const issues: string[] = []
const fixed = places.filter((p) => !['zone', 'door', 'aisle', 'window'].includes(p.kind))
function overlap(a: Place, b: Place) {
  const p = center(a),
    q = center(b)
  if (Math.abs(p.x - q.x) + Math.abs(p.y - q.y) > a.w + a.h + b.w + b.h) return false
  const extent = (p: Place, x: number, y: number) =>
    p.rotation
      ? (p.w * Math.abs(x * cos + y * sin) + p.h * Math.abs(y * cos - x * sin)) / 2
      : (p.w * Math.abs(x) + p.h * Math.abs(y)) / 2
  const round = (o: Place) => o.kind === 'atrium' || o.kind === 'booth'
  if (round(a) && round(b)) return Math.hypot(p.x - q.x, p.y - q.y) + 0.065 < (a.w + b.w) / 2
  if (round(a) || round(b)) {
    const [circle, rect] = round(a) ? [a, b] : [b, a]
    const dx = p.x - q.x,
      dy = p.y - q.y
    const u = rect.rotation ? dx * cos + dy * sin : dx,
      v = rect.rotation ? dy * cos - dx * sin : dy
    return (
      Math.hypot(Math.max(0, Math.abs(u) - rect.w / 2), Math.max(0, Math.abs(v) - rect.h / 2)) + 0.065 <
      circle.w / 2
    )
  }
  const axes =
    a.rotation === b.rotation
      ? a.rotation
        ? [
            [cos, sin],
            [-sin, cos],
          ]
        : [
            [1, 0],
            [0, 1],
          ]
      : [
          [cos, sin],
          [-sin, cos],
          [1, 0],
          [0, 1],
        ]
  return axes.every(
    ([x, y]) => Math.abs((p.x - q.x) * x + (p.y - q.y) * y) + 0.065 < extent(a, x, y) + extent(b, x, y),
  )
}
for (const f of floors) {
  const list = fixed.filter((p) => p.floor === f.id)
  const warnings = new Set<string>()
  for (const p of list.filter((p) => p.kind === 'desk' && p.design !== 'alcove')) {
    const actual = Math.max(p.w, p.h) / (p.capacity! / (p.design === 'lamp' ? 2 : 1))
    if (Math.abs(actual - readingPitch) > 1e-6) warnings.add('座位宽度不一致 ' + p.id)
  }
  // p.angle points towards the approach behind a chair. Look the other way,
  // using the same world rotation as the 2D and 3D drawing code.
  const fronts = places.filter(
    (p) =>
      p.floor === f.id && ['window', 'wall', 'partition', 'seat', 'column', 'shelf'].includes(p.kind),
  )
  for (const seat of list.filter((p) => p.kind === 'seat')) {
    const c = center(seat),
      angle = (seat.angle * Math.PI) / 180 - seat.rotation
    let supported = false
    for (let d = 1; d < 15; d += 0.2) {
      const x = c.x - Math.sin(angle) * d,
        y = c.y - Math.cos(angle) * d
      if (!inBuilding(x, y, f.id)) {
        supported = true
        break
      }
      const hit = fronts.find((q) => q !== seat && contains(q, x, y, 0.07))
      if (!hit) continue
      supported =
        hit.kind === 'seat'
          ? Math.cos((hit.angle * Math.PI) / 180 - hit.rotation - angle) < -0.999
          : ['window', 'wall', 'partition', 'column'].includes(hit.kind)
      break
    }
    if (!supported) warnings.add('座位未朝向墙窗或对座 ' + seat.id)
  }
  for (let i = 0; i < list.length; i++) {
    const a = list[i]
    if (corners(a).some((p) => !inBuilding(p.x, p.y, f.id))) warnings.add('外轮廓 ' + a.id)
    for (let j = 0; j < i; j++) {
      const b = list[j]
      if (
        a.parent === b.id ||
        b.parent === a.id ||
        (a.kind === 'wall' && b.kind === 'wall') ||
        (a.kind === 'partition' && b.kind === 'partition' && a.w > a.h !== b.w > b.h)
      )
        continue
      // Acoustic partitions terminate against or run through load-bearing columns.
      if ([a.kind, b.kind].sort().join('/') === 'column/partition') continue
      if (overlap(a, b)) warnings.add([a.id, a.kind, b.id, b.kind].join(' '))
    }
  }
  for (const p of list)
    if (
      [
        'desk',
        'seat',
        'shelf',
        'room',
        'office',
        'storage',
        'kiosk',
        'restroom',
        'counter',
        'water',
        'printer',
        'locker',
        'booth',
        'freight',
        'dock',
        'periodical',
        'lounge',
        'lift',
        'stair',
        'exit',
      ].includes(p.kind) &&
      !process.argv.includes('--geometry') &&
      !route(p.id, [], false, true)
    )
      warnings.add('无法到达 ' + p.id)
  console.log(
    f.id,
    resources.filter((p) => p.floor === f.id).length,
    '可预约资源，',
    warnings.size,
    '处几何或可达性提示',
  )
  issues.push(...warnings)
}
mkdirSync('.tmp', { recursive: true })
writeFileSync('.tmp/layout.txt', issues.join('\n'))
if (issues.length) process.exitCode = 1
