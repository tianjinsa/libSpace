<script setup lang="ts">
import { AlertCircle, LoaderCircle } from 'lucide-vue-next'
defineProps<{ label: string; failed?: boolean }>()
defineEmits<{ retry: [] }>()
</script>
<template>
  <div class="request-state" :role="failed ? 'alert' : 'status'" :aria-busy="!failed">
    <template v-if="failed">
      <AlertCircle class="warning" />
      <span>{{ label }}加载失败，请检查连接。</span>
      <Button size="small" text @click="$emit('retry')">重新加载</Button>
    </template>
    <template v-else>
      <LoaderCircle class="reading" />
      <span>正在加载{{ label }}…</span>
    </template>
  </div>
</template>
<style scoped>
.request-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--muted);
  padding: 24px 8px;
  font-size: 14px;
}
.request-state svg {
  width: 18px;
  height: 18px;
  flex: none;
}
.reading {
  color: var(--primary);
  animation: reading 1s linear infinite;
}
@keyframes reading {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .reading {
    animation: none;
  }
}
</style>
