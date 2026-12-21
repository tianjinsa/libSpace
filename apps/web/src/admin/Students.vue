<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import { Search, Settings2 } from 'lucide-vue-next'
import { useApp, formatTime } from '../store'
import type { StudentInfo, Booking, Policy, World } from '../store'
const a = useApp(),
  tab = ref('预约行为'),
  q = ref(''),
  students = ref<StudentInfo[]>([]),
  missed = ref<Booking[]>([]),
  policy = ref<Policy>(),
  edit = ref(false),
  selected = ref<Booking>(),
  reason = ref('')
const filter = (s: StudentInfo) => s.name.includes(q.value.trim()) || s.id.includes(q.value.trim())
const visible = computed(() =>
  students.value.filter((s) => filter(s) && (tab.value !== '受限学生' || s.banUntil > a.now)),
)
const misses = computed(() =>
  missed.value.filter(
    (b) =>
      !q.value.trim() ||
      b.target.includes(q.value.trim()) ||
      students.value.some((u) => u.id === b.userId && filter(u)),
  ),
)
async function load() {
  try {
    const data = await a.api<{ students: StudentInfo[]; missed: Booking[] }>('students')
    students.value = data.students
    missed.value = data.missed
  } catch (e) {
    a.error(e)
  }
}
watch(() => a.stamp('study'), load, { immediate: true })
async function openPolicy() {
  try {
    policy.value = (await a.api<{ world: World }>('control')).world.policy
    edit.value = true
  } catch (e) {
    a.error(e)
  }
}
async function save() {
  if (await a.act('policy', policy.value, '新规则已生效')) edit.value = false
}
async function correct() {
  if (
    await a.act(
      'correct',
      { id: selected.value?.id, reason: reason.value },
      '记录已纠正，相关限制已复核',
    )
  ) {
    selected.value = undefined
    reason.value = ''
  }
}
</script>
<template>
  <div class="content">
    <div class="section-head">
      <div>
        <h1>预约管理</h1>
        <p>查看最近 {{ students[0]?.period || 30 }} 天的签到情况，处理系统异常造成的未到记录。</p>
      </div>
      <Button outlined @click="openPolicy"><Settings2 />管理规则</Button>
    </div>
    <div class="tabs">
      <button
        v-for="name in ['预约行为', '受限学生', '未到纠正']"
        :key="name"
        :class="{ active: tab === name }"
        @click="tab = name"
      >
        {{ name }}
      </button>
    </div>
    <div class="panel">
      <div class="search">
        <Search /><InputText v-model="q" type="search" placeholder="搜索姓名或账号" />
      </div>
      <DataTable
        v-if="tab !== '未到纠正'"
        :value="visible"
        paginator
        :rows="12"
        :page-link-size="3"
        scrollable
        table-style="min-width:620px"
      >
        <Column header="学生" field="name" sortable
          ><template #body="{ data }"
            ><b>{{ data.name }}</b> <small>{{ data.id }}</small></template
          ></Column
        >
        <Column field="normal" header="正常" sortable /><Column
          field="late"
          header="迟到"
          sortable
        /><Column field="missed" header="未到" sortable /><Column
          field="cancelled"
          header="取消"
          sortable
        />
        <Column header="预约资格"
          ><template #body="{ data }"
            ><Tag
              v-if="data.banUntil > a.now"
              :value="formatTime(data.banUntil) + ' 解除'"
              severity="danger" /><Tag v-else value="正常" severity="success" /></template
        ></Column>
        <template #empty>暂无记录</template>
      </DataTable>
      <DataTable
        v-else
        :value="misses"
        paginator
        :rows="10"
        :page-link-size="3"
        scrollable
        table-style="min-width:580px"
      >
        <Column field="userId" header="账号" /><Column field="target" header="位置" /><Column
          header="预约开始"
          ><template #body="{ data }">{{ formatTime(data.starts) }}</template></Column
        >
        <Column field="reason" header="原因" /><Column header="处理"
          ><template #body="{ data }"
            ><Button size="small" outlined @click="selected = data">纠正</Button></template
          ></Column
        >
        <template #empty>暂无未到记录</template>
      </DataTable>
    </div>
  </div>
  <Dialog v-model:visible="edit" modal header="预约限制规则">
    <form v-if="policy" class="form" @submit.prevent="save">
      <label
        >统计周期（天）<InputNumber
          v-model="policy.period"
          show-buttons
          :min="1"
          :max="90"
          :allow-empty="false"
      /></label>
      <div class="two">
        <label
          >提醒次数<InputNumber
            v-model="policy.warning"
            show-buttons
            :min="1"
            :max="10"
            :allow-empty="false" /></label
        ><label
          >限制次数<InputNumber
            v-model="policy.threshold"
            show-buttons
            :min="1"
            :max="15"
            :allow-empty="false"
        /></label>
      </div>
      <label
        >暂停预约（天）<InputNumber
          v-model="policy.banDays"
          show-buttons
          :min="1"
          :max="30"
          :allow-empty="false"
      /></label>
      <p class="note">新规则在下次未到时计算，已生效的限制保留原到期时间。</p>
      <Button type="submit" :disabled="policy.warning > policy.threshold" :loading="a.pending"
        >保存规则</Button
      >
    </form>
  </Dialog>
  <Dialog modal :visible="!!selected" header="纠正未到记录" @update:visible="selected = undefined">
    <form class="form" @submit.prevent="correct">
      <b>{{ selected?.userId }} · {{ selected?.target }}</b>
      <label>纠正原因<Textarea v-model="reason" maxlength="150" required /></label>
      <Button type="submit" :disabled="!reason.trim()" :loading="a.pending">改为系统取消</Button>
    </form>
  </Dialog>
</template>
