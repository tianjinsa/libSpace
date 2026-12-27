<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import { csvText, csvTime } from '../../../../packages/shared/csv'
import { computed, watch, defineAsyncComponent } from 'vue'
import { useRouter } from 'vue-router'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'
import { useApp, resources, levels, tierCapacity, publicShelves } from '../store'
import { formatTime, type FloorUsage } from '../store'
import { ChevronRight, ChevronDown, ArrowUpRight } from 'lucide-vue-next'
const Chart = defineAsyncComponent(() => import('./Chart.vue'))
type Entry = { name: string; value: number; shelf?: string }
type Stats = {
  usage: FloorUsage[]
  bySource: Entry[]
  books: Entry[]
  issues: Entry[]
  workers: { name: string; load: number }[]
  service: { restricted: number; low: number; allocated: number }
}
type Totals = {
  consumption: Entry[]
  genres: Entry[]
  bookings: Entry[]
  tasks: Entry[]
  hot: Entry[]
  service: { avgMinutes: number; late: number }
}
const router = useRouter()
const expanded = defineModel<boolean>('expanded', { required: true })
const a = useApp()
const props = defineProps<{ revision: number }>()
const emit = defineEmits<{ busy: [value: boolean]; ready: [] }>()
const {
  data,
  failed,
  fetching: loading,
  load,
} = useQuery<{ at: number; stats: Stats }>(
  () => 'admin?view=snapshot',
  () => props.revision,
)
const {
  data: history,
  failed: historyFailed,
  fetching: reading,
  load: retry,
} = useQuery<{ events: number; at: number; stats: Totals }>(
  () => (expanded.value ? 'admin?view=totals' : ''),
  () => props.revision,
)
const totals = computed(() => history.value?.stats)
watch(
  () => loading.value || reading.value,
  (v) => emit('busy', v),
  { immediate: true },
)
watch(
  [data, totals],
  ([d, t]) => {
    if (d && (!expanded.value || t)) emit('ready')
  },
  { flush: 'post' },
)
const stats = computed(() => data.value?.stats)
const total = (list: Entry[]) => list.reduce((n, b) => n + b.value, 0)
const split = computed(() =>
  stats.value
    ? [
        { title: '馆藏副本分布', items: stats.value.books },
        { title: '未解决问题分类', items: stats.value.issues },
        { title: '待办任务来源', items: stats.value.bySource, link: true },
      ]
    : [],
)
function openSource(row?: Entry) {
  if (row)
    void router.push(
      a.link('tasks', { from: 'stats', source: row.name === '仿真任务' ? 'sim' : 'human' }),
    )
}
const routes: Record<string, ReturnType<typeof a.link>> = {
  预约受限: a.link('students', { tab: 'restricted', from: 'stats' }),
  低库存预警: a.link('supplies', { from: 'stats' }),
  有效馆藏: a.link('books', { from: 'stats' }),
}
const summary = computed(() => {
  const s = stats.value
  if (!s) return []
  const c = s.service
  return [
    ['有效馆藏', total(s.books) - Number(s.books.find((b) => b.name === '已注销')?.value || 0), '册'],
    [
      '公开空间分配率',
      ((c.allocated / (levels * tierCapacity * publicShelves.length)) * 100).toFixed(1),
      '%',
    ],
    ['使用中资源', s.usage.reduce((n, r) => n + r.occupied, 0), '/ ' + resources.length],
    ['已预约未签到', s.usage.reduce((n, r) => n + r.reserved, 0), '处'],
    ['预约受限', c.restricted, '人'],
    ['低库存预警', c.low, '种'],
    ['当前空闲', s.usage.reduce((n, r) => n + r.free, 0), '处'],
    ['暂停使用', s.usage.reduce((n, r) => n + r.blocked, 0), '处'],
  ]
})
const loadByPerson = computed(
  () => stats.value?.workers.map((w) => ({ name: w.name, value: w.load })) ?? [],
)
function locate(i: number) {
  const id = totals.value?.hot[i]?.shelf
  if (id) a.locate(id)
}
function exportUsage() {
  return csvText(stats.value!.usage, {
    快照时间: () => csvTime(data.value!.at),
    楼层: (r) => r.floor,
    使用中: (r) => r.occupied,
    已预约: (r) => r.reserved,
    空闲: (r) => r.free,
    停用: (r) => r.blocked,
    总计: (r) => r.capacity,
  })
}
</script>
<template>
  <template v-if="data">
    <div class="between wrap">
      <h2>全馆当前快照</h2>
      <small>人工与仿真合计 · {{ formatTime(data.at) }} 更新</small>
    </div>
  </template>
  <RequestState v-if="!stats" label="运营统计" :failed="failed" @retry="load" />
  <div v-else class="metric-grid summary">
    <component
      v-for="[name, value, unit] in summary"
      :key="String(name)"
      :is="routes[name] ? 'RouterLink' : 'div'"
      :to="routes[name]"
      class="panel metric"
    >
      <small class="between">{{ name }}<ArrowUpRight v-if="routes[name]" /></small
      ><strong>
        {{ typeof value === 'number' ? value.toLocaleString('zh-CN') : value }}
        <small>{{ unit }}</small></strong
      >
    </component>
  </div>
  <section v-if="stats" class="panel floor-usage">
    <div class="between wrap">
      <h2>各层自习资源</h2>
      <div class="row gap6">
        <small>当前时段 · 八层按房间统计</small
        ><ExportCsv
          file="楼层自习资源快照"
          :source="exportUsage"
          :disabled="!data?.stats.usage.length || failed"
        />
      </div>
    </div>
    <div class="usage-grid muted">
      <span>楼层</span><span>使用中</span><span>已预约</span><span>空闲</span><span>停用</span
      ><span>总计</span>
    </div>
    <RouterLink
      v-for="row in stats.usage"
      :key="row.floor"
      class="usage-grid"
      :to="a.link('map', { floor: row.floor })"
    >
      <b>{{ row.floor }}</b><span>{{ row.occupied }}</span
      ><span>{{ row.reserved }}</span
      ><span class="good">{{ row.free }}</span
      ><span>{{ row.blocked }}</span
      ><span>{{ row.capacity }}</span
      ><ChevronRight />
    </RouterLink>
  </section>
  <div v-if="stats" class="two collapse">
    <div v-for="card in split" :key="card.title" class="panel">
      <div class="between">
        <h2>{{ card.title }}</h2>
        <b class="muted">合计 {{ total(card.items) }}</b>
      </div>
      <div class="chart-host">
        <Chart :data="card.items" @pick="(i) => card.link && openSource(card.items[i])" />
      </div>
    </div>
    <div class="panel">
      <h2>人员负载</h2>
      <small>未完成工作点数</small>
      <div class="chart-host"><Chart bar :data="loadByPerson" /></div>
    </div>
  </div>
  <button class="panel history-toggle" :aria-expanded="expanded" @click="expanded = !expanded">
    <h2>全馆累计</h2>
    <small>全部日期与来源 · 包含未来预约</small><ChevronDown :class="{ up: expanded }" />
  </button>
  <RequestState v-if="expanded && !totals" label="全馆累计统计" :failed="historyFailed" @retry="retry" />
  <template v-if="totals">
    <div class="actions muted">
      <span>累计迟到 {{ totals.service.late }} 次</span>
      <span
        >平均结单
        {{
          totals.tasks.some((t) => t.name === '已完成') ? totals.service.avgMinutes + ' 分钟' : '—'
        }}</span
      >
      <span>仿真事件 {{ history?.events }} 次</span>
    </div>
    <div class="two collapse">
      <div class="panel chart-host">
        <h2>预约状态</h2>
        <Chart :data="totals.bookings" />
      </div>
      <div class="panel chart-host">
        <h2>后勤任务状态</h2>
        <Chart :data="totals.tasks" />
      </div>
      <div class="panel chart-host">
        <h2>备品实际消耗</h2>
        <Chart bar :data="totals.consumption" />
      </div>
      <div class="panel chart-host">
        <div class="between">
          <h2>热门借阅</h2>
          <small>选择公开馆藏定位书架</small>
        </div>
        <Chart bar :data="totals.hot" @pick="locate" />
      </div>
      <div class="panel chart-host">
        <h2>借阅热门分类</h2>
        <Chart bar :data="totals.genres" />
      </div>
    </div>
  </template>
</template>
<style scoped>
.chart-host {
  min-height: 250px;
}
.panel.chart-host {
  min-height: 328px;
}
.history-toggle {
  flex-direction: row;
  align-items: center;
  gap: 12px;
  color: var(--muted);
  text-align: left;
}
.history-toggle svg {
  margin-left: auto;
}
.history-toggle h2 {
  white-space: nowrap;
}
.history-toggle .up {
  transform: rotate(180deg);
}
.history-toggle:hover,
a.metric:hover {
  border-color: #a5b4fc;
}
.metric svg {
  width: 15px;
  height: 15px;
}

.floor-usage {
  gap: 0;
}
.floor-usage .between {
  padding-bottom: 10px;
}
.usage-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr)) 16px;
  align-items: center;
  gap: 6px;
  font-variant-numeric: tabular-nums;
  padding: 10px 2px;
  font-size: 14px;
}
a.usage-grid {
  border-top: 1px solid var(--line);
  color: var(--ink);
}
a.usage-grid:hover {
  background: #eef2ff;
}
a.usage-grid b {
  color: var(--primary);
}
@media (max-width: 480px) {
  .usage-grid {
    font-size: 12px;
    gap: 2px;
  }
}
.summary {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
@media (max-width: 860px) {
  .summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
