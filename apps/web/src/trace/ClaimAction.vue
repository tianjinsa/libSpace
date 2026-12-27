<script setup lang="ts">
import { ref, computed } from 'vue'
import { useApp } from '../store'
import type { TraceDetail } from '../../../../packages/shared/trace'
const props = defineProps<{ data: TraceDetail; action: string }>()
const emit = defineEmits<{ close: []; done: [] }>()
const a = useApp(),
  note = ref(''),
  lot = ref('')
const { row, lots = [] } = props.data
const returning = props.action === '归还',
  issue = props.action === '发放'
const maximum = row.qty! - (row.returnedQty || 0)
const qty = ref(maximum)
const options = [
  { label: returning ? '按原领用批次逆序退回' : '先进先出 · 期初库存优先', id: '' },
  ...lots.map((l) => ({
    id: l.receiptId || 'opening',
    label:
      (l.batchNo ? (l.supplier ? l.supplier + ' · ' : '') + l.batchNo : '期初库存') +
      ' · ' +
      l.qty +
      ' 件',
  })),
]
const selected = computed(() => lots.find((l) => (l.receiptId || 'opening') === lot.value))
const shortage = computed(() => !!selected.value && selected.value.qty < qty.value)
const ready = computed(() => !shortage.value && (props.action !== '拒绝' || note.value.trim()))
const parts = computed(() => {
  let left = qty.value
  return (selected.value ? [selected.value] : lots)
    .map((l) => {
      const n = Math.min(l.qty, left)
      left -= n
      return n ? (l.batchNo || '期初库存') + ' × ' + n : ''
    })
    .filter(Boolean)
    .join('、')
})
const names: Record<string, string> = {
  发放: '发放备品',
  归还: '退回仓库',
  拒绝: '退回申请',
  撤回: '撤回申请',
}
async function save() {
  if (!ready.value) return
  if (
    await a.act(
      'claim',
      {
        id: row.id,
        action: props.action,
        note: note.value.trim(),
        qty: returning ? qty.value : undefined,
        receiptId: lot.value || undefined,
        expectedReturned: returning ? row.returnedQty : undefined,
        expectedStock: issue ? props.data.available : undefined,
      },
      names[props.action] + '成功',
    )
  )
    emit('done')
}
</script>
<template>
  <Dialog :visible="true" modal :header="names[action]" @update:visible="emit('close')">
    <form class="form" @submit.prevent="save">
      <div class="stack gap6">
        <strong>{{ row.title }} · 申请 {{ row.qty }} 件</strong
        ><small>{{ row.person }} · {{ row.kind }} · {{ row.target }}</small
        ><span>{{ row.purpose || row.detail }}</span>
      </div>
      <template v-if="issue || returning">
        <label v-if="returning"
          >实际退回数量（最多 {{ maximum }} 件）<InputNumber
            v-model="qty"
            :min="1"
            :max="maximum"
            :allow-empty="false"
            show-buttons
        /></label>
        <label
          >核对实物批次<Select
            v-model="lot"
            :placeholder="options[0].label"
            :options="options"
            option-label="label"
            option-value="id"
        /></label>
        <div v-if="shortage" class="note danger">该批次数量不足，请调整数量或选择自动分配。</div>
        <div v-else class="note stack gap6">
          <b
            >{{ issue ? '领用出库 −' : '退回入库 +' }}{{ qty }} 件 · 库存 {{ data.available }} →
            {{ data.available! + (issue ? -qty : qty) }}</b
          >
          <span>{{ parts }}</span>
          <span v-if="returning && maximum > qty"
            >剩余 {{ maximum - qty }} 件在领用人手中，任务完成时确认消耗。</span
          >
          <span v-else>{{
            issue ? '请在实际交付时确认，申请人收到后可继续任务。' : '请确认备品已实际送回仓库。'
          }}</span>
        </div>
      </template>
      <p v-else class="note">申请将结束，任务恢复为已暂停。此操作不增减库存。</p>
      <label
        >{{ action === '拒绝' ? '退回原因（必填）' : '经办备注（选填）'
        }}<Textarea v-model="note" :required="action === '拒绝'" rows="2" maxlength="400"
      /></label>
      <div class="actions">
        <Button type="button" text severity="secondary" @click="emit('close')">取消</Button
        ><Button type="submit" :disabled="!ready" :loading="a.pending">确认{{ names[action] }}</Button>
      </div>
    </form>
  </Dialog>
</template>
