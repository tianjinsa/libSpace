<script setup lang="ts">
import { ref, watch } from 'vue'
import Paginator from 'primevue/paginator'
import { Search, ChevronRight } from 'lucide-vue-next'
import { useApp } from '../store'
const props = defineProps<{ id: string }>()
const a = useApp()
type Stack = {
  total: number
  count: number
  items: { id: string; title: string; qty: number; available: number }[]
}
const data = ref<Stack>(),
  q = ref(''),
  page = ref(1),
  loading = ref(false)
let request = 0
watch([q], () => (page.value = 1))
watch(
  [() => props.id, q, page, () => a.stamp('books')],
  (_, __, cleanup) => {
    const seq = ++request
    const timer = window.setTimeout(
      async () => {
        loading.value = true
        try {
          const params = new URLSearchParams({ id: props.id, q: q.value, page: String(page.value) })
          const next = await a.api<Stack>('storage?' + params)
          if (seq === request) data.value = next
        } catch (e) {
          a.error(e)
        } finally {
          if (seq === request) loading.value = false
        }
      },
      q.value ? 180 : 0,
    )
    cleanup(() => window.clearTimeout(timer))
  },
  { immediate: true },
)
</script>
<template>
  <div class="stack gap10">
    <h3>内部书库</h3>
    <div class="search">
      <Search /><InputText v-model="q" placeholder="检索此架馆藏" maxlength="80" type="search" />
    </div>
    <template v-if="data">
      <small>{{ data.total }} 种 · 在库 {{ data.count }} 册，含预留及补货副本</small>
      <RouterLink
        v-for="b in data.items"
        :key="b.id"
        class="between list-row"
        :to="a.link('books', { id: b.id })"
      >
        <div>
          <b>{{ b.title }}</b>
          <p>
            <small>{{ b.id }} · 可取 {{ b.available }} / {{ b.qty }}</small>
          </p>
        </div>
        <ChevronRight />
      </RouterLink>
      <Paginator
        v-if="data.total > 12"
        :first="(page - 1) * 12"
        :rows="12"
        :total-records="data.total"
        template="PrevPageLink CurrentPageReport NextPageLink"
        @page="(e) => (page = e.page + 1)"
      />
    </template>
    <small v-if="loading">正在读取库存…</small>
  </div>
</template>
