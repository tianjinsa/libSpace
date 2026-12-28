<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import TerminalSettings from '../admin/TerminalSettings.vue'
import { csvText, csvTime } from '../../../../packages/shared/csv'
import CompactToggle from '../components/CompactToggle.vue'
import PageTitle from '../components/PageTitle.vue'
import { ref, computed } from 'vue'
import { workPosts } from '../../../../packages/shared'
import Checkbox from 'primevue/checkbox'
import MultiSelect from 'primevue/multiselect'
import { Settings2, UserRound, Bot, ArrowUpRight } from 'lucide-vue-next'
import { useApp, formatTime } from '../store'
import AttendancePanel from './AttendancePanel.vue'
import RequestState from '../components/RequestState.vue'
import { useWork, skills, clockLabel, dutyText } from './data'
import type { Worker } from './data'
const a = useApp(),
  { info, loading, failed, load } = useWork()
const selected = ref<Worker>(),
  globalOpen = ref(false),
  inherit = ref(true),
  start = ref(''),
  end = ref(''),
  cutoff = ref(''),
  requireScan = ref(false),
  grace = ref<number | null>(null),
  post = ref('未设置'),
  tags = ref<string[]>([])
const base = computed(() => info.value.workers[0])
const clock = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
function editBase() {
  if (!base.value) return
  start.value = clockLabel(base.value.defaultStart)
  end.value = clockLabel(base.value.defaultEnd)
  cutoff.value = clockLabel(base.value.earlyStartMinute)
  requireScan.value = !!base.value.requirePunchScan
  grace.value = base.value.lateGraceMinutes
  globalOpen.value = true
}
function edit(w: Worker) {
  inherit.value = !w.independent
  start.value = clockLabel(w.startMinute)
  selected.value = w
  end.value = clockLabel(w.endMinute)
  post.value = w.workPost ?? '未设置'
  tags.value = w.skills.split(',').filter(Boolean)
}
async function save() {
  if (globalOpen.value) {
    if (grace.value == null || !cutoff.value) return
    if (
      await a.act(
        'shift-default',
        {
          startMinute: clock(start.value),
          endMinute: clock(end.value),
          lateGraceMinutes: grace.value,
          earlyStartMinute: clock(cutoff.value),
          requirePunchScan: requireScan.value,
        },
        '全馆考勤设置已更新',
      )
    ) {
      globalOpen.value = false
      await load()
    }
    return
  }
  if (
    await a.act(
      'duty',
      {
        id: selected.value?.id,
        startMinute: clock(start.value),
        endMinute: clock(end.value),
        inherit: inherit.value,
        skills: tags.value,
        workPost: post.value,
      },
      '已更新人员配置并尝试分配积压任务',
    )
  ) {
    selected.value = undefined
    await load()
  }
}
function exportWorkers() {
  const workers = info.value.workers
  return csvText(
    [0, 1].flatMap((b) => workers.filter((w) => w.bot === b)),
    {
      工号: (w) => w.id,
      姓名: (w) => w.name,
      类别: (w) => (w.bot ? '仿真' : '工作人员'),
      工作岗位: (w) => w.workPost,
      能力标签: (w) => w.skills,
      班次: (w) => (w.bot ? '' : w.independent ? '个人班次' : '全馆班次'),
      计划上班: (w) => (w.bot ? '' : clockLabel(w.startMinute)),
      计划下班: (w) => (w.bot ? '' : clockLabel(w.endMinute)),
      最早打卡: (w) => (w.bot ? '' : clockLabel(Math.min(w.earlyStartMinute, w.startMinute))),
      '现行迟到宽限（分钟）': (w) => (w.bot ? '' : w.lateGraceMinutes),
      本班到岗: (w) => (w.isLate == null ? '' : w.isLate ? '迟到' : '正常'),
      本班打卡: (w) => csvTime(w.started),
      本班截止: (w) => csvTime(w.untilAt),
      状态: (w) => dutyText(w, a.now),
      当前负载: (w) => w.load,
      未完成: (w) => w.pending,
      执行中: (w) => w.active,
    },
  )
}
const attendanceOpen = ref(false)
function closeEditor() {
  selected.value = undefined
  globalOpen.value = false
}
</script>
<template>
  <div class="content team">
    <div class="section-head">
      <div>
        <PageTitle section="Staff">人员调度</PageTitle>
        <p>按能力匹配，优先分配给可接单且负载较低的人员。工作量单位为预计工作点数。</p>
      </div>
      <CompactToggle v-if="!loading && !failed" v-model="attendanceOpen" aria-controls="team-attendance"
        >考勤统计</CompactToggle
      >
    </div>
    <RequestState v-if="loading || failed" label="工作人员" :failed="failed" @retry="load" />
    <template v-else>
      <div v-if="base" class="between wrap shift-setting">
        <div class="row gap6 wrap">
          <strong>全馆班次</strong
          ><span>{{ clockLabel(base.defaultStart) }} – {{ clockLabel(base.defaultEnd) }}</span>
          <small
            >提前打卡分界 {{ clockLabel(base.earlyStartMinute) }} · 迟到宽限
            {{ base.lateGraceMinutes }} 分钟</small
          >
          <Tag v-if="base.requirePunchScan" value="扫码打卡" />
        </div>
        <div class="actions">
          <ExportCsv file="人员调度" :source="exportWorkers" />
          <TerminalSettings />
          <Button size="small" severity="secondary" outlined @click="editBase"
            ><Settings2 />统一设置</Button
          >
        </div>
      </div>
      <AttendancePanel
        id="team-attendance"
        :class="{ 'compact-hidden': !attendanceOpen }"
        :workers="info.workers"
      />
      <template v-for="bot in [0, 1]" :key="bot">
        <h2>{{ bot ? '仿真工作人员' : '工作人员' }}</h2>
        <div class="grid">
          <div v-for="w in info.workers.filter((x) => x.bot === bot)" :key="w.id" class="panel">
            <div class="row">
              <span class="icon-box"><Bot v-if="w.bot" /><UserRound v-else /></span>
              <div class="grow">
                <h3>{{ w.name }}</h3>
                <small>{{ w.id }}{{ bot ? '' : ' · ' + (w.workPost ?? '未设置') }}</small>
              </div>
              <Tag v-if="w.isLate" severity="warn" value="迟到" />
              <Tag
                :value="w.active && w.duty === '空闲' ? '工作中' : dutyText(w, a.now)"
                :severity="
                  ['休息', '下班'].includes(w.duty) ? 'secondary' : w.active ? 'info' : 'success'
                "
              />
            </div>
            <div class="actions skills">
              <span v-for="skill in w.skills.split(',')" :key="skill" class="badge">{{ skill }}</span>
            </div>
            <small v-if="!bot"
              >{{ w.independent ? '个人班次' : '随全馆' }} {{ clockLabel(w.startMinute) }} –
              {{ clockLabel(w.endMinute) }}
              {{ w.started && w.untilAt ? ' · 本班至 ' + formatTime(w.untilAt) : ' · 未在岗' }}</small
            >
            <div class="between counts">
              <b>未完成 {{ w.pending }} 项</b><small>执行中 {{ w.active }} 项</small>
            </div>
            <div class="between">
              <div class="metric">
                <strong>{{ w.load }}</strong><small>当前负载</small>
              </div>
              <Button v-if="!bot" severity="secondary" outlined @click="edit(w)"
                ><Settings2 />调整</Button
              >
              <RouterLink v-if="!bot" :to="a.link('attendance', { staff: w.id })" class="row gap6"
                >考勤<ArrowUpRight
              /></RouterLink>
              <RouterLink :to="a.link('tasks', { floor: w.name })" class="row gap6"
                >任务<ArrowUpRight
              /></RouterLink>
            </div>
          </div>
        </div>
      </template>
    </template>
  </div>
  <Dialog
    modal
    :visible="!!selected || globalOpen"
    :header="globalOpen ? '全馆班次' : '人员配置'"
    @update:visible="closeEditor"
  >
    <form class="form" @submit.prevent="save">
      <template v-if="selected"
        ><h3>{{ selected.name }}</h3>
        <div class="row gap6">
          <Checkbox input-id="inherit-shift" v-model="inherit" binary />
          <label for="inherit-shift"
            >跟随全馆班次（{{ clockLabel(selected.defaultStart) }} –
            {{ clockLabel(selected.defaultEnd) }}）</label
          >
        </div>
      </template>
      <template v-if="globalOpen || !inherit">
        <div class="two">
          <label>上班时间<input class="p-inputtext" v-model="start" type="time" required /></label>
          <label>下班时间<input class="p-inputtext" v-model="end" type="time" required /></label>
        </div>
        <small v-if="start >= end" class="warning">下班时间须晚于同日上班时间。</small>
      </template>
      <template v-if="globalOpen">
        <div class="two">
          <label
            >加班与提前上班分界<input class="p-inputtext" v-model="cutoff" type="time" required
          /></label>
          <label
            >最大迟到时间（分钟）<InputNumber
              v-model="grace"
              aria-label="最大迟到时间（分钟）"
              :min="0"
              :max="1439"
              :use-grouping="false"
              show-buttons
          /></label>
        </div>
        <small v-if="start && end && cutoff && start < end && grace != null" class="note">
          <template v-if="cutoff < start">{{ cutoff }} 起可提前打卡，计入正常工时。</template>
          <template v-else>分界时间不早于上班时间，全馆班次从 {{ start }} 起打卡。</template>
          <template v-if="clock(start) + grace < clock(end)">
            超过 {{ clockLabel(clock(start) + grace) }} 打卡记为迟到。
          </template>
          <span v-else class="warning">宽限覆盖整个全馆班次，班内打卡均不会记为迟到。</span>
          下班后至次日可打卡前可选择加班。
        </small>
        <div class="stack gap6">
          <div class="between">
            <label for="punch-scan">上下班需扫码</label>
            <ToggleSwitch input-id="punch-scan" v-model="requireScan" />
          </div>
          <small
            >开启后，上班和开始加班必须扫码。下班或补打时不能扫码，可填写原因下班。早退直接填原因。两类记录均由管理员事后审核。</small
          >
        </div>
      </template>
      <small
        >按北京时间，从下次打卡生效。{{
          globalOpen
            ? '分界和宽限全馆统一。个人班次按各自的上下班时间计算，早于分界点开班的员工可准时打卡。'
            : '取消跟随后可单独排班，迟到宽限为 ' + selected?.lateGraceMinutes + ' 分钟。'
        }}</small
      >
      <label v-if="selected"
        >工作岗位<Select v-model="post" :options="[...workPosts]" aria-label="工作岗位"
      /></label>
      <small v-if="selected">岗位用于考勤归档，任务分配仍按能力标签匹配。</small>
      <label v-if="selected"
        >能力标签<MultiSelect
          v-model="tags"
          :options="skills"
          display="chip"
          :show-toggle-all="false"
          aria-label="能力标签"
      /></label>
      <Button
        type="submit"
        :loading="a.pending"
        :disabled="
          (globalOpen && (grace == null || !cutoff)) ||
          (!!selected && !tags.length) ||
          ((globalOpen || !inherit) && (!start || !end || start >= end))
        "
        >保存</Button
      >
    </form>
  </Dialog>
</template>
