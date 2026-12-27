export const ledgerViews = [
  'claims',
  'replenishments',
  'movements',
  'receipts',
  'copies',
  'loans',
  'losses',
] as const
export type LedgerView = (typeof ledgerViews)[number]
export const ledgerSize = 20
export const replenishmentStates = [
  '待审批',
  '待到货',
  '部分到货',
  '已入库',
  '已退回',
  '已撤回',
  '已终止',
]
export const claimStates = ['待处理', '已领用', '已归还', '已消耗', '已拒绝', '已撤回']
export const moveNames: Record<string, string> = {
  入库: '采购入库',
  领用: '领用出库',
  归还: '退回入库',
  消耗: '确认消耗',
  撤销消耗: '撤销消耗',
}
export const lossStates = ['待核实', '待赔付', '已结清', '已免赔', '已找回', '已驳回']
export const lossActions = ['确认遗失', '驳回', '登记结清', '免赔', '找回入库']
export type Purchase = {
  supplier: string
  batchNo: string
  unitCents: number
  buyer?: string
  purchasedOn?: number
  referenceNo?: string
  note?: string
}
export type Lot = {
  receiptId: string | null
  qty: number
  supplier?: string
  batchNo?: string
  unitCents?: number
  created?: number
}
export type LedgerQuery = {
  supplierId?: number
  view: LedgerView
  q?: string
  category?: string
  state?: string
  source?: string
  from?: number
  until?: number
  clock?: string
  page?: number
  order?: string
  supplyId?: string
  bookId?: string
  copyId?: string
  claimId?: string
  receiptId?: string
  id?: string
  type?: string
}
export type LedgerRow = {
  supplierId?: number
  id: string
  title: string
  category: string
  created: number | null
  actor: string | null
  actorName: string
  simulated?: number
  automatic?: number | null
  status: string
  userId?: string
  person?: string
  approvedQty?: number
  receivedQty?: number
  closedBy?: string
  closedAt?: number
  closedName?: string
  closeNote?: string
  requisitionId?: string
  purchasedOn?: number
  buyer?: string
  registered?: number
  receiptActor?: string
  receivedBy?: string
  receiptNote?: string
  taskId?: string
  target?: string
  kind?: string
  detail?: string
  taskStatus?: string
  supplyId?: string
  qty?: number
  purpose?: string
  returnedQty?: number
  decidedBy?: string
  handlerName?: string
  decidedAt?: number
  decisionNote?: string
  claimId?: string
  receiptId?: string
  supplier?: string
  batchNo?: string
  referenceNo?: string
  note?: string
  unitCents?: number | null
  remaining?: number
  delta?: number
  balance?: number | null
  bookId?: string
  isbn?: string
  copyId?: string
  copyStatus?: string
  loanCreated?: number
  due?: number
  returned?: number
  lostAt?: number
  lossStatus?: string
  changed?: number
  compensation?: number | null
  fine?: number | null
  version?: number
}
export type LedgerData = { items: LedgerRow[]; total: number; amount?: number; categories: string[] }
export type AuditEvent = {
  actor: string
  actorName: string
  created: number
  action: string
  note?: string
  referenceNo?: string
  compensation?: number | null
  fine?: number | null
  taskId?: string
}
export type TraceDetail = {
  row: LedgerRow
  events: AuditEvent[]
  arrivals?: { id?: string; qty: number; batchNo?: string; created: number; actorName: string }[]
  movements?: LedgerRow[]
  lots?: Lot[]
  copies?: { id: string; status: string; location: string | null }[]
  available?: number
  loanCount?: number
}
export const money = (cents?: number | null) =>
  cents == null ? '未登记' : '¥' + (cents / 100).toFixed(2)
export const traceTime = (t?: number | null) =>
  t ? new Date(t + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ') : '未记录'
