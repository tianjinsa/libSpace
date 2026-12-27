import { traceTime } from './trace'

export type CsvCell = string | number | boolean | null | undefined
export type CsvColumns<T> = Record<string, (row: T) => CsvCell>
export const csvTime = (t?: number | null) => (t == null ? '' : traceTime(t))
export const csvSource = (sim?: number | boolean | null) => (sim == null ? '' : sim ? '仿真' : '人工')
export const csvYuan = (n?: number | null) => (n == null ? '' : (n / 100).toFixed(2))

function cell(value: CsvCell) {
  if (value == null) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  let s = String(value)
  // Spreadsheet formula triggers can follow whitespace, a BOM or control characters.
  // Only shield strings so negative stock movements remain usable numbers.
  if (/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(s) || /^[\t\r\n]/u.test(s)) s = "'" + s
  return '"' + s.replaceAll('"', '""') + '"'
}

export function csvWriter<T>(columns: CsvColumns<T>) {
  const fields = Object.values(columns)
  return {
    header: '\uFEFF' + Object.keys(columns).map(cell).join(',') + '\r\n',
    row: (r: T) => fields.map((read) => cell(read(r))).join(',') + '\r\n',
  }
}

// Only used for views that already hold the entire filtered result.
export function csvText<T>(rows: readonly T[], columns: CsvColumns<T>) {
  const writer = csvWriter(columns)
  return writer.header + rows.map(writer.row).join('')
}
