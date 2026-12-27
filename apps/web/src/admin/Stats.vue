<script setup lang="ts">
import PageTitle from '../components/PageTitle.vue'
import { vIndicator } from '../endfield/indicator'
import { computed, ref, watch, onBeforeUnmount, nextTick } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { RefreshCw, Activity, ChartNoAxesCombined, Radio, CalendarDays } from 'lucide-vue-next'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'
import { useApp, day, libraryDay, formatTime } from '../store'
import {
  origins,
  maxReportDays,
  type Origin,
  type PeriodReport,
} from '../../../../packages/shared/operations'
import { dateKey, midnight, sourceNames, params, type Drill } from './report'
import StatsSnapshot from './StatsSnapshot.vue'
import PeriodCharts from './PeriodCharts.vue'
import OperationDetails from './OperationDetails.vue'

type Draft = {
  owner: string
  snapshot: boolean
  totals: boolean
  after: string
  before: string
  source: Origin
  drill?: Drill
  page: number
  scroll: number
  detailScroll: number
  byDay: boolean
}
const a = useApp()
const saved: Draft | undefined = history.state?.operations
const draft = saved && saved.owner === a.user?.id ? saved : undefined
if (saved) history.replaceState({ ...history.state, operations: null }, '')
const today = computed(() => libraryDay(a.now))
const totals = ref(draft?.totals ?? false)
const snapshot = ref(draft?.snapshot ?? false),
  snapshotBusy = ref(false)
const after = ref(draft?.after ?? dateKey(today.value - 6 * day)),
  before = ref(draft?.before ?? dateKey(today.value))
const source = ref<Origin>(draft?.source ?? 'all')
const from = computed(() => midnight(after.value)),
  until = computed(() => midnight(before.value) + day)
const drill = ref<Drill | undefined>(draft?.drill),
  page = ref(draft?.page ?? 1),
  byDay = ref(draft?.byDay ?? false)
const detailScroll = ref(draft?.detailScroll ?? 0)
const invalid = computed(() => {
  if (!Number.isFinite(from.value) || !Number.isFinite(until.value) || from.value < 0)
    return '请填写完整的起止日期'
  if (until.value <= from.value) return '结束日期不能早于开始日期'
  if (until.value > today.value + day) return '结束日期最晚为今天'
  if (until.value - from.value > maxReportDays * day) return '单次最多查看 31 天，请缩短日期范围'
  return ''
})
function range(n: number) {
  after.value = dateKey(today.value - (n - 1) * day)
  before.value = dateKey(today.value)
}
const revision = ref(0)
const { data, failed, fetching, load } = useQuery<PeriodReport>(
  () =>
    snapshot.value || invalid.value
      ? ''
      : 'analytics?' + params({ from: from.value, until: until.value, source: source.value }),
  () => revision.value,
  150,
)
const busy = computed(() => (snapshot.value ? snapshotBusy.value : fetching.value))
const cutoff = computed(() => {
  const result = data.value
  if (!result) return ''
  const stop = result.through === result.until ? '含结束日全天' : '截至 ' + formatTime(result.through)
  return '北京时间 · ' + result.days.length + ' 天 · ' + stop
})
let dirty = false
function refresh() {
  dirty = false
  revision.value++
}
// Batch business changes. A simulation clock tick alone does not refresh a report.
watch(
  () =>
    snapshot.value
      ? a.stamp('books', 'study', 'staff', 'issues', 'supplies', 'map')
      : a.stamp('books', 'study', 'staff'),
  () => {
    dirty = true
  },
)
// Once a partial last day ends, let the same calendar selection settle to a complete day.
watch(today, () => {
  dirty = true
})
const timer = window.setInterval(() => {
  if (!dirty || busy.value || document.hidden || drill.value) return
  if (snapshot.value || (data.value && data.value.through < until.value)) refresh()
}, 60000)
onBeforeUnmount(() => clearInterval(timer))
function open(value: Drill) {
  page.value = 1
  detailScroll.value = 0
  drill.value = value
}
onBeforeRouteLeave((to) => {
  if (!to.path.endsWith('/map') && to.query.from !== 'stats') return
  const state: Draft = {
    owner: a.user!.id,
    after: after.value,
    before: before.value,
    source: source.value,
    snapshot: snapshot.value,
    totals: totals.value,
    drill: drill.value ? { label: drill.value.label, filter: { ...drill.value.filter } } : undefined,
    page: page.value,
    scroll: document.querySelector('.page')?.scrollTop ?? 0,
    detailScroll: document.querySelector('.operation-dialog .p-dialog-content')?.scrollTop ?? 0,
    byDay: byDay.value,
  }
  history.replaceState({ ...history.state, operations: state }, '')
})
let scroll = draft?.scroll ?? 0
function restore() {
  if (scroll)
    void nextTick(() => {
      document.querySelector('.page')?.scrollTo(0, scroll)
      scroll = 0
    })
}
watch(
  data,
  (value) => {
    if (value) restore()
  },
  { flush: 'post' },
)
</script>
<template>
  <div class="content operations">
    <header class="section-head">
      <div class="actions">
        <PageTitle section="Analytics">运营统计</PageTitle>
        <div class="switcher tabs" role="group" aria-label="统计视角">
          <button :aria-pressed="!snapshot" @click="snapshot = false">
            <ChartNoAxesCombined />期间分析
          </button>
          <button :aria-pressed="snapshot" @click="snapshot = true"><Radio />全馆快照</button>
        </div>
      </div>
      <div class="actions tools">
        <RouterLink :to="a.link('manage')" class="row"><Activity />仿真控制</RouterLink>
        <small v-if="data" class="asof" :title="cutoff" :aria-label="cutoff">
          <span>{{ cutoff }}</span><time>{{
            data.through === data.until ? data.days.length + ' 天' : formatTime(data.through).slice(-5)
          }}</time>
        </small>
        <Button
          severity="secondary"
          outlined
          size="small"
          :loading="busy"
          :disabled="!snapshot && !!invalid"
          @click="refresh"
          ><RefreshCw />刷新</Button
        >
      </div>
    </header>
    <StatsSnapshot
      v-if="snapshot"
      v-model:expanded="totals"
      :revision="revision"
      @busy="snapshotBusy = $event"
      @ready="restore"
    />
    <template v-else>
      <section class="panel filters" aria-label="期间筛选">
        <div v-indicator class="switcher presets" role="group" aria-label="统计范围">
          <button
            v-for="n in [1, 7, 30]"
            :key="n"
            :aria-pressed="until === today + day && from === today - (n - 1) * day"
            @click="range(n)"
          >
            {{ n === 1 ? '今天' : '近 ' + n + ' 天' }}
          </button>
        </div>
        <div class="dates">
          <CalendarDays /><input
            v-model="after"
            type="date"
            aria-label="开始日期"
            :max="dateKey(today)"
            min="1970-01-02"
          />
          <span>至</span>
          <input
            v-model="before"
            type="date"
            aria-label="结束日期"
            :max="dateKey(today)"
            min="1970-01-02"
          />
        </div>
        <div v-indicator class="switcher sources" role="group" aria-label="业务来源">
          <button v-for="id in origins" :key="id" :aria-pressed="source === id" @click="source = id">
            {{ sourceNames[id] }}
          </button>
        </div>
      </section>
      <div v-if="invalid" role="alert" class="panel warning">{{ invalid }}</div>
      <RequestState v-else-if="!data" label="期间统计" :failed="failed" @retry="load" />
      <template v-else>
        <small v-if="failed" role="alert" class="warning">刷新失败，保留上次结果</small>
        <PeriodCharts :report="data" v-model:by-day="byDay" @open="open" />
        <OperationDetails
          v-if="drill"
          :report="data"
          :drill="drill"
          :initial-scroll="detailScroll"
          v-model:page="page"
          @close="drill = undefined"
        />
      </template>
    </template>
  </div>
</template>
<style scoped>
.operations {
  gap: 16px;
  font-variant-numeric: tabular-nums;
}
header .actions {
  gap: 20px;
}
.filters {
  flex-direction: row;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px 20px;
  padding: 14px 18px;
}
.switcher,
.dates,
.switcher button {
  display: flex;
  align-items: center;
}
.switcher {
  border-radius: 10px;
  background: #f1f5f9;
  padding: 3px;
  gap: 2px;
}
.switcher button {
  justify-content: center;
  gap: 6px;
  white-space: nowrap;
  font-weight: 550;
  font-size: 13px;
  color: #53647e;
  background: none;
  border: 0;
  padding: 8px 13px;
  border-radius: 8px;
}
.switcher button:hover {
  color: var(--primary);
}
.switcher button[aria-pressed='true'] {
  color: var(--primary);
  background: #fff;
  box-shadow: 0 1px 4px #1e293b21;
}
.tabs {
  background: #e2e8f0;
}
.tabs button {
  font-size: 14px;
}
.sources {
  margin-left: auto;
}
.sources button[aria-pressed='true'] {
  background: var(--primary);
  color: white;
}
.dates {
  gap: 9px;
  color: var(--muted);
  font-size: 13px;
}
.dates input {
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--ink);
  font: inherit;
  padding: 7px 9px;
  background: #fff;
  min-width: 0;
}
.asof {
  font-size: 12px;
  color: #64748b;
  line-height: 1.2;
  white-space: nowrap;
  margin-right: -10px;
}
.asof time {
  display: none;
}
@media (max-width: 1120px) {
  .asof span {
    display: none;
  }
  .asof time {
    display: inline;
  }
  .asof {
    margin-right: 0;
  }
}
@media (max-width: 1050px) {
  .dates {
    order: 3;
    width: 100%;
  }
  .dates input {
    flex: 1;
  }
}
@media (max-width: 700px) {
  .operations {
    gap: 12px;
  }
  header .actions {
    display: contents;
  }
  .tools a {
    margin-left: auto;
    font-size: 13px;
    gap: 4px;
  }
  .tabs {
    order: 3;
    width: 100%;
  }
  .switcher button {
    flex: 1;
    padding: 8px 6px;
  }
  .filters {
    padding: 10px;
    gap: 8px;
  }
  .filters > * {
    width: 100%;
  }
  .dates {
    order: 1;
    gap: 6px;
  }
  .dates input {
    padding: 7px 4px;
    width: 0;
  }
  .dates svg {
    display: none;
  }
  .sources {
    order: 2;
  }
  .asof {
    font-size: 11px;
  }
}
@media (max-width: 365px) {
  .tools a svg {
    display: none;
  }
  header {
    gap: 5px;
  }
  header h1 {
    font-size: 19px;
  }
}
</style>
