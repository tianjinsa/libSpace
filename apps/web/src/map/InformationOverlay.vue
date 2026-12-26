<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import type { Frame } from './camera'
import type { Point } from '../../../../packages/spatial'
import type { Scene } from './model'
import { information, seats, sockets, type Gauge } from './information'
const props = defineProps<{ frame: Frame; scene: Scene; three?: boolean }>()
const canvas = ref<HTMLCanvasElement>()
const data = computed(() => information(props.scene))
const resolution = computed(() => props.frame.scale * Math.sqrt(Math.cos(props.frame.tilt)))
const grouped = computed(() => resolution.value < 2.45)
const bookNote = computed(() => {
  const { inventory, space, bookAreas } = data.value
  if (!inventory && !space) return ''
  const allocated = bookAreas.some((b) => b.space)
  if (space && !inventory && bookAreas.length && !allocated) return '内部书库无公开架位分配'
  if (!grouped.value || !bookAreas.length) return ''
  return inventory && space && allocated
    ? '分区汇总 · 外圈在架率，内圈分配率'
    : '分区汇总 · 放大查看单架'
})
// Only the actual ring discs take part in picking. The surrounding canvas
// stays transparent to camera gestures, status markers and shelf selection.
const hits: { x: number; y: number; r: number; id: string }[] = []
function pick(pt: Point) {
  return hits.find((h) => (pt.x - h.x) ** 2 + (pt.y - h.y) ** 2 <= h.r ** 2)?.id
}
defineExpose({ pick })
let raf = 0
function schedule() {
  if (!raf)
    raf = requestAnimationFrame(() => {
      raf = 0
      paint()
    })
}
watch([() => props.frame, data], schedule)
onMounted(schedule)
onBeforeUnmount(() => cancelAnimationFrame(raf))
const icons: Record<string, string> = {
  stair: '梯',
  lift: '升',
  freight: '货',
  printer: '印',
  kiosk: '机',
  counter: '台',
  water: '水',
  restroom: 'WC',
  locker: '柜',
}
type Point2 = [number, number]
const total = (a: number[]) => a.reduce((x, y) => x + y, 0)
function paint() {
  const el = canvas.value
  const ctx = el?.getContext('2d')
  if (!el || !ctx) return
  const g = ctx,
    f = props.frame,
    d = data.value
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.round(f.width * ratio),
    h = Math.round(f.height * ratio)
  if (el.width !== w || el.height !== h) {
    el.width = w
    el.height = h
  }
  g.setTransform(ratio, 0, 0, ratio, 0, 0)
  g.clearRect(0, 0, f.width, f.height)
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = '600 11px "Microsoft YaHei",sans-serif'
  const c = Math.cos(f.bearing),
    s = Math.sin(f.bearing),
    tilt = Math.cos(f.tilt),
    elevation = Math.sin(f.tilt)
  const k = f.scale
  const point = (p: Point, height = 0): Point2 => [
    f.cx + ((p.x - f.x) * c - (p.y - f.y) * s) * k,
    f.cy + (((p.x - f.x) * s + (p.y - f.y) * c) * tilt - height * elevation) * k,
  ]
  const visible = (x: number, y: number, m = 12) =>
    x >= -m && y >= -m && x < f.width + m && y < f.height + m
  hits.length = 0
  function circle(x: number, y: number, r: number, fill: string, edge = 1.25) {
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.fillStyle = fill
    g.fill()
    if (edge) {
      g.strokeStyle = '#ffffff'
      g.lineWidth = edge
      g.stroke()
    }
  }
  function rect(x: number, y: number, w: number, h: number, r: number, fill: string) {
    g.beginPath()
    g.roundRect(x, y, w, h, r)
    g.fillStyle = fill
    g.fill()
  }
  const blocked: { x: number; y: number; w: number; h: number }[] = []
  const reserve = (x: number, y: number, w: number, h: number) => {
    if (
      !visible(x, y, 5) ||
      blocked.some((b) => Math.abs(x - b.x) < (b.w + w) / 2 + 3 && Math.abs(y - b.y) < (b.h + h) / 2 + 3)
    )
      return false
    blocked.push({ x, y, w, h })
    return true
  }
  for (const m of props.scene.marks)
    if (m.anchor) {
      const [x, y] = point(m.anchor, m.height)
      blocked.push({ x, y: y - 12, w: m.shape ? 72 : 19, h: 26 })
    }
  const close = k * Math.sqrt(tilt) > 5.5
  const compact = k < 2.7
  // Geometry is projected onto the floor using the same bearing and pitch as both cameras.
  for (const z of d.areas) {
    if (!z.category) continue
    const outline = z.outline.map((p) => point(p, 0.12))
    const ink = z.category[0]
    g.beginPath()
    g.moveTo(...outline[0])
    for (const q of outline.slice(1)) g.lineTo(...q)
    g.closePath()
    g.fillStyle = ink + (props.three ? '21' : '2e')
    g.fill()
    g.lineWidth = 1.55
    g.strokeStyle = ink + 'ca'
    g.stroke()
  }
  // Use upright, screen-space arcs at the two shelf ends. Project only
  // their anchors so that neither orbit nor pitch distorts the reading.
  function gauge(id: string, x: number, y: number, r: number, value: Gauge, nested?: Gauge) {
    if (!visible(x, y, r + 3)) return
    const { ink, fraction, text } = value
    const thick = nested ? 3.2 : Math.min(4, Math.max(1.8, r * 0.37))
    const detail = r >= 11 && (text.length < 3 || r >= 13)
    hits.push({ id, x, y, r: r + 1 })
    circle(x, y + 0.8, r + 1.7, '#15273b42', 0)
    circle(x, y, r + 1.15, '#ffffff', 0)
    // Flat caps keep a nearly full shelf distinct from a full one. An empty
    // ring gets a centre mark, never a full progress arc.
    function band(radius: number, width: number, reading: Gauge) {
      function arc(v: number, color: string) {
        g.beginPath()
        g.arc(x, y, radius - width / 2, -Math.PI / 2, Math.PI * (2 * v - 0.5))
        g.lineWidth = width
        g.strokeStyle = color
        g.stroke()
      }
      g.lineCap = 'butt'
      arc(1, reading.fraction === null ? reading.ink : reading.fraction ? '#d4dfea' : reading.ink + '55')
      if (reading.fraction) arc(reading.fraction, reading.ink)
    }
    band(r, thick, value)
    if (nested) {
      band(r - thick - 1.35, 3, nested)
    } else if (detail || (fraction === null && r >= 10)) {
      g.fillStyle = '#1b334b'
      g.font = 'bold ' + Math.min(13, Math.floor(r * 0.95)) + 'px Arial'
      g.fillText(text, x, y + 0.5, 2 * (r - thick) - 1.5)
    } else if (fraction === 0 || fraction === null) {
      circle(x, y, Math.max(1.15, (r - thick) * 0.58), ink, 0)
    }
  }
  for (const b of grouped.value ? d.bookAreas : d.books) {
    const [x, y] = point(b.at, grouped.value ? 0.2 : 8.77)
    const stock = d.inventory ? b.stock : undefined
    const space = d.space ? b.space : undefined
    const first = stock ?? space
    if (!first) continue
    if (grouped.value) {
      // A concentric pair fits even a narrow study bay. Leave the centre
      // free for the zone's seat or power summary when those lenses are on.
      const offsets = d.usage || d.power ? [-35, 35, 0] : [0, -24, 24]
      const dy = offsets.find((v) => reserve(x, y + v, 25, 25))
      if (dy !== undefined) gauge(b.p.id, x, y + dy, 12.5, first, stock && space)
      continue
    }
    const theta = f.bearing + b.p.rotation
    const dx = -Math.sin(theta) * k,
      dy = Math.cos(theta) * tilt * k
    const half = b.p.h * 0.295
    const r = Math.min(17.5, resolution.value * 1.95, k * tilt * 2.65)
    if (stock) gauge(b.p.id, x - dx * half, y - dy * half, r, stock)
    if (space) gauge(b.p.id, x + dx * half, y + dy * half, r, space)
  }
  g.lineCap = 'round'
  g.font = '600 11px "Microsoft YaHei",sans-serif'
  if (close)
    for (const item of d.places) {
      const { p, state, socket } = item
      const [x, y] = point(item.at, p.kind === 'room' ? 4.5 : props.three ? 5.1 : 0)
      if (!visible(x, y)) continue
      const r = Math.min(6.3, Math.max(2.55, k * 0.47))
      if (d.usage) circle(x, y, r, seats[state], 1.3)
      if (d.power && p.kind === 'seat') {
        const off = d.usage ? r * 0.87 : 0
        const u = x + off,
          v = y - off
        const a = r * (d.usage ? 0.68 : 1)
        circle(u, v, a, sockets[socket], 1)
        if (a > 3.3 && socket !== 2) {
          g.beginPath()
          g.moveTo(u + 0.65, v - a * 0.8)
          g.lineTo(u - a * 0.35, v)
          g.lineTo(u + a * 0.36, v)
          g.lineTo(u - 0.75, v + a * 0.8)
          g.strokeStyle = '#fff'
          g.lineWidth = 1.35
          g.stroke()
        }
      }
    }
  // Compact, upright badges. Cull collisions before drawing, prioritising
  // faults, devices, live counters and then secondary category labels.
  for (const obj of d.devices) {
    const p = obj.p,
      [x, y] = point(obj.at, p.kind === 'stair' ? 10 : p.kind === 'lift' ? 5 : 4)
    if (!reserve(x, y, 22, 22)) continue
    circle(x, y, 11, obj.ink + '36', 0)
    circle(x, y, 9.5, obj.ink, 1.5)
    g.fillStyle = 'white'
    g.fillText(icons[p.kind] ?? '服', x, y + 0.6, 15)
  }
  type Row = { text: string; ink: string; values?: number[]; colors?: string[] }
  for (const z of d.areas) {
    const [x, y] = point(z.at, 0.24)
    if (!visible(x, y, 50)) continue
    const rows: Row[] = []
    const n = total(z.usage),
      m = total(z.sockets)
    if (!close && d.usage && n)
      rows.push({ text: '空 ' + z.usage[0] + '/' + n, ink: seats[0], values: z.usage, colors: seats })
    if (z.outage) rows.push({ text: '分区断电', ink: sockets[1] })
    else if (!close && d.power && m)
      rows.push({
        text: z.sockets[2] === m ? '无插座' : '电 ' + z.sockets[0] + '/' + m,
        ink: z.sockets[1] ? sockets[1] : z.sockets[0] ? sockets[0] : sockets[2],
        values: z.sockets,
        colors: sockets,
      })
    if (z.category && !compact && (!rows.length || k > 3.9))
      rows.unshift({ text: z.category[1], ink: z.category[0] })
    if (z.open && !compact) rows.push({ text: '开放', ink: '#16846d' })
    if (!rows.length) {
      if (z.open && reserve(x, y, 10, 10)) circle(x, y, 4, '#16846d')
      continue
    }
    const width = Math.ceil(Math.max(...rows.map((r) => g.measureText(r.text).width))) + 25
    const height = rows.reduce((v, r) => v + (r.values ? 25 : 18), 6)
    if (!reserve(x, y, width, height)) continue
    const left = x - width / 2,
      top = y - height / 2
    rect(left, top + 2, width, height, 9, '#14274232')
    rect(left, top, width, height, 9, '#fcfdfffa')
    let cy = top + 12
    for (const r of rows) {
      circle(left + 9, cy, 3.3, r.ink, 0)
      g.fillStyle = '#1d3045'
      g.fillText(r.text, x + 4, cy + 0.6)
      if (r.values && r.colors) {
        let px = left + 7
        const all = total(r.values)
        for (const [i, v] of r.values.entries()) {
          if (!v) continue
          const part = ((width - 14) * v) / all
          rect(px, cy + 8, part, 3.7, 1, r.colors[i])
          px += part
        }
        cy += 7
      }
      cy += 18
    }
  }
}
</script>
<template>
  <canvas class="insight-canvas" ref="canvas" aria-hidden="true"></canvas>
  <span v-if="bookNote" class="book-note">{{ bookNote }}</span>
</template>
<style scoped>
.book-note {
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  background: #fffffff2;
  padding: 5px 10px;
  font-size: 12px;
  color: #354961;
  border-radius: 18px;
  z-index: 1;
  pointer-events: none;
  white-space: nowrap;
}
@media (max-width: 820px) {
  .book-note {
    top: 93px;
    font-size: 11px;
  }
}
.insight-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  animation: lens-in 0.16s ease;
}
@keyframes lens-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
</style>
