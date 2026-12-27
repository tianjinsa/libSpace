<script setup lang="ts">
import { useApp, day } from '../store'
import { dateKey } from '../admin/report'
const after = defineModel<string>('after', { required: true }),
  before = defineModel<string>('before', { required: true })
const a = useApp()
function range(n: number) {
  after.value = n ? dateKey(a.now - (n - 1) * day) : ''
  before.value = n ? dateKey(a.now) : ''
}
</script>
<template>
  <div class="range">
    <InputText v-model="after" type="date" aria-label="开始日期" /><span>至</span
    ><InputText v-model="before" type="date" aria-label="结束日期" />
  </div>
  <div class="ranges">
    <button
      v-for="n in [1, 7, 30]"
      :key="n"
      type="button"
      :class="{
        chosen: before === dateKey(a.now) && after === dateKey(a.now - (n - 1) * day),
      }"
      @click="range(n)"
    >
      {{ n === 1 ? '今天' : '近 ' + n + ' 天' }}
    </button>
  </div>
</template>
<style scoped>
.range,
.ranges {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  font-size: 13px;
  color: var(--muted);
}
.range input {
  width: 142px;
  min-width: 0;
}
.ranges {
  gap: 2px;
}
.ranges button {
  border: 0;
  background: var(--soft);
  color: var(--ink);
  padding: 8px 10px;
  font-size: 13px;
}
.ranges button.chosen,
.ranges button:hover {
  background: var(--primary);
  color: white;
}

@container ledger (max-width:620px) {
  .range {
    flex: 1 0 100%;
    gap: 5px;
  }
  .range input {
    width: 0;
    flex: 1;
    padding-inline: 5px;
  }
  .ranges button {
    font-size: 12px;
    padding: 8px;
  }
}
</style>
