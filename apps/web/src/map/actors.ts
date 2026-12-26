import * as T from 'three'
import { byId, center, storeyHeight, levelOf, type Place } from '../store'
import { face, thematic, neutral, accent, type Scene } from './model'
import { shirts, type Motion, type Walker, type Cabin } from './motion'

/** Keep the moving parts separate from the book and furniture batches. The
 * render loop only uploads matrices for this frame's passengers and readers. */
export function makeActors(material: T.Material, cube: T.BufferGeometry, sphere: T.BufferGeometry) {
  const boxes = new T.InstancedMesh(cube, material, 6800)
  const rounds = new T.InstancedMesh(sphere, material, 2200)
  const meshes = [boxes, rounds]
  const selection = new Map<T.Object3D, (Place | undefined)[]>()
  const matrix = new T.Matrix4(),
    size = new T.Vector3(),
    angles = new T.Euler(),
    color = new T.Color()
  for (const m of meshes) {
    selection.set(m, [])
    m.instanceMatrix.setUsage(T.DynamicDrawUsage)
    m.boundingSphere = new T.Sphere(new T.Vector3(135, 0, 90), 240)
    m.count = 0
  }

  let muted = false,
    highlight: string | undefined
  function piece(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    paint: string,
    yaw: number,
    round = false,
    tilt = 0,
    owner?: Place,
  ) {
    const m = round ? rounds : boxes
    if (m.count >= m.instanceMatrix.count) return
    matrix
      .makeRotationFromEuler(angles.set(tilt, yaw, 0, 'YXZ'))
      .scale(size.set(w, h, d))
      .setPosition(x, y, z)
    m.setMatrixAt(m.count, matrix)
    m.setColorAt(m.count, color.set(muted && paint !== highlight ? neutral(paint) : paint))
    selection.get(m)![m.count++] = owner
  }
  function human(
    x: number,
    z: number,
    base: number,
    yaw: number,
    seed: number,
    stride: number,
    scale: number,
    cabin?: Place,
  ) {
    const shirt = shirts[seed % shirts.length],
      skin = ['#eac29c', '#c68863', '#ebaf86', '#d29e76'][seed % 4]
    const trousers = seed % 3 === 0 ? '#53657a' : '#334057',
      hair = seed % 3 === 0 ? '#654638' : '#2e3546'
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    const part = (
      u: number,
      v: number,
      y: number,
      w: number,
      h: number,
      d: number,
      paint: string,
      round = false,
      tilt = 0,
    ) =>
      piece(
        x + scale * (u * c + v * s),
        base + scale * y,
        z + scale * (v * c - u * s),
        w * scale,
        h * scale,
        d * scale,
        paint,
        yaw,
        round,
        tilt,
        cabin,
      )
    const bounce = 0.065 * stride ** 2
    const height = 3.26 + bounce
    if (!cabin) part(0, 0, 0.18, 1.66, 0.073, 1.5, '#a6afb0', true)
    part(0, 0, height, 1.27, 1.85, 0.93, shirt)
    part(0, 0.02, height + 1.48, 1.14, 1.29, 1.15, skin, true)
    part(0, -0.1, height + 1.84, 1.2, 0.86, 1.15, hair, true)
    part(0, -0.44, height + 1.53, 1.08, 0.68, 0.34, hair, true)
    if (seed % 3 === 2) part(0, -0.7, height + 1.68, 0.58, 0.72, 0.63, hair, true)
    if (!cabin) {
      part(0, -0.58, height - 0.04, 1.04, 1.32, 0.45, seed % 2 ? '#b58550' : '#424a6e')
      part(0, -0.83, height - 0.33, 0.76, 0.44, 0.1, '#d2ae72')
    }
    for (const side of [-1, 1]) {
      const a = side * stride * 0.48
      const lift = 0.18 * (stride * side > 0 ? 1 : 0) * stride ** 2
      const shin = a - Math.max(0, -a) * 0.46
      part(side * 0.34, 0.56 * Math.sin(a), 1.97 + lift, 0.49, 1.28, 0.58, trousers, false, -a)
      part(
        side * 0.34,
        1.07 * Math.sin(a) + 0.57 * Math.sin(shin),
        0.85 + lift,
        0.43,
        1.23,
        0.5,
        trousers,
        false,
        -shin,
      )
      part(
        side * 0.34,
        0.12 + 1.07 * Math.sin(a) + 1.04 * Math.sin(shin),
        0.31 + lift,
        0.52,
        0.32,
        0.83,
        '#e5e8eb',
      )
      part(side * 0.79, -Math.sin(a) * 0.66, height + 0.04, 0.37, 1.34, 0.49, shirt, false, a)
      part(side * 0.79, -Math.sin(a) * 1.16 + 0.12, height - 0.73, 0.34, 0.39, 0.38, skin, true)
    }
  }
  function walker(p: Walker, frame: Motion, floor: string) {
    const car = p.cabin ? frame.cars.find((c) => c.code === p.cabin) : undefined
    human(
      p.x,
      p.y,
      (car ? storeyHeight * car.relative : p.height) + 0.04,
      p.angle,
      p.seed,
      p.moving ? Math.sin(p.phase) : 0,
      0.93 + (p.seed % 7) * 0.017,
      car ? byId.get(floor + '-' + car.code) : undefined,
    )
  }

  // Cabin deck and landing sill meet at the same elevation. Their two sets
  // of doors travel together only when the selected landing is interlocked.
  function elevator(p: Place, car: Cabin, selected: boolean) {
    const yaw = (p.angle * Math.PI) / 180 - p.rotation
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      q = center(p)
    const { width, depth } = face(p)
    const w = width - 1.35,
      d = depth - 1.4,
      y = storeyHeight * car.relative - 0.37
    const accent = highlight ?? (selected ? '#6453ec' : '#0f8c81')
    const block = (u: number, v: number, h: number, ww: number, hh: number, dd: number, paint: string) =>
      piece(q.x + c * u + s * v, y + h, q.y + c * v - s * u, ww, hh, dd, paint, yaw, false, 0, p)
    const door = car.open
    const opening = w * 0.49
    const light = car.disabled
      ? '#b8cddd'
      : car.call === p.floor
        ? '#ffaf32'
        : door > 0.02
          ? '#73f6d2'
          : car.docked
            ? '#f2d58a'
            : '#b8cddd'
    // Landing hardware is fixed to the floor, independently of the car.
    const hall = (u: number, v: number, h: number, ww: number, hh: number, dd: number, paint: string) =>
      block(u, depth / 2 + v, h - y, ww, hh, dd, paint)
    for (const sign of [-1, 1]) {
      const jamb = (width - opening) / 2
      hall((sign * (opening + jamb)) / 2, -0.17, 3.48, jamb, 6.96, 0.28, '#52687c')
      hall(sign * (opening / 2 + 0.12), -0.02, 3.36, 0.2, 6.72, 0.09, '#9eaebd')
      hall(sign * (opening / 2 + 0.86), 0, 3.44, 0.42, 1.26, 0.08, '#253746')
      hall(sign * (opening / 2 + 0.86), 0.06, 3.64, 0.19, 0.32, 0.052, light)
      const u = sign * opening * (0.25 + 0.5 * door)
      hall(u, -0.45, 3.31, opening / 2 - 0.018, 6.54, 0.18, '#c3d1db')
      hall(u - sign * (opening / 4 - 0.058), -0.338, 3.32, 0.095, 6.47, 0.045, '#435971')
      hall(u, -0.334, 3.43, opening / 2 - 0.22, 0.12, 0.046, accent)
      hall(u, -0.334, 3.22, opening / 2 - 0.22, 0.04, 0.046, '#effaff')
    }
    hall(0, -0.19, 6.85, width, 0.61, 0.5, '#384c61')
    hall(0, 0.085, 6.86, opening * 0.92, 0.18, 0.07, light)
    block(0, 0, 0, w, 0.5, d, '#395265')
    block(0, 0, 0.32, w - 0.31, 0.18, d - 0.28, '#c4d5d6')
    block(0, -d / 2 + 0.15, 3.69, w, 7, 0.31, '#708497')
    block(0, -d / 2 + 0.38, 3.27, w - 0.75, 0.16, 0.18, '#e2eceb')
    block(0, -d / 2 + 0.34, 6.2, w - 0.8, 0.16, 0.13, '#e7fffc')
    block(0, -d / 2 + 0.2, 7.2, w, 0.3, 0.4, accent)
    for (const sign of [-1, 1]) {
      const u = sign * (w / 2 - 0.16)
      // Guide rails terminate beyond the highest visible car. Their bases
      // and the reference marks are tied to storey elevations.
      const top = Math.max(8.6, y + 7.82),
        bottom = -levelOf(p.floor) * storeyHeight - 2.4
      const mid = (top + bottom) / 2 - y
      block(sign * (width / 2 - 0.45), -0.65, mid, 0.12, top - bottom, 0.47, '#697d94')
      block(sign * (width / 2 - 0.565), -0.65, mid, 0.11, top - bottom, 0.24, '#b5c7ce')
      for (let h = storeyHeight; h <= top; h += storeyHeight) {
        block(sign * (width / 2 - 0.465), -0.65, h - y, 0.335, 0.32, 2.2, '#537087')
      }
      block(u, 0, 2.07, 0.3, 3.76, d, '#83a1ad')
      for (const h of [3.98, 7.24]) block(u, 0, h, 0.36, 0.26, d, accent)
      block(u, -d / 2 + 0.21, 5.47, 0.36, 3.5, 0.28, '#40697b')
      block(u, d / 2 - 0.18, 3.66, 0.38, 7.15, 0.52, '#425971')
      block((sign * (w + opening)) / 4, d / 2 - 0.18, 3.64, (w - opening) / 2, 6.84, 0.4, '#6e8597')
      // Each leaf slides tangentially, behind a fixed jamb.
      const offset = sign * opening * (0.25 + 0.5 * door)
      block(offset, d / 2 - 0.43, 3.58, opening / 2 - 0.04, 6.62, 0.22, '#c0cfd7')
      block(offset - sign * (opening / 4 - 0.1), d / 2 - 0.285, 3.54, 0.13, 6.55, 0.09, '#43576a')
      block(offset, d / 2 - 0.27, 3.72, opening / 2 - 0.3, 0.12, 0.08, accent)
      block(offset, d / 2 - 0.27, 3.47, opening / 2 - 0.3, 0.05, 0.08, '#e1f0ee')
      block(sign * (opening / 2 + 0.87), d / 2 + 0.075, 3.87, 0.36, 1.03, 0.14, '#2d3e56')
      block(
        sign * (opening / 2 + 0.87),
        d / 2 + 0.16,
        4,
        0.15,
        0.35,
        0.08,
        car.disabled ? '#b8cddd' : '#78ffde',
      )
    }
    block(0, d / 2 - 0.12, 7.12, w, 0.45, 0.55, accent)
    block(0, d / 2 - 0.05, 0.45, w * 0.56, 0.1, 0.63, door > 0.75 ? '#87edd5' : '#d9e4e9')
    block(
      0,
      d / 2 + 0.19,
      7.13,
      w * 0.51,
      0.18,
      0.095,
      car.disabled ? '#b8cddd' : door > 0.6 ? '#b0ffe0' : '#e4f2ff',
    )
    return { p, car, anchor: new T.Vector3(q.x, Math.max(7.8, y + 8.15), q.y) }
  }
  function update(frame: Motion, scene: Scene) {
    const { floor, selected } = scene
    muted = thematic(scene)
    for (const m of meshes) m.count = 0
    const labels = frame.cars.map((car) => {
      const p = byId.get(floor + '-' + car.code)!
      highlight = accent(p, scene)
      return elevator(p, car, p.id === selected)
    })
    highlight = undefined
    for (const reader of frame.readers) walker(reader, frame, floor)
    for (const m of meshes) {
      for (const a of [m.instanceMatrix, m.instanceColor]) {
        if (!a || !m.count) continue
        a.clearUpdateRanges()
        a.addUpdateRange(0, m.count * a.itemSize)
        a.needsUpdate = true
      }
    }
    return labels
  }
  function dispose() {
    selection.clear()
    for (const mesh of meshes) mesh.dispose()
  }
  function hit(obj: T.Object3D, index: number) {
    return selection.get(obj)?.[index]
  }
  return { meshes, update, dispose, hit }
}
