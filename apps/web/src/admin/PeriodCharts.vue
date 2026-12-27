<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import { csvText, csvTime } from '../../../../packages/shared/csv'
import { vIndicator } from '../endfield/indicator'
import { computed } from 'vue'
import {
  ArrowUpRight,
  Armchair,
  BookOpen,
  Timer,
  ClockAlert,
  MapPin,
  Info,
  ChevronRight,
} from 'lucide-vue-next'
import { useApp, bookingStates, hour } from '../store'
import type { Breakdown, PeriodReport, Split, Finished } from '../../../../packages/shared/operations'
import {
  sourceNames,
  dateKey,
  count,
  number,
  ratio,
  minutes,
  hourLabel,
  twoDigits,
  dayLabel,
  type Drill,
} from './report'
import TrendBars from './TrendBars.vue'
const props = defineProps<{ report: PeriodReport }>()
const byDay = defineModel<boolean>('byDay', { required: true })
const emit = defineEmits<{ open: [drill: Drill] }>()
const a = useApp()
function open(label: string, filter: Breakdown) {
  emit('open', { label, filter })
}
const sum = (items: Split[]) =>
  items.reduce((s, row) => ({ human: s.human + row.human, sim: s.sim + row.sim }), { human: 0, sim: 0 })
const used = computed(() => sum(props.report.hours))
const possible = computed(() => props.report.hours.reduce((n, h) => n + h.possible, 0))
const loans = computed(() => sum(props.report.days))
const bookings = computed(() => sum(props.report.bookings))
const completed = computed(
  () => props.report.completions.human.total + props.report.completions.sim.total,
)
const mean = (value: Finished) => (value.total ? minutes(value.elapsed / value.total) + ' 分' : '—')
const elapsed = computed(() => props.report.kinds.reduce((n, r) => n + r.elapsed, 0))
const overdue = computed(() => props.report.kinds.reduce((n, r) => n + r.overdue, 0))
const cards = computed(() => {
  const all = props.report.source === 'all'
  const task = props.report.completions
  return [
    {
      metric: 'seats',
      title: '座位利用率',
      value: ratio(count(used.value), possible.value),
      icon: Armchair,
      tone: 'violet',
      amount: count(used.value),
      detail: all
        ? '人工 ' +
          ratio(used.value.human, possible.value) +
          ' · 仿真 ' +
          ratio(used.value.sim, possible.value)
        : number(Math.round((count(used.value) / hour) * 10) / 10) + ' 座位小时',
    },
    {
      metric: 'loans',
      title: '借阅量',
      value: number(count(loans.value)),
      suffix: '册次',
      icon: BookOpen,
      tone: 'teal',
      amount: count(loans.value),
      detail: all
        ? '人工 ' + number(loans.value.human) + ' · 仿真 ' + number(loans.value.sim)
        : '按借出时间统计',
    },
    {
      metric: 'completed',
      title: '平均结单用时',
      value: completed.value ? minutes(elapsed.value / completed.value) : '—',
      suffix: completed.value ? '分钟' : '',
      icon: Timer,
      tone: 'blue',
      amount: completed.value,
      detail: all
        ? '人工 ' + mean(task.human) + ' · 仿真 ' + mean(task.sim)
        : '完成 ' + number(completed.value) + ' 单',
    },
    {
      metric: 'overdue',
      title: '结单逾期率',
      value: ratio(overdue.value, completed.value),
      icon: ClockAlert,
      tone: 'orange',
      amount: overdue.value,
      detail: all
        ? '人工 ' +
          ratio(task.human.overdue, task.human.total) +
          ' · 仿真 ' +
          ratio(task.sim.overdue, task.sim.total)
        : '逾期 ' + number(overdue.value) + ' / 已完成 ' + number(completed.value) + ' 单',
    },
  ] as const
})
const seatBars = computed(() =>
  props.report.hours.map((h) => ({ ...h, label: hourLabel(h.hour), tick: twoDigits(h.hour) })),
)
const loanBars = computed(() =>
  props.report.days.map((d) => ({ ...d, label: dayLabel(d.date), tick: dayLabel(d.date) })),
)
const cohorts = computed(() =>
  bookingStates.map((status) => ({
    status,
    total: count(props.report.bookings.find((r) => r.status === status) ?? { human: 0, sim: 0 }),
  })),
)
const taskRows = computed(() =>
  byDay.value
    ? props.report.days
        .map((d) => ({ ...d.tasks, label: dayLabel(d.date), filter: { date: d.date } }))
        .reverse()
    : props.report.kinds.map((k) => ({ ...k, label: k.kind, filter: { kind: k.kind } })),
)
function exportEfficiency() {
  return csvText<(typeof taskRows.value)[number]>(taskRows.value, {
    起始时间: () => csvTime(props.report.from),
    统计截至: () => csvTime(props.report.through),
    来源: () => sourceNames[props.report.source],
    [byDay.value ? '日期' : '类型']: (r) => ('date' in r.filter ? dateKey(r.filter.date) : r.label),
    完成单数: (r) => r.total,
    '平均结单耗时（分钟）': (r) => (r.total ? (r.elapsed / r.total / 60000).toFixed(2) : ''),
    逾期单数: (r) => r.overdue,
    '逾期率（%）': (r) => (r.total ? ((r.overdue * 100) / r.total).toFixed(2) : ''),
  })
}
const mostTasks = computed(() => Math.max(1, ...taskRows.value.map((row) => row.total)))
const noData = computed(
  () => !completed.value && !count(bookings.value) && !count(used.value) && !count(loans.value),
)
const colors = ['#467ae5', '#6d5eea', '#10a492', '#94a3b8', '#e29438', '#c07da2']
</script>

<template>
  <div v-if="noData" class="panel empty-period">
    <Info />所选日期和来源暂无座位、借阅或结单记录，可切换来源或扩大日期范围。
  </div>
  <template v-else>
    <section class="kpis" aria-label="期间关键指标">
      <button
        v-for="k in cards"
        :key="k.metric"
        class="panel kpi"
        :class="k.tone"
        :disabled="!k.amount"
        @click="open(k.title, { metric: k.metric })"
      >
        <span class="name"
          ><i><component :is="k.icon" /></i>{{ k.title }}<small v-if="k.metric === 'seats'">估算</small
          ><ArrowUpRight v-if="k.amount"
        /></span>
        <strong
          >{{ k.value }} <small v-if="'suffix' in k">{{ k.suffix }}</small></strong
        >
        <small>{{ k.detail }}</small>
      </button>
    </section>
    <div class="pairs">
      <section class="panel trend">
        <div class="between wrap">
          <h2>分时座位利用率</h2>
          <div class="legend">
            <span v-if="report.source !== 'sim'">人工</span
            ><span class="sim" v-if="report.source !== 'human'">仿真</span>
          </div>
        </div>
        <small>按每小时已签到时长估算 · 全馆 {{ number(report.seats) }} 席</small>
        <TrendBars
          v-if="count(used)"
          :points="seatBars"
          :source="report.source"
          unit="%"
          @pick="(i) => open(hourLabel(i) + ' 座位利用', { metric: 'seats', hour: i })"
        />
        <div v-else class="empty">该期间暂无有效签到时长</div>
        <details>
          <summary><Info />利用率如何计算</summary>
          <p>
            取已签到、已完成座位的有效时长，按小时拆分。起点取签到与预约开始时间中较晚者，终点取离座、预约结束及统计截止时间中最早者。历史记录缺少离座时间时按预约结束估算。取消、未到、未签到及研讨室均不计入。
          </p>
          <p>
            每小时的分母为当前固定座位数 ×
            所选日期中该小时已过去的时长。各来源共用分母，未扣除无法追溯的停用座位。缺少记录的时段按零计，可能低估使用情况。斜纹表示尚未到达的时段。
          </p>
        </details>
      </section>
      <section class="panel trend">
        <div class="between wrap">
          <h2>每日借阅量</h2>
          <div class="legend">
            <span v-if="report.source !== 'sim'">人工</span
            ><span class="sim" v-if="report.source !== 'human'">仿真</span>
          </div>
        </div>
        <small>按借出日计册次 · 包含已归还图书</small>
        <TrendBars
          v-if="count(loans)"
          :points="loanBars"
          :source="report.source"
          unit="册次"
          @pick="
            (i) => open(loanBars[i].label + ' 借阅记录', { metric: 'loans', date: loanBars[i].date })
          "
        />
        <div v-else class="empty">该期间暂无借阅记录</div>
        <button v-if="count(loans)" class="link" @click="open('借阅记录', { metric: 'loans' })">
          查看全部 {{ number(count(loans)) }} 条借阅 <ChevronRight />
        </button>
      </section>
      <section class="panel">
        <div class="between wrap">
          <h2>座位预约状态</h2>
          <button v-if="count(bookings)" class="link" @click="open('座位预约', { metric: 'bookings' })">
            {{ number(count(bookings)) }} 条预约 <ChevronRight />
          </button>
        </div>
        <small>按预约开始日归组，显示当前状态。截止时尚未开始的预约不计入。</small>
        <template v-if="count(bookings)">
          <div class="distribution" aria-hidden="true">
            <i
              v-for="(row, i) in cohorts"
              :key="row.status"
              :style="{ flex: row.total, background: colors[i] }"
            />
          </div>
          <div>
            <button
              class="line booking"
              v-for="(r, i) in cohorts"
              :key="r.status"
              :disabled="!r.total"
              @click="open(r.status + '的座位预约', { metric: 'bookings', status: r.status })"
            >
              <span><i class="dot" :style="{ background: colors[i] }" />{{ r.status }}</span>
              <b>{{ number(r.total) }}</b><small>{{ ratio(r.total, count(bookings)) }}</small
              ><ChevronRight />
            </button>
          </div>
        </template>
        <div v-else class="empty">该期间没有开始的座位预约</div>
      </section>
      <section class="panel">
        <div class="between wrap">
          <h2>后勤结单效率</h2>
          <div class="grouping-tools row gap6">
            <ExportCsv file="后勤结单效率" :source="exportEfficiency" :disabled="!completed" />
            <div v-indicator class="grouping">
              <button :aria-pressed="!byDay" @click="byDay = false">按类型</button>
              <button :aria-pressed="byDay" @click="byDay = true">按日期</button>
            </div>
          </div>
        </div>
        <small>从创建计至完成，按完成日归组。逾期率按超出截止时间的结单数占全部结单数计算。</small>
        <div v-if="completed" class="task-body">
          <div class="efficiency headings">
            <span>{{ byDay ? '日期' : '类型' }}</span><span>完成</span><span>均时/分</span
            ><span>逾期</span><span>逾期率</span>
          </div>
          <div class="efficiency" v-for="row in taskRows" :key="row.label">
            <button
              :disabled="!row.total"
              :aria-label="row.label + ' 完成 ' + row.total + ' 单'"
              :style="{ '--share': (row.total / mostTasks) * 100 + '%' }"
              @click="open(row.label + ' · 结单', { metric: 'completed', ...row.filter })"
            >
              <span>{{ row.label }}</span><b>{{ number(row.total) }}</b
              ><span>{{ row.total ? minutes(row.elapsed / row.total) : '—' }}</span>
            </button>
            <button
              :disabled="!row.overdue"
              :aria-label="row.label + ' 逾期 ' + row.overdue + ' 单'"
              :class="{ late: row.overdue }"
              @click="open(row.label + ' · 逾期结单', { metric: 'overdue', ...row.filter })"
            >
              <span>{{ row.overdue }}</span><span>{{ ratio(row.overdue, row.total) }}</span>
            </button>
          </div>
        </div>
        <div v-else class="empty">暂无已完成任务，平均用时及逾期率不适用</div>
        <button class="link" v-if="completed" @click="open('后勤任务结单', { metric: 'completed' })">
          完成 {{ number(completed) }} 单 · 其中逾期 {{ number(overdue) }} 单 <ChevronRight />
        </button>
      </section>
      <template v-if="report.popular.length">
        <section class="panel">
          <div class="between wrap">
            <h2>热门借阅</h2>
            <small>册次 · 可定位当前书架</small>
          </div>
          <div>
            <div class="rank" v-for="(book, i) in report.popular" :key="book.id">
              <button class="line" @click="open(book.title, { metric: 'loans', book: book.id })">
                <small>{{ twoDigits(i + 1) }}</small><span>{{ book.title }}</span
                ><b>{{ number(book.total) }}</b>
              </button>
              <button
                class="plain"
                v-if="book.shelf"
                :aria-label="'定位' + book.title"
                :title="book.shelf"
                @click="a.locate(book.shelf)"
              >
                <MapPin /></button
              ><span v-else />
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="between wrap">
            <h2>借阅热门分类</h2>
            <small>按册次排序</small>
          </div>
          <div>
            <button
              v-for="row in report.categories"
              :key="row.name"
              class="line category"
              @click="open(row.name + ' · 借阅', { metric: 'loans', category: row.name })"
            >
              <span>{{ row.name }}</span><i
                ><i :style="{ width: (row.total / report.categories[0].total) * 100 + '%' }"
              /></i>
              <b>{{ number(row.total) }}</b><ChevronRight />
            </button>
          </div>
        </section>
      </template>
    </div>
  </template>
  <small>预约和借阅按读者账号区分来源，任务使用派单时记录的来源。借阅分类和书架以当前书目为准。</small>
</template>
<style scoped>
.kpis,
.pairs {
  display: grid;
  gap: 14px;
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.pairs {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
}
.panel {
  padding: 18px;
  gap: 12px;
}
.panel .between {
  gap: 6px;
}
button {
  color: inherit;
}
.kpi {
  --tone: #5149ce;
  --bg: #eeedff;
  align-items: flex-start;
  gap: 7px;
  text-align: left;
  transition:
    box-shadow 0.15s,
    border-color 0.15s;
}
.teal {
  --tone: #078677;
  --bg: #dff8f4;
}
.blue {
  --tone: #2563c2;
  --bg: #e7f0ff;
}
.orange {
  --tone: #b85a15;
  --bg: #fff1dc;
}
.kpi:hover:enabled {
  border-color: var(--tone);
  box-shadow: 0 4px 16px #1e293b10;
}
.kpi strong {
  font-size: clamp(22px, 2.1vw, 30px);
  color: var(--ink);
  letter-spacing: -0.03em;
}
.kpi strong small {
  font-size: 13px;
  font-weight: 500;
}
.name,
.link,
summary,
.legend,
.legend span,
.empty-period {
  display: flex;
  align-items: center;
  gap: 6px;
}
.name {
  width: 100%;
  font-weight: 600;
  color: #415271;
}
.name i {
  border-radius: 9px;
  height: 31px;
  width: 31px;
  background: var(--bg);
  color: var(--tone);
  display: grid;
  place-items: center;
  margin-right: 2px;
}
.name > svg {
  margin-left: auto;
  color: #8491a8;
  width: 16px;
}
.name small {
  font-weight: 400;
  font-size: 11px;
}
.trend {
  container-type: inline-size;
  gap: 9px;
}
.legend {
  font-size: 12px;
  color: var(--muted);
  gap: 12px;
}
.legend span::before,
.dot {
  content: '';
  display: inline-block;
  border-radius: 3px;
  width: 9px;
  height: 9px;
  background: #534de6;
}
.legend .sim::before {
  background: #0fafa4;
}
.empty,
.empty-period {
  justify-content: center;
  color: var(--muted);
  font-size: 13px;
}
.empty {
  display: grid;
  place-items: center;
  min-height: 202px;
  text-align: center;
  background: var(--soft);
  border-radius: 9px;
}
.empty-period {
  flex-direction: row;
  min-height: 200px;
}
.link,
summary {
  font-size: 13px;
  background: none;
  color: var(--primary);
  font-weight: 550;
  padding: 0;
  border: 0;
  cursor: pointer;
  min-height: 20px;
  align-self: flex-start;
}
.link svg,
summary svg,
.line svg {
  width: 15px;
  height: 15px;
}
details p {
  font-size: 13px;
  margin-top: 8px;
  color: #475569;
}
summary {
  color: #506582;
  list-style: none;
}
summary::-webkit-details-marker {
  display: none;
}
.grouping {
  background: #f1f5f9;
  border-radius: 8px;
  padding: 2px;
  display: flex;
}
.grouping button {
  font-size: 12px;
  background: none;
  color: var(--muted);
  padding: 5px 9px;
  border: none;
  border-radius: 6px;
}
.grouping [aria-pressed='true'] {
  background: #fff;
  box-shadow: 0 1px 3px #1e293b20;
  color: var(--primary);
}
.distribution {
  display: flex;
  height: 10px;
  border-radius: 6px;
  overflow: hidden;
}
.line,
.rank,
.efficiency,
.efficiency button {
  display: grid;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  min-height: 39px;
}
.line,
.efficiency button {
  background: none;
  border: 0;
  width: 100%;
  padding: 0 4px;
  border-radius: 7px;
  text-align: right;
}
.line span,
.efficiency button:first-child span:first-child {
  text-align: left;
}
.line span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.line:enabled:hover,
.efficiency button:enabled:hover {
  background: #f1f5ff;
  color: var(--primary);
}
.line svg {
  color: #9aaac2;
}
.booking {
  grid-template-columns: 1fr auto 74px 15px;
}
.line:disabled svg {
  visibility: hidden;
}
.dot {
  margin-right: 10px;
}
.category {
  grid-template-columns: minmax(62px, 27%) 1fr 45px 16px;
}
.category i {
  display: block;
  height: 8px;
  background: #edf1f8;
  border-radius: 6px;
}
.category i i {
  background: #0ca89c;
}
.rank {
  grid-template-columns: 1fr 34px;
}
.rank .line {
  grid-template-columns: 24px minmax(0, 1fr) auto;
  text-align: left;
}
.rank .plain svg {
  width: 16px;
}
.task-body {
  max-height: 276px;
  overflow: auto;
}
.efficiency {
  grid-template-columns: 1.4fr 1fr;
  gap: 0;
  border-bottom: 1px solid #eff2f7;
}
.efficiency button {
  grid-template-columns: 1fr 0.8fr 1fr;
  gap: 3px;
}
.efficiency button + button {
  grid-template-columns: 0.75fr 1.25fr;
}
.efficiency button:first-child {
  position: relative;
}
.efficiency button:first-child:after {
  position: absolute;
  content: '';
  bottom: 1px;
  left: 3px;
  width: var(--share);
  height: 3px;
  border-radius: 4px;
  background: #c7d2fe;
}
.efficiency button b {
  color: var(--primary);
}
.efficiency .late {
  color: #b45309;
}
.headings {
  grid-template-columns: 1fr 0.8fr 1fr 0.75fr 1.25fr;
  text-align: right;
  position: sticky;
  top: 0;
  background: #f8fafc;
  color: var(--muted);
  font-size: 12px;
  padding: 0 4px;
  border-radius: 6px;
}
.headings span:first-child {
  text-align: left;
}
@media (max-width: 1120px) {
  .kpis {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .panel {
    padding: 14px;
  }
}
@media (max-width: 980px) {
  .pairs {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 600px) {
  .kpis,
  .pairs {
    gap: 10px;
  }
  .name {
    font-size: 12px;
    gap: 4px;
  }
  .name i {
    width: 24px;
    height: 24px;
    border-radius: 7px;
  }
  .name i svg {
    width: 15px;
  }
  .name > svg {
    display: none;
  }
  .kpi {
    padding: 12px 10px;
    gap: 6px;
  }
  .kpi > small {
    font-size: 11px;
  }
  .kpi strong small {
    font-size: 11px;
  }
  .efficiency button {
    font-size: 12px;
  }
  .trend {
    gap: 8px;
  }
}
</style>
