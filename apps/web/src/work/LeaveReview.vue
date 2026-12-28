<script setup lang="ts">
import { computed, ref } from 'vue'
import { reviewDecisions, type AttendanceShift, type ReviewDecision } from '../../../../packages/shared'
import { traceTime } from '../../../../packages/shared/trace'
import { useApp } from '../store'

const props = defineProps<{ record: AttendanceShift }>()
const emit = defineEmits<{ close: []; refresh: [] }>()
const a = useApp()
const canReview = computed(() => a.role === 'admin' && props.record.reviewDecision === '待审核')
const decision = ref<ReviewDecision>()
const note = ref('')
async function review() {
  if (!canReview.value || !decision.value || a.pending) return
  const done = await a.act(
    'attendance/review',
    { shiftId: props.record.id, decision: decision.value, note: note.value.trim() },
    props.record.reviewKind + '原因已标记为“' + decision.value + '”',
  )
  if (done) emit('close')
  emit('refresh')
}
</script>
<template>
  <Dialog
    :visible="true"
    modal
    :header="canReview ? '审核' + record.reviewKind : record.reviewKind + '详情'"
    @update:visible="emit('close')"
  >
    <form class="form" @submit.prevent="review">
      <div class="between wrap">
        <strong>{{ record.staffName }} · {{ record.userId }}</strong>
        <Tag
          :value="record.reviewDecision"
          :severity="
            record.reviewDecision === '待审核'
              ? 'warn'
              : record.reviewDecision === '合理'
                ? 'success'
                : 'danger'
          "
        />
      </div>
      <div class="stack gap6">
        <small>实际上班　{{ traceTime(record.started) }}</small>
        <small v-if="record.scheduleKind === '单独加班'"
          >预计结束　{{ traceTime(record.untilAt) }}</small
        >
        <small v-else>计划下班　{{ traceTime(record.planned) }}</small>
        <small>实际下班　{{ traceTime(record.ended) }}</small>
      </div>
      <div class="stack gap6">
        <b>{{ record.reviewKind }}原因</b>
        <p class="note explanation">{{ record.reviewReason }}</p>
      </div>
      <template v-if="canReview">
        <div class="two" role="group" :aria-label="record.reviewKind + '原因是否合理'">
          <Button
            v-for="d in reviewDecisions"
            :key="d"
            type="button"
            :aria-pressed="decision === d"
            :outlined="decision !== d"
            :disabled="a.pending"
            @click="decision = d"
            >{{ d }}</Button
          >
        </div>
        <label
          >审核意见（选填）<Textarea
            v-model="note"
            rows="2"
            maxlength="300"
            aria-label="审核意见"
            placeholder="填写核实情况，员工可查看"
        /></label>
        <small>提交后会通知员工。审核结果不可重复修改，不改变打卡时间和实际工时。</small>
      </template>
      <div v-else-if="record.reviewedAt" class="stack gap6">
        <b>审核意见</b>
        <p class="explanation">{{ record.reviewNote || '未填写' }}</p>
        <small>{{ record.reviewerName || record.reviewer }} · {{ traceTime(record.reviewedAt) }}</small>
      </div>
      <small v-else>管理员审核后将在这里显示结果。</small>
      <div class="actions">
        <Button type="button" text severity="secondary" @click="emit('close')">{{
          canReview ? '取消' : '关闭'
        }}</Button>
        <Button v-if="canReview" type="submit" :loading="a.pending" :disabled="!decision"
          >确认审核</Button
        >
      </div>
    </form>
  </Dialog>
</template>
<style scoped>
.explanation {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
