<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Search, RotateCcw, Check, ChevronDown, SlidersHorizontal } from 'lucide-vue-next'
import { bookFields, bookStates, bookOrders, type BookFacet } from '../store'
import type { SearchForm } from './catalogue'
const props = defineProps<{
  form: SearchForm
  facets: BookFacet[]
  total: number
  editions: number
  loading: boolean
  ready: boolean
  deep: boolean
}>()
const emit = defineEmits<{ toggle: []; update: [Partial<SearchForm>]; clear: []; search: [] }>()
const advancedFields = [
  ['titleWords', '书名', 160],
  ['author', '作者', 80],
  ['publisher', '出版社', 100],
] as const
const activeCount = computed(
  () =>
    [
      props.form.titleWords,
      props.form.author,
      props.form.publisher,
      props.form.yearFrom || props.form.yearTo,
    ].filter((s) => s.trim()).length,
)
const expanded = computed(() => props.form.expanded)
const advanced = ref<HTMLElement>()
watch(
  expanded,
  (open) => {
    if (open) advanced.value?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)
const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }))
const fields = options(bookFields),
  orders = options(bookOrders)
const hint = computed(
  () =>
    ({
      all: '书名、作者或编号',
      isbn: '输入 ISBN 或版本号，可省略连字符',
      id: '例如 BK0001',
      shelf: '例如 F05-BK007',
      title: '输入书名或其中几个字',
      author: '输入作者姓名',
      category: '输入学科或分类名称',
      publisher: '输入出版机构名称',
      summary: '查找简介中的关键词',
    })[props.form.field],
)
function choices(key: 'floor' | 'category') {
  const other = key === 'floor' ? 'category' : 'floor'
  const counts = new Map<string, number>()
  let total = 0
  for (const row of props.facets) {
    if (props.form[other] && row[other] !== props.form[other]) continue
    total += row.n
    counts.set(row[key], (counts.get(row[key]) ?? 0) + row.n)
  }
  const current = props.form[key]
  if (current && !counts.has(current)) counts.set(current, 0)
  const list = [...counts]
    .sort(([a], [b]) => a.localeCompare(b, 'zh-CN'))
    .map(([value, n]) => ({
      value,
      n,
      label:
        key === 'category'
          ? value
          : value === 'internal'
            ? '仅内部馆藏'
            : value + ' · ' + Number(value.slice(1)) + ' 楼',
    }))
  return [{ value: '', label: key === 'floor' ? '全部楼层' : '全部分类', n: total }, ...list]
}
const categories = computed(() => choices('category')),
  floors = computed(() => choices('floor'))
</script>
<template>
  <section class="panel search-panel" aria-label="馆藏检索条件">
    <h2 class="filter-title"><SlidersHorizontal />检索条件</h2>
    <form class="book-search" role="search" @submit.prevent="emit('search')">
      <div class="query">
        <Select
          :model-value="form.field"
          :options="fields"
          option-label="label"
          option-value="value"
          aria-label="检索字段"
          @update:model-value="emit('update', { field: $event })"
        >
          <template #value
            ><span class="long-field">{{ bookFields[form.field] }}</span
            ><span class="short-field">{{
              form.field === 'all' ? '综合' : form.field === 'isbn' ? 'ISBN' : bookFields[form.field]
            }}</span></template
          >
        </Select>
        <InputText
          :model-value="form.q"
          type="search"
          autocomplete="off"
          :maxlength="160"
          :placeholder="form.exact ? '完整字段值' : hint"
          aria-label="图书检索"
          @update:model-value="emit('update', { q: $event ?? '' })"
        />
      </div>
      <Button type="submit" aria-label="搜索"><Search /><span>搜索</span></Button>
    </form>
    <div class="conditions">
      <h3 class="filter-caption">馆藏状态</h3>
      <div class="states" role="group" aria-label="馆藏状态">
        <button
          v-for="(label, key) in bookStates"
          :key="key"
          :aria-pressed="form.state === key"
          @click="emit('update', { state: key })"
        >
          {{ label }}
        </button>
      </div>
      <h3 class="filter-caption">分类与楼层</h3>
      <div class="facets" :class="{ 'with-facets': expanded || form.category || form.floor }">
        <button
          class="plain advanced-btn"
          :aria-expanded="expanded"
          aria-controls="book-advanced"
          @click="emit('toggle')"
        >
          <ChevronDown /><span v-if="!expanded" class="facet-label">分类与</span
          >{{ expanded ? '收起高级检索' : '高级检索'
          }}<span v-if="activeCount">({{ activeCount }})</span>
        </button>
        <Select
          :model-value="form.category"
          :options="categories"
          option-label="label"
          option-value="value"
          placeholder="全部分类"
          aria-label="馆藏分类"
          @update:model-value="emit('update', { category: $event })"
        >
          <template #option="{ option }"
            ><span class="facet-row"
              >{{ option.label }}<small v-if="ready">{{ option.n }} 版</small></span
            ></template
          >
        </Select>
        <Select
          :model-value="form.floor"
          :options="floors"
          option-label="label"
          option-value="value"
          placeholder="全部楼层"
          aria-label="馆藏楼层"
          @update:model-value="emit('update', { floor: $event })"
        >
          <template #option="{ option }"
            ><span class="facet-row"
              >{{ option.label }}<small v-if="ready">{{ option.n }} 版</small></span
            ></template
          >
        </Select>
        <button class="plain reset" @click="emit('clear')"><RotateCcw />重置</button>
      </div>
    </div>
    <div
      ref="advanced"
      v-show="expanded"
      id="book-advanced"
      class="advanced"
      @keydown.enter.prevent="emit('search')"
    >
      <label v-for="[key, label, max] of advancedFields" :key="key"
        >{{ label }}
        <InputText
          type="search"
          :model-value="form[key]"
          :maxlength="max"
          :placeholder="'输入' + label"
          @update:model-value="emit('update', { [key]: $event ?? '' })"
        />
      </label>
      <div class="year-input">
        <span>出版年份</span>
        <div class="row gap6">
          <InputText
            aria-label="出版起年"
            type="text"
            inputmode="numeric"
            :model-value="form.yearFrom"
            maxlength="4"
            placeholder="起年"
            @update:model-value="emit('update', { yearFrom: $event ?? '' })"
          />
          <span>至</span>
          <InputText
            aria-label="出版止年"
            type="text"
            inputmode="numeric"
            :model-value="form.yearTo"
            maxlength="4"
            placeholder="止年"
            @update:model-value="emit('update', { yearTo: $event ?? '' })"
          />
        </div>
      </div>
      <div class="between advanced-help">
        <small
          >所有条件同时生效，年份含起止年，可只填一端。{{
            form.exact ? '文字字段完整匹配。' : '文字字段按包含匹配。'
          }}</small
        >
        <button
          class="plain"
          @click="
            emit('update', { titleWords: '', author: '', publisher: '', yearFrom: '', yearTo: '' })
          "
        >
          清空高级条件
        </button>
      </div>
    </div>
  </section>
  <div class="result-tools between">
    <div class="summary" role="status">
      <template v-if="deep"><button class="plain" @click="emit('clear')">查看全部馆藏</button></template>
      <template v-else>
        <template v-if="ready">
          <span v-if="form.grouped"
            ><strong>{{ total.toLocaleString() }}</strong> 个书名</span
          >
          <span
            ><strong>{{ (form.grouped ? editions : total).toLocaleString() }}</strong> 个版本</span
          >
        </template>
        <small class="refreshing" :class="{ pending: loading }" aria-live="polite">{{
          loading ? '检索中…' : ''
        }}</small>
      </template>
    </div>
    <slot />
    <div v-if="!deep" class="display-options">
      <button
        class="merge"
        role="checkbox"
        :aria-checked="form.exact"
        @click="emit('update', { exact: !form.exact })"
        title="完整匹配一个字段，不拆分关键词"
      >
        <i><Check v-if="form.exact" /></i>精确匹配
      </button>
      <button
        class="merge"
        role="checkbox"
        :aria-checked="form.grouped"
        @click="emit('update', { grouped: !form.grouped })"
      >
        <i><Check v-if="form.grouped" /></i>合并同名
      </button>
      <Select
        :model-value="form.sort"
        :options="orders"
        option-label="label"
        option-value="value"
        aria-label="结果排序"
        @update:model-value="emit('update', { sort: $event })"
      >
        <template #dropdownicon><ChevronDown /></template>
      </Select>
    </div>
  </div>
</template>
<style scoped>
.advanced {
  display: grid;
  gap: 10px 16px;
  grid-template-columns: 1.2fr 1fr 1fr minmax(180px, 1fr);
  background: #f8fafc;
  padding: 14px 14px 8px;
  border-radius: 10px;
}
.advanced .p-inputtext {
  width: 100%;
  min-width: 0;
}
.year-input {
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: #475569;
}
.year-input .row {
  flex-wrap: nowrap;
}
.advanced-help {
  grid-column: 1/-1;
}
.advanced-help button,
.advanced-btn {
  color: var(--primary);
  font-size: 0.93rem;
  gap: 5px;
}
.advanced-btn[aria-expanded='true'] {
  background: #eef2ff;
}
.advanced-btn[aria-expanded='true'] svg {
  rotate: 180deg;
}
.advanced-btn svg {
  width: 16px;
}
@media (max-width: 1000px) {
  .advanced {
    grid-template-columns: 1fr 1fr;
  }
  .facets {
    width: 100%;
  }
  .facets .p-select {
    flex: 1;
  }
}
@media (max-width: 560px) {
  .advanced {
    padding: 10px;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 10px;
  }
  .advanced label:first-child,
  .year-input {
    grid-column: 1/-1;
  }
  .advanced-btn svg {
    display: block;
  }
  .advanced-help {
    align-items: flex-start;
    flex-direction: column;
    gap: 3px;
  }
  .advanced-help button {
    padding: 0;
  }
  .advanced-btn {
    padding: 4px 0;
    gap: 0;
  }
  .facets .p-select {
    font-size: 13px;
  }
}
.short-field {
  display: none;
}
.search-panel {
  padding: 18px 20px;
  gap: 15px;
}
.book-search,
.query,
.states,
.conditions,
.facets,
.display-options,
.merge,
.summary,
.facet-row {
  display: flex;
  align-items: center;
}
.book-search,
.facets {
  gap: 10px;
}
.query {
  flex: 1;
  min-width: 0;
  border: 1px solid #cbd5e1;
  border-radius: 10px;
  background: #fff;
  overflow: hidden;
}
.query:focus-within {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px #4f46e512;
}
.query .p-select,
.query .p-inputtext,
.display-options .p-select {
  border: none;
  background: none;
  box-shadow: none;
}
.query .p-select {
  width: 140px;
  flex: none;
  align-items: center;
}
.query .p-inputtext {
  width: 0;
  flex: 1;
  font-size: 1.06rem;
  min-width: 0;
  height: 44px;
  padding-left: 16px;
}
.query:deep(.p-select-dropdown) {
  border-right: 1px solid var(--line);
  height: 22px;
  align-self: center;
}
.book-search .p-button {
  height: 46px;
  min-width: 112px;
}
.conditions {
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}
.states {
  gap: 5px;
}
.states button,
.merge {
  border: 0;
  color: #475569;
  background: transparent;
  padding: 9px 15px;
  border-radius: 8px;
  white-space: nowrap;
}
.states button:hover,
.merge:hover {
  color: var(--primary);
}
.states button[aria-pressed='true'] {
  color: #4338ca;
  background: #eef2ff;
  font-weight: 600;
}
.facets .p-select {
  width: 150px;
  align-items: center;
}
.facet-row {
  justify-content: space-between;
  gap: 20px;
  flex: 1;
}
.facet-row small {
  font-variant-numeric: tabular-nums;
}
.reset {
  gap: 5px;
}
.reset .lucide {
  width: 15px;
}
.summary {
  gap: 10px;
  flex-wrap: wrap;
}
.summary .refreshing {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
}
.summary:has(.pending) strong {
  color: var(--primary);
}
.summary strong {
  font-size: 1.15rem;
  font-variant-numeric: tabular-nums;
}
.summary span + span {
  border-left: 1px solid #cbd5e1;
  padding-left: 10px;
}
.display-options {
  gap: 10px;
}
.merge {
  gap: 7px;
  padding: 7px;
}
.merge i {
  display: grid;
  place-items: center;
  border-radius: 4px;
  width: 16px;
  height: 16px;
  border: 1px solid #94a3b8;
  background: white;
}
.merge[aria-checked='true'] i {
  color: white;
  background: var(--primary);
  border-color: var(--primary);
}
.merge svg {
  width: 13px;
  height: 13px;
  stroke-width: 3;
}
.display-options :deep(.p-select-label) {
  padding-right: 0;
}
.display-options .p-select:focus-within {
  outline: 2px solid var(--primary);
}
.result-tools {
  flex-wrap: wrap;
  gap: 6px;
  margin: -4px 0;
}
@media (max-width: 1100px) {
  .states button {
    padding: 9px 11px;
  }
  .facets .p-select {
    width: 128px;
  }
}
@media (max-width: 768px) {
  .search-panel {
    padding: 12px;
    gap: 12px;
  }
  .states,
  .facets {
    width: 100%;
  }
  .states {
    justify-content: space-between;
    gap: 0;
  }
  .states button {
    flex: 1;
    padding: 9px 4px;
    font-size: 0.94rem;
  }
  .facets {
    gap: 8px;
  }
  .facets .p-select {
    flex: 1;
    width: 0;
  }
  .query .p-select {
    width: 112px;
  }
  .book-search .p-button {
    min-width: 48px;
  }
  .book-search .p-button span {
    display: none;
  }
  .query .p-inputtext {
    padding: 8px 10px;
    font-size: 16px;
  }
  .reset {
    padding: 5px;
  }
  .result-tools {
    margin: 0;
  }
  .display-options {
    gap: 4px;
  }
  .summary,
  .display-options {
    font-size: 0.92rem;
  }
  .summary strong {
    font-size: 1.02rem;
  }
  .display-options :deep(.p-select-label) {
    padding: 8px 0;
  }
  .display-options :deep(.p-select-dropdown) {
    width: 22px;
  }
  .merge {
    gap: 5px;
    padding: 6px;
  }
}
@media (max-width: 510px) {
  .summary {
    gap: 8px;
  }
  .display-options {
    width: 100%;
    justify-content: space-between;
  }
  .merge {
    padding-left: 0;
  }
  .long-field {
    display: none;
  }
  .short-field {
    display: inline;
  }
  .query .p-select {
    width: 96px;
  }
  .query .p-inputtext {
    font-size: 14px;
  }
  .query:deep(.p-select-label) {
    padding-right: 0 !important;
  }
  .query .p-inputtext::placeholder {
    text-overflow: ellipsis;
  }
  .query:deep(.p-select-label),
  .facets :deep(.p-select-label) {
    padding: 8px 2px 8px 6px;
  }
  .query:deep(.p-select-dropdown),
  .facets :deep(.p-select-dropdown) {
    width: 24px;
  }
  .book-search {
    gap: 7px;
  }
}
@media (max-width: 365px) {
  .display-options {
    flex-wrap: wrap;
  }
  .query .p-select {
    width: 88px;
  }
  .states button {
    font-size: 0.85rem;
    padding-inline: 2px;
  }
  .facets {
    gap: 4px;
  }
  .reset {
    font-size: 0.88rem;
  }
}
@media (max-width: 470px) {
  .facets {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 6px 10px;
  }
  .facets .p-select {
    width: 100%;
  }
  .facets .advanced-btn {
    grid-column: 1;
    grid-row: 2;
    justify-self: start;
    padding: 5px;
  }
  .facets .advanced-btn svg {
    display: block;
  }
  .facets .reset {
    grid-column: 2;
    grid-row: 2;
    justify-self: end;
  }
  .search-panel {
    gap: 8px;
  }
  .conditions {
    gap: 7px;
  }
  .advanced-help {
    flex-direction: row;
    align-items: center;
  }
  .advanced {
    gap: 6px;
  }
}
.filter-title,
.filter-caption {
  display: none;
}
@container catalogue (min-width:960px) {
  .search-panel {
    grid-column: 1;
    grid-row: 1 / -1;
    position: sticky;
    top: 14px;
    max-height: calc(100dvh - 110px);
    overflow-y: auto;
    scrollbar-width: thin;
    padding: 18px;
    gap: 16px;
  }
  .search-panel > * {
    flex-shrink: 0;
  }
  .filter-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 1.12rem;
    min-height: 28px;
  }
  .filter-title svg {
    color: var(--primary);
  }
  .facets .reset {
    position: absolute;
    right: 14px;
    top: 15px;
    font-size: 0.94rem;
  }
  .book-search,
  .conditions {
    flex-direction: column;
    align-items: stretch;
  }
  .book-search .p-button {
    height: 40px;
  }
  .query {
    flex: none;
  }
  .query .p-inputtext {
    padding: 8px 10px;
    height: 42px;
    font-size: 1rem;
  }
  .query .p-select {
    width: 104px;
  }
  .query:deep(.p-select-label) {
    padding-right: 0;
  }
  .query:deep(.p-select-dropdown) {
    width: 25px;
  }
  .short-field {
    display: inline;
  }
  .long-field {
    display: none;
  }
  .conditions {
    gap: 10px;
    padding-top: 16px;
    border-top: 1px solid var(--line);
  }
  .filter-caption {
    display: block;
    font-size: 0.97rem;
    color: #334155;
  }
  .states,
  .facets {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .states {
    margin-bottom: 8px;
  }
  .states button {
    border: 1px solid var(--line);
    padding: 9px 4px;
    font-size: 0.94rem;
  }
  .states button[aria-pressed='true'] {
    border-color: #bfc4fb;
  }
  .facets .p-select {
    width: 100%;
    min-height: 39px;
    font-size: 0.94rem;
  }
  .facets :deep(.p-select-dropdown) {
    width: 26px;
  }
  .facets :deep(.p-select-label) {
    padding-right: 0;
  }
  .facets .advanced-btn {
    order: 1;
    grid-column: 1/-1;
    margin-top: 10px;
    min-height: 40px;
    border: 1px solid #dbe2fa;
    color: var(--primary);
    font-size: 1rem;
  }
  .advanced {
    grid-template-columns: 1fr 1fr;
    gap: 12px 10px;
    padding: 0;
    background: transparent;
  }
  .advanced label:first-child,
  .advanced .year-input {
    grid-column: 1/-1;
  }
  .advanced label,
  .year-input {
    font-size: 0.94rem;
  }
  .advanced-help {
    align-items: start;
    flex-direction: column;
    gap: 3px;
  }
  .advanced-help button {
    padding: 0;
  }
  .result-tools {
    grid-column: 2;
    margin: 0;
    min-width: 0;
  }
  .display-options {
    gap: 8px;
  }
  .display-options .p-select {
    background: white;
    border: 1px solid var(--line);
    align-items: center;
    min-height: 38px;
  }
}
@container catalogue (min-width: 960px) and (max-width: 1070px) {
  .display-options {
    width: 100%;
    justify-content: flex-end;
  }
}
@container catalogue (max-width: 640px) {
  .display-options {
    width: 100%;
    justify-content: space-between;
  }
}
.facet-label {
  display: none;
}
@media (max-width: 700px) {
  .search-panel .facet-label {
    display: inline;
  }
  .search-panel .facets:not(.with-facets) .p-select {
    display: none;
  }
  .search-panel .facets {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
  }
  .search-panel .facets .p-select {
    width: 100%;
  }
  .search-panel .facets .advanced-btn {
    justify-self: start;
    grid-column: 1;
    grid-row: 1;
    padding: 4px 0;
    gap: 0;
    font-size: 12px;
    white-space: nowrap;
  }
  .search-panel .facets .reset {
    grid-column: 2;
    grid-row: 1;
    justify-self: end;
  }
}
</style>
