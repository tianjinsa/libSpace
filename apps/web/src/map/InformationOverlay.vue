<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { skin } from '../appearance'
import type { Frame } from './camera'
import type { Point } from '../../../../packages/spatial'
import type { Scene } from './model'
import { information, seats, sockets, type Gauge } from './information'
const props = defineProps<{ frame: Frame; scene: Scene; three?: boolean }>()
const canvas = ref<HTMLCanvasElement>()
const data = computed(() => information(props.scene))
const squared = computed(() => skin.value === 'endfield-blue')
const resolution = computed(() => props.frame.scale * Math.sqrt(Math.cos(props.frame.tilt)))
// At building scale a shelf-end marker and an area label compete for the
// same pixels. Keep both readings together until there is room to separate.
const grouped = computed(
  () => resolution.value < (squared.value && (data.value.usage || data.value.power) ? 3.8 : 2.45),
)
const areaMeters = computed(() => {
  const meters = new Map<string, { first: Gauge; inner?: Gauge }>()
  if (squared.value && grouped.value) {
    const { bookAreas, inventory, space } = data.value
    for (const b of bookAreas) {
      const first = inventory ? b.stock : space ? b.space : undefined
      if (first) meters.set(b.p.id, { first, inner: inventory && space ? b.space : undefined })
    }
  }
  return meters
})
const bookNote = computed(() => {
  const { inventory, space, bookAreas } = data.value
  if (!inventory && !space) return ''
  const allocated = bookAreas.some((b) => b.space)
  if (space && !inventory && bookAreas.length && !allocated) return '内部书库无公开架位分配'
  if (!grouped.value || !bookAreas.length) return ''
  if (!inventory || !space || !allocated) return '分区汇总 · 放大查看单架'
  return squared.value ? '分区汇总 · 外框在架率，内框分配率' : '分区汇总 · 外圈在架率，内圈分配率'
})
// Match the hit area to the painted gauge, including the corners of a
// square frame. Everywhere else the camera and model picking stay in charge.
const hits: { x: number; y: number; r: number; id: string }[] = []
function pick(pt: Point) {
  return hits.find((h) => {
    const dx = pt.x - h.x,
      dy = pt.y - h.y
    return squared.value ? Math.max(Math.abs(dx), Math.abs(dy)) <= h.r : dx * dx + dy * dy <= h.r * h.r
  })?.id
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
watch([() => props.frame, data, squared], schedule)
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
    d = data.value,
    square = squared.value
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.round(f.width * ratio),
    h = Math.round(f.height * ratio)
  if (el.width !== w || el.height !== h) {
    el.width = w
    el.height = h
  }
  g.setTransform(ratio, 0, 0, ratio, 0, 0)
  g.clearRect(0, 0, f.width, f.height)
  g.lineCap = square ? 'butt' : 'round'
  g.lineJoin = square ? 'miter' : 'round'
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
  function marker(x: number, y: number, r: number, fill: string, edge = 1.25) {
    g.beginPath()
    if (square) g.rect(x - r, y - r, r * 2, r * 2)
    else g.arc(x, y, r, 0, Math.PI * 2)
    g.fillStyle = fill
    g.fill()
    if (edge) {
      g.strokeStyle = '#ffffff'
      g.lineWidth = edge
      g.stroke()
    }
  }
  function rect(x: number, y: number, w: number, h: number, r: number, fill: string) {
    g.fillStyle = fill
    if (square) {
      g.fillRect(x, y, w, h)
      return
    }
    g.beginPath()
    g.roundRect(x, y, w, h, r)
    g.fill()
  }
  const blocked: { x: number; y: number; w: number; h: number }[] = []
  const overlaps = (x: number, y: number, w: number, h: number) =>
    blocked.some((b) => Math.abs(x - b.x) < (b.w + w) / 2 + 3 && Math.abs(y - b.y) < (b.h + h) / 2 + 3)
  const reserve = (x: number, y: number, w: number, h: number) => {
    if (!visible(x, y, 5) || overlaps(x, y, w, h)) return false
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
  // Project only the anchors. Both the 2D plan and the 3D orbit keep the
  // same upright screen-space meter and the same denominators.
  function gauge(
    id: string,
    x: number,
    y: number,
    r: number,
    value: Gauge,
    nested?: Gauge,
    inset = false,
  ) {
    if (!visible(x, y, r + 3)) return
    if (square && !grouped.value && overlaps(x, y, r * 2, r * 2)) return
    const { ink, fraction, text } = value
    const thick = nested ? 3.2 : Math.min(4, Math.max(1.8, r * 0.37))
    const detail = r >= 11 && (square || text.length < 3 || r >= 13)
    hits.push({ id, x, y, r: r + 1 })
    if (!inset) marker(x, y + 0.8, r + 1.7, '#15273b42', 0)
    marker(x, y, r + 1.15, '#ffffff', 0)
    // Read clockwise from the top centre. A partial square spans the
    // corresponding fraction of the perimeter, not the angle of an arc.
    function band(radius: number, width: number, reading: Gauge) {
      const half = radius - width / 2
      const { fraction: v, ink } = reading
      g.lineCap = 'butt'
      g.lineWidth = width
      g.beginPath()
      if (square) {
        g.moveTo(x, y - half)
        g.lineTo(x + half, y - half)
        g.lineTo(x + half, y + half)
        g.lineTo(x - half, y + half)
        g.lineTo(x - half, y - half)
        g.closePath()
      } else g.arc(x, y, half, -Math.PI / 2, 1.5 * Math.PI)
      g.strokeStyle = v === null || v === 1 ? ink : v ? '#d4dfea' : ink + '55'
      g.stroke()
      if (!v || v === 1) return
      const length = half * (square ? 8 : Math.PI * 2)
      g.strokeStyle = ink
      g.setLineDash([length * v, length])
      g.stroke()
      g.setLineDash([])
    }
    band(r, thick, value)
    if (nested) {
      band(r - thick - 1.35, 3, nested)
    } else if (detail || (fraction === null && r >= 10)) {
      g.fillStyle = square ? '#191919' : '#1b334b'
      g.font = 'bold ' + Math.min(13, Math.floor(r * (square ? 0.87 : 0.95))) + 'px Arial'
      g.fillText(text, x, y + 0.5, 2 * (r - thick) - 1.5)
      g.font = '600 11px "Microsoft YaHei",sans-serif'
    } else if (fraction === 0 || fraction === null) {
      marker(x, y, Math.max(1.15, (r - thick) * 0.58), ink, 0)
    }
  }
  function drawShelfMeters() {
    for (const b of grouped.value ? d.bookAreas : d.books) {
      const [x, y] = point(b.at, grouped.value ? 0.2 : 8.77)
      const stock = d.inventory ? b.stock : undefined
      const space = d.space ? b.space : undefined
      const first = stock ?? space
      if (!first) continue
      if (grouped.value) {
        // Leave the centre free for the zone's seat or power summary.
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
  }
  if (!square) drawShelfMeters()
  g.lineCap = square ? 'butt' : 'round'
  g.font = '600 11px "Microsoft YaHei",sans-serif'
  if (close)
    for (const item of d.places) {
      const { p, state, socket } = item
      const [x, y] = point(item.at, p.kind === 'room' ? 4.5 : props.three ? 5.1 : 0)
      if (!visible(x, y)) continue
      const r = Math.min(6.3, Math.max(2.55, k * 0.47))
      if (d.usage) marker(x, y, r, seats[state], 1.3)
      if (d.power && p.kind === 'seat') {
        const off = d.usage ? r * 0.87 : 0
        const u = x + off,
          v = y - off
        const a = r * (d.usage ? 0.68 : 1)
        marker(u, v, a, sockets[socket], 1)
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
    marker(x, y, 11, obj.ink + '36', 0)
    marker(x, y, 9.5, obj.ink, 1.5)
    g.fillStyle = square && (p.kind === 'water' || p.kind === 'restroom') ? '#102e31' : 'white'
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
    const meter = areaMeters.value.get(z.p.id)
    if (!rows.length) {
      if (meter && reserve(x, y, 28, 28)) gauge(z.p.id, x, y, 12.5, meter.first, meter.inner)
      else if (z.open && reserve(x, y, 10, 10)) marker(x, y, 4, '#16846d')
      continue
    }
    const width = Math.ceil(Math.max(...rows.map((r) => g.measureText(r.text).width))) + 25
    const textHeight = rows.reduce((v, r) => v + (r.values ? 25 : 18), 6)
    const joined = meter && reserve(x, y, width + 31, Math.max(32, textHeight))
    const labeled = joined || reserve(x, y, width, textHeight)
    if (meter && !joined) {
      // A stacked gauge must stay inside its own rotated zone. Transform a
      // vertical screen offset back onto its two local axes before placing it.
      const offset = textHeight / 2 + 18
      const angle = f.bearing + z.p.rotation
      const span = ((offset + 14) * 2) / (k * tilt)
      const fits = Math.abs(Math.sin(angle)) * span <= z.p.w && Math.abs(Math.cos(angle)) * span <= z.p.h
      const offsets = !labeled ? [0] : fits ? [-offset, offset] : []
      const dy = offsets.find((v) => reserve(x, y + v, 28, 28))
      if (dy !== undefined) gauge(z.p.id, x, y + dy, 12.5, meter.first, meter.inner)
    }
    if (!labeled) continue
    const cardWidth = joined ? width + 31 : width
    const height = joined ? Math.max(32, textHeight) : textHeight
    const left = square ? Math.round(x - cardWidth / 2) : x - width / 2,
      top = square ? Math.round(y - height / 2) : y - height / 2
    rect(left, top + 2, cardWidth, height, 9, '#14274232')
    rect(left, top, cardWidth, height, 9, square ? '#fffffffa' : '#fcfdfffa')
    if (joined) gauge(z.p.id, left + width + 14, top + height / 2, 12, meter.first, meter.inner, true)
    let cy = top + 12 + (height - textHeight) / 2
    for (const r of rows) {
      if (square) {
        const start = r === rows[0] ? top : cy - 9
        const end = r === rows.at(-1) ? top + height : cy + (r.values ? 16 : 9)
        rect(left, start, 3, end - start, 0, r.ink)
      } else marker(left + 9, cy, 3.3, r.ink, 0)
      g.fillStyle = square ? '#191919' : '#1d3045'
      g.fillText(r.text, square ? left + width / 2 + 1.5 : x + 4, cy + 0.6)
      if (r.values && r.colors) {
        let px = left + (square ? 9 : 7)
        const all = total(r.values)
        for (const [i, v] of r.values.entries()) {
          if (!v) continue
          const part = ((width - (square ? 16 : 14)) * v) / all
          rect(px, cy + 8, part, square ? 3 : 3.7, 1, r.colors[i])
          px += part
        }
        cy += 7
      }
      cy += 18
    }
  }
  // Suppress a covered marker and its hit area together at per-shelf zoom.
  if (square && !grouped.value) drawShelfMeters()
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
