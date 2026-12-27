<script setup lang="ts">
import { computed, ref, reactive, watch, nextTick } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import {
  ChevronRight,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Link2,
  X,
  Inbox,
  ArrowDownUp,
} from 'lucide-vue-next'
import { useApp, day } from '../store'
import {
  ledgerSize,
  money,
  traceTime,
  type LedgerData,
  type LedgerView,
  type LedgerRow,
} from '../../../../packages/shared/trace'
import { headings, choices, searchTips, dates, operator, eventName, signed, severity, fee } from './ui'
import { dateKey, midnight } from '../admin/report'
import PageBar from '../components/PageBar.vue'
import RequestState from '../components/RequestState.vue'
import { useResultArea } from '../components/resultView'
import { useQuery } from '../components/useQuery'
import TraceDetail from './TraceDetail.vue'
const props = defineProps<{ view: LedgerView; supplyOnly?: boolean }>()
const a = useApp(),
  r = useRoute(),
  router = useRouter()
const view = props.view
const isReceipt = view === 'receipts',
  isMove = view === 'movements',
  isClaim = view === 'claims',
  isLoan = view === 'loans',
  isLoss = view === 'losses',
  isCopy = view === 'copies'
const isOrder = view === 'replenishments',
  application = isClaim || isOrder
const hasSource = !isReceipt && !isCopy && !isOrder
const scopeNames = {
  supplierId: '供应商编号',
  supplyId: '备品',
  bookId: '书目',
  copyId: '副本',
  receiptId: '采购批次',
  claimId: '申请',
}
const scope = Object.entries(scopeNames).flatMap(([key, label]) =>
  typeof r.query[key] === 'string' ? [{ key, label, id: r.query[key] as string }] : [],
)
const base = {
  q: '',
  after: '',
  before: '',
  state: '',
  source: '',
  type: '',
  category: '',
  clock: '',
  order: '',
}
type Saved = {
  account: string
  path: string
  filters: typeof base
  page: number
  opened: string
  expanded: boolean
  scroll: number
}
const saved = history.state?.ledger as Saved | undefined
const draft = saved && saved.account === a.user?.id && saved.path === r.fullPath ? saved : undefined
const filters = reactive({ ...base, ...draft?.filters })
const page = ref(draft?.page ?? 1),
  expanded = ref(draft?.expanded ?? false)
const opened = ref(draft?.opened ?? String(r.query.id || ''))
const total = ref(0),
  categories = ref<string[]>([])
const beforeLeave = () => {
  // Browser back/forward already switched the history entry before this guard runs.
  if (!a.user || history.state?.current !== r.fullPath) return
  const entry: Saved = {
    account: a.user!.id,
    path: r.fullPath,
    filters: { ...filters },
    page: page.value,
    opened: opened.value,
    expanded: expanded.value,
    scroll: document.querySelector('.page')?.scrollTop || 0,
  }
  history.replaceState({ ...history.state, ledger: entry }, '')
}
onBeforeRouteLeave(beforeLeave)
onBeforeRouteUpdate(beforeLeave)
const invalid = computed(() => !!filters.after && !!filters.before && filters.after > filters.before)
const active = computed(() => Object.entries(filters).filter(([key, v]) => key !== 'q' && !!v).length)
const clockOptions = [
  { label: dates[view], value: '' },
  ...(isReceipt
    ? [{ label: '采购日期', value: 'purchased' }]
    : isLoan
      ? [{ label: '归还日期', value: 'returned' }]
      : application || isLoss
        ? [{ label: application ? '审批日期' : '最近处理', value: 'processed' }]
        : []),
]
const orders = [
  { value: '', label: application || isLoss ? '待办优先' : '最新在前' },
  ...(application || isLoss ? [{ value: 'late', label: '最新在前' }] : []),
  { value: 'early', label: '最早在前' },
]
const states = [
  { label: isMove ? '全部动作' : '全部状态', value: '' },
  ...choices[view].map((value) => ({ label: isMove ? eventName(value) : value, value })),
]
const types = [
  { value: '', label: '全部采购' },
  { value: 'book', label: '图书' },
  { value: 'supply', label: '备品' },
]
const sources = [
  { value: '', label: '全部来源' },
  { value: 'human', label: '人工业务' },
  { value: 'sim', label: '仿真业务' },
]
function range(n: number) {
  filters.after = n ? dateKey(a.now - (n - 1) * day) : ''
  filters.before = n ? dateKey(a.now) : ''
}
function reset() {
  Object.assign(filters, base)
  if (scope.length) void router.replace(a.link(a.page, { tab: view }))
}
watch(
  () => filters.type,
  () => {
    filters.category = ''
  },
)
watch(filters, () => {
  page.value = 1
  total.value = 0
})
const path = computed(() => {
  if (invalid.value) return ''
  const params = new URLSearchParams({ view, page: String(page.value) })
  for (const item of scope) params.set(item.key, item.id)
  const { after, before, ...other } = filters
  for (const [key, value] of Object.entries(other)) if (value.trim()) params.set(key, value.trim())
  if (props.supplyOnly) params.set('type', 'supply')
  if (after) params.set('from', String(midnight(after)))
  if (before) params.set('until', String(midnight(before) + day))
  return 'ledger?' + params
})
const { data, loading, failed, load } = useQuery<LedgerData>(
  () => path.value,
  () =>
    application || isMove
      ? a.stamp('supplies')
      : isReceipt
        ? a.stamp('trace')
        : isLoss
          ? a.stamp('trace')
          : a.stamp('books'),
  170,
)
useResultArea('resultArea', () => loading.value)
let scroll = draft?.scroll || 0
watch(data, async (result) => {
  if (!result) return
  total.value = result.total
  categories.value = result.categories
  if (page.value > 1 && page.value > Math.ceil(result.total / ledgerSize))
    page.value = Math.max(1, Math.ceil(result.total / ledgerSize))
  if (scroll) {
    await nextTick()
    document.querySelector('.page')?.scrollTo(0, scroll)
    scroll = 0
  }
})
const columns = isOrder
  ? ['补库物资 / 编号', '申请人 / 申请量', '补库进度', '审批人', '申请时间']
  : isClaim
    ? ['申请物资 / 位置', '申请人 / 任务', '处理状态', '处理人', '申请时间']
    : isMove
      ? ['物资 / 批次', '动作 / 数量', '库存变化', '经办人 / 领用人', '发生时间']
      : isReceipt
        ? ['品名 / 分类', '供应商 / 批次', '数量 × 单价', '金额 / 经办人', '入库时间']
        : isCopy
          ? ['书名 / 副本号', '供应商 / 批次', '副本状态', '位置 / 经办人', '入库时间']
          : isLoan
            ? ['书名 / 副本号', '借阅人', '借阅状态', '应还 / 归还', '借出时间']
            : ['书名 / 副本号', '借阅人', '处理状态', '核定金额 / 处理人', '申报时间']
function when(row: LedgerRow) {
  return filters.clock === 'purchased'
    ? row.purchasedOn
    : filters.clock === 'returned'
      ? row.returned
      : filters.clock === 'processed'
        ? application
          ? row.decidedAt
          : row.changed
        : row.created
}
function close() {
  opened.value = ''
  if (r.query.id) {
    const { id, ...query } = r.query
    void router.replace({
      path: r.path,
      query,
      state: {
        ledger: {
          account: a.user!.id,
          path: router.resolve({ path: r.path, query }).fullPath,
          filters: { ...filters },
          page: page.value,
          expanded: expanded.value,
          opened: '',
          scroll: document.querySelector('.page')?.scrollTop || 0,
        },
      },
    })
  }
}
</script>
<template>
  <section class="ledger" :aria-label="headings[view]">
    <div class="panel ledger-filters">
      <div class="ledger-search">
        <Search /><InputText
          v-model="filters.q"
          type="search"
          maxlength="120"
          :placeholder="searchTips[view]"
          aria-label="搜索台账"
        />
      </div>
      <Select
        v-if="!isReceipt"
        v-model="filters.state"
        :placeholder="states[0].label"
        :options="states"
        option-label="label"
        option-value="value"
        aria-label="状态或动作"
        class="primary-filter"
      />
      <Select
        v-else-if="!supplyOnly"
        v-model="filters.type"
        placeholder="全部采购"
        :options="types"
        option-label="label"
        option-value="value"
        aria-label="采购种类"
        class="primary-filter"
      />
      <Select
        v-model="filters.category"
        placeholder="全部分类"
        class="category"
        :class="{ collapsed: !expanded && !supplyOnly }"
        :options="[
          { value: '', label: '全部分类' },
          ...categories.map((value) => ({ label: value, value })),
        ]"
        option-label="label"
        option-value="value"
        aria-label="物资或图书分类"
      />
      <Select
        v-if="hasSource"
        v-model="filters.source"
        placeholder="全部来源"
        :class="{ collapsed: !expanded }"
        :options="sources"
        option-label="label"
        option-value="value"
        aria-label="业务来源"
      />
      <Button
        class="more-ledger"
        size="small"
        outlined
        :aria-expanded="expanded"
        @click="expanded = !expanded"
        ><SlidersHorizontal />筛选{{ active ? ' ' + active : '' }}</Button
      >
      <div class="date-line" :class="{ collapsed: !expanded }">
        <Select
          v-if="clockOptions.length > 1"
          v-model="filters.clock"
          :placeholder="dates[view]"
          :options="clockOptions"
          option-label="label"
          option-value="value"
          aria-label="筛选时间类型"
        />
        <span v-else class="date-name">{{ dates[view] }}</span>
        <div class="range">
          <InputText v-model="filters.after" type="date" aria-label="开始日期" /><span>至</span
          ><InputText v-model="filters.before" type="date" aria-label="结束日期" />
        </div>
        <div class="ranges">
          <button
            v-for="n in [1, 7, 30]"
            :key="n"
            type="button"
            :class="{
              chosen:
                filters.before === dateKey(a.now) && filters.after === dateKey(a.now - (n - 1) * day),
            }"
            @click="range(n)"
          >
            {{ n === 1 ? '今天' : '近 ' + n + ' 天' }}
          </button>
        </div>
        <Button size="small" text severity="secondary" @click="reset"><RotateCcw />重置</Button>
      </div>
    </div>
    <div v-if="scope.length" class="linked">
      <span v-for="s in scope" :key="s.key"><Link2 />{{ s.label }} · {{ s.id }}</span
      ><button class="plain" @click="reset"><X />解除关联筛选</button>
    </div>
    <div class="ledger-summary">
      <div>
        <strong>{{
          data ? data.total.toLocaleString() + ' 条' + headings[view] : headings[view]
        }}</strong><small v-if="data && isReceipt">合计 {{ money(data.amount) }}</small>
        <small v-else-if="isMove">消耗与撤销消耗不再增减可用库存</small>
        <small v-else-if="isCopy">期初副本未登记采购时间</small>
      </div>
      <span
        ><ArrowDownUp /><Select
          v-model="filters.order"
          :placeholder="orders[0].label"
          :options="orders"
          option-label="label"
          option-value="value"
          aria-label="时间排序"
      /></span>
    </div>
    <div ref="resultArea" class="ledger-body" :aria-busy="loading">
      <p v-if="invalid" class="note warn">开始日期不能晚于结束日期。</p>
      <RequestState v-else-if="!data" :label="headings[view]" :failed="failed" @retry="load" />
      <div v-else-if="!data.total" class="empty">
        <Inbox />{{ active || scope.length || filters.q ? '没有匹配的记录' : '暂无' + headings[view]
        }}<Button v-if="active || scope.length || filters.q" text @click="reset">清空筛选</Button
        ><small v-else-if="isReceipt">录入新书、追加副本或备品采购入库后，批次会显示在这里。</small
        ><small v-else-if="isLoss">可在借阅记录中登记遗失，读者申报也会显示在这里。</small>
      </div>
      <div v-else class="ledger-table">
        <div class="ledger-row labels" aria-hidden="true">
          <span v-for="name in columns.slice(0, -1)" :key="name">{{ name }}</span><span>{{
            filters.clock ? clockOptions.find((o) => o.value === filters.clock)?.label : columns.at(-1)
          }}</span>
        </div>
        <button
          v-for="row in data.items"
          :key="row.id"
          type="button"
          class="ledger-row ledger-entry"
          @click="opened = row.id"
        >
          <span class="item"
            ><strong>{{ row.title }}{{ isClaim ? ' × ' + row.qty : '' }}</strong>
            <small v-if="isOrder">{{ row.category }} · {{ row.supplyId }}</small>
            <small v-else-if="isClaim">{{ row.supplyId }} · {{ row.target }}</small>
            <small v-else-if="isMove">{{ row.supplyId }} · {{ row.batchNo || '未登记批次' }}</small>
            <small v-else-if="isReceipt">{{ row.status }} · {{ row.category }}</small
            ><small v-else>{{ row.copyId }}</small></span
          >
          <span class="person" v-if="isCopy || isReceipt"
            ><b>{{ row.supplier || '期初馆藏' }}</b
            ><small>{{ row.batchNo || '未登记批次' }}</small></span
          >
          <span class="person" v-else-if="isMove"
            ><b>{{ eventName(row.status) }} × {{ row.qty }}</b
            ><small>{{ row.target || row.supplier || '仓库' }}</small></span
          >
          <span class="person" v-else
            ><b>{{ row.person }}</b
            ><small>{{
              isOrder
                ? '申请 ' + row.qty + ' 件'
                : isClaim
                  ? row.kind + ' · ' + row.taskStatus
                  : row.userId
            }}</small></span
          >
          <span v-if="isMove" class="state"
            ><b :class="row.delta! > 0 ? 'income' : row.delta! < 0 ? 'outgo' : ''">{{
              signed(row.delta)
            }}</b
            ><small v-if="row.balance != null">结余 {{ row.balance }}</small></span
          >
          <span v-else-if="isReceipt" class="state">{{ row.qty }} × {{ money(row.unitCents) }}</span>
          <span v-else class="state"
            ><Tag :value="row.status" :severity="severity(row.status)" /><small
              v-if="isOrder && row.approvedQty"
              >到货 {{ row.receivedQty }} / {{ row.approvedQty }}</small
            ><small v-if="isClaim && row.returnedQty">已退 {{ row.returnedQty }}</small></span
          >
          <span class="operator">
            <template v-if="application"
              ><b>{{
                row.automatic
                  ? '系统自动处理'
                  : row.handlerName ||
                    (row.status === '待处理' || row.status === '待审批' ? '等待审批' : '未记录')
              }}</b
              ><small v-if="row.decidedAt">{{ traceTime(row.decidedAt).slice(5, 16) }}</small></template
            >
            <template v-else-if="isMove"
              ><b>{{ operator(row) }}</b
              ><small v-if="row.person">领用 · {{ row.person }}</small></template
            >
            <template v-else-if="isLoan"
              ><b
                >{{ row.returned ? '归还' : row.lostAt ? '遗失' : '应还' }}
                {{ traceTime(row.returned || row.lostAt || row.due).slice(5, 16) }}</b
              ></template
            >
            <template v-else-if="isLoss"
              ><b>{{ fee(row) }}</b
              ><small>{{ row.handlerName }}</small></template
            >
            <template v-else
              ><b>{{ isCopy ? row.target || '无馆内位置' : money(row.qty! * row.unitCents!) }}</b
              ><small>{{ row.actorName || '未登记' }}</small></template
            >
          </span>
          <span class="time"
            ><time>{{ traceTime(when(row)).slice(0, 16) }}</time
            ><small v-if="row.simulated">仿真业务</small></span
          >
          <ChevronRight class="chevron" aria-hidden="true" />
        </button>
      </div>
    </div>
    <PageBar v-if="!failed && !invalid" v-model:page="page" :total="total" :rows="ledgerSize" />
  </section>
  <TraceDetail v-if="opened" :key="opened" :id="opened" :view="view" @close="close" @updated="load" />
</template>
<style scoped>
.ledger {
  display: flex;
  flex-direction: column;
  gap: 13px;
  flex: 1;
  min-width: 0;
  container: ledger / inline-size;
  font-variant-numeric: tabular-nums;
}
.ledger .ledger-filters {
  padding: 13px 16px;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.ledger-search {
  display: flex;
  align-items: center;
  position: relative;
  flex: 1 1 230px;
  min-width: 0;
}
.ledger-search svg {
  position: absolute;
  left: 11px;
  color: var(--muted);
  width: 16px;
  z-index: 1;
  pointer-events: none;
}
.ledger-search input {
  width: 100%;
  padding-left: 35px !important;
}
.ledger :deep(.p-select-label),
.ledger :deep(input) {
  font-size: 13px;
  padding-block: 8px;
}
.ledger :deep(.p-select) {
  min-width: 0;
  font-size: 13px;
}
.ledger-filters > .p-select {
  flex: 0 1 145px;
}
.ledger .more-ledger {
  display: none;
}
.date-line,
.range,
.ranges,
.ledger-summary,
.ledger-summary > *,
.linked,
.linked span {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.date-line {
  width: 100%;
  flex-wrap: wrap;
}
.date-line > .p-button {
  margin-left: auto;
}
.date-name,
.range,
.ranges,
.linked,
.ledger-summary {
  font-size: 13px;
  color: var(--muted);
}
.range input {
  width: 142px;
  min-width: 0;
}
.ranges {
  gap: 2px;
}
.ranges button {
  border: 0;
  background: var(--soft);
  color: var(--ink);
  padding: 8px 10px;
  font-size: 13px;
}
.ranges button.chosen,
.ranges button:hover {
  background: var(--primary);
  color: white;
}
.linked {
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.linked span {
  word-break: break-all;
}
.linked svg,
.ledger-summary svg {
  width: 15px;
  flex: none;
}
.ledger-summary {
  justify-content: space-between;
}
.ledger-summary strong {
  font-size: 15px;
  color: var(--ink);
}
.ledger-summary > div {
  flex-wrap: wrap;
  gap: 2px 12px;
}
.ledger-summary > span {
  flex-shrink: 0;
}
.ledger-table {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
  background: white;
}
.ledger-row {
  display: grid;
  grid-template-columns: minmax(0, 1.65fr) minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1.15fr) 126px 16px;
  gap: 13px;
  align-items: center;
  padding: 10px 15px;
  font-size: 13px;
}
.labels {
  background: var(--soft);
  color: var(--muted);
  font-weight: 600;
  font-size: 12px;
}
.ledger-entry {
  width: 100%;
  text-align: left;
  border: none;
  border-top: 1px solid var(--line);
  background: transparent;
  color: var(--ink);
  min-height: 64px;
  transition:
    background 0.15s,
    box-shadow 0.15s;
}
.ledger-entry:hover,
.ledger-entry:focus-visible {
  background: color-mix(in srgb, var(--primary) 5%, white);
  box-shadow: inset 3px 0 var(--primary);
}
.ledger-entry > span {
  display: flex;
  min-width: 0;
  align-items: flex-start;
  flex-direction: column;
  gap: 3px;
}
.ledger-entry > span > * {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ledger-entry strong {
  font-size: 14px;
}
.ledger-entry small,
.time,
.chevron {
  font-size: 12px;
  color: var(--muted);
}
.ledger-entry .income {
  color: #00876c;
}
.ledger-entry .outgo {
  color: #ae5105;
}
.ledger-entry b {
  font-weight: 550;
}
.ledger-entry svg {
  width: 15px;
}
:global([data-skin='endfield-blue'] .ledger-table) {
  border-radius: 0;
}
@container ledger (max-width:835px) {
  .ledger .ledger-filters {
    gap: 7px;
    padding: 10px;
  }
  .ledger-search {
    flex-basis: 100%;
  }
  .ledger-filters > .p-select {
    flex: 1;
  }
  .ledger-row {
    grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1fr) 16px;
    grid-template-areas: 'item person state icon' 'time operator operator icon';
    gap: 5px 10px;
    padding: 11px;
  }
  .labels {
    display: none;
  }
  .ledger-entry:first-of-type {
    border-top: none;
  }
  .item {
    grid-area: item;
  }
  .person {
    grid-area: person;
  }
  .time {
    grid-area: time;
  }
  .state {
    grid-area: state;
  }
  .operator {
    grid-area: operator;
  }
  .chevron {
    grid-area: icon;
  }
  .ledger-entry .operator,
  .ledger-entry .time {
    flex-direction: row;
    gap: 5px;
    color: var(--muted);
    font-size: 12px;
  }
  .ledger-entry .state {
    align-items: flex-end;
  }
}
@container ledger (max-width:620px) {
  .ledger .more-ledger {
    display: flex;
    min-height: 35px;
    padding: 6px 10px;
  }
  .ledger-summary > span {
    max-width: 116px;
  }
  .ledger-summary > div > small {
    font-size: 11px;
  }
  .ledger-filters .collapsed {
    display: none;
  }
  .ledger-filters > .p-select {
    flex-basis: 36%;
  }
  .date-line {
    gap: 6px;
  }
  .date-name {
    display: none;
  }
  .range {
    flex: 1 0 100%;
    gap: 5px;
  }
  .range input {
    width: 0;
    flex: 1;
    padding-inline: 5px;
  }
  .ranges button {
    font-size: 12px;
    padding: 8px;
  }
  .ledger-summary > span > svg {
    display: none;
  }
  .ledger-entry {
    grid-template-columns: minmax(0, 1fr) minmax(0, 0.85fr);
    grid-template-areas: 'item state' 'person operator' 'time time';
    gap: 5px 9px;
    padding: 10px;
  }
  .ledger-entry .person,
  .ledger-entry .state,
  .ledger-entry .operator,
  .ledger-entry .time {
    flex-direction: row;
    align-items: center;
    gap: 6px;
  }
  .ledger-entry .operator,
  .ledger-entry .state {
    justify-content: flex-end;
  }
  .ledger-entry .person small {
    flex: 1;
  }
  .ledger-entry .person b,
  .ledger-entry .operator b {
    max-width: 100%;
    font-size: 12px;
  }
  .ledger-entry .operator small {
    flex-shrink: 2;
  }
  .ledger-entry .time {
    justify-content: space-between;
  }
  .chevron {
    display: none;
  }
  .ledger-summary strong {
    font-size: 13px;
  }
  .ledger-summary small {
    font-size: 11px;
  }
  .ledger {
    gap: 8px;
  }
}
</style>
