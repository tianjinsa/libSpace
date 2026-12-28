<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import TerminalSettings from './TerminalSettings.vue'
import { csvText, csvTime } from '../../../../packages/shared/csv'
import PageTitle from '../components/PageTitle.vue'
import { ref, computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import PageJump from '../components/PageJump.vue'
import { Search, Settings2 } from 'lucide-vue-next'
import { useApp, formatTime } from '../store'
import type { StudentInfo, Booking, Policy, World } from '../store'
const a = useApp(),
  tab = ref(useRoute().query.tab === 'restricted' ? '受限学生' : '预约行为'),
  q = ref(''),
  policy = ref<Policy>(),
  edit = ref(false),
  selected = ref<Booking>(),
  reason = ref('')
const correcting = computed(() => tab.value === '未到纠正')
const { data, failed, load } = useQuery<{ students: StudentInfo[] }>(
  () => (correcting.value ? '' : 'students'),
  () => a.stamp('study'),
)
const students = computed(() => data.value?.students ?? [])
const behavior = ref<{ processedData: StudentInfo[] }>()
const first = ref(0)
watch([tab, q], () => (first.value = 0))
const filter = (s: StudentInfo) => s.name.includes(q.value.trim()) || s.id.includes(q.value.trim())
const visible = computed(() =>
  students.value.filter((s) => filter(s) && (tab.value !== '受限学生' || s.banUntil > a.now)),
)
const {
  data: misses,
  failed: missedFailed,
  load: retryMissed,
  path: missedPath,
} = useQuery<{ items: Booking[]; total: number }>(
  () =>
    correcting.value
      ? 'students/missed?' +
        new URLSearchParams({ page: String(1 + Math.floor(first.value / 10)), q: q.value.trim() })
      : '',
  () => a.stamp('study'),
  150,
)
watch(misses, (d) => {
  if (d && !d.items.length && first.value) first.value = Math.max(0, (Math.ceil(d.total / 10) - 1) * 10)
})
// PrimeVue processes filtering and sorting before slicing the visible page.
function exportBehavior() {
  return csvText(behavior.value?.processedData ?? visible.value, {
    学号: (s) => s.id,
    学生: (s) => s.name,
    统计天数: (s) => s.period,
    正常: (s) => s.normal,
    迟到: (s) => s.late,
    未到: (s) => s.missed,
    取消: (s) => s.cancelled,
    预约资格: (s) => (s.banUntil > a.now ? '受限' : '正常'),
    解除时间: (s) => (s.banUntil > a.now ? csvTime(s.banUntil) : ''),
  })
}
async function openPolicy() {
  try {
    const { period, threshold, warning, banDays } = (await a.api<{ world: World }>('control')).world
      .policy
    policy.value = { period, threshold, warning, banDays }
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
  <div class="content paged students">
    <div class="section-head">
      <div>
        <PageTitle section="Reservations">预约管理</PageTitle>
        <p>
          查看<span v-if="students[0]">最近 {{ students[0].period }} 天的</span
          >签到情况，处理系统异常造成的未到记录。
        </p>
      </div>
      <div class="actions">
        <TerminalSettings />
        <Button outlined size="small" @click="openPolicy"><Settings2 />管理规则</Button>
      </div>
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
    <div class="panel registrations">
      <div class="row gap6">
        <div class="search grow">
          <Search /><InputText
            v-model="q"
            type="search"
            maxlength="100"
            :placeholder="correcting ? '搜索姓名、账号或位置' : '搜索姓名或账号'"
          />
        </div>
        <ExportCsv
          :source="correcting ? missedPath : exportBehavior"
          :file="tab"
          :disabled="correcting ? !misses?.total || missedFailed : !visible.length || failed"
        />
      </div>
      <RequestState
        v-if="correcting && !misses"
        label="未到记录"
        :failed="missedFailed"
        @retry="retryMissed"
      />
      <RequestState v-else-if="!correcting && !data" label="预约行为" :failed="failed" @retry="load" />
      <DataTable
        v-else-if="!correcting"
        ref="behavior"
        :value="visible"
        data-key="id"
        v-model:first="first"
        paginator
        :always-show-paginator="false"
        :rows="12"
        :page-link-size="3"
        scrollable
        table-style="min-width:var(--students-table,620px)"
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
        <template #paginatorend>
          <PageJump
            :page="first / 12 + 1"
            :pages="Math.ceil(visible.length / 12)"
            @update:page="first = ($event - 1) * 12"
          />
        </template>
        <template #empty>暂无记录</template>
      </DataTable>
      <DataTable
        v-else-if="misses"
        lazy
        :total-records="misses.total"
        :value="misses.items"
        data-key="id"
        v-model:first="first"
        paginator
        :always-show-paginator="false"
        :rows="10"
        :page-link-size="3"
        scrollable
        table-style="min-width:580px"
      >
        <Column field="userId" header="学生"
          ><template #body="{ data }"
            ><b>{{ data.studentName }}</b> <small>{{ data.userId }}</small></template
          ></Column
        ><Column field="target" header="位置" /><Column header="预约开始"
          ><template #body="{ data }">{{ formatTime(data.starts) }}</template></Column
        >
        <Column field="reason" header="原因" /><Column header="处理"
          ><template #body="{ data }"
            ><Button size="small" outlined @click="selected = data">纠正</Button></template
          ></Column
        >
        <template #paginatorend>
          <PageJump
            :page="first / 10 + 1"
            :pages="Math.ceil(misses.total / 10)"
            @update:page="first = ($event - 1) * 10"
          />
        </template>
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
<style scoped>
.registrations,
.registrations :deep(.p-datatable) {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.registrations {
  padding-bottom: 12px;
}
.registrations :deep(nav:has(.page-jump)) {
  bottom: 25px;
}
</style>
