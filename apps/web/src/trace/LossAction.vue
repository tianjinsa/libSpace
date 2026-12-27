<script setup lang="ts">
import { computed, ref } from 'vue'
import { useApp } from '../store'
import { money, type LedgerRow } from '../../../../packages/shared/trace'
import { fee } from './ui'
const props = defineProps<{
  action: string
  id: string
  title: string
  copyId: string
  row?: LedgerRow
}>()
const emit = defineEmits<{ close: []; done: [] }>()
const a = useApp(),
  note = ref(''),
  referenceNo = ref(''),
  compensation = ref<number | null>(null),
  fine = ref<number | null>(0)
const report = props.action === '申报遗失',
  confirm = props.action === '确认遗失'
const refund = props.action === '找回入库' && props.row?.lossStatus === '已结清'
const voucher = props.action === '登记结清' || refund
const impact: Record<string, string> = {
  申报遗失: '提交后将通知主管核实。在核实前，借阅仍然有效，找回原书后可正常归还。',
  驳回: '本次申报将被驳回，读者仍需归还此书。请填写读者可见的原因。',
  确认遗失: '将结束借阅并注销该册，不计作正常归还。核定金额为零时记为已免赔。',
  登记结清: '请先核实已收到全额线下赔付款。本系统只登记凭证，不发起真实扣款。',
  免赔: '本次应收将免除，原核定金额和处理记录会保留。',
  找回入库: refund
    ? '请验收原书并确认已在线下退款。提交后原副本将重新进入内部书库。'
    : '请验收原书并确认副本号一致。提交后原副本将进入内部书库，未收款项一并解除。',
}
const cents = (v: number | null) => Math.round((v ?? 0) * 100)
const ready = computed(
  () =>
    note.value.trim() &&
    (!voucher || referenceNo.value.trim()) &&
    (!confirm || (compensation.value != null && fine.value != null)),
)
async function save() {
  if (!ready.value) return
  const payload = { id: props.id, note: note.value.trim() }
  const ok = report
    ? await a.act('report-loss', payload, '已申报遗失，等待主管核实')
    : await a.act(
        'resolve-loss',
        {
          ...payload,
          version: props.row?.version,
          action: props.action,
          ...(confirm ? { compensation: cents(compensation.value), fine: cents(fine.value) } : {}),
          ...(voucher ? { referenceNo: referenceNo.value.trim() } : {}),
        },
        '遗失处理记录已更新',
      )
  if (ok) emit('done')
}
</script>
<template>
  <Dialog :visible="true" modal :header="action" @update:visible="emit('close')">
    <form class="form" @submit.prevent="save">
      <div class="stack gap6">
        <b>{{ title }}</b><span v-if="row">{{ row.person }} · {{ row.userId }}</span
        ><small class="code">副本 {{ copyId }}</small>
      </div>
      <div class="note warn">{{ impact[action] }}</div>
      <template v-if="confirm">
        <div class="between">
          <span>采购单价 {{ money(row?.unitCents) }}</span>
          <Button
            v-if="row?.unitCents != null"
            type="button"
            text
            size="small"
            @click="compensation = row!.unitCents! / 100"
            >按采购价填入赔偿</Button
          >
        </div>
        <div class="two">
          <label
            >赔偿（元）<InputNumber
              v-model="compensation"
              :min="0"
              :max="1000000"
              :min-fraction-digits="2"
              :max-fraction-digits="2"
              placeholder="请核定"
              required
          /></label>
          <label
            >罚款（元）<InputNumber
              v-model="fine"
              :min="0"
              :max="1000000"
              :min-fraction-digits="2"
              :max-fraction-digits="2"
              required
          /></label>
        </div>
        <b v-if="compensation != null && fine != null"
          >应收合计 {{ money(cents(compensation) + cents(fine)) }}</b
        >
      </template>
      <b v-else-if="row?.compensation != null">{{ refund ? '应退' : '原核定' }}金额 {{ fee(row) }}</b>
      <label v-if="voucher"
        >{{ refund ? '线下退款' : '线下收款' }}凭证号<InputText
          v-model="referenceNo"
          required
          maxlength="80"
          placeholder="请勿填写银行卡号等敏感信息"
      /></label>
      <label
        >{{ report ? '遗失经过' : '处理依据'
        }}<Textarea
          v-model="note"
          rows="3"
          maxlength="400"
          required
          :placeholder="report ? '请说明发现时间、地点和情况' : '填写核实情况、处理原因或审批依据'"
      /></label>
      <div class="actions">
        <Button type="button" text severity="secondary" @click="emit('close')">取消</Button
        ><Button
          type="submit"
          :loading="a.pending"
          :disabled="!ready"
          :severity="report || confirm ? 'danger' : 'primary'"
          >{{ report ? '提交申报' : action }}</Button
        >
      </div>
    </form>
  </Dialog>
</template>
