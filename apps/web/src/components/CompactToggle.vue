<script setup lang="ts">
import { ChevronDown } from 'lucide-vue-next'

const open = defineModel<boolean>({ required: true })
</script>

<template>
  <button type="button" class="compact-toggle" :aria-expanded="open" @click="open = !open">
    <slot /><ChevronDown aria-hidden="true" />
  </button>
</template>

<style scoped>
.compact-toggle {
  display: none;
}
@media (max-width: 700px) {
  .compact-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 4px 8px;
    border: none;
    background: var(--soft);
    color: var(--primary);
    min-height: 36px;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
  .compact-toggle svg {
    width: 15px;
    height: 15px;
  }
  .compact-toggle[aria-expanded='true'] svg {
    rotate: 180deg;
  }
  @media (prefers-reduced-motion: no-preference) {
    .compact-toggle svg {
      transition: rotate 160ms ease-out;
    }
  }
}
</style>
