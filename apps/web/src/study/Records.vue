<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import PageTitle from '../components/PageTitle.vue'
import { computed, ref } from 'vue'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'
import { useRoute, useRouter } from 'vue-router'
import { CalendarCheck, ScanLine, MapPin, NotebookTabs } from 'lucide-vue-next'
import { bookingStatus, useApp, formatTime, minute } from '../store'
import type { Personal, Booking, Loan } from '../store'
import Machine from '../books/Machine.vue'
import LossAction from '../trace/LossAction.vue'
import { money } from '../../../../packages/shared/trace'
const reporting = ref<Loan>()
const returning = ref<Loan>()
import Scanner from './Scanner.vue'
const a = useApp(),
  r = useRoute(),
  router = useRouter(),
  scan = ref('')
const { data, failed, load } = useQuery<Personal>(
  () => 'me',
  () => a.stamp('study', 'books', 'issues', 'staff'),
)
const tabs = ['预约', '借阅', '内部取书', '问题上报']
const tab = computed(() => (tabs.includes(String(r.query.tab)) ? String(r.query.tab) : tabs[0]))
const exportPath = computed(
  () => 'me?tab=' + ['bookings', 'loans', 'holds', 'issues'][tabs.indexOf(tab.value)],
)
const active = (b: Booking) => ['已预约', '已签到'].includes(b.status)
const scannable = (b: Booking) =>
  b.status === '已预约' &&
  a.now >= b.starts - 15 * minute &&
  a.now <= b.starts + 30 * minute &&
  a.now < b.ends
const stats = computed(() => data.value?.stats)
const hasItems = computed(
  () =>
    data.value &&
    [data.value.bookings, data.value.loans, data.value.holds, data.value.issues][tabs.indexOf(tab.value)]
      .length,
)
function reported() {
  reporting.value = undefined
  load()
}
</script>
<template>
  <section class="content records">
    <div class="section-head">
      <div>
        <PageTitle section="My records">个人记录</PageTitle>
        <p>{{ a.user?.name }} · 在这里管理预约、借阅和服务申请</p>
      </div>
      <div class="actions">
        <ExportCsv
          :file="'个人记录-' + tab"
          :source="exportPath"
          :disabled="!hasItems || failed"
        /><Button @click="router.push(a.link('study'))"><CalendarCheck />预约自习</Button>
      </div>
    </div>
    <div v-if="stats" class="panel">
      <div class="between">
        <h3>近 {{ stats.period }} 天签到情况</h3>
        <Tag
          :severity="stats.banUntil > a.now ? 'danger' : 'success'"
          :value="stats.banUntil > a.now ? '预约受限' : '可正常预约'"
        />
      </div>
      <div class="record-stats">
        <div
          v-for="[label, n] in [
            ['正常签到', stats.normal],
            ['迟到', stats.late],
            ['未到', stats.missed],
            ['主动取消', stats.cancelled],
          ]"
          :key="label"
          class="metric"
        >
          <strong>{{ n }}</strong><small>{{ label }}</small>
        </div>
      </div>
      <div v-if="stats.banUntil > a.now" class="note danger">
        未到次数达到 {{ stats.threshold }} 次，预约限制将于 {{ formatTime(stats.banUntil) }} 解除。
      </div>
      <small v-else :class="{ warning: stats.missed >= stats.warning }"
        >累计 {{ stats.threshold }} 次未到将暂停预约，已处理的违规不会重复计罚。</small
      >
    </div>
    <div class="tabs">
      <button
        v-for="t in tabs"
        :key="t"
        :class="{ active: t === tab }"
        @click="router.replace(a.link('records', { tab: t }))"
      >
        {{ t }}
      </button>
    </div>
    <RequestState v-if="!data" label="个人记录" :failed="failed" @retry="load" />
    <template v-else>
      <div v-if="!hasItems" class="empty"><NotebookTabs />暂无{{ tab }}记录</div>
      <template v-else-if="tab === '预约'">
        <article v-for="b in data.bookings" :key="b.id" class="panel">
          <div class="between">
            <h3>{{ b.target }} · {{ b.people }} 人</h3>
            <Tag
              :value="bookingStatus(b, a.now)"
              :severity="b.status === '未到' ? 'danger' : active(b) ? 'info' : 'secondary'"
            />
          </div>
          <div>{{ formatTime(b.starts) }} — {{ formatTime(b.ends) }}</div>
          <small v-if="b.status === '已预约'"
            >签到时间为 {{ formatTime(b.starts - 15 * minute) }} 至
            {{ formatTime(Math.min(b.ends, b.starts + 30 * minute)) }}</small
          >
          <small v-if="b.checked"
            >{{ b.late ? '迟到' : '正常' }}签到 · {{ formatTime(b.checked) }}</small
          >
          <small v-if="b.reason">{{ b.reason }}</small>
          <div class="actions">
            <Button v-if="scannable(b)" @click="scan = b.id"><ScanLine />扫码签到</Button>
            <Button severity="secondary" outlined @click="a.locate(b.target)"><MapPin />地图定位</Button>
            <Button
              v-if="active(b)"
              text
              severity="danger"
              :disabled="a.pending"
              @click="a.act('release', { id: b.id }, '已释放资源')"
              >{{ bookingStatus(b, a.now) === '使用中' ? '提前结束' : '取消预约' }}</Button
            >
          </div>
        </article>
      </template>
      <template v-else-if="tab === '借阅'">
        <div v-if="data.loans.some((l) => !l.returned && !l.lostAt)" class="note stack gap6">
          <strong>一层自助借还机</strong>
          <span
            >点击对应图书的“自助归还”，出示身份码并将书放入感应区。系统模拟读取 RFID
            标签，确认归还成功后即可离开。</span
          >
          <Button size="small" text @click="a.locate('F01-K02', true)"><MapPin />前往借还机</Button>
        </div>
        <div v-for="l in data.loans" :key="l.id" class="panel">
          <div class="between">
            <RouterLink :to="a.link('books', { id: l.bookId })"
              ><h3>{{ l.title }}</h3></RouterLink
            ><Tag
              :value="
                l.returned
                  ? '已归还'
                  : l.lostAt
                    ? '遗失 · ' + l.lossStatus
                    : l.lossStatus === '待核实'
                      ? '遗失待核实'
                      : a.now > l.due
                        ? '已超期'
                        : '借阅中'
              "
              :severity="
                l.returned
                  ? 'secondary'
                  : l.lossStatus === '待赔付'
                    ? 'danger'
                    : l.lostAt
                      ? 'secondary'
                      : l.lossStatus === '待核实'
                        ? 'warn'
                        : a.now > l.due
                          ? 'danger'
                          : 'info'
              "
            />
          </div>
          <small>副本 {{ l.copyId }} · {{ formatTime(l.created) }} 借出</small>
          <div v-if="l.lossStatus && !l.returned" class="note stack gap6">
            <span v-if="l.lossStatus === '待核实'"
              >已提交遗失申报。核实前如已找到原书，可直接自助归还。</span
            >
            <span v-else-if="l.lossStatus === '已驳回'"
              >申报已驳回 · {{ l.lossNote }}。借阅仍有效，请按时归还。</span
            >
            <template v-else>
              <span>核定赔偿 {{ money(l.compensation) }} · 罚款 {{ money(l.fine) }}</span>
              <b v-if="l.lossStatus === '待赔付'"
                >应收 {{ money((l.compensation || 0) + (l.fine || 0)) }}，请到服务台线下办理。</b
              >
              <span v-else>{{ l.lossStatus }} · 无待收款</span>
              <small>若找回原书，请交服务台核对副本并办理入库。</small>
            </template>
          </div>
          <div class="between wrap">
            <span
              >{{ l.returned ? '归还' : l.lostAt ? '确认遗失' : '应还' }}时间
              {{ formatTime(l.returned ?? l.lostAt ?? l.due) }}</span
            >
            <div v-if="!l.returned && !l.lostAt" class="actions">
              <Button
                v-if="l.lossStatus !== '待核实'"
                size="small"
                text
                severity="danger"
                :disabled="a.pending"
                @click="reporting = l"
                >申报遗失</Button
              >
              <Button :disabled="a.pending" @click="returning = l">自助归还</Button>
            </div>
          </div>
        </div>
      </template>
      <template v-else-if="tab === '内部取书'">
        <div v-for="h in data.holds" :key="h.copyId" class="panel">
          <div class="between">
            <h3>{{ h.title }}</h3>
            <Tag :value="h.status" />
          </div>
          <div class="actions">
            <Button outlined @click="a.locate('F01-SV002', true)">图书领取台路线</Button>
            <Button
              v-if="h.status === '待领取'"
              :disabled="a.pending"
              @click="a.act('borrow', { id: h.id, copyId: h.copyId }, '领取成功，可在借阅记录查看')"
              >领取并借阅</Button
            >
          </div>
        </div>
      </template>
      <template v-else>
        <div v-for="i in data.issues" :key="i.id" class="panel">
          <div class="between">
            <h3>{{ i.kind }} · {{ i.target }}</h3>
            <Tag :value="i.status" />
          </div>
          <p>{{ i.detail }}</p>
          <p v-if="i.result" class="note">处理结果 · {{ i.result }}</p>
          <div class="between">
            <small>{{ formatTime(i.created) }}</small><Button text @click="a.locate(i.target)"
              ><MapPin />查看位置</Button
            >
          </div>
        </div>
      </template>
    </template>
  </section>
  <Machine
    v-if="returning"
    :id="returning.id"
    :title="returning.title"
    operation="return"
    @close="returning = undefined"
    @done="load"
  />
  <LossAction
    v-if="reporting"
    action="申报遗失"
    :id="reporting.id"
    :title="reporting.title"
    :copy-id="reporting.copyId"
    @close="reporting = undefined"
    @done="reported"
  />
  <Scanner v-model="scan" />
</template>
<style scoped>
.record-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
}
.record-stats .metric {
  text-align: center;
  border-right: 1px solid var(--line);
}
.record-stats .metric:last-child {
  border: 0;
}
</style>
