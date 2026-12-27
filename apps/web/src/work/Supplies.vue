<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import { csvText } from '../../../../packages/shared/csv'
import PageTitle from '../components/PageTitle.vue'
import { ref, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Boxes, PackagePlus, MapPin, Search, ArrowUpRight, TriangleAlert } from 'lucide-vue-next'
import { useApp, type Supply } from '../store'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'
import { vIndicator } from '../endfield/indicator'
import Ledger from '../trace/Ledger.vue'
import Replenish from '../trace/Replenish.vue'
import ReceiveSupply from '../trace/ReceiveSupply.vue'
const a = useApp(),
  r = useRoute(),
  router = useRouter(),
  admin = a.role === 'admin'
const tabs = admin
  ? ([
      { key: 'stock', name: '现有库存', short: '库存' },
      { key: 'claims', name: '领用申请', short: '领用' },
      { key: 'replenishments', name: '补库申请', short: '补库' },
      { key: 'movements', name: '库存流水', short: '流水' },
      { key: 'receipts', name: '采购批次', short: '采购' },
    ] as const)
  : ([
      { key: 'claims', name: '我的领用', short: '我的领用' },
      { key: 'replenishments', name: '补库申请', short: '补库申请' },
      { key: 'stock', name: '现有库存', short: '现有库存' },
    ] as const)
const tab = computed(() => tabs.find((t) => t.key === r.query.tab)?.key ?? tabs[0].key)
const { data, failed, load } = useQuery<{ stocks: Supply[]; pending: number; orders: number }>(
  () => 'tasks?view=supplies',
  () => a.stamp('supplies'),
)
const q = ref(''),
  category = ref(''),
  warnOnly = ref(r.query.from === 'stats')
const replenish = ref<Supply>()
const low = computed(() => data.value?.stocks.filter((s) => s.qty <= s.warn) ?? [])
const shown = computed(() =>
  (warnOnly.value ? low.value : (data.value?.stocks ?? [])).filter(
    (s) =>
      (!category.value || s.category === category.value) &&
      [s.id, s.name, s.location, s.category]
        .join(' ')
        .toLowerCase()
        .includes(q.value.trim().toLowerCase()),
  ),
)
const categories = computed(() => [
  { label: '全部分类', value: '' },
  ...Array.from(new Set(data.value?.stocks.map((s) => s.category))).map((value) => ({
    value,
    label: value,
  })),
])
const ordering = ref(false),
  requested = ref<Supply>()
function order(item?: Supply) {
  requested.value = item
  ordering.value = true
}
function ordered(id: string) {
  ordering.value = false
  void load()
  void router.push(a.link('supplies', { tab: 'replenishments', id }))
}
const received = ref('')
function done(id: string) {
  received.value = id
  replenish.value = undefined
  void load()
}
function resetStock() {
  q.value = category.value = ''
  warnOnly.value = false
}
function exportStock() {
  return csvText(shown.value, {
    备品编号: (s) => s.id,
    名称: (s) => s.name,
    分类: (s) => s.category,
    库位: (s) => s.location,
    可用库存: (s) => s.qty,
    预警阈值: (s) => s.warn,
    状态: (s) => (s.qty <= s.warn ? '预警' : '正常'),
  })
}
</script>
<template>
  <section class="content supplies" :class="{ paged: tab !== 'stock' }">
    <div class="section-head">
      <div>
        <PageTitle section="Supplies">{{ admin ? '备品仓库' : '我的备品' }}</PageTitle>
      </div>
      <Button size="small" outlined severity="secondary" @click="a.locate('B01-Z04', true)"
        ><MapPin />仓库路线</Button
      >
    </div>
    <div v-indicator class="tabs warehouse-tabs">
      <button
        v-for="t in tabs"
        :key="t.key"
        :class="{ active: t.key === tab }"
        :aria-label="t.name"
        :aria-pressed="t.key === tab"
        @click="router.replace(a.link('supplies', { tab: t.key }))"
      >
        <span class="tab-long">{{ t.name }}</span><span class="tab-short">{{ t.short }}</span
        ><span v-if="t.key === 'claims' && data?.pending" class="pending">{{ data.pending }}</span
        ><span v-if="t.key === 'replenishments' && data?.orders" class="pending">{{ data.orders }}</span>
      </button>
    </div>
    <template v-if="tab === 'stock'">
      <RequestState v-if="!data" label="备品库存" :failed="failed" @retry="load" />
      <template v-else>
        <div class="stock-tools">
          <div class="search">
            <Search /><InputText
              v-model="q"
              type="search"
              maxlength="100"
              placeholder="查备品名称、编号或库位"
              aria-label="查备品"
            />
          </div>
          <Select
            v-model="category"
            placeholder="全部分类"
            :options="categories"
            option-value="value"
            option-label="label"
            aria-label="备品分类"
          />
          <Button
            size="small"
            :outlined="!warnOnly"
            severity="warn"
            :aria-pressed="warnOnly"
            @click="warnOnly = !warnOnly"
            ><TriangleAlert />只看预警 {{ low.length }}</Button
          >
          <ExportCsv file="备品库存" :source="exportStock" :disabled="!shown.length || failed" />
        </div>
        <div v-if="received" class="note between">
          <span>已登记采购入库</span
          ><RouterLink :to="a.link('supplies', { tab: 'receipts', id: received })"
            >查看入库单 <ArrowUpRight
          /></RouterLink>
        </div>
        <p v-if="!shown.length" class="empty">
          没有匹配的备品<Button text @click="resetStock">清空筛选</Button>
        </p>
        <div v-else class="grid">
          <article v-for="s in shown" :key="s.id" class="panel">
            <div class="row">
              <span class="icon-box"><Boxes /></span>
              <div class="grow">
                <h3>{{ s.name }}</h3>
                <small>{{ s.category }} · {{ s.id }}</small>
              </div>
              <Tag
                v-if="s.qty <= s.warn"
                :severity="s.qty ? 'warn' : 'danger'"
                :value="s.qty ? '库存预警' : '缺货'"
              />
            </div>
            <div class="between">
              <div class="metric">
                <strong>{{ s.qty }}</strong><small>可用 · 预警值 {{ s.warn }}</small>
              </div>
              <div class="actions stock-actions">
                <Button size="small" :text="admin" @click="order(s)">申请补库</Button>
                <Button v-if="admin" size="small" outlined @click="replenish = s"
                  ><PackagePlus />采购入库</Button
                >
              </div>
            </div>
            <div class="between stock-links">
              <small>{{ s.location }}</small>
              <div class="actions">
                <RouterLink :to="a.link('supplies', { tab: 'claims', supplyId: s.id })">{{
                  admin ? '领用' : '我的领用'
                }}</RouterLink>
                <RouterLink v-if="admin" :to="a.link('supplies', { tab: 'movements', supplyId: s.id })"
                  >流水</RouterLink
                >
                <RouterLink v-if="admin" :to="a.link('supplies', { tab: 'receipts', supplyId: s.id })"
                  >批次</RouterLink
                >
              </div>
            </div>
          </article>
        </div>
      </template>
    </template>
    <template v-else>
      <small v-if="tab === 'claims'" class="claim-intro">{{
        admin
          ? '打开申请核对用途与库存，实际交付时发放。库存不足可直接采购入库。'
          : '从执行中的任务申请备品。未用部分请在结单前退回，余量在完成时计入消耗。'
      }}</small>
      <div v-if="tab === 'replenishments'" class="between order-intro">
        <small>按到货批次入库，审批不改变库存。</small
        ><Button :disabled="!data" size="small" @click="order()"><PackagePlus />申请补库</Button>
      </div>
      <Ledger :key="r.fullPath" :view="tab" :supply-only="tab === 'receipts'" />
    </template>
  </section>
  <Replenish
    v-if="ordering"
    :stocks="data?.stocks"
    :item="requested"
    @close="ordering = false"
    @done="ordered"
  />
  <ReceiveSupply v-if="replenish" :item="replenish" @close="replenish = undefined" @received="done" />
</template>
<style scoped>
.warehouse-tabs {
  flex: none;
}
.tab-short {
  display: none;
}
.order-intro .p-button {
  flex: none;
}
.stock-actions {
  gap: 4px;
  justify-content: flex-end;
}
.stock-actions .p-button {
  padding-inline: 8px;
  font-size: 13px;
}
.pending {
  margin-left: 4px;
  background: var(--primary);
  color: white;
  font-size: 11px;
  padding: 1px 5px;
}
.stock-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.search {
  position: relative;
  min-width: 0;
  flex: 1 1 220px;
}
.search input {
  width: 100%;
  padding-left: 36px !important;
}
.search svg {
  width: 17px;
  position: absolute;
  left: 11px;
  top: 50%;
  translate: 0 -50%;
  color: var(--muted);
}
.stock-links {
  border-top: 1px solid var(--line);
  padding-top: 9px;
  font-size: 13px;
}
.stock-links a {
  padding: 4px 3px;
}
.note a {
  display: flex;
  align-items: center;
  font-weight: 600;
}
.note svg {
  width: 15px;
}
@media (max-width: 700px) {
  .stock-tools {
    gap: 6px;
  }
  .claim-intro {
    display: none;
  }
  .search {
    flex: 1 0 100%;
  }
  .stock-tools .p-select {
    flex: 1;
    min-width: 0;
  }
  .stock-tools :deep(.p-select-label),
  .stock-tools input {
    font-size: 13px;
    padding-block: 8px;
  }
  .stock-links {
    padding-top: 4px;
  }
  .tab-long {
    display: none;
  }
  .tab-short {
    display: inline;
  }
  .warehouse-tabs button {
    font-size: 12px;
    padding-inline: 2px !important;
    gap: 0;
  }
  .pending {
    margin-left: 2px;
    padding-inline: 3px;
  }
  .stock-actions .p-button {
    padding-inline: 6px !important;
  }
  .order-intro small {
    font-size: 12px;
  }
  .warehouse-tabs button:has(.pending) {
    flex: 1.35 !important;
  }
}
</style>
