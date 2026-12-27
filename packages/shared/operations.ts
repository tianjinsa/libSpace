import type { Booking } from './index'

export const origins = ['all', 'human', 'sim'] as const
export type Origin = (typeof origins)[number]
export const measures = ['seats', 'bookings', 'loans', 'completed', 'overdue'] as const
export const recordSize = 12
export const maxReportDays = 31
export type Period = { from: number; until: number; source: Origin }
export type Breakdown = {
  metric: (typeof measures)[number]
  hour?: number
  date?: number
  status?: Booking['status']
  kind?: string
  book?: string
  category?: string
}
export type Split = { human: number; sim: number }
export type Finished = { total: number; overdue: number; elapsed: number }
export type PeriodReport = Period & {
  through: number
  seats: number
  hours: (Split & { hour: number; possible: number })[]
  bookings: (Split & { status: Booking['status'] })[]
  days: (Split & { date: number; tasks: Finished })[]
  kinds: (Finished & { kind: string })[]
  completions: Record<keyof Split, Finished>
  popular: { id: string; title: string; shelf: string | null; total: number }[]
  categories: { name: string; total: number }[]
}
export type OperationRow = {
  id: string
  actor: string | null
  simulated: number
  at: number
  target: string | null
  status: string
  ends?: number
  checked?: number | null
  finishedAt?: number | null
  overlap?: number
  title?: string
  copyId?: string
  returned?: number | null
  kind?: string
  due?: number
  created?: number
}
export type OperationRecords = { total: number; items: OperationRow[] }
