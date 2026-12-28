<script setup lang="ts">
import { ref, watch } from 'vue'
import { QrCode } from 'lucide-vue-next'
import { terminalInterval, useApp } from '../store'
import { useQuery } from '../components/useQuery'
import RequestState from '../components/RequestState.vue'

const a = useApp()
const open = ref(false)
const seconds = ref<number | null>(null)
const { data, load, failed } = useQuery<{ seconds: number }>(() =>
  open.value ? 'terminal/settings' : '',
)
watch(data, (v) => {
  seconds.value = v?.seconds ?? null
})
async function save() {
  if (seconds.value == null || a.pending) return
  if (await a.act('terminal/settings', { seconds: seconds.value }, '公共终端签到码刷新时间已更新'))
    open.value = false
}
</script>
<template>
  <Button outlined severity="secondary" size="small" @click="open = true"><QrCode />签到码设置</Button>
  <Dialog v-model:visible="open" modal header="公共终端签到码">
    <RequestState v-if="!data" label="刷新时间" :failed="failed" @retry="load" />
    <form v-else class="form" @submit.prevent="save">
      <label
        >刷新间隔（秒）
        <InputNumber
          v-model="seconds"
          aria-label="刷新间隔（秒）"
          :min="terminalInterval.min"
          :max="terminalInterval.max"
          :allow-empty="false"
          :use-grouping="false"
          show-buttons
        />
      </label>
      <small
        >{{ terminalInterval.min }} 至
        {{
          terminalInterval.max
        }}
        秒，学生签到和员工打卡共用。修改间隔后，旧码立即失效，已连接的公共终端会自动换码。</small
      >
      <div class="between wrap">
        <Button type="button" text severity="secondary" @click="seconds = terminalInterval.default"
          >恢复默认 {{ terminalInterval.default }} 秒</Button
        >
        <Button
          type="submit"
          :disabled="seconds == null || seconds === data.seconds"
          :loading="a.pending"
          >保存设置</Button
        >
      </div>
    </form>
  </Dialog>
</template>
