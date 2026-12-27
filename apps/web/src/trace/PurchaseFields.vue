<script setup lang="ts">
import { computed } from 'vue'
import { dateKey, midnight } from '../admin/report'
import { useApp } from '../store'
import { money } from '../../../../packages/shared/trace'
import type { PurchaseDraft } from './ui'
import { useQuery } from '../components/useQuery'
const draft = defineModel<PurchaseDraft>({ required: true })
defineProps<{ qty: number; unit?: '件' | '册' }>()
const price = computed({
  get: () => (draft.value.unitCents == null ? null : draft.value.unitCents / 100),
  set: (v: number | null) => (draft.value.unitCents = v == null ? null : Math.round(v * 100)),
})
const a = useApp()
const date = computed({
  get: () => (draft.value.purchasedOn ? dateKey(draft.value.purchasedOn) : ''),
  set: (v: string) => (draft.value.purchasedOn = v ? midnight(v) : undefined),
})
const vendors = useQuery<string[]>(() => 'ledger/vendors').data
</script>
<template>
  <fieldset class="purchase stack gap10">
    <legend>采购与验收</legend>
    <label
      >供应商<InputText
        v-model.trim="draft.supplier"
        maxlength="100"
        required
        placeholder="输入供应商全称"
        list="known-vendors"
        autocomplete="off"
    /></label>
    <datalist id="known-vendors"><option v-for="name in vendors" :key="name" :value="name" /></datalist>
    <div class="two">
      <label
        >供应批次<InputText
          v-model.trim="draft.batchNo"
          maxlength="64"
          placeholder="供货批号或到货单号"
          required
      /></label>
      <label
        >含税单价（元）<InputNumber
          v-model="price"
          :min="0"
          :max="1000000"
          :min-fraction-digits="2"
          :max-fraction-digits="2"
          placeholder="0.00"
          inputmode="decimal"
          required
      /></label>
    </div>
    <div class="two">
      <label
        >采购人（选填）<InputText v-model.trim="draft.buyer" maxlength="60" placeholder="姓名或工号"
      /></label>
      <label
        >采购日期（选填）<InputText type="date" v-model="date" min="1970-01-02" :max="dateKey(a.now)"
      /></label>
    </div>
    <label
      >采购单 / 发票号（选填）<InputText
        v-model.trim="draft.referenceNo"
        maxlength="80"
        placeholder="按单据号可跨品种查询"
    /></label>
    <label
      >验收备注（选填）<Textarea
        v-model.trim="draft.note"
        maxlength="400"
        rows="2"
        placeholder="规格、验收情况或异常说明"
    /></label>
    <div class="between">
      <small>本次入库 {{ qty }} {{ unit ?? '件' }}</small
      ><strong>合计 {{ draft.unitCents == null ? '—' : money(qty * draft.unitCents) }}</strong>
    </div>
    <small>同一供应商、同批次、同一品种合并登记一次。系统自动记录经办人和入库时间。</small>
  </fieldset>
</template>
<style scoped>
.purchase {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 11px 14px;
  min-width: 0;
  margin: 0;
}
.purchase legend {
  font-weight: 700;
  padding: 0 5px;
  font-size: 14px;
}
.purchase :deep(input),
.purchase label,
.purchase :deep(.p-inputnumber) {
  min-width: 0;
  width: 100%;
}
.purchase label {
  font-size: 13px;
}
.purchase strong {
  color: var(--primary);
  font-variant-numeric: tabular-nums;
}
@media (max-width: 440px) {
  .purchase {
    padding: 9px;
  }
  .two {
    grid-template-columns: 1fr;
    gap: 8px;
  }
}
</style>
