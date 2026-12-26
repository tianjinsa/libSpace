<script setup lang="ts">
import Paginator from 'primevue/paginator'
import PageJump from './PageJump.vue'
defineProps<{ total: number; rows: number }>()
const page = defineModel<number>('page', { required: true })
</script>
<template>
  <Paginator
    v-if="total > rows"
    :first="(page - 1) * rows"
    :rows="rows"
    :total-records="total"
    :page-link-size="3"
    @page="page = $event.page + 1"
  >
    <template #end>
      <PageJump v-model:page="page" :pages="Math.ceil(total / rows)" />
    </template>
  </Paginator>
</template>
