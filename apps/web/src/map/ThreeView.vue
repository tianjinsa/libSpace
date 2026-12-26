<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch, shallowRef } from 'vue'
import * as T from 'three'
import { makeActors } from './actors'
import { makeAtrium } from './atrium'
import { useMotion, shirts } from './motion'
import { useCamera, type Frame } from './camera'
import InformationOverlay from './InformationOverlay.vue'
import StatusOverlay from './StatusOverlay.vue'
import { floorFootprint } from './status'
import { floorShape, makeStatusGround } from './statusGround'
const projection = shallowRef<Frame>()
const insight = ref<InstanceType<typeof InformationOverlay>>()
const overlayRef = ref<InstanceType<typeof StatusOverlay>>()
const surfaces = makeStatusGround()
import { makeGroundLabels } from './groundLabels'
import { mapDetailScale, mapLabelPixels, mapSeatScale } from './mapLabels'
import {
  center,
  levelOf,
  storeyHeight,
  readerSeed,
  byId,
  isFixture,
  levels,
  tierCapacity,
  facadeSegments,
  isRoomDoor,
  eastJoint,
  wallThickness,
  court,
} from '../store'
import type { Place, Point } from '../store'
import {
  accent,
  thematic,
  neutral,
  lit,
  isLit,
  zoneFills,
  contents,
  meetingLayout,
  arrows,
  face,
} from './model'
import type { Scene, MapViewpoint } from './model'
const props = defineProps<{ scene: Scene; initialView?: MapViewpoint }>()
const emit = defineEmits<{ select: [p: Place]; scale: [zoom: number]; fail: [message: string] }>()
const host = ref<HTMLElement>()
let renderer: T.WebGLRenderer | undefined, camera: T.OrthographicCamera, observer: ResizeObserver
const scene = new T.Scene(),
  group = new T.Group(),
  raycaster = new T.Raycaster()
const geometry = new T.BoxGeometry(),
  sphere = new T.IcosahedronGeometry(0.5, 1)
const material = new T.MeshLambertMaterial({ color: 0xffffff, flatShading: true })
type Piece = { matrix: T.Matrix4; color: T.Color; object?: Place; sitter?: string }
let occupantId: string | undefined
const sitters = new Map<string, { mesh: T.InstancedMesh; index: number; piece: Piece }[]>()
const hidden = new T.Matrix4().makeScale(0, 0, 0)
let awaySeats = new Set<string>()
function updateSeats(away: Set<string>) {
  for (const id of new Set([...awaySeats, ...away])) {
    if (awaySeats.has(id) === away.has(id)) continue
    for (const { mesh, index, piece } of sitters.get(id) ?? []) {
      mesh.setMatrixAt(index, away.has(id) ? hidden : piece.matrix)
      mesh.instanceMatrix.addUpdateRange(index * 16, 16)
      mesh.instanceMatrix.needsUpdate = true
    }
  }
  awaySeats = away
}
let pieces: Piece[] = [],
  heads: Piece[] = [],
  drawId = 0,
  alive = true,
  ready = false
const atrium = makeAtrium()
const sun = new T.DirectionalLight('#fff6eb', 1.8)
const live = makeActors(material, geometry, sphere)
const groundLabels = makeGroundLabels()
// Continuous annular sectors share the clipping polygon's angular subdivisions.
// Tangent boxes leave pinholes at the outer edge when seen from above.
const sectors = new Map<number, T.Mesh<T.RingGeometry, T.MeshLambertMaterial>>()
function concourse(p: Place, paint: string) {
  let mesh = sectors.get(p.angle)
  if (!mesh) {
    const ring = new T.RingGeometry(
      court.radius - court.width / 2,
      court.radius + court.width / 2,
      32,
      1,
      (-(p.angle + 45) * Math.PI) / 180,
      Math.PI / 2,
    )
    ring.rotateX(-Math.PI / 2)
    mesh = new T.Mesh(ring, new T.MeshLambertMaterial())
    mesh.position.set(court.x, 0.109, court.y)
    sectors.set(p.angle, mesh)
  }
  mesh.userData.place = p
  mesh.material.color.set(muted && paint !== focusColor ? neutral(paint) : paint)
  group.add(mesh)
}
const labelSurfaceY = new Map<string, number>()
let labels: ReturnType<typeof live.update> = []
const markers = new Map<string, HTMLDivElement>()
const projected = new T.Vector3()
function updateLabels() {
  if (!host.value || !camera) return
  const w = host.value.clientWidth,
    h = host.value.clientHeight
  for (const { p, car, anchor } of labels) {
    let el = markers.get(car.code)
    if (!el) {
      el = document.createElement('div')
      el.className = 'lift-callout'
      host.value.appendChild(el)
      markers.set(car.code, el)
    }
    projected.copy(anchor).project(camera)
    // The car can be many floors above the camera. Keep its status at the
    // visible landing when the car itself is beyond the top of the viewport.
    if (projected.y > 1 - 185 / h && car.relative > 0)
      projected.set(anchor.x, 7.8, anchor.z).project(camera)
    const x = (projected.x + 1) * w * 0.5,
      y =
        (1 - projected.y) * h * 0.5 -
        4 -
        Math.min(
          h * 0.36,
          ((camera.matrixWorld.elements[5] < 0.17 ? 7.5 : 2.65) * w) / (camera.right - camera.left),
        )
    el.style.transform =
      'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) translate(-50%,-100%)'
    const status = !car.docked
      ? car.direction
        ? ''
        : ' 停靠'
      : car.phase === '平层停稳'
        ? ' 已平层'
        : car.phase === '开门中'
          ? ' 开门'
          : car.phase === '关门中'
            ? ' 关门'
            : car.open > 0.99
              ? ' 已开门'
              : ''
    const text = car.code.slice(-2) + ' · ' + car.label + (car.disabled ? '' : status)
    if (el.textContent !== text) el.textContent = text
    el.classList.toggle('off', car.disabled)
    el.classList.toggle('here', car.docked)
    el.classList.toggle('chosen', props.scene.selected === p.id)
  }
}
const refreshMotion = useMotion(
  () => props.scene,
  (frame) => {
    if (!ready || !alive) return
    labels = live.update(frame, props.scene)
    updateSeats(frame.away)
    render()
  },
)
const batches = new Map<T.Object3D, Piece[]>()
const highlight = new T.Color('#4f46e5')
let slab: T.Mesh<T.ExtrudeGeometry, T.MeshLambertMaterial> | undefined,
  slabFloor = ''
// The wedge at the junction is shared by every storey. Build it once.
const jointGeometry = new T.ExtrudeGeometry(
  new T.Shape(eastJoint.map((v) => new T.Vector2(v.x, -v.y))),
  { depth: 5.24, bevelEnabled: false },
)
jointGeometry.rotateX(-Math.PI / 2)
const jointMaterial = new T.MeshLambertMaterial({ color: '#a4b3c5' })
scene.add(new T.Mesh(jointGeometry, jointMaterial))
const slabMaterial = new T.MeshLambertMaterial({ color: '#f2f1eb' })
function deck() {
  const floor = props.scene.floor
  if (slabFloor === floor) return
  if (slab) {
    scene.remove(slab)
    slab.geometry.dispose()
  }
  slabFloor = floor
  const shape = floorShape(floorFootprint(floor))
  const geo = new T.ExtrudeGeometry(shape, { depth: 1.1, bevelEnabled: false, curveSegments: 32 })
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, -1.1, 0)
  slab = new T.Mesh(geo, slabMaterial)
  scene.add(slab)
}
function render() {
  if (!drawId && alive)
    drawId = requestAnimationFrame(() => {
      drawId = 0
      if (ready && renderer) {
        updateLabels()
        renderer.render(scene, camera)
      }
    })
}
let muted = false,
  focusColor: string | undefined,
  light = true
function add(
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: string,
  p?: Place,
  angle = 0,
  round = false,
) {
  if (p?.rotation) {
    const c = center(p),
      cos = Math.cos(p.rotation),
      sin = Math.sin(p.rotation),
      dx = x - c.x,
      dz = z - c.y
    x = c.x + dx * cos - dz * sin
    z = c.y + dx * sin + dz * cos
    angle -= p.rotation
  }
  const matrix = new T.Matrix4()
    .makeRotationY(angle)
    .scale(new T.Vector3(w, h, d))
    .setPosition(x, y, z)
  const paint = new T.Color(color === focusColor ? color : lit(muted ? neutral(color) : color, light))
  // Preserve the colours of the garden below the selected court.
  if (
    p?.id === props.scene.selected &&
    !props.scene.escape &&
    (p.kind !== 'atrium' || (y >= 0 && !round))
  )
    paint.lerp(highlight, p.kind === 'zone' || p.kind === 'room' ? 0.16 : 0.43)
  const entry = { matrix, color: paint, object: p, sitter: occupantId }
  ;(round ? heads : pieces).push(entry)
}
function roomBox(p: Place, y: number, h: number, color: string) {
  add(p.x + p.w / 2, y, p.y + p.h / 2, p.w, h, p.h, color, p)
}
function person(x: number, z: number, p: Place, angle = 0) {
  occupantId = p.id
  const y = 2.12
  const shirt = shirts[readerSeed(p.id) % shirts.length]
  add(x, y, z, 1.12, 1.5, 0.85, shirt, p, angle)
  add(x, y + 1.19, z, 1.04, 1.13, 1.02, '#e6b593', p, 0, true)
  add(x, y + 1.5, z, 1.09, 0.7, 1.06, '#344054', p, 0, true)
  for (const i of [-1, 1]) {
    const dx = i * 0.34 * Math.cos(angle),
      dz = -i * 0.34 * Math.sin(angle),
      f = 0.7
    add(
      x + dx + f * Math.sin(angle),
      0.72,
      z + dz + f * Math.cos(angle),
      0.42,
      1.4,
      0.44,
      '#40516a',
      p,
      angle,
    )
    add(x + dx * 2, y - 0.05, z + dz * 2, 0.33, 1.02, 0.55, shirt, p, angle)
  }
  occupantId = undefined
}
function chair(p: Place, x: number, z: number, angle: number, color: string, occupied: boolean) {
  const factor = p.kind === 'seat' ? 0.81 : 1
  const wood = muted && p.kind === 'seat' && focusColor ? focusColor : '#78543a',
    oak = muted && p.kind === 'seat' && focusColor ? focusColor : '#c49765'
  const block = (u: number, v: number, y: number, w: number, h: number, d: number, finish: string) => {
    add(
      x + (u * Math.cos(angle) + v * Math.sin(angle)) * factor,
      y,
      z + (v * Math.cos(angle) - u * Math.sin(angle)) * factor,
      w * factor,
      h,
      d * factor,
      finish,
      p,
      angle,
    )
  }
  // Four corner legs. The rear pair continues up as stiles supporting the timber back.
  for (const i of [-1, 1]) {
    block(i * 0.68, 0.57, 0.56, 0.16, 1.1, 0.16, wood)
    block(i * 0.68, -0.58, 1.24, 0.16, 2.48, 0.16, wood)
    block(i * 0.68, 0, 0.54, 0.1, 0.12, 1.24, oak)
  }
  block(0, 0, 1.08, 1.78, 0.2, 1.55, oak)
  const cushionY = 1.24,
    thickness = 0.18
  block(0, 0.03, cushionY, 1.6, thickness, 1.39, color)
  if (p.kind === 'seat') labelSurfaceY.set(p.id, cushionY + thickness / 2)
  block(0, -0.62, 2.18, 1.71, 0.62, 0.16, oak)
  block(0, -0.64, 2.52, 1.82, 0.13, 0.21, wood)
  block(0, -0.72, 2.2, 1.32, 0.28, 0.06, color)
  if (occupied && !props.scene.escape) person(x, z, p, angle)
}
function sofa(p: Place, x: number, z: number, fill: string) {
  const sign = p.angle === 90 ? 1 : -1
  roomBox(p, 0.5, 1, muted && focusColor ? focusColor : '#456e70')
  add(x + sign * 1.3, 1.65, z, 0.64, 2.38, p.h, '#477774', p)
  const end = z < center(byId.get(p.parent)!).y ? -1 : 1
  const cushionY = 1.22,
    thickness = 0.49
  add(x - sign * 0.31, cushionY, z - end * 0.16, 2.62, thickness, p.h - 0.4, fill, p)
  labelSurfaceY.set(p.id, cushionY + thickness / 2)
  add(x, 1.45, z + end * (p.h / 2 - 0.17), p.w, 0.95, 0.34, '#517e75', p)
  add(x + sign * 0.78, 1.94, z, 0.48, 1.27, p.h - 0.045, '#7aa99c', p)
}
function readingTable(p: Place, x: number, z: number, color: string) {
  table(p, x, z, p.w, p.h, color)
  for (const i of [-1, 1])
    add(x - 0.45 + i * 0.5, 2.18, z - 0.43, 0.97, 0.12, 1.42, i === 1 ? '#fffaf1' : '#f6f1df', p)
  add(x + 0.7, 2.37, z + 1.4, 0.63, 0.58, 0.63, '#7aa899', p)
}
function table(p: Place, x: number, z: number, w: number, d: number, color: string) {
  add(x, 1.9, z, w, 0.46, d, color, p)
  for (const i of [-1, 1])
    for (const j of [-1, 1])
      add(x + i * (w / 2 - 0.55), 0.9, z + j * (d / 2 - 0.55), 0.4, 1.8, 0.4, '#8192a7', p)
}
function localBox(p: Place) {
  const { x, y: z } = center(p),
    { offset } = face(p)
  return (
    u: number,
    v: number,
    y: number,
    w: number,
    h: number,
    d: number,
    paint: string,
    round = false,
  ) => {
    const q = offset(u, v)
    add(x + q.x, y, z + q.y, w, h, d, paint, p, (p.angle * Math.PI) / 180, round)
  }
}
function furnishing(p: Place, color: (base: string) => string) {
  const block = localBox(p),
    { width: w, depth: d, arm, cushions } = face(p)
  if (p.kind === 'gate') {
    const light = '#40e9bb'
    block(0, 0, 1.36, w, 2.72, d, '#607788')
    block(0, 0, 2.78, w + 0.09, 0.2, d, '#ccdade')
    for (const edge of [-1, 1]) {
      block(edge * (w / 2 + 0.03), 0.26, 1.53, 0.05, 1.52, 1.72, '#9fb7c6')
      block(edge * (w / 2 + 0.04), 0.29, 2.32, 0.05, 0.075, 1.8, light)
      block(edge * (w / 2 + 0.06), 0.76, 1.58, 0.07, 1.54, 0.38, '#95d8dc')
    }
    for (const side of [-1, 1]) {
      block(0, side * (d / 2 - 0.05), 1.38, w + 0.015, 2.54, 0.16, '#324957')
      block(0, side * (d / 2 + 0.035), 2.35, 0.29, 0.6, 0.07, light)
    }
    if (p.design === 'reader') {
      block(0, -1.1, 3.32, 0.17, 0.9, 0.23, '#485965')
      block(0, -1.12, 4.04, 0.91, 1.27, 0.22, '#273b51')
      block(0, -1.245, 4.03, 0.7, 0.87, 0.045, '#82bfcf')
      block(0, -1.3, 4.2, 0.29, 0.32, 0.14, '#eaf6ef', true)
      block(0, -1.29, 3.88, 0.45, 0.3, 0.14, '#eaf6ef', true)
      block(0, -1.26, 4.56, 0.16, 0.16, 0.08, light, true)
      block(0, -0.97, 4.12, 0.54, 0.14, 0.09, light)
      block(0, 0.94, 2.92, 0.26, 0.06, 0.5, light)
    }
    return
  }
  if (p.kind === 'entrance' || p.kind === 'exit') {
    // Sliding leaves telescope into wall pockets outside the clear width.
    block(0, -0.23, 0.09, w, 0.17, 1.64, '#9cb9bf')
    block(0, 1.29, 0.1, w - 0.2, 0.16, 1.56, color('#449e90'))
    for (let j = 0; j < 5; j++) block(0, 0.68 + 0.3 * j, 0.2, w - 0.7, 0.04, 0.055, '#abd7ce')
    const glass = Math.min(2.25, w * 0.16)
    for (const side of [-1, 1]) {
      block(side * (w / 2 - 0.15), -0.45, 3.82, 0.4, 7.65, 1.08, '#3a566c')
      for (let j = 0; j < 2; j++) {
        const u = side * (w / 2 + glass * 0.5 - 0.45 - j * 0.28),
          v = -1.02 + 0.42 * j
        block(u, v, 3.54, glass, 6.95, 0.11, j ? '#a0d7dd' : '#84bbc7')
        block(u, v, 3.45, glass, 0.32, 0.19, '#e9fffa')
        block(u - side * glass * 0.5, v, 3.55, 0.16, 7.1, 0.24, '#3d7184')
        block(u - side * glass * 0.38, v + 0.14, 3.06, 0.115, 1.52, 0.15, '#edeff2')
      }
    }
    block(0, -0.42, 7.38, w + 1, 0.85, 1.12, color('#146e67'))
    for (const side of [-1, 1]) block(0, -0.42 + side * 0.58, 7.4, w * 0.43, 0.14, 0.07, '#9ffff1')
    block(0, -1.18, 7.91, w + glass * 1.55, 0.22, 2.38, '#8ec6cc')
    block(0, -2.36, 7.92, w + glass * 1.56, 0.38, 0.24, '#38657a')
    return
  }
  if (p.kind === 'water') {
    block(0, -0.25, 2.54, w, 5.08, d - 0.5, '#60748a')
    block(0, d / 2 - 0.29, 3, w - 0.48, 2.18, 0.38, '#20384a')
    block(0, d / 2 - 0.25, 1, w - 0.16, 1.92, 0.5, color('#c8e2ed'))
    block(0, d / 2 - 0.28, 4.66, w - 0.12, 0.94, 0.55, color('#b9e3f0'))
    for (const side of [-1, 1]) {
      block(side * 0.88, d / 2 - 0.24, 3.98, 0.36, 0.53, 0.42, '#e0e9ee')
      block(side * 0.88, d / 2 + 0.002, 4.6, 0.46, 0.23, 0.12, side === 1 ? '#dc765d' : '#1d96de')
      block(side * 0.88, d / 2 - 0.19, 2, 1.2, 0.2, 0.46, '#88afc4')
    }
    return
  }
  if (p.design === 'tea' || p.design === 'waiting-tea') {
    block(0, 0, 1.21, w, 0.27, d, color('#e1b882'))
    block(0, 0, 0.57, w * 0.69, 1.08, d * 0.64, '#976e4a')
    block(-0.31, 0.09, 1.42, 0.8, 0.12, 0.96, '#457582')
    block(0.4, -0.2, 1.53, 0.51, 0.5, 0.53, '#fff6e1', true)
    return
  }
  const soft = p.design === 'waiting-sofa' || p.design?.startsWith('soft-')
  const fabric = soft ? '#67998d' : '#558b94',
    pad = color(soft ? '#a2c7b7' : '#8fb9bd')
  block(0, 0, 0.54, w - 0.32, 0.56, d - 0.32, '#76573e')
  block(0, 0, 0.86, w, 0.56, d, fabric)
  block(0, -d / 2 + 0.22, 1.77, w, 1.68, 0.44, fabric)
  const a = arm(-1) ? 0.42 : 0.02,
    b = arm(1) ? 0.42 : 0.02,
    span = (w - a - b) / cushions
  for (let j = 0; j < cushions; j++) {
    const u = -w / 2 + a + (j + 0.5) * span
    block(u, 0.35, 1.27, span - 0.075, 0.49, d - 0.78, pad)
    block(u, -d / 2 + 0.61, 2.08, span - 0.055, 1.42, 0.57, soft ? '#84b4a3' : '#71a6ae')
  }
  for (const sign of [-1, 1])
    if (arm(sign)) {
      block(sign * (w / 2 - 0.22), 0.08, 1.53, 0.43, 1.22, d - 0.19, fabric)
      if (soft && p.angle === 180)
        block(sign * (w / 2 - 0.9), -0.09, 1.95, 1.12, 1.17, 0.76, '#edb573', true)
    }
}
function make(p: Place) {
  focusColor = accent(p, props.scene)
  light = isLit(p, props.scene.darkZones)
  const sc = props.scene,
    { x, y: z } = center(p),
    s = contents(p, sc.state, sc.now),
    color = (base: string) => focusColor ?? base
  switch (p.kind) {
    case 'zone': {
      const thickness = 0.05
      if (p.id.endsWith('-Z03')) labelSurfaceY.set(p.id, thickness)
      if (p.floor === 'F01') {
        for (const t of sc.objects)
          if (t.parent === p.id && t.design === 'waiting-tea') {
            const { x: xx, y: zz } = center(t)
            add(xx, 0.085, zz, 8.7, 0.09, 13.52, '#dbd1be', t)
            for (const sign of [-1, 1])
              add(xx + sign * 3.99, 0.142, zz, 0.11, 0.048, 12.28, '#f6ecdb', t)
          }
      }
      if (p.design === 'salon') {
        roomBox(p, thickness / 2, thickness, color('#eee7d7'))
        for (const delta of [0, 12.7]) {
          add(x, 0.075, p.y + 6.63 + delta, 8.56, 0.08, 12.4, '#dbd1be', p)
          for (const side of [-1, 1])
            add(x + side * 3.94, 0.13, p.y + 6.63 + delta, 0.15, 0.045, 12.24, '#f6ecdb', p)
        }
      } else
        roomBox(p, thickness / 2, thickness, color(zoneFills[Number(p.id.slice(-2)) - 1] || '#edf2f7'))
      break
    }
    case 'column':
      roomBox(p, 2.4, 4.8, '#90a3bb')
      roomBox(p, 4.84, 0.12, '#f1f6fc')
      break
    case 'window': {
      // The plan stores only the footprint; these elevations are from the finished floor.
      const sill = 3,
        head = 7,
        rail = 0.2,
        paneHeight = head - sill - 2 * rail,
        across = p.w > p.h,
        span = across ? p.w : p.h,
        y = (sill + head) / 2
      roomBox(p, sill / 2, sill, '#9babbf')
      for (const bottom of [sill, head - rail]) roomBox(p, bottom + rail / 2, rail, '#6e8ba7')
      add(
        x,
        y,
        z,
        across ? span - 2 * rail : 0.14,
        paneHeight,
        across ? 0.14 : span - 2 * rail,
        '#76b9d0',
        p,
      )
      for (let i = 0; i <= 4; i++) {
        const along = (i / 4 - 0.5) * (span - rail)
        add(
          x + (across ? along : 0),
          y,
          z + (across ? 0 : along),
          across ? rail : p.w,
          paneHeight,
          across ? p.h : rail,
          i === 0 || i === 4 ? '#6e8ba7' : '#e8f5ff',
          p,
        )
      }
      break
    }
    case 'partition': {
      // Cutaway wall height keeps furniture visible at the default camera pitch.
      if (p.design === 'reading') {
        roomBox(p, 2.42, 4.84, '#a39679')
        roomBox(p, 4.88, 0.13, '#d6ba89')
        for (const s of [-1, 1]) {
          add(x + s * 0.15, 3.49, z, 0.06, 2.42, p.h - 0.45, '#84a5a0', p)
          add(x + s * 0.18, 4.56, z, 0.08, 0.15, p.h - 0.62, '#e8dcb8', p)
        }
        break
      }
      if (p.design === 'sill') {
        roomBox(p, 1.4, 2.8, '#9babbf')
        roomBox(p, 2.9, 0.2, '#cbd9e7')
        break
      }
      if (p.design === 'riser') {
        roomBox(p, 2.46, 4.92, '#9aa7b4')
        roomBox(p, 5.11, 0.37, '#d5dfe8')
        for (const sign of [-1, 1]) add(x + 1.35 * sign, 5.35, z, 1.54, 0.12, p.h - 2.6, '#bccad7', p)
        break
      }
      const glass = p.design === 'glazed'
      roomBox(p, glass ? 0.62 : 2.51, glass ? 1.24 : 5.02, glass ? '#647789' : '#94a6b9')
      if (glass) {
        const across = p.w > p.h
        const sections = Math.ceil(Math.max(p.w, p.h) / 5.6)
        for (let i = 0; i <= sections; i++) {
          const f = i / sections - 0.5
          add(
            x + (across ? (p.w - 0.25) * f : 0),
            2.46,
            z + (across ? 0 : (p.h - 0.25) * f),
            0.25,
            4.92,
            0.25,
            '#476177',
            p,
          )
        }
        roomBox(p, 2.4, 0.21, '#9dcbd6')
        roomBox(p, 4.92, 0.23, '#486277')
      }
      roomBox(p, 5.15, 0.26, glass ? '#c0e6eb' : '#e0e8f0')
      break
    }
    case 'planter':
      roomBox(p, 0.52, 1.05, '#c29b77')
      add(x, 1.58, z, 1.92, 2.35, 1.73, '#4a9d78', p, 0, true)
      add(x + 0.46, 2, z + 0.26, 1.32, 1.52, 1.38, '#89bf85', p, 0, true)
      break
    case 'atrium':
    case 'booth': {
      const atr = p.kind === 'atrium',
        r = p.w / 2,
        segments = atr ? 44 : 18
      const sweep = atr ? Math.PI * 2 : Math.PI * 1.55
      for (let i = 0; i < segments && p.design !== 'void'; i++) {
        const angle = ((i + 0.5) * sweep) / segments + (atr ? 0 : Math.PI * 0.73),
          size = 2 * r * Math.tan(sweep / segments / 2)
        const xx = x + Math.cos(angle) * (r - 0.45),
          zz = z + Math.sin(angle) * (r - 0.45)
        add(
          xx,
          atr ? 0.85 : 1.15,
          zz,
          0.5,
          atr ? 1.7 : 2.3,
          size,
          atr ? '#718990' : '#527f83',
          p,
          -angle,
        )
        if (!atr)
          add(
            x + Math.cos(angle) * (r - 1.27),
            1,
            z + Math.sin(angle) * (r - 1.27),
            1.5,
            0.44,
            size * 0.74,
            '#91b9b1',
            p,
            -angle,
          )
      }
      if (atr) {
        const base = p.design === 'void' ? -(levelOf(p.floor) - 1) * storeyHeight : 0
        if (base < 0) group.add(atrium.show(p, base, muted, p.id === sc.selected))
        // Planting and the shallow pool live at F01 elevation even when viewed from F08.
        for (let i = 0; i < 40; i++) {
          const a = (i * Math.PI) / 20
          const bed = (radius: number, height: number, w: number, h: number, finish: string) =>
            add(
              x + Math.cos(a) * radius,
              base + height,
              z + Math.sin(a) * radius,
              w,
              h,
              (radius + w / 2) * 0.158,
              finish,
              p,
              -a,
            )
          bed(7.2, 0.06, 4.45, 0.14, i % 2 ? '#88b691' : '#80ab86')
          bed(4.92, 0.18, 0.35, 0.4, '#e6d2ab')
          bed(3.17, 0.2, 0.36, 0.46, i % 2 ? '#789c94' : '#91aaa1')
          const r = 8.3 - (i % 3) * 0.57
          add(
            x + Math.cos(a) * r,
            base + 0.6,
            z + Math.sin(a) * r,
            1.85,
            1.27,
            1.81,
            i % 2 ? '#579776' : '#90bf79',
            p,
            0,
            true,
          )
        }
        add(x, base + 0.18, z, 6.56, 0.26, 6.56, '#67b9bf', p, 0, true)
        for (const [u, v, r] of [
          [-1.54, 0.6, 0.88],
          [-0.95, 1.25, 0.54],
          [1.23, -1.45, 0.68],
        ])
          add(x + u, base + 0.34, z + v, r, 0.11, r, '#318e70', p, 0, true)
        for (let i = 0; i < 9; i++) {
          const a = 0.25 + i * 0.7,
            xx = x + Math.cos(a) * (6.73 + (i % 2) * 0.35),
            zz = z + Math.sin(a) * (6.73 + (i % 2) * 0.35)
          add(xx, base + 1.3, zz, 0.58, 2.6, 0.58, '#8c7757', p)
          add(xx, base + 3.2 + (i % 2), zz, 3.66, 4.6, 3.72, i % 2 ? '#6aad83' : '#3a8263', p, 0, true)
          add(
            xx - 0.81,
            base + 4.36 + (i % 2),
            zz + 0.48,
            2.43,
            2.84,
            2.62,
            i % 3 ? '#86bd82' : '#b0c87c',
            p,
            0,
            true,
          )
          add(xx + 1.18, base + 3.54, zz - 0.54, 1.94, 2.81, 2.14, '#529b72', p, 0, true)
        }
      } else add(x, 1.55, z, 2.6, 0.4, 2.6, '#ead7b7', p)
      break
    }
    case 'freight':
      roomBox(p, 0.16, 0.3, color('#b69563'))
      // Lettering rests on the canopy so the shaft wall cannot hide the B01 sign.
      roomBox(p, 5.5, 0.22, color('#d8b783'))
      for (const sign of [-1, 1]) add(x + sign * (p.w / 2 - 0.25), 2.7, z, 0.5, 5.4, p.h, '#8e795c', p)
      add(x, 2.7, p.y + p.h - 0.25, p.w, 5.4, 0.5, '#8e795c', p)
      add(x, 5.4, p.y + 0.18, p.w, 0.4, 0.4, '#c79542', p)
      break
    case 'dock':
      roomBox(p, 0.17, 0.3, color('#bc8d48'))
      for (let i = 0; i < 4; i++)
        add(p.x + 0.9 + i * 0.61, 0.36, z, 0.25, 0.08, p.h - 0.28, '#fae4b6', p, 0.3)
      break
    case 'locker':
      roomBox(p, 2, 4, color('#b18d64'))
      for (let j = 0; j < Math.floor(p.w / 2); j++)
        for (let i = 0; i < 2; i++)
          add(p.x + 1 + j * 2, 1 + i * 2, p.y + p.h + 0.1, 1.8, 1.8, 0.19, '#e1d5b9', p)
      break
    case 'periodical':
      roomBox(p, 1.25, 2.5, '#b69572')
      roomBox(p, 2.55, 0.2, '#d9c5a2')
      for (let j = 0; j < p.h - 1; j += 1.3)
        add(x, 2.82, p.y + j + 0.7, p.w * 0.75, 0.4, 0.84, '#7d9cb5', p)
      break
    case 'printer':
      roomBox(p, 1.23, 2.4, color('#8193ab'))
      roomBox(p, 2.48, 0.3, color('#eaf2f6'))
      add(x, 2.73, z, p.w * 0.7, 0.27, p.h * 0.48, '#405978', p)
      break
    case 'door':
      roomBox(p, 0.05, 0.08, color('#d1dee7'))
      if (p.design === 'staff') {
        const frame = color('#28655e')
        for (const sign of [-1, 1])
          add(x, 3.47, z + sign * (p.h / 2 - 0.1), p.w + 0.1, 6.94, 0.2, frame, p)
        add(x, 6.98, z, p.w + 0.1, 0.32, p.h, frame, p)
        // The leaf opens inward. Its clear side faces the staff route.
        add(x + p.h / 2, 3.32, p.y + 0.15, p.h, 6.6, 0.19, '#588a81', p)
        add(x + p.h / 2, 4.45, p.y + 0.15, p.h - 1.2, 2.15, 0.21, '#b4e3e2', p)
        add(x + p.h - 0.55, 3.1, p.y + 0.34, 0.75, 0.12, 0.2, '#dae3ef', p)
        add(p.x - 0.12, 3.36, p.y + p.h + 0.8, 0.24, 1.36, 0.77, '#293d54', p)
        add(p.x - 0.26, 3.67, p.y + p.h + 0.8, 0.04, 0.18, 0.52, '#77f8ca', p)
      }
      break
    case 'aisle':
      if (p.design === 'arc') concourse(p, color('#d1dee7'))
      else roomBox(p, 0.05, 0.08, color('#d1dee7'))
      break
    case 'wall':
      roomBox(p, 1.35, 2.7, '#abb9cd')
      roomBox(p, 2.75, 0.15, '#f6f9ff')
      break
    case 'desk': {
      if (p.design === 'alcove') {
        readingTable(p, x, z, color('#e5bf88'))
        break
      }
      const vertical = p.angle === 90 || p.angle === 270,
        double = p.design === 'lamp'
      const sign = p.angle === 180 || p.angle === 270 ? -1 : 1
      const length = vertical ? p.h : p.w,
        depth = vertical ? p.w : p.h,
        n = p.capacity! / (double ? 2 : 1)
      table(p, x, z, p.w, p.h, color(double ? '#dbb585' : '#e3ca9f'))
      const local = (
        along: number,
        side: number,
        y: number,
        w: number,
        h: number,
        d: number,
        paint: string,
      ) => {
        add(
          x + (vertical ? side : along),
          y,
          z + (vertical ? along : side),
          vertical ? d : w,
          h,
          vertical ? w : d,
          paint,
          p,
        )
      }
      const back = double ? 0 : -sign * (depth / 2 - 0.08)
      const material = p.power ? '#517e7d' : '#788b9e'
      if (p.design !== 'bar' && p.design !== 'wallBar')
        local(
          0,
          back,
          double ? 2.37 : 2.78,
          length,
          double ? 0.56 : 1.52,
          0.17,
          double ? '#926c41' : material,
        )
      for (let j = 0; j <= n; j++) {
        const start = -length / 2 + (j * length) / n
        if (!double && p.design !== 'bar' && p.design !== 'wallBar')
          local(start, 0, 2.71, 0.13, 1.3, depth, material)
        if (j === n) break
        const pos = start + length / n / 2
        if (double) {
          local(pos, 0, 2.96, 0.12, 1.47, 0.12, '#8e6a3e')
          local(pos, 0, 3.72, 1.42, 0.32, 0.74, '#146656')
          local(pos, 0, 3.51, 1.3, 0.12, 0.58, '#ffe699')
        }
        if (p.power) {
          for (const side of double ? [-1, 1] : [sign]) {
            const offset = double ? side * 0.55 : -side * 0.53
            local(pos - 0.62, offset, 2.19, 0.58, 0.14, 0.39, '#f7faf7')
            for (const s of [-1, 1])
              local(pos - 0.62 + 0.11 * s, offset, 2.27, 0.057, 0.025, 0.14, '#24736a')
          }
        }
      }
      break
    }
    case 'seat': {
      const fill = color('#91b7be')
      if (p.design === 'sofa') {
        sofa(p, x, z, !sc.escape && fill === '#22c55e' ? '#96c4b6' : fill)
        if (s.used && !sc.escape) person(x, z, p, Math.PI + (p.angle * Math.PI) / 180)
        break
      }
      chair(
        p,
        x,
        z,
        Math.PI + (p.angle * Math.PI) / 180,
        !sc.escape && fill === '#22c55e' ? (p.power ? '#218d83' : '#65a48c') : fill,
        s.used,
      )
      break
    }
    case 'room':
    case 'office': {
      const floorY = 0.08,
        thickness = 0.08
      roomBox(p, floorY, thickness, color('#dae5f1'))
      if (p.kind === 'office') labelSurfaceY.set(p.id, floorY + thickness / 2)
      const layout = meetingLayout(p)
      table(p, x, z, layout.width, layout.length, '#e6cda8')
      for (const [i, spot] of layout.centers.entries()) {
        chair(
          p,
          x + spot.x,
          z + spot.z,
          spot.x < 0 ? Math.PI / 2 : -Math.PI / 2,
          '#7486be',
          s.used && i < (s.slot?.people ?? 0),
        )
      }
      if (p.kind === 'room') {
        add(x, 3.4, z + layout.screen, 7.2, 4.3, 0.4, '#263957', p)
        add(x, 3.5, z + layout.screen - Math.sign(layout.screen) * 0.22, 6.7, 3.65, 0.15, '#698ae2', p)
      } else {
        add(x, 1.5, z + layout.screen, 8.2, 3, 0.98, '#bb9663', p)
        for (let i = 0; i < 4; i++)
          add(
            x - 3.05 + 2 * i,
            1.5,
            z + layout.screen - Math.sign(layout.screen) * 0.53,
            1.94,
            2.7,
            0.12,
            '#e3d1ae',
            p,
          )
      }
      break
    }
    case 'shelf':
    case 'storage': {
      const wood = color(p.kind === 'shelf' ? '#a17d59' : '#78869d')
      const n = p.kind === 'shelf' ? levels : 4,
        h = 1.4
      for (let j = 0; j <= n; j++) add(x, j * h + 0.16, z, p.w, 0.27, p.h, wood, p)
      for (const d of [-1, 1]) add(x, (n * h) / 2, z + d * (p.h / 2 - 0.18), p.w, n * h, 0.36, wood, p)
      add(x, (n * h) / 2, z, 0.22, n * h, p.h, wood, p)
      if (p.kind === 'shelf' && s.shelf) {
        const available = p.private ? Math.ceil(s.shelf.available / 20) : s.shelf.available
        for (let tier = 0; tier < n; tier++)
          for (
            let slot = 0;
            slot < (s.shelf.tiers?.[tier] ?? Math.min(12, Math.max(0, available - tier * 12)));
            slot++
          ) {
            const bookColor = ['#506cba', '#188980', '#ce734b', '#78609f', '#d4ab57'][
              (slot + tier + p.id.charCodeAt(p.id.length - 1)) % 5
            ]
            const step = (p.h - 0.8) / (tierCapacity / 2),
              depth = p.w / 2 - 0.22
            const face = slot % 2 ? 1 : -1
            add(
              x + face * (0.14 + depth / 2),
              tier * h + 0.86,
              p.y + 0.4 + (Math.floor(slot / 2) + 0.5) * step,
              depth,
              1.03,
              step * 0.91,
              muted && focusColor ? focusColor : bookColor,
              p,
            )
          }
      } else if (p.kind === 'storage')
        for (let i = 0; i < n; i++)
          for (let j = -1; j <= 1; j++)
            add(x, 0.8 + i * h, z + (p.h / 3) * j, p.w - 0.14, 1, p.h / 3 - 0.46, '#dfbd90', p)
      break
    }
    case 'water':
    case 'gate':
    case 'entrance':
    case 'exit':
      furnishing(p, color)
      break
    case 'lounge':
      if (p.design === 'alcove') readingTable(p, x, z, color('#e5bf88'))
      else if (p.design === 'sofa') {
        sofa(p, x, z, color('#96c4b6'))
      } else {
        furnishing(p, color)
      }
      break
    case 'stair': {
      const { width, depth } = face(p),
        block = localBox(p)
      const rear = 0.36,
        cheek = 0.42
      const run = depth - 5.5,
        stair = (width - 1.35) / 2,
        pitch = run / 10
      const timber = color('#348e82'),
        edge = '#c6e8df'
      // The near landing faces the actual navigation node. The return flight
      // climbs back towards the hall and shares a landing with the first.
      // Fit the platform *inside* the three walls. Its previous full-depth
      // solid occupied the same back and side faces as the enclosure.
      const span = width - 2 * cheek,
        landing = 2.3 - rear
      block(0, rear / 2, 0.08, span, 0.16, depth - rear, color('#237065'))
      const back = -depth / 2 + rear + landing / 2
      block(0, back, storeyHeight / 4 - 0.03, span, storeyHeight / 2 - 0.06, landing, timber)
      block(0, back, storeyHeight / 2, span, 0.12, landing, edge)
      for (const side of [-1, 1]) {
        const u = (side * (stair + 0.25)) / 2
        for (let j = 0; j < 10; j++) {
          const v = depth / 2 - 3.2 - (j + 0.5) * pitch
          const h = (storeyHeight / 20) * (side < 0 ? j + 1 : 20 - j)
          block(u, v, h / 2, stair, h, pitch, timber)
          block(u, v - side * (pitch / 2 - 0.072), h + 0.035, stair, 0.085, 0.144, edge)
          const a = side * 0.24
          block(a, v, h + 1.75, 0.18, 0.23, pitch + 0.03, '#d7e3de')
          if (j % 2 === 0) block(a, v, h + 0.9, 0.12, 1.8, 0.13, '#384f60')
        }
        block((side * (width - cheek)) / 2, rear / 2, 2.45, cheek, 4.9, depth - rear, '#8fa3b5')
        block((side * (width - cheek)) / 2, rear / 2, 4.98, cheek, 0.16, depth - rear, '#dfe6ee')
      }
      block(0, -depth / 2 + rear / 2, 3.08, width, 6.16, rear, '#889faf')
      block(0, -depth / 2 + rear / 2, 6.24, width, 0.16, rear, '#dfe6ee')
      block((stair + 0.25) / 2, depth / 2 - 1.6, storeyHeight - 0.16, stair + 0.24, 0.32, 3.2, edge)
      block(0, depth / 2 - 0.26, 0.17, 5.4, 0.07, 0.42, edge)
      break
    }
    case 'lift': {
      const { width, depth } = face(p),
        block = localBox(p)
      const colorRail = color('#455b72')
      const count = levelOf(p.floor)
      const pit = count * storeyHeight + 2.4
      // Butt-jointed walls sit inside the slab opening. Structural bands
      // project on both faces instead of sharing a plane with the shaft.
      const ring = (y: number, h: number, inset: number, t: number, front: string, side = front) => {
        const w = width - 2 * inset,
          d = depth - 2 * inset
        for (const sign of [-1, 1]) {
          block((sign * (w - t)) / 2, 0, y, t, h, d, side)
          block(0, (sign * (d - t)) / 2, y, w - 2 * t, h, t, front)
        }
      }
      block(0, 0, -pit - 0.2, width - 0.28, 0.4, depth - 0.28, '#35495a')
      ring(-pit / 2, pit, 0.14, 0.19, '#8ea1af', '#8498a8')
      ring(-0.1, 0.24, 0.025, 0.36, colorRail)
      for (let i = 1; i <= count; i++) ring(-i * storeyHeight, 0.4, 0.05, 0.33, '#526a7b')
      block(0, depth / 2 - 0.17, 0.024, width - 0.86, 0.032, 0.54, '#e6b769')
      break
    }
    case 'kiosk':
      roomBox(p, 1, 2, color('#5c69b5'))
      add(x, 3.4, z, 4, 2.5, 0.6, '#273f66', p)
      add(x, 3.4, z + 0.36, 3.6, 2.2, 0.15, '#a2d8fb', p)
      break
    case 'counter':
      roomBox(p, 1.3, 2.6, color('#627bb7'))
      roomBox(p, 2.7, 0.35, muted ? color('#e7d1b0') : '#e7d1b0')
      for (const dx of [-6, 6]) add(x + dx, 3.7, z, 3.5, 2, 0.4, '#354965', p)
      break
    case 'restroom': {
      const sign = p.angle === 180 ? -1 : 1
      roomBox(p, 0.06, 0.12, color('#d8e4ee'))
      for (const side of [-1, 1]) {
        add(x + side * (p.w / 2 - 0.21), 1.6, z, 0.42, 3.2, p.h, '#98aabd', p)
        add(x + side * (p.w / 4 + 1), 1.6, z + (sign * p.h) / 2, p.w / 2 - 2, 3.2, 0.42, '#98aabd', p)
      }
      add(x, 1.6, z - (sign * p.h) / 2, p.w, 3.2, 0.42, '#98aabd', p)
      for (let j = 0; j < 7; j++) {
        add(p.x + 4.04 * j + 0.5, 1.45, z - sign * (p.h / 2 - 2.5), 0.18, 2.9, 5, '#a1b3c5', p)
        add(p.x + 4.04 * j + 2.38, 0.7, z - sign * (p.h / 2 - 2), 1.6, 1.34, 2, '#ffffff', p)
      }
      break
    }
  }
}
function batch(list: Piece[], geo: T.BufferGeometry) {
  if (!list.length) return
  const mesh = new T.InstancedMesh(geo, material, list.length)
  list.forEach((piece, i) => {
    mesh.setMatrixAt(i, piece.matrix)
    mesh.setColorAt(i, piece.color)
    if (piece.sitter) {
      if (!sitters.has(piece.sitter)) sitters.set(piece.sitter, [])
      sitters.get(piece.sitter)!.push({ mesh, index: i, piece })
    }
  })
  mesh.computeBoundingSphere()
  batches.set(mesh, list)
  group.add(mesh)
}
function release() {
  for (const m of batches.keys()) (m as T.InstancedMesh).dispose()
  batches.clear()
  sitters.clear()
  awaySeats = new Set()
  labelSurfaceY.clear()
  group.clear()
  pieces = []
  heads = []
}
function build() {
  if (!ready) return
  release()
  muted = thematic(props.scene)
  focusColor = undefined
  light = true
  sun.color.set(muted ? '#ffffff' : '#fff6eb')
  slabMaterial.color.set(muted ? '#f1f2f4' : '#f2f1eb')
  jointMaterial.color.set(muted ? '#aeb3b9' : '#a4b3c5')
  deck()
  function edge(a: Point, b: Point) {
    add(
      (a.x + b.x) / 2,
      0.57,
      (a.y + b.y) / 2,
      Math.hypot(b.x - a.x, b.y - a.y),
      1.14,
      wallThickness,
      '#9babbf',
      undefined,
      -Math.atan2(b.y - a.y, b.x - a.x),
    )
  }
  for (const [a, b] of facadeSegments(props.scene.floor)) edge(a, b)
  for (const p of props.scene.objects) make(p)
  groundLabels.update(
    props.scene.floor,
    props.scene.objects,
    pieces,
    heads,
    sphere,
    labelSurfaceY,
    muted,
    props.scene.darkZones,
  )
  light = true
  focusColor = props.scene.escape ? '#058768' : '#4f46e5'
  for (const path of props.scene.routes) {
    for (const { x, y, angle } of arrows(path.points)) {
      for (const s of [-0.63, 0.63]) {
        const t = angle + s
        add(
          x - 0.85 * Math.cos(t),
          0.3,
          y - 0.85 * Math.sin(t),
          1.82,
          0.25,
          0.48,
          focusColor,
          undefined,
          -t,
        )
      }
    }
    for (const pt of new Set([path.points[0], path.points.at(-1)!])) {
      add(pt.x, 0.42, pt.y, 1.86, 0.75, 1.86, focusColor, undefined, 0, true)
      add(pt.x, 0.81, pt.y, 0.76, 0.28, 0.76, '#fff', undefined, 0, true)
    }
    for (let i = 1; i < path.points.length; i++) {
      const a = path.points[i - 1],
        b = path.points[i]
      add(
        (a.x + b.x) / 2,
        0.26,
        (a.y + b.y) / 2,
        Math.hypot(b.x - a.x, b.y - a.y) + 0.25,
        0.24,
        0.7,
        focusColor,
        undefined,
        -Math.atan2(b.y - a.y, b.x - a.x),
      )
    }
  }
  batch(pieces, geometry)
  batch(heads, sphere)
  refreshMotion()
  render()
}
const cam = useCamera(
  true,
  () => props.scene.floor,
  (pose) => {
    if (!renderer || !camera) return
    projection.value = pose
    const { width, height, scale, cx, cy, bearing, tilt, x, y } = pose
    camera.left = -cx / scale
    camera.right = (width - cx) / scale
    camera.top = cy / scale
    camera.bottom = -(height - cy) / scale
    const reach = 300 * Math.sin(tilt)
    camera.position.set(
      x + reach * Math.sin(bearing),
      300 * Math.cos(tilt),
      y + reach * Math.cos(bearing),
    )
    camera.lookAt(x, 0, y)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    groundLabels.showDetails(
      scale / mapLabelPixels > mapDetailScale,
      scale / mapLabelPixels > mapSeatScale,
    )
    emit('scale', pose.zoom)
    render()
  },
  pick,
)
const { focus, viewpoint, change } = cam
function resize() {
  if (!host.value || !renderer) return
  const w = host.value.clientWidth,
    h = host.value.clientHeight
  if (!w || !h) return
  renderer.setSize(w, h)
  cam.resize(w, h)
}
function pick(pt: Point) {
  if (!ready || !host.value) return
  const id = overlayRef.value?.pick(pt) ?? insight.value?.pick(pt)
  const target = id && byId.get(id)
  if (target) {
    emit('select', target)
    return
  }
  raycaster.setFromCamera(
    new T.Vector2((pt.x / host.value.clientWidth) * 2 - 1, 1 - (pt.y / host.value.clientHeight) * 2),
    camera,
  )
  for (const hit of raycaster.intersectObjects([...group.children, ...live.meshes], true)) {
    const p: Place | undefined =
      hit.object.userData.place ??
      batches.get(hit.object)?.[hit.instanceId ?? -1]?.object ??
      live.hit(hit.object, hit.instanceId ?? -1)
    if (p?.kind === 'gate') {
      emit('select', byId.get(p.parent)!)
      break
    }
    if (p && !isFixture(p) && !isRoomDoor(p) && (!p.private || props.scene.internal)) {
      emit('select', p)
      break
    }
  }
}
function fail() {
  if (alive) emit('fail', '当前设备无法显示 3D，已切回平面图。')
}
onMounted(() => {
  try {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75))
    renderer.domElement.addEventListener('webglcontextlost', fail)
    host.value!.appendChild(renderer.domElement)
    camera = new T.OrthographicCamera(-70, 70, 50, -50, 0.1, 800)
    sun.position.set(-40, 92, 28)
    scene.add(
      group,
      groundLabels.group,
      surfaces.group,
      ...live.meshes,
      new T.HemisphereLight('#ffffff', '#c1cfdf', 1.8),
      sun,
    )
    ready = true
    updateStatuses()
    resize()
    build()
    const p = byId.get(props.scene.selected)
    if (props.initialView?.floor === props.scene.floor) cam.restore(props.initialView)
    else
      focus(
        props.scene.routes.length ? undefined : p,
        p && !props.scene.routes.length ? (p.kind === 'seat' ? 8 : p.kind === 'desk' ? 6 : 2) : 1,
      )
    observer = new ResizeObserver(resize)
    observer.observe(host.value!)
  } catch (e) {
    console.warn(e)
    fail()
  }
})
function updateStatuses() {
  if (!renderer || !ready) return
  surfaces.update(props.scene.marks, renderer.getPixelRatio())
  render()
}
watch(() => props.scene.marks, updateStatuses)
watch(() => props.scene.signature, build)
onBeforeUnmount(() => {
  alive = false
  ready = false
  cancelAnimationFrame(drawId)
  observer?.disconnect()
  release()
  live.dispose()
  atrium.dispose()
  surfaces.dispose()
  for (const mesh of sectors.values()) {
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
  sectors.clear()
  groundLabels.dispose()
  for (const label of markers.values()) label.remove()
  markers.clear()
  slab?.geometry.dispose()
  slabMaterial.dispose()
  jointGeometry.dispose()
  jointMaterial.dispose()
  material.dispose()
  geometry.dispose()
  sphere.dispose()
  renderer?.domElement.removeEventListener('webglcontextlost', fail)
  renderer?.dispose()
  renderer?.forceContextLoss()
})
defineExpose({
  focus,
  change,
  viewpoint,
  overview: cam.overview,
  lookDown: cam.lookDown,
  inspectLift: (p: Place) =>
    cam.inspectLift(p, (labels.find((v) => v.p.id === p.id)?.car.relative ?? 0) * storeyHeight),
})
</script>
<template>
  <div
    ref="host"
    class="viewport three-viewport"
    aria-label="3D 楼层地图"
    tabindex="0"
    v-on="cam.events"
  >
    <InformationOverlay
      ref="insight"
      v-if="projection && props.scene.layers.length"
      :frame="projection"
      :scene="props.scene"
      three
    />
    <StatusOverlay
      ref="overlayRef"
      v-if="props.scene.marks.length && projection"
      three
      :marks="props.scene.marks"
      :frame="projection"
    />
  </div>
</template>
