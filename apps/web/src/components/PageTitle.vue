<script setup lang="ts">
import { ArrowDownRight } from 'lucide-vue-next'
import { skin } from '../appearance'

defineProps<{ section: string }>()
</script>

<template>
  <h1 v-if="skin === 'endfield-blue'" class="ef-heading">
    <span class="ef-caption" aria-hidden="true">
      <span class="ef-slot"
        ><i><ArrowDownRight /></i
      ></span>
      <span>{{ section }}</span>
    </span>
    <span class="ef-name"><slot /></span>
  </h1>
  <h1 v-else><slot /></h1>
</template>
