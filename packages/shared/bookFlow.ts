export const flowStages = [
  '待到货',
  '待上架',
  '待下架',
  '已上架',
  '已撤藏',
  '转入内库',
  '已撤单',
  '已重订',
  '已取消',
] as const
export const flowPageSize = 20
export type BookFlow = {
  id: string
  bookId: string
  title: string
  author: string
  isbn: string
  kind: '新增' | '撤藏'
  stage: (typeof flowStages)[number]
  shelf: string | null
  tier: number
  allocated: number
  depot: string
  planned: number
  reason: string
  actor: string
  creator: string
  created: number
  handler: string | null
  operator: string | null
  finished: number | null
  receiptId: string | null
  taskId: string | null
  batchNo: string | null
  qty: number | null
  actual: number | null
  staff: string | null
  taskStatus: string | null
}
export type FlowList = { items: BookFlow[]; total: number }
export type ShelfChoice = { shelf: string; tier: number; span: number }
