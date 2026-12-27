<script setup lang="ts">
import { computed, ref } from 'vue'
import { useApp, type Supply } from '../store'
import type { LedgerRow } from '../../../../packages/shared/trace'
const props = defineProps<{ stocks?: Supply[]; item?: Supply; order?: LedgerRow; action?: string }>()
const emit = defineEmits<{ close: []; done: [string] }>()
const a = useApp(),
  id = ref(props.item?.id || ''),
  qty = ref(props.order?.qty || Math.max(1, props.item ? props.item.warn * 2 - props.item.qty : 10)),
  note = ref('')
const options = computed(
  () => props.stocks?.map((s) => ({ id: s.id, label: s.name + ' · 库存 ' + s.qty + ' 件' })) || [],
)
const approving = props.action === '批准'
const required = !props.order || props.action === '退回' || props.action === '终止'
async function save() {
  if (required && !note.value.trim()) return
  if (props.order) {
    if (
      await a.act(
        'replenish-decision',
        {
          id: props.order.id,
          action: props.action,
          qty: approving ? qty.value : undefined,
          note: note.value.trim(),
        },
        approving ? '补库已批准，等待实际到货' : '补库申请已' + props.action,
      )
    )
      emit('done', props.order.id)
  } else
    await a.act(
      'replenish',
      { supplyId: id.value, qty: qty.value, purpose: note.value.trim() },
      '已提交补库申请',
      (r) => emit('done', r.id),
    )
}
</script>
<template>
  <Dialog
    :visible="true"
    modal
    :header="(action || '新建') + '补库申请'"
    @update:visible="emit('close')"
  >
    <form class="form" @submit.prevent="save">
      <div v-if="order" class="stack gap6">
        <strong>{{ order.title }} · 申请 {{ order.qty }} 件</strong
        ><small>{{ order.person }} · {{ order.purpose }}</small>
      </div>
      <label v-else
        >补库物资<Select
          v-model="id"
          :options="options"
          option-label="label"
          option-value="id"
          placeholder="选择需要补充的物资"
      /></label>
      <label v-if="!order || approving"
        >{{ approving ? '批准' : '申请' }}数量<InputNumber
          v-model="qty"
          :allow-empty="false"
          show-buttons
          :min="1"
          :max="5000"
      /></label>
      <label
        >{{ !order ? '补库原因' : required ? '处理原因' : '审批备注（选填）'
        }}<Textarea v-model="note" :required="required" rows="3" :maxlength="order ? 400 : 300"
      /></label>
      <p class="note">
        {{
          action === '终止'
            ? '仅终止未到货部分，保留已经入库的批次和实际库存。'
            : '补库申请不占用库存。审批通过后，主管按实际到货批次办理采购入库。'
        }}
      </p>
      <div class="actions">
        <Button type="button" text severity="secondary" @click="emit('close')">取消</Button
        ><Button
          type="submit"
          :loading="a.pending"
          :disabled="(!order && !id) || (required && !note.trim())"
          >{{ action ? '确认' + action : '提交补库申请' }}</Button
        >
      </div>
    </form>
  </Dialog>
</template>
