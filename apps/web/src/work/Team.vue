<script setup lang="ts">
import CompactToggle from '../components/CompactToggle.vue'
import PageTitle from '../components/PageTitle.vue'
import { ref } from 'vue'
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
  end = ref(''),
  tags = ref<string[]>([])
function edit(w: Worker) {
  selected.value = w
  end.value = clockLabel(w.endMinute)
  tags.value = w.skills.split(',')
}
async function save() {
  if (
    await a.act(
      'duty',
      {
        id: selected.value?.id,
        endMinute: Number(end.value.slice(0, 2)) * 60 + Number(end.value.slice(3)),
        skills: tags.value,
      },
      '已更新人员配置并尝试分配积压任务',
    )
  )
    selected.value = undefined
}
const attendanceOpen = ref(false)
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
                <small>{{ w.id }}</small>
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
              >常规下班 {{ clockLabel(w.endMinute) }}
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
              <RouterLink :to="a.link('tasks', { floor: w.name })" class="row gap6"
                >任务<ArrowUpRight
              /></RouterLink>
            </div>
          </div>
        </div>
      </template>
    </template>
  </div>
  <Dialog modal :visible="!!selected" header="人员配置" @update:visible="selected = undefined">
    <form class="form" @submit.prevent="save">
      <h3>{{ selected?.name }}</h3>
      <label
        >常规下班时间（北京时间）<input class="p-inputtext" v-model="end" type="time" required
      /></label>
      <small>下次打卡上班起生效。接单状态随考勤和任务进度自动切换。</small>
      <label>能力标签<MultiSelect v-model="tags" :options="skills" display="chip" /></label>
      <Button type="submit" :loading="a.pending" :disabled="!tags.length">保存</Button>
    </form>
  </Dialog>
</template>
