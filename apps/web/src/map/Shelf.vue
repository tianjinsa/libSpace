<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import RequestState from '../components/RequestState.vue'
import { useQuery } from '../components/useQuery'
import { useRoute } from 'vue-router'
import { useApp, levels, tierCount, tierCapacity } from '../store'
import type { Book } from '../store'
import { ChevronRight } from 'lucide-vue-next'
const props = defineProps<{ id: string }>()
const a = useApp(),
  route = useRoute(),
  tier = ref(1)
watch(
  [() => props.id, () => route.query.tier],
  ([id, n], [previous]) => {
    if (n || id !== previous) tier.value = Math.max(1, Math.min(levels, Number(n) || 1))
  },
  { immediate: true },
)
const { data, failed, load } = useQuery<{ items: Book[] }>(
  () => 'books?shelf=' + encodeURIComponent(props.id),
  () => a.stamp('books'),
)
const tiers = computed(() =>
  Array.from({ length: levels }, (_, i) => {
    const n = levels - i
    const items = (data.value?.items ?? []).filter((b) => tierCount(n, b, b.allocated) > 0)
    const allocated = items.reduce((sum, b) => sum + tierCount(n, b, b.allocated), 0)
    const available = items.reduce((sum, b) => sum + tierCount(n, b, b.available), 0)
    return { n, items, allocated, available }
  }),
)
const selected = computed(() => tiers.value.find((t) => t.n === tier.value)!)
</script>
<template>
  <div class="stack gap10 shelf-titles">
    <div class="between">
      <h3>书架分层</h3>
      <small>在架 / 分配 / 容量</small>
    </div>
    <RequestState v-if="!data" label="书架分层" :failed="failed" @retry="load" />
    <template v-else>
      <div class="shelf-elevation">
        <button v-for="t in tiers" :key="t.n" :class="{ active: tier === t.n }" @click="tier = t.n">
          <b>{{ t.n }} 层</b>
          <span class="books-spines"
            ><i
              v-for="j in tierCapacity"
              :key="j"
              :class="{ stocked: j <= t.available, reserved: j <= t.allocated }"
            ></i
          ></span>
          <small>{{ t.available }} / {{ t.allocated }} / {{ tierCapacity }}</small>
        </button>
      </div>
      <b>第 {{ tier }} 层 · {{ selected.items.length }} 种</b>
      <RouterLink
        v-for="b in selected.items"
        :key="b.id"
        :to="a.link('books', { id: b.id })"
        class="between"
      >
        <div>
          <h3>{{ b.title }}</h3>
          <small
            >在架 {{ tierCount(tier, b, b.available) }} 册 · 分配
            {{ tierCount(tier, b, b.allocated) }} 格</small
          >
        </div>
        <ChevronRight />
      </RouterLink>
      <small v-if="!selected.items.length">本层暂无分配</small>
    </template>
  </div>
</template>
