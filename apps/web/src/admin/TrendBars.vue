<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Origin } from '../../../../packages/shared/operations'
import { number, ratio } from './report'

type Point = { label: string; tick: string; human: number; sim: number; possible?: number }
const props = defineProps<{ points: Point[]; source: Origin; unit: string }>()
defineEmits<{ pick: [index: number] }>()
const active = ref<number>()
const percent = computed(() => props.points[0]?.possible !== undefined)
const value = (point: Point, n: number) =>
  point.possible === undefined ? n : point.possible ? (n * 100) / point.possible : 0
const label = (point: Point, n: number) =>
  point.possible === undefined ? number(n) + ' ' + props.unit : ratio(n, point.possible)
const total = (p: Point) => p.human + p.sim
const max = computed(() => {
  const peak = Math.max(...props.points.map((p) => value(p, total(p))))
  if (!peak) return percent.value ? 100 : 4
  const step = 10 ** Math.floor(Math.log10(peak / 4))
  const result = 4 * Math.ceil(peak / 4 / step) * step
  return percent.value ? Math.min(100, Math.max(0.0004, result)) : Math.max(4, Math.ceil(result / 4) * 4)
})
const focused = computed(() => (active.value === undefined ? undefined : props.points[active.value]))
const tick = (scale: number) => Number(((max.value * scale) / 4).toFixed(5)) + (percent.value ? '%' : '')
const ticks = computed(() => {
  if (percent.value) return new Set([0, 4, 8, 12, 16, 20])
  const last = props.points.length - 1
  const n = last > 6 ? 4 : last
  return new Set(Array.from({ length: n + 1 }, (_, i) => Math.round((i * last) / (n || 1))))
})
function height(point: Point, n: number) {
  return (value(point, n) / max.value) * 100 + '%'
}
</script>
<template>
  <div class="plot" :class="{ dense: !percent && points.length > 7 }" @mouseleave="active = undefined">
    <div class="axis" aria-hidden="true">
      <div v-for="n in [4, 3, 2, 1, 0]" :key="n">
        <span>{{ tick(n) }}</span>
      </div>
    </div>
    <div class="columns">
      <button
        v-for="(p, i) in points"
        :key="p.label"
        :class="{ future: p.possible === 0 }"
        :disabled="!total(p)"
        :aria-label="p.label + '，' + (p.possible === 0 ? '未到时段' : label(p, total(p)))"
        @mouseenter="active = i"
        @focus="active = i"
        @blur="active = undefined"
        @click="$emit('pick', i)"
      >
        <i v-if="p.sim" class="sim" :style="{ height: height(p, p.sim) }"></i>
        <i v-if="p.human" class="human" :style="{ height: height(p, p.human) }"></i>
        <span v-if="ticks.has(i)" aria-hidden="true">{{ p.tick }}</span>
      </button>
      <div
        v-if="focused && active !== undefined"
        class="hint"
        :class="{ right: active >= points.length / 2 }"
      >
        <strong>{{ focused.label }}</strong>
        <span v-if="focused.possible === 0">未到时段</span>
        <template v-else>
          <b>{{ label(focused, total(focused)) }}</b>
          <small v-if="source === 'all'"
            >人工 {{ label(focused, focused.human) }} · 仿真 {{ label(focused, focused.sim) }}</small
          >
        </template>
      </div>
    </div>
  </div>
</template>
<style scoped>
.plot {
  height: 202px;
  position: relative;
  display: flex;
  padding-bottom: 25px;
  margin: 6px 0 0;
  isolation: isolate;
}
.axis {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: flex-end;
  flex: none;
}
.axis div {
  display: flex;
  align-items: center;
  height: 0;
  font-size: 11px;
  color: var(--muted);
  padding-right: 9px;
}
.axis div::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  border-top: 1px dashed #e3e9f2;
  z-index: -1;
}
.axis span {
  background: white;
  padding-right: 5px;
}
.columns {
  display: flex;
  flex: 1;
  min-width: 0;
  position: relative;
}
.columns button {
  position: relative;
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-direction: column;
  background: transparent;
  color: var(--muted);
}
.columns button.future {
  background: repeating-linear-gradient(135deg, #f8fafc 0, #f8fafc 4px, #eef2f7 4px, #eef2f7 6px);
}
.columns button span {
  position: absolute;
  top: calc(100% + 8px);
  font-size: 11px;
  white-space: nowrap;
}
.columns button:hover,
.columns button:focus-visible {
  background-color: #eef2ff;
}
.columns button i {
  width: 65%;
  max-width: 44px;
  min-height: 2px;
  flex-shrink: 0;
  display: block;
}
.columns i:first-child {
  border-radius: 4px 4px 0 0;
}
.sim {
  background: #0fafa4;
}
.human {
  background: #534de6;
}
.columns button:hover i {
  filter: brightness(0.9);
}
.hint {
  position: absolute;
  top: 0;
  right: 0;
  background: #17243cec;
  color: #fff;
  padding: 10px 14px;
  border-radius: 10px;
  box-shadow: 0 6px 20px #17243c22;
  pointer-events: none;
  display: grid;
  gap: 3px;
  font-size: 12px;
  max-width: 90%;
}
.hint.right {
  right: auto;
  left: 0;
}
.hint b {
  font-size: 17px;
}
.hint small {
  color: #dbeafe;
  font-size: 12px;
}
.dense .columns button:first-child span {
  left: 0;
}
.dense .columns button:last-of-type span {
  right: 0;
}
@container (max-width:440px) {
  .columns button span {
    font-size: 10px;
  }
}
</style>
