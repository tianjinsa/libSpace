<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Warehouse, BookOpen } from 'lucide-vue-next'
import { useApp } from '../store'
import PageTitle from '../components/PageTitle.vue'
import { vIndicator } from '../endfield/indicator'
import { headings } from './ui'
import Ledger from './Ledger.vue'
const a = useApp(),
  r = useRoute(),
  router = useRouter()
const tabs = ['receipts', 'copies', 'loans', 'losses'] as const
const view = computed(() => tabs.find((t) => t === r.query.tab) ?? 'receipts')
</script>
<template>
  <section class="content trace-page paged">
    <div class="section-head">
      <PageTitle section="Asset records">资产追溯</PageTitle>
      <div class="actions">
        <Button size="small" outlined severity="secondary" @click="router.push(a.link('books'))"
          ><BookOpen />馆藏管理</Button
        ><Button size="small" outlined severity="secondary" @click="router.push(a.link('supplies'))"
          ><Warehouse />备品仓库</Button
        >
      </div>
    </div>
    <div v-indicator class="tabs trace-tabs">
      <button
        v-for="t in tabs"
        :key="t"
        :class="{ active: t === view }"
        :aria-pressed="t === view"
        @click="router.replace(a.link('trace', { tab: t }))"
      >
        {{ headings[t] }}
      </button>
    </div>
    <Ledger :key="r.fullPath" :view="view" />
  </section>
</template>
<style>
.trace-page .section-head {
  gap: 8px;
}
.trace-tabs.tabs {
  flex: none;
}
@media (max-width: 700px) {
  .content.trace-page {
    gap: 10px;
    padding-block: 10px;
  }
  .trace-page h1 {
    font-size: 19px;
  }
  .trace-page .section-head .p-button {
    font-size: 12px;
    padding: 7px;
  }
  .trace-tabs.tabs {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0;
  }
  .trace-tabs.tabs button {
    padding: 9px 0;
    font-size: 13px;
    min-width: 0;
  }
  :root .page .trace-tabs.tabs button::after {
    display: none;
  }
  :root .page .trace-tabs.tabs button.active {
    box-shadow: inset 0 -2px var(--primary);
  }
}
</style>
