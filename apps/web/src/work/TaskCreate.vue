<script setup lang="ts">
import { ref, reactive, watch, computed } from 'vue'
import DatePicker from 'primevue/datepicker'
import {
  useApp,
  floors,
  places,
  isFixture,
  taskKinds,
  skillFor,
  placementPresets,
  transferKinds,
} from '../store'
import RequestState from '../components/RequestState.vue'
import { useWork } from './data'
const props = defineProps<{ target?: string }>()
const emit = defineEmits<{ created: []; close: [] }>()
const a = useApp()
const { info, loading, failed, load } = useWork(undefined, 'team')
const categories = taskKinds.filter((k) => !transferKinds.includes(k))
const create = reactive({
  target: props.target || '',
  kind: '巡检',
  detail: '',
  planned: 1,
  weight: 1,
  priority: 2,
  assignee: undefined as string | undefined,
})
const due = ref<Date | null>(null)
const allPlaces = [
  { id: 'ALL', label: '全馆' },
  ...floors.map((p) => ({ id: p.id, label: p.id + ' · ' + p.name })),
  ...places
    .filter((p) => !isFixture(p) && p.kind !== 'door')
    .map((p) => ({ id: p.id, label: p.id + ' · ' + p.name })),
]
const preset = computed(() => placementPresets.find((p) => p.kind === create.kind))
const options = computed(() =>
  preset.value ? allPlaces.filter((p) => preset.value!.zones.includes(p.id)) : allPlaces,
)
const suggested = computed(() =>
  placementPresets.filter((p) => !props.target || p.zones.includes(props.target)),
)
const workersFor = (kind: string) =>
  info.value.workers.filter((w) => !w.bot && w.skills.split(',').includes(skillFor(kind)))

watch(
  () => create.kind,
  (_, prev) => {
    create.assignee = undefined
    const previous = placementPresets.find((p) => p.kind === prev)
    if (!create.detail.trim() || create.detail === previous?.detail)
      create.detail = preset.value?.detail ?? ''
    if (!options.value.some((p) => p.id === create.target)) create.target = ''
    if (!create.target && props.target && options.value.some((p) => p.id === props.target))
      create.target = props.target
  },
)
async function submitNew() {
  if (!options.value.some((p) => p.id === create.target) || !create.detail.trim()) {
    a.say('请选择关联位置并填写执行要求', true)
    return
  }
  if (
    await a.act(
      'task',
      { ...create, assignee: create.assignee || undefined, due: due.value?.getTime() },
      '已创建任务',
    )
  ) {
    emit('created')
    emit('close')
  }
}
</script>
<template>
  <Dialog :visible="true" @update:visible="emit('close')" header="新建后勤任务" modal>
    <form class="form" @submit.prevent="submitNew">
      <div v-if="suggested.length" class="stack gap6">
        <b>馆员摆放预设</b>
        <div class="actions">
          <Button
            v-for="p in suggested"
            :key="p.kind"
            type="button"
            size="small"
            :outlined="create.kind !== p.kind"
            :aria-pressed="create.kind === p.kind"
            @click="create.kind = p.kind"
            >{{ p.kind }}</Button
          >
        </div>
        <small v-if="preset">请核对区域和册数。陈列整理只记录执行结果，不调整馆藏副本库存。</small>
      </div>
      <label
        >关联位置（必选）<Select
          v-model="create.target"
          placeholder="搜索并选择实际执行位置"
          aria-label="关联位置"
          aria-required="true"
          show-clear
          :options="options"
          filter
          option-label="label"
          option-value="id"
          :virtual-scroller-options="preset ? undefined : { itemSize: 40 }"
      /></label>
      <div class="two">
        <label>任务类型<Select v-model="create.kind" :options="categories" /></label>
        <label
          >优先级<Select
            v-model="create.priority"
            :options="[
              { n: 1, l: '低' },
              { n: 2, l: '普通' },
              { n: 3, l: '紧急' },
            ]"
            option-label="l"
            option-value="n"
        /></label>
      </div>
      <label
        >执行要求<Textarea
          v-model="create.detail"
          required
          maxlength="450"
          rows="3"
          placeholder="说明处理范围、要求与注意事项"
      /></label>
      <div class="two">
        <label
          >计划数量<InputNumber
            v-model="create.planned"
            show-buttons
            :min="1"
            :max="200"
            :allow-empty="false"
        /></label>
        <label
          >预计工作量（点）<InputNumber
            v-model="create.weight"
            show-buttons
            :min="1"
            :max="12"
            :allow-empty="false"
        /></label>
      </div>
      <label
        >截止时间<DatePicker
          v-model="due"
          :min-date="new Date()"
          show-time
          hour-format="24"
          date-format="mm-dd"
          show-button-bar
          placeholder="默认 24 小时，紧急任务 2 小时"
      /></label>
      <RequestState v-if="loading || failed" label="可选负责人" :failed="failed" @retry="load" />
      <label v-else
        >负责人<Select
          v-model="create.assignee"
          :options="workersFor(create.kind)"
          option-label="name"
          option-value="id"
          show-clear
          placeholder="按能力、状态与负载自动分配"
      /></label>
      <Button type="submit" :disabled="!create.target || !create.detail.trim()" :loading="a.pending"
        >创建任务</Button
      >
    </form>
  </Dialog>
</template>
