<script setup lang="ts">
import { computed, useId } from 'vue'
import { Pause, Wrench, ShieldAlert, CircleAlert, TriangleAlert } from 'lucide-vue-next'
import { jobColors } from './model'
import type { Frame } from './camera'
import { states, hatchDegrees, type StatusMark } from './status'
const props = defineProps<{ marks: StatusMark[]; frame: Frame; three?: boolean }>()
const icons = {
  closed: Pause,
  maintenance: Wrench,
  emergency: ShieldAlert,
  fault: CircleAlert,
  limited: TriangleAlert,
}
const uid = 'hatch-' + useId()
const shapes = computed(() =>
  props.three
    ? []
    : props.marks.flatMap((m) => {
        if (!m.shape) return []
        const { outer, holes } = m.shape
        const d = [outer, ...holes]
          .map((r) => 'M' + r.map((p) => p.x + ',' + p.y).join('L') + 'Z')
          .join(' ')
        return [{ id: m.id, status: m.statuses[0], d, theme: states[m.statuses[0]] }]
      }),
)
const kinds = computed(() => [...new Set(shapes.value.map((s) => s.status))])
const transform = computed(() => {
  const f = props.frame
  return [
    'translate(' + f.cx + ',' + f.cy + ')',
    'scale(' + f.scale + ')',
    'rotate(' + (f.bearing * 180) / Math.PI + ')',
    'translate(' + -f.x + ',' + -f.y + ')',
  ].join(' ')
})
const spacing = computed(() => Math.min(30, Math.max(13, props.frame.scale * 4.4)) / props.frame.scale)
// Project only explicit incidents. Labels stay upright and constant in pixels
// while the hatch follows the floor. Never intercept picking or gestures.
const pins = computed(() => {
  const f = props.frame,
    c = Math.cos(f.bearing),
    s = Math.sin(f.bearing)
  const boxes: { x: number; y: number; w: number; h: number }[] = []
  return props.marks.flatMap((m) => {
    if (!m.anchor) return []
    const dx = m.anchor.x - f.x,
      dy = m.anchor.y - f.y
    const x = f.cx + (c * dx - s * dy) * f.scale
    const y = f.cy + ((s * dx + c * dy) * Math.cos(f.tilt) - m.height * Math.sin(f.tilt)) * f.scale
    if (x < -60 || x > f.width + 60 || y < -32 || y > f.height + 60) return []
    const area = !!m.shape
    const status = m.statuses[0]
    const width = area ? 43 + states[status].text.length * 12 : 0
    // A single room may be narrower than a complete tag at building scale.
    const caption =
      area &&
      f.scale > 1.65 &&
      (m.clearance ?? 0) * f.scale > 10 &&
      m.shape!.outer.some(
        (p) => Math.abs(c * (p.x - m.anchor!.x) - s * (p.y - m.anchor!.y)) * f.scale > width / 2,
      )
    const w = caption ? width : 18 * Math.max(1, m.statuses.length)
    const h = caption ? 24 : 17
    let top = y - (area ? 0 : Math.min(29, Math.max(10, f.scale * 1.12)))
    // Keep differently typed, coincident restrictions legible.
    for (
      let n = 0;
      n < 4 &&
      boxes.some(
        (b) => Math.abs(b.x - x) < (b.w + w) / 2 + 2 && Math.abs(b.y - top) < (b.h + h) / 2 + 2,
      );
      n++
    )
      top -= h + 3
    boxes.push({ x, y: top, w, h })
    return [{ m, x, y, top, caption, area, w, h }]
  })
})
// Resolve marker clicks through the existing camera's click/drag threshold.
function pick(pt: { x: number; y: number }) {
  return pins.value.findLast((p) => Math.abs(p.x - pt.x) < p.w / 2 && Math.abs(p.top - pt.y) < p.h / 2)
    ?.m.target
}
defineExpose({ pick })
</script>
<template>
  <div class="map-incidents">
    <svg v-if="shapes.length" aria-hidden="true" height="100%" width="100%" class="status-surfaces">
      <defs>
        <pattern
          v-for="key in kinds"
          :id="uid + key"
          :key="key"
          patternUnits="userSpaceOnUse"
          :width="spacing"
          :height="spacing"
          :patternTransform="'rotate(' + hatchDegrees(key) + ')'"
        >
          <rect
            :width="spacing"
            :height="spacing"
            :fill="states[key].fill"
            :opacity="states[key].wash"
          />
          <rect
            :x="spacing * 0.45"
            :width="spacing * 0.105"
            :height="spacing"
            :fill="states[key].fill"
            :opacity="states[key].stripe"
          />
        </pattern>
      </defs>
      <g :transform="transform">
        <path
          v-for="shape in shapes"
          :key="shape.id"
          :data-scope="shape.id"
          :d="shape.d"
          fill-rule="evenodd"
          :fill="'url(#' + uid + shape.status + ')'"
          :stroke="shape.theme.fill"
          :stroke-width="shape.status === 'emergency' ? 2.6 : 1.8"
          stroke-opacity=".9"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
        />
      </g>
    </svg>
    <div
      v-for="{ m, x, y, top, caption, area } in pins"
      :key="m.id"
      :data-status-for="m.id"
      class="status-pin"
      :class="{ caption, area }"
      role="img"
      :aria-label="m.title"
      :style="{
        transform: 'translate3d(' + x + 'px,' + top + 'px,0) translate(-50%,-50%)',
        '--ink': m.taskState ? jobColors[m.taskState] : states[m.statuses[0]].ink,
        '--stem': y - top + 'px',
      }"
    >
      <i v-if="y - top > 8"></i>
      <span v-if="m.taskCount" class="work-count">{{ m.taskCount }}</span>
      <span
        v-for="s in m.statuses"
        :key="s"
        :style="{ background: area ? states[s].ink : states[s].fill }"
      >
        <component
          :is="icons[s]"
          :stroke-width="2.6"
          :fill="s === 'closed' ? 'currentColor' : 'none'"
        /><template v-if="caption">{{ states[s].text }}</template>
      </span>
    </div>
  </div>
</template>
<style scoped>
.map-incidents,
.status-surfaces {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.map-incidents {
  overflow: hidden;
}
.status-pin {
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
  align-items: center;
  border-radius: 100px;
  box-shadow: 0 1px 4px #17253438;
  font-weight: 650;
  font-size: 12px;
  line-height: 1.25;
  white-space: nowrap;
  color: white;
}
.status-pin i {
  position: absolute;
  width: 1.5px;
  top: 50%;
  left: calc(50% - 0.75px);
  height: var(--stem);
  background: var(--ink);
  box-shadow: 0 0 0 0.75px #fffd;
}
.status-pin span {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1.5px solid white;
  border-radius: 100px;
  padding: 2px;
}
.status-pin svg {
  width: 12px;
  height: 12px;
}
.status-pin .work-count {
  min-width: 20px;
  background: var(--ink);
  font-size: 11px;
  padding: 2px 4px;
}
.status-pin.caption span {
  padding: 4px 9px 4px 7px;
  border-width: 1px;
  letter-spacing: 0.025em;
}
.status-pin.caption svg {
  width: 13px;
  height: 13px;
}
</style>
