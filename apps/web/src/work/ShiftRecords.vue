<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Search,
  RotateCcw,
  ArrowDownUp,
  SlidersHorizontal,
  Inbox,
  X,
  Users,
  ClipboardList,
  ChevronRight,
} from 'lucide-vue-next'
import {
  attendancePageSize,
  workPosts,
  shiftStates,
  reviewKinds,
  shiftKinds,
  changeKinds,
  shiftTimes,
  day,
  minute,
  type AttendanceHistory,
  type AttendanceShift,
} from '../../../../packages/shared'
import { traceTime } from '../../../../packages/shared/trace'
import { useApp } from '../store'
import { useQuery } from '../components/useQuery'
import { useResultArea } from '../components/resultView'
import PageBar from '../components/PageBar.vue'
import PageTitle from '../components/PageTitle.vue'
import RequestState from '../components/RequestState.vue'
import ExportCsv from '../components/ExportCsv.vue'
import LedgerDates from '../trace/LedgerDates.vue'
import { vIndicator } from '../endfield/indicator'
import { midnight } from '../admin/report'
import { clockLabel } from './data'
import LeaveReview from './LeaveReview.vue'

const a = useApp(),
  r = useRoute(),
  router = useRouter()
const admin = a.role === 'admin'
const staff = computed(() => (admin ? String(r.query.staff || '') : ''))
const tabs = ['打卡记录', '下班待审', '排班变更'] as const
const title = ref<(typeof tabs)[number]>('打卡记录'),
  changes = computed(() => title.value === '排班变更'),
  pendingOnly = computed(() => title.value === '下班待审'),
  pendingReviews = ref(0),
  reviewId = ref(''),
  page = ref(1),
  total = ref(0),
  expanded = ref(false)
const defaults = { q: '', post: '', kind: '', state: '', after: '', before: '', order: 'desc' }
const filters = reactive({ ...defaults })
const options = (label: string, values: readonly string[]) => [
  { label, value: '' },
  ...values.map((value) => ({ label: value, value })),
]
const posts = options('全部岗位', workPosts),
  states = options(
    '全部状态',
    shiftStates.filter((state) => !admin || state !== '待审核'),
  ),
  reasons = options('全部事由', reviewKinds)
const kinds = computed(() =>
  changes.value ? options('全部变更', changeKinds) : options('全部班次', shiftKinds),
)
const order = [
  { label: '最新在前', value: 'desc' },
  { label: '最早在前', value: 'asc' },
]
const more = computed(
  () => [filters.kind, filters.state, filters.after || filters.before].filter(Boolean).length,
)
const invalid = computed(() => !!filters.after && !!filters.before && filters.after > filters.before)
function switchTab(tab: (typeof tabs)[number]) {
  if (title.value === tab) return
  title.value = tab
  filters.kind = filters.state = ''
}
function selectStaff(id: string) {
  filters.q = ''
  void router.replace(a.link('attendance', { staff: id }))
}
function back() {
  const location = a.link(admin ? 'team' : 'tasks')
  if (history.state?.back?.split('?')[0] === location.path) router.back()
  else void router.push(location)
}
function reset() {
  Object.assign(filters, defaults)
  if (staff.value) void router.replace(a.link('attendance'))
}
watch([filters, title, staff], () => {
  page.value = 1
  total.value = 0
})
const path = computed(() => {
  if (invalid.value) return ''
  const params = new URLSearchParams({
    page: String(page.value),
    view: changes.value ? 'changes' : 'shifts',
  })
  const { after, before, ...text } = filters
  for (const [key, val] of Object.entries(text)) if (val.trim()) params.set(key, val.trim())
  if (pendingOnly.value) {
    params.set('state', '待审核')
    if (filters.state) params.set('reviewKind', filters.state)
  }
  if (staff.value) params.set('staff', staff.value)
  if (after) params.set('from', String(midnight(after)))
  if (before) params.set('until', String(midnight(before) + day))
  return 'attendance/history?' + params
})
const { data, loading, failed, load } = useQuery<AttendanceHistory>(
  () => path.value,
  () => a.stamp('attendance'),
  160,
)
useResultArea('resultArea', () => loading.value)
watch(data, (d) => {
  if (d) {
    total.value = d.total
    pendingReviews.value = d.pendingReviews
    page.value = Math.min(page.value, Math.max(1, Math.ceil(d.total / attendancePageSize)))
  }
})
function duration(ms: number) {
  if (ms > 0 && ms < minute) return '<1 分'
  const m = Math.floor(ms / minute)
  return m < 60 ? m + ' 分' : Math.floor(m / 60) + ' 时 ' + (m % 60) + ' 分'
}
const status = (s: AttendanceShift) => s.reason || (s.resting ? '休息' : '在岗')
const shifts = computed(() => data.value?.shifts.map((s) => ({ ...s, ...shiftTimes(s, a.now) })) ?? [])
const selected = computed(() => data.value?.shifts.find((s) => s.id === reviewId.value))
const arriving = (s: AttendanceShift) =>
  s.resumed ? '恢复上班' : s.isLate ? '迟到' : s.plannedStart && s.started < s.plannedStart ? '提前' : ''
const plan = (s: AttendanceShift) =>
  s.plannedStart
    ? traceTime(s.plannedStart).slice(11, 16) + ' – ' + traceTime(s.planned).slice(11, 16)
    : (s.scheduleKind ? '加班至 ' : '计划至 ') + traceTime(s.untilAt).slice(11, 16)
const labels = computed(() =>
  changes.value
    ? ['员工 / 工号', '工作岗位', '变更事项', '生效班段', '变更时间', '操作人']
    : [
        '员工 / 工号',
        '工作岗位',
        '班次 / 计划',
        '实际上班',
        '实际下班',
        pendingOnly.value ? '事由 / 原因' : '净工时 / 休息',
        '状态 / 审核',
      ],
)
</script>
<template>
  <section class="content paged archive">
    <div class="section-head">
      <PageTitle section="Attendance">考勤档案</PageTitle>
      <Button outlined severity="secondary" size="small" @click="back"
        ><Users v-if="admin" /><ClipboardList v-else />{{ admin ? '人员调度' : '我的任务' }}</Button
      >
    </div>
    <div v-if="admin" class="tabs" v-indicator>
      <button
        v-for="label in tabs"
        :key="label"
        :aria-pressed="title === label"
        :class="{ active: title === label }"
        @click="switchTab(label)"
      >
        {{ label }}
        <span
          v-if="label === '下班待审' && pendingReviews"
          class="review-count"
          :title="staff ? '该员工全部待审记录' : '全馆全部待审记录'"
          >{{ pendingReviews }}</span
        >
      </button>
    </div>
    <section class="ledger" :aria-label="title">
      <div class="panel ledger-filters">
        <div v-if="admin" class="ledger-search">
          <Search /><InputText
            type="search"
            v-model="filters.q"
            maxlength="100"
            aria-label="搜索员工"
            placeholder="搜索员工姓名或工号"
          />
        </div>
        <Select
          v-model="filters.post"
          placeholder="全部岗位"
          :options="posts"
          option-label="label"
          option-value="value"
          aria-label="工作岗位"
        />
        <Select
          v-model="filters.kind"
          :placeholder="kinds[0].label"
          :options="kinds"
          option-label="label"
          option-value="value"
          :aria-label="changes ? '变更类型' : '班次类型'"
          :class="{ collapsed: !expanded }"
        />
        <Select
          v-if="!changes"
          v-model="filters.state"
          :placeholder="pendingOnly ? '全部事由' : '全部状态'"
          :options="pendingOnly ? reasons : states"
          option-label="label"
          option-value="value"
          :aria-label="pendingOnly ? '审核事由' : '考勤状态'"
          :class="{ collapsed: !expanded }"
        />
        <Button
          class="more-ledger"
          size="small"
          outlined
          :aria-expanded="expanded"
          @click="expanded = !expanded"
          ><SlidersHorizontal />筛选{{ more ? ' ' + more : '' }}</Button
        >
        <div class="date-line" :class="{ collapsed: !expanded }">
          <span class="date-name">{{ changes ? '变更日期' : '上班日期' }}</span>
          <LedgerDates v-model:after="filters.after" v-model:before="filters.before" />
          <Button text size="small" severity="secondary" @click="reset"><RotateCcw />重置</Button>
        </div>
      </div>
      <div v-if="staff" class="linked">
        <span>工号 · {{ staff }}</span
        ><button class="plain" @click="router.replace(a.link('attendance'))"><X />解除人员筛选</button>
      </div>
      <div class="ledger-summary">
        <div>
          <strong>{{ data ? data.total.toLocaleString() + ' 条' + title : title }}</strong><small
            >{{ changes ? '按变更日' : '按上班日' }} · 北京时间</small
          >
        </div>
        <span
          ><ArrowDownUp /><Select
            v-model="filters.order"
            :options="order"
            option-label="label"
            option-value="value"
            aria-label="时间排序"
        /></span>
        <ExportCsv :source="path" :file="'考勤档案-' + title" :disabled="!data?.total || failed" />
      </div>
      <div ref="resultArea" class="ledger-body" :aria-busy="loading">
        <p v-if="invalid" class="note warn">开始日期不能晚于结束日期。</p>
        <RequestState v-else-if="!data" :label="title" :failed="failed" @retry="load" />
        <div v-else-if="!data.total" class="empty">
          <Inbox />暂无匹配的{{ title }}<Button text @click="reset">重置筛选</Button>
        </div>
        <div
          v-else
          class="ledger-table"
          role="table"
          :aria-label="title"
          :class="{ changes, 'pending-only': pendingOnly }"
        >
          <div role="row" class="ledger-row labels">
            <span role="columnheader" v-for="l in labels" :key="l">{{ l }}</span>
          </div>
          <template v-if="changes">
            <div class="ledger-row ledger-entry" role="row" v-for="s in data.changes" :key="s.id">
              <span role="cell" class="who"
                ><button
                  v-if="admin && s.userId && !staff"
                  type="button"
                  class="person-link"
                  :title="'只查看 ' + s.userId + ' 的记录'"
                  @click="selectStaff(s.userId)"
                >
                  {{ s.staffName || s.userId }}</button
                ><strong v-else>{{ s.staffName || (s.userId ? '原员工' : '全馆员工') }}</strong
                ><small>{{ s.userId || '默认排班' }}</small></span
              >
              <span role="cell" class="post"
                ><b>{{ s.userId ? (s.workPost ?? s.currentPost ?? '未设置') : '全馆' }}</b
                ><small v-if="s.userId && !s.workPost">参考现岗</small></span
              >
              <span role="cell" class="kind"
                ><b>{{ s.kind }}</b
                ><small v-if="s.previousPost">原岗 · {{ s.previousPost }}</small></span
              >
              <span role="cell" class="start"
                ><b>{{ clockLabel(s.startMinute) }} – {{ clockLabel(s.endMinute) }}</b>
                <small v-if="s.earlyStartMinute != null && s.lateGraceMinutes != null"
                  >分界 {{ clockLabel(s.earlyStartMinute) }} · 宽限 {{ s.lateGraceMinutes }} 分</small
                ></span
              >
              <span role="cell" class="end"
                ><time>{{ traceTime(s.created) }}</time
                ><small v-if="s.requirePunchScan != null">{{
                  s.requirePunchScan ? '上下班需扫码' : '直接打卡'
                }}</small></span
              >
              <span role="cell" class="actor"
                ><b title="操作人">{{ s.actorName }}</b
                ><small>{{ s.actor }}</small></span
              >
            </div>
          </template>
          <template v-else>
            <div class="ledger-row ledger-entry" role="row" v-for="s in shifts" :key="s.id">
              <span role="cell" class="who"
                ><button
                  v-if="admin && s.userId && !staff"
                  type="button"
                  class="person-link"
                  :title="'只查看 ' + s.userId + ' 的记录'"
                  @click="selectStaff(s.userId)"
                >
                  {{ s.staffName || s.userId }}</button
                ><strong v-else>{{ s.staffName || '原员工' }}</strong
                ><small>{{ s.userId }}</small></span
              >
              <span role="cell" class="post"
                ><b>{{ s.workPost ?? s.currentPost ?? '未设置' }}</b
                ><small v-if="!s.workPost" title="该历史班次未记录岗位，按当前岗位展示和筛选"
                  >参考现岗</small
                ></span
              >
              <span role="cell" class="kind"
                ><b>{{ s.scheduleKind || '历史班次' }}</b
                ><small>{{ plan(s) }}</small></span
              >
              <span role="cell" class="start"
                ><time>{{ traceTime(s.started).slice(0, 10) }}</time
                ><b>{{ traceTime(s.started).slice(11) }}{{ s.inScanned ? ' · 扫码' : '' }}</b>
                <small v-if="arriving(s)" :class="{ 'late-mark': s.isLate }"
                  >{{ arriving(s)
                  }}<template v-if="s.isLate"> · 宽限 {{ s.lateGraceMinutes }} 分</template></small
                ></span
              >
              <span role="cell" class="end"
                ><template v-if="s.ended"
                  ><time>{{ traceTime(s.ended).slice(0, 10) }}</time
                  ><b>{{ traceTime(s.ended).slice(11) }}{{ s.outScanned ? ' · 扫码' : '' }}</b></template
                ><template v-else
                  ><b>未下班</b><small>预计 {{ traceTime(s.untilAt).slice(5, 16) }}</small></template
                ></span
              >
              <span v-if="pendingOnly" role="cell" class="hours review-summary">
                <b
                  >{{ s.reviewKind
                  }}{{ s.reviewKind === '早退' ? ' ' + duration(s.planned - s.ended!) : '' }}</b
                >
                <small :title="s.reviewReason || ''">{{ s.reviewReason }}</small>
              </span>
              <span v-else role="cell" class="hours"
                ><b>{{ duration(s.workMs) }}</b
                ><small>休息 {{ duration(s.restMs) }}</small></span
              >
              <span role="cell" class="result"
                ><button
                  v-if="s.reviewDecision"
                  type="button"
                  class="review-link"
                  :class="{
                    pending: s.reviewDecision === '待审核',
                    unreasonable: s.reviewDecision === '不合理',
                  }"
                  @click="reviewId = s.id"
                >
                  {{
                    admin && s.reviewDecision === '待审核'
                      ? '审核' + s.reviewKind
                      : s.reviewKind + ' · ' + s.reviewDecision
                  }}
                  <ChevronRight /></button
                ><Tag
                  v-else
                  :value="status(s)"
                  :severity="s.ended ? 'secondary' : s.resting ? 'warn' : 'success'"
                /><small v-if="s.stopped || s.untilAt > s.planned">{{
                  [
                    s.stopped ? '暂停 ' + s.stopped + ' 项' : '',
                    s.untilAt > s.planned ? '加班 ' + duration(s.extraMs) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                }}</small></span
              >
            </div>
          </template>
        </div>
      </div>
      <PageBar
        v-if="!failed && !invalid"
        v-model:page="page"
        :rows="attendancePageSize"
        :total="total"
      />
    </section>
    <LeaveReview
      v-if="selected"
      :key="selected.id"
      :record="selected"
      @close="reviewId = ''"
      @refresh="load"
    />
  </section>
</template>
<style scoped src="../trace/ledger.css"></style>
<style scoped>
.archive .section-head {
  gap: 8px;
}
.content.archive {
  gap: 14px;
}
.archive .ledger-row .post {
  overflow-wrap: anywhere;
}
.ledger-row {
  display: grid;
  align-items: center;
  grid-template-columns: 1.2fr 0.9fr 1.15fr 1.15fr 1.15fr 1fr 1.25fr;
  gap: 10px;
  padding: 9px 15px;
  font-size: 13px;
}
.changes .ledger-row {
  grid-template-columns: 1.1fr 1fr 1.25fr 1.3fr 1.65fr 1fr;
}
.ledger-entry {
  min-height: 54px;
  padding-block: 6px;
}
.ledger-entry .who .person-link {
  font-weight: 650;
  font-size: 14px;
  background: none;
  border: 0;
  color: var(--ink);
  padding: 0;
  text-align: left;
}
.person-link:hover,
.person-link:focus-visible {
  color: var(--primary) !important;
  text-decoration: underline;
}
.ledger-entry > .end {
  justify-content: flex-start;
  text-align: left;
}
.ledger-entry > .start,
.ledger-entry > .end {
  font-variant-numeric: tabular-nums;
}
.archive .ledger {
  gap: 10px;
}
.archive .ledger .ledger-filters {
  padding: 12px 14px;
  gap: 8px;
}
.archive .ledger-summary {
  min-height: 34px;
}

.ledger-entry .post small {
  color: var(--muted);
}
.ledger-entry .result small {
  white-space: normal;
}
.ledger-entry .late-mark {
  color: #b45309;
  font-weight: 650;
}
.review-count {
  font-variant-numeric: tabular-nums;
  color: #92400e;
  background: #fff0cf;
  padding: 1px 5px;
  font-size: 12px;
}
.review-link {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 5px 1px;
  color: #08735c;
  font-size: 13px;
  font-weight: 600;
  border: 0;
  background: none;
}
.review-link.pending {
  color: var(--primary);
}
.review-link.unreasonable {
  color: #b91c1c;
}
.review-link:is(:hover, :focus-visible) {
  text-decoration: underline;
}
.review-link svg {
  width: 14px;
  height: 14px;
}
.ledger-entry b {
  font-weight: 550;
}
.ledger-entry time {
  color: var(--muted);
  font-size: 12px;
}
.changes time {
  color: var(--ink);
  font-size: 13px;
}
@container ledger (max-width:835px) {
  .labels {
    display: none;
  }
  .ledger-entry,
  .changes .ledger-entry {
    grid-template-columns: 1fr 1fr auto;
    grid-template-areas: 'who post result' 'start end hours' 'kind kind hours';
    padding: 10px 12px;
    gap: 6px;
  }
  .changes .ledger-entry {
    grid-template-areas: 'who post actor' 'kind start end';
  }
  .ledger-entry > span {
    flex-direction: row;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .ledger-entry > span.result,
  .ledger-entry > span.hours,
  .ledger-entry > span.actor {
    align-items: flex-end;
    flex-direction: column;
    gap: 2px;
  }
  .who {
    grid-area: who;
  }
  .post {
    grid-area: post;
  }
  .kind {
    grid-area: kind;
    color: var(--muted);
    font-size: 12px;
  }
  .actor {
    grid-area: actor;
  }
  .start {
    grid-area: start;
  }
  .end {
    grid-area: end;
  }
  .hours {
    grid-area: hours;
  }
  .result {
    grid-area: result;
  }
  .ledger-table:not(.changes) .start::before {
    content: '上班';
  }
  .ledger-table:not(.changes) .end::before {
    content: '下班';
  }
}
@container ledger (max-width:620px) {
  .ledger-entry,
  .changes .ledger-entry {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'who result' 'post result' 'start start' 'end end' 'kind hours';
    gap: 3px;
    font-size: 12px;
  }
  .changes .ledger-entry {
    grid-template-areas: 'who actor' 'post actor' 'kind start' 'end end';
  }
  .ledger-entry > span.hours {
    flex-direction: row;
    gap: 4px;
  }
  .ledger-entry > .end {
    justify-content: flex-start;
  }
  .ledger-entry > .start,
  .ledger-entry > .end {
    gap: 9px;
  }
  .ledger-entry > .kind {
    gap: 4px;
  }
  .archive .ledger .ledger-filters {
    padding: 9px 10px;
    gap: 6px;
  }
  .archive .ledger {
    gap: 6px;
  }
  .hours::before {
    content: '净工时';
  }
  .review-summary::before {
    content: '事由';
  }
  .ledger-entry .review-summary small {
    display: none;
  }
  .result {
    max-width: 116px;
    justify-self: end;
  }
  .ledger-row .actor {
    justify-self: end;
  }
  .ledger-summary > div small {
    display: none;
  }
  .ledger-summary :deep(.p-select-label) {
    font-size: 12px;
  }
  .ledger-summary > span {
    max-width: 102px;
  }
  .ledger-summary .csv-action {
    padding: 7px;
  }
}
@media (max-width: 700px) {
  .content.archive {
    gap: 10px;
    padding-block: 12px;
  }
  .archive h1 {
    font-size: 19px;
  }
  .archive .tabs {
    display: flex;
  }
  .archive .tabs button {
    flex: 1;
    min-width: 0;
    padding-inline: 3px;
    font-size: 13px;
    gap: 4px;
  }
  .archive .tabs button::after {
    display: none;
  }
  .archive .tabs {
    gap: 2px;
  }
}
</style>
