import { libraryOffset, minute } from '../store'
import type { Breakdown, Origin, Split } from '../../../../packages/shared/operations'

export const sourceNames: Record<Origin, string> = {
  all: '全部来源',
  human: '人工业务',
  sim: '仿真业务',
}
export type Drill = { label: string; filter: Breakdown }
export const dateKey = (stamp: number) => new Date(stamp + libraryOffset).toISOString().slice(0, 10)
export const dayLabel = (stamp: number) => dateKey(stamp).slice(5).replace('-', '/')
export const midnight = (value: string) => Date.parse(value + 'T00:00:00+08:00')
export const twoDigits = (n: number) => String(n).padStart(2, '0')
export const hourLabel = (h: number) => twoDigits(h) + ':00–' + twoDigits(h + 1) + ':00'
export const count = (s: Split) => s.human + s.sim
export const number = (n: number) => n.toLocaleString('zh-CN')
export const ratio = (n: number, total: number) => {
  if (!total) return '—'
  const pct = (n / total) * 100
  return (pct > 0 && pct < 0.01 ? '<0.01' : Number(pct.toFixed(2))) + '%'
}
export const minutes = (ms: number) =>
  ms > 0 && ms < minute / 10 ? '<0.1' : String(Number((ms / minute).toFixed(1)))
export const params = (data: object) =>
  new URLSearchParams(
    Object.entries(data)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => [name, String(value)]),
  ).toString()
