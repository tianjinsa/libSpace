<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowLeft, ChevronRight, PackagePlus, Search, Inbox } from 'lucide-vue-next'
import {
  flowStages,
  flowPageSize,
  type BookFlow,
  type FlowList,
} from '../../../../packages/shared/bookFlow'
import { traceTime } from '../../../../packages/shared/trace'
import { useApp, tierCapacity } from '../store'
import { useQuery } from '../components/useQuery'
import { useResultArea } from '../components/resultView'
import ExportCsv from '../components/ExportCsv.vue'
import PageTitle from '../components/PageTitle.vue'
import RequestState from '../components/RequestState.vue'
import PageBar from '../components/PageBar.vue'
import PurchaseFields from '../trace/PurchaseFields.vue'
import { newPurchase, validPurchase } from '../trace/ui'

defineEmits<{ create: [] }>()
const a = useApp()
const page = ref(1),
  q = ref(String(useRoute().query.reference || '').slice(0, 160)),
  stage = ref(''),
  total = ref(0)
const stages = [
  { label: '全部进度', value: '' },
  ...flowStages.map((value) => ({ label: value, value })),
]
watch([q, stage], () => {
  page.value = 1
  total.value = 0
})
const { data, loading, failed, load, path } = useQuery<FlowList>(
  () => {
    const search = new URLSearchParams({ page: String(page.value) })
    if (q.value.trim()) search.set('q', q.value.trim())
    if (stage.value) search.set('stage', stage.value)
    return 'book-flows?' + search
  },
  () => a.stamp('books', 'staff'),
  180,
)
useResultArea('resultArea', () => loading.value)
watch(data, (d) => {
  if (!d) return
  total.value = d.total
  page.value = Math.min(page.value, Math.max(1, Math.ceil(d.total / flowPageSize)))
})
const current = ref<string>(),
  cancel = ref(false),
  reason = ref(''),
  qty = ref(1),
  purchase = ref(newPurchase())
const entry = computed(() => data.value?.items.find((r) => r.id === current.value))
function open(r: BookFlow) {
  current.value = r.id
  qty.value = r.planned
  cancel.value = false
  reason.value = ''
  purchase.value = newPurchase()
}
async function submit() {
  const r = entry.value
  if (!r || r.stage !== '待到货' || failed.value) return
  if (cancel.value ? !reason.value.trim() : !validPurchase(purchase.value) || !qty.value) return
  const ok = cancel.value
    ? await a.act('cancel-order', { id: r.id, reason: reason.value.trim() }, '已撤单，预留架位已释放')
    : await a.act(
        'confirm-arrival',
        { id: r.id, quantity: qty.value, purchase: purchase.value },
        '实收 ' + qty.value + ' 册，已生成上架任务',
      )
  if (ok) {
    current.value = undefined
    void load()
  }
}
function spot(r: BookFlow) {
  if (!r.shelf) return '内部书库'
  const span = Math.ceil((r.qty ?? r.allocated) / tierCapacity)
  return r.shelf + ' · ' + r.tier + (span > 1 ? '–' + (r.tier + span - 1) : '') + ' 层'
}
function direction(r: BookFlow) {
  if (!r.planned) return '原库位存放 · 无需搬运'
  return r.kind === '新增' ? r.depot + ' → ' + spot(r) : spot(r) + ' → ' + r.depot
}
const tone = (s: string) =>
  s === '待到货'
    ? 'warn'
    : s.startsWith('待')
      ? 'info'
      : ['已上架', '已撤藏'].includes(s)
        ? 'success'
        : 'secondary'
</script>
<template>
  <section class="content paged flows">
    <div class="section-head">
      <div>
        <PageTitle section="Collection">馆藏流转</PageTitle>
        <p>登记新书到货，核对上架、撤藏与入库进度。</p>
      </div>
      <div class="actions">
        <RouterLink :to="a.link('books')" class="row gap6"><ArrowLeft :size="16" />返回馆藏</RouterLink>
        <Button size="small" @click="$emit('create')"><PackagePlus />新增图书</Button>
      </div>
    </div>
    <section class="ledger">
      <div class="panel ledger-filters">
        <div class="ledger-search">
          <Search /><InputText
            type="search"
            v-model="q"
            placeholder="书名、作者、ISBN、书架、工单或批次"
            aria-label="搜索馆藏流转"
            maxlength="160"
          />
        </div>
        <Select
          :options="stages"
          option-label="label"
          option-value="value"
          v-model="stage"
          aria-label="流转进度"
          placeholder="全部进度"
        />
        <ExportCsv file="馆藏流转" :source="path" :disabled="failed || !data?.total" />
      </div>
      <div ref="resultArea" class="ledger-body" :aria-busy="loading">
        <RequestState v-if="!data" label="馆藏流转" :failed="failed" @retry="load" />
        <div v-else-if="!total" class="empty">
          <Inbox />{{ q || stage ? '没有匹配的流转记录' : '暂无流转记录，可从新增图书开始登记。' }}
        </div>
        <div v-else class="ledger-table">
          <div class="flow-row labels" aria-hidden="true">
            <span>书名 / 版本</span><span>业务进度</span><span>公开架位 / 批次</span
            ><span>计划 / 实收</span><span>登记人 / 时间</span><span>工作人员 / 工单</span><span />
          </div>
          <button class="ledger-entry flow-row" v-for="r in data.items" :key="r.id" @click="open(r)">
            <span class="title"
              ><strong :title="r.title">{{ r.title }}</strong
              ><small>{{ r.author }} · {{ r.isbn }}</small></span
            >
            <span class="stage"
              ><Tag :value="r.stage" :severity="tone(r.stage)" /><small>{{
                r.kind === '新增' ? '新书采购' : '删除撤藏'
              }}</small></span
            >
            <span class="position"
              ><b>{{ spot(r) }}</b
              ><small>{{
                r.batchNo ||
                (r.kind === '撤藏' ? (r.planned ? '至 ' + r.depot : '原库位存放') : '尚无入库批次')
              }}</small></span
            >
            <span class="amount"
              ><strong>{{ r.planned }} 册</strong
              ><small>{{
                r.qty != null
                  ? '实收 ' + r.qty + ' 册'
                  : r.kind === '撤藏'
                    ? '已搬 ' + (r.actual ?? 0) + ' 册'
                    : '未收货'
              }}</small></span
            >
            <span class="creator"
              ><b>{{ r.creator }}</b
              ><small>{{ traceTime(r.created).slice(0, 16) }}</small></span
            >
            <span class="staff"
              ><b>{{ r.staff || r.taskStatus || '—' }}</b
              ><small>{{ r.taskStatus ?? '未生成工单' }}</small></span
            >
            <span class="arrow"
              ><strong v-if="r.stage === '待到货'">验收</strong><ChevronRight :size="16"
            /></span>
          </button>
        </div>
      </div>
      <PageBar v-if="!failed" v-model:page="page" :rows="flowPageSize" :total="total" />
    </section>
  </section>
  <Dialog
    modal
    :visible="!!entry"
    :header="entry?.stage === '待到货' ? (cancel ? '撤销到货计划' : '确认到货') : '馆藏流转详情'"
    :style="{ width: 'min(570px,94vw)' }"
    @update:visible="current = undefined"
  >
    <form v-if="entry" class="form" @submit.prevent="submit">
      <div class="between">
        <h2>{{ entry.title }}</h2>
        <Tag :severity="tone(entry.stage)" :value="entry.stage" />
      </div>
      <small
        >{{ entry.author }} · {{ entry.isbn }} · {{ entry.creator }} 于
        {{ traceTime(entry.created) }} 登记</small
      >
      <div class="note stack gap6">
        <b>{{ direction(entry) }}</b>
        <span
          >计划 {{ entry.planned }} 册<template v-if="entry.qty != null">
            · 实收 {{ entry.qty }} 册</template
          ><template v-if="entry.actual != null"> · 实际处理 {{ entry.actual }} 册</template></span
        >
        <span v-if="entry.reason">原因 · {{ entry.reason }}</span>
      </div>
      <template v-if="entry.stage === '待到货'">
        <template v-if="cancel">
          <label>撤单原因<Textarea v-model.trim="reason" rows="3" required maxlength="300" /></label>
          <small>仅撤销未到货计划，释放此处架位，保留登记和撤销记录。</small>
        </template>
        <template v-else>
          <label
            >实收册数<InputNumber
              show-buttons
              v-model="qty"
              :min="1"
              :max="entry.planned"
              :allow-empty="false"
              input-id="received-quantity"
          /></label>
          <small
            >本计划一次验收。少收会释放多余架位，后到的副本可在上架后追加。系统按实收数量安排馆员上架。</small
          >
          <PurchaseFields v-model="purchase" :qty="qty" unit="册" />
        </template>
        <div class="between wrap">
          <Button type="button" text severity="secondary" @click="cancel = !cancel">{{
            cancel ? '返回验收' : '撤销计划'
          }}</Button>
          <Button
            type="submit"
            :severity="cancel ? 'danger' : 'primary'"
            :loading="a.pending"
            :disabled="failed || (cancel ? !reason.trim() : !qty || !validPurchase(purchase))"
            >{{ cancel ? '确认撤单' : '确认到货并安排上架' }}</Button
          >
        </div>
      </template>
      <template v-else>
        <p v-if="entry.taskId">
          工单 {{ entry.taskStatus }} ·
          {{
            entry.staff || (entry.taskStatus === '已取消' ? '已解除分配' : '等待有图书能力的馆员上班')
          }}
        </p>
        <p v-if="entry.finished">{{ entry.operator }} · {{ traceTime(entry.finished) }} 办结</p>
        <div class="actions">
          <RouterLink v-if="entry.taskId" :to="a.link('tasks', { id: entry.taskId, from: 'books' })"
            >查看工单</RouterLink
          >
          <RouterLink
            v-if="entry.receiptId"
            :to="a.link('trace', { tab: 'receipts', id: entry.receiptId })"
            >采购批次 {{ entry.batchNo }}</RouterLink
          >
          <RouterLink
            v-if="!['已撤单', '已重订'].includes(entry.stage)"
            :to="a.link('trace', { tab: 'copies', bookId: entry.bookId })"
            >副本履历</RouterLink
          >
        </div>
      </template>
    </form>
  </Dialog>
</template>
<style scoped src="../trace/ledger.css"></style>
<style scoped>
.flow-row {
  display: grid;
  grid-template-columns: minmax(130px, 1.6fr) 100px 1.2fr 0.7fr 1fr 0.9fr 55px;
  align-items: center;
  gap: 10px;
  padding: 13px 16px;
  font-size: 13px;
}
.flow-row.labels {
  font-size: 12px;
}
.flow-row .arrow {
  flex-direction: row;
  color: var(--primary);
  align-items: center;
  justify-content: end;
  gap: 0;
}
.flow-row .arrow strong {
  font-size: 12px;
}
.ledger-entry b {
  font-weight: 550;
}
@container ledger (max-width:940px) {
  .flow-row {
    grid-template-columns: 1.4fr 0.8fr 1.2fr 0.7fr 1fr 36px;
    gap: 6px;
    padding: 11px;
  }
  .flow-row > :nth-child(5) {
    display: none;
  }
  .flow-row .arrow svg {
    display: none;
  }
}
@container ledger (max-width:700px) {
  .flow-row.labels {
    display: none;
  }
  .flow-row {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'title stage' 'pos amt' 'staff arrow';
    gap: 6px;
  }
  .flow-row .title {
    grid-area: title;
  }
  .flow-row .position {
    grid-area: pos;
  }
  .flow-row .amount {
    grid-area: amt;
    align-items: end;
  }
  .flow-row .stage {
    grid-area: stage;
    align-items: end;
  }
  .flow-row .staff {
    grid-area: staff;
    flex-direction: row;
    align-items: center;
    gap: 6px;
  }
  .flow-row .arrow {
    grid-area: arrow;
  }
  .flow-row .arrow svg {
    display: block;
  }
  .flow-row .stage small {
    display: none;
  }
}
</style>
