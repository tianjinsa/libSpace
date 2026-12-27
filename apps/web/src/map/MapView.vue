<script setup lang="ts">
import { vIndicator } from '../endfield/indicator'
import { useInspectorMotion } from '../endfield/inspector'
import { computed, ref, watch, nextTick, shallowRef, onBeforeUnmount, defineAsyncComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useQuery } from '../components/useQuery'
import {
  ArrowLeft,
  Search,
  LocateFixed,
  Minus,
  Plus,
  Box,
  Route,
  MapPin,
  ChevronRight,
  ChevronLeft,
  X,
  Flag,
  Armchair,
  Library,
  Maximize,
  ShieldAlert,
  CirclePause,
  Wrench,
  TriangleAlert,
  Expand,
  Shrink,
  PanelRightOpen,
  PanelRightClose,
} from 'lucide-vue-next'
import {
  useApp,
  effects,
  liftCode,
  liftPose,
  liftLoad,
  liftFinish,
  landingPose,
  metres,
  directlyClosed,
  floors,
  byId,
  visible,
  places,
  isFixture,
  isRoomDoor,
  floorPlaces,
  nameOf,
  types,
  route,
  routeBlocks,
  ancestors,
  levels,
  tierCapacity,
} from '../store'
import type { Place, Book, Point } from '../store'
import type { Scene, MapViewpoint } from './model'
import { info, contents, legend, layers, darkZones, type Layer } from './model'
import { shelfTotals } from './information'
import LayerPanel from './LayerPanel.vue'
import ZoneControls from '../components/ZoneControls.vue'
import {
  states,
  taskMarks,
  createSurfaceCache,
  statusIndex,
  mapMarks,
  floorStatus,
  statusText,
  type Status,
} from './status'
import Plan from './Plan.vue'
import Report from './Report.vue'
import Shelf from './Shelf.vue'
import InternalStack from './InternalStack.vue'
import SlotTimeline from '../study/SlotTimeline.vue'
import './map.css'
const TaskCreate = defineAsyncComponent(() => import('../work/TaskCreate.vue'))
const QuickBooking = defineAsyncComponent(() => import('../study/Study.vue'))
const taskAt = ref(''),
  bookingAt = ref('')
const a = useApp(),
  r = useRoute(),
  router = useRouter()
const escape = computed(() => a.page === 'escape'),
  selected = computed(() => {
    const p = byId.get(String(r.query.id))
    return p && visible(p.id, a.internal) && !escape.value ? p : undefined
  })
const lift = computed(() => {
  const code = liftCode(selected.value?.id ?? '')
  return code ? a.state.lifts[code] : undefined
})
// Keep the selected lift's text on the same clock as its animated door.
const liftTime = ref(Date.now())
watch(
  lift,
  (car, _previous, cleanup) => {
    liftTime.value = Date.now()
    const moving = () =>
      !!car &&
      (liftPose(car, liftTime.value + a.serverOffset).moving ||
        liftFinish(car) > liftTime.value + a.serverOffset)
    if (!moving()) return
    const timer = window.setInterval(() => {
      liftTime.value = Date.now()
      if (!moving()) window.clearInterval(timer)
    }, 100)
    cleanup(() => window.clearInterval(timer))
  },
  { immediate: true },
)
const liftPosition = computed(() =>
  lift.value ? liftPose(lift.value, liftTime.value + a.serverOffset) : undefined,
)
const landing = computed(() =>
  liftPosition.value && selected.value
    ? landingPose(liftPosition.value, selected.value.floor)
    : undefined,
)
const otherStop = computed(() => {
  const code = liftCode(selected.value?.id ?? '')
  if (
    !code ||
    !liftPosition.value ||
    liftPosition.value.floor === selected.value?.floor ||
    !visible(liftPosition.value.floor, a.internal)
  )
    return
  return byId.get(liftPosition.value.floor + '-' + code)
})
const wingName = computed(() => {
  const p = selected.value
  if (!p) return ''
  if (p.floor === 'B01') return '地下运营区'
  if (p.private) return '卸货区'
  if (
    p.design === 'salon' ||
    zone.value?.design === 'salon' ||
    p.kind === 'atrium' ||
    p.design === 'arc' ||
    p.id.endsWith('-C12') ||
    p.id.endsWith('-C15')
  )
    return '中庭'
  if (p.rotation || p.id.endsWith('-WT02')) return '东翼'
  if (p.y > 154 && p.x > 157) return '南厅'
  return p.x >= 120 ? '中庭' : '西翼'
})
const allowed = computed(() => floors.filter((f) => visible(f.id, a.internal)))
const floor = computed(
  () =>
    allowed.value.find((f) => f.id === (selected.value?.floor ?? r.query.floor)) ??
    allowed.value.find((f) => f.id === (a.role === 'admin' ? 'F06' : 'F01'))!,
)
const objects = computed(() => floorPlaces(floor.value.id))
const chosenLayers = ref<Layer[]>([])
const activeLayers = computed(() =>
  escape.value
    ? []
    : layers.filter((l) => chosenLayers.value.includes(l) && (a.internal || l !== '后勤任务')),
)
const unlit = computed(() => darkZones(objects.value, a.state))
const search = ref(''),
  dropdown = ref(false),
  report = ref(''),
  show3D = ref(false),
  loading = ref(false),
  error = ref(''),
  expanded = ref(false)
const wide = ref(false),
  hideDetails = ref(false)
function toggleWide() {
  wide.value = !wide.value
  hideDetails.value = wide.value
}
function leaveWide(e: KeyboardEvent) {
  if (e.key === 'Escape' && wide.value) toggleWide()
}
window.addEventListener('keydown', leaveWide)
onBeforeUnmount(() => window.removeEventListener('keydown', leaveWide))
const initialView = ref<MapViewpoint>()
const canvas = ref<{
    viewpoint: () => MapViewpoint | undefined
    focus: (p?: Place, zoom?: number) => void
    change: (scale: number) => void
    overview: (points: Point[]) => void
    lookDown: (p?: Place) => void
    inspectLift: (p: Place) => void
  }>(),
  scale = ref(1),
  drawer = ref<HTMLElement>()
useInspectorMotion(drawer, () => (hideDetails.value ? undefined : selected.value?.id))
const source = computed(() =>
  r.query.from === 'study' ||
  r.query.from === 'records' ||
  r.query.from === 'books' ||
  (r.query.from === 'stats' && a.role === 'admin') ||
  (r.query.from === 'tasks' && a.internal)
    ? r.query.from
    : '',
)
function returnToSource() {
  if (!source.value) return
  const link = a.link(source.value)
  if (history.state?.back?.split('?')[0] === link.path) router.back()
  else void router.replace(link)
}
const sheetSize = ref(0.39)
const dragging = ref(false)
let drag: { pointer: number; y: number; height: number; total: number } | undefined
let suppressClick = false
function beginDrag(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0 || !drawer.value) return
  const total = drawer.value.parentElement!.clientHeight
  drag = { pointer: e.pointerId, y: e.clientY, height: drawer.value.offsetHeight, total }
  suppressClick = false
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
function dragSheet(e: PointerEvent) {
  if (!drag || drag.pointer !== e.pointerId) return
  const delta = drag.y - e.clientY
  if (Math.abs(delta) < 4 && !dragging.value) return
  dragging.value = true
  suppressClick = true
  expanded.value = true
  sheetSize.value = Math.min(0.6, Math.max(123 / drag.total, (drag.height + delta) / drag.total))
}
function finishDrag(e: PointerEvent) {
  if (!drag || drag.pointer !== e.pointerId) return
  if (dragging.value) {
    const min = Math.min(0.6, 123 / drag.total)
    const middle = Math.max(min, 0.39)
    const n = sheetSize.value
    expanded.value = n > (min + middle) / 2
    sheetSize.value = expanded.value && n >= (middle + 0.6) / 2 ? 0.6 : 0.39
    if (!expanded.value) drawer.value?.scrollTo(0, 0)
  }
  drag = undefined
  dragging.value = false
}
function toggleSheet(e: MouseEvent) {
  if (suppressClick && e.detail) {
    suppressClick = false
    return
  }
  expanded.value = !expanded.value
  sheetSize.value = 0.6
  if (!expanded.value) drawer.value?.scrollTo(0, 0)
}
const three = shallowRef<any>(),
  active3d = ref(false)
const component = computed(() => (active3d.value && three.value ? three.value : Plan))
const {
  data: booksFound,
  loading: searching,
  failed: searchFailed,
  load: retrySearch,
} = useQuery<{ items: Book[] }>(
  () => (search.value.trim() ? 'books?q=' + encodeURIComponent(search.value.trim()) : ''),
  () => a.stamp('books'),
  230,
)
const found = computed(() => booksFound.value?.items.slice(0, 6) ?? [])
const results = computed(() => {
  const q = search.value.trim().toLowerCase()
  return q
    ? places
        .filter(
          (p) =>
            visible(p.id, a.internal) &&
            !isFixture(p) &&
            !isRoomDoor(p) &&
            (p.name + ' ' + p.id + ' ' + types[p.kind]).toLowerCase().includes(q),
        )
        .sort((p, q) => Number(q.kind === 'zone') - Number(p.kind === 'zone'))
        .slice(0, 12)
    : []
})
const origin = ref('')
watch(
  () => selected.value?.id,
  () => (origin.value = ''),
)
const blocked = computed(() => routeBlocks(a.state, floor.value.id))
const zones = computed(() =>
  objects.value
    .filter((p) => p.kind === 'zone' && visible(p.id, a.internal))
    .sort((a, b) => a.id.localeCompare(b.id)),
)
const starts = computed(() => [
  { id: '', name: '自动选择最近起点' },
  ...objects.value
    .filter(
      (p) =>
        (['stair', 'lift', 'exit', 'entrance'].includes(p.kind) ||
          (a.internal &&
            selected.value?.private &&
            floor.value.id === 'F01' &&
            (p.kind === 'dock' || (p.kind === 'freight' && selected.value.kind === 'dock')))) &&
        p.id !== selected.value?.id &&
        !effects(p.id, a.state).blocked &&
        !(a.state.emergency && p.kind === 'lift'),
    )
    .map((p) => ({ id: p.id, name: p.name })),
])
watch(starts, (list) => {
  if (!list.some((p) => p.id === origin.value)) origin.value = ''
})
const routes = computed(() => {
  const targets = escape.value ? zones.value : r.query.route && selected.value ? [selected.value] : []
  return targets
    .map((p) => route(p.id, blocked.value, escape.value, a.internal, escape.value ? '' : origin.value))
    .filter((p) => p !== null)
})
const seatsByZone = computed(() => {
  const out: Record<string, { free: number; total: number }> = {}
  for (const p of objects.value) {
    if (p.kind !== 'seat' && p.kind !== 'room') continue
    const zone = ancestors(p.id).find((id) => id.includes('-Z'))
    if (!zone) continue
    const v = (out[zone] ??= { free: 0, total: 0 })
    v.total++
    if (!effects(p.id, a.state).blocked && !contents(p, a.state, minuteNow.value).slot) v.free++
  }
  return out
})
const stats = computed(() => {
  const list = objects.value.filter((p) => p.kind === 'seat' || p.kind === 'room')
  const inventory = a.state.shelves.filter((b) => b.shelf.startsWith(floor.value.id))
  return {
    total: list.length,
    free: list.filter((p) => {
      return !effects(p.id, a.state).blocked && !contents(p, a.state, minuteNow.value).slot
    }).length,
    available: inventory.reduce((n, b) => n + b.available, 0),
    allocated: inventory.reduce((n, b) => n + b.allocated, 0),
    shelves: inventory.length,
    faults: a.state.faults.filter(
      (f) => f.target.startsWith(floor.value.id) || f.target === 'ALL' || liftCode(f.target),
    ).length,
    tasks: a.state.jobs
      .filter((j) => j.target.startsWith(floor.value.id))
      .reduce((n, j) => n + j.count, 0),
  }
})
const item = computed(() => selected.value && info(selected.value, a.state, a.now))
const children = computed(() =>
  objects.value.filter((p) => p.parent === selected.value?.id && !isFixture(p) && !isRoomDoor(p)),
)
// Repaint exactly at occupancy transitions, without rebuilding hundreds of shapes every second.
const minuteNow = computed(() => {
  const t = a.now
  let boundary = 0
  for (const s of a.state.slots)
    if (s.target.startsWith(floor.value.id)) {
      if (s.starts <= t) boundary = Math.max(boundary, s.starts)
      if (s.ends <= t) boundary = Math.max(boundary, s.ends)
    }
  return boundary || t - (t % 60000)
})
// Pinia replaces overview snapshots even when only a lift moved. A change to a
// restriction should invalidate its overlay, not the furniture or label atlas.
const restrictions = computed<{ key: string; index: ReturnType<typeof statusIndex> }>((prev) => {
  const { closed, emergency } = a.state
  const faults = activeLayers.value.length
    ? a.state.faults
    : a.state.faults.filter(
        (f) => f.kind !== '供电' || byId.get(f.target)?.kind === 'zone' || !byId.has(f.target),
      )
  const key = JSON.stringify([closed, faults, emergency?.blocked])
  return prev?.key === key ? prev : { key, index: statusIndex({ closed, faults, emergency }) }
})
const floorStates = computed(() =>
  Object.fromEntries(allowed.value.map((f) => [f.id, floorStatus(f.id, restrictions.value.index)])),
)
const currentStatus = computed(() => floorStates.value[floor.value.id] ?? [])
const statusIcon = (s: Status) =>
  s === 'closed' ? CirclePause : s === 'maintenance' ? Wrench : TriangleAlert
const surfaceCache = createSurfaceCache()
const conditions = computed(() =>
  mapMarks(floor.value.id, restrictions.value.index, a.internal, surfaceCache),
)
const taskPins = computed<{ key: string; pins: ReturnType<typeof taskMarks> }>((previous) => {
  const jobs = a.state.jobs.filter((j) => j.target.startsWith(floor.value.id))
  const key = JSON.stringify(jobs)
  return previous?.key === key ? previous : { key, pins: taskMarks(floor.value.id, jobs) }
})
const marks = computed(() => {
  if (!a.internal || !activeLayers.value.includes('后勤任务') || escape.value) return conditions.value
  return [...conditions.value, ...taskPins.value.pins]
})
const scene = computed<Scene>((previous) => {
  const id = floor.value.id
  const snapshot = a.state
  const signature = JSON.stringify([
    id,
    a.internal,
    [...unlit.value],
    activeLayers.value.length > 0,
    selected.value?.id,
    r.query.route,
    origin.value,
    escape.value,
    routes.value.map((path) => path.points),
    snapshot.slots.filter((v) => v.target.startsWith(id) && v.starts <= a.now && v.ends > a.now),
    snapshot.shelves.filter((v) => v.shelf.startsWith(id)),
  ])
  if (
    previous?.signature === signature &&
    previous.marks === marks.value &&
    previous.layers === activeLayers.value &&
    previous.state.utilities === snapshot.utilities &&
    previous.state.faults === snapshot.faults &&
    previous.state.closed === snapshot.closed
  )
    return previous
  return {
    marks: marks.value,
    objects: objects.value,
    floor: id,
    layers: activeLayers.value,
    darkZones: unlit.value,
    internal: a.internal,
    selected: selected.value?.id ?? '',
    routes: routes.value,
    state: snapshot,
    now: a.now,
    escape: escape.value,
    signature,
  }
})
const legendItems = computed(() => {
  const entries: [string, string, boolean?][] = escape.value
    ? [
        ['#059669', '疏散方向'],
        ['#fca5a5', '禁用电梯'],
      ]
    : activeLayers.value.flatMap((l) =>
        legend(l, objects.value).map(([color, label]): [string, string, boolean] => [
          color,
          label,
          l === '图书库存' || l === '书架容量',
        ]),
      )
  const present = new Set(marks.value.flatMap((m) => m.statuses))
  for (const s of present) entries.push([states[s].fill, states[s].text])
  if (selected.value) entries.unshift(['#4f46e5', '已选'])
  const areas = new Set(marks.value.filter((m) => m.shape).map((m) => states[m.statuses[0]].text))
  return entries.map(([color, label, ring]) => ({ color, label, ring, hatched: areas.has(label) }))
})
const zone = computed(
  () =>
    selected.value &&
    ancestors(selected.value.id)
      .map((id) => byId.get(id))
      .find((p) => p?.kind === 'zone'),
)
const zoneBooks = computed(() => {
  const p = selected.value
  if (p?.kind !== 'zone' || !activeLayers.value.some((l) => l === '图书库存' || l === '书架容量')) return
  return shelfTotals(scene.value).get(p.id)
})
function select(p: Place, locate = false) {
  if (!visible(p.id, a.internal)) return
  hideDetails.value = false
  if (escape.value) {
    void router.push(a.link('map', { id: p.id }))
    return
  }
  dropdown.value = false
  search.value = ''
  expanded.value = true
  if (p.id !== selected.value?.id)
    void a.locate(p.id).then(() => {
      if (locate && selected.value?.id === p.id) focus()
    })
  else if (locate) focus()
}
function findBook(b: Book) {
  if (b.shelf) {
    search.value = ''
    dropdown.value = false
    void a.locate(b.shelf, false, b.tier).then(() => {
      if (selected.value?.id === b.shelf) focus()
    })
  } else void router.push(a.link('books', { id: b.id }))
}
function switchFloor(id: string) {
  expanded.value = false
  search.value = ''
  dropdown.value = false
  void router.replace(a.link(escape.value ? 'escape' : 'map', { floor: id }))
}
function focus() {
  const p = selected.value
  canvas.value?.focus(
    p,
    !p
      ? 1
      : p.kind === 'seat'
        ? Math.min(13, Math.max(5, 6300 / window.innerWidth))
        : p.kind === 'desk'
          ? 4
          : p.kind === 'zone'
            ? 2.35
            : 2.5,
  )
}
watch(
  [() => floor.value.id, () => selected.value?.id, escape],
  async ([floorId, id, leaving], [oldFloor, oldId, previous]) => {
    if (floorId === oldFloor && id === oldId && leaving === previous) return
    initialView.value = undefined
    if (leaving) active3d.value = false
    if (id) hideDetails.value = false
    expanded.value = !!id
    sheetSize.value = 0.39
    await nextTick()
    if (oldFloor && (oldFloor !== floorId || leaving !== previous)) canvas.value?.focus()
    drawer.value?.scrollTo(0, 0)
  },
  { immediate: true },
)
function switchMode(to3d: boolean) {
  if (escape.value) return
  initialView.value = canvas.value?.viewpoint() ?? initialView.value
  active3d.value = to3d
}
async function enable() {
  loading.value = true
  show3D.value = false
  try {
    three.value = (await import('./ThreeView.vue')).default
    switchMode(true)
  } catch {
    a.say('无法下载 3D 模块，已保留平面图', true)
  } finally {
    loading.value = false
  }
}
function fail(message: string) {
  if (active3d.value) {
    switchMode(false)
    a.say(message, true)
  } else error.value = message
}
function loseSearch() {
  setTimeout(() => {
    if (!document.activeElement?.matches('.lookup input')) dropdown.value = false
  }, 180)
}
function enterSearch() {
  if (results.value.length) select(results.value[0], true)
  else if (found.value.length) findBook(found.value[0])
}
const closing = ref('')
async function toggleOpen(target: string) {
  if (!directlyClosed(target, a.state.closed)) {
    closing.value = target
    return
  }
  await a.act('opening', { target, closed: false }, '开放状态已更新')
}
async function closePlace() {
  if (closing.value && (await a.act('opening', { target: closing.value, closed: true }, '已暂停开放')))
    closing.value = ''
}
</script>
<template>
  <section class="map-layout" :class="{ wide, inspecting: !hideDetails }">
    <div class="map-main">
      <div class="map-toolbar">
        <button v-if="source && !escape" class="return-link" @click="returnToSource">
          <ArrowLeft />{{
            source === 'stats'
              ? '返回统计'
              : source === 'tasks'
                ? '返回任务'
                : source === 'books'
                  ? '返回检索'
                  : source === 'records'
                    ? '返回记录'
                    : a.role === 'student'
                      ? '返回预约'
                      : '返回资源'
          }}
        </button>
        <div class="search lookup grow">
          <Search /><InputText
            v-model="search"
            placeholder="搜索图书、办公室、座位或编号"
            maxlength="76"
            aria-label="地图搜索"
            @input="dropdown = true"
            @click="dropdown = true"
            @focus="dropdown = true"
            @blur="loseSearch"
            @keydown.enter="enterSearch"
            @keydown.esc="dropdown = false"
          />
          <div v-if="dropdown && search.trim()" class="suggest">
            <button v-for="p in results" :key="p.id" @mousedown.prevent @click="select(p, true)">
              <MapPin /><b>{{ p.name }}</b
              ><small>{{ p.id }}</small>
            </button>
            <button v-for="b in found" :key="b.id" @mousedown.prevent @click="findBook(b)">
              <Library /><b>{{ b.title }}</b
              ><small>{{ b.shelf || '内部馆藏' }}</small>
            </button>
            <p v-if="searching" role="status" class="muted">正在检索馆藏…</p>
            <button v-else-if="searchFailed" @mousedown.prevent @click="retrySearch()">
              馆藏检索失败，点击重试
            </button>
            <p v-else-if="!results.length && !found.length" class="muted">未找到匹配项</p>
          </div>
        </div>
        <LayerPanel v-if="!escape" v-model="chosenLayers" :internal="a.internal" />
        <Button
          v-if="!escape"
          :loading="loading"
          severity="secondary"
          outlined
          @click="active3d || three ? switchMode(!active3d) : (show3D = true)"
          ><Box />{{ active3d ? '2D' : '3D' }}</Button
        >
        <Tag v-else severity="danger" value="模拟疏散" />
      </div>
      <div class="map-field" :class="{ thematic: activeLayers.length > 0 }">
        <div class="floor-title">
          <span>{{ floor.id }}</span>
          <div>
            <h2>{{ floor.name }}</h2>
            <span v-if="currentStatus.length" class="current-condition">
              <span v-for="s in currentStatus" :key="s" :style="{ '--condition': states[s].ink }"
                ><component :is="statusIcon(s)" />{{ states[s].text }}</span
              >
            </span>
            <small v-else>{{
              escape ? '疏散方向 · 禁用电梯' : active3d ? '单层立体视图' : '楼层平面图'
            }}</small>
          </div>
        </div>
        <div v-indicator class="floor-list" role="group" aria-label="选择楼层">
          <button
            v-for="f in allowed"
            :key="f.id"
            :title="[f.name, statusText(floorStates[f.id])].filter(Boolean).join(' · ')"
            :aria-label="[f.id, statusText(floorStates[f.id])].filter(Boolean).join(' · ')"
            :aria-current="f.id === floor.id ? 'location' : undefined"
            :class="{ active: f.id === floor.id }"
            @click="switchFloor(f.id)"
          >
            {{ f.id }}
            <i
              v-if="floorStates[f.id].length"
              class="floor-flag"
              :style="{ background: states[floorStates[f.id][0]].fill }"
            ></i>
          </button>
        </div>
        <component
          :is="component"
          ref="canvas"
          :scene="scene"
          :initial-view="initialView"
          @select="select"
          @scale="scale = $event"
          @fail="fail"
        />
        <div v-if="error" class="map-error note danger">{{ error }}</div>
        <div class="zoom-buttons">
          <button :title="wide ? '退出大图' : '展开大图'" @click="toggleWide">
            <Shrink v-if="wide" /><Expand v-else />
          </button>
          <button
            v-if="wide"
            :title="hideDetails ? '显示详情' : '隐藏详情'"
            @click="hideDetails = !hideDetails"
          >
            <PanelRightOpen v-if="hideDetails" /><PanelRightClose v-else />
          </button>
          <button title="放大" @click="canvas?.change(1.25)"><Plus /></button
          ><small>{{ Math.round(scale * 100) }}%</small>
          <button title="缩小" @click="canvas?.change(0.8)"><Minus /></button>
          <button title="重置视角" @click="canvas?.focus()"><Maximize /></button>
          <button v-if="selected" title="聚焦目标" @click="focus"><LocateFixed /></button>
        </div>
        <div
          v-if="legendItems.length"
          class="legend"
          :class="{ many: legendItems.length > 7 }"
          aria-label="地图图例"
        >
          <span v-for="{ color, label, hatched, ring } in legendItems" :key="label"
            ><i
              class="dot"
              :class="{ hatched, ring }"
              :style="{ '--ink': color, backgroundColor: color }"
            ></i
            >{{ label }}</span
          >
        </div>
      </div>
    </div>
    <aside
      v-show="!hideDetails"
      ref="drawer"
      class="inspector"
      :class="{ expanded, dragging }"
      :style="{ '--sheet-size': 100 * sheetSize + '%' }"
    >
      <button
        class="sheet-grip"
        @click="toggleSheet"
        aria-label="展开或收起详情"
        :aria-expanded="expanded"
        @pointerdown="beginDrag"
        @pointermove="dragSheet"
        @pointerup="finishDrag"
        @lostpointercapture="finishDrag"
        @pointercancel="finishDrag"
      >
        <i></i>
      </button>
      <template v-if="escape">
        <div class="between">
          <h2 class="row bad"><ShieldAlert />应急疏散</h2>
          <small>{{ floor.id }}</small>
        </div>
        <p class="note danger">
          模拟建筑演示，不能用于现实消防指引。请按图中箭头前往可用出口或疏散楼梯，禁用电梯。
        </p>
        <div v-for="z in zones" :key="z.id" class="stack gap6">
          <b>{{ z.id }} · {{ z.name }}</b>
          <span v-if="routes.find((p) => p.target.id === z.id)" class="row good"
            ><Route />{{ routes.find((p) => p.target.id === z.id)?.origin.name }}</span
          >
          <span v-else class="bad">区域已封闭或无可用路线</span>
        </div>
        <p class="muted">
          {{
            floor.id === 'F01'
              ? '通过安全出口离开本层。'
              : floor.id === 'B01'
                ? '沿疏散楼梯上行至一层。'
                : '沿疏散楼梯下行至一层。'
          }}
        </p>
      </template>
      <template v-else-if="selected && item">
        <div class="between detail-head">
          <span class="badge"><MapPin />{{ types[selected.kind] }}</span
          ><button class="plain" title="关闭详情" @click="switchFloor(floor.id)"><X /></button>
        </div>
        <div class="stack gap6 detail-rows">
          <h2 :key="selected.id" class="place-title">
            <span>{{ selected.name }}</span>
          </h2>
          <small
            >{{ selected.id }} · {{ wingName }} ·
            {{ zone && zone !== selected ? zone.name : floor.name }}</small
          >
          <span class="row gap6"
            ><i class="dot" :style="{ background: item.color }"></i>{{ item.status
            }}<small v-if="selected.power && selected.kind !== 'zone'">
              /
              {{
                item.power
                  ? '配有插座'
                  : zone && a.state.utilities?.[zone.id]?.power === false
                    ? '区域已断电'
                    : '供电异常'
              }}</small
            ><small v-else-if="selected.kind === 'seat'"> / 无电源</small></span
          >
        </div>
        <section v-if="zoneBooks" class="zone-books stack gap6 detail-rows">
          <div class="between">
            <strong>分区馆藏</strong><small>{{ zoneBooks.count }} 座书架</small>
          </div>
          <div class="between">
            <span
              >{{ zoneBooks.slots ? '在架' : '在库' }} <b>{{ zoneBooks.available }}</b> 册</span
            >
            <span v-if="zoneBooks.slots"
              >已分配 <b>{{ zoneBooks.allocated }}</b> / {{ zoneBooks.slots }} 格</span
            >
          </div>
        </section>
        <section
          v-if="zone && a.role === 'admin'"
          class="zone-utilities detail-rows"
          aria-label="分区开关"
        >
          <div class="between">
            <strong>{{ zone === selected ? '分区开关' : zone.name + ' · 全区' }}</strong>
            <RouterLink :to="a.link('lighting', { floor: floor.id })"
              >灯光与供电 <ChevronRight
            /></RouterLink>
          </div>
          <ZoneControls :key="zone.id" :zone="zone" />
        </section>
        <div v-else-if="zone && unlit.has(zone.id)" class="note">
          {{
            a.state.utilities?.[zone.id]?.power === false ? '区域已断电，照明已关闭' : '区域照明已关闭'
          }}
        </div>
        <div v-if="selected.kind === 'room'" class="note">
          {{ selected.capacity }} 人 · 约 {{ (selected.w * selected.h * metres ** 2).toFixed(1) }} ㎡ ·
          {{ selected.services?.join(' · ') }}
        </div>
        <div v-if="selected.kind === 'entrance' || selected.kind === 'exit'" class="note">
          门内设 {{ selected.capacity }} 条人脸识别通道。仅作仿真展示，不采集人脸信息。
        </div>
        <div
          v-if="
            zone?.design === 'salon' ||
            selected.design === 'waiting-tea' ||
            selected.design === 'waiting-sofa'
          "
          class="note"
        >
          开放休息区，随到随坐，无需预约。
        </div>
        <div v-if="selected.id === 'F01-Z90' || selected.design === 'staff'" class="note">
          员工可从西馆 1 号电梯厅刷卡进入收货区。卸货车辆从北侧室外卸货口交接，读者请走公共出入口。
        </div>
        <div v-if="selected.private && selected.kind === 'freight'" class="note stack">
          <span
            >仅供收货和周转使用。从室外卸货口直达地下入库缓冲区。员工可从西馆电梯厅经员工门进入。</span
          >
          <Button
            size="small"
            outlined
            @click="select(byId.get(selected.floor === 'F01' ? 'B01-FR01' : 'F01-FR01')!, true)"
          >
            查看{{ selected.floor === 'F01' ? '地下收货区' : '一层卸货口' }}</Button
          >
        </div>
        <div v-if="selected.kind === 'atrium' && selected.design === 'void'" class="note">
          透过落地玻璃墙可俯瞰一层庭园。沿环廊可前往西馆、东馆和南窗过道。
          <Button v-if="active3d" size="small" text @click="canvas?.lookDown()">俯瞰一层庭园</Button>
        </div>
        <div v-if="lift && liftPosition" class="note">
          {{
            item.blocked || a.state.emergency
              ? (a.state.emergency ||
                item.sources.some((v) => v.source === selected?.id && v.status !== 'limited')
                  ? '停止服务'
                  : '本层暂停停靠') +
                ' · 轿厢 ' +
                liftPosition.floor
              : '轿厢 ' +
                liftPosition.floor +
                ' · ' +
                liftPosition.phase +
                (liftPosition.toward && liftPosition.toward !== liftPosition.floor
                  ? (liftPosition.call ? '接客 → ' : ' → ') + liftPosition.toward
                  : '')
          }}
          · {{ liftLoad(lift, liftTime + a.serverOffset) }} / {{ selected.capacity }} 人
          <div class="lift-line" aria-label="轿厢所在楼层">
            <span
              v-for="f in [...floors].reverse()"
              :key="f.id"
              :class="{ here: f.id === liftPosition.floor }"
              >{{ f.id }}</span
            >
          </div>
          <p v-if="!item.blocked && !a.state.emergency">
            {{ selected.floor }} 厅门{{
              !landing?.docked || !landing.open
                ? '已关闭'
                : liftPosition.phase === '开门中'
                  ? '正在打开'
                  : liftPosition.phase === '关门中'
                    ? '正在关闭'
                    : '已打开'
            }}
            <span v-if="liftPosition.call === selected.floor"> · 已呼梯</span>
            <span v-if="!a.state.traffic?.running"> · 仿真已暂停</span>
          </p>
          <template v-if="active3d">
            <div class="row wrap">
              <Button size="small" text @click="canvas?.inspectLift(selected)">正面查看轿厢</Button>
              <Button size="small" text @click="canvas?.lookDown(selected)">俯视井道</Button>
              <Button v-if="otherStop" size="small" text @click="select(otherStop, true)"
                >查看 {{ otherStop.floor }} 厅门</Button
              >
            </div>
          </template>
          <p v-if="a.role === 'admin'">暂停这部电梯将影响所有楼层。</p>
        </div>
        <div
          v-if="item.sources.length > 1 || item.faults.length"
          class="restriction-details detail-rows"
        >
          <div
            v-for="{ source, status } in item.sources.length > 1 ? item.sources : []"
            :key="source + status"
            :style="{ '--condition': states[status].ink }"
          >
            <component :is="statusIcon(status)" />
            <span
              >{{
                source === selected.id
                  ? '本对象'
                  : source === 'ALL'
                    ? '全馆'
                    : source + ' ' + nameOf(source)
              }}
              · {{ states[status].text }}</span
            >
          </div>
          <small v-if="item.faults.length">{{
            item.faults.map((f) => nameOf(f.target) + ' · ' + f.kind + '异常').join('，')
          }}</small>
        </div>
        <div class="actions">
          <Button
            size="small"
            :outlined="!!r.query.route"
            @click="a.locate(selected.id, !r.query.route, Number(r.query.tier))"
            ><Route />{{ r.query.route ? '收起路线' : '查看路线' }}</Button
          >
          <Button
            v-if="['room', 'seat'].includes(selected.kind) && a.role === 'student'"
            size="small"
            severity="success"
            :disabled="item.blocked"
            @click="bookingAt = selected.id"
            ><Armchair />预约</Button
          >
          <Button
            v-if="a.role !== 'kiosk'"
            size="small"
            severity="secondary"
            outlined
            @click="report = selected.id"
            ><Flag />上报</Button
          >
        </div>
        <label v-if="r.query.route" class="stack gap6"
          >导览起点<Select
            v-model="origin"
            :options="starts"
            option-label="name"
            option-value="id"
            aria-label="导览起点"
            placeholder="自动选择最近起点"
        /></label>
        <div v-if="r.query.route" class="note" :class="{ warn: !routes.length }">
          {{
            routes.length
              ? routes[0].distance < 0.001
                ? floor.id + ' · ' + routes[0].origin.name + ' 已在目标范围内'
                : floor.id +
                  ' · 从' +
                  routes[0].origin.name +
                  '沿指示线前往 ' +
                  selected.id +
                  ' · 约 ' +
                  Math.max(1, Math.round(routes[0].distance * metres)) +
                  ' 米'
              : origin
                ? '该起点不可达，请切换起点'
                : '目标或通道不可用，暂无可达路线'
          }}{{ r.query.tier ? ' · 第 ' + r.query.tier + ' 层' : '' }}
          <p v-if="routes.length && item.blocked">路线仅到达设备旁，故障期间暂停使用。</p>
          <Button v-if="routes.length" size="small" text @click="canvas?.overview(routes[0].points)"
            >显示全程</Button
          >
        </div>
        <div v-if="a.role === 'admin'" class="actions">
          <Button size="small" outlined severity="secondary" @click="toggleOpen(selected.id)">{{
            directlyClosed(selected.id, a.state.closed) ? '恢复开放' : '暂停开放'
          }}</Button>
          <Button size="small" outlined severity="secondary" @click="taskAt = selected.id"
            >安排任务</Button
          >
        </div>
        <hr />
        <template v-if="selected.kind === 'shelf' && !selected.private">
          <div v-if="item.shelf" class="three shelf-numbers">
            <div
              v-for="[v, k] in [
                [item.shelf.available, '在架'],
                [item.shelf.allocated, '已分配'],
                [levels * tierCapacity, '总容量'],
              ]"
              :key="String(k)"
              class="metric"
            >
              <small>{{ k }}</small><strong>{{ v }}</strong>
            </div>
          </div>
          <Shelf :id="selected.id" />
        </template>
        <InternalStack
          v-else-if="a.internal && selected.kind === 'shelf' && selected.private"
          :key="selected.id"
          :id="selected.id"
        />
        <div v-else-if="children.length" class="stack gap6 detail-rows">
          <h3>区域内对象 · {{ children.length }}</h3>
          <button v-for="p in children" :key="p.id" class="place-row" @click="select(p)">
            <span>{{ p.name }}</span><ChevronRight />
          </button>
        </div>
        <SlotTimeline
          v-if="['room', 'seat'].includes(selected.kind)"
          :key="selected.id"
          :target="selected.id"
          :closed="item.blocked"
        />
        <button
          v-if="byId.get(selected.parent)"
          class="place-row"
          @click="select(byId.get(selected.parent)!)"
        >
          <ChevronLeft />{{ nameOf(selected.parent) }}
        </button>
      </template>
      <template v-else>
        <div class="between">
          <h2>楼层概览</h2>
          <span class="badge">{{ floor.id }}</span>
        </div>
        <div v-if="currentStatus.length" class="restriction-details">
          <div v-for="s in currentStatus" :key="s" :style="{ '--condition': states[s].ink }">
            <component :is="statusIcon(s)" />{{
              restrictions.index.get('ALL')?.includes(s) ? '全馆' : floor.id + ' 整层'
            }}
            · {{ states[s].text }}
          </div>
        </div>
        <div class="map-numbers">
          <div v-if="stats.total" class="metric">
            <small>空闲{{ floor.id === 'F08' ? '房间' : '座位' }}</small
            ><strong
              >{{ stats.free }} <small>/ {{ stats.total }}</small></strong
            >
          </div>
          <div v-else-if="stats.shelves" class="metric">
            <small>在架图书</small><strong>{{ stats.available }} <small>册</small></strong>
          </div>
          <div v-else class="metric">
            <small>功能区域</small><strong>{{ zones.length }}</strong>
          </div>
          <div class="metric">
            <small>设施异常</small><strong :class="{ bad: stats.faults }">{{ stats.faults }}</strong>
          </div>
        </div>
        <div v-if="stats.total && floor.id !== 'F08'" class="between">
          <small>配置电源的座位</small
          ><b>{{ objects.filter((p) => p.kind === 'seat' && p.power).length }} / {{ stats.total }}</b>
        </div>
        <div v-if="stats.total && stats.shelves" class="between">
          <small>本层馆藏 · {{ stats.shelves }} 座书架</small><b>{{ stats.available }} 册在架</b>
        </div>
        <div v-if="a.internal" class="between">
          <small>本层未完成任务</small
          ><RouterLink :to="a.link('tasks', { floor: floor.id })">{{ stats.tasks }} 项 ↗</RouterLink>
        </div>
        <hr />
        <div class="between">
          <h3>功能分区</h3>
          <small v-if="stats.total">空闲 / 总量</small>
        </div>
        <div class="zone-list">
          <button v-for="(z, i) in zones" :key="z.id" class="place-row" @click="select(z)">
            <span class="zone-num" :class="'z' + i">{{ z.id.slice(-2) }}</span><b>{{ z.name }}</b>
            <div class="grow"></div>
            <small v-if="seatsByZone[z.id]"
              >{{ seatsByZone[z.id].free }} / {{ seatsByZone[z.id].total }}</small
            ><ChevronRight />
          </button>
        </div>
        <h3>{{ floor.id === 'B01' ? '后勤设施' : '楼层设施' }}</h3>
        <div class="actions">
          <button
            v-for="p in objects.filter(
              (p) =>
                [
                  'entrance',
                  'exit',
                  'restroom',
                  'water',
                  'kiosk',
                  'lift',
                  'office',
                  'counter',
                  'printer',
                  'atrium',
                  'dock',
                  'freight',
                ].includes(p.kind) && visible(p.id, a.internal),
            )"
            :key="p.id"
            class="quick-place"
            @click="select(p)"
          >
            {{ p.name }}
          </button>
        </div>
        <p class="muted">单击选择，左键或单指拖动平移，右键拖动旋转，滚轮缩放。双指可同时缩放和旋转。</p>
        <Button v-if="a.role === 'admin'" outlined severity="secondary" @click="toggleOpen(floor.id)">{{
          a.state.closed.includes(floor.id) ? '恢复本层开放' : '暂停本层开放'
        }}</Button>
        <Button v-if="a.role === 'student'" outlined severity="secondary" @click="report = floor.id"
          >上报楼层问题</Button
        >
      </template>
    </aside>
  </section>
  <Dialog v-model:visible="show3D" modal header="启用单层 3D 地图"
    ><div class="form">
      <p>首次使用会下载约 150 KB 压缩资源，之后使用浏览器缓存。需要浏览器支持 WebGL 2。</p>
      <Button @click="enable">加载 3D 地图</Button>
    </div></Dialog
  >
  <Dialog modal :visible="!!closing" header="暂停开放" @update:visible="closing = ''">
    <div class="form">
      <strong>{{ nameOf(closing) }} · {{ closing }}</strong>
      <p v-if="liftCode(closing)">这部电梯在所有楼层都将暂停服务，导览会改用其他可用起点。</p>
      <p v-else>
        将取消此范围内的有效预约，并暂停相关借阅和导览。重新开放后，已取消的预约不会自动恢复。
      </p>
      <div class="actions">
        <Button severity="secondary" outlined @click="closing = ''">返回</Button
        ><Button severity="danger" :loading="a.pending" @click="closePlace">确认暂停开放</Button>
      </div>
    </div>
  </Dialog>
  <TaskCreate v-if="taskAt && a.role === 'admin'" :target="taskAt" @close="taskAt = ''" />
  <QuickBooking v-if="bookingAt && a.role === 'student'" :quick="bookingAt" @close="bookingAt = ''" />
  <Report v-model="report" />
</template>
