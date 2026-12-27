<script setup lang="ts">
import { vIndicator } from '../endfield/indicator'
import { LayoutGrid, List } from 'lucide-vue-next'
const list = defineModel<boolean>({ required: true })
</script>
<template>
  <div v-indicator class="result-view" role="group" aria-label="显示方式">
    <button type="button" :aria-pressed="!list" @click="list = false"><LayoutGrid />卡片</button>
    <button type="button" :aria-pressed="list" @click="list = true"><List />列表</button>
  </div>
</template>
<style scoped>
.result-view {
  flex: none;
  display: inline-flex;
  border: 1px solid #d8dfeb;
  border-radius: 9px;
  background: #fff;
  padding: 3px;
  gap: 2px;
}
.result-view button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  background: transparent;
  border: 0;
  border-radius: 6px;
  font-size: 0.92rem;
  color: #52647b;
  padding: 6px 9px;
  white-space: nowrap;
  min-height: 30px;
}
.result-view button[aria-pressed='true'] {
  background: #eef2ff;
  color: #4338ca;
  font-weight: 600;
}
.result-view button:hover {
  color: var(--primary);
}
.result-view svg {
  width: 15px;
  height: 15px;
}
@media (max-width: 540px) {
  .result-view button {
    padding: 5px 7px;
    gap: 4px;
  }
}
</style>
