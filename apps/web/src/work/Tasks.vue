<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import CompactToggle from '../components/CompactToggle.vue'
import PageTitle from '../components/PageTitle.vue'
import { vIndicator } from '../endfield/indicator'
import { computed, ref, watch, reactive, nextTick } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import {
  ClipboardList,
  Plus,
  MapPin,
  ChevronRight,
  Clock3,
  Undo2,
  Play,
  Pause,
  Route,
  UserRound,
  Search,
  ListFilter,
  Flag,
  Check,
  BookOpen,
} from 'lucide-vue-next'
import {
  useApp,
  formatTime,
  nameOf,
  transitions,
  places,
  minute,
  day,
  skillFor,
  taskKinds,
  taskOrders,
  taskPageSize,
} from '../store'
import AttendancePanel from './AttendancePanel.vue'
import { useWork, stoppedByShift } from './data'
import type { Job } from './data'
import Report from '../map/Report.vue'
import Photos from './Photos.vue'
import PageBar from '../components/PageBar.vue'
import TaskCreate from './TaskCreate.vue'
import TaskHistory from './TaskHistory.vue'
import RequestState from '../components/RequestState.vue'
import ResultView from '../components/ResultView.vue'
import { useListView, useResultArea } from '../components/resultView'
import { useQuery } from '../components/useQuery'
const a = useApp(),
  r = useRoute(),
  router = useRouter(),
  admin = computed(() => a.role === 'admin')
type TaskDraft = {
  owner: string
  role: string
  tab: string
  q: string
  origin: string
  kind: string
  after: string
  before: string
  order: string
  page: number
  current: string
  list: boolean
  scroll: number
  detailScroll: number
  attendanceOpen: boolean
  filtersOpen: boolean
}
const saved: TaskDraft | undefined = history.state?.taskDraft
const draft = saved && saved.owner === a.user?.id && saved.role === a.role ? saved : undefined
const restoring = ref(!!draft)
const attendanceOpen = ref(draft?.attendanceOpen ?? false)
const filtersOpen = ref(draft?.filtersOpen ?? false)
const tabs = ['进行中', '待接收', '等待转派', '等待协助', '已完成', '全部']
const fromStats = a.role === 'admin' && r.query.from === 'stats'
const fromLedger = ['supplies', 'trace', 'books'].includes(String(r.query.from))
let openReportTask = (fromStats || fromLedger) && typeof r.query.id === 'string' && !draft
const tab = ref(draft?.tab ?? (openReportTask && fromStats ? '已完成' : r.query.id ? '全部' : '进行中'))
function returnToStats() {
  if (history.state?.back?.split('?')[0] === a.link('stats').path) router.back()
  else void router.replace(a.link('stats'))
}
const completed = computed(() => tab.value === '已完成')
const jobs = ref<HTMLElement>()
const retainedScroll = ref(0)
function chooseTab(next: string) {
  if (next === tab.value) return
  // A short or empty list must not clamp the page's scroll position and move
  // the controls out from under the pointer, especially below staff attendance.
  retainedScroll.value = jobs.value?.closest('.page')?.scrollTop ?? 0
  tab.value = next
}
const historyList = useListView('history')
if (draft) historyList.value = draft.list
function reportDate(value: unknown) {
  return fromStats &&
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value))
    ? value
    : ''
}
const kind = ref(draft?.kind ?? (fromStats ? (taskKinds.find((k) => k === r.query.kind) ?? '') : '')),
  after = ref(draft?.after ?? reportDate(r.query.after)),
  before = ref(draft?.before ?? reportDate(r.query.before)),
  order = ref(draft?.order ?? 'latest')
const historyFilters = computed(
  () => [kind.value, after.value, before.value, order.value !== 'latest'].filter(Boolean).length,
)
const orders = Object.entries(taskOrders).map(([id, label]) => ({ id, label }))
const kinds = ['全部类型', ...taskKinds].map((label, i) => ({ id: i ? label : '', label }))
const invalidRange = computed(
  () => completed.value && !!after.value && !!before.value && after.value > before.value,
)
const q = ref(draft?.q ?? String(r.query.id || r.query.floor || '')),
  targetReport = ref(''),
  showCreate = ref(false),
  current = ref(''),
  operation = ref(''),
  assignee = ref(''),
  handoff = ref(''),
  purpose = ref(''),
  supplyId = ref(''),
  quantity = ref(1),
  actual = ref(1),
  message = ref(''),
  resolved = ref(true)
const byPlace = (id: string) => places.some((p) => p.id === id)
const reportOrigin =
  fromStats && r.query.source === 'human'
    ? '人工业务'
    : fromStats && r.query.source === 'sim'
      ? '仿真业务'
      : '全部来源'
const origin = ref(draft?.origin ?? reportOrigin)
const page = ref(draft?.page ?? 1),
  opened = ref(false)
const rows = computed(() => taskPageSize(tab.value))
const pagingTotal = ref(0)
watch([origin, tab, q, kind, after, before, order], () => {
  page.value = 1
  pagingTotal.value = 0
})
const { info, loading, failed, load, me, name, stock, path } = useWork(
  () => {
    if (invalidRange.value) return ''
    const params = new URLSearchParams({
      state: tab.value,
      page: String(page.value),
      q: q.value.slice(0, 120),
    })
    if (origin.value !== '全部来源') params.set('source', origin.value === '仿真业务' ? 'sim' : 'human')
    if (completed.value) {
      params.set('order', order.value)
      if (kind.value) params.set('kind', kind.value)
      if (after.value) params.set('from', String(Date.parse(after.value + 'T00:00:00+08:00')))
      if (before.value) params.set('until', String(Date.parse(before.value + 'T00:00:00+08:00') + day))
    }
    return params.toString()
  },
  undefined,
  () => (opened.value ? current.value : restoring.value ? draft!.current : ''),
)
// The server counts these two queues before applying state, paging and
// history filters. Only keep their values while the search and source match.
type QueueCounts = { query: string; source: string; waiting: number; transfers: number }
const queues = computed<QueueCounts | undefined>((previous) => {
  if (failed.value || invalidRange.value) return
  const query = q.value
  const source = origin.value
  if (loading.value)
    return previous?.query === query && previous.source === source ? previous : undefined
  return { query, source, waiting: info.value.waiting, transfers: info.value.transfers }
})
function resetHistory() {
  kind.value = after.value = before.value = q.value = ''
  order.value = 'latest'
  origin.value = '全部来源'
}
useResultArea('results', () => loading.value)
function flip(n: number) {
  if (!loading.value) pagingTotal.value = info.value.total
  page.value = n
}
const tasks = computed(() => info.value.tasks)
const workersFor = (kind: string) =>
  info.value.workers.filter((w) => !w.bot && w.skills.split(',').includes(skillFor(kind)))
const task = computed(
  () =>
    tasks.value.find((t) => t.id === current.value) ??
    (info.value.focused?.id === current.value ? info.value.focused : undefined),
)
const alternatives = computed(() => {
  const t = task.value
  if (!t) return []
  return workersFor(t.kind)
    .filter((w) => w.id !== t.assignee)
    .map((w) => ({
      ...w,
      label: w.name + ' · ' + w.duty + ' · 未完成 ' + w.pending + ' 项',
    }))
})
const selectedVersion = ref(0)
const changed = computed(() => task.value && task.value.version !== selectedVersion.value)
const activeTask = computed(() => tasks.value.find((t) => t.status === '执行中'))
const canWork = computed(() => me.value && !['休息', '下班'].includes(me.value.duty))
const canUndo = (t: Job) =>
  canWork.value &&
  !stoppedByShift(t) &&
  t.lastActor === a.user?.id &&
  t.lastAction !== '撤回备品' &&
  t.lastTime &&
  a.now - t.lastTime <= 30 * minute
const main = (t: Job) =>
  (
    ({ 待接收: '接收', 待执行: '开始', 执行中: '完成', 已暂停: '继续', 等待协助: '继续' }) as Record<
      string,
      string
    >
  )[t.status]
const taskClaims = computed(() => info.value.claims.filter((c) => c.taskId === current.value))
const supplyOptions = computed(() =>
  info.value.stocks.map((s) => ({ label: s.name + ' · 可用 ' + s.qty, value: s.id })),
)
const selectedStock = computed(() => info.value.stocks.find((s) => s.id === supplyId.value))
const previous = ref<Job>()
const drafts = reactive<Record<string, string>>({})
function view(t: Job, op = '') {
  current.value = t.id
  operation.value = op
  selectedVersion.value = t.version
  actual.value = t.actual ?? t.planned
  handoff.value = ''
  message.value = drafts[t.id] ?? (t.report || t.detail + ' · 已处理')
  resolved.value = true
  quantity.value = 1
  purpose.value = ''
  supplyId.value = ''
  assignee.value = ''
  opened.value = true
}
watch(message, (v) => {
  if (current.value) drafts[current.value] = v
})
function hide() {
  opened.value = false
  operation.value = ''
}
watch(
  () => r.query.target,
  (v) => {
    if (v && admin.value) {
      showCreate.value = true
    }
  },
  { immediate: true },
)
watch(
  () => r.query.id,
  (id) => {
    if (id && a.page === 'tasks') {
      tab.value = '全部'
      q.value = String(id)
    }
  },
)
onBeforeRouteLeave((to) => {
  if (to.meta.page === 'attendance') saveTaskContext()
})
function saveTaskContext() {
  const taskDraft: TaskDraft = {
    owner: a.user!.id,
    role: a.role,
    tab: tab.value,
    origin: origin.value,
    q: q.value,
    kind: kind.value,
    after: after.value,
    before: before.value,
    order: order.value,
    page: page.value,
    current: opened.value ? current.value : '',
    list: historyList.value,
    attendanceOpen: attendanceOpen.value,
    filtersOpen: filtersOpen.value,
    scroll: document.querySelector('.page')?.scrollTop ?? 0,
    detailScroll: document.querySelector('.work-dialog .p-dialog-content')?.scrollTop ?? 0,
  }
  history.replaceState({ ...history.state, taskDraft }, '')
}
function locateTask(id: string) {
  saveTaskContext()
  void a.locate(id, true)
}
function taskCreated() {
  tab.value = '进行中'
  origin.value = '全部来源'
  q.value = ''
  page.value = 1
}
function closeNew() {
  showCreate.value = false
  if (r.query.target) void router.replace(a.link('tasks'))
}
async function run(t: Job, action: string, fromForm = false) {
  if (!action) return
  if (['完成', '申请备品', '申请协助', '申请转派'].includes(action) && !fromForm) {
    view(t, action)
    return
  }
  const before = t.version
  const data = {
    id: t.id,
    version: before,
    action,
    ...(action === '完成'
      ? { actual: actual.value, report: message.value, resolved: resolved.value }
      : {}),
    ...(action === '申请转派' ? { report: handoff.value.trim() } : {}),
    ...(action === '申请协助' ? { report: message.value } : {}),
    ...(action === '申请备品'
      ? { supplyId: supplyId.value, qty: quantity.value, report: purpose.value.trim() }
      : {}),
  }
  if (await a.act('operate', data, action === '完成' ? '任务结果已保存' : '已' + action)) {
    previous.value = {
      ...t,
      version: before + 1,
      lastAction: action,
      lastTime: Date.now(),
      lastActor: a.user!.id,
    }
    hide()
  }
}
async function rollback(t: Job) {
  if (await a.act('undo', { id: t.id, version: t.version }, '已撤回，报告和照片保留')) {
    previous.value = undefined
    hide()
  }
}
async function assign(t: Job, cancel = false) {
  if (
    await a.act(
      'assign',
      { id: t.id, version: t.version, to: cancel ? undefined : assignee.value },
      cancel ? '任务已取消' : '已重新分配任务',
    )
  )
    hide()
}
watch(
  [loading, failed, () => info.value.total],
  async ([busy, error, total]) => {
    if (busy || error || invalidRange.value) return
    const last = Math.max(1, Math.ceil(total / rows.value))
    if (page.value > last) {
      page.value = last
      return
    }
    if (openReportTask) {
      openReportTask = false
      const linked = tasks.value.find((t) => t.id === r.query.id)
      if (linked) view(linked)
    }
    if (draft && restoring.value) {
      restoring.value = false
      const selected = tasks.value.find((t) => t.id === draft.current) ?? info.value.focused
      if (selected) view(selected)
      else if (draft.current) a.say('该任务已移交或无法查看', true)
      await nextTick()
      document.querySelector('.page')?.scrollTo(0, draft.scroll)
    }
  },
  { flush: 'post' },
)
const recent = computed(() => {
  const t = previous.value
  if (!t || !canUndo(t)) return
  const now = tasks.value.find((v) => v.id === t.id)
  return now && now.version > t.version ? undefined : t
})
function operationText(t: Job) {
  if (t.kind === '下架入库') return '实际入库册数'
  return t.kind === '补货' || t.kind === '上架'
    ? '实际上架册数'
    : t.kind === '盘点'
      ? '实际盘点数量'
      : t.kind === '迁移'
        ? '目标分配容量'
        : '实际完成数量'
}
type Details = {
  flow?: { stage: string; depot: string; shelf: string }
  shipments: { location: string; qty: number }[]
  history: {
    actor: string
    actorName: string
    action: string
    created: number
    version: number
    undone: number
    handoff?: string
  }[]
  photos: { id: string }[]
}
const {
  data: details,
  path: detailsPath,
  failed: detailsFailed,
  load: reloadDetails,
} = useQuery<Details>(
  () => (opened.value && task.value ? 'details?id=' + encodeURIComponent(task.value.id) : ''),
  () => task.value?.version ?? 0,
)
let scrollDetail = draft?.detailScroll ?? 0
function restoreDetail() {
  if (scrollDetail && details.value) {
    const content = document.querySelector('.work-dialog .p-dialog-content')
    if (content) {
      content.scrollTop = scrollDetail
      scrollDetail = 0
    }
  }
}
watch(details, restoreDetail, { flush: 'post' })
watch(opened, (open) => {
  if (!open) {
    scrollDetail = 0
    if (history.state?.taskDraft) history.replaceState({ ...history.state, taskDraft: null }, '')
  }
})
</script>
<template>
  <section
    ref="jobs"
    class="content jobs paged"
    :style="{ minHeight: retainedScroll ? 'calc(100% + ' + retainedScroll + 'px)' : undefined }"
  >
    <div class="section-head">
      <div>
        <div class="actions">
          <PageTitle section="Work orders">{{ admin ? '后勤任务' : '我的任务' }}</PageTitle>
          <Button v-if="fromStats" text size="small" @click="returnToStats">返回统计</Button>
        </div>
        <p>{{ admin ? '管理全馆派单、转派与执行记录。' : '按优先级与更新时间查看待办。' }}</p>
      </div>
      <Button v-if="admin" @click="showCreate = true"><Plus />新建任务</Button>
      <div v-else-if="me" class="row gap6">
        <Tag :value="me.duty" />
        <CompactToggle v-model="attendanceOpen" aria-controls="my-attendance">考勤打卡</CompactToggle>
      </div>
    </div>
    <AttendancePanel
      v-if="!admin && me"
      id="my-attendance"
      :class="{ 'compact-hidden': !attendanceOpen }"
      :workers="info.workers"
      :me="me"
      @changed="load"
    />
    <div v-if="!admin && me" class="between wrap workload">
      <b>未完成 {{ me.pending }} 项 · 执行中 {{ me.active }} 项</b>
      <small :class="{ 'compact-hidden': !attendanceOpen }"
        >{{
          ['休息', '下班'].includes(me.duty)
            ? '已停止自动接单，原任务保留。'
            : '可以接收多项任务，同一时间执行一项。'
        }}临时无法处理时可在详情申请转派。</small
      >
    </div>
    <div class="row job-search">
      <div class="search grow">
        <Search /><InputText
          v-model="q"
          type="search"
          maxlength="120"
          placeholder="任务、位置、负责人或报告"
          title="搜索任务、位置编号、负责人或报告"
          aria-label="任务搜索"
        />
      </div>
      <Select
        v-model="origin"
        :options="['全部来源', '人工业务', '仿真业务']"
        aria-label="任务来源"
        class="source-filter"
        :class="{ filtered: origin !== '全部来源' }"
        :title="'任务来源 · ' + origin"
        :overlay-style="{ width: '124px' }"
      >
        <template #value>
          <span class="source-label">{{ origin }}</span>
          <span class="source-short"><ListFilter aria-hidden="true" />{{ origin.slice(0, 2) }}</span>
        </template>
      </Select>
      <ExportCsv
        :file="(admin ? '后勤任务-' : '我的任务-') + tab"
        :source="path"
        :disabled="!info.total || failed || loading"
      />
    </div>
    <div v-indicator class="tabs task-tabs" role="group" aria-label="任务状态">
      <button
        v-for="t in tabs"
        :key="t"
        type="button"
        :aria-pressed="tab === t"
        :class="{ active: tab === t }"
        @click="chooseTab(t)"
      >
        {{ t }}
        <span v-if="t === '待接收' && queues" class="queue-count" :title="String(queues.waiting)">{{
          queues.waiting > 99 ? '99+' : queues.waiting
        }}</span>
        <span
          v-if="t === '等待转派' && queues?.transfers"
          class="queue-count"
          :title="String(queues.transfers)"
          >{{ queues.transfers > 99 ? '99+' : queues.transfers }}</span
        >
      </button>
    </div>
    <div v-if="recent" class="note between wrap undo-banner">
      <span>{{ recent.target }} · 已{{ recent.lastAction }}</span>
      <Button size="small" text :disabled="a.pending" @click="rollback(recent)"><Undo2 />撤回</Button>
    </div>
    <p v-if="!admin && activeTask" class="muted">
      当前正在处理 {{ activeTask.target }} 的{{ activeTask.kind }}任务。
    </p>
    <div v-if="completed" class="history-tools" :class="{ 'show-filters': filtersOpen }">
      <Select
        v-model="kind"
        placeholder="全部类型"
        :options="kinds"
        option-label="label"
        option-value="id"
        aria-label="任务类型"
      />
      <div class="date-pair">
        <label
          ><span class="date-label">完成日期<span class="mobile-zone"> · 北京时间</span></span
          ><input v-model="after" aria-label="完成起日" type="date" min="1970-01-02" max="9999-12-31"
        /></label>
        <span>至</span>
        <input v-model="before" aria-label="完成止日" type="date" min="1970-01-02" max="9999-12-31" />
      </div>
      <Select
        v-model="order"
        :options="orders"
        option-label="label"
        option-value="id"
        aria-label="任务排序"
      />
      <div class="history-options row">
        <CompactToggle v-model="filtersOpen"
          >筛选排序{{ historyFilters ? ' · ' + historyFilters : '' }}</CompactToggle
        >
        <Button class="reset-history" text size="small" @click="resetHistory">重置</Button>
        <small class="history-count"
          ><template v-if="!loading && !failed && !invalidRange"
            >{{ info.total.toLocaleString() }} 条<span class="desktop-zone"> · 北京时间</span></template
          ></small
        >
        <ResultView v-model="historyList" />
      </div>
    </div>
    <div ref="results" class="task-results" :aria-busy="loading">
      <div v-if="invalidRange" class="note warn" role="alert">完成起日不能晚于止日。</div>
      <RequestState v-else-if="loading || failed" label="任务列表" :failed="failed" @retry="load" />
      <div v-else-if="!tasks.length" class="empty">
        <ClipboardList />此处暂无任务<Button v-if="q || completed" text @click="resetHistory"
          >清除筛选</Button
        >
      </div>
      <TaskHistory v-else-if="completed && historyList" :jobs="tasks" :name="name" @view="view" />
      <div v-else class="task-grid" :class="{ wide: admin }">
        <article
          v-for="t in tasks"
          :key="t.id"
          class="panel task-card"
          :class="{ running: t.status === '执行中' }"
        >
          <div class="between job-meta">
            <div class="row gap6">
              <Tag
                :value="t.status"
                :severity="
                  t.status === '已完成'
                    ? 'success'
                    : t.status.startsWith('等待')
                      ? 'warn'
                      : t.status === '执行中'
                        ? 'info'
                        : 'secondary'
                "
              />
              <small v-if="t.simulated" class="muted">仿真</small>
              <small v-if="t.priority === 3" class="bad bold">紧急</small
              ><small v-else>{{ t.priority === 2 ? '普通' : '低优先' }}</small>
            </div>
            <small v-if="admin" class="row gap6"><UserRound />{{ name(t.assignee) }}</small>
            <small v-else-if="!completed">{{ formatTime(t.changed) }}</small>
            <small v-else>{{ name(t.assignee) }}</small>
          </div>
          <button class="job-title" @click="view(t)">
            <div class="grow">
              <h3>{{ t.kind }} · {{ t.target }}</h3>
              <p>{{ t.detail }}</p>
              <p v-if="stoppedByShift(t)" class="warning">因{{ stoppedByShift(t) }}暂停 · 进度已保留</p>
              <p v-if="t.handoff" class="warning">转派原因 · {{ t.handoff }}</p>
            </div>
            <ChevronRight />
          </button>
          <div class="row wrap muted task-loc">
            <MapPin /><span class="grow location-name" :title="nameOf(t.target)">{{
              nameOf(t.target)
            }}</span
            ><Clock3 /><span
              :class="{ bad: a.now > t.due && !['已完成', '已取消'].includes(t.status) }"
              >{{
                t.status === '已完成'
                  ? '完成 ' + formatTime(t.completedAt ?? t.changed)
                  : '截止 ' + formatTime(t.due)
              }}</span
            >
          </div>
          <div class="actions job-actions">
            <Button v-if="!admin && main(t)" :disabled="a.pending || !canWork" @click="run(t, main(t))"
              ><Play v-if="['开始', '继续'].includes(main(t))" /><Check v-else />{{ main(t) }}</Button
            >
            <Button
              v-if="!admin && t.status === '执行中'"
              outlined
              severity="secondary"
              :disabled="a.pending"
              @click="run(t, '暂停')"
              ><Pause />暂停</Button
            >
            <Button v-if="!admin && canUndo(t)" text :disabled="a.pending" @click="rollback(t)"
              ><Undo2 />撤回</Button
            >
            <span class="grow"></span
            ><Button outlined severity="secondary" class="view-job" @click="view(t)">
              {{ ['已完成', '已取消'].includes(t.status) ? '查看详情' : admin ? '查看与调度' : '详情' }}
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </article>
      </div>
      <PageBar
        v-if="!failed && !invalidRange"
        :page="page"
        :rows="rows"
        :total="loading ? pagingTotal : info.total"
        @update:page="flip"
      />
    </div>
  </section>
  <TaskCreate
    v-if="showCreate && admin"
    :target="String(r.query.target || '')"
    @close="closeNew"
    @created="taskCreated"
  />
  <Dialog
    v-model:visible="opened"
    modal
    :header="operation || '任务详情'"
    class="work-dialog"
    @show="restoreDetail"
  >
    <RequestState v-if="!task && (loading || failed)" label="任务详情" :failed="failed" @retry="load" />
    <p v-else-if="!task" class="note warn">此任务已移交或无法查看。</p>
    <div v-else class="form">
      <div class="between">
        <h2>{{ task.kind }} · {{ task.target }}</h2>
        <Tag :value="task.status" />
      </div>
      <p>{{ task.detail }}</p>
      <div v-if="details?.flow" class="note row wrap gap6">
        <b>{{ details.flow.stage }} · {{ task.planned }} 册</b>
        <Button
          size="small"
          text
          @click="locateTask(task.kind === '下架入库' ? details.flow.shelf : details.flow.depot)"
          >取书处 {{ task.kind === '下架入库' ? details.flow.shelf : details.flow.depot }}</Button
        >
        <Button
          size="small"
          text
          @click="locateTask(task.kind === '下架入库' ? details.flow.depot : details.flow.shelf)"
          >送达处 {{ task.kind === '下架入库' ? details.flow.depot : details.flow.shelf }}</Button
        >
      </div>
      <div v-if="stoppedByShift(task)" class="note warn">
        此任务因{{
          stoppedByShift(task)
        }}自动暂停。原报告和备品保留，可由原负责人返岗后继续或由主管转派。
      </div>
      <div v-if="changed" class="note warn between">
        任务已更新，请重新查看。<Button text @click="view(task)">刷新</Button>
      </div>
      <template v-else-if="operation === '申请转派'">
        <p class="note">
          提交后停止执行并通知主管。主管转派前，任务仍由你负责。原工作报告和照片都会保留。
        </p>
        <p v-if="taskClaims.some((c) => c.status === '已领用')" class="warning">
          已领用的备品需要先归还，主管才能转派。
        </p>
        <label
          >转派原因及交接说明<Textarea
            v-model="handoff"
            maxlength="450"
            rows="4"
            placeholder="说明无法继续的原因、进度和待处理事项"
        /></label>
        <Button :disabled="!handoff.trim()" :loading="a.pending" @click="run(task, '申请转派', true)"
          >提交转派申请</Button
        >
      </template>
      <template v-else-if="operation === '完成' || operation === '申请协助'">
        <label v-if="operation === '完成'"
          >{{ operationText(task) }}（计划 {{ task.planned }}）<InputNumber
            v-model="actual"
            show-buttons
            :min="details?.flow ? task.planned : 0"
            :readonly="!!details?.flow"
            :max="task.kind === '盘点' ? 5000 : task.planned"
            :allow-empty="false"
        /></label>
        <div
          v-if="operation === '完成' && actual < task.planned && ['上架', '补货'].includes(task.kind)"
          class="note"
        >
          按实际 {{ actual }} 册上架，剩余
          {{ task.planned - actual }} 册留在内部书库。请在报告中说明数量差异。
        </div>
        <label v-if="operation === '完成' && task.issueId" class="inline"
          ><ToggleSwitch v-model="resolved" />问题已解决</label
        >
        <div v-if="!resolved" class="note warn">问题将保留，任务进入等待协助，相关服务保持异常。</div>
        <label
          >{{ operation === '申请协助' ? '所需协助或异常情况' : '工作报告'
          }}<Textarea
            v-model="message"
            maxlength="1100"
            rows="4"
            placeholder="原因、处理方式、实际结果与异常情况"
        /></label>
        <RequestState v-if="!details" label="工作照片" :failed="detailsFailed" @retry="reloadDetails" />
        <Photos v-else :id="task.id" :files="details.photos" @uploaded="reloadDetails" />
        <div
          v-if="operation === '完成' && taskClaims.some((c) => c.status === '已领用')"
          class="note warn stack gap6"
        >
          <b>结单时将确认以下消耗，未使用的请先退库</b>
          <RouterLink
            v-for="c in taskClaims.filter((c) => c.status === '已领用')"
            :key="c.id"
            :to="a.link('supplies', { tab: 'claims', id: c.id })"
            >{{ stock(c.supplyId) }} × {{ c.qty - c.returnedQty }} · 核对与退库</RouterLink
          >
        </div>
        <Button :disabled="!message.trim()" :loading="a.pending" @click="run(task, operation, true)">{{
          operation === '完成' ? '提交实际结果' : '通知主管并等待协助'
        }}</Button>
      </template>
      <template v-else-if="operation === '申请备品'">
        <label
          >备品种类<Select
            v-model="supplyId"
            :options="supplyOptions"
            option-label="label"
            option-value="value"
            placeholder="选择备品"
        /></label>
        <label
          >数量<InputNumber v-model="quantity" show-buttons :min="1" :max="200" :allow-empty="false"
        /></label>
        <label
          >用途（选填，留空沿用任务说明）<Textarea
            v-model="purpose"
            maxlength="300"
            rows="2"
            placeholder="说明故障部位及预计用量"
        /></label>
        <small v-if="selectedStock && quantity > selectedStock.qty" class="warning"
          >当前库存不足，主管补充后可发放。</small
        >
        <Button :disabled="!supplyId" :loading="a.pending" @click="run(task, '申请备品', true)"
          >提交备品申请</Button
        >
      </template>
      <template v-else-if="operation === '取消任务'">
        <p class="note warn">
          {{
            task.kind === '下架入库'
              ? '取消撤藏后，副本仍在原书架并恢复正常流通。'
              : '任务将停止执行。上架、补货与取书任务会释放预留副本，待上架副本转回内部书库。'
          }}未消耗的备品会退回仓库。
        </p>
        <Button severity="danger" :loading="a.pending" @click="assign(task, true)">确认取消任务</Button>
      </template>
      <template v-else>
        <div class="stack gap6">
          <small
            >负责人 {{ name(task.assignee) }} · 工作量 {{ task.weight }} 点 · 计划
            {{ task.planned }}</small
          >
          <b v-if="task.status === '已完成'" class="good"
            >完成时间 {{ formatTime(task.completedAt ?? task.changed) }}</b
          >
          <small>创建 {{ formatTime(task.created) }} · 截止时间 {{ formatTime(task.due) }}</small>
          <small v-if="task.copyId">副本 {{ task.copyId }}</small>
          <small>任务编号 {{ task.id }}</small>
          <div
            v-for="lot in details?.flow ? [] : details?.shipments"
            :key="lot.location"
            class="between"
          >
            <span>取书处 {{ lot.location }} · {{ lot.qty }} 册</span>
            <Button size="small" text @click="locateTask(lot.location)">查看路线</Button>
          </div>
        </div>
        <div class="actions">
          <Button v-if="byPlace(task.target)" outlined @click="locateTask(task.target)"
            ><Route />位置与路线</Button
          >
          <Button
            v-if="task.bookId && admin"
            text
            @click="
              router.push(
                a.link('books', details?.flow ? { flow: '1', reference: task.id } : { id: task.bookId }),
              )
            "
            ><BookOpen />相关馆藏</Button
          >
          <Button v-if="!admin" text severity="secondary" @click="targetReport = task.target"
            ><Flag />上报异常</Button
          >
        </div>
        <div v-if="task.handoff" class="note warn">
          <b>等待主管转派</b>
          <p>{{ task.handoff }}</p>
        </div>
        <div v-if="task.report" class="note">
          <b>工作报告 · 实际 {{ task.actual ?? '待填写' }}</b>
          <p>{{ task.report }}</p>
        </div>
        <div v-if="taskClaims.length" class="stack gap6">
          <h3>关联备品</h3>
          <div v-for="claim in taskClaims" :key="claim.id" class="between">
            <span
              >{{ stock(claim.supplyId) }} × {{ claim.qty }} · {{ claim.status
              }}{{ claim.returnedQty ? ' · 退回 ' + claim.returnedQty : '' }}</span
            >
            <RouterLink :to="a.link('supplies', { tab: 'claims', id: claim.id })">{{
              admin && claim.status === '待处理' ? '审批' : '查看'
            }}</RouterLink>
          </div>
        </div>
        <Photos
          v-if="details"
          :id="task.id"
          :files="details.photos"
          @uploaded="reloadDetails"
          :readonly="admin || ['已完成', '已取消'].includes(task.status)"
        />
        <template v-if="admin && !['已完成', '已取消'].includes(task.status)">
          <label
            >分配或转派<Select
              v-model="assignee"
              :options="alternatives"
              option-label="label"
              option-value="id"
              placeholder="选择其他具备相应能力的工作人员"
          /></label>
          <small v-if="!alternatives.length" class="warning"
            >目前没有其他匹配人员。可在人员调度中调整具备该能力的人员，任务会保留。</small
          >
          <div class="actions">
            <Button :disabled="!assignee || a.pending" @click="assign(task)">确认分配</Button>
            <Button v-if="!task.issueId" severity="danger" text @click="operation = '取消任务'"
              >取消任务</Button
            >
          </div>
        </template>
        <div v-if="!admin" class="actions">
          <Button
            v-for="(_, action) in transitions[task.status]"
            :key="action"
            :severity="action === main(task) ? 'primary' : 'secondary'"
            :disabled="a.pending || (!canWork && action !== '申请转派')"
            @click="run(task, String(action))"
            >{{ action }}</Button
          >
          <Button v-if="canUndo(task)" text @click="rollback(task)"
            ><Undo2 />撤回{{ task.lastAction }}</Button
          >
        </div>
        <RequestState v-if="!details" label="执行记录" :failed="detailsFailed" @retry="reloadDetails" />
        <div v-else-if="details.history.length" class="stack gap6">
          <div class="between wrap">
            <h3>执行记录</h3>
            <ExportCsv
              :file="'工单执行记录-' + task.target"
              :source="detailsPath"
              :disabled="detailsFailed"
            />
          </div>
          <small v-for="h in details.history" :key="h.version"
            >{{ formatTime(h.created) }} · {{ h.actorName || name(h.actor) }} · {{ h.action
            }}{{ h.undone ? '（已撤回）' : ''
            }}{{ h.handoff && !h.undone ? ' · ' + h.handoff : '' }}</small
          >
        </div>
      </template>
    </div>
  </Dialog>
  <Report v-model="targetReport" />
</template>
<style scoped>
.jobs {
  overflow-anchor: none;
}
.jobs .task-tabs {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 116px));
  gap: 3px;
}
.jobs .task-tabs button {
  min-width: 0;
  padding-inline: 2px;
  font-variant-numeric: tabular-nums;
}
.queue-count {
  display: inline-block;
  min-width: 1.5em;
  padding: 0 3px;
  line-height: 1.5;
  font-size: 12px;
  margin-left: 4px;
  color: var(--primary);
  background: var(--soft);
  border-radius: 5px;
}
@media (max-width: 700px) {
  .jobs .task-tabs {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .jobs .task-tabs button {
    padding-block: 8px;
    font-size: 13px;
  }
  .jobs .task-tabs button .queue-count {
    font-size: 11px;
    margin-left: 2px;
  }
}
.history-tools,
.date-pair,
.date-pair label {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--muted);
  font-size: 13px;
}
.history-tools {
  flex-wrap: wrap;
}
.date-pair label {
  flex-direction: row;
}
.history-tools > .p-select:first-child {
  min-width: 106px;
}
.date-pair input {
  color: #334155;
  font: inherit;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: white;
  padding: 7px 9px;
  min-width: 0;
  height: 38px;
}
.date-pair input:focus-visible {
  outline: 2px solid var(--primary);
}
.history-options {
  margin-left: auto;
}
.history-count {
  min-width: 10em;
  font-variant-numeric: tabular-nums;
}
.source-short,
.mobile-zone {
  display: none;
}
.job-search input {
  text-overflow: ellipsis;
}
.task-results {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.task-results > :deep(.request-state) {
  position: sticky;
  top: 38%;
}
@media (max-width: 700px) {
  .job-search {
    gap: 6px;
    flex-wrap: nowrap;
  }
  .job-search .source-filter {
    flex: none;
    width: 68px;
    min-height: 40px;
    align-items: center;
  }
  .source-label,
  .source-filter :deep(.p-select-dropdown),
  .desktop-zone {
    display: none;
  }
  .job-search .source-filter :deep(.p-select-label) {
    padding-inline: 4px;
    font-size: 13px;
  }
  .source-short {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
  }
  .source-short svg {
    width: 17px;
    height: 17px;
  }
  .filtered .source-short {
    color: var(--primary);
    font-weight: 650;
  }
  .history-tools {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: 8px;
  }
  .history-tools > .p-select:first-child {
    min-width: 0;
  }
  .history-tools:not(.show-filters) > :not(.history-options),
  .history-tools:not(.show-filters) .reset-history {
    display: none;
  }
  .history-tools.show-filters .history-count {
    display: none;
  }
  .history-tools .reset-history {
    padding-inline: 5px;
  }
  .history-options {
    grid-row: 1;
  }
  .date-pair {
    grid-column: 1/-1;
    order: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    gap: 5px;
  }
  .date-pair label {
    display: contents;
  }
  .date-label {
    grid-column: 1/-1;
    font-size: 12px;
  }
  .mobile-zone {
    display: inline;
  }
  .date-pair input {
    width: 100%;
    padding-inline: 4px;
    font-size: 12px;
  }
  .history-tools :deep(.p-select-label) {
    font-size: 13px;
    padding-inline: 8px;
  }
  .history-options {
    grid-column: 1/-1;
    order: 2;
    width: 100%;
    gap: 6px;
  }
  .history-count {
    min-width: 0;
    white-space: nowrap;
  }
  @media (max-width: 360px) {
    .history-options .compact-toggle {
      padding-inline: 4px;
      font-size: 12px;
      gap: 2px;
    }
  }
  .history-options .result-view {
    margin-left: auto;
  }
}
.workload {
  gap: 6px;
  font-size: 13px;
}
.workload b {
  color: #4338ca;
}
.task-grid {
  display: grid;
  gap: 14px;
}
@media (min-width: 900px) {
  .task-grid:not(.wide) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.task-grid.wide {
  grid-template-columns: repeat(auto-fit, minmax(min(365px, 100%), 1fr));
}
.task-card {
  gap: 13px;
}
.task-card.running {
  border-color: #a5b4fc;
  box-shadow: inset 4px 0 var(--primary);
}
.job-title {
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: left;
  border: 0;
  background: none;
  padding: 0;
  color: var(--muted);
}
.job-title h3 {
  font-size: 1.13rem;
  padding-bottom: 4px;
  overflow-wrap: anywhere;
}
.job-title:hover h3 {
  color: var(--primary);
}
.task-loc {
  gap: 6px;
  padding-bottom: 11px;
  border-bottom: 1px solid var(--line);
  margin-top: auto;
}
.task-loc svg {
  width: 15px;
}
.undo-banner {
  position: sticky;
  top: 6px;
  z-index: 4;
  border: 1px solid #c7d2fe;
  padding: 6px 12px;
  background: #eef2ff;
}
.task-card .p-button {
  padding-inline: 13px;
}
.view-job > svg {
  display: none;
}
.location-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 700px) {
  .jobs .section-head p,
  .job-title > svg,
  .job-actions .grow {
    display: none;
  }
  .workload b {
    font-size: 12px;
  }
  .task-grid {
    gap: 6px;
    grid-template-columns: minmax(0, 1fr);
  }
  .jobs .task-grid.wide {
    grid-template-columns: minmax(0, 1fr);
  }
  .jobs .task-grid .panel.task-card {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px 6px;
    padding: 9px 11px;
  }
  .task-card > * {
    grid-column: 1/-1;
    min-width: 0;
  }
  .job-meta {
    gap: 4px;
    font-size: 13px;
  }
  .job-meta .row {
    gap: 4px;
  }
  .job-meta .p-tag {
    padding: 1px 5px;
    font-size: 11px;
  }
  .job-meta small {
    font-size: 11.5px;
  }
  .job-meta svg,
  .task-loc svg {
    width: 13px;
    height: 13px;
  }
  .job-title h3 {
    padding: 0;
    line-height: 1.4;
    font-size: 14px;
  }
  .job-title p {
    font-size: 12px;
    line-height: 1.5;
  }
  .job-title p:not(.warning) {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .task-card .task-loc {
    padding: 0;
    gap: 4px;
    flex-wrap: nowrap;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    border: none;
  }
  .task-loc > span:last-child {
    white-space: nowrap;
  }
  .task-card .job-actions {
    gap: 5px;
    align-self: center;
  }
  .task-card .job-actions .p-button {
    font-size: 12px;
    min-height: 34px;
    padding: 4px 8px;
    gap: 3px;
  }
  .task-card .job-actions .view-job {
    margin-left: auto;
    color: var(--primary);
    background: transparent;
    box-shadow: none;
    border: 0;
    padding-inline: 3px;
  }
  .view-job > svg {
    display: block;
    width: 13px;
    height: 13px;
  }
  /* When details is the only action, it fits beside the title. Keep
     staff workflow actions together on their own touch-friendly line. */
  .task-card:has(.view-job:only-of-type) .job-title {
    grid-column: 1;
  }
  .job-actions:has(.view-job:only-of-type) {
    grid-area: 2 / 2;
  }
}
</style>
