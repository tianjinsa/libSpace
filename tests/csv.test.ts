import { expect, test } from 'vitest'
import { csvText, csvWriter, csvTime, csvYuan } from '../packages/shared/csv'
import { ledgerColumns, taskColumns } from '../apps/server/src/exportColumns'
import type { LedgerRow } from '../packages/shared/trace'
import type { Task } from '../packages/shared'

test('导出 UTF-8 表头、逗号、双引号、多行及负数，空值保留空白', () => {
  const text = csvText([{ a: '周,师傅', b: '第一行\r\n"处理"完成', delta: -3, blank: null }], {
    姓名: (r) => r.a,
    说明: (r) => r.b,
    变动: (r) => r.delta,
    票号: (r) => r.blank,
  })
  expect(text).toBe('\uFEFF"姓名","说明","变动","票号"\r\n"周,师傅","第一行\r\n""处理""完成",-3,\r\n')
  expect(csvTime(Date.UTC(2026, 11, 26, 16, 8, 4))).toBe('2026-12-27 00:08:04')
  expect(csvTime(undefined)).toBe('')
  expect(csvYuan(0)).toBe('0.00')
  expect(csvYuan(308)).toBe('3.08')
  expect(csvYuan(null)).toBe('')
})
test('防止表格公式执行并限制导出字段，未选中字段不泄漏', () => {
  const w = csvWriter<{ msg: string; secret: string }>({ 备注: (r) => r.msg })
  for (const msg of ['=1+1', '+4', '-3', '  @x', '\t1', '\r\n=2', '\uFEFF ＋3']) {
    const row = w.row({ msg, secret: 'private' })
    expect(row.startsWith('"\'')).toBe(true)
    expect(row).not.toContain('private')
  }
  expect(csvText([], { 编号: () => 1 })).toBe('\uFEFF"编号"\r\n')
})
test('采购按分换算总价，未知历史金额留空，领用和补库不导出主管采购列', () => {
  const purchase = ledgerColumns.receipts
  const r = { qty: 6, unitCents: 1860 } as LedgerRow
  expect(purchase['单价（元）'](r)).toBe('18.60')
  expect(purchase['总额（元）'](r)).toBe('111.60')
  expect(purchase['总额（元）']({ ...r, unitCents: null })).toBe('')
  for (const c of [ledgerColumns.claims, ledgerColumns.replenishments])
    expect(csvWriter(c).header).not.toMatch(/单价|供应商|票据|金额/)
  expect(taskColumns.实际完成时间({ status: '执行中', due: Date.now() } as Task)).toBe('')
})
