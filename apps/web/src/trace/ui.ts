import type { LedgerView, LedgerRow } from '../../../../packages/shared/trace'
import {
  moveNames,
  claimStates,
  replenishmentStates,
  lossStates,
  money,
} from '../../../../packages/shared/trace'
export const headings: Record<LedgerView, string> = {
  claims: '领用申请',
  replenishments: '补库申请',
  movements: '库存流水',
  receipts: '采购批次',
  copies: '副本履历',
  loans: '借阅记录',
  losses: '遗失处理',
}
export const dates: Record<LedgerView, string> = {
  claims: '申请日期',
  replenishments: '申请日期',
  movements: '发生日期',
  receipts: '入库日期',
  copies: '入库日期',
  loans: '借出日期',
  losses: '申报日期',
}
export const choices: Record<LedgerView, string[]> = {
  claims: claimStates,
  replenishments: replenishmentStates,
  movements: Object.keys(moveNames),
  receipts: [],
  copies: ['公开在架', '内部在库', '已借出', '待上架', '待领取', '暂不可用', '已注销'],
  loans: ['未归还', '借阅中', '已超期', '已归还', '遗失待核实', '已遗失'],
  losses: lossStates,
}
export const searchTips: Record<LedgerView, string> = {
  replenishments: '备品、申请人、审批人或用途',
  claims: '备品、申请人、处理人、任务或位置',
  movements: '备品、经办人、领用人、批次或任务',
  receipts: '供应商、批次、单据号、品名或经办人',
  copies: '书名、ISBN、副本号、供应商或批次',
  loans: '借阅人、书名、副本号、借阅号或批次',
  losses: '读者、书名、凭证、经办人或副本号',
}
export const newPurchase = () => ({
  buyer: '',
  purchasedOn: undefined as number | undefined,
  supplier: '',
  batchNo: '',
  unitCents: null as number | null,
  referenceNo: '',
  note: '',
})
export type PurchaseDraft = ReturnType<typeof newPurchase>
export const validPurchase = (p: PurchaseDraft) =>
  !!p.supplier.trim() && !!p.batchNo.trim() && p.unitCents != null && p.unitCents >= 0
export const signed = (v?: number) => (v ? (v > 0 ? '+' : '') + v : '不变')
export const eventName = (v: string) => moveNames[v] ?? v
export function fee(r: LedgerRow) {
  return r.compensation == null ? '未核定' : money(r.compensation + (r.fine ?? 0))
}
export const account = (name?: string | null, id?: string | null) =>
  id ? (name ? name + ' · ' + id : id) : '未登记'
export const operator = (row: LedgerRow) =>
  row.automatic && !row.actorName?.startsWith('仿真')
    ? '系统自动处理'
    : row.automatic === null && row.simulated && row.actor === 'admin'
      ? '历史账号 admin'
      : row.actorName || row.actor || '未登记'
export const severity = (status: string) =>
  ['已退回', '已拒绝', '已驳回', '已注销', '已超期', '已遗失'].includes(status)
    ? 'danger'
    : ['待审批', '待到货', '部分到货', '待处理', '待核实', '待赔付', '遗失待核实'].includes(status)
      ? 'warn'
      : ['已找回', '已结清', '已归还', '入库', '归还'].includes(status)
        ? 'success'
        : 'secondary'
