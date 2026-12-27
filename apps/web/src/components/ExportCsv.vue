<script setup lang="ts">
import { ref } from 'vue'
import { Download } from 'lucide-vue-next'
import { useApp } from '../store'
import { dateKey } from '../admin/report'
const props = defineProps<{ file: string; source: string | (() => string); disabled?: boolean }>()
const a = useApp(),
  busy = ref(false)
async function download() {
  if (busy.value || !props.source || props.disabled) return
  busy.value = true
  try {
    const { source, file } = props
    const data =
      typeof source === 'function'
        ? new Blob([source()], { type: 'text/csv;charset=utf-8' })
        : await a.api<Blob>(source + (source.includes('?') ? '&' : '?') + 'format=csv')
    if (!(data instanceof Blob) || !data.type.startsWith('text/csv'))
      throw new Error('未能获取 CSV 文件，请刷新后重试')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(data)
    link.download = file.replace(/[\\/:*?"<>|]/g, '-') + '_' + dateKey(Date.now()) + '.csv'
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  } catch (e) {
    a.error(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <Button
    type="button"
    size="small"
    class="csv-action"
    outlined
    severity="secondary"
    :aria-label="'导出' + file + ' CSV'"
    title="导出当前条件下的全部匹配记录（CSV）"
    :disabled="disabled || !source"
    :loading="busy"
    @click="download"
  >
    <Download v-if="!busy" /><span>导出 CSV</span>
  </Button>
</template>
<style scoped>
.csv-action.p-button {
  flex: none;
  white-space: nowrap;
  font-size: 13px;
  gap: 5px;
  padding: 7px 11px;
}
.csv-action svg {
  width: 15px;
  height: 15px;
}
@media (max-width: 700px) {
  .csv-action.p-button {
    padding: 7px 8px;
    font-size: 12px;
  }
  :is(
      .job-search,
      .study-summary,
      .records .section-head,
      .grouping-tools,
      .result-tools,
      .comparison-head,
      .archive .ledger-summary
    )
    .csv-action
    span {
    display: none;
  }
  :is(
      .job-search,
      .study-summary,
      .records .section-head,
      .grouping-tools,
      .result-tools,
      .comparison-head,
      .archive .ledger-summary
    )
    .csv-action.p-button {
    width: 35px;
    height: 35px;
    justify-content: center;
    padding: 0;
  }
}
@media (max-width: 370px) {
  .csv-action span {
    display: none;
  }
}
</style>
