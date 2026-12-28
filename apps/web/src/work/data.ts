import { computed, shallowRef, watch } from 'vue'
import { useQuery } from '../components/useQuery'
import { useApp } from '../store'
import type { User, Task, Claim, Supply, WorkHours, ClockPolicy } from '../store'
export type Worker = User &
  WorkHours &
  ClockPolicy & {
    workPost: string | null
    load: number
    active: number
    pending: number
    shiftId: string | null
    isLate: number | null
    requirePunchScan: number
    started: number | null
    planned: number | null
    untilAt: number | null
    defaultStart: number
    defaultEnd: number
    independent: number
  }
export type Job = Task & {
  completedAt?: number | null
  lastActor?: string
  lastTime?: number
  handoff?: string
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
  pending?: number
}
export function useWork(query?: () => string, view?: 'team', focus?: () => string) {
  const a = useApp()
  const { data, loading, failed, load, path } = useQuery<Partial<WorkData>>(
    () => {
      const params = query?.()
      return query && !params ? '' : 'tasks?view=' + (view ?? a.page) + (params ? '&' + params : '')
    },
    () => a.stamp('staff', 'supplies'),
    query ? 140 : 0,
    (path) =>
      a.api<Partial<WorkData>>(path + (focus?.() ? '&focus=' + encodeURIComponent(focus()) : '')),
  )
  // Staff identity and shifts are independent of the task result filters.
  const workers = shallowRef<Worker[]>([])
  watch(data, (result) => {
    if (result?.workers) workers.value = result.workers
  })
  const info = computed<WorkData>(() => ({
    tasks: [],
    stocks: [],
    claims: [],
    workers: workers.value,
    total: 0,
    waiting: 0,
    transfers: 0,
    ...data.value,
  }))
  const me = computed(() => info.value.workers.find((w) => w.id === a.user?.id))
  const name = (id?: string | null) =>
    info.value.workers.find((w) => w.id === id)?.name || id || '待分配'
  const stock = (id: string) => info.value.stocks.find((s) => s.id === id)?.name ?? id
  return { info, loading, failed, load, me, name, stock, path }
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
