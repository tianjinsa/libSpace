import { bookingStep, day, minute, libraryDay, libraryOffset } from '../store'
export const midnight = libraryDay
const fmt = (n: number) => String(n).padStart(2, '0')
export const clockText = (t: number) => {
  const d = new Date(t + libraryOffset)
  return fmt(d.getUTCHours()) + ':' + fmt(d.getUTCMinutes())
}
export const dayLabel = (t: number, today: number) => {
  const d = new Date(t + libraryOffset)
  const label =
    t === today ? '今天' : t === today + day ? '明天' : '周' + '日一二三四五六'[d.getUTCDay()]
  return label + ' ' + fmt(d.getUTCMonth() + 1) + '/' + fmt(d.getUTCDate())
}
export const durations = Array.from({ length: 23 }, (_, i) => {
  const value = ((i + 2) * bookingStep) / minute
  const hours = Math.floor(value / 60)
  const rest = value % 60
  return {
    value,
    label: (hours ? hours + ' 小时' : '') + (rest ? (hours ? ' ' : '') + rest + ' 分钟' : ''),
  }
})
export const quarters = (date: number) =>
  Array.from({ length: day / bookingStep }, (_, i) => date + i * bookingStep)
// Clip a reservation to one calendar day, using 24:00 for its right edge.
export const dayRangeLabel = (date: number, start: number, end: number) =>
  clockText(Math.max(start, date)) + ' – ' + (end >= date + day ? '24:00' : clockText(end))
export const rangeLabel = (start: number, end: number) =>
  clockText(start) + ' – ' + (midnight(end) > midnight(start) ? '次日 ' : '') + clockText(end)
