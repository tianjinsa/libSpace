<script setup lang="ts">
import { ref, watch } from 'vue'
import PageBar from '../components/PageBar.vue'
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
          if (seq !== request) return
          const last = Math.max(1, Math.ceil(next.total / 12))
          if (page.value > last) page.value = last
          else data.value = next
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
  <div class="stack gap10 internal-stack">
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
          <b :title="b.title">{{ b.title }}</b>
          <p>
            <small>{{ b.id }} · 可取 {{ b.available }} / {{ b.qty }}</small>
          </p>
        </div>
        <ChevronRight />
      </RouterLink>
      <PageBar v-model:page="page" :total="data.total" :rows="12" />
    </template>
    <small v-if="loading && !data">正在读取库存…</small>
  </div>
</template>
<style scoped>
.internal-stack .list-row > div {
  min-width: 0;
}
.internal-stack .list-row b {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.internal-stack .list-row svg {
  flex: none;
}
</style>
