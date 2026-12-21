<script setup lang="ts">
import { ref } from 'vue'
import MultiSelect from 'primevue/multiselect'
import { Settings2, UserRound, Bot, ArrowUpRight } from 'lucide-vue-next'
import { useApp } from '../store'
import { useWork, skills, duties } from './data'
import type { Worker } from './data'
const a = useApp(),
  { info } = useWork()
const selected = ref<Worker>(),
  duty = ref(''),
  tags = ref<string[]>([])
function edit(w: Worker) {
  selected.value = w
  duty.value = w.duty
  tags.value = w.skills.split(',')
}
async function save() {
  if (
    await a.act(
      'duty',
      { id: selected.value?.id, duty: duty.value, skills: tags.value },
      '已更新人员配置并尝试分配积压任务',
    )
  )
    selected.value = undefined
}
</script>
<template>
  <div class="content">
    <div class="section-head">
      <div>
        <h1>人员调度</h1>
        <p>按能力匹配，优先分配给可接单且负载较低的人员。工作量单位为预计工作点数。</p>
      </div>
    </div>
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
              :value="w.active && w.duty === '空闲' ? '工作中' : w.duty"
              :severity="['休息', '下班'].includes(w.duty) ? 'secondary' : w.active ? 'info' : 'success'"
            />
          </div>
          <div class="actions">
            <span v-for="skill in w.skills.split(',')" :key="skill" class="badge">{{ skill }}</span>
          </div>
          <div class="between">
            <b>未完成 {{ w.pending }} 项</b><small>执行中 {{ w.active }} 项</small>
          </div>
          <div class="between">
            <div class="metric">
              <strong>{{ w.load }}</strong><small>当前负载</small>
            </div>
            <Button v-if="!bot" severity="secondary" outlined @click="edit(w)"><Settings2 />调整</Button>
            <RouterLink :to="a.link('tasks', { floor: w.name })" class="row gap6"
              >任务<ArrowUpRight
            /></RouterLink>
          </div>
        </div>
      </div>
    </template>
  </div>
  <Dialog modal :visible="!!selected" header="人员配置" @update:visible="selected = undefined">
    <form class="form" @submit.prevent="save">
      <h3>{{ selected?.name }}</h3>
      <label>接单状态<Select v-model="duty" :options="duties" /></label>
      <label>能力标签<MultiSelect v-model="tags" :options="skills" display="chip" /></label>
      <Button type="submit" :loading="a.pending" :disabled="!tags.length">保存</Button>
    </form>
  </Dialog>
</template>
