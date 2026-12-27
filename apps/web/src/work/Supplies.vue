<script setup lang="ts">
import PageTitle from '../components/PageTitle.vue'
import { ref, computed } from 'vue'
import { useRouter } from 'vue-router'
import { Boxes, PackagePlus, MapPin, ClipboardList, TriangleAlert } from 'lucide-vue-next'
import { useApp, formatTime } from '../store'
import type { Supply, Claim } from '../store'
import RequestState from '../components/RequestState.vue'
import { useWork } from './data'
const a = useApp(),
  router = useRouter(),
  admin = computed(() => a.role === 'admin'),
  { info, loading, failed, load, name, stock } = useWork()
const tab = ref(admin.value ? '库存' : '领用记录'),
  replenish = ref<Supply>(),
  qty = ref(10)
const tabs = computed(() => (admin.value ? ['库存', '备品申请', '库存流水'] : ['领用记录', '库存']))
const low = computed(() => info.value.stocks.filter((s) => s.qty <= s.warn))
const claims = computed(() =>
  [...info.value.claims].sort((x, y) => Number(y.status === '待处理') - Number(x.status === '待处理')),
)
function openDelivery(supply: Supply) {
  replenish.value = supply
  qty.value = 10
}
async function add() {
  if (await a.act('supply', { id: replenish.value?.id, qty: qty.value }, '库存已补充'))
    replenish.value = undefined
}
async function process(r: Claim, action: string) {
  await a.act('claim', { id: r.id, action }, '已' + action)
}
</script>
<template>
  <section class="content supplies">
    <div class="section-head">
      <div>
        <PageTitle section="Supplies">{{ admin ? '备品仓库' : '我的备品' }}</PageTitle>
        <p>任务完成时自动记为消耗。未使用的备品可在完成前归还。</p>
      </div>
      <Button outlined severity="secondary" @click="a.locate('B01-Z04', true)"
        ><MapPin />仓库路线</Button
      >
    </div>
    <RequestState v-if="loading || failed" label="备品库存" :failed="failed" @retry="load" />
    <template v-else>
      <div v-if="low.length" class="note warn row wrap">
        <TriangleAlert />低于或达到预警值 · {{ low.map((s) => s.name + '（' + s.qty + '）').join('、') }}
      </div>
      <div class="tabs">
        <button v-for="t in tabs" :key="t" :class="{ active: t === tab }" @click="tab = t">
          {{ t }}
          <span v-if="t === '备品申请'">{{ claims.filter((r) => r.status === '待处理').length }}</span>
        </button>
      </div>
      <div v-if="tab === '库存'" class="grid">
        <div v-for="s in info.stocks" :key="s.id" class="panel">
          <div class="row">
            <span class="icon-box"><Boxes /></span>
            <div class="grow">
              <h3>{{ s.name }}</h3>
              <small>{{ s.id }} · {{ s.location }}</small>
            </div>
            <Tag v-if="s.qty <= s.warn" value="库存预警" severity="warn" />
          </div>
          <div class="between">
            <div class="metric">
              <strong>{{ s.qty }}</strong><small>可用数量 · 预警值 {{ s.warn }}</small>
            </div>
            <Button v-if="admin" size="small" outlined @click="openDelivery(s)"
              ><PackagePlus />补充库存</Button
            >
          </div>
        </div>
      </div>
      <div v-else-if="tab === '库存流水'" class="panel">
        <p v-if="!info.movements.length" class="muted">暂无库存变动</p>
        <div v-for="m in info.movements" :key="m.id" class="between list-row wrap">
          <div>
            <b>{{ stock(m.supplyId) }} · {{ m.kind }} {{ m.qty }}</b>
            <p class="muted">{{ formatTime(m.created) }} · {{ name(m.actor) }}</p>
          </div>
          <RouterLink v-if="m.taskId" :to="a.link('tasks', { id: m.taskId })">关联任务</RouterLink>
        </div>
      </div>
      <template v-else>
        <div v-if="!claims.length && !loading" class="empty">
          <ClipboardList />暂无申请，可在执行中的任务内申请备品。
        </div>
        <article v-for="r in claims" :key="r.id" class="panel">
          <div class="between">
            <h3>{{ stock(r.supplyId) }} × {{ r.qty }}</h3>
            <Tag :value="r.status" :severity="r.status === '待处理' ? 'warn' : 'secondary'" />
          </div>
          <small
            >{{ name(r.userId) }} · {{ formatTime(r.created) }} · 仓库可用
            {{ info.stocks.find((s) => s.id === r.supplyId)?.qty }}</small
          >
          <div class="actions">
            <Button
              v-if="admin && r.status === '待处理'"
              :disabled="a.pending"
              @click="process(r, '发放')"
              >发放</Button
            >
            <Button
              v-if="admin && r.status === '待处理'"
              :disabled="a.pending"
              severity="danger"
              text
              @click="process(r, '拒绝')"
              >退回申请</Button
            >
            <Button v-if="r.status === '已领用'" :disabled="a.pending" @click="process(r, '归还')"
              >归还</Button
            >
            <Button severity="secondary" outlined @click="router.push(a.link('tasks', { id: r.taskId }))"
              >关联任务</Button
            >
          </div>
        </article>
      </template>
    </template>
  </section>
  <Dialog :visible="!!replenish" modal header="模拟库存补充" @update:visible="replenish = undefined">
    <form class="form" @submit.prevent="add">
      <b>{{ replenish?.name }} · 当前 {{ replenish?.qty }}</b>
      <label
        >本次入库数量<InputNumber v-model="qty" show-buttons :min="1" :max="5000" :allow-empty="false"
      /></label>
      <Button type="submit" :loading="a.pending">确认入库</Button>
    </form>
  </Dialog>
</template>
