<script setup lang="ts">
import { computed } from 'vue'
import { day, conflict } from '../store'
import type { Slot } from '../store'
import { dayRangeLabel, rangeLabel } from './timing'
const props = defineProps<{
  date: number
  from?: number
  to?: number
  slots: Slot[]
  min: number
  max: number
  closed?: boolean
}>()
const visible = computed(() =>
  props.slots.filter((b) => conflict(props.date, props.date + day, b.starts, b.ends)),
)
const pct = (t: number) => 100 * Math.max(0, Math.min(1, (t - props.date) / day))
function rect(left: number, right: number) {
  return { left: pct(left) + '%', width: pct(right) - pct(left) + '%' }
}
const summary = computed(() => {
  const status = visible.value.length
    ? '已占用 ' + visible.value.map((b) => dayRangeLabel(props.date, b.starts, b.ends)).join('，')
    : '当天暂无占用'
  if (props.closed) return '暂停使用。' + status
  return props.from != null && props.to != null
    ? status + '。所选 ' + rangeLabel(props.from, props.to)
    : status
})
</script>
<template>
  <div class="daybar" role="img" :aria-label="summary" :title="summary">
    <div class="strip">
      <i v-if="closed" class="unavailable" :style="{ width: '100%' }"></i>
      <template v-else>
        <i class="unavailable" :style="rect(date, min)"></i>
        <i class="unavailable" :style="rect(max, date + day)"></i>
        <i v-if="from != null && to != null" class="selected" :style="rect(from, to)"></i>
      </template>
      <i
        v-for="b in visible"
        :key="b.starts"
        class="occupied"
        :style="rect(b.starts, b.ends)"
        :title="'已占用 ' + dayRangeLabel(date, b.starts, b.ends)"
      ></i>
    </div>
    <div class="scale">
      <span v-for="i in ['00', '06', '12', '18', '24']" :key="i">{{ i }}</span>
    </div>
  </div>
</template>
<style scoped>
.daybar {
  font-variant-numeric: tabular-nums;
  line-height: 1;
  min-width: 0;
}
.strip {
  position: relative;
  overflow: hidden;
  height: 13px;
  background: #ccfbf1;
  border-radius: 4px;
}
.strip i,
.strip::after {
  display: block;
  position: absolute;
  inset-block: 0;
}
.strip::after {
  content: '';
  inset-inline: 0;
  pointer-events: none;
  background: repeating-linear-gradient(
    to right,
    transparent 0 calc(100% / 24 - 1px),
    #ffffffab calc(100% / 24 - 1px) calc(100% / 24)
  );
}
.unavailable {
  background: #e2e8f0;
}
.selected {
  background: #4f46e5;
}
.occupied {
  background: repeating-linear-gradient(-45deg, #ea580c 0 4px, #fb923c 4px 7px);
}
.scale {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: #64748b;
  margin-top: 5px;
}
</style>
