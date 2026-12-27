<script setup lang="ts">
import { ref, watch } from 'vue'
const props = defineProps<{ pages: number }>()
const page = defineModel<number>('page', { required: true })
const value = ref(String(page.value))
const form = ref<HTMLFormElement>()
function reset() {
  form.value?.querySelector('input')?.setCustomValidity('')
  value.value = String(page.value)
}
watch([page, () => props.pages], reset)
function jump(e: Event) {
  const field = (e.currentTarget as HTMLFormElement).querySelector('input')!
  const n = Number(value.value.trim())
  if (!/^\d+$/.test(value.value.trim()) || n < 1 || n > props.pages) {
    field.setCustomValidity('请输入 1 至 ' + props.pages + ' 之间的整数页码')
    field.reportValidity()
    field.select()
    return
  }
  field.setCustomValidity('')
  if (page.value !== n) page.value = n
  value.value = String(n)
}
function select(e: Event) {
  const field = e.target as HTMLInputElement
  field.select()
}
</script>
<template>
  <form ref="form" class="page-jump" novalidate @submit.prevent="jump">
    <span aria-live="polite" aria-atomic="true"
      ><span class="page-current">第 {{ page }} 页 · </span>共 {{ pages }} 页</span
    >
    <InputText
      v-model="value"
      type="text"
      inputmode="numeric"
      enterkeyhint="go"
      maxlength="6"
      aria-label="跳转页码"
      autocomplete="off"
      @focus="select"
      @input="($event.target as HTMLInputElement).setCustomValidity('')"
      @keydown.esc="reset"
    />
    <Button type="submit" size="small" outlined :disabled="pages <= 1">跳转</Button>
  </form>
</template>
<style>
/* Both standalone lists and DataTable use the same PrimeVue paginator.
   Keep its bottom inset equal to the padding at the end of the scroll area. */
.page:has(.paged) {
  scroll-padding-bottom: 74px;
}
.content.paged {
  min-height: 100%;
  padding-bottom: 12px;
}
nav:has(.page-jump) {
  position: sticky;
  bottom: 12px;
  z-index: 2;
  margin-top: auto;
  flex: none;
  container: pagebar / inline-size;
}
.p-paginator:has(.page-jump) {
  gap: 18px;
  padding: 9px 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 3px 14px #33415512;
  font-variant-numeric: tabular-nums;
}
.p-paginator:has(.page-jump) .p-paginator-content-end {
  margin: 0;
}
.p-paginator:has(.page-jump) .p-paginator-page {
  width: 38px;
}
.page-jump {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #475569;
  font-size: 0.94rem;
  white-space: nowrap;
}
.page-jump .page-current {
  display: none;
}
.page-jump .p-inputtext {
  text-align: center;
  padding: 5px 3px;
  height: 34px;
  width: 4.3em;
}
.page-jump .p-button {
  height: 34px;
  min-height: 34px;
  padding-inline: 11px;
}
@container pagebar (max-width: 535px) {
  .p-paginator:has(.page-jump) {
    gap: 8px;
    padding: 7px 5px;
  }
  .p-paginator:has(.page-jump) .p-paginator-pages {
    display: none;
  }
  .page-jump .page-current {
    display: inline;
  }
  .page-jump > span {
    min-width: 10em;
    text-align: center;
  }
  .page-jump {
    gap: 5px;
    font-size: 0.88rem;
  }
  .page-jump .p-inputtext {
    width: 48px;
  }
  .page-jump .p-button {
    padding-inline: 8px;
  }
}
@container pagebar (max-width: 425px) {
  .p-paginator:has(.page-jump) :is(.p-paginator-first, .p-paginator-last) {
    display: none;
  }
}
@container pagebar (260px <= width <= 338px) {
  .p-paginator:has(.page-jump) {
    gap: 4px;
    padding: 5px 2px;
  }
  .p-paginator:has(.page-jump) .p-paginator-content {
    gap: 1px;
  }
  .p-paginator:has(.page-jump) .p-paginator-content button {
    width: 32px;
    height: 34px;
    min-width: 32px;
  }
  .page-jump {
    font-size: 12px;
    gap: 4px;
  }
  .page-jump .p-inputtext {
    width: 38px;
    font-size: 13px;
  }
  .page-jump > span {
    min-width: 0;
  }
  .page-jump .p-button {
    min-width: 38px;
    padding-inline: 5px;
    font-size: 12px;
  }
}
@container pagebar (width < 260px) {
  .p-paginator:has(.page-jump) {
    flex-direction: column;
    gap: 3px;
  }
  .p-paginator:has(.page-jump) :is(.p-paginator-first, .p-paginator-last, .p-paginator-pages) {
    display: flex;
  }
  .p-paginator:has(.page-jump) .p-paginator-content {
    gap: 2px;
  }
  .p-paginator:has(.page-jump) .p-paginator-content button {
    min-width: 28px;
    height: 32px;
    width: 30px;
    font-size: 0.86rem;
  }
  .page-jump .page-current {
    display: none;
  }
  .page-jump > span {
    min-width: auto;
    margin-right: 6px;
  }
}
</style>
