<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import { csvText, csvTime } from '../../../../packages/shared/csv'
import CompactToggle from '../components/CompactToggle.vue'
import PageTitle from '../components/PageTitle.vue'
import { computed, ref, watch, nextTick, type Ref } from 'vue'
import { useQuery } from '../components/useQuery'
import RequestState from '../components/RequestState.vue'
import { useRoute, useRouter } from 'vue-router'
import { midnight, clockText, dayLabel, durations, quarters, rangeLabel } from './timing'
import DayBar from './DayBar.vue'
import TimeGrid from './TimeGrid.vue'
import PageBar from '../components/PageBar.vue'
import ResultView from '../components/ResultView.vue'
import { useListView } from '../components/resultView'
import {
  PlugZap,
  MapPin,
  DoorOpen,
  Armchair,
  ArrowRight,
  CalendarClock,
  Clock3,
  Filter,
  Flag,
} from 'lucide-vue-next'
import {
  useApp,
  resources,
  deskStyles,
  floors,
  byId,
  nameOf,
  ancestors,
  effects,
  conflict,
  formatTime,
  bookingStep,
  bookingBounds,
  minute,
  day,
} from '../store'
import type { Place, StudyInfo } from '../store'
import Report from '../map/Report.vue'
const props = defineProps<{ quick?: string }>()
const emit = defineEmits<{ close: [] }>()
const a = useApp(),
  route = useRoute(),
  router = useRouter()
const initial = byId.get(String(props.quick || route.query.id)),
  isStudent = computed(() => a.role === 'student')
const room = ref(initial?.kind === 'room'),
  floor = ref(initial?.floor ?? ''),
  zone = ref(''),
  power = ref(false),
  healthy = ref(false),
  available = ref(!initial && isStudent.value),
  people = ref(1),
  first = ref(0)
const design = ref('')
const filtersOpen = ref(false)
const extraFilters = computed(
  () =>
    [
      zone.value,
      healthy.value,
      ...(room.value ? [people.value !== 1] : [design.value, floor.value, power.value]),
    ].filter(Boolean).length,
)
const list = useListView('study')
const pageSize = 12
const page = computed({
  get: () => Math.floor(first.value / pageSize) + 1,
  set: (n: number) => (first.value = (n - 1) * pageSize),
})
// The draft lives only in this history entry. Back (including a phone's
// system gesture) restores the time selection without exposing it in a URL.
const saved = !props.quick && history.state?.studyDraft
const draft = saved && saved.owner === a.user?.id && saved.role === a.role ? saved : undefined
if (draft) {
  room.value = draft.room
  floor.value = draft.floor
  zone.value = draft.zone
  power.value = draft.power
  healthy.value = draft.healthy
  available.value = draft.available
  people.value = draft.people
  first.value = draft.first
  design.value = draft.design
  filtersOpen.value = draft.filtersOpen ?? false
}
function locate(id: string) {
  const studyDraft = {
    owner: a.user?.id,
    role: a.role,
    room: room.value,
    floor: floor.value,
    zone: zone.value,
    power: power.value,
    healthy: healthy.value,
    available: available.value,
    people: people.value,
    first: first.value,
    design: design.value,
    filtersOpen: filtersOpen.value,
    start: start.value,
    duration: duration.value,
    selected: selected.value?.id,
    dialog: selected.value
      ? { start: choice.value, duration: lengthChoice.value, people: party.value }
      : undefined,
    scroll: document.querySelector('.page')?.scrollTop ?? 0,
  }
  history.replaceState({ ...history.state, studyDraft }, '')
  void a.locate(id)
}
const designs = [
  { name: '全部座型', id: '' },
  ...Object.entries(deskStyles).map(([id, name]) => ({ id, name })),
]
const styleLabel = (p: Place) => deskStyles[p.design as keyof typeof deskStyles] || '阅读席'
const slotsById = computed(() => {
  const map = new Map<string, typeof a.state.slots>()
  for (const entry of a.state.slots) {
    if (!map.has(entry.target)) map.set(entry.target, [])
    map.get(entry.target)!.push(entry)
  }
  return map
})
const bounds = computed<{ first: number; last: number }>((prev) => {
  const next = bookingBounds(a.now)
  return prev?.first === next.first && prev.last === next.last ? prev : next
})
const today = computed(() => midnight(a.now))
const start = ref(bounds.value.first),
  duration = ref(60),
  selected = ref<Place | undefined>(initial && resources.includes(initial) ? initial : undefined),
  report = ref('')
if (draft) {
  selected.value = byId.get(draft.selected)
  start.value = draft.start
  duration.value = draft.duration
}
// An unsubmitted reservation has its own calendar, length and group size.
// Opening the map preserves both sets of values on this history entry.
const choice = ref<number>(draft?.dialog?.start ?? start.value)
const lengthChoice = ref<number>(draft?.dialog?.duration ?? duration.value)
const party = ref<number>(draft?.dialog?.people ?? people.value)
// The study page receives its own active bookings with the public calendar.
// The map requests them only when its quick-booking dialog is actually open.
const bundled = computed(() => (props.quick ? undefined : a.state.myStudy))
const {
  data: separate,
  failed,
  load,
} = useQuery<StudyInfo>(
  () => (isStudent.value && !bundled.value ? 'me?view=study' : ''),
  () => a.stamp('study'),
)
const me = computed(() => bundled.value ?? separate.value)
const verified = computed(() => !isStudent.value || !!me.value)
if (draft) {
  watch(
    verified,
    async (ready) => {
      if (!ready) return
      await nextTick()
      document.querySelector('.page')?.scrollTo(0, draft.scroll)
      history.replaceState({ ...history.state, studyDraft: null }, '')
    },
    { immediate: true },
  )
}
const mine = computed(
  () => me.value?.bookings.filter((b) => ['已预约', '已签到'].includes(b.status)) ?? [],
)
const dates = computed(() =>
  Array.from({ length: 8 }, (_, i) => {
    const value = today.value + i * day
    return { value, label: dayLabel(value, today.value), disabled: value + day <= bounds.value.first }
  }),
)
function selectedDate(time: Ref<number>) {
  return computed({
    get: () => midnight(time.value),
    set: (value: number) => {
      const next = value + time.value - midnight(time.value)
      time.value = Math.max(bounds.value.first, Math.min(bounds.value.last, next))
    },
  })
}
const date = selectedDate(start)
const choiceDate = selectedDate(choice)
const starts = computed(() =>
  quarters(date.value)
    .filter((t) => t >= bounds.value.first && t <= bounds.value.last)
    .map((value) => ({ value, label: clockText(value) })),
)
watch(bounds, (v) => {
  if (!selected.value && start.value < v.first) start.value = v.first
})
watch(selected, (v) => {
  if (v) {
    choice.value = start.value
    lengthChoice.value = duration.value
    party.value = people.value
  }
  if (!v && props.quick) emit('close')
  if (!v && start.value < bounds.value.first) start.value = bounds.value.first
})
const currentTime = computed(() => {
  const now = a.now
  let boundary = Math.floor(now / minute) * minute
  for (const s of a.state.slots)
    for (const time of [s.starts, s.ends]) if (time <= now) boundary = Math.max(boundary, time)
  return boundary
})
const times = computed(() => ({ from: start.value, to: start.value + duration.value * minute }))
const selection = computed(() => ({
  from: choice.value,
  to: choice.value + lengthChoice.value * minute,
}))
const levels = computed(() => [
  { label: '全部楼层', id: '' },
  ...floors
    .filter((f) => resources.some((p) => p.floor === f.id && p.kind === (room.value ? 'room' : 'seat')))
    .map((f) => ({ label: f.id + ' · ' + f.name, id: f.id })),
])
const areas = computed(() => [
  { label: '全部区域', id: '' },
  ...[
    ...new Set(
      resources
        .filter((p) => (p.kind === 'room') === room.value && (!floor.value || floor.value === p.floor))
        .map((p) => ancestors(p.id).find((x) => x.includes('-Z'))!),
    ),
  ].map((id) => ({ label: id + ' ' + nameOf(id), id })),
])
function describe(p: Place, range = times.value, count = people.value) {
  const s = effects(p.id, a.state)
  const slots = slotsById.value.get(p.id) ?? []
  const busy = slots.find((b) => conflict(range.from, range.to, b.starts, b.ends))
  const used = busy?.checked && busy.starts <= currentTime.value && busy.ends > currentTime.value
  const state = s.closed
    ? '暂停开放'
    : s.blocked
      ? '故障停用'
      : used
        ? '使用中'
        : busy
          ? '已预约'
          : s.faults.length
            ? '服务受限'
            : '可预约'
  const disabled =
    !!busy || s.blocked || !!(power.value && !s.power && !room.value) || count > p.capacity!
  const area = nameOf(ancestors(p.id).find((x) => x.includes('-Z'))!)
  const description = area + ' · ' + (room.value ? p.capacity + ' 人' : styleLabel(p))
  const facilities = room.value
    ? p.services?.join(' · ')
    : s.power
      ? '有电源'
      : p.power
        ? '暂停供电'
        : '无电源'
  const notes = s.faults.map((f) => f.kind + '异常').join(' · ') || facilities
  return {
    p,
    s,
    slots,
    busy,
    state,
    disabled,
    area,
    description,
    notes,
    score:
      (disabled ? 100 : 0) + s.faults.length * 8 + (room.value ? p.capacity! - count : 0) + slots.length,
  }
}
const result = computed(() =>
  resources
    .filter(
      (p) =>
        (p.kind === 'room') === room.value &&
        (!floor.value || floor.value === p.floor) &&
        (!zone.value || ancestors(p.id).includes(zone.value)) &&
        (!design.value || p.design === design.value) &&
        p.capacity! >= people.value,
    )
    .map((p) => describe(p))
    .filter(
      (item) =>
        (!power.value || item.s.power) &&
        (!healthy.value || !item.s.faults.length) &&
        (!available.value || !item.disabled),
    )
    .sort((x, y) => x.score - y.score || x.p.id.localeCompare(y.p.id)),
)
function exportResources() {
  return csvText(result.value, {
    查询开始: () => csvTime(times.value.from),
    查询结束: () => csvTime(times.value.to),
    楼层: (r) => r.p.floor,
    区域: (r) => r.area,
    位置编号: (r) => r.p.id,
    类型: (r) => (room.value ? '研讨室' : styleLabel(r.p)),
    容量: (r) => r.p.capacity,
    状态: (r) => r.state,
    设施说明: (r) => r.notes,
  })
}
const selectedItem = computed(() =>
  selected.value ? describe(selected.value, selection.value, party.value) : null,
)
function outside(t: number) {
  return t < bounds.value.first || t > bounds.value.last || t % bookingStep !== 0
}
const restriction = computed(() => me.value && me.value.stats.banUntil > a.now)
const overlap = (range: { from: number; to: number }) =>
  mine.value.find((b) => conflict(b.starts, b.ends, range.from, range.to))
const filterClash = computed(() => overlap(times.value))
const invalidTime = computed(() => outside(choice.value))
const clash = computed(() => overlap(selection.value))
function tab(value: boolean) {
  room.value = value
  design.value = ''
  floor.value = ''
  people.value = 1
  power.value = false
  zone.value = ''
  selected.value = undefined
}
watch(floor, () => (zone.value = ''))
watch(
  [floor, zone, design, room, people, available, power, healthy, start, duration],
  () => (first.value = 0),
)
watch(
  () => result.value.length,
  (n) => {
    if (first.value >= n) page.value = Math.max(1, Math.ceil(n / pageSize))
  },
)
async function confirm() {
  if (
    !verified.value ||
    !selected.value ||
    invalidTime.value ||
    selectedItem.value?.disabled ||
    restriction.value ||
    clash.value
  )
    return
  const starts = choice.value
  if (
    await a.act(
      'reserve',
      {
        target: selected.value.id,
        starts,
        ends: selection.value.to,
        people: party.value,
        needPower: power.value,
      },
      '预约成功，请按时在公共终端签到',
    )
  ) {
    selected.value = undefined
    if (!props.quick) await router.push(a.link('records', { tab: '预约' }))
  }
}
</script>
<template>
  <div v-if="!quick" class="content paged study">
    <div class="section-head">
      <div>
        <PageTitle section="Study spaces">{{ isStudent ? '自习预约' : '自习资源' }}</PageTitle>
        <p>
          {{
            isStudent
              ? '选择合适的时段和空间，到馆后在公共终端完成签到。'
              : '按时段查看全馆自习座位与研讨室的使用情况。'
          }}
        </p>
      </div>
      <Button
        v-if="isStudent"
        severity="secondary"
        outlined
        @click="router.push(a.link('records', { tab: '预约' }))"
        ><CalendarClock />我的预约</Button
      >
    </div>
    <div v-if="restriction" class="note danger">
      因未到次数达到限制，暂时无法预约。{{ formatTime(me!.stats.banUntil) }} 恢复资格。
    </div>
    <section class="panel study-filters" :class="{ 'show-filters': filtersOpen }">
      <div class="tabs">
        <button class="row" :class="{ active: !room }" @click="tab(false)"><Armchair />自习座位</button>
        <button class="row" :class="{ active: room }" @click="tab(true)">
          <DoorOpen />多媒体自习室
        </button>
      </div>
      <div class="filter-grid">
        <label
          >预约日期<Select
            v-model="date"
            :options="dates"
            option-label="label"
            option-value="value"
            option-disabled="disabled"
            aria-label="预约日期"
            :overlay-style="{ width: '128px' }"
          >
            <template #value
              ><span class="date-long">{{ dayLabel(date, today) }}</span
              ><span class="date-short">{{ dayLabel(date, today).slice(-5) }}</span></template
            >
          </Select></label
        >
        <label
          ><span>开始时间<span class="mobile-clock"> · 北京</span></span
          ><Select
            v-model="start"
            :options="starts"
            option-label="label"
            option-value="value"
            aria-label="开始时间"
            :overlay-style="{ width: '100px' }"
            scroll-height="240px"
        /></label>
        <label
          >使用时长<Select
            v-model="duration"
            :options="durations"
            option-label="label"
            option-value="value"
            aria-label="使用时长"
            :overlay-style="{ width: '150px' }"
          >
            <template #value
              ><span class="duration-long">{{ durations.find((d) => d.value === duration)?.label }}</span
              ><span class="duration-short">{{ duration }} 分钟</span></template
            >
          </Select></label
        >
        <label v-if="!room"
          >所在楼层<Select
            v-model="floor"
            placeholder="全部楼层"
            :options="levels"
            option-label="label"
            option-value="id"
        /></label>
        <label v-else
          >使用人数<InputNumber v-model="people" show-buttons :min="1" :max="12" :allow-empty="false"
        /></label>
        <label
          >区域<Select
            v-model="zone"
            placeholder="全部区域"
            :options="areas"
            option-label="label"
            option-value="id"
        /></label>
      </div>
      <div class="row wrap choices">
        <Select
          v-if="!room"
          v-model="design"
          class="style-pick"
          placeholder="全部座型"
          :options="designs"
          option-label="name"
          option-value="id"
          aria-label="座位类型"
        />
        <label v-if="!room" class="inline"><ToggleSwitch v-model="power" />需要电源</label>
        <label class="inline"><ToggleSwitch v-model="healthy" />环境正常</label>
        <label class="inline available-only"><ToggleSwitch v-model="available" />仅看空闲</label>
        <CompactToggle v-model="filtersOpen"
          >{{ filtersOpen ? '收起筛选' : '更多筛选'
          }}{{ extraFilters ? ' · ' + extraFilters : '' }}</CompactToggle
        >
        <div class="grow"></div>
        <small class="row"
          ><Clock3 />{{ dayLabel(date, today) }} · {{ rangeLabel(start, times.to) }}（北京时间）</small
        >
      </div>
    </section>
    <RequestState v-if="!verified" label="个人预约" :failed="failed" @retry="load" />
    <template v-else>
      <div v-if="outside(start)" class="note warn">时间已过或超出 7 天范围，请重新选择。</div>
      <div v-else-if="filterClash" class="note warn">
        你已在此时段预约了 {{ filterClash.target }}，请调整时间。
      </div>
      <div class="between wrap">
        <div class="between wrap study-summary">
          <h2>{{ result.length }} 个匹配{{ room ? '房间' : '座位' }}</h2>
          <div class="row gap6">
            <ExportCsv
              v-if="a.role === 'admin'"
              :file="room ? '研讨室查询' : '自习座位查询'"
              :source="exportResources"
              :disabled="!result.length || failed"
            /><ResultView v-model="list" />
          </div>
        </div>
        <div class="time-key">
          <span>可选</span><span>本次</span><span>已占用</span
          ><small>每 15 分钟一格 · 最多提前 7 天</small>
        </div>
      </div>
      <div class="grid seat-grid" :class="{ 'seat-list': list }">
        <div
          v-for="({ p, s, state, disabled, description, notes, busy, slots }, i) in result.slice(
            first,
            first + pageSize,
          )"
          :key="p.id"
          class="panel resource"
          :class="{ preferred: first + i === 0 && !disabled }"
        >
          <div class="resource-heading">
            <div class="icon-box">
              <DoorOpen v-if="room" /><PlugZap v-else-if="s.power" /><Armchair v-else />
            </div>
            <div class="between">
              <h3>{{ p.id }}</h3>
              <Tag
                :value="state"
                :severity="
                  s.blocked ? 'secondary' : busy ? 'info' : s.faults.length ? 'warn' : 'success'
                "
              />
            </div>
            <small :title="description">{{ description }}</small>
            <small :title="notes" :class="{ warning: s.faults.length }">{{ notes }}</small>
          </div>
          <DayBar
            :date="date"
            :from="start"
            :to="times.to"
            :slots="slots"
            :min="bounds.first"
            :max="bounds.last + bookingStep"
            :closed="s.blocked"
          />
          <div class="between resource-buttons">
            <Button text size="small" severity="secondary" @click="locate(p.id)"><MapPin />地图</Button>
            <Button size="small" :outlined="!isStudent || disabled" @click="selected = p"
              >{{ isStudent && !disabled ? '选择预约' : '时段详情' }}<ArrowRight
            /></Button>
          </div>
        </div>
      </div>
      <div v-if="!result.length" class="empty"><Filter />没有符合条件的空间，请调整时间或筛选条件。</div>
      <PageBar v-model:page="page" :rows="pageSize" :total="result.length" />
    </template>
  </div>
  <Dialog
    :visible="!!selected"
    :style="{ width: 'min(560px, 96vw)' }"
    modal
    :header="isStudent ? '确认预约信息' : '查看资源时段'"
    @update:visible="selected = undefined"
  >
    <RequestState v-if="!verified" label="个人预约" :failed="failed" @retry="load" />
    <div v-else-if="selected && selectedItem" class="form reservation">
      <div class="between">
        <h2>{{ selected.id }}</h2>
        <Tag :value="selectedItem.state" />
      </div>
      <p>
        {{ selectedItem.area }} · {{ room ? '' : styleLabel(selected) + ' · '
        }}{{ room ? selected.capacity + ' 人研讨室' : selectedItem.s.power ? '电源插座席' : '自习座位' }}
      </p>
      <small v-if="room">{{ selected.services?.join(' · ') }}</small>
      <div v-else-if="selected.power && !selectedItem.s.power" class="note warn" role="status">
        此座位设有插座，目前无法供电。如需用电，请选择其他座位。
      </div>
      <div class="two">
        <label
          >预约日期<Select
            v-model="choiceDate"
            :options="dates"
            option-label="label"
            option-value="value"
            option-disabled="disabled"
            aria-label="选择预约日期"
        /></label>
        <label
          >使用时长<Select
            v-model="lengthChoice"
            :options="durations"
            option-label="label"
            option-value="value"
            aria-label="选择使用时长"
        /></label>
      </div>
      <label v-if="room"
        >同行人数（含本人）<InputNumber
          v-model="party"
          :min="1"
          :max="selected.capacity"
          show-buttons
          :allow-empty="false"
      /></label>
      <TimeGrid
        v-model="choice"
        :date="choiceDate"
        :duration="lengthChoice"
        :min="bounds.first"
        :max="bounds.last"
        :slots="selectedItem.slots"
        :mine="mine"
        :closed="selectedItem.s.blocked"
      />
      <small v-if="isStudent"
        >可提前 15 分钟签到。开始后签到算迟到，超过 30 分钟或时段结束会释放资源。</small
      >
      <p v-if="selectedItem.s.faults.length" class="warning">
        {{ selectedItem.s.faults.map((f) => f.kind + '异常').join(' · ') }}
      </p>
    </div>
    <template #footer>
      <div v-if="verified && selected && selectedItem" class="booking-footer">
        <div class="chosen-time">
          <b>{{ dayLabel(choiceDate, today) }} · {{ rangeLabel(choice, selection.to) }}</b
          ><small>北京时间</small>
        </div>
        <p
          v-if="invalidTime || clash || restriction || selectedItem.busy || selectedItem.s.blocked"
          class="bad"
        >
          {{
            invalidTime
              ? '时间已过，请重新选择开始时间'
              : restriction
                ? '预约资格受限'
                : selectedItem.s.blocked
                  ? '此资源已停用'
                  : clash
                    ? '与个人预约重叠，请换一个时间'
                    : '所选时段已被占用，请选择其他空档'
          }}
        </p>
        <div class="actions">
          <Button severity="secondary" text @click="selected = undefined">{{
            isStudent ? '取消' : '关闭'
          }}</Button>
          <Button v-if="!quick" severity="secondary" outlined @click="locate(selected.id)"
            ><MapPin />定位</Button
          >
          <Button v-if="a.role !== 'kiosk'" severity="secondary" text @click="report = selected.id"
            ><Flag />上报</Button
          >
          <Button
            v-if="isStudent"
            class="grow"
            :loading="a.pending"
            :disabled="selectedItem.disabled || !!restriction || !!clash || invalidTime"
            @click="confirm"
            >确认预约</Button
          >
        </div>
      </div>
    </template>
  </Dialog>
  <Report v-model="report" />
</template>
<style scoped>
.duration-short,
.date-short,
.mobile-clock {
  display: none;
}
@media (min-width: 380px) and (max-width: 700px) {
  .study .study-filters .mobile-clock {
    display: inline;
  }
}
@media (max-width: 700px) {
  .study .study-filters .filter-grid {
    grid-template-columns: minmax(0, 1.22fr) minmax(0, 0.92fr) minmax(0, 1fr);
    gap: 6px;
  }
  .study-filters .filter-grid label {
    min-width: 0;
    gap: 3px;
    font-size: 12px;
  }
  .study-filters .filter-grid :deep(.p-select-label) {
    padding-inline: 6px 0;
    font-size: 13px;
  }
  .study-filters .filter-grid :deep(.p-select-dropdown) {
    width: 22px;
  }
  .study-filters:not(.show-filters) .filter-grid > label:nth-child(n + 4),
  .study-filters:not(.show-filters) .choices > :not(.available-only, .compact-toggle),
  .study-filters .duration-long {
    display: none;
  }
  .study-filters .duration-short {
    display: inline;
  }
  .study-filters .filter-grid > label:last-child {
    grid-column: 2/-1;
  }
  .study-filters .choices {
    gap: 5px 12px;
  }
  .study-filters .choices .grow {
    display: none;
  }
  .choices .compact-toggle {
    margin-left: auto;
  }
  .study-filters .style-pick {
    max-width: 100%;
  }
  .study-filters .choices small {
    font-size: 12px;
  }
  .study-filters .filter-grid :deep(.p-inputnumber-input) {
    width: 100%;
    min-width: 0;
  }
}
@media (max-width: 370px) {
  .study-filters .date-short {
    display: inline;
  }
  .study-filters .date-long {
    display: none;
  }
  .study .study-filters .filter-grid {
    grid-template-columns: minmax(0, 1fr) minmax(0, 0.95fr) minmax(0, 1.1fr);
    gap: 4px;
  }
}

.reservation {
  gap: 12px;
}
.reservation > p {
  margin-top: -5px;
  color: #64748b;
}
.reservation > p.bad {
  color: #b91c1c;
}
.booking-footer {
  display: grid;
  gap: 6px;
  width: 100%;
  border-top: 1px solid var(--line);
  padding-top: 10px;
  text-align: left;
}
.booking-footer p {
  font-size: 13px;
  margin: 0;
}
.booking-footer .actions {
  width: 100%;
  gap: 6px;
}
.booking-footer .p-button {
  padding-inline: 12px;
}
.chosen-time {
  font-size: 14px;
  padding: 11px 13px;
  color: #3730a3;
  background: #eef2ff;
  border-radius: 9px;
  font-variant-numeric: tabular-nums;
}
.chosen-time small {
  margin-left: 8px;
  color: #6366f1;
}
.time-key {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 12px;
  color: #475569;
}
.time-key span::before {
  content: '';
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  background: #99f6e4;
  margin-right: 4px;
}
.time-key span:nth-child(2)::before {
  background: #4f46e5;
}
.time-key span:nth-child(3)::before {
  background: repeating-linear-gradient(-45deg, #ea580c 0 4px, #fb923c 4px 6px);
}
.style-pick {
  min-width: 132px;
}
.filter-grid {
  display: grid;
  grid-template-columns: 1.15fr 0.8fr 1fr 1fr 1.2fr;
  gap: 16px;
}
.choices {
  gap: 22px;
}
.study {
  container: study / inline-size;
}
.study-summary {
  gap: 16px;
}
.seat-grid {
  grid-template-columns: repeat(auto-fill, minmax(min(268px, 100%), 1fr));
}
.resource {
  padding: 17px;
  gap: 12px;
}
.resource-heading {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 10px;
  align-items: center;
  min-width: 0;
}
.resource-heading .icon-box {
  grid-row: 1 / 4;
}
.resource-heading .between {
  gap: 4px;
}
.resource-heading h3,
.resource-heading .p-tag {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.resource-heading small {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.resource-heading small.warning {
  color: #b45309;
}

.resource-buttons {
  border-top: 1px solid var(--line);
  padding-top: 12px;
  margin-top: auto;
}
.resource.preferred {
  border-color: #a5b4fc;
}
.choices small svg {
  width: 15px;
}
@media (max-width: 1060px) {
  .filter-grid > label:last-child {
    grid-column: 1/-1;
  }

  .filter-grid {
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .choices {
    gap: 13px;
  }
  .choices label {
    font-size: 13px;
  }
  .choices small {
    width: 100%;
  }
}
@media (max-width: 560px) {
  .reservation {
    gap: 8px;
  }
  .choices {
    gap: 12px;
  }
  .choices .grow {
    display: none;
  }
  .resource {
    padding: 15px;
  }
  .filter-grid {
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
  }
}
.seat-list {
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: white;
}
.seat-list .resource {
  display: grid;
  grid-template-columns: minmax(260px, 0.85fr) minmax(160px, 1.25fr) auto;
  border: 0;
  background: transparent;
  border-radius: 0;
  box-shadow: none;
  align-items: center;
  padding: 12px 18px;
  gap: 12px 28px;
}
.seat-list .resource + .resource {
  border-top: 1px solid var(--line);
}
.seat-list .resource-buttons {
  margin: 0;
  padding: 0;
  border: none;
  gap: 10px;
}
.seat-list .resource-heading {
  grid-template-columns: minmax(0, 1fr);
}
.seat-list .icon-box {
  display: none;
}
.seat-list .resource-heading small {
  grid-column: 1;
}
.seat-list .resource:hover {
  background: #f8faff;
}
@container study (max-width: 770px) {
  .seat-list .resource {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 8px 20px;
  }
  .seat-list .resource-buttons {
    grid-column: 1/-1;
    justify-content: flex-end;
  }
}
@container study (max-width: 550px) {
  .study-summary {
    width: 100%;
    gap: 6px;
  }
  .study-summary h2 {
    font-size: 1.04rem;
  }
  .seat-list .resource {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    padding: 12px;
  }
  .seat-list .resource-heading {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .seat-list .resource-heading .between {
    grid-column: 1/-1;
  }
  .seat-list .resource-heading small + small {
    grid-column: 2;
    max-width: 30vw;
  }
  .seat-list .resource-buttons {
    justify-content: space-between;
  }
  .seat-list .resource-buttons .p-button {
    min-height: 33px;
    padding: 4px 8px;
  }
}
</style>
