<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { attendancePageSize, day, minute, type AttendanceHistory } from '../../../../packages/shared'
import { traceTime } from '../../../../packages/shared/trace'
import { useApp } from '../store'
import { useQuery } from '../components/useQuery'
import PageBar from '../components/PageBar.vue'
import RequestState from '../components/RequestState.vue'
import { type Worker, clockLabel } from './data'
import { dateKey, midnight } from '../admin/report'
const props = defineProps<{ workers: Worker[] }>()
defineEmits<{ close: [] }>()
const a = useApp(),
  admin = a.role === 'admin'
const changes = ref(false),
  staff = ref(''),
  start = ref(''),
  end = ref(''),
  page = ref(1)
const names = computed(() => [{ name: '全部人员', id: '' }, ...props.workers.filter((w) => !w.bot)])
const person = (id: string) => props.workers.find((w) => w.id === id)?.name || id
const invalid = computed(() => !!start.value && !!end.value && start.value > end.value)
watch(
  [start, end, staff, changes],
  () => {
    page.value = 1
  },
  { flush: 'sync' },
)
const { data, failed, load } = useQuery<AttendanceHistory>(
  () => {
    if (invalid.value) return ''
    const q = new URLSearchParams({
      page: String(page.value),
      view: changes.value ? 'changes' : 'shifts',
    })
    if (staff.value) q.set('staff', staff.value)
    if (start.value) q.set('from', String(midnight(start.value)))
    if (end.value) q.set('until', String(midnight(end.value) + day))
    return 'attendance/history?' + q
  },
  () => a.stamp('attendance'),
  120,
)
function clear() {
  staff.value = start.value = end.value = ''
}
function minutes(time: number) {
  return Math.floor(Math.max(0, time) / minute)
}
function lastMonth() {
  start.value = dateKey(a.now - 29 * day)
  end.value = dateKey(a.now)
}
</script>
<template>
  <Dialog
    :visible="true"
    modal
    header="考勤档案"
    :style="{ width: 'min(740px,96vw)' }"
    @update:visible="$emit('close')"
  >
    <div class="stack gap10 archive">
      <div class="between wrap">
        <div v-if="admin" class="tabs">
          <button :class="{ active: !changes }" @click="changes = false">打卡记录</button
          ><button :class="{ active: changes }" @click="changes = true">排班变更</button>
        </div>
        <Select
          v-if="admin"
          placeholder="全部人员"
          v-model="staff"
          option-label="name"
          option-value="id"
          :options="names"
          aria-label="考勤人员"
        />
      </div>
      <div class="controls">
        <InputText type="date" aria-label="开始日期" v-model="start" /><small>至</small
        ><InputText type="date" aria-label="结束日期" v-model="end" />
        <button @click="lastMonth">近 30 天</button><button @click="clear">全部历史</button>
      </div>
      <small
        >按{{ changes ? '变更日' : '上班日' }}查询 · 北京时间{{
          data ? ' · 共 ' + data.total + ' 条' : ''
        }}{{ changes && staff ? ' · 仅显示个人设置变更' : '' }}</small
      >
      <p v-if="invalid" class="warning">开始日期不能晚于结束日期。</p>
      <RequestState v-else-if="!data" label="考勤档案" :failed="failed" @retry="load" />
      <p v-else-if="!data.total" class="empty">该范围内暂无记录</p>
      <template v-else>
        <PageBar v-model:page="page" :total="data.total" :rows="attendancePageSize" />
        <div v-for="s in data.changes" :key="s.id" class="entry">
          <strong
            >{{ s.userId ? person(s.userId) : '全馆' }} · {{ s.kind }}　{{ clockLabel(s.startMinute) }} –
            {{ clockLabel(s.endMinute) }}</strong
          >
          <small>{{ traceTime(s.created) }} · 经办 {{ s.actorName }}（{{ s.actor }}）</small>
        </div>
        <div v-for="s in data.shifts" :key="s.id" class="entry">
          <div class="between">
            <strong>{{ person(s.userId) }} · {{ s.userId }}</strong
            ><Tag :value="s.reason || (s.resting ? '休息' : '在岗')" />
          </div>
          <div>
            上班 {{ traceTime(s.started) }}　{{ s.ended ? '下班' : '预计下班' }}
            {{ traceTime(s.ended ?? s.untilAt) }}
          </div>
          <small
            >{{ s.scheduleKind || '历史班次' }}
            {{
              s.plannedStart
                ? traceTime(s.plannedStart).slice(11, 16) + ' – ' + traceTime(s.planned).slice(11, 16)
                : ''
            }}
            · 休息
            {{
              minutes(s.restMs + (s.resting ? Math.max(0, Math.min(a.now, s.untilAt) - s.resting) : 0))
            }}
            分钟 · 净工时
            {{
              minutes(
                (s.ended ?? Math.min(a.now, s.untilAt)) -
                  s.started -
                  s.restMs -
                  (s.resting ? Math.max(0, Math.min(a.now, s.untilAt) - s.resting) : 0),
              )
            }}
            分钟 {{ s.untilAt > s.planned ? ' · 已登记加班' : '' }}</small
          >
          <span v-if="s.stopped" class="warning">因{{ s.reason }}暂停 {{ s.stopped }} 项任务</span>
        </div>
      </template>
    </div>
  </Dialog>
</template>
<style scoped>
.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.controls input {
  flex: 1;
  min-width: 0;
  max-width: 175px;
  font-size: 13px;
  padding: 8px;
}
.controls button {
  color: var(--primary);
  padding: 6px;
  font-size: 13px;
}
.entry {
  padding: 9px 2px;
  border-top: 1px solid var(--line);
  display: grid;
  gap: 5px;
  font-size: 14px;
}
@media (max-width: 530px) {
  .controls {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
  }
  .controls button:last-child {
    grid-column: 3;
  }
  .controls input {
    width: 100%;
  }
  .entry {
    font-size: 13px;
  }
}
</style>
