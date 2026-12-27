<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import { csvText, csvTime } from '../../../../packages/shared/csv'
import { computed, ref } from 'vue'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'
import { CalendarCheck, Clock3, ChevronRight } from 'lucide-vue-next'
import { useApp, formatTime, minute, libraryDay, type Attendance } from '../store'
import { clockLabel, dutyText, type Worker } from './data'
defineOptions({ inheritAttrs: false })
const props = defineProps<{ workers: Worker[]; me?: Worker }>()
const a = useApp()
const employee = computed(() => a.role === 'staff')
const days = ref(1),
  choice = ref(''),
  extra = ref(60)
const range = [
  { name: '今天', id: 1 },
  { name: '近 7 天', id: 7 },
  { name: '近 30 天', id: 30 },
]
const durations = [30, 60, 90, 120, 180, 240].map((n) => ({ label: n + ' 分钟', value: n }))
const beforeStart = computed(() => a.now < libraryDay(a.now) + (props.me?.startMinute ?? 0) * minute)
const afterClose = computed(() => a.now >= libraryDay(a.now) + (props.me?.endMinute ?? 0) * minute)
const extraSelected = computed(() => props.me?.started && props.me.untilAt !== props.me.planned)
const isOff = computed(() => !props.me?.started || props.me.duty === '下班')
const name = (id: string) => props.workers.find((w) => w.id === id)?.name ?? id
const duration = (ms: number) => {
  const n = Math.floor(ms / minute)
  return Math.floor(n / 60) + ' 时 ' + (n % 60) + ' 分'
}
const {
  data: summary,
  failed,
  load,
} = useQuery<Attendance>(
  () => 'attendance?days=' + days.value,
  () => a.stamp('attendance') + Math.floor(a.now / minute),
)
function exportTotals() {
  const data = summary.value!
  return csvText(data.totals, {
    统计开始: () => csvTime(data.from),
    统计截至: () => csvTime(data.at),
    工号: (r) => r.userId,
    员工: (r) => name(r.userId),
    出勤班次: (r) => r.shifts,
    '净工时（秒）': (r) => Math.floor(r.workMs / 1000),
    '其中加班（秒）': (r) => Math.floor(r.extraMs / 1000),
    接收: (r) => r.accepted,
    完成: (r) => r.finished,
    按时完成: (r) => r.onTime,
    下班暂停: (r) => r.pauses,
  })
}
async function punch(action: string) {
  if (
    await a.act(
      'punch',
      { action, ...(action === '加班' ? { minutes: extra.value } : {}) },
      action === '加班' ? '已登记加班，请选择要处理的任务' : action + '打卡成功',
    )
  ) {
    choice.value = ''
    await load()
  }
}
</script>
<template>
  <article class="panel attendance" v-bind="$attrs">
    <div class="between wrap">
      <h2 class="row">
        <CalendarCheck class="primary" />{{ employee ? '我的考勤' : '考勤与任务统计' }}
      </h2>
      <div class="row gap6 wrap">
        <Select
          v-model="days"
          :options="range"
          option-label="name"
          option-value="id"
          aria-label="统计周期"
        />
        <ExportCsv
          file="考勤与任务统计"
          :source="exportTotals"
          :disabled="!summary?.totals.length || failed"
        />
        <RouterLink class="row gap6" :to="a.link('attendance')">考勤档案<ChevronRight /></RouterLink>
      </div>
    </div>
    <template v-if="me">
      <div class="between wrap">
        <div class="stack gap6">
          <div class="row">
            <Tag :value="dutyText(me, a.now)" :severity="isOff ? 'secondary' : 'success'" /><b>{{
              me.name
            }}</b>
          </div>
          <small v-if="!isOff && me.started && me.untilAt"
            >{{ formatTime(me.started) }} 上班 · {{ formatTime(me.untilAt) }}
            {{ extraSelected ? '加班结束' : '自动下班' }}</small
          >
          <small v-else
            >{{ me.independent ? '个人' : '全馆' }}班次 {{ clockLabel(me.startMinute) }} –
            {{ clockLabel(me.endMinute) }}（北京时间）{{
              afterClose ? ' · 今日常规班次已结束' : beforeStart ? ' · 尚未到上班时间' : ''
            }}</small
          >
        </div>
        <div class="actions">
          <Button
            v-if="isOff && !afterClose && !beforeStart"
            size="small"
            :loading="a.pending"
            @click="punch('上班')"
            ><Clock3 />打卡上班</Button
          >
          <template v-if="!isOff">
            <Button v-if="me.duty === '休息'" size="small" :disabled="a.pending" @click="punch('返岗')"
              >返岗</Button
            >
            <Button
              v-else
              size="small"
              severity="secondary"
              outlined
              :disabled="a.pending"
              @click="punch('休息')"
              >休息</Button
            >
            <Button size="small" severity="secondary" outlined @click="choice = '下班'">打卡下班</Button>
          </template>
          <Button
            v-if="!extraSelected"
            size="small"
            :outlined="!isOff || !afterClose"
            @click="choice = '加班'"
            >选择加班</Button
          >
        </div>
      </div>
      <small
        >到点自动下班，正在执行的任务会暂停。加班期间不再自动派单，可从自己的待办中选取任务继续。</small
      >
    </template>
    <RequestState v-if="!summary" label="考勤统计" :failed="failed" @retry="load" />
    <div v-else-if="employee" class="personal-metrics">
      <template v-for="s in summary.totals" :key="s.userId"
        ><div
          v-for="[label, value] of [
            ['出勤', duration(s.workMs)],
            ['其中加班', duration(s.extraMs)],
            ['下班暂停', s.pauses],
            ['接收', s.accepted],
            ['完成', s.finished],
            ['按时完成', s.onTime],
          ]"
          :key="label"
        >
          <small>{{ label }}</small><b>{{ value }}</b>
        </div></template
      >
    </div>
    <div v-else-if="summary" class="attendance-scroll">
      <table>
        <thead>
          <tr>
            <th v-if="!employee">员工</th>
            <th>出勤</th>
            <th>其中加班</th>
            <th>接收</th>
            <th>完成</th>
            <th>按时完成</th>
            <th>下班暂停</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in summary.totals" :key="s.userId">
            <th v-if="!employee">{{ name(s.userId) }}</th>
            <td>{{ duration(s.workMs) }}</td>
            <td>{{ duration(s.extraMs) }}</td>
            <td>{{ s.accepted }}</td>
            <td>{{ s.finished }}</td>
            <td>{{ s.onTime }}</td>
            <td :class="{ warning: s.pauses }">{{ s.pauses }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <small v-if="!employee"
      >按上班日归集工时，扣除休息。任务按操作日统计，排除撤回记录和仿真馆员。到点下班或手动下班会暂停执行中的任务，保留原负责人和进度，可在任务页转派。</small
    >
  </article>
  <Dialog
    :visible="!!choice"
    @update:visible="choice = ''"
    modal
    :header="choice === '加班' ? '选择加班' : '打卡下班'"
  >
    <div class="form">
      <template v-if="choice === '加班'">
        <p>
          {{
            isOff ? '从现在开始计时。' : '从本班原定下班时间开始计算。'
          }}到时自动下班，也可以提前打卡结束。
        </p>
        <label
          >加班时长<Select
            v-model="extra"
            :options="durations"
            option-label="label"
            option-value="value"
        /></label>
        <small>加班结束时间 {{ formatTime((me?.planned ?? a.now) + extra * minute) }}</small>
      </template>
      <p v-else>执行中的任务会自动暂停，其他待办保留。下次打卡上班或选择加班后可手动继续。</p>
      <Button :loading="a.pending" @click="punch(choice)">确认{{ choice }}</Button>
    </div>
  </Dialog>
</template>
<style scoped>
.attendance {
  gap: 15px;
}
.personal-metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1rem 0.25rem;
}
.personal-metrics > div {
  display: grid;
  gap: 0.3rem;
}
.personal-metrics small {
  color: var(--p-text-muted-color);
}
.personal-metrics b {
  font-size: 0.9rem;
}
.attendance-scroll {
  overflow-x: auto;
  max-width: 100%;
}
.attendance table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.attendance th,
.attendance td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
  font-size: 14px;
}
.attendance thead th {
  background: var(--soft);
  color: var(--muted);
  font-weight: 500;
  font-size: 13px;
}
.attendance small {
  line-height: 1.65;
}
@media (max-width: 640px) {
  .attendance th,
  .attendance td {
    padding: 8px;
    font-size: 13px;
  }
}
</style>
