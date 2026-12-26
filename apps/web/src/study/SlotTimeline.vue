<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, ChevronUp } from 'lucide-vue-next'
import { bookingBounds, bookingStep, conflict, day, useApp } from '../store'
import { dayLabel, dayRangeLabel, midnight } from './timing'
import DayBar from './DayBar.vue'

const props = defineProps<{ target: string; closed: boolean }>()
const a = useApp()
const expanded = ref(false)
const today = computed(() => midnight(a.now))
const bounds = computed(() => bookingBounds(a.now))
const slots = computed(() =>
  a.state.slots.filter((s) => s.target === props.target).sort((a, b) => a.starts - b.starts),
)
const days = computed(() => {
  const result = []
  // The final bookable start may run past midnight. Keep that extra day's
  // occupied segment visible without offering it as a new start date.
  const end = Math.max(bounds.value.last + bookingStep, ...slots.value.map((s) => s.ends))
  for (let date = today.value; date < end; date += day) {
    const entries = slots.value.filter((s) => conflict(date, date + day, s.starts, s.ends))
    result.push({ date, entries })
  }
  return result
})
const occupiedDays = computed(() => days.value.filter((d) => d.date === today.value || d.entries.length))
</script>
<template>
  <section class="slot-timeline" aria-label="已预约时段">
    <div class="between">
      <h3>已预约时段</h3>
      <button
        v-if="days.length > occupiedDays.length"
        type="button"
        class="plain"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{ expanded ? '收起空闲日期' : '全部日期' }}<ChevronUp v-if="expanded" /><ChevronDown v-else />
      </button>
    </div>
    <div class="timeline-key"><span>空闲</span><span>已占用</span><span>不可选</span></div>
    <div v-for="{ date, entries } in expanded ? days : occupiedDays" :key="date" class="timeline-date">
      <div class="between">
        <b>{{ dayLabel(date, today) }}</b>
        <small>{{ entries.length ? entries.length + ' 段占用' : '暂无预约' }}</small>
      </div>
      <DayBar
        :date="date"
        :slots="entries"
        :min="bounds.first"
        :max="bounds.last + bookingStep"
        :closed="closed"
      />
      <div v-if="entries.length" class="slot-times">
        <span v-for="s in entries" :key="s.starts">{{ dayRangeLabel(date, s.starts, s.ends) }}</span>
      </div>
    </div>
  </section>
</template>
<style scoped>
.slot-timeline,
.timeline-date {
  display: grid;
  gap: 12px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.slot-timeline .plain {
  padding: 4px 0 4px 6px;
  gap: 3px;
  font-size: 0.9rem;
  color: var(--primary);
}
.slot-timeline .lucide {
  width: 15px;
  height: 15px;
}
.timeline-date {
  gap: 8px;
  font-size: 0.93rem;
}
.timeline-date + .timeline-date {
  border-top: 1px solid #edf1f6;
  padding-top: 12px;
}
.timeline-date small {
  font-size: 12px;
}
.timeline-key,
.slot-times {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  color: #475569;
  font-size: 12px;
}
.timeline-key span::before {
  content: '';
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 4px;
  border-radius: 2px;
  background: #99f6e4;
}
.timeline-key span:nth-child(2)::before {
  background: repeating-linear-gradient(-45deg, #ea580c 0 4px, #fb923c 4px 7px);
}
.timeline-key span:nth-child(3)::before {
  background: #e2e8f0;
}
.slot-times {
  gap: 6px;
}
.slot-times span {
  padding: 3px 7px;
  color: #9a3412;
  background: #ffedd5;
  border-radius: 5px;
}
</style>
