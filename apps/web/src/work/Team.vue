<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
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
  post = ref('未设置'),
  tags = ref<string[]>([])
const base = computed(() => info.value.workers[0])
const clock = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
function editBase() {
  if (!base.value) return
  start.value = clockLabel(base.value.defaultStart)
  end.value = clockLabel(base.value.defaultEnd)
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
    if (
      await a.act(
        'shift-default',
        { startMinute: clock(start.value), endMinute: clock(end.value) },
        '全馆班次已更新，下次打卡起生效',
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
        <div class="row gap6">
          <strong>全馆班次</strong
          ><span>{{ clockLabel(base.defaultStart) }} – {{ clockLabel(base.defaultEnd) }}</span>
        </div>
        <div class="actions">
          <ExportCsv file="人员调度" :source="exportWorkers" />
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
      <small
        >采用北京时间，下次打卡起生效。{{
          globalOpen ? '已单独设置的员工不受影响。' : '取消跟随后可以单独排班。'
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
          (!!selected && !tags.length) || ((globalOpen || !inherit) && (!start || !end || start >= end))
        "
        >保存</Button
      >
    </form>
  </Dialog>
</template>
