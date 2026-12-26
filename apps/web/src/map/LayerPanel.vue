<script setup lang="ts">
import { ref, onBeforeUnmount } from 'vue'
import {
  Layers,
  Map,
  LayoutGrid,
  Armchair,
  PlugZap,
  Building2,
  BookOpen,
  ChartPie,
  Clock3,
  ClipboardList,
  Check,
  X,
  ChevronDown,
} from 'lucide-vue-next'
import { layers, type Layer } from './model'
defineProps<{ internal: boolean }>()
const selected = defineModel<Layer[]>({ required: true })
const open = ref(false),
  root = ref<HTMLElement>(),
  trigger = ref<HTMLButtonElement>()
const specs = {
  综合状态: [Map, '#4f46e5'],
  功能区域: [LayoutGrid, '#8670d0'],
  座位使用: [Armchair, '#0b9674'],
  供电服务: [PlugZap, '#00849e'],
  设施环境: [Building2, '#3976bf'],
  图书库存: [BookOpen, '#008977'],
  书架容量: [ChartPie, '#446ace'],
  开放状态: [Clock3, '#c07c16'],
  后勤任务: [ClipboardList, '#a44c88'],
} as const
function toggle(l: Layer) {
  if (l === '综合状态') {
    selected.value = []
    open.value = false
  } else
    selected.value = selected.value.includes(l)
      ? selected.value.filter((v) => v !== l)
      : [...selected.value, l]
}
function dismiss() {
  open.value = false
  trigger.value?.focus()
}
function outside(e: Event) {
  if (!root.value?.contains(e.target as Node)) open.value = false
}
document.addEventListener('pointerdown', outside)
document.addEventListener('focusin', outside)
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', outside)
  document.removeEventListener('focusin', outside)
})
</script>
<template>
  <div class="layer-control" ref="root" @keydown.esc.stop="dismiss">
    <button
      class="layer-pick"
      ref="trigger"
      aria-label="地图信息图层"
      :aria-expanded="open"
      :class="{ on: selected.length }"
      @click="open = !open"
    >
      <Layers /><span>{{
        selected.length === 1 ? selected[0] : selected.length ? '信息图层' : '综合状态'
      }}</span
      ><b v-if="selected.length">{{ selected.length }}</b
      ><ChevronDown class="fold" />
    </button>
    <Transition name="lens">
      <section v-if="open" class="layer-panel" aria-label="叠加信息">
        <header>
          <strong>信息图层</strong><small>可多选</small
          ><button aria-label="收起图层" @click="open = false"><X /></button>
        </header>
        <div class="lens-grid">
          <template v-for="l in layers" :key="l">
            <button
              v-if="internal || l !== '后勤任务'"
              :style="{ '--tone': specs[l][1] }"
              :aria-pressed="l === '综合状态' ? !selected.length : selected.includes(l)"
              @click="toggle(l)"
            >
              <component :is="specs[l][0]" class="symbol" />{{ l
              }}<small v-if="l === '综合状态'">{{ selected.length ? '清除叠加' : '默认地图' }}</small
              ><Check
                v-if="selected.includes(l) || (l === '综合状态' && !selected.length)"
                class="check"
              />
            </button>
          </template>
        </div>
      </section>
    </Transition>
  </div>
</template>
<style scoped>
.layer-control {
  position: relative;
  flex: none;
}
button {
  font: inherit;
  cursor: pointer;
  color: inherit;
  background: none;
  border: none;
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
.layer-pick {
  border: 1px solid #d0d9e6;
  padding: 9px 12px;
  border-radius: 9px;
  font-weight: 550;
  font-size: 14px;
  color: #3d526b;
  background: white;
}
.layer-pick.on,
.layer-pick:hover,
.layer-pick[aria-expanded='true'] {
  background: #f3f4ff;
  border-color: #b9bcf9;
  color: #4f46e5;
}
.layer-pick b {
  font-size: 11px;
  color: #fff;
  background: #5146e5;
  border-radius: 50%;
  width: 19px;
  line-height: 19px;
}
.fold {
  width: 14px;
  opacity: 0.75;
}
.layer-panel {
  position: absolute;
  right: 0;
  top: calc(100% + 10px);
  width: min(326px, calc(100vw - 22px));
  padding: 14px;
  border: 1px solid #dbe2ed;
  border-radius: 17px;
  background: #fffffffa;
  box-shadow: 0 12px 36px #17284c23;
  max-height: 65dvh;
  overflow: auto;
}
header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 11px 3px;
}
header strong {
  font-size: 15px;
}
header button {
  padding: 3px;
  margin-left: auto;
  color: #687b93;
}
.lens-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}
.lens-grid button {
  padding: 11px 9px;
  border: 1px solid #e4eaf3;
  border-radius: 10px;
  color: #374c62;
  font-size: 13px;
  font-weight: 550;
  transition:
    background 0.15s,
    border-color 0.15s;
}
.lens-grid button:first-child {
  grid-column: 1/-1;
  margin-bottom: 3px;
}
.lens-grid button:hover {
  background: #f2f6fb;
}
.lens-grid button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--tone) 9%, white);
  border-color: color-mix(in srgb, var(--tone) 52%, white);
  color: var(--tone);
}
.symbol {
  color: var(--tone);
  width: 18px;
}
.check {
  margin-left: auto;
  width: 15px;
  stroke-width: 3;
}
.lens-enter-active,
.lens-leave-active {
  transition:
    transform 0.16s,
    opacity 0.16s;
}
.lens-enter-from,
.lens-leave-to {
  transform: translateY(-6px);
  opacity: 0;
}
@media (max-width: 820px) {
  .layer-panel {
    right: -50px;
  }
  .layer-pick {
    padding: 8px;
    gap: 5px;
    font-size: 13px;
  }
  .fold {
    display: none;
  }
}
@media (max-width: 440px) {
  .layer-pick span {
    display: none;
  }
}
</style>
