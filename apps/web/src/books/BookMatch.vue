<script setup lang="ts">
import { computed } from 'vue'
import type { SearchForm } from './catalogue'
const props = defineProps<{ text: string; form: SearchForm; field: SearchForm['field'] }>()
const parts = computed(() => {
  const { q, field, author, publisher, titleWords } = props.form
  const advanced =
    props.field === 'author'
      ? author
      : props.field === 'title'
        ? titleWords
        : props.field === 'publisher'
          ? publisher
          : ''
  const words = field === 'all' || field === props.field ? q.normalize('NFKC').trim().split(/\s+/) : []
  const terms = [...words, advanced.trim()]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!terms.length) return [props.text]
  return props.text.split(new RegExp('(' + terms.join('|') + ')', 'ig'))
})
</script>
<template>
  <template v-for="(part, i) in parts" :key="i"
    ><mark v-if="i % 2">{{ part }}</mark
    ><template v-else>{{ part }}</template></template
  >
</template>
<style scoped>
mark {
  color: #4338ca;
  background: #e9e7ff;
  border-radius: 3px;
}
</style>
