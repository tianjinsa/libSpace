import { csvTime, csvYuan, csvSource, type CsvColumns } from '../../../packages/shared/csv'
import type {
  Booking,
  BookHit,
  Loan,
  Task,
  Issue,
  Personal,
  StudentInfo,
} from '../../../packages/shared'
import { moveNames, type LedgerRow, type LedgerView } from '../../../packages/shared/trace'
import type { Breakdown, OperationRow } from '../../../packages/shared/operations'

// Each view uses an explicit column list. Adding data to a SQL projection must not
// inadvertently include it in an export, particularly across the staff/admin boundary.
export function studentColumns(now: number): CsvColumns<StudentInfo> {
  return {
    学号: (s) => s.id,
    学生: (s) => s.name,
    统计天数: (s) => s.period,
    正常: (s) => s.normal,
    迟到: (s) => s.late,
    未到: (s) => s.missed,
    取消: (s) => s.cancelled,
    预约资格: (s) => (s.banUntil > now ? '受限' : '正常'),
    解除时间: (s) => (s.banUntil > now ? csvTime(s.banUntil) : ''),
  }
}

type LedgerColumns = CsvColumns<LedgerRow>
const stock: LedgerColumns = {
  备品编号: (r) => r.supplyId,
  品名: (r) => r.title,
  分类: (r) => r.category,
}
const purchase: LedgerColumns = {
  采购单号: (r) => r.receiptId,
  供应商编号: (r) => r.supplierId,
  供应商: (r) => r.supplier,
  批次: (r) => r.batchNo,
  采购人: (r) => r.buyer,
  采购日期: (r) => csvTime(r.purchasedOn).slice(0, 10),
  '单价（元）': (r) => csvYuan(r.unitCents),
  单据号: (r) => r.referenceNo,
  入库时间: (r) => csvTime(r.registered),
  入库人工号: (r) => r.receiptActor,
  入库人: (r) => r.receivedBy,
  采购备注: (r) => r.receiptNote,
}
const applicant: LedgerColumns = {
  申请号: (r) => r.id,
  申请时间: (r) => csvTime(r.created),
  申请人工号: (r) => r.userId,
  申请人: (r) => r.person,
  ...stock,
  申请数量: (r) => r.qty,
  用途: (r) => r.purpose,
  状态: (r) => r.status,
  处理人工号: (r) => r.decidedBy,
  处理人: (r) => r.handlerName,
  处理时间: (r) => csvTime(r.decidedAt),
  处理意见: (r) => r.decisionNote,
}
const linkedTask: LedgerColumns = {
  关联任务: (r) => r.taskId,
  任务位置: (r) => r.target,
  任务说明: (r) => r.detail,
  任务状态: (r) => r.taskStatus,
  来源: (r) => csvSource(r.simulated),
}
const copy: LedgerColumns = {
  副本号: (r) => r.copyId,
  馆藏编号: (r) => r.bookId,
  书名: (r) => r.title,
  ISBN: (r) => r.isbn,
  分类: (r) => r.category,
  副本现状: (r) => r.copyStatus,
}
const loan: LedgerColumns = {
  借阅编号: (r) => r.id,
  读者账号: (r) => r.userId,
  借阅人: (r) => r.person,
  来源: (r) => csvSource(r.simulated),
  ...copy,
  借出时间: (r) => csvTime(r.loanCreated),
  应还时间: (r) => csvTime(r.due),
  归还时间: (r) => csvTime(r.returned),
  确认遗失时间: (r) => csvTime(r.lostAt),
  遗失状态: (r) => r.lossStatus,
  '赔偿（元）': (r) => csvYuan(r.compensation),
  '罚款（元）': (r) => csvYuan(r.fine),
  最近处理时间: (r) => csvTime(r.changed),
  处理人工号: (r) => r.decidedBy,
  处理人: (r) => r.handlerName,
}
const automatic = (r: LedgerRow) => (r.automatic == null ? '' : r.automatic ? '自动' : '人工')
export const ledgerColumns: Record<LedgerView, LedgerColumns> = {
  claims: { ...applicant, 处理方式: automatic, 已退回数量: (r) => r.returnedQty, ...linkedTask },
  replenishments: {
    ...applicant,
    批准数量: (r) => r.approvedQty,
    已入库数量: (r) => r.receivedQty,
    终止时间: (r) => csvTime(r.closedAt),
    终止人工号: (r) => r.closedBy,
    终止人: (r) => r.closedName,
    终止原因: (r) => r.closeNote,
  },
  movements: {
    流水号: (r) => r.id,
    发生时间: (r) => csvTime(r.created),
    动作: (r) => moveNames[r.status] ?? r.status,
    ...stock,
    业务数量: (r) => r.qty,
    库存变化: (r) => r.delta,
    变更后库存: (r) => r.balance,
    经办人工号: (r) => r.actor,
    经办人: (r) => r.actorName,
    处理方式: automatic,
    领用申请号: (r) => r.claimId,
    领用人工号: (r) => r.userId,
    领用人: (r) => r.person,
    备注: (r) => r.note,
    ...linkedTask,
    ...purchase,
  },
  receipts: {
    ...purchase,
    入库时间: (r) => csvTime(r.created),
    入库人工号: (r) => r.actor,
    入库人: (r) => r.actorName,
    采购备注: (r) => r.note,
    采购类型: (r) => r.status,
    物品编号: (r) => r.supplyId ?? r.bookId,
    名称: (r) => r.title,
    分类: (r) => r.category,
    ISBN: (r) => r.isbn,
    数量: (r) => r.qty,
    '总额（元）': (r) => (r.qty != null && r.unitCents != null ? csvYuan(r.qty * r.unitCents) : ''),
    补库申请号: (r) => r.requisitionId,
    批次余量: (r) => r.remaining,
  },
  copies: { ...copy, 当前位置: (r) => r.target, ...purchase },
  loans: { ...loan, 借阅状态: (r) => r.status, ...purchase },
  losses: {
    ...loan,
    申报时间: (r) => csvTime(r.created),
    申报人账号: (r) => r.actor,
    申报人: (r) => r.actorName,
    ...purchase,
  },
}
export const taskColumns: CsvColumns<
  Task & {
    assigneeName?: string
    completedAt?: number
    lastActor?: string
    lastTime?: number
    handoff?: string
  }
> = {
  任务编号: (t) => t.id,
  类型: (t) => t.kind,
  位置: (t) => t.target,
  说明: (t) => t.detail,
  来源: (t) => csvSource(t.simulated),
  负责人工号: (t) => t.assignee,
  负责人: (t) => t.assigneeName,
  状态: (t) => t.status,
  优先级: (t) => t.priority,
  计划数量: (t) => t.planned,
  实际数量: (t) => t.actual,
  创建时间: (t) => csvTime(t.created),
  截止时间: (t) => csvTime(t.due),
  实际完成时间: (t) => csvTime(t.completedAt),
  更新时间: (t) => csvTime(t.changed),
  工作报告: (t) => t.report,
  最近操作: (t) => t.lastAction,
  最近操作人: (t) => t.lastActor,
  操作时间: (t) => csvTime(t.lastTime),
  转派说明: (t) => t.handoff,
  问题编号: (t) => t.issueId,
  馆藏编号: (t) => t.bookId,
  书名: (t) => t.bookTitle,
  副本号: (t) => t.copyId,
}
type TaskEvent = {
  actor: string
  actorName: string
  action: string
  created: number
  version: number
  undone: number
  handoff?: string
}
export function taskHistoryColumns(t: Task): CsvColumns<TaskEvent> {
  return {
    任务编号: () => t.id,
    任务类型: () => t.kind,
    位置: () => t.target,
    操作版本: (r) => r.version,
    时间: (r) => csvTime(r.created),
    操作人账号: (r) => r.actor,
    操作人: (r) => r.actorName,
    操作: (r) => r.action,
    撤回状态: (r) => (r.undone ? '已撤回' : '有效'),
    转派说明: (r) => r.handoff,
  }
}
export const bookColumns: CsvColumns<BookHit> = {
  馆藏编号: (b) => b.id,
  书名: (b) => b.title,
  作者: (b) => b.author,
  出版社: (b) => b.publisher,
  出版年: (b) => b.publishedYear,
  年份来源: (b) => (b.publishedYear ? (b.simulatedYear ? '演示' : '录入') : ''),
  ISBN: (b) => b.isbn,
  分类: (b) => b.category,
  匹配版本数: (b) => b.editions,
  书架: (b) => b.shelf,
  起始层: (b) => (b.shelf ? b.tier : null),
  在架册数: (b) => b.available,
  馆藏册数: (b) => b.total,
  借阅次数: (b) => b.loanCount,
}
type Op = Omit<OperationRow, 'at'> & { atTime: number }
export function operationColumns(metric: Breakdown['metric']): CsvColumns<Op> {
  const base: CsvColumns<Op> = {
    编号: (r) => r.id,
    来源: (r) => csvSource(r.simulated),
    位置: (r) => r.target,
    状态: (r) => r.status,
  }
  if (metric === 'loans')
    return {
      ...base,
      借阅人: (r) => r.actor,
      书名: (r) => r.title,
      副本号: (r) => r.copyId,
      借出时间: (r) => csvTime(r.atTime),
      归还时间: (r) => csvTime(r.returned),
    }
  if (metric === 'completed' || metric === 'overdue')
    return {
      ...base,
      类型: (r) => r.kind,
      负责人: (r) => r.actor,
      创建时间: (r) => csvTime(r.created),
      截止时间: (r) => csvTime(r.due),
      完成时间: (r) => csvTime(r.atTime),
      '结单耗时（秒）': (r) => (r.created == null ? '' : (r.atTime - r.created) / 1000),
    }
  return {
    ...base,
    预约人: (r) => r.actor,
    预约开始: (r) => csvTime(r.atTime),
    预约结束: (r) => csvTime(r.ends),
    签到时间: (r) => csvTime(r.checked),
    实际结束: (r) => csvTime(r.finishedAt),
    ...(metric === 'seats'
      ? { '区间有效占用（秒）': (r: Op) => (r.overlap == null ? '' : r.overlap / 1000) }
      : {}),
  }
}
export const bookingColumns: CsvColumns<Booking & { finishedAt?: number }> = {
  预约编号: (b) => b.id,
  账号: (b) => b.userId,
  位置: (b) => b.target,
  人数: (b) => b.people,
  提交时间: (b) => csvTime(b.created),
  开始时间: (b) => csvTime(b.starts),
  结束时间: (b) => csvTime(b.ends),
  签到时间: (b) => csvTime(b.checked),
  实际结束: (b) => csvTime(b.finishedAt),
  状态: (b) => b.status,
  迟到: (b) => (b.late ? '是' : '否'),
  原因: (b) => b.reason,
}
export const personalLoanColumns: CsvColumns<Loan> = {
  借阅编号: (r) => r.id,
  书名: (r) => r.title,
  馆藏编号: (r) => r.bookId,
  副本号: (r) => r.copyId,
  借出时间: (r) => csvTime(r.created),
  应还时间: (r) => csvTime(r.due),
  归还时间: (r) => csvTime(r.returned),
  确认遗失时间: (r) => csvTime(r.lostAt),
  遗失状态: (r) => r.lossStatus,
  '赔偿（元）': (r) => csvYuan(r.compensation),
  '罚款（元）': (r) => csvYuan(r.fine),
  处理时间: (r) => csvTime(r.lossChanged),
  驳回说明: (r) => r.lossNote,
}
export const issueColumns: CsvColumns<Issue> = {
  编号: (r) => r.id,
  上报时间: (r) => csvTime(r.created),
  位置: (r) => r.target,
  类别: (r) => r.kind,
  描述: (r) => r.detail,
  状态: (r) => r.status,
  处理结果: (r) => r.result,
}
export const holdColumns: CsvColumns<Personal['holds'][number]> = {
  馆藏编号: (r) => r.id,
  书名: (r) => r.title,
  副本号: (r) => r.copyId,
  状态: (r) => r.status,
}
export const copyColumns: CsvColumns<{
  id: string
  bookId: string
  location: string | null
  status: string
  receiptId: string | null
  reservedFor: string | null
  shelvingTask: string | null
}> = {
  副本号: (r) => r.id,
  馆藏编号: (r) => r.bookId,
  位置: (r) => r.location,
  状态: (r) => r.status,
  采购单号: (r) => r.receiptId,
  已预留: (r) => (r.reservedFor ? '是' : '否'),
  上架任务: (r) => r.shelvingTask,
}
