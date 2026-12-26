<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'
import { useApp, resources, levels, tierCapacity, publicShelves } from '../store'
import type { World, FloorUsage } from '../store'
import { RefreshCw, Activity, ChevronRight } from 'lucide-vue-next'
import Chart from './Chart.vue'
type Entry = { name: string; value: number; shelf?: string }
type Stats = {
  usage: FloorUsage[]
  consumption: Entry[]
  genres: Entry[]
  bySource: Entry[]
  books: Entry[]
  bookings: Entry[]
  tasks: Entry[]
  issues: Entry[]
  hot: Entry[]
  workers: { name: string; load: number }[]
  service: {
    restricted: number
    low: number
    avgMinutes: number
    occupied: number
    late: number
    allocated: number
  }
}
const a = useApp()
const revision = ref(0)
const {
  data,
  failed,
  fetching: loading,
  load,
} = useQuery<{ world: World; stats: Stats }>(
  () => 'admin',
  () => revision.value,
)
const stats = computed(() => data.value?.stats)
const total = (list: Entry[]) => list.reduce((n, b) => n + b.value, 0)
const split = computed(() =>
  stats.value
    ? [
        { title: '馆藏副本分布', items: stats.value.books },
        { title: '预约状态', items: stats.value.bookings },
        { title: '后勤任务状态', items: stats.value.tasks },
        { title: '未解决问题分类', items: stats.value.issues },
        { title: '待办任务来源', items: stats.value.bySource },
      ]
    : [],
)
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
    ['使用中资源', c.occupied, '/ ' + resources.length],
    ['累计迟到', c.late, '次'],
    ['预约受限', c.restricted, '人'],
    ['低库存预警', c.low, '种'],
    ['平均结单时间', c.avgMinutes, '分钟'],
    ['仿真事件', data.value?.world.simulation.events, '次'],
  ]
})
let timer: number
watch(
  () => a.stamp('books', 'study', 'issues', 'staff', 'supplies', 'sim'),
  () => {
    if (!timer)
      timer = window.setTimeout(() => {
        timer = 0
        revision.value++
      }, 2000)
  },
)
onBeforeUnmount(() => clearTimeout(timer))
function locate(i: number) {
  const id = stats.value?.hot[i]?.shelf
  if (id) a.locate(id)
}
</script>
<template>
  <div class="content">
    <div class="section-head">
      <div>
        <h1>运营统计</h1>
        <p>根据馆内实际业务记录汇总，包含人工与仿真操作。</p>
      </div>
      <div class="actions">
        <RouterLink :to="a.link('manage')" class="row"><Activity />仿真控制</RouterLink>
        <Button severity="secondary" outlined :loading="loading" @click="load"><RefreshCw />刷新</Button>
      </div>
    </div>
    <RequestState v-if="!stats" label="运营统计" :failed="failed" @retry="load" />
    <div v-else class="metric-grid summary">
      <div v-for="[name, value, unit] in summary" :key="String(name)" class="panel metric">
        <small>{{ name }}</small><strong
          >{{ value }} <small>{{ unit }}</small></strong
        >
      </div>
    </div>
    <section v-if="stats" class="panel floor-usage">
      <div class="between wrap">
        <h2>各层自习资源</h2>
        <small>当前时段 · 八层按房间统计</small>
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
        <Chart :data="card.items" />
      </div>
      <div class="panel">
        <h2>备品实际消耗</h2>
        <Chart bar :data="stats.consumption" />
      </div>
      <div class="panel">
        <div class="between">
          <h2>热门借阅</h2>
          <small>选择公开馆藏定位书架</small>
        </div>
        <Chart bar :data="stats.hot" @pick="locate" />
      </div>
      <div class="panel">
        <h2>借阅热门分类</h2>
        <Chart bar :data="stats.genres" />
      </div>
      <div class="panel">
        <div class="between">
          <h2>人员负载</h2>
          <small>未完成工作点数</small>
        </div>
        <Chart bar :data="stats.workers.map((w) => ({ name: w.name, value: w.load }))" />
      </div>
    </div>
  </div>
</template>
<style scoped>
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
