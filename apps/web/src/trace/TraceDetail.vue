<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import { csvText, csvTime, csvYuan } from '../../../../packages/shared/csv'
import { computed, shallowRef } from 'vue'
import { useApp } from '../store'
import { ArrowUpRight, PackagePlus, ClipboardCheck, Link2, AlertTriangle } from 'lucide-vue-next'
import { useQuery } from '../components/useQuery'
import RequestState from '../components/RequestState.vue'
import { money, traceTime, type LedgerView, type TraceDetail } from '../../../../packages/shared/trace'
import { headings, eventName, account, operator, severity, signed, fee } from './ui'
import Replenish from './Replenish.vue'
import ClaimAction from './ClaimAction.vue'
import LossAction from './LossAction.vue'
import ReceiveSupply from './ReceiveSupply.vue'
const props = defineProps<{ id: string; view: LedgerView }>()
const emit = defineEmits<{ close: []; updated: [] }>()
const a = useApp(),
  admin = a.role === 'admin'
const { data, load, failed } = useQuery<TraceDetail>(
  () => 'ledger/detail?' + new URLSearchParams({ view: props.view, id: props.id }),
  () =>
    props.view === 'claims' || props.view === 'replenishments' || props.view === 'movements'
      ? a.stamp('supplies')
      : a.stamp('trace', 'books'),
)
const r = computed(() => data.value?.row)
const isOrder = props.view === 'replenishments',
  isClaim = props.view === 'claims',
  isMove = props.view === 'movements',
  isReceipt = props.view === 'receipts',
  isCopy = props.view === 'copies',
  isLoan = props.view === 'loans' || props.view === 'losses'
const title = computed(() =>
  isClaim ? '申请与处理' : isMove ? '库存流水详情' : isReceipt ? '采购入库单' : headings[props.view],
)
const action = shallowRef<{ name: string; data: TraceDetail }>()
function start(name: string) {
  if (data.value) action.value = { name, data: data.value }
}
async function updated() {
  action.value = undefined
  emit('updated')
  await load()
}
const need = computed(() => Math.max(0, (r.value?.qty || 0) - (data.value?.available || 0)))
const awaiting = computed(() => (r.value?.approvedQty || 0) - (r.value?.receivedQty || 0))
const claimLeft = computed(() => (r.value?.qty || 0) - (r.value?.returnedQty || 0))
const openLoss = computed(() => r.value?.lossStatus === '待核实')
const canReport = computed(
  () =>
    isLoan &&
    !r.value?.returned &&
    !r.value?.lostAt &&
    (!r.value?.lossStatus || r.value.lossStatus === '已驳回'),
)
const canRecover = computed(() => isLoan && !!r.value?.lostAt && !r.value.returned)
const label = computed(() =>
  isMove
    ? eventName(r.value?.status || '')
    : isLoan
      ? r.value?.lossStatus || r.value?.status
      : r.value?.status,
)
const copiesLink = (id: string) => a.link('trace', { tab: 'copies', id })
const receiptLink = (id: string) => a.link('trace', { tab: 'receipts', id })
const actorText = computed(() =>
  !r.value ? '' : r.value.automatic ? '系统自动处理' : account(r.value.handlerName, r.value.decidedBy),
)
type DetailEvent = TraceDetail['events'][number]
function exportEvents() {
  const row = r.value!
  return csvText(data.value!.events, {
    副本号: () => row.copyId,
    关联借阅: () => (isLoan ? row.id : ''),
    书名: () => row.title,
    时间: (e) => csvTime(e.created),
    操作人账号: (e) => e.actor,
    操作人: (e) => e.actorName,
    操作: (e) => e.action,
    说明: (e) => e.note,
    ...(isLoan
      ? {
          '赔偿（元）': (e: DetailEvent) => csvYuan(e.compensation),
          '罚款（元）': (e: DetailEvent) => csvYuan(e.fine),
          凭证号: (e: DetailEvent) => e.referenceNo,
        }
      : { 关联任务: (e: DetailEvent) => e.taskId }),
  })
}
function exportArrivals() {
  const row = r.value!
  return csvText(data.value!.arrivals ?? [], {
    补库申请号: () => row.id,
    备品编号: () => row.supplyId,
    名称: () => row.title,
    入库时间: (p) => csvTime(p.created),
    入库人: (p) => p.actorName,
    到货数量: (p) => p.qty,
    ...(admin
      ? { 采购单号: (p: { id?: string }) => p.id, 批次: (p: { batchNo?: string }) => p.batchNo }
      : {}),
  })
}
function exportCopies() {
  const row = r.value!
  return csvText(data.value!.copies ?? [], {
    采购单号: () => row.id,
    供应商: () => row.supplier,
    批次: () => row.batchNo,
    馆藏编号: () => row.bookId,
    书名: () => row.title,
    副本号: (c) => c.id,
    状态: (c) => c.status,
    位置: (c) => c.location,
  })
}
</script>
<template>
  <Dialog
    :visible="true"
    modal
    :header="title"
    :style="{ width: 'min(650px,96vw)' }"
    @update:visible="emit('close')"
  >
    <RequestState v-if="!data || !r" :label="title" :failed="failed" @retry="load" />
    <div v-else class="stack gap10 trace-detail">
      <header class="between">
        <h2>
          {{ r.title }}<template v-if="r.qty"> × {{ r.qty }}</template>
        </h2>
        <Tag :severity="severity(label || '')" :value="label" />
      </header>
      <small class="code"
        >{{
          isClaim || isOrder
            ? '申请号'
            : isMove
              ? '流水号'
              : isReceipt
                ? '入库单'
                : isCopy
                  ? '副本号'
                  : '借阅号'
        }}
        {{ r.id }}</small
      >
      <template v-if="isOrder">
        <div class="facts">
          <div><small>申请人</small>{{ account(r.person, r.userId) }}</div>
          <div><small>申请时间</small>{{ traceTime(r.created) }}</div>
          <div class="full">
            <small>补库原因 · {{ r.category }} · {{ r.supplyId }} · 现有库存 {{ data.available }}</small
            >{{ r.purpose }}
          </div>
          <template v-if="r.decidedAt"
            ><div><small>处理人</small>{{ actorText }}</div>
            <div><small>处理时间</small>{{ traceTime(r.decidedAt) }}</div>
            <div v-if="r.decisionNote" class="full">
              <small>处理说明</small>{{ r.decisionNote }}
            </div></template
          >
          <div class="full" v-if="r.closedAt">
            <small
              >{{ traceTime(r.closedAt) }} · {{ account(r.closedName, r.closedBy) }} 终止剩余到货</small
            >{{ r.closeNote }}
          </div>
        </div>
        <strong v-if="r.approvedQty"
          >已批准 {{ r.approvedQty }} 件 · 已入库 {{ r.receivedQty }} 件 ·
          {{ r.status === '已终止' ? '终止' : '待收' }} {{ awaiting }} 件</strong
        >
        <div v-if="r.status === '待审批'" class="actions">
          <template v-if="admin"
            ><Button @click="start('批准')">批准补库</Button
            ><Button text severity="danger" @click="start('退回')">退回申请</Button></template
          >
          <Button v-if="r.userId === a.user?.id" outlined @click="start('撤回')">撤回申请</Button>
        </div>
        <div v-if="admin && ['待到货', '部分到货'].includes(r.status)" class="actions">
          <Button @click="start('入库')"><PackagePlus />登记到货</Button
          ><Button text severity="danger" @click="start('终止')">终止剩余到货</Button>
        </div>
        <div v-if="data.arrivals?.length" class="between">
          <h3>到货明细</h3>
          <ExportCsv file="补库到货明细" :source="exportArrivals" :disabled="failed" />
        </div>
        <div v-if="data.arrivals?.length" class="trail">
          <div v-for="(p, i) in data.arrivals" :key="i">
            <b>{{ traceTime(p.created) }} · {{ p.actorName }} 入库 {{ p.qty }} 件</b>
            <RouterLink v-if="admin && p.id" :to="receiptLink(p.id)"
              >批次 {{ p.batchNo }} · 查看入库单 <ArrowUpRight
            /></RouterLink>
          </div>
        </div>
      </template>
      <div v-if="isClaim || isMove" class="facts">
        <div><small>物资分类</small>{{ r.category }} · {{ r.supplyId }}</div>
        <div>
          <small>{{ isClaim ? '申请时间' : '发生时间' }}</small>{{ traceTime(r.created) }}
        </div>
        <div v-if="isClaim || r.userId">
          <small>{{ isClaim ? '申请人' : '领用人' }}</small>{{ account(r.person, r.userId) }}
        </div>
        <div v-if="isClaim">
          <small>仓库当前可用</small
          ><b
            >{{ data.available }} 件{{ r.status === '待处理' && need ? ' · 缺 ' + need + ' 件' : '' }}</b
          >
        </div>
        <template v-else>
          <div>
            <small>经办人</small>{{ operator(r)
            }}{{ r.automatic || (r.automatic === null && r.actor === 'admin') ? '' : ' · ' + r.actor }}
          </div>
          <div>
            <small>可用库存变化</small
            ><b
              >{{ signed(r.delta)
              }}{{
                r.balance != null
                  ? ' · ' + (r.balance - r.delta!) + ' → ' + r.balance
                  : ' · 历史结余未记录'
              }}</b
            >
          </div>
        </template>
        <div v-if="r.taskId" class="full">
          <small
            >{{ r.simulated ? '仿真任务' : '人工任务' }} · {{ r.target }} · {{ r.taskStatus }}</small
          >
          <RouterLink :to="a.link('tasks', { id: r.taskId, from: 'supplies' })"
            >{{ r.detail }} <ArrowUpRight /></RouterLink
          ><small class="code">{{ r.taskId }}</small>
        </div>
        <div v-if="isClaim" class="full"><small>申请用途</small>{{ r.purpose || r.detail }}</div>
        <template v-if="isClaim && r.status !== '待处理'">
          <div><small>审批或撤回人</small>{{ actorText }}</div>
          <div><small>处理时间</small>{{ traceTime(r.decidedAt) }}</div>
          <div v-if="r.decisionNote" class="full"><small>处理说明</small>{{ r.decisionNote }}</div>
          <div v-if="r.returnedQty || r.status === '已消耗' || r.status === '已领用'" class="full">
            <b
              >退回 {{ r.returnedQty }} 件 · {{ r.status === '已消耗' ? '实际消耗' : '尚在手中' }}
              {{ claimLeft }} 件</b
            >
          </div>
        </template>
        <div v-if="isMove && r.note" class="full"><small>经办备注</small>{{ r.note }}</div>
      </div>
      <div v-if="isClaim" class="actions">
        <template v-if="admin && r.status === '待处理'">
          <Button v-if="need" @click="start('入库')"><PackagePlus />采购入库 · 缺 {{ need }} 件</Button>
          <Button v-else @click="start('发放')"><ClipboardCheck />发放备品</Button>
          <Button text severity="danger" @click="start('拒绝')">退回申请</Button>
        </template>
        <Button v-if="!admin && r.status === '待处理'" outlined @click="start('撤回')">撤回申请</Button>
        <Button v-if="r.status === '已领用'" @click="start('归还')">退回未用备品</Button>
      </div>
      <RouterLink v-if="isMove && r.claimId" :to="a.link('supplies', { tab: 'claims', id: r.claimId })"
        ><Link2 />查看申请与处理过程</RouterLink
      >
      <template v-if="isLoan">
        <div class="facts">
          <div>
            <small>借阅人 · {{ r.simulated ? '仿真' : '人工' }}</small
            ><strong>{{ account(r.person, r.userId) }}</strong>
          </div>
          <div><small>借出时间</small>{{ traceTime(r.loanCreated) }}</div>
          <div><small>应还时间</small>{{ traceTime(r.due) }}</div>
          <div>
            <small>实际归还</small
            >{{ r.returned ? traceTime(r.returned) : r.lostAt ? '确认遗失，未归还' : '尚未归还' }}
          </div>
          <div v-if="r.lostAt"><small>确认遗失</small>{{ traceTime(r.lostAt) }}</div>
          <div v-if="r.lossStatus">
            <small>最近处理</small>{{ traceTime(r.changed) }} · {{ r.handlerName }}
          </div>
          <div class="full">
            <small>副本号 · {{ r.isbn }}</small
            ><RouterLink :to="copiesLink(r.copyId!)">{{ r.copyId }} <ArrowUpRight /></RouterLink>
          </div>
        </div>
        <div v-if="r.compensation != null" class="charge">
          <div>核定赔偿 {{ money(r.compensation) }} · 罚款 {{ money(r.fine) }} · 合计 {{ fee(r) }}</div>
          <strong>{{
            r.lossStatus === '待赔付'
              ? '待收 ' + fee(r)
              : r.lossStatus === '已结清'
                ? '已登记线下结清'
                : r.lossStatus === '已免赔'
                  ? '已免赔 · 无待收款'
                  : '已找回 · 无待收款'
          }}</strong>
        </div>
        <div v-if="canReport || openLoss || canRecover" class="actions">
          <Button v-if="canReport" outlined severity="danger" @click="start('申报遗失')"
            ><AlertTriangle />登记遗失</Button
          >
          <template v-if="openLoss"
            ><Button @click="start('确认遗失')">核实并定损</Button
            ><Button text severity="secondary" @click="start('驳回')">驳回申报</Button></template
          >
          <template v-if="r.lossStatus === '待赔付'"
            ><Button @click="start('登记结清')">登记结清</Button
            ><Button text @click="start('免赔')">办理免赔</Button></template
          >
          <Button v-if="canRecover" outlined @click="start('找回入库')">找回入库</Button>
        </div>
      </template>
      <template v-if="isCopy">
        <div class="facts">
          <div><small>分类 / ISBN</small>{{ r.category }} · {{ r.isbn }}</div>
          <div><small>当前馆内位置</small>{{ r.target || '无馆内位置' }}</div>
        </div>
        <div class="actions">
          <RouterLink :to="a.link('trace', { tab: 'loans', copyId: r.id })"
            >借阅履历 · {{ data.loanCount }} 次 <ArrowUpRight /></RouterLink
          ><RouterLink :to="a.link('books', { id: r.bookId! })">查看馆藏 <ArrowUpRight /></RouterLink>
        </div>
      </template>
      <template v-if="!isClaim && !isOrder">
        <div class="between">
          <h3>采购来源</h3>
          <RouterLink v-if="r.receiptId && !isReceipt" :to="receiptLink(r.receiptId)"
            >查看入库单 <ArrowUpRight
          /></RouterLink>
        </div>
        <div v-if="r.receiptId" class="facts">
          <div>
            <small>供应商</small
            ><RouterLink
              v-if="r.supplierId"
              :to="a.link('trace', { tab: 'receipts', supplierId: String(r.supplierId) })"
              title="查看该供应商全部入库记录"
              ><strong>{{ r.supplier }}</strong> <ArrowUpRight /></RouterLink
            ><strong v-else>{{ r.supplier }}</strong>
          </div>
          <div><small>供货批次</small>{{ r.batchNo }}</div>
          <div>
            <small>含税单价</small>{{ money(r.unitCents)
            }}{{ isReceipt ? ' · 合计 ' + money(r.unitCents! * r.qty!) : '' }}
          </div>
          <div><small>采购单 / 发票号</small>{{ r.referenceNo || '未登记' }}</div>
          <div><small>采购人</small>{{ r.buyer || '未登记' }}</div>
          <div>
            <small>采购日期</small>{{ r.purchasedOn ? traceTime(r.purchasedOn).slice(0, 10) : '未登记' }}
          </div>
          <div>
            <small>入库经办</small
            >{{ isReceipt ? account(r.actorName, r.actor) : account(r.receivedBy, r.receiptActor) }}
          </div>
          <div><small>验收入库时间</small>{{ traceTime(isReceipt ? r.created : r.registered) }}</div>
          <div v-if="r.receiptNote || (isReceipt && r.note)" class="full">
            <small>验收说明</small>{{ r.receiptNote || r.note }}
          </div>
        </div>
        <p v-else class="muted">期初或历史库存，未登记采购批次和单价。</p>
      </template>
      <RouterLink
        v-if="r.requisitionId"
        :to="a.link('supplies', { tab: 'replenishments', id: r.requisitionId })"
        ><Link2 />查看关联补库申请</RouterLink
      >
      <div v-if="isReceipt && r.supplyId" class="between">
        <strong>该批次可用 {{ r.remaining }} / {{ r.qty }} 件</strong>
        <RouterLink :to="a.link('supplies', { tab: 'movements', receiptId: r.id })"
          >按批次追踪去向 <ArrowUpRight
        /></RouterLink>
      </div>
      <template v-if="data.copies">
        <div class="between wrap">
          <h3>本批副本 · {{ data.copies.length }} 册</h3>
          <ExportCsv
            :file="'批次副本-' + r.batchNo"
            :source="exportCopies"
            :disabled="!data.copies.length || failed"
          />
          <RouterLink :to="a.link('trace', { tab: 'loans', receiptId: r.id })"
            >本批借阅记录 <ArrowUpRight
          /></RouterLink>
        </div>
        <div class="copy-list">
          <RouterLink v-for="cp in data.copies" :key="cp.id" :to="copiesLink(cp.id)" class="between"
            ><span class="code">{{ cp.id }}</span
            ><small>{{ cp.status }} {{ cp.location }}</small></RouterLink
          >
        </div>
      </template>
      <div v-if="data.movements?.length || data.events.length" class="stack gap10">
        <div class="between">
          <h3>{{ isClaim ? '物资去向' : '处理履历' }}</h3>
          <ExportCsv
            v-if="isClaim && admin"
            file="领用物资去向"
            :source="'ledger?view=movements&order=early&claimId=' + encodeURIComponent(r.id)"
            :disabled="failed"
          />
          <ExportCsv
            v-else-if="data.events.length"
            :file="headings[view] + '-处理履历'"
            :source="exportEvents"
            :disabled="failed"
          />
        </div>
        <div class="trail">
          <div v-for="m in data.movements" :key="m.id">
            <RouterLink :to="a.link('supplies', { tab: 'movements', id: m.id })"
              >{{ eventName(m.status) }} × {{ m.qty }} <ArrowUpRight
            /></RouterLink>
            <small
              >{{ traceTime(m.created) }} · {{ operator(m) }} · {{ m.batchNo || '未登记批次' }}
              {{ m.supplier || '' }}</small
            >
          </div>
          <div v-for="(event, i) in data.events" :key="i">
            <strong>{{ event.action }}</strong>
            <small>{{ traceTime(event.created) }} · {{ account(event.actorName, event.actor) }}</small>
            <span>{{ event.note }}</span>
            <small v-if="event.compensation != null"
              >原核定赔偿 {{ money(event.compensation) }} · 罚款 {{ money(event.fine) }}</small
            >
            <small v-if="event.referenceNo"
              >{{ event.action === '找回入库' ? '退款' : '收款' }}凭证 {{ event.referenceNo }}</small
            >
            <RouterLink v-if="event.taskId" :to="a.link('tasks', { id: event.taskId, from: 'trace' })"
              >关联任务 <ArrowUpRight
            /></RouterLink>
          </div>
        </div>
      </div>
    </div>
  </Dialog>
  <template v-if="action">
    <ReceiveSupply
      v-if="action.name === '入库'"
      :item="{ id: action.data.row.supplyId!, name: action.data.row.title, qty: action.data.available! }"
      :suggested="isOrder ? awaiting : need"
      :maximum="isOrder ? awaiting : undefined"
      :requisition-id="isOrder ? r?.id : undefined"
      @close="action = undefined"
      @received="updated"
    />
    <Replenish
      v-else-if="isOrder"
      :order="action.data.row"
      :action="action.name"
      @close="action = undefined"
      @done="updated"
    />
    <ClaimAction
      v-else-if="isClaim"
      :data="action.data"
      :action="action.name"
      @close="action = undefined"
      @done="updated"
    />
    <LossAction
      v-else
      :action="action.name"
      :id="id"
      :title="action.data.row.title"
      :copy-id="action.data.row.copyId!"
      :row="action.data.row"
      @close="action = undefined"
      @done="updated"
    />
  </template>
</template>
<style scoped>
.trace-detail {
  font-size: 14px;
  overflow-wrap: anywhere;
}
.trace-detail h2 {
  font-size: 18px;
}
.trace-detail h3 {
  font-size: 15px;
  margin-top: 4px;
}
.trace-detail a {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  font-size: 13px;
  font-weight: 600;
}
.trace-detail a svg {
  width: 15px;
  height: 15px;
  flex: none;
}
.trace-detail header {
  gap: 10px;
}
.trace-detail header .p-tag {
  white-space: nowrap;
}
.facts {
  background: var(--soft);
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}
.facts > div {
  display: flex;
  align-items: flex-start;
  flex-direction: column;
  gap: 3px;
  background: color-mix(in srgb, var(--soft) 60%, white);
  padding: 9px 12px;
  min-width: 0;
}
.facts .full {
  grid-column: 1/-1;
}
.facts small,
.trail small {
  font-size: 12px;
}
.trail {
  border-left: 1px solid var(--line);
  margin-left: 6px;
  display: grid;
  gap: 14px;
}
.trail > div {
  position: relative;
  padding-left: 17px;
  display: grid;
  justify-items: start;
  gap: 3px;
}
.trail > div::before {
  content: '';
  position: absolute;
  top: 6px;
  left: -4px;
  width: 7px;
  height: 7px;
  background: var(--primary);
}
.charge {
  background: var(--soft);
  border-left: 3px solid var(--primary);
  padding: 10px 13px;
  display: grid;
  gap: 4px;
}
.copy-list {
  max-height: 35dvh;
  overflow: auto;
  display: grid;
}
.copy-list a {
  padding: 8px 0;
  border-top: 1px solid var(--line);
  justify-content: space-between;
}
:global([data-skin='endfield-blue'] .trace-detail .facts) {
  border-radius: 0;
}
@media (max-width: 500px) {
  .trace-detail {
    font-size: 13px;
  }
  .trace-detail h2 {
    font-size: 16px;
  }
  .facts > div {
    padding: 7px;
  }
  .trace-detail .actions {
    gap: 5px;
  }
  .trace-detail .p-button {
    font-size: 13px;
    padding: 7px 9px;
  }
  .copy-list a {
    flex-wrap: wrap;
  }
}
</style>
