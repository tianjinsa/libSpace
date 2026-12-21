import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { useApp } from '../store'
import type { User, Task, Claim, Supply } from '../store'
export type Worker = User & {
  load: number
  active: number
  pending: number
  started: number | null
  planned: number | null
  untilAt: number | null
  endMinute: number
}
export type Job = Task & { lastActor?: string; lastTime?: number; handoff?: string }
export type Movement = {
  id: string
  kind: string
  qty: number
  created: number
  supplyId: string
  taskId: string | null
  actor: string
}
export type WorkData = {
  tasks: Job[]
  total: number
  waiting: number
  transfers: number
  focused?: Job
  stocks: Supply[]
  claims: Claim[]
  workers: Worker[]
  movements: Movement[]
}
export function useWork(query?: () => string, view?: 'team') {
  const a = useApp(),
    info = ref<WorkData>({
      tasks: [],
      stocks: [],
      claims: [],
      workers: [],
      movements: [],
      total: 0,
      waiting: 0,
      transfers: 0,
    }),
    loading = ref(true)
  let seq = 0,
    timer: number
  async function load() {
    const n = ++seq
    try {
      const data = await a.api<Partial<WorkData>>(
        'tasks?view=' + (view ?? a.page) + (query ? '&' + query() : ''),
      )
      if (n === seq)
        info.value = {
          tasks: [],
          stocks: [],
          claims: [],
          workers: [],
          movements: [],
          total: 0,
          waiting: 0,
          transfers: 0,
          ...data,
        }
    } catch (e) {
      if (n === seq) a.error(e)
    } finally {
      if (n === seq) loading.value = false
    }
  }
  watch(() => a.stamp('staff', 'supplies'), load, { immediate: true })
  if (query)
    watch(query, () => {
      seq++
      loading.value = true
      window.clearTimeout(timer)
      timer = window.setTimeout(load, 140)
    })
  onBeforeUnmount(() => {
    seq++
    window.clearTimeout(timer)
  })
  const me = computed(() => info.value.workers.find((w) => w.id === a.user?.id))
  const name = (id?: string | null) =>
    info.value.workers.find((w) => w.id === id)?.name || id || '待分配'
  const stock = (id: string) => info.value.stocks.find((s) => s.id === id)?.name ?? id
  return { info, loading, load, me, name, stock }
}
export const clockLabel = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
export const dutyText = (w: Worker, now: number) =>
  w.started && w.planned && w.untilAt && w.untilAt > w.planned && w.planned <= now
    ? '加班 · ' + w.duty
    : w.duty
export const stoppedByShift = (t: Job) =>
  t.status === '已暂停' && t.lastAction?.endsWith('暂停') && t.lastAction !== '暂停'
    ? t.lastAction.slice(0, -2)
    : ''
export const skills = ['维修', '图书', '保洁', '巡检']
