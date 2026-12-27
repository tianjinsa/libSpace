<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import { RouterLink } from 'vue-router'
import { ref, watch } from 'vue'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'
import PageBar from '../components/PageBar.vue'
import { Search, ChevronRight } from 'lucide-vue-next'
import { useApp } from '../store'
const props = defineProps<{ id: string }>()
const a = useApp()
type Stack = {
  total: number
  count: number
  items: { id: string; title: string; restriction?: string; qty: number; available: number }[]
}
const q = ref(''),
  page = ref(1)
watch([() => props.id, q], () => (page.value = 1))
const { data, failed, load, path } = useQuery<Stack>(
  () => 'storage?' + new URLSearchParams({ id: props.id, q: q.value, page: String(page.value) }),
  () => a.stamp('books'),
  160,
)
watch(data, (next) => {
  if (next) page.value = Math.min(page.value, Math.max(1, Math.ceil(next.total / 12)))
})
</script>
<template>
  <div class="stack gap10 internal-stack">
    <div class="between">
      <h3>内部书库</h3>
      <ExportCsv
        v-if="a.role === 'admin'"
        :file="'内部书库-' + id"
        :source="path"
        :disabled="!data?.total || failed"
      />
    </div>
    <div class="search">
      <Search /><InputText v-model="q" placeholder="检索此架馆藏" maxlength="80" type="search" />
    </div>
    <template v-if="data">
      <small>{{ data.total }} 种 · 在库 {{ data.count }} 册，含预留及补货副本</small>
      <component
        :is="b.restriction ? 'div' : RouterLink"
        v-for="b in data.items"
        :key="b.id"
        class="between list-row"
        :to="a.link('books', { id: b.id })"
      >
        <div>
          <b :title="b.title">{{ b.title }}</b>
          <p>
            <small>{{ b.id }} · {{ b.restriction || '可取' }} {{ b.available }} / {{ b.qty }}</small>
          </p>
        </div>
        <ChevronRight v-if="!b.restriction" />
      </component>
      <PageBar v-model:page="page" :total="data.total" :rows="12" />
    </template>
    <RequestState v-else label="书库库存" :failed="failed" @retry="load" />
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
