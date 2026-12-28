<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import { csvText, csvTime } from '../../../../packages/shared/csv'
import { computed, ref, watch } from 'vue'
import RequestState from '../components/RequestState.vue'
import TerminalCamera from '../components/TerminalCamera.vue'
import { useQuery } from '../components/useQuery'
import { CalendarCheck, Clock3, ChevronRight } from 'lucide-vue-next'
import { useApp, formatTime, minute, punchWindow, type Attendance } from '../store'
import { clockLabel, dutyText, type Worker } from './data'
defineOptions({ inheritAttrs: false })
const props = defineProps<{ workers: Worker[]; me?: Worker }>()
const emit = defineEmits<{ changed: [] }>()
const a = useApp()
const employee = computed(() => a.role === 'staff')
const days = ref(1),
  choice = ref(''),
  reviewReason = ref(''),
  withoutScan = ref(false),
  extra = ref(60)
const range = [
  { name: '今天', id: 1 },
  { name: '近 7 天', id: 7 },
  { name: '近 30 天', id: 30 },
]
const durations = [30, 60, 90, 120, 180, 240].map((n) => ({ label: n + ' 分钟', value: n }))
const name = (id: string) => props.workers.find((w) => w.id === id)?.name ?? id
const duration = (ms: number) => {
  if (ms > 0 && ms < minute) return '不足 1 分钟'
  const n = Math.floor(ms / minute)
  return Math.floor(n / 60) + ' 时 ' + (n % 60) + ' 分'
}
const {
  data: summary,
  failed,
  load,
} = useQuery<Attendance>(
  () => 'attendance?days=' + days.value,
  () => a.stamp('attendance') + Math.floor(a.now / minute),
)
const offset = ref(0)
watch(summary, (v) => {
  if (v) offset.value = v.at - Date.now()
})
const now = computed(() => a.now + offset.value)
const windowNow = computed(() => props.me && punchWindow(now.value, props.me))
const isOff = computed(() => !props.me?.started || !props.me.untilAt || props.me.untilAt <= now.value)
const overtime = computed(() => !isOff.value && !!props.me?.planned && now.value >= props.me.planned)
const early = computed(() => choice.value === '下班' && !isOff.value && !overtime.value)
const canSkipScan = computed(
  () =>
    !!props.me?.requirePunchScan &&
    !early.value &&
    (choice.value === '下班' || choice.value === '延时下班'),
)
const unscanned = computed(() => canSkipScan.value && withoutScan.value)
const needsReason = computed(() => early.value || unscanned.value)
const needsScan = computed(() => !!props.me?.requirePunchScan && !needsReason.value)
const returning = computed(() =>
  summary.value?.history.some(
    (s) =>
      s.userId === props.me?.id &&
      s.plannedStart === windowNow.value?.start &&
      s.planned === windowNow.value?.close &&
      s.ended &&
      s.ended < s.planned,
  ),
)
const clockInLabel = computed(() =>
  returning.value ? '恢复上班' : windowNow.value?.mode === '提前' ? '提前打卡上班' : '打卡上班',
)
const extraEnd = computed(() =>
  Math.min(now.value + extra.value * minute, windowNow.value?.nextOpen ?? Infinity),
)
const delayed = computed(() => {
  const last = summary.value?.delayedClockOut
  return last && isOff.value && now.value < last.expires && windowNow.value?.mode === '加班'
    ? last
    : null
})
const dialogTitle = computed(() => {
  if (choice.value === '上班') return clockInLabel.value
  if (choice.value === '加班') return '选择加班'
  if (choice.value === '延时下班') return '补打下班'
  return early.value ? '提前下班' : '结束加班'
})
const confirmLabel = computed(() => {
  if (choice.value === '上班') return '确认上班'
  if (choice.value === '加班') return '确认加班'
  if (choice.value === '延时下班') return '确认补打下班'
  return early.value ? '确认下班' : '确认结束加班'
})
function clockIn() {
  if (props.me?.requirePunchScan) choice.value = '上班'
  else void punch('上班')
}
function closeDialog() {
  choice.value = ''
  withoutScan.value = false
  reviewReason.value = ''
}
watch([() => props.me?.shiftId, isOff, () => windowNow.value?.mode], ([id, off, mode], [previous]) => {
  if (
    id !== previous ||
    (choice.value === '加班' && mode !== '加班') ||
    (choice.value === '下班' && off) ||
    (choice.value === '上班' && mode === '加班')
  )
    closeDialog()
})
watch(
  () => delayed.value?.shiftId,
  () => {
    if (choice.value === '延时下班') closeDialog()
  },
)
function exportTotals() {
  const data = summary.value!
  return csvText(data.totals, {
    统计开始: () => csvTime(data.from),
    统计截至: () => csvTime(data.at),
    工号: (r) => r.userId,
    员工: (r) => name(r.userId),
    出勤班次: (r) => r.shifts,
    迟到次数: (r) => r.late,
    早退次数: (r) => r.early,
    '净工时（秒）': (r) => Math.floor(r.workMs / 1000),
    '其中加班（秒）': (r) => Math.floor(r.extraMs / 1000),
    接收: (r) => r.accepted,
    完成: (r) => r.finished,
    按时完成: (r) => r.onTime,
    下班暂停: (r) => r.pauses,
  })
}
async function punch(action: string, scanToken?: string) {
  if (!action || (needsReason.value && !reviewReason.value.trim())) return
  if (needsScan.value && !['休息', '返岗'].includes(action) && !scanToken) return
  const confirmingLate = action === '延时下班'
  if (confirmingLate && !delayed.value) return
  if (
    await a.act(
      'punch',
      {
        action: confirmingLate ? '下班' : action,
        scanToken,
        shiftId: confirmingLate ? delayed.value?.shiftId : !isOff.value ? props.me?.shiftId : undefined,
        minutes: action === '加班' ? extra.value : undefined,
        withoutScan: unscanned.value || undefined,
        reviewReason: needsReason.value ? reviewReason.value.trim() : undefined,
      },
      '',
      (r) => {
        if (confirmingLate || action === '下班') {
          const extraTime = r.delayedMs ? '，加班 ' + duration(r.delayedMs) : ''
          const review = r.reviewKind ? '，' + r.reviewKind + '原因待管理员审核' : ''
          a.say('已下班' + extraTime + review)
        } else if (r.isLate) a.say('上班打卡成功，已记为迟到')
        else if (r.resumed || action === '返岗') a.say('已恢复上班')
        else if (action === '加班') a.say('已开始加班，可选择待办任务')
        else a.say(action + '打卡成功')
      },
    )
  ) {
    closeDialog()
    emit('changed')
    await load()
  }
}
</script>
<template>
  <article class="panel attendance" v-bind="$attrs">
    <div class="between wrap">
      <h2 class="row">
        <CalendarCheck class="primary" />{{ employee ? '我的考勤' : '考勤与任务统计' }}
      </h2>
      <div class="row gap6 wrap">
        <Select
          v-model="days"
          :options="range"
          option-label="name"
          option-value="id"
          aria-label="统计周期"
        />
        <ExportCsv
          file="考勤与任务统计"
          :source="exportTotals"
          :disabled="!summary?.totals.length || failed"
        />
        <RouterLink class="row gap6" :to="a.link('attendance')">考勤档案<ChevronRight /></RouterLink>
      </div>
    </div>
    <template v-if="me && windowNow">
      <div class="between wrap">
        <div class="stack gap6">
          <div class="row">
            <Tag
              :value="isOff ? '下班' : dutyText(me, now)"
              :severity="isOff ? 'secondary' : 'success'"
            /><b>{{ me.name }}</b>
            <Tag v-if="!isOff && me.isLate" value="迟到" severity="warn" />
            <Tag v-if="me.requirePunchScan" value="需扫码" severity="info" />
          </div>
          <small v-if="!isOff && me.started && me.untilAt"
            >{{ formatTime(me.started) }} 上班 · {{ formatTime(me.untilAt) }}
            {{ overtime ? '加班结束' : '自动下班' }}</small
          >
          <small v-else
            >{{ me.independent ? '个人' : '全馆' }}班次 {{ clockLabel(me.startMinute) }} –
            {{ clockLabel(me.endMinute) }}（北京时间）· 宽限 {{ me.lateGraceMinutes }} 分钟</small
          >
          <small v-if="delayed"
            >已于 {{ formatTime(delayed.planned) }} 自动下班。若连续工作至今，请补打下班。</small
          >
          <small v-else-if="isOff && windowNow.mode === '加班'"
            >下次可打卡上班 {{ formatTime(windowNow.nextOpen) }}</small
          >
          <small v-else-if="isOff && returning">本班次已打过卡，恢复上班不重复判定迟到。</small>
          <small v-else-if="isOff && windowNow.mode === '提前'">提前打卡计入正常工时。</small>
          <small v-else-if="isOff && now > windowNow.lateAfter" class="warning"
            >已超过宽限时间，现在打卡将记为迟到。</small
          >
        </div>
        <div class="actions">
          <Button
            v-if="isOff && windowNow.mode !== '加班'"
            size="small"
            :loading="a.pending"
            @click="clockIn"
            ><Clock3 />{{ clockInLabel }}</Button
          >
          <template v-if="!isOff">
            <Button v-if="me.duty === '休息'" size="small" :disabled="a.pending" @click="punch('返岗')"
              >恢复上班</Button
            >
            <Button
              v-else
              size="small"
              severity="secondary"
              outlined
              :disabled="a.pending"
              @click="punch('休息')"
              >休息</Button
            >
            <Button
              size="small"
              severity="secondary"
              outlined
              :disabled="a.pending"
              @click="choice = '下班'"
              >{{ overtime ? '结束加班' : '打卡下班' }}</Button
            >
          </template>
          <Button v-if="delayed" size="small" :disabled="a.pending" @click="choice = '延时下班'"
            >补打下班</Button
          >
          <Button
            v-if="isOff && windowNow.mode === '加班'"
            size="small"
            :outlined="!!delayed"
            :disabled="a.pending"
            @click="choice = '加班'"
            >选择加班</Button
          >
        </div>
      </div>
      <small v-if="overtime || (isOff && windowNow.mode === '加班')"
        >加班期间不自动派单，可继续自己的待办任务。</small
      >
      <small v-else>到点自动下班，执行中的任务会暂停。提前下班需填写原因。</small>
    </template>
    <RequestState v-if="!summary" label="考勤统计" :failed="failed" @retry="load" />
    <div v-else-if="employee" class="personal-metrics">
      <template v-for="s in summary.totals" :key="s.userId"
        ><div
          v-for="[label, value] of [
            ['出勤', duration(s.workMs)],
            ['其中加班', duration(s.extraMs)],
            ['出勤班次', s.shifts],
            ['迟到', s.late],
            ['早退', s.early],
            ['下班暂停', s.pauses],
            ['接收', s.accepted],
            ['完成', s.finished],
            ['按时完成', s.onTime],
          ]"
          :key="label"
        >
          <small>{{ label }}</small><b>{{ value }}</b>
        </div></template
      >
    </div>
    <div v-else-if="summary" class="attendance-scroll">
      <table>
        <thead>
          <tr>
            <th v-if="!employee">员工</th>
            <th>出勤</th>
            <th>其中加班</th>
            <th>迟到</th>
            <th>早退</th>
            <th>接收</th>
            <th>完成</th>
            <th>按时完成</th>
            <th>下班暂停</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in summary.totals" :key="s.userId">
            <th v-if="!employee">{{ name(s.userId) }}</th>
            <td>{{ duration(s.workMs) }}</td>
            <td>{{ duration(s.extraMs) }}</td>
            <td :class="{ warning: s.late }">{{ s.late }}</td>
            <td :class="{ warning: s.early }">{{ s.early }}</td>
            <td>{{ s.accepted }}</td>
            <td>{{ s.finished }}</td>
            <td>{{ s.onTime }}</td>
            <td :class="{ warning: s.pauses }">{{ s.pauses }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <small v-if="!employee"
      >按上班日归集工时，扣除休息。任务按操作日统计，排除撤回记录和仿真馆员。到点下班或手动下班会暂停执行中的任务，保留原负责人和进度，可在任务页转派。</small
    >
  </article>
  <Dialog :visible="!!choice" @update:visible="closeDialog" modal :header="dialogTitle">
    <form class="form" @submit.prevent="punch(choice)">
      <template v-if="choice === '上班'">
        <small v-if="returning">恢复本班工作，离岗期间不计工时。</small>
        <small v-else-if="windowNow && now > windowNow.lateAfter" class="warning"
          >已超过上班宽限时间，本次打卡将记为迟到。</small
        >
      </template>
      <template v-else-if="choice === '加班'">
        <p>从现在开始计时，到时自动下班，也可以提前结束加班。</p>
        <small v-if="delayed" class="warning">开始独立加班后，不能再补打上一班的下班时间。</small>
        <label
          >加班时长<Select
            v-model="extra"
            :options="durations"
            option-label="label"
            option-value="value"
        /></label>
        <small>加班结束时间 {{ formatTime(extraEnd) }}</small>
        <small v-if="extraEnd < now + extra * minute" class="warning"
          >已截到下一班可打卡时间，届时请重新打卡上班。</small
        >
      </template>
      <template v-else-if="choice === '延时下班' && delayed">
        <p>请确认从计划下班时间 {{ formatTime(delayed.planned) }} 起一直工作到现在。</p>
        <div class="note">
          本次计入加班约
          {{ duration(now - delayed.planned) }}，按实际提交时间结算。已暂停的任务不会恢复。
        </div>
        <small>如果中间已离岗，请取消，重新到岗时选择加班。</small>
      </template>
      <template v-else>
        <template v-if="early && me?.planned">
          <p class="note warn">
            本班计划
            {{ formatTime(me.planned) }} 下班。早退无需扫码，提交原因后立即下班，由管理员事后审核。
          </p>
        </template>
        <small>执行中的任务会暂停，其他待办保留。再次上班后可手动继续。</small>
      </template>
      <template v-if="unscanned">
        <p class="note warn">未扫码下班需要管理员审核。提交后立即下班，按实际提交时间结算。</p>
      </template>
      <label v-if="needsReason"
        >{{ early ? '早退原因' : '未扫码下班原因' }}（必填）<Textarea
          v-model="reviewReason"
          required
          rows="3"
          maxlength="300"
          :placeholder="early ? '请说明需要提前离岗的原因' : '请说明未能扫码的原因，如终端故障'"
          :aria-label="early ? '早退原因' : '未扫码下班原因'"
      /></label>
      <template v-if="choice && needsScan">
        <small>请扫描一层公共终端的签到二维码，识别成功后立即打卡。</small>
        <TerminalCamera
          staff
          :auto-start="choice === '上班'"
          :disabled="a.pending"
          :label="'扫码并' + confirmLabel"
          @scan="punch(choice, $event)"
        />
      </template>
      <div class="actions">
        <Button type="button" text severity="secondary" :disabled="a.pending" @click="closeDialog"
          >取消</Button
        >
        <Button
          v-if="canSkipScan"
          type="button"
          severity="secondary"
          outlined
          :disabled="a.pending"
          @click="withoutScan = !withoutScan"
          >{{ unscanned ? '改为扫码' : '不扫码下班' }}</Button
        >
        <Button
          v-if="!needsScan"
          type="submit"
          :disabled="needsReason && !reviewReason.trim()"
          :loading="a.pending"
          >{{ unscanned ? '下班并提交审核' : confirmLabel }}</Button
        >
      </div>
    </form>
  </Dialog>
</template>
<style scoped>
.attendance {
  gap: 15px;
}
.personal-metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1rem 0.25rem;
}
.personal-metrics > div {
  display: grid;
  gap: 0.3rem;
}
.personal-metrics small {
  color: var(--p-text-muted-color);
}
.personal-metrics b {
  font-size: 0.9rem;
}
.attendance-scroll {
  overflow-x: auto;
  max-width: 100%;
}
.attendance table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.attendance th,
.attendance td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
  font-size: 14px;
}
.attendance thead th {
  background: var(--soft);
  color: var(--muted);
  font-weight: 500;
  font-size: 13px;
}
.attendance small {
  line-height: 1.65;
}
@media (max-width: 640px) {
  .attendance th,
  .attendance td {
    padding: 8px;
    font-size: 13px;
  }
}
</style>
