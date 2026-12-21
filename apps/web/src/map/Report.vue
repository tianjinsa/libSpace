<script setup lang="ts">
import { ref, watch } from 'vue'
import { useApp, liftCode, problemKinds, formatTime, nameOf } from '../store'
import type { Issue } from '../store'
const target = defineModel<string>({ required: true })
const a = useApp(),
  kind = ref('供电'),
  detail = ref(''),
  issues = ref<Issue[]>([]),
  loading = ref(false),
  ready = ref(false),
  blocking = ref(false)
watch(target, async (id) => {
  if (!id) return
  kind.value = liftCode(id) ? '电梯' : '供电'
  detail.value = ''
  issues.value = []
  blocking.value = !!liftCode(id)
  loading.value = true
  ready.value = false
  try {
    const result = await a.api<Issue[]>('related?target=' + encodeURIComponent(id))
    if (id === target.value) {
      issues.value = result
      ready.value = true
    }
  } catch (e) {
    a.error(e)
  } finally {
    loading.value = false
  }
})
async function submit() {
  if (
    await a.act(
      'issue',
      {
        target: target.value,
        kind: kind.value,
        detail: detail.value.trim(),
        ...(a.role === 'admin' ? { blocking: blocking.value } : {}),
      },
      '已提交，系统将自动派单',
    )
  )
    target.value = ''
}
</script>
<template>
  <Dialog modal :visible="!!target" header="上报问题" @update:visible="target = ''">
    <form class="form" @submit.prevent="submit">
      <strong>{{ nameOf(target) }} · {{ target }}</strong>
      <div class="note" :class="{ warn: issues.length }">
        <b>{{
          loading
            ? '正在核对附近问题…'
            : !ready
              ? '查询失败，请关闭后重试'
              : issues.length
                ? '与此位置相关的未解决问题'
                : '此位置及上级区域暂无未解决问题'
        }}</b>
        <p v-for="item in issues" :key="item.id">
          {{ item.target }} · {{ item.kind }} · {{ item.detail }} · {{ item.status }} ·
          {{ formatTime(item.created) }}
        </p>
      </div>
      <label>问题类型<Select v-model="kind" :options="problemKinds" /></label>
      <label
        >具体情况<Textarea
          v-model="detail"
          rows="3"
          required
          maxlength="450"
          placeholder="请描述现象和影响范围"
      /></label>
      <label v-if="a.role === 'admin'" class="inline"
        ><ToggleSwitch v-model="blocking" />停用受影响资源并取消相关预约</label
      >
      <Button type="submit" :disabled="!ready || !detail.trim()" :loading="a.pending">提交问题</Button>
    </form></Dialog
  >
</template>
