<script setup lang="ts">
import PageTitle from '../components/PageTitle.vue'
import { ref, computed, onBeforeUnmount, watch } from 'vue'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'
import MultiSelect from 'primevue/multiselect'
import {
  Play,
  Pause,
  Megaphone,
  ShieldAlert,
  DoorOpen,
  Activity,
  ChevronRight,
  TriangleAlert,
} from 'lucide-vue-next'
import {
  readerLimit,
  readerPresets,
  resources,
  useApp,
  directlyClosed,
  floors,
  places,
  isFixture,
  nameOf,
  formatTime,
} from '../store'
import type { Control, World } from '../store'
import Report from '../map/Report.vue'
const a = useApp()
const selected = ref('ALL'),
  emergencyText = ref(''),
  blocked = ref<string[]>([]),
  reportTarget = ref(''),
  body = ref(''),
  config = ref<Control>(),
  actual = ref<Control>(),
  setSeed = ref(false),
  showClose = ref(false)
const modes = ['普通工作日', '考试周', '高借阅需求', '集中维修']
const options = [
  { value: 'ALL', label: '全馆' },
  ...floors.map((f) => ({ value: f.id, label: f.id + ' · ' + f.name })),
  ...places.filter((p) => !isFixture(p)).map((p) => ({ value: p.id, label: p.id + ' · ' + p.name })),
]
const closed = computed(() => directlyClosed(selected.value, a.state.closed))
const announcements = computed(() => a.state.notices.filter((n) => !n.recipient).slice(0, 4))
const reclaimable = ref(0),
  occupied = ref(0)
const planned = ref({ total: 0, later: 0, future: 0, days: [] as { at: number; count: number }[] })
const mostBookings = computed(() => Math.max(1, ...planned.value.days.map((d) => d.count)))
const dayStamp = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: 'numeric',
  day: 'numeric',
})
const capacity = resources.filter((p) => p.kind === 'seat').length
const target = computed(() =>
  config.value
    ? Math.min(
        Math.floor(config.value.population * 0.86),
        Math.round(capacity * readerPresets[config.value.mode].occupancy),
      )
    : 0,
)
function preset(mode: string) {
  if (config.value) config.value.population = readerPresets[mode].pool
}
let timer: number
const revision = ref(0)
const {
  data: control,
  failed,
  load,
} = useQuery<{
  world: World
  reclaimable: number
  occupied: number
  planned: typeof planned.value
}>(
  () => 'control',
  () => revision.value,
)
watch(control, (result) => {
  if (!result) return
  reclaimable.value = result.reclaimable
  occupied.value = result.occupied
  planned.value = result.planned
  actual.value = result.world.simulation
  if (!config.value) {
    config.value = { movement: true, ...result.world.simulation }
    emergencyText.value = result.world.emergency?.text || ''
    blocked.value = result.world.emergency?.blocked || []
  }
})
watch([() => a.stamp('sim'), () => a.stamp('study')], () => {
  if (!timer)
    timer = window.setTimeout(() => {
      timer = 0
      revision.value++
    }, 1500)
})
onBeforeUnmount(() => clearTimeout(timer))
async function simulation(running: boolean) {
  if (!config.value) return
  const { mode, speed, population, seed, movement } = config.value
  if (
    await a.act(
      'simulation',
      { mode, speed, population, running, movement, ...(setSeed.value ? { seed } : {}) },
      running ? '仿真配置已生效' : '仿真已暂停',
    )
  ) {
    setSeed.value = false
    await load()
  }
}
async function reclaim() {
  if (await a.act('reclaim', {}, '已收回旧仿真待办，启动仿真时由虚拟馆员接手')) await load()
}
async function emergency(enabled: boolean) {
  if (
    await a.act(
      'emergency',
      { enabled, blocked: enabled ? blocked.value : [], text: emergencyText.value },
      enabled ? '已向全馆发布模拟应急通知' : '已解除应急状态',
    )
  ) {
    if (!enabled) {
      blocked.value = []
      emergencyText.value = ''
    }
  }
}
async function toggle(id: string, value: boolean) {
  if (await a.act('opening', { target: id, closed: value }, '开放状态已更新')) showClose.value = false
}
async function publish() {
  if (await a.act('notice', { body: body.value }, '公告已发布')) body.value = ''
}
</script>
<template>
  <section class="content">
    <div class="section-head">
      <div>
        <PageTitle section="Operations">运营管理</PageTitle>
        <p>控制虚拟图书馆运行，管理空间开放状态与全馆通知。</p>
      </div>
      <RouterLink class="row" :to="a.link('stats')">查看运营统计<ChevronRight /></RouterLink>
    </div>
    <div class="two collapse start">
      <div class="stack">
        <RequestState v-if="!config || !actual" label="仿真配置" :failed="failed" @retry="load" />
        <article v-else class="panel">
          <div class="between">
            <h2 class="row"><Activity class="primary" />持续运营仿真</h2>
            <Tag
              :value="actual.running ? '运行中' : '已暂停'"
              :severity="actual.running ? 'success' : 'secondary'"
            />
          </div>
          <div class="metric-grid">
            <div class="metric">
              <small>已处理事件</small><strong>{{ actual.events }}</strong>
            </div>
            <div class="metric">
              <small>当前场景</small><strong style="font-size: 1.15rem">{{ actual.mode }}</strong>
            </div>
          </div>
          <small
            >累计调度 {{ actual.attempts ?? actual.events }} 次，仿真馆员自本次升级以来结单
            {{ actual.completed ?? 0 }} 项</small
          >
          <div class="between">
            <span>座位使用率</span
            ><b>{{ occupied }} / {{ capacity }} · {{ ((100 * occupied) / capacity).toFixed(1) }}%</b>
          </div>
          <div class="note stack gap6">
            <b>仿真预约 · {{ planned.total }} 项待签到</b>
            <span>今天稍后 {{ planned.later }} 项 · 明天及以后 {{ planned.future }} 项</span>
            <div class="week-counts" aria-label="未来七天仿真预约数">
              <div v-for="item in planned.days" :key="item.at">
                <b>{{ item.count }}</b>
                <span><i :style="{ height: (100 * item.count) / mostBookings + '%' }" /></span>
                <time :datetime="new Date(item.at).toISOString()">{{ dayStamp.format(item.at) }}</time>
              </div>
            </div>
            <small>今天稍后统计至少 15 分钟后开始的预约。可在自习资源中切换日期查看占用时段。</small>
          </div>
          <label class="inline"
            ><ToggleSwitch v-model="config.movement" aria-label="模拟读者移动" />模拟读者移动</label
          >
          <small>应用参数后生效。关闭可隐藏行走和乘梯的读者，预约、签到和电梯仍继续运行。</small>
          <label
            >场景配置<Select v-model="config.mode" :options="modes" @update:model-value="preset"
          /></label>
          <div class="two">
            <label
              >事件频率（倍）<InputNumber
                v-model="config.speed"
                show-buttons
                :min="1"
                :max="10"
                :allow-empty="false"
            /></label>
            <label
              >虚拟学生池<InputNumber
                v-model="config.population"
                show-buttons
                :min="5"
                :max="readerLimit"
                :step="50"
                :use-grouping="false"
                :allow-empty="false"
            /></label>
          </div>
          <div class="between">
            <small>预计使用约 {{ target }} 席，分批入馆，视可用座位调整。</small>
            <Button text size="small" @click="preset(config.mode)"
              >推荐人数 {{ readerPresets[config.mode].pool }}</Button
            >
          </div>
          <label class="inline"><ToggleSwitch v-model="setSeed" />设置随机种子</label>
          <InputNumber
            v-if="setSeed"
            v-model="config.seed"
            :use-grouping="false"
            :min="0"
            :max="4294967295"
            :allow-empty="false"
          />
          <small
            >加速只提高事件频率。签到码和预约仍按现实时间生效。暂停时仿真馆员保留待办，主管可单独转派。</small
          >
          <div class="actions">
            <Button :loading="a.pending" @click="simulation(true)"
              ><Play />{{ actual.running ? '应用参数' : '开始仿真' }}</Button
            >
            <Button
              v-if="actual.running"
              outlined
              severity="secondary"
              :disabled="a.pending"
              @click="simulation(false)"
              ><Pause />暂停</Button
            >
          </div>
          <div v-if="reclaimable" class="stack gap6 note">
            <span
              >发现
              {{ reclaimable }}
              项早期仿真交给真人的待办。仅收回尚未接收、没有人工操作和附件的任务。</span
            >
            <Button size="small" severity="secondary" outlined :loading="a.pending" @click="reclaim"
              >收回旧仿真待办</Button
            >
          </div>
        </article>
        <article class="panel">
          <div class="between">
            <h2 class="row"><DoorOpen class="primary" />开放与设施</h2>
            <small>已关闭 {{ a.state.closed.length }} 处</small>
          </div>
          <label
            >选择范围<Select
              v-model="selected"
              :options="options"
              option-label="label"
              option-value="value"
              filter
              :virtual-scroller-options="{ itemSize: 40 }"
          /></label>
          <div class="actions">
            <Button
              :severity="closed ? 'success' : 'secondary'"
              outlined
              @click="closed ? toggle(selected, false) : (showClose = true)"
              >{{ closed ? '恢复开放' : '暂停开放' }}</Button
            >
            <Button outlined @click="reportTarget = selected"><TriangleAlert />登记故障</Button>
          </div>
          <div v-for="id in a.state.closed" :key="id" class="between list-row">
            <div>
              <b>{{ nameOf(id) }}</b> <small>{{ id }}</small>
            </div>
            <Button text size="small" @click="toggle(id, false)">恢复开放</Button>
          </div>
          <div v-if="a.state.faults.length" class="stack gap6">
            <h3>设施异常</h3>
            <button
              v-for="(f, i) in a.state.faults"
              :key="i"
              class="between fault"
              @click="a.locate(f.target)"
            >
              <span>{{ f.target }} · {{ f.kind }}</span
              ><Tag :severity="f.blocking ? 'danger' : 'warn'" :value="f.blocking ? '停用' : '受限'" />
            </button>
          </div>
        </article>
      </div>
      <div class="stack">
        <article class="panel">
          <div class="between">
            <h2 class="row"><ShieldAlert class="bad" />模拟应急</h2>
            <Tag
              :value="a.state.emergency ? '应急中' : '正常'"
              :severity="a.state.emergency ? 'danger' : 'success'"
            />
          </div>
          <div v-if="a.state.emergency" class="note danger">{{ a.state.emergency.text }}</div>
          <label
            >应急通知<Textarea
              v-model="emergencyText"
              maxlength="350"
              rows="3"
              placeholder="说明受影响区域与疏散要求"
          /></label>
          <label
            >封闭区域、通道或出口<MultiSelect
              v-model="blocked"
              :options="options"
              option-value="value"
              option-label="label"
              display="chip"
              :show-toggle-all="false"
              :selection-limit="60"
              filter
              :virtual-scroller-options="{ itemSize: 40 }"
              placeholder="按编号或名称选择"
              :max-selected-labels="3"
              selected-items-label="已选择 {0} 项"
          /></label>
          <p class="note warn">应急通知会在所有终端显示，关联预约将系统取消。疏散导览始终禁用电梯。</p>
          <div class="actions">
            <Button
              severity="danger"
              :disabled="!emergencyText.trim() || a.pending"
              @click="emergency(true)"
              >{{ a.state.emergency ? '更新应急' : '启动模拟应急' }}</Button
            >
            <Button v-if="a.state.emergency" severity="secondary" outlined @click="emergency(false)"
              >解除应急</Button
            >
            <RouterLink :to="a.link('escape')">查看疏散图</RouterLink>
          </div>
        </article>
        <form class="panel" @submit.prevent="publish">
          <h2 class="row"><Megaphone class="primary" />全馆公告</h2>
          <Textarea
            v-model="body"
            maxlength="500"
            required
            rows="3"
            placeholder="输入所有终端可见的公告内容"
          />
          <Button type="submit" :disabled="!body.trim()" :loading="a.pending">发布公告</Button>
          <div v-for="n in announcements" :key="n.id" class="stack gap6 list-row">
            <small>{{ formatTime(n.created) }}</small>
            <p>{{ n.body }}</p>
          </div>
        </form>
      </div>
    </div>
  </section>
  <Dialog v-model:visible="showClose" modal header="暂停开放">
    <div class="form">
      <p>
        将关闭 {{ nameOf(selected) }}（{{
          selected
        }}），取消范围内有效预约，暂停相关借阅和导览。已取消的预约不会在重新开放后自动恢复。
      </p>
      <Button severity="danger" :loading="a.pending" @click="toggle(selected, true)"
        >确认暂停开放</Button
      >
    </div>
  </Dialog>
  <Report v-model="reportTarget" />
</template>
<style scoped>
.week-counts {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  margin: 6px 0;
  gap: 3px;
  font-size: 0.76rem;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.week-counts div {
  display: grid;
  gap: 4px;
  justify-items: center;
}
.week-counts span {
  height: 32px;
  display: flex;
  align-items: flex-end;
  width: 70%;
  max-width: 26px;
  background: #e0e7fa;
  border-radius: 4px;
}
.week-counts i {
  display: block;
  background: #5753ce;
  width: 100%;
  border-radius: 4px;
}
.week-counts time {
  color: var(--ink);
  white-space: nowrap;
}
.fault {
  background: var(--soft);
  color: var(--ink);
  border: 0;
  padding: 10px;
  border-radius: 9px;
}
.fault:hover {
  background: #eef2ff;
}
</style>
