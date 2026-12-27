<script setup lang="ts">
import { Check, Monitor } from 'lucide-vue-next'
import { skin, changeSkin } from '../appearance'
const opened = defineModel<boolean>({ required: true })
const choices = [
  { id: 'endfield-blue', title: '简约凌厉', detail: '默认 · 信号蓝 · 工业风' },
  { id: 'classic', title: 'LibSpace 经典', detail: '靛蓝 · 柔和圆角' },
] as const
</script>
<template>
  <Dialog
    v-model:visible="opened"
    modal
    header="界面设置"
    class="appearance-dialog"
    :style="{ width: 'min(500px,94vw)' }"
    dismissable-mask
  >
    <h3 id="skin-label">样式风格</h3>
    <div class="skin-grid" role="group" aria-labelledby="skin-label">
      <button
        v-for="choice in choices"
        :key="choice.id"
        :aria-pressed="skin === choice.id"
        :aria-label="choice.title"
        :class="choice.id"
        @click="changeSkin(choice.id)"
      >
        <span class="preview" aria-hidden="true">
          <span class="mini-nav"><i /><i /><i /><i /></span>
          <span class="mini-page"><b /><i /><i /><i /></span>
        </span>
        <span class="skin-name">{{ choice.title }}<Check v-if="skin === choice.id" /></span>
        <small>{{ choice.detail }}</small>
      </button>
    </div>
    <small class="scope"><Monitor />立即生效，保存在当前浏览器。</small>
  </Dialog>
</template>
<style scoped>
.skin-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 12px 0 16px;
}
.skin-grid button {
  --accent: #5149e9;
  --edge: 5px;
  --paper: #eef3fa;
  --dark: #14213b;
  display: grid;
  gap: 6px;
  padding: 9px;
  text-align: left;
  background: #fff;
  color: #152134;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.skin-grid .endfield-blue {
  --accent: #0869ea;
  --edge: 2px;
  --paper: #fff;
  --dark: #191919;
}
.skin-grid button:hover,
.skin-grid button[aria-pressed='true'] {
  border-color: var(--primary);
}
.skin-grid button[aria-pressed='true'] {
  box-shadow: inset 0 0 0 1px var(--primary);
}
.preview {
  display: grid;
  aspect-ratio: 1.8;
  grid-template-columns: 23% 1fr;
  background: var(--paper);
  border-radius: var(--edge);
  overflow: hidden;
}
.mini-nav {
  background: var(--dark);
  display: grid;
  align-content: start;
  gap: 11%;
  padding: 20% 10%;
}
.mini-nav i {
  background: #f1f5f966;
  height: 5px;
  width: 70%;
  border-radius: var(--edge);
}
.mini-nav i:nth-child(2) {
  background: var(--accent);
  width: 100%;
  height: 9px;
}
.mini-page {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: 0.45fr 1fr 1.6fr;
  gap: 8%;
  padding: 9% 8%;
  border-top: 10px solid white;
}
.mini-page i {
  background: white;
  border-radius: var(--edge);
}
.mini-page b {
  width: 34%;
  grid-column: span 2;
  background: var(--dark);
  border-left: 4px solid var(--accent);
}
.mini-page i:last-child {
  grid-column: span 2;
  background:
    linear-gradient(90deg, var(--accent) 44%, #dee4ef 44%) center / 85% 19% no-repeat,
    white;
}
.endfield-blue .mini-page {
  padding: 6% 8%;
  gap: 7%;
  border-color: #fafafa;
  background: #fff;
}
.endfield-blue .mini-nav {
  background: white;
  border-right: 1px solid #ddd;
}
.endfield-blue .mini-nav i {
  background: #bbb;
}
.endfield-blue .mini-page i:last-child {
  background-color: #f2f2f2;
}
.endfield-blue .mini-page b {
  border-left: 0;
  background: linear-gradient(90deg, #a4a4a4 28%, transparent 28% 36%, #191919 36%);
}
.endfield-blue .mini-page i:not(:last-child) {
  border-left: 2px solid #191919;
  background: linear-gradient(90deg, #191919 42%, transparent 42%) 65% 50% / 70% 40% no-repeat;
}
.endfield-blue .mini-nav i:nth-child(2) {
  background: #e6e6e6;
  border-left: 3px solid var(--accent);
}
.skin-name,
.scope {
  display: flex;
  align-items: center;
  gap: 6px;
}
.skin-name {
  font-size: 14px;
  font-weight: 650;
  justify-content: space-between;
  margin-top: 4px;
}
.skin-name svg {
  color: var(--primary);
  width: 16px;
}
.scope svg {
  width: 15px;
}
@media (max-width: 415px) {
  .skin-grid {
    gap: 7px;
  }
  .skin-grid button {
    padding: 7px;
  }
  .skin-name {
    font-size: 12px;
  }
  .skin-grid small {
    font-size: 11px;
  }
}
</style>
