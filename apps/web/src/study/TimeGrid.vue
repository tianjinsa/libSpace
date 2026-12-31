<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { bookingStep, day, minute, conflict } from '../store'
import type { Slot, StudyInfo } from '../store'
import { clockText, rangeLabel, quarters } from './timing'
import DayBar from './DayBar.vue'
import { vIndicator } from '../endfield/indicator'
const start = defineModel<number>({ required: true })
const props = defineProps<{
  date: number
  duration: number
  min: number
  max: number
  slots: Slot[]
  mine: StudyInfo['bookings']
  closed: boolean
}>()
const end = computed(() => start.value + props.duration * minute)
const period = ref(0)
watch(
  [start, () => props.date],
  () => {
    period.value = Math.min(3, Math.max(0, Math.floor((start.value - props.date) / (day / 4))))
  },
  { immediate: true },
)
const times = computed(() =>
  quarters(props.date).map((t) => {
    const until = t + props.duration * minute
    const occupied = props.slots.some((b) => conflict(t, t + bookingStep, b.starts, b.ends))
    const overlaps = props.slots.some((b) => conflict(t, until, b.starts, b.ends))
    const mine = props.mine.some((b) => conflict(t, until, b.starts, b.ends))
    const reason = props.closed
      ? '暂停开放'
      : t < props.min
        ? '时间已过'
        : t > props.max
          ? '超过 7 天'
          : occupied
            ? '已占用'
            : overlaps
              ? '空档不足'
              : mine
                ? '与个人预约冲突'
                : ''
    return { t, label: clockText(t), reason, occupied }
  }),
)
const bands = computed(() =>
  ['00–06', '06–12', '12–18', '18–24'].map((name, i) => {
    const slots = times.value.slice(i * 24, (i + 1) * 24)
    return {
      name,
      slots,
      free: slots.filter((t) => !t.reason).length,
      unavailable:
        slots.every((s) => s.t < props.min || s.t > props.max) && !slots.some((s) => s.occupied),
    }
  }),
)
const occupied = computed(() =>
  props.slots.filter((b) =>
    conflict(props.date, Math.max(props.date + day, end.value), b.starts, b.ends),
  ),
)
const next = computed(() => times.value.find((i) => i.t > start.value && !i.reason))
</script>
<template>
  <section class="schedule" aria-label="当天预约时间线">
    <div class="between wrap">
      <b>开始时间</b>
      <div class="legend-time">
        <span>可选</span><span>本次</span><span>已占用</span><span>不可选</span>
      </div>
    </div>
    <DayBar
      :date="date"
      :from="start"
      :to="end"
      :slots="slots"
      :min="min"
      :max="max + bookingStep"
      :closed="closed"
    />
    <div v-if="occupied.length" class="conflicts" aria-label="已有预约">
      <b>已占用</b
      ><span v-for="s in occupied" :key="s.starts"
        >{{ s.starts < date ? '前一天 ' : s.starts >= date + day ? '次日 ' : ''
        }}{{ rangeLabel(s.starts, s.ends) }}</span
      >
    </div>
    <div v-indicator class="periods">
      <button
        v-for="(b, i) in bands"
        :key="b.name"
        type="button"
        :aria-pressed="i === period"
        :disabled="b.unavailable"
        @click="period = i"
      >
        {{ b.name }}<small>{{ b.free ? b.free + ' 个可选' : '无可选' }}</small>
      </button>
    </div>
    <div class="times" role="group" aria-label="每 15 分钟一个起点">
      <button
        v-for="item in bands[period].slots"
        :key="item.t"
        type="button"
        :disabled="!!item.reason"
        :aria-pressed="item.t === start"
        :title="item.label + ' · ' + (item.reason || '可选')"
        :aria-label="item.label + ' ' + (item.reason || '可选')"
        :class="{ occupied: item.occupied, inside: !item.reason && item.t > start && item.t < end }"
        @click="start = item.t"
      >
        {{ item.label }}
      </button>
    </div>
    <div class="between wrap">
      <small>每 15 分钟一格，最多提前 7 天</small>
      <button class="jump" v-if="next" type="button" @click="start = next.t">
        下个可选 {{ next.label }} →
      </button>
    </div>
  </section>
</template>
<style scoped>
.schedule {
  display: grid;
  gap: 10px;
  font-variant-numeric: tabular-nums;
  min-width: 0;
}
.schedule .between {
  gap: 6px;
}
.legend-time {
  display: flex;
  gap: 10px;
  font-size: 12px;
  color: #475569;
}
.legend-time span::before {
  content: '';
  display: inline-block;
  width: 9px;
  height: 9px;
  margin-right: 4px;
  border-radius: 2px;
  background: #99f6e4;
}
.legend-time span:nth-child(2)::before {
  background: #4f46e5;
}
.legend-time span:nth-child(3)::before {
  background: #f97316;
}
.legend-time span:nth-child(4)::before {
  background: #e2e8f0;
}
.periods,
.times {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
.periods {
  padding: 4px;
  background: #f1f5f9;
  border-radius: 10px;
  gap: 2px;
}
.periods button,
.times button,
.jump {
  border: 0;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  color: #475569;
  background: none;
  padding: 6px 0;
  border-radius: 7px;
}
.periods button small {
  display: block;
  font-size: 11px;
  margin-top: 2px;
  font-weight: 400;
  color: inherit;
}
.periods button[aria-pressed='true'] {
  color: #4338ca;
  background: white;
  box-shadow: 0 1px 4px #0f172a1a;
}
.periods button:disabled {
  opacity: 0.58;
  cursor: default;
}
.times {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.times button {
  background: #e6faf6;
  color: #115e59;
  min-height: 36px;
  box-shadow: inset 0 0 0 1px #bbede2;
}
.times button.inside {
  background: #e0e7ff;
  color: #3730a3;
  box-shadow: inset 0 0 0 1px #c7d2fe;
}
.times button[aria-pressed='true']:enabled {
  background: #4f46e5;
  color: white;
  box-shadow: none;
}
.times button:enabled:hover,
.periods button:enabled:hover {
  outline: 1px solid #4f46e5;
}
.times button:disabled {
  background: #f1f5f9;
  color: #94a3b8;
  cursor: not-allowed;
  box-shadow: none;
}
.times button.occupied,
.conflicts span {
  background: #ffedd5;
  color: #9a3412;
}
.times button.occupied {
  text-decoration: line-through;
}
.conflicts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  color: #9a3412;
  font-size: 12px;
  max-height: 84px;
  overflow: auto;
}
.conflicts span {
  border-radius: 5px;
  padding: 2px 6px;
}
.jump {
  color: #4f46e5;
}
@media (max-width: 500px) {
  .schedule {
    gap: 7px;
  }
  .times {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .times button {
    min-height: 38px;
  }
  .legend-time {
    gap: 6px;
    font-size: 11px;
  }
  .schedule .between small {
    font-size: 11px;
  }
  .periods button {
    font-size: 12px;
  }
  .jump {
    font-size: 12px;
  }
}
</style>
