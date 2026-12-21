<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { Application, Container, Graphics, Text } from 'pixi.js'
import type { Scene, MapViewpoint } from './model'
import { hitTest, tint, zoneFills, zoneInks, info, meetingLayout, arrows, face } from './model'
import { useMotion, shirts, type Motion } from './motion'
import { useCamera } from './camera'
import {
  liftCode,
  readerSeed,
  center,
  byId,
  floorOutline,
  facadeSegments,
  rad,
  eastOrigin,
  toEast,
  corners,
  metres,
  court,
  ringPoint,
} from '../store'
import type { Point, Place } from '../store'
const props = defineProps<{ scene: Scene; initialView?: MapViewpoint }>()
const emit = defineEmits<{ select: [place: Place]; scale: [zoom: number]; fail: [message: string] }>()
const host = ref<HTMLElement>()
let app: Application | undefined,
  stage: Container,
  observer: ResizeObserver | undefined,
  disposed = false
let pedestrians: Graphics | undefined, seatedLayer: Container | undefined
const seated = new Map<string, Graphics>()
let hiddenReaders = new Set<string>()
function seatVisibility() {
  // Keep the small-scale status colours and the close-up seat numbers legible.
  if (seatedLayer) seatedLayer.visible = drawingScale > 0.67 && drawingScale <= 1.75
}
type CarView = { label: Text; body: Graphics; light: Graphics }
const liveCars = new Map<string, CarView>()
const refreshMotion = useMotion(() => props.scene, animate)
function animate({ cars, readers, away }: Motion) {
  if (!app || disposed || !pedestrians) return
  for (const id of new Set([...hiddenReaders, ...away])) {
    const mark = seated.get(id)
    if (mark) mark.visible = !away.has(id)
  }
  hiddenReaders = away
  for (const car of cars) {
    const view = liveCars.get(car.code)
    if (!view) continue
    const at = Math.max(0, 1 - Math.abs(car.relative))
    const text = car.label
    if (view.label.text !== text) view.label.text = text
    view.label.alpha = car.disabled ? 1 : 0.38 + 0.62 * Math.abs(Math.cos(Math.PI * car.level))
    view.body.alpha = car.disabled ? 0.25 : 0.47 + 0.53 * at
    view.light.alpha = car.disabled ? 0 : 0.08 + 0.92 * at * car.open
  }
  const people = pedestrians.clear()
  for (const p of readers) {
    if (p.cabin) {
      p.fade = Math.max(0, 1 - Math.abs(cars.find((c) => c.code === p.cabin)!.relative))
      if (!p.fade) continue
    }
    const x = p.x * U,
      y = p.y * U,
      scale = Math.min(1.88, Math.max(1, 0.48 / drawingScale))
    const c = Math.cos(p.angle),
      s = Math.sin(p.angle)
    const shirt = shirts[p.seed % shirts.length]
    const step = p.moving ? Math.sin(p.phase) * 0.46 : 0
    function dot(u: number, v: number, r: number, color: string) {
      const px = x + (u * c + v * s) * U * scale,
        py = y + (v * c - u * s) * U * scale
      people.circle(px, py, r * U * scale).fill({ color, alpha: p.fade })
    }
    dot(0.05, 0, 0.95, '#ffffff')
    for (const side of [-1, 1]) {
      dot(0.27 * side, step * side, 0.23, '#203950')
      dot(0.53 * side, -step * side, 0.26, shirt)
    }
    dot(0, -0.24, 0.66, shirt)
    dot(0, 0.16, 0.48, '#f1b995')
    dot(0, -0.08, 0.51, '#273047')
    dot(-0.17, -0.26, 0.16, '#4b556a')
  }
  request()
}
let detailLayer: Container | undefined, seatLayer: Container | undefined
let drawingScale = 1,
  frame = 0
const ruler = ref({ w: 0, label: '' })
const U = 10
let badges: Container[] = []
const tip = ref<{ left: number; top: number; label: string; status: string }>()
function inspect(pt?: Point) {
  if (!pt || !host.value || !app) {
    tip.value = undefined
    return
  }
  const { x, y } = pt,
    width = host.value.clientWidth,
    height = host.value.clientHeight
  const p = hitTest(props.scene, cam.ground(pt))
  if (!p) {
    tip.value = undefined
    return
  }
  const s = info(p, props.scene.state, Date.now())
  tip.value = {
    left: Math.max(4, Math.min(x + 14, width - 220)),
    top: y > height - 78 ? y - 70 : y + 16,
    label: p.name,
    status: p.id + ' · ' + s.status + (s.power ? ' · 有电源' : ''),
  }
}
const request = () => {
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      if (app && !disposed) app.render()
    })
}
function sizeBadges() {
  for (const badge of badges) badge.scale.set(Math.min(1, 0.63 / drawingScale))
}
const cam = useCamera(
  false,
  () => props.scene.floor,
  (pose) => {
    if (!app) return
    drawingScale = pose.scale / U
    seatVisibility()
    stage.position.set(pose.cx, pose.cy)
    stage.pivot.set(pose.x * U, pose.y * U)
    stage.rotation = pose.bearing
    stage.scale.set(drawingScale)
    if (detailLayer) detailLayer.visible = drawingScale > 1.05
    if (seatLayer) seatLayer.visible = drawingScale > 1.75
    sizeBadges()
    const length = [50, 20, 10, 5, 2, 1, 0.5, 0.2].find((m) => (m * pose.scale) / metres <= 91) ?? 0.2
    ruler.value = { w: (length * pose.scale) / metres, label: length + ' 米' }
    emit('scale', pose.zoom)
    request()
  },
  (_, point) => {
    const p = hitTest(props.scene, point)
    if (p) emit('select', p)
  },
  inspect,
)
const { focus, change, viewpoint } = cam
function resize() {
  if (!app || !host.value) return
  const width = host.value.clientWidth,
    height = host.value.clientHeight
  if (!width || !height) return
  app.renderer.resize(width, height)
  cam.resize(width, height)
}
function draw() {
  if (!app) return
  liveCars.clear()
  seated.clear()
  hiddenReaders.clear()
  seatedLayer = new Container()
  seatVisibility()
  for (const obj of stage.removeChildren()) obj.destroy({ children: true })
  badges = []
  const sc = props.scene,
    base = new Graphics(),
    wing = new Graphics(),
    rotary = new Graphics(),
    labels = new Container(),
    overlay = new Graphics(),
    overlayLabels = new Container()
  let g = base
  wing.position.set(eastOrigin.x * U, eastOrigin.y * U)
  wing.rotation = rad
  detailLayer = new Container()
  seatLayer = new Container()
  const carsLayer = new Container()
  pedestrians = new Graphics()
  stage.addChild(
    base,
    wing,
    rotary,
    labels,
    carsLayer,
    detailLayer,
    seatedLayer,
    seatLayer,
    pedestrians,
    overlay,
    overlayLabels,
  )
  function box(
    x: number,
    y: number,
    w: number,
    h: number,
    fill: string,
    r = 0.2,
    stroke = '',
    line = 1.35,
  ) {
    if (w <= 0 || h <= 0) return
    g.roundRect(x * U, y * U, w * U, h * U, Math.min(r, w * 0.5, h * 0.5) * U).fill(fill)
    if (stroke) g.stroke({ color: stroke, width: line })
  }
  function txt(
    str: string,
    x: number,
    y: number,
    size = 22,
    color = '#475569',
    strong = false,
    angle = 0,
    layer = labels,
  ) {
    if (g === overlay && layer === labels) layer = overlayLabels
    const t = new Text({
      text: str,
      resolution: 2,
      style: {
        fontFamily: '"Microsoft YaHei", sans-serif',
        fontSize: size,
        fontWeight: strong ? 'bold' : 'normal',
        fill: color,
      },
    })
    const pt = g === wing ? toEast(x, y) : { x, y }
    t.anchor.set(0.5)
    t.position.set(pt.x * U, pt.y * U)
    t.angle = angle + (g === wing ? 30 : 0)
    layer.addChild(t)
  }
  function line(x: number, y: number, xx: number, yy: number, color: string, size = 2) {
    g.moveTo(x * U, y * U)
      .lineTo(xx * U, yy * U)
      .stroke({ color, width: size, cap: 'round' })
  }
  function disk(x: number, y: number, r: number, color: string, stroke = '', width = 1.6) {
    g.circle(x * U, y * U, r * U).fill(color)
    if (stroke) g.stroke({ color: stroke, width })
  }
  function sofa(p: Place, fill: string) {
    const { localX: x, localY: y, w, h } = p
    const right = p.angle === 90,
      first = p.y < center(byId.get(p.parent)!).y
    const top = y + (first ? 0.38 : 0.035),
      bottom = y + h - (first ? 0.035 : 0.38)
    const frame = p.id === sc.selected ? '#3730a3' : '#3e6965'
    box(x, y, w, h + 0.015, frame, 0.06)
    box(x + (right ? 0.095 : 0.71), top, w - 0.805, bottom - top, fill, 0.31)
    const back = right ? x + w - 0.65 : x + 0.06
    box(back, y + 0.035, 0.59, h - 0.07, p.id === sc.selected ? '#7976ff' : '#78a69e', 0.14)
    box(
      x + 0.09,
      first ? y + 0.06 : y + h - 0.36,
      w - 0.18,
      0.3,
      p.id === sc.selected ? '#8e95ff' : '#65958a',
      0.13,
    )
    line(
      right ? x + 0.34 : x + w - 0.34,
      top + 0.45,
      right ? x + 0.34 : x + w - 0.34,
      bottom - 0.45,
      '#daf5ef',
      0.72,
    )
  }
  function chair(p: Place, fill: string, used = false) {
    const x = p.localX + p.w / 2,
      y = p.localY + p.h / 2
    const angle = (p.angle * Math.PI) / 180,
      c = Math.cos(angle),
      s = Math.sin(angle)
    // Local positive y points toward the back rest, away from the working edge.
    const point = (u: number, v: number) => ({ x: x + c * u + s * v, y: y - s * u + c * v })
    const stroke = (u: number, v: number, uu: number, vv: number, col: string, w: number) => {
      const a = point(u, v),
        b = point(uu, vv)
      line(a.x, a.y, b.x, b.y, col, w)
    }
    const frame = '#604e3e'
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        const a = point(i * 0.69, j * 0.63)
        stroke(i * 0.43, j * 0.36, i * 0.69, j * 0.63, frame, 2.1)
        disk(a.x, a.y, 0.105, frame)
      }
    box(p.localX + 0.09, p.localY + 0.11, p.w - 0.18, p.h - 0.22, '#ceaa7b', 0.34, frame, 1)
    box(p.localX + 0.16, p.localY + 0.18, p.w - 0.32, p.h - 0.36, fill, 0.26)
    for (const i of [-1, 1]) {
      stroke(i * 0.61, 0.35, i * 0.64, 0.58, frame, 1.55)
      stroke(i * 0.64, 0.53, i * 0.36, 0.67, '#624b31', 2.75)
    }
    stroke(-0.36, 0.67, 0.36, 0.67, frame, 2.75)
    stroke(-0.43, 0.61, 0.43, 0.61, '#e6c593', 1.25)
    if (used) disk(x, y, 0.31, '#fff')
  }
  function leaf(x: number, y: number, size: number) {
    disk(x, y, size, '#b9cdbb')
    for (const [dx, dy, c] of [
      [-0.3, -0.2, '#72aa88'],
      [0.24, -0.12, '#448a70'],
      [0.1, 0.28, '#92bf91'],
    ] as const)
      disk(x + dx * size, y + dy * size, size * 0.57, c)
  }
  const outlineXY = floorOutline(sc.floor).flatMap((p) => [p.x * U, p.y * U])
  g.poly(outlineXY.map((val, i) => val + (i % 2 ? 14 : 9))).fill('#c8d1df')
  g.poly(outlineXY).fill('#faf9f5')
  for (const [a, b] of facadeSegments(sc.floor)) line(a.x, a.y, b.x, b.y, '#596c82', 10)
  function furniture(p: Place, color: (base: string) => string) {
    const { width: w, depth: h, lateral, offset, arm, cushions } = face(p)
    const x = p.localX + p.w / 2,
      y = p.localY + p.h / 2
    const panel = (
      u: number,
      v: number,
      width: number,
      depth: number,
      fill: string,
      r = 0.08,
      stroke = '',
    ) => {
      const d = offset(u, v),
        rw = lateral ? depth : width,
        rh = lateral ? width : depth
      box(x + d.x - rw / 2, y + d.y - rh / 2, rw, rh, fill, r, stroke, 0.97)
    }
    if (p.kind === 'gate') {
      const stop = info(p, sc.state, sc.now).blocked
      panel(0, 0, w, h, '#435466', 0.2)
      panel(0, 0, w - 0.12, h - 0.38, '#b1c4ce', 0.17)
      if (p.design === 'reader') {
        panel(0, -1.07, 0.79, 0.68, '#20384c', 0.12)
        panel(0, -1.1, 0.47, 0.34, stop ? '#ff8073' : '#58f3ce')
        panel(0, 1.1, 0.24, 0.62, stop ? '#db545a' : '#018473')
      }
      return
    }
    if (p.kind === 'entrance' || p.kind === 'exit') {
      const ink = color('#147869')
      panel(0, 0, w, 1.11, '#e0f5f1', 0)
      for (const side of [-1, 1]) {
        panel(side * (w / 2 - 0.22), -0.15, 0.52, 1.68, '#314a59')
        panel(side * (w / 2 + 0.52), -0.24, 1.8, 0.45, '#80d8e1', 0.04, '#2a869a')
        panel(side * (w / 2 + 0.24), 0.17, 1.66, 0.3, '#bcf7ff', 0.03, '#3d8895')
      }
      panel(0, 1.4, w - 0.48, 1.82, '#ceebe6', 0.1)
      for (let i = 0; i < 5; i++) panel(0, 0.72 + i * 0.32, w - 0.64, 0.067, '#9ec8c0', 0)
      panel(0, -1.9, w - 0.15, 2.48, ink, 0.21)
      const d = offset(0, -1.9)
      txt(
        p.kind === 'entrance' ? '正门入口' : '出入口',
        x + d.x,
        y + d.y,
        p.kind === 'entrance' ? 19.5 : 16,
        '#ffffff',
        true,
        lateral ? 90 : 0,
      )
      for (let i = 0; i < p.capacity!; i++) {
        const u = ((i - (p.capacity! - 1) / 2) * (w - 0.48)) / p.capacity!
        const a = offset(u, 5.05)
        for (const dir of [-1, 1]) {
          const b = offset(u + dir * 0.43, 4.46)
          line(x + a.x, y + a.y, x + b.x, y + b.y, ink, 1.75)
        }
      }
      return
    }
    if (p.kind === 'water') {
      panel(0, 0, w, h, '#526d85', 0.1)
      panel(0, 0, w - 0.43, h - 0.37, color('#c8e7f6'), 0.1)
      panel(0, h / 2 - 0.38, w - 0.8, 0.49, '#638ca6')
      for (const i of [-1, 1]) panel(i * 0.79, h / 2 - 0.35, 0.57, 0.24, i < 0 ? '#60d4ff' : '#fe9b7c')
      txt('饮水', x, y - 0.3, Math.min(17, w * 3.8), '#155475', true)
      return
    }
    if (p.design === 'tea' || p.design === 'waiting-tea') {
      panel(0, 0, w, h, color('#d6ab7a'), 0.55, '#946944')
      panel(0, 0, w - 0.32, h - 0.28, color('#efd3a4'), 0.48)
      disk(x + 0.32, y, 0.36, '#fefaf2', '#b38c65', 0.86)
      panel(-0.48, 0, 0.61, 0.76, '#789e9f')
      return
    }
    const soft = p.design === 'waiting-sofa' || p.design?.startsWith('soft-')
    const accent = p.id === sc.selected ? '#7978ff' : soft ? '#6d9f95' : '#699ba4'
    panel(0, 0, w, h, '#365d64', soft ? 0.11 : 0.42)
    const a = arm(-1) ? 0.38 : 0.02,
      b = arm(1) ? 0.38 : 0.02,
      span = (w - a - b) / cushions
    for (let j = 0; j < cushions; j++) {
      const u = -w / 2 + a + (j + 0.5) * span
      panel(u, 0.32, span - 0.09, h - 0.87, color(soft ? '#a8cbb9' : '#a6cacc'), 0.27)
      panel(u, -h / 2 + 0.4, span - 0.05, 0.63, accent, 0.18)
      panel(u, h / 2 - 0.32, span - 0.36, 0.072, '#e0ebe0')
    }
    for (const sign of [-1, 1])
      if (arm(sign)) panel(sign * (w / 2 - 0.24), 0, 0.4, h - 0.21, accent, 0.19)
  }
  const paving = '#e2ebf2'
  const order = (p: Place) =>
    p.kind === 'zone'
      ? 0
      : p.kind === 'aisle'
        ? p.design === 'arc'
          ? 2
          : 1
        : p.kind === 'column'
          ? 6
          : p.kind === 'wall' || p.kind === 'partition'
            ? 5
            : 3
  for (const p of [...sc.objects].sort((a, b) => order(a) - order(b))) {
    g = p.rotation ? wing : base
    const { localX: x, localY: y, w, h, id, kind: k } = p,
      cx = x + w / 2,
      cy = y + h / 2,
      n = Number(id.slice(-2)) - 1
    const active = id === sc.selected
    const color = (base: string) => tint(p, sc, base)
    switch (k) {
      case 'window':
        box(x, y, w, h, '#9dd5ec', 0.01, '#65859d', 1.8)
        if (w > h)
          for (let j = 1; j < 4; j++)
            line(x + (j * w) / 4, y - 0.12, x + (j * w) / 4, y + h + 0.12, '#526e8d', 2)
        else
          for (let j = 1; j < 4; j++)
            line(x - 0.12, y + (j * h) / 4, x + w + 0.12, y + (j * h) / 4, '#526e8d', 2)
        break
      case 'column':
        box(x + 0.2, y + 0.22, w, h, '#bfc8d4', 0.08)
        box(x, y, w, h, '#708097', 0.06, '#536478', 1.4)
        box(x + 0.23, y + 0.23, w - 0.46, h - 0.46, '#afbccc', 0.06)
        break
      case 'partition': {
        if (p.design === 'reading') {
          box(x, y, w, h, '#52695f', 0)
          box(x + 0.06, y + 0.14, w - 0.12, h - 0.28, '#c8ad7b', 0)
          break
        }
        if (p.design === 'riser') {
          box(x, y, w, h, '#d5dfe8', 0)
          for (const side of [-1, 1]) box(cx + side * 1.35 - 0.77, y + 1.3, 1.54, 7.62, '#c0cdda', 0.21)
          for (let i = 0; i < 6; i++)
            line(x + 0.6, y + i * 1.23 + 1.64, x + w - 0.6, y + i * 1.23 + 1.64, '#e9eff5', 1.25)
          break
        }
        const glass = p.design === 'glazed'
        box(x, y, w, h, glass ? '#526d80' : '#475971', 0.02, '#45596d', 1.35)
        if (glass) {
          if (w > h) box(x + 0.44, y + 0.14, w - 0.88, h - 0.28, '#aeedef', 0)
          else box(x + 0.14, y + 0.44, w - 0.28, h - 0.88, '#aeedef', 0)
          const count = Math.ceil(Math.max(w, h) / 5.6)
          for (let j = 1; j < count; j++) {
            if (w > h) box(x + (w * j) / count - 0.085, y, 0.17, h, '#526d80', 0)
            else box(x, y + (h * j) / count - 0.085, w, 0.17, '#526d80', 0)
          }
        } else if (w > h) line(x + 0.23, cy, x + w - 0.23, cy, '#7a8ba2', 1.4)
        else line(cx, y + 0.23, cx, y + h - 0.23, '#7a8ba2', 1.4)
        break
      }
      case 'planter':
        leaf(cx, cy, Math.min(w, h) / 2)
        break
      case 'periodical':
      case 'locker':
        box(x, y, w, h, color('#b19169'), 0.22, '#8d7559', 1.4)
        if (h > w)
          for (let j = 0; j < h - 1; j += 1.75)
            box(
              x + 0.36,
              y + j + 0.28,
              w - 0.72,
              1.28,
              ['#f8e3bb', '#94b9c5', '#aaa2bb'][Math.round(j / 1.75) % 3],
              0.05,
            )
        else
          for (let j = 0.4; j < w - 1.2; j += 1.7) box(x + j, y + 0.25, 1.38, h - 0.5, '#e9ddcb', 0.08)
        break
      case 'atrium': {
        g = rotary
        const voidFloor = p.design === 'void'
        disk(cx, cy, 10.08, color('#526979'))
        if (voidFloor) {
          disk(cx, cy, 9.73, '#8da3ae', '#eaf6f7', 2.5)
          disk(cx, cy + 0.36, 9.12, '#a9bdc7')
          disk(cx, cy + 0.75, 8.47, '#bed1d4')
          disk(cx, cy + 1.18, 7.78, '#d7e5e6')
          for (let j = 0; j < 24; j++) {
            const a = (Math.PI * j) / 12
            line(
              cx + 9.2 * Math.cos(a),
              cy + 9.2 * Math.sin(a),
              cx + 10.08 * Math.cos(a),
              cy + 10.08 * Math.sin(a),
              '#597985',
              2.4,
            )
          }
          for (let j = 0; j < 12; j++) {
            const a = j * 0.39 + 0.56
            disk(
              cx + 6.58 * Math.cos(a),
              cy + 1.14 + 6.58 * Math.sin(a),
              0.86 + (j % 3) * 0.15,
              j % 2 ? '#b0c7bd' : '#9fbdb7',
            )
          }
          txt('中庭挑空', cx, cy - 0.88, 23, '#375668', true)
          txt('↓  F01 庭园', cx, cy + 1.55, 15.8, '#4b6c75')
        } else {
          disk(cx, cy, 9.72, '#cfe2d1', '#fff', 2)
          for (let j = 0; j < 14; j++) {
            const a = j * 0.38 + 0.46
            leaf(cx + Math.cos(a) * 7.5, cy + Math.sin(a) * 7.5, 1.6 + 0.31 * (j % 3))
          }
          disk(cx, cy, 5.6, active ? '#c7d2fe' : '#e9f3ed')
          txt('一层庭园', cx, cy - 0.35, 21, '#346859', true)
          txt('ATRIUM', cx, cy + 1.8, 12, '#477d6c')
        }
        break
      }
      case 'booth': {
        const radius = w / 2
        disk(cx, cy, radius, color('#ece3d6'), '#b9ac96', 1.2)
        const start = Math.PI * 0.74
        g.moveTo(
          (cx + (radius - 0.9) * Math.cos(start)) * U,
          (cy + (radius - 0.9) * Math.sin(start)) * U,
        )
          .arc(cx * U, cy * U, (radius - 0.9) * U, start, Math.PI * 2.25)
          .stroke({ width: 15, color: '#94b6b3', cap: 'round' })
        disk(cx, cy, radius * 0.36, '#fffdfa', '#9a8d75', 1.9)
        for (const angle of [3.1, 4.25, 5.4, 6.3])
          line(
            cx + Math.cos(angle) * (radius - 1.55),
            cy + Math.sin(angle) * (radius - 1.55),
            cx + Math.cos(angle) * (radius - 0.24),
            cy + Math.sin(angle) * (radius - 0.24),
            '#e7f4f1',
          )
        break
      }
      case 'dock':
        box(x, y - 0.7, w, h + 0.7, color('#a26d28'), 0.15)
        for (let j = 0; j < 4; j++)
          line(x + 0.5 + j * 0.72, y + h - 0.35, x + 2 + j * 0.72, y + 0.35, '#edd59a', 2)
        txt('卸货入口', cx + 1.6, cy, 18, '#fff', true)
        break
      case 'freight':
        box(x, y, w, h, color('#795e40'), 0.3)
        box(x + 0.6, y + 0.6, w - 1.2, h - 1.2, '#efe1c4', 0.15)
        line(x + 3, y, x + w - 3, y, '#d49837', 6)
        txt('货梯', cx, cy - 1.1, 24, '#714c27', true)
        txt(sc.floor === 'F01' ? '↓  B01' : '↑  F01', cx, cy + 1.65, 18, '#714c27')
        break
      case 'water':
      case 'gate':
      case 'entrance':
      case 'exit':
        furniture(p, color)
        break
      case 'printer':
      case 'kiosk': {
        const background = k === 'kiosk' ? '#5049c6' : '#5a7091'
        box(x, y, w, h, color(background), 0.55)
        txt(k === 'printer' ? '打印' : '自助', cx, cy, 21, '#fff', true)
        break
      }
      case 'zone': {
        const themed = sc.layer === '功能区域',
          ink = zoneInks[n % zoneInks.length]
        const normal =
          p.design === 'window'
            ? '#edeae1'
            : p.design === 'gallery'
              ? '#f0e9dd'
              : p.design === 'freight'
                ? '#f4e6cd'
                : p.design === 'warehouse'
                  ? '#e7edf0'
                  : p.power
                    ? '#e9f1ef'
                    : p.design === 'stacks'
                      ? '#f0ece4'
                      : '#f2efe9'
        box(
          x,
          y,
          w,
          h,
          color(sc.escape ? '#f1f5f9' : themed ? zoneFills[n % zoneFills.length] : normal),
          0.08,
        )
        if (p.floor === 'F01') {
          for (const t of sc.objects)
            if (t.parent === p.id && t.design === 'waiting-tea') {
              const mx = t.localX + t.w / 2,
                my = t.localY + t.h / 2
              box(mx - 4.35, my - 6.76, 8.7, 13.52, '#e2d7c6', 0.98)
              for (const sign of [-1, 1])
                box(mx + sign * 3.99 - 0.055, my - 6.14, 0.11, 12.28, '#f8efe2')
            }
        }
        if (p.design === 'freight') {
          txt(p.name, cx, y + 36, 21, '#916638', true)
          if (sc.floor === 'F01') {
            for (const side of [-1, 1])
              line(cx + side * 5.7, y + 5, cx + side * 5.7, y + 18, '#ceac73', 2.6)
          }
        } else if (p.design === 'salon') {
          for (const step of [0, 12.7])
            box(x + 1.52, y + 0.42 + step, w - 3.04, 12.45, color('#e2d7c6'), 1.1)
        } else if (!['rooms', 'window', 'gallery'].includes(p.design || '')) {
          const caption = (w > 33 ? 'Z' + id.slice(-2) + '  ' : '') + p.name
          const title = w < 23 ? 16 : w < 34 ? 19.5 : 22
          const mixed = p.design === 'study' || (p.design === 'stacks' && sc.floor !== 'F01')
          // East captions follow the cross aisles. The western wing already carries
          // its world offset in localY, so keep the label tied to the zone edge.
          const captionY =
            mixed && p.rotation
              ? n === 1
                ? 24.8
                : 87.25
              : mixed
                ? y + (n === 0 ? -0.45 : 1.25)
                : y + 2.04
          if (!(mixed && w < 23)) {
            txt(caption, cx, captionY, title, themed ? ink : '#45566f', true, 0, labels)
          }
        }
        break
      }
      case 'aisle': {
        const floorColor = info(p, sc.state, sc.now).blocked
          ? '#96a3b4'
          : color(p.design === 'landing' ? '#d5e1eb' : paving)
        if (p.design === 'arc') {
          g = rotary
          const arc = (start: number, stop: number, r: number, width: number, paint: string) => {
            const a = (start * Math.PI) / 180,
              b = (stop * Math.PI) / 180
            g.moveTo((cx + r * Math.cos(a)) * U, (cy + r * Math.sin(a)) * U)
              .arc(cx * U, cy * U, r * U, a, b)
              .stroke({ color: paint, width: width * U })
          }
          if (p.angle === 270) disk(cx, cy, court.radius + court.width / 2, paving)
          if (floorColor !== paving)
            arc(p.angle - 45, p.angle + 45, court.radius, court.width - 0.18, floorColor)
          if (p.angle === 90) {
            for (const [start, stop] of [
              [-17, 76],
              [104, 166],
              [194, 256],
              [284, 306],
            ]) {
              arc(start, stop, 17.8, 0.26, '#aabfce')
              arc(start, stop, 17.23, 0.12, '#f6fbff')
            }
            arc(0, 360, 10.55, 0.18, '#8ba8b9')
            arc(0, 360, 11, 0.13, '#f6fbff')
          }
          break
        }
        box(x, y, w, h, floorColor, 0.08)
        if (p.design === 'landing') {
          txt('电梯厅', cx, cy, 14.6, '#60748b', true, 0, detailLayer)
        } else if (p.design === 'side') {
          txt(p.name, cx, cy, 13, '#60748b', true, 90, detailLayer)
        } else if (h > w && h > 25) {
          const mid = sc.floor === 'B01' && h > 90 ? 131 : cy
          txt(p.name, cx, mid, 18.4, '#5b7389', true, 90)
        } else if (w > 45) {
          const mid = p.design === 'gallery' ? cx - 12 : cx
          txt(p.name, mid, cy, p.design === 'gallery' ? 19.4 : 22.5, '#5c728b', true)
          for (const s of [-1, 1]) {
            const start = mid + s * w * 0.207
            line(start, cy, start + 4 * s, cy, '#8a9cb0', 3)
            line(start + 4 * s, cy, start + 2.9 * s, cy - 1, '#8a9cb0', 3)
            line(start + 4 * s, cy, start + 2.9 * s, cy + 1, '#8a9cb0', 3)
          }
        }
        break
      }
      case 'wall':
        box(x, y, w, h, '#64768b', 0.05)
        break
      case 'door':
        box(x, y, w, h, color('#faf9f5'), 0)
        {
          const dir = p.angle === 180 ? 1 : -1
          line(x, cy, x, cy + dir * w, '#7795ac', 2)
          g.moveTo((x + w) * U, cy * U)
            .arc(x * U, cy * U, w * U, 0, (dir * Math.PI) / 2, dir < 0)
            .stroke({ color: '#b6c9d9', width: 1.25 })
        }
        break
      case 'desk': {
        if (p.design === 'alcove') {
          box(x, y, w, h + 0.02, color('#e9cca2'), 0.25, '#967954', 1.2)
          box(x + 0.22, cy - 0.88, 1, 1.37, '#fcf8ea', 0.1, '#b19f7d', 0.7)
          box(x + 1.26, cy - 0.88, 0.93, 1.37, '#f9f6e9', 0.1)
          disk(cx + 0.62, cy - 1.8, 0.43, '#fdfbf5', '#967958', 1.2)
          txt(id.slice(-4), cx, cy + 1.86, 10.4, active ? '#fff' : '#654e35', true, 0, detailLayer)
          break
        }
        const vertical = p.angle === 90 || p.angle === 270,
          double = p.design === 'lamp'
        const ink = p.power ? '#607a82' : '#8e765c'
        const n = p.capacity! / (double ? 2 : 1)
        const sign = p.angle === 180 || p.angle === 270 ? -1 : 1
        const slab =
          p.design === 'bar' || p.design === 'wallBar' ? '#edc995' : double ? '#e7c597' : '#f4dfbc'
        box(x + 0.13, y + 0.18, w, h, '#c6bfaf', 0.15)
        box(x, y, w, h, color(slab), 0.15, ink, 1.65)
        const spine = double ? 0 : (vertical ? w : h) * -0.47 * sign
        const ink2 = double ? '#836642' : p.power ? '#4b7c7b' : '#697c91'
        const local = (along: number, side: number) => {
          const step = (vertical ? h : w) / n
          return {
            x: vertical ? cx + side : x + along * step,
            y: vertical ? y + along * step : cy + side,
          }
        }
        const s0 = local(0, spine),
          s1 = local(n, spine)
        line(s0.x, s0.y, s1.x, s1.y, ink2, double ? 5.5 : 3.9)
        for (let j = 0; j <= n; j++) {
          if (!double) {
            const a = local(j, spine),
              b = local(j, sign * (p.design === 'bar' || p.design === 'wallBar' ? 0.16 : 0.92))
            line(a.x, a.y, b.x, b.y, ink2, p.design === 'bar' || p.design === 'wallBar' ? 1.2 : 2.6)
          }
          if (j === n) break
          const pt = local(j + 0.5, spine)
          if (double) {
            disk(pt.x, pt.y, 0.34, '#896a41')
            box(pt.x - 0.72, pt.y - 0.26, 1.44, 0.52, '#246f63', 0.2, '#c8b481', 0.7)
          }
          if (p.power) {
            const plug = local(j + 0.22, spine + (double ? 0.47 : sign * 0.42))
            box(plug.x - 0.28, plug.y - 0.19, 0.56, 0.38, '#f5faf6', 0.06, '#43827b', 0.74)
            for (const side of [-1, 1]) disk(plug.x + side * 0.105, plug.y, 0.049, '#176960')
          }
        }
        const mp = center(p)
        const label = new Graphics().roundRect(-20, -6.4, 40, 12.8, 2).fill('#fffdf8')
        label.position.set(mp.x * U, mp.y * U)
        label.rotation = p.rotation + (vertical ? -Math.PI / 2 : 0)
        detailLayer!.addChild(label)
        txt(
          id.slice(-4),
          cx,
          cy,
          10.6,
          p.power ? '#0e746f' : '#51473c',
          true,
          vertical ? -90 : 0,
          detailLayer,
        )
        break
      }
      case 'seat': {
        const status = info(p, sc.state, sc.now)
        let paint = color('#90a5b8')
        if (paint === '#22c55e' && sc.layer === '综合状态') paint = p.power ? '#208c83' : '#649b89'
        if (p.design === 'sofa') sofa(p, paint === '#649b89' ? '#80b4a5' : paint)
        else chair(p, paint, status.used)
        if (status.used && !active && sc.layer === '综合状态') {
          const m = new Graphics(),
            mid = center(p),
            shirt = shirts[readerSeed(p.id) % shirts.length]
          m.position.set(mid.x * U, mid.y * U)
          m.rotation = p.rotation - (p.angle * Math.PI) / 180
          m.roundRect(-6.5, -4, 13, 8, 3.7).fill(shirt)
          for (const side of [-1, 1]) m.circle(5.4 * side, -4, 1.7).fill('#eeb897')
          m.circle(0, -1, 4.6).fill('#f1b995').circle(0, 0.35, 4.4).fill('#273047')
          seatedLayer!.addChild(m)
          seated.set(id, m)
        }
        if (active) {
          const angle = (p.angle * Math.PI) / 180,
            back = p.design === 'sofa' ? 1.22 : 0.51
          disk(
            cx + Math.sin(angle) * back,
            cy + Math.cos(angle) * back,
            p.design === 'sofa' ? 0.27 : 0.15,
            status.color,
            '#fff',
            0.7,
          )
        }
        txt(id.slice(-2), cx, cy, p.design === 'sofa' ? 9.4 : 7.7, '#ffffff', true, 0, seatLayer)
        break
      }
      case 'shelf':
      case 'storage': {
        const fill = color(k === 'storage' ? '#697f96' : '#83694d')
        const sw = w / 2 - 0.26,
          cap = 0.32,
          step = (h - 2 * cap) / 6
        const inventory = info(p, sc.state, sc.now).shelf
        const fullness =
          k === 'storage' ? 1 : Math.min(1, (inventory?.available ?? 0) / (p.private ? 1440 : 72))
        const colors = ['#4f938a', '#e3c786', '#b97652', '#849cb8', '#766984', '#ce935b']
        box(x + 0.12, y + 0.16, w, h, '#c3bcad', 0.14)
        box(x, y, w, h, fill, 0.11)
        // Mirror the book rows about the central spine. Stack numbers stay inside the end panels.
        for (let j = 0; j < 6; j++) {
          const yy = y + cap + j * step
          for (const sign of [-1, 1]) {
            const xx = sign === 1 ? cx + 0.13 : cx - 0.13 - sw
            box(xx, yy, sw, step - 0.15, '#f5ead6', 0.035)
            for (let q = 0; q < 3; q++) {
              if (!fullness || (q > 0 && j + q * 6 >= Math.ceil(18 * fullness))) continue
              const dy = (step - 0.23) / 3
              const ink = colors[(q + j + Math.abs(n) + 1) % colors.length]
              box(xx, yy + 0.035 + q * dy, sw, dy - 0.035, ink, 0.015)
            }
          }
        }
        box(cx - 0.12, y + 0.1, 0.24, h - 0.2, fill, 0.02)
        box(x + 0.04, cy - 1.4, w - 0.08, 2.8, fill, 0.06)
        txt(id.slice(-3), cx, cy, 13, '#fff', true, -90)
        break
      }
      case 'room':
      case 'office': {
        const s = info(p, sc.state, sc.now)
        box(
          x + 0.55,
          y + 0.55,
          w - 1.1,
          h - 1.1,
          active ? '#c7d2fe' : s.blocked ? '#f6d0cc' : '#f6f8fb',
          0.08,
        )
        const layout = meetingLayout(p)
        const screen = cy + layout.screen
        if (k === 'room') {
          box(cx - 3.6, screen - 0.22, 7.2, 0.44, '#364962', 0.1)
          box(cx - 2.7, screen + (layout.screen > 0 ? -0.51 : 0.29), 5.4, 0.22, '#6d8ac1', 0.08)
        } else {
          box(cx - 4.1, screen - 0.49, 8.2, 0.98, '#b39468', 0.12)
          for (let i = 0; i < 4; i++) box(cx - 3.98 + i * 2, screen - 0.34, 1.86, 0.68, '#eadbc0', 0.09)
        }
        for (const [i, spot] of layout.centers.entries()) {
          box(
            cx + spot.x - 0.72,
            cy + spot.z - 0.76,
            1.44,
            1.52,
            s.used && i < (s.slot?.people ?? 0) ? '#8b5cf6' : '#8499b5',
            0.34,
          )
          const side = spot.x > 0 ? 1 : -1
          line(
            cx + spot.x + side * 0.62,
            cy + spot.z - 0.55,
            cx + spot.x + side * 0.62,
            cy + spot.z + 0.55,
            '#566e88',
            2.4,
          )
        }
        box(
          cx - layout.width / 2,
          cy - layout.length / 2,
          layout.width,
          layout.length,
          '#e9d2af',
          0.42,
          '#b89d7c',
        )
        txt(id.slice(4), cx, cy - 0.62, 12.5, '#2c4163', true)
        txt(p.capacity ? p.capacity + ' 人' : '办公', cx, cy + 0.85, 12.2, '#42556d')
        const dir = p.angle === 180 ? 1 : -1
        const labelY = cy + dir * (h / 2 - 2.68)
        txt(p.name, cx, labelY, Math.min(18.2, ((w - 1.7) * 10) / p.name.length), '#3e526f', true)
        if (k === 'room') disk(cx - 3.2, cy - dir * (h / 2 - 1.62), 0.52, color('#188a78'), '#fff', 1.3)
        break
      }
      case 'lift': {
        const code = liftCode(id)!,
          stop = info(p, sc.state, sc.now).blocked || sc.escape || !!sc.state.emergency
        const car = new Container()
        const at = center(p)
        car.position.set(at.x * U, at.y * U)
        car.rotation = p.rotation
        carsLayer.addChild(car)
        const outer = new Graphics()
          .roundRect(-w * 5, -h * 5, w * 10, h * 10, 4)
          .fill(color('#405570'))
          .roundRect(-w * 5 + 6, -h * 5 + 6, w * 10 - 12, 28, 3)
          .fill(stop ? '#962f3b' : '#142f49')
        const body = new Graphics()
          .roundRect(-w * 5 + 9, -h * 5 + 39, w * 10 - 18, h * 10 - 73, 3)
          .fill('#b7c9d9')
          .roundRect(-w * 5 + 13, -h * 5 + 43, w * 10 - 26, h * 10 - 81, 2)
          .fill('#e6f2f4')
        const label = new Text({
          text: sc.state.lifts[code].floor,
          resolution: 2,
          style: { fontFamily: 'Microsoft YaHei', fontSize: 18.5, fill: '#d9fff8', fontWeight: 'bold' },
        })
        label.anchor.set(0.5)
        label.position.set(0, -h * 5 + 19)
        const name = new Text({
          text: '电梯 ' + id.slice(-2),
          resolution: 2,
          style: { fontFamily: 'Microsoft YaHei', fontSize: 16.5, fill: '#ffffff', fontWeight: 'bold' },
        })
        name.anchor.set(0.5)
        name.position.set(0, h * 5 - 19)
        const light = new Graphics().roundRect(-w * 2.6, h * 5 - 4.5, w * 5.2, 5, 1.2).fill('#65ffce')
        light.rotation = (-p.angle * Math.PI) / 180
        if (p.angle === 90) light.position.x = (w - h) * 5
        car.addChild(outer, body, label, name, light)
        liveCars.set(code, { body, label, light })
        break
      }
      case 'stair':
        box(x, y, w, h, color('#247e73'), 0.29)
        {
          for (let j = 0; j < 10; j++)
            line(
              x + 1,
              y + 1 + (j * (h - 5.3)) / 10,
              x + w - 1,
              y + 1 + (j * (h - 5.3)) / 10,
              '#c9ebe2',
              1.9,
            )
          box(cx - 0.43, y + 0.5, 0.86, h - 4.5, '#ecf4ef', 0.16)
          txt('楼梯间', cx, y + h - 2.4, 22, '#fff', true)
        }
        if (p.angle === 90) line(x + w - 0.2, cy - 2.6, x + w - 0.2, cy + 2.6, '#9bf4d8', 4)
        else {
          const yy = p.angle === 180 ? y + 0.2 : y + h - 0.2
          line(cx - 2.6, yy, cx + 2.6, yy, '#9bf4d8', 4)
        }
        break
      case 'restroom':
        {
          const sign = p.angle === 180 ? -1 : 1
          box(x, y, w, h, color('#eef2f5'), 0.04, '#657d93', 4.1)
          const side = cy + (sign * h) / 2
          line(cx - 2.3, side, cx + 2.3, side, '#faf9f5', 5.4)
          for (let i = 0; i < 7; i++) {
            const xx = x + 0.7 + 4.04 * i
            const yy = sign === 1 ? y + 0.6 : y + h - 5
            box(xx, yy, 3.58, 4.42, '#dce5ee', 0.12, '#a4b5c5', 1.6)
            disk(xx + 1.8, yy + 2.15, 0.86, '#fff')
          }
          for (const edge of [-1, 1]) {
            box(cx + edge * 10 - 3, cy + sign * 4 - 1, 6, 2, '#c4d4e2', 0.09)
            for (const s of [-1, 1]) disk(cx + edge * 10 + s * 1.46, cy + sign * 4, 0.64, '#fff')
          }
          txt('WC  卫生间', cx, cy + sign * 2.14, 21, '#405276', true)
        }
        break
      case 'counter':
        box(x, y, w, h, color('#536c9d'), 0.5)
        txt(p.name, cx, cy, w < 20 ? 22 : 28, '#fff', true)
        break
      case 'lounge':
        if (p.design === 'alcove') {
          box(x, y, w, h + 0.02, color('#edd0a4'), 0.01)
          for (const edge of [x, x + w]) line(edge, y, edge, y + h, '#a48660', 1.35)
          box(x + 0.48, cy - 1.3, 1.24, 1.7, '#fffdf3', 0.04)
          box(x + 1.76, cy - 1.3, 1.25, 1.7, '#f3ecda', 0.04)
          disk(cx + 0.45, cy + 1.4, 0.45, '#fff', '#9c8666')
          break
        }
        if (p.design === 'sofa') {
          sofa(p, color('#91c1b3'))
          break
        }
        furniture(p, color)
        break
    }
  }
  g = overlay
  for (const p of sc.objects) {
    const flag =
      p.kind === 'lift'
        ? info(p, sc.state, sc.now).blocked
        : sc.state.faults.some((f) => f.target === p.id) ||
          sc.state.closed.includes(p.id) ||
          sc.state.emergency?.blocked.includes(p.id)
    const tasks = sc.layer === '后勤任务' && sc.state.jobs.find((t) => t.target === p.id)
    if (flag || tasks) {
      const pt = p.design === 'arc' ? ringPoint(p.angle) : corners(p)[1]
      const badge = new Container()
      const ink = flag ? '#d83d46' : '#b45309'
      const bg = new Graphics().circle(0, 0, 14).fill(ink).stroke({ color: '#fff', width: 2.4 })
      const stamp = new Text({
        text: tasks ? String(tasks.count) : '!',
        resolution: 2,
        style: { fontSize: 18, fontWeight: 'bold', fill: '#fff' },
      })
      stamp.anchor.set(0.5)
      badge.addChild(bg, stamp)
      badge.position.set(pt.x * U, pt.y * U)
      badges.push(badge)
      overlayLabels.addChild(badge)
    }
  }
  for (const path of sc.routes) {
    const points = path.points,
      paint = sc.escape ? '#058768' : '#4f46e5'
    for (const [color, width] of [
      ['#fff', 14],
      [paint, 7.5],
    ] as const) {
      if (points.length < 2) break
      g.moveTo(points[0].x * U, points[0].y * U)
      for (let i = 1; i < points.length; i++) g.lineTo(points[i].x * U, points[i].y * U)
      g.stroke({ color, width, join: 'round', cap: 'round' })
    }
    for (const { x, y, angle } of arrows(points)) {
      for (const dir of [-0.63, 0.63])
        line(x, y, x - Math.cos(angle + dir) * 1.63, y - Math.sin(angle + dir) * 1.63, paint, 5.3)
    }
    const [start] = points,
      end = points.at(-1)!
    disk(start.x, start.y, 1, paint, '#fff', 2.3)
    disk(start.x, start.y, 0.32, '#fff')
    disk(end.x, end.y, 0.84, paint, '#fff', 2.3)
  }
  sizeBadges()
  detailLayer.visible = drawingScale > 1.05
  seatLayer.visible = drawingScale > 1.75
  refreshMotion()
  request()
}
watch(() => props.scene, draw)
onMounted(async () => {
  const pixi = new Application()
  try {
    await pixi.init({
      autoStart: false,
      backgroundAlpha: 0,
      antialias: true,
      resolution: Math.min(devicePixelRatio, 2),
      autoDensity: true,
      preference: 'webgl',
      powerPreference: 'low-power',
    })
    if (disposed) {
      pixi.destroy(true, { children: true })
      return
    }
    app = pixi
    stage = new Container()
    pixi.stage.addChild(stage)
    host.value!.appendChild(pixi.canvas)
    resize()
    draw()
    const p = byId.get(props.scene.selected)
    if (props.initialView?.floor === props.scene.floor) cam.restore(props.initialView)
    else if (p && !props.scene.routes.length) focus(p, p.kind === 'seat' ? 6 : 1.85)
    observer = new ResizeObserver(resize)
    observer.observe(host.value!)
  } catch (e) {
    emit('fail', '平面图加载失败，请检查浏览器硬件加速或刷新重试。')
    console.error(e)
  }
})
onBeforeUnmount(() => {
  disposed = true
  liveCars.clear()
  seated.clear()
  pedestrians = undefined
  observer?.disconnect()
  cancelAnimationFrame(frame)
  app?.destroy(true, { children: true })
})
defineExpose({ focus, change, viewpoint, overview: cam.overview, lookDown: cam.lookDown })
</script>
<template>
  <div
    ref="host"
    class="viewport plan"
    tabindex="0"
    aria-label="交互式楼层图，方向键平移，加减键缩放，Q 和 E 旋转，0 重置"
    @pointerleave="tip = undefined"
    v-on="cam.events"
  >
    <div v-if="ruler.w" class="plan-scale" :style="{ width: ruler.w + 'px' }">{{ ruler.label }}</div>
    <div v-if="tip" class="map-tip" :style="{ left: tip.left + 'px', top: tip.top + 'px' }">
      <b>{{ tip.label }}</b><small>{{ tip.status }}</small>
    </div>
  </div>
</template>
