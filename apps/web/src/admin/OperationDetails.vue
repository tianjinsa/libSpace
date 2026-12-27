<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import { computed, watch, ref, nextTick } from 'vue'
import { MapPin, ArrowUpRight } from 'lucide-vue-next'
import { useApp, formatTime, day, byId } from '../store'
import {
  recordSize,
  type PeriodReport,
  type OperationRecords,
} from '../../../../packages/shared/operations'
import { params, dateKey, sourceNames, minutes, number, type Drill } from './report'
import PageBar from '../components/PageBar.vue'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'

const props = defineProps<{ report: PeriodReport; drill: Drill; initialScroll: number }>()
defineEmits<{ close: [] }>()
const page = defineModel<number>('page', { required: true })
const a = useApp()
const metric = computed(() => props.drill.filter.metric)
const tasks = computed(() => metric.value === 'completed' || metric.value === 'overdue')
const { data, failed, load, path } = useQuery<OperationRecords>(() => {
  const { source, from, until, through } = props.report
  return (
    'analytics/records?' +
    params({ source, from, until, through, ...props.drill.filter, page: page.value })
  )
})
function openTask(id: string) {
  const { source, from, until } = props.report
  const { date, kind } = props.drill.filter
  return a.link('tasks', {
    id,
    from: 'stats',
    source,
    after: dateKey(date ?? from),
    before: dateKey(date ?? until - day),
    ...(kind ? { kind } : {}),
  })
}
let scroll = props.initialScroll
function restore() {
  const content = document.querySelector('.operation-dialog .p-dialog-content')
  if (data.value && content) {
    content.scrollTop = scroll
    scroll = 0
  }
}
const total = ref(0)
watch(data, (value) => {
  if (!value) return
  total.value = value.total
  if (!value.items.length && page.value > 1) page.value = 1
  // The paginator changes the dialog height. Restore only after its DOM has settled.
  void nextTick(restore)
})
</script>
<template>
  <Dialog
    :visible="true"
    modal
    :header="drill.label"
    class="operation-dialog"
    @show="scroll && restore()"
    :style="{ width: 'min(860px,96vw)' }"
    @update:visible="$emit('close')"
  >
    <div class="context">
      <b>{{ sourceNames[report.source] }}</b>
      <span>{{ dateKey(report.from) }} 至 {{ dateKey(report.until - day) }}</span>
      <span v-if="report.through < report.until">截至 {{ formatTime(report.through) }}</span>
      <strong v-if="data">共 {{ number(data.total) }} 条</strong>
      <ExportCsv :file="'运营统计-' + drill.label" :source="path" :disabled="!data?.total || failed" />
    </div>
    <RequestState v-if="!data" label="业务明细" :failed="failed" @retry="load" />
    <div v-else-if="!data.total" class="muted empty">所选条件下暂无业务记录</div>
    <template v-else>
      <small v-if="metric === 'seats'" class="hint"
        >按预约列出落在所选时段内的有效分钟数。历史记录缺少离座时间时按预约结束估算。</small
      >
      <article v-for="row in data.items" :key="row.id">
        <div class="identity">
          <strong>{{ row.title || (row.kind ? row.kind + ' · ' + row.target : row.target) }}</strong>
          <small
            >{{ row.simulated ? '仿真' : '人工' }} · {{ row.actor || '未分配'
            }}{{ row.copyId ? ' · ' + row.copyId : '' }}</small
          >
          <small class="code">{{ row.id }}</small>
        </div>
        <div class="dates">
          <template v-if="tasks">
            <span>完成 {{ formatTime(row.at) }} · 用时 {{ minutes(row.at - row.created!) }} 分</span>
            <small>创建 {{ formatTime(row.created!) }} · 截止 {{ formatTime(row.due!) }}</small>
          </template>
          <template v-else-if="metric === 'loans'">
            <span>借出 {{ formatTime(row.at) }}</span>
            <small
              >{{
                row.returned
                  ? '归还 ' + formatTime(row.returned)
                  : row.status === '已遗失'
                    ? '遗失结案'
                    : '尚未归还'
              }}
              · {{ row.target || '无公开书架' }}</small
            >
          </template>
          <template v-else>
            <span>{{ formatTime(row.at) }} – {{ formatTime(row.ends!) }}</span>
            <small
              >{{ row.checked ? '签到 ' + formatTime(row.checked) : '未签到'
              }}{{ row.finishedAt ? ' · 结束 ' + formatTime(row.finishedAt) : '' }}</small
            >
          </template>
        </div>
        <div class="result">
          <b :class="{ late: row.status === '逾期完成' }">{{ row.status }}</b>
          <small v-if="row.overlap != null">{{ minutes(row.overlap) }} 分钟</small>
          <RouterLink v-if="tasks" :to="openTask(row.id)">任务详情<ArrowUpRight /></RouterLink>
          <RouterLink v-else-if="metric === 'loans'" :to="a.link('trace', { tab: 'loans', id: row.id })"
            >借阅详情<ArrowUpRight
          /></RouterLink>
        </div>
        <button
          v-if="row.target && byId.has(row.target)"
          class="plain"
          :title="row.target"
          :aria-label="'地图定位' + row.target"
          @click="a.locate(row.target)"
        >
          <MapPin />
        </button>
      </article>
    </template>
    <template #footer v-if="total > recordSize">
      <PageBar v-model:page="page" :total="total" :rows="recordSize" />
    </template>
  </Dialog>
</template>
<style scoped>
:global(.operation-dialog:has(.p-paginator) .p-dialog-content) {
  height: min(640px, 65dvh);
}
.context {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;
  background: #f1f5ff;
  border-radius: 9px;
  padding: 10px 12px;
  color: #46567a;
  font-size: 13px;
}
.context b {
  color: var(--primary);
}
.context strong {
  margin-left: auto;
}
.empty {
  padding: 30px 0;
  text-align: center;
}
.hint {
  display: block;
  margin-top: 10px;
}
article {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr) 80px 34px;
  gap: 12px;
  align-items: center;
  font-size: 13px;
  border-bottom: 1px solid var(--line);
  padding: 13px 0;
  font-variant-numeric: tabular-nums;
}
article div {
  display: grid;
  gap: 3px;
  overflow-wrap: anywhere;
}
.result {
  text-align: right;
}
.result a {
  display: flex;
  align-items: center;
  justify-content: flex-end;
}
.result a svg {
  width: 14px;
}
.code {
  font-size: 11px;
}
.late {
  color: #b45309;
}
:global(.operation-dialog .p-dialog-footer) {
  display: block;
  padding: 8px 12px;
  border-top: 1px solid var(--line);
}
:global(.operation-dialog .p-dialog-title) {
  overflow-wrap: anywhere;
}
@media (max-width: 720px) {
  article {
    grid-template-columns: 1fr auto 30px;
    gap: 5px;
  }
  .dates {
    grid-column: 1/-1;
    grid-row: 2;
  }
  .context {
    font-size: 12px;
  }
  .context strong {
    margin-left: 0;
  }
  .code {
    font-size: 10px;
  }
  :global(.operation-dialog .p-dialog-content) {
    padding: 0 13px 12px;
  }
}
</style>
