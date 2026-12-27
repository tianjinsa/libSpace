<script setup lang="ts">
import { ref } from 'vue'
import { useApp } from '../store'
import PurchaseFields from './PurchaseFields.vue'
import { newPurchase, validPurchase } from './ui'
const props = defineProps<{
  item: { id: string; name: string; qty: number }
  suggested?: number
  requisitionId?: string
  maximum?: number
}>()
const emit = defineEmits<{ close: []; received: [string] }>()
const a = useApp(),
  qty = ref(props.suggested || 10),
  purchase = ref(newPurchase())
async function save() {
  if (!validPurchase(purchase.value)) return
  await a.act(
    'supply',
    { id: props.item.id, qty: qty.value, purchase: purchase.value, requisitionId: props.requisitionId },
    '采购入库已登记，库存已增加',
    (r) => emit('received', r.receiptId),
  )
}
</script>
<template>
  <Dialog :visible="true" modal header="备品采购入库" @update:visible="emit('close')">
    <form class="form" @submit.prevent="save">
      <div class="between">
        <strong>{{ item.name }}</strong><small>{{ item.id }} · 可用 {{ item.qty }}</small>
      </div>
      <small v-if="maximum">关联补库申请 · 剩余待收 {{ maximum }} 件，按实际到货批次登记。</small>
      <label
        >本次入库数量<InputNumber
          v-model="qty"
          show-buttons
          :min="1"
          :max="maximum || 5000"
          :allow-empty="false"
      /></label>
      <PurchaseFields v-model="purchase" :qty="qty" />
      <div class="actions">
        <Button type="button" text severity="secondary" @click="emit('close')">取消</Button>
        <Button type="submit" :disabled="!validPurchase(purchase)" :loading="a.pending"
          >确认入库 +{{ qty }}</Button
        >
      </div>
    </form>
  </Dialog>
</template>
