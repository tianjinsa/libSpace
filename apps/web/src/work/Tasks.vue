<script setup lang="ts">
import { computed, ref, watch, reactive } from 'vue'
import { useRoute, useRouter } from 'vue-router'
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
  Flag,
  Check,
  BookOpen,
} from 'lucide-vue-next'
import { useApp, formatTime, nameOf, transitions, places, minute, skillFor } from '../store'
import AttendancePanel from './AttendancePanel.vue'
import { useWork, stoppedByShift } from './data'
import type { Job } from './data'
import Report from '../map/Report.vue'
import Photos from './Photos.vue'
import Paginator from 'primevue/paginator'
import TaskCreate from './TaskCreate.vue'
const a = useApp(),
  r = useRoute(),
  router = useRouter(),
  admin = computed(() => a.role === 'admin')
const tab = ref('进行中'),
  tabs = ['进行中', '待接收', '等待转派', '等待协助', '已完成', '全部']
const q = ref(String(r.query.floor || '')),
  targetReport = ref(''),
  showCreate = ref(false),
  current = ref(''),
  operation = ref(''),
  assignee = ref(''),
  handoff = ref(''),
  supplyId = ref(''),
  quantity = ref(1),
  actual = ref(1),
  message = ref(''),
  resolved = ref(true)
const byPlace = (id: string) => places.some((p) => p.id === id)
const origin = ref('全部来源')
const page = ref(1),
  opened = ref(false)
watch([origin, tab, q], () => (page.value = 1))
const { info, loading, me, name, stock } = useWork(() => {
  const params = new URLSearchParams({
    state: tab.value,
    page: String(page.value),
    q: q.value.slice(0, 120),
  })
  if (origin.value !== '全部来源') params.set('source', origin.value === '仿真业务' ? 'sim' : 'human')
  if (opened.value && current.value) params.set('focus', current.value)
  return params.toString()
})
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
    if (id) {
      tab.value = '全部'
      q.value = String(id)
    }
  },
  { immediate: true },
)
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
    ...(action === '申请备品' ? { supplyId: supplyId.value, qty: quantity.value } : {}),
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
function scrollToTop() {
  document.querySelector('.page')?.scrollTo(0, 0)
}
watch(
  () => info.value.total,
  (n) => {
    if (!loading.value && n <= (page.value - 1) * 24) page.value = Math.max(1, Math.ceil(n / 24))
  },
)
const recent = computed(() => {
  const t = previous.value
  if (!t || !canUndo(t)) return
  const now = tasks.value.find((v) => v.id === t.id)
  return now && now.version > t.version ? undefined : t
})
function operationText(t: Job) {
  return t.kind === '补货' || t.kind === '上架'
    ? '实际上架册数'
    : t.kind === '盘点'
      ? '实际盘点数量'
      : t.kind === '迁移'
        ? '目标分配容量'
        : '实际完成数量'
}
const shipments = ref<{ location: string; qty: number }[]>([])
const histories = ref<
  { actor: string; action: string; created: number; version: number; undone: number; handoff?: string }[]
>([])
watch(
  () => [opened.value, current.value, task.value?.version],
  async () => {
    if (!opened.value || !task.value) return
    const id = current.value
    histories.value = []
    shipments.value = []
    try {
      const d = await a.api<{ history: typeof histories.value; shipments: typeof shipments.value }>(
        'details?id=' + id,
      )
      if (id === current.value) {
        histories.value = d.history
        shipments.value = d.shipments
      }
    } catch (e) {
      a.error(e)
    }
  },
)
</script>
<template>
  <section class="content jobs" :class="{ narrow: !admin }">
    <div class="section-head">
      <div>
        <h1>{{ admin ? '后勤任务' : '我的任务' }}</h1>
        <p>
          {{
            admin
              ? '管理全馆派单、转派与执行记录。'
              : activeTask
                ? '当前正在处理 ' + activeTask.target + ' 的' + activeTask.kind + '任务。'
                : '按优先级与更新时间查看待办。'
          }}
        </p>
      </div>
      <Button v-if="admin" @click="showCreate = true"><Plus />新建任务</Button>
      <Tag v-else-if="me" :value="me.duty" />
    </div>
    <AttendancePanel v-if="!admin && me" :workers="info.workers" :me="me" />
    <div v-if="!admin && me" class="between wrap workload">
      <b>未完成 {{ me.pending }} 项 · 执行中 {{ me.active }} 项</b>
      <small
        >{{
          ['休息', '下班'].includes(me.duty)
            ? '已停止自动接单，原任务保留。'
            : '可以接收多项任务，同一时间执行一项。'
        }}临时无法处理时可在详情申请转派。</small
      >
    </div>
    <div v-if="recent" class="note between wrap undo-banner">
      <span>{{ recent.target }} · 已{{ recent.lastAction }}</span>
      <Button size="small" text :disabled="a.pending" @click="rollback(recent)"><Undo2 />撤回</Button>
    </div>
    <div class="row wrap">
      <div class="search grow">
        <Search /><InputText
          v-model="q"
          type="search"
          maxlength="120"
          placeholder="搜索任务、位置编号、工作人员"
          aria-label="任务搜索"
        />
      </div>
      <Select
        v-if="admin"
        v-model="origin"
        :options="['全部来源', '人工业务', '仿真业务']"
        aria-label="任务来源"
      />
    </div>
    <div class="tabs">
      <button v-for="t in tabs" :key="t" :class="{ active: tab === t }" @click="tab = t">
        {{ t }} <span v-if="t === '待接收'">{{ info.waiting }}</span><span
          v-if="t === '等待转派' && info.transfers"
          >{{ info.transfers }}</span
        >
      </button>
    </div>
    <div v-if="!loading && !tasks.length" class="empty">
      <ClipboardList />此处暂无任务<Button v-if="q" text @click="q = ''">清除筛选</Button>
    </div>
    <div class="task-grid" :class="{ wide: admin }">
      <article
        v-for="t in tasks"
        :key="t.id"
        class="panel task-card"
        :class="{ running: t.status === '执行中' }"
      >
        <div class="between">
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
          <small v-else>{{ formatTime(t.changed) }}</small>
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
          <MapPin />{{ nameOf(t.target) }} <span class="grow"></span><Clock3 /><span
            :class="{ bad: a.now > t.due && !['已完成', '已取消'].includes(t.status) }"
            >{{ formatTime(t.due) }} 前</span
          >
        </div>
        <div class="actions">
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
          ><Button outlined severity="secondary" @click="view(t)">{{
            admin ? '查看与调度' : '详情'
          }}</Button>
        </div>
      </article>
    </div>
    <Paginator
      v-if="info.total > 24"
      :rows="24"
      :first="(page - 1) * 24"
      :total-records="info.total"
      :page-link-size="3"
      @page="
        (e) => {
          page = e.page + 1
          scrollToTop()
        }
      "
    />
  </section>
  <TaskCreate
    v-if="showCreate && admin"
    :target="String(r.query.target || '')"
    @close="closeNew"
    @created="taskCreated"
  />
  <Dialog v-model:visible="opened" modal :header="operation || '任务详情'" class="work-dialog">
    <div v-if="task" class="form">
      <div class="between">
        <h2>{{ task.kind }} · {{ task.target }}</h2>
        <Tag :value="task.status" />
      </div>
      <p>{{ task.detail }}</p>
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
            :min="0"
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
        <Photos :id="task.id" />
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
        <small v-if="selectedStock && quantity > selectedStock.qty" class="warning"
          >当前库存不足，主管补充后可发放。</small
        >
        <Button :disabled="!supplyId" :loading="a.pending" @click="run(task, '申请备品', true)"
          >提交备品申请</Button
        >
      </template>
      <template v-else-if="operation === '取消任务'">
        <p class="note warn">
          任务将停止执行。未消耗的备品会退回仓库，上架、补货与取书任务会释放预留副本，待上架副本转回内部书库。
        </p>
        <Button severity="danger" :loading="a.pending" @click="assign(task, true)">确认取消任务</Button>
      </template>
      <template v-else>
        <div class="stack gap6">
          <small
            >负责人 {{ name(task.assignee) }} · 工作量 {{ task.weight }} 点 · 计划
            {{ task.planned }}</small
          >
          <small>创建 {{ formatTime(task.created) }} · 截止 {{ formatTime(task.due) }}</small>
          <small v-if="task.copyId">副本 {{ task.copyId }}</small>
          <small>任务编号 {{ task.id }}</small>
          <div v-for="lot in shipments" :key="lot.location" class="between">
            <span>取书处 {{ lot.location }} · {{ lot.qty }} 册</span>
            <Button size="small" text @click="a.locate(lot.location, true)">查看路线</Button>
          </div>
        </div>
        <div class="actions">
          <Button v-if="byPlace(task.target)" outlined @click="a.locate(task.target, true)"
            ><Route />位置与路线</Button
          >
          <Button
            v-if="task.bookId && admin"
            text
            @click="router.push(a.link('books', { id: task.bookId }))"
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
            <span>{{ stock(claim.supplyId) }} × {{ claim.qty }} · {{ claim.status }}</span>
            <RouterLink :to="a.link('supplies')">查看</RouterLink>
          </div>
        </div>
        <Photos :id="task.id" :readonly="admin || ['已完成', '已取消'].includes(task.status)" />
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
        <div v-if="histories.length" class="stack gap6">
          <h3>执行记录</h3>
          <small v-for="h in histories" :key="h.version"
            >{{ formatTime(h.created) }} · {{ name(h.actor) }} · {{ h.action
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
@media (max-width: 410px) {
  .task-card .actions {
    gap: 6px;
  }
  .task-card .p-button {
    padding-inline: 9px;
  }
  .task-card .actions .grow {
    display: none;
  }
}
</style>
