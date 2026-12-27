import { effects, validateAllocation } from '../../../packages/algorithms'
import { levels, publicShelves, tierCapacity } from '../../../packages/spatial'
import type { Book, Task, ShelfAllocation } from '../../../packages/shared'
import { flowPageSize, type BookFlow } from '../../../packages/shared/bookFlow'
import { csvTime, type CsvColumns } from '../../../packages/shared/csv'
import type { Purchase } from '../../../packages/shared/trace'
import {
  allocations,
  getBook,
  plan,
  receiveCopies,
  requireCirculating,
  setPlan,
  storageLocation,
} from './books'
import { availability, change, requireOpen, type Context } from './context'
import { createTask, unfinished } from './dispatch'
import { exec, insert, one, rows, ensure, uid, type Conn } from './db'

type NewTitle = Pick<Book, 'title' | 'author' | 'isbn' | 'category' | 'publisher' | 'summary'> & {
  quantity: number
  shelf: string
  tier: number
  publishedYear?: number
}
const desk = 'B01-SV001'

// Advisory list only. The write rechecks the selected span under the same world
// lock that also serializes moves, arrivals, returns and shelving operations.
export async function freeShelves(c: Conn, quantity: number, w: Context['w']) {
  const busy = new Map<string, ShelfAllocation[]>()
  for (const r of await allocations(c, '')) {
    const rows = busy.get(r.shelf!) ?? []
    rows.push(r)
    busy.set(r.shelf!, rows)
  }
  const state = await availability(c, w)
  const span = Math.ceil(quantity / tierCapacity)
  const choices = []
  for (const { id: shelf } of publicShelves) {
    if (effects(shelf, state).blocked) continue
    const others = busy.get(shelf) ?? []
    let best = Infinity,
      tier = 0
    for (let i = 1; i <= levels - span + 1; i++) {
      if (!validateAllocation(others, { id: '', shelf, tier: i, span, allocated: quantity })) continue
      const left = tierCapacity - others.filter((r) => r.tier === i).reduce((n, r) => n + r.allocated, 0)
      if (left < best) {
        best = left
        tier = i
      }
    }
    if (tier) choices.push({ shelf, tier, span })
  }
  return choices
}
const release = (c: Conn, id: string) => setPlan(c, { id, shelf: null, tier: 1, span: 1, allocated: 0 })
export async function orderTitle(ctx: Context, input: NewTitle) {
  const { c, now, user } = ctx
  const { quantity, shelf, tier, title, author, publisher, isbn, category, summary, publishedYear } =
    input
  const info = {
    title: title.trim(),
    author: author.trim(),
    publisher: publisher.trim(),
    isbn: isbn.trim(),
    category: category.trim(),
    summary: summary.trim(),
    publishedYear: publishedYear ?? null,
  }
  const existing = await one<{ id: string; stage?: string }>(
    c,
    'SELECT b.id,f.stage FROM ls_book b LEFT JOIN ls_book_flow f ON f.lockedBook=b.id WHERE b.isbn=?',
    [info.isbn],
  )
  ensure(
    !existing || existing.stage === '已撤单',
    '此 ISBN 或版本号已登记，请查看馆藏流转，已有馆藏可追加副本',
  )
  const bookId = existing?.id ?? uid()
  if (existing) {
    // A cancelled pre-order has no physical copies or loans. Preserve its audit trail.
    ensure(
      !(await one(c, 'SELECT 1 FROM ls_copy WHERE bookId=? LIMIT 1', [bookId])),
      '已有副本，不能重新订购',
    )
    await exec(c, "UPDATE ls_book_flow SET stage='已重订' WHERE lockedBook=? AND stage='已撤单'", [
      bookId,
    ])
    await exec(c, 'UPDATE ls_book SET ? WHERE id=?', [info, bookId])
  } else await insert(c, 'book', { id: bookId, ...info })
  const placement = await plan(ctx, await getBook(c, bookId), quantity, shelf, tier)
  await setPlan(c, placement)
  const id = uid()
  await insert(c, 'book_flow', {
    id,
    bookId,
    kind: '新增',
    stage: '待到货',
    planned: quantity,
    shelf,
    tier,
    allocated: quantity,
    depot: desk,
    actor: user.id,
    created: now,
  })
  change(ctx, 'books')
  return { id, bookId }
}
async function pendingOrder(c: Conn, id: string) {
  const order = await one<BookFlow>(
    c,
    "SELECT * FROM ls_book_flow WHERE id=? AND stage='待到货' FOR UPDATE",
    [id],
  )
  ensure(order, '订单已收货或撤销，请刷新馆藏流转')
  return order
}
export async function cancelOrder(ctx: Context, id: string, reason: string) {
  const order = await pendingOrder(ctx.c, id)
  await release(ctx.c, order.bookId)
  await exec(ctx.c, "UPDATE ls_book_flow SET stage='已撤单',reason=?,handler=?,finished=? WHERE id=?", [
    reason.trim(),
    ctx.user.id,
    ctx.now,
    id,
  ])
  change(ctx, 'books')
}
export async function arrive(ctx: Context, id: string, quantity: number, purchase: Purchase) {
  const { c } = ctx
  const order = await pendingOrder(c, id)
  ensure(quantity > 0 && quantity <= order.planned, '实收量需在计划数量内，超出部分请另行追加副本')
  const b = await getBook(c, order.bookId)
  ensure(
    !b.total && b.shelf === order.shelf && b.tier === order.tier && b.allocated === order.planned,
    '预留位置或副本已变化，请核对',
  )
  await requireOpen(ctx, desk)
  const assigned = await plan(ctx, b, quantity, b.shelf!, b.tier)
  await setPlan(c, assigned)
  const result = await receiveCopies(ctx, { ...b, ...assigned }, quantity, purchase)
  ensure(result.taskId, '上架任务未创建，请核对库位')
  await exec(c, "UPDATE ls_book_flow SET stage='待上架',receiptId=?,taskId=? WHERE id=?", [
    result.receiptId,
    result.taskId,
    id,
  ])
  return { ...result, bookId: b.id, quantity }
}
export async function withdraw(ctx: Context, id: string, reason: string) {
  const { c, user, now } = ctx
  await requireCirculating(c, id)
  const b = await getBook(c, id)
  ensure(
    !b.borrowed && !b.held,
    '有 ' +
      b.borrowed +
      ' 册借出、' +
      b.held +
      ' 册预留或待领取。请先办结归还、取书或遗失手续，再发起撤藏',
  )
  ensure(!b.damaged, '存在待修复副本，请先完成修复或核销')
  ensure(
    !b.pending &&
      !b.incoming &&
      !(await one(c, 'SELECT 1 FROM ls_task WHERE bookId=? AND ' + unfinished, [id])),
    '请先办结关联上架、补货、取书或迁移任务',
  )
  ensure(b.total === b.available + b.storage, '存在未清点的副本，请先核对')
  const depot = await storageLocation(c)
  let taskId: string | null = null
  if (b.available) {
    ensure(b.shelf, '在架记录缺少公开书架，请先盘点')
    await requireOpen(ctx, b.shelf)
    await requireOpen(ctx, depot)
    taskId = await createTask(ctx, {
      kind: '下架入库',
      bookId: id,
      target: b.shelf,
      planned: b.available,
      detail:
        '撤藏《' +
        b.title +
        '》 · 从 ' +
        b.shelf +
        ' 第 ' +
        b.tier +
        (b.span > 1 ? '–' + (b.tier + b.span - 1) : '') +
        ' 层取下 ' +
        b.available +
        ' 册，运至内部书库 ' +
        depot +
        '，逐册核对后确认入库。',
    })
    const reserved = await exec(
      c,
      "UPDATE ls_copy SET shelvingTask=?,version=version+1 WHERE bookId=? AND status='公开在架' AND location=? AND reservedFor IS NULL AND shelvingTask IS NULL",
      [taskId, id, b.shelf],
    )
    ensure(reserved === b.available, '副本位置发生变化，请刷新后重试')
  } else await release(c, id)
  const flowId = uid()
  await insert(c, 'book_flow', {
    id: flowId,
    bookId: id,
    kind: '撤藏',
    stage: taskId ? '待下架' : '已撤藏',
    reason: reason.trim(),
    actor: user.id,
    created: now,
    shelf: b.shelf,
    tier: b.tier,
    allocated: b.allocated,
    depot,
    planned: b.available,
    taskId,
    ...(!taskId ? { finished: now, handler: user.id } : {}),
  })
  change(ctx, 'books', 'trace')
  return { id: flowId, taskId, quantity: b.available, depot: taskId ? depot : null }
}

// These hooks run inside the same transaction as the task, its snapshot and the copy changes.
export async function transferResult(
  ctx: Context,
  t: Task,
  action: '完成' | '撤回' | '取消',
  copies?: { id: string }[],
  actual?: number,
) {
  if (!t.bookId || !['上架', '下架入库'].includes(t.kind)) return
  const { c, user, now } = ctx
  const flow = await one<BookFlow>(c, 'SELECT * FROM ls_book_flow WHERE taskId=?', [t.id])
  if (!flow) return // ordinary return or an additional batch
  const removing = t.kind === '下架入库'
  const active = removing ? '待下架' : '待上架'
  const done = removing ? '已撤藏' : '已上架'
  const undo = action === '撤回'
  ensure(flow.stage === (undo ? done : active), '馆藏流转记录已变化，请刷新')
  if (action === '完成') ensure(actual === t.planned, '请按核定数量整批处理，数量不符请暂停并申请协助')
  if (action === '取消' && removing)
    await exec(c, 'UPDATE ls_copy SET shelvingTask=NULL,version=version+1 WHERE shelvingTask=?', [t.id])
  const stage = undo ? active : action === '完成' ? done : removing ? '已取消' : '转入内库'
  await exec(c, 'UPDATE ls_book_flow SET stage=?,handler=?,finished=? WHERE id=?', [
    stage,
    undo ? null : user.id,
    undo ? null : now,
    flow.id,
  ])
  if (action !== '取消') {
    ensure(copies?.length === t.planned, '流转副本数量与计划不符')
    await exec(c, 'INSERT INTO ls_copy_event(copyId,actor,action,created,note) VALUES ?', [
      copies.map((copy) => [
        copy.id,
        user.id,
        action + t.kind,
        now,
        (removing ? flow.shelf + ' → ' + flow.depot : flow.depot + ' → ' + flow.shelf) +
          ' · 工单 ' +
          t.id,
      ]),
    ])
  }
  change(ctx, 'trace', 'books')
}
export function flowQuery(q = '', stage = '') {
  const args: string[] = []
  let where = ' WHERE 1=1'
  if (stage) {
    where += ' AND f.stage=?'
    args.push(stage)
  }
  if (q.trim()) {
    where +=
      ' AND (LOCATE(?,b.title)>0 OR LOCATE(?,b.author)>0 OR b.isbn=? OR f.bookId=? OR f.shelf=? OR f.taskId=? OR r.batchNo=?)'
    args.push(...Array(7).fill(q.trim()))
  }
  const from =
    ` FROM ls_book_flow f JOIN ls_book b ON b.id=f.bookId
 JOIN ls_user u ON u.id=f.actor LEFT JOIN ls_user h ON h.id=f.handler
 LEFT JOIN ls_receipt r ON r.id=f.receiptId LEFT JOIN ls_task t ON t.id=f.taskId
 LEFT JOIN ls_user w ON w.id=t.assignee` + where
  const sql =
    `SELECT f.*,b.title,b.author,b.isbn,u.name creator,h.name operator,r.batchNo,r.qty,
 t.status taskStatus,IF(t.status='已完成',t.actual,NULL) actual,w.name staff` +
    from +
    ' ORDER BY f.created DESC,f.id DESC'
  return { sql, from, args }
}
export async function flowList(c: Conn, query: ReturnType<typeof flowQuery>, page: number) {
  const { sql, from, args } = query
  const { total } = await one<{ total: number }>(c, 'SELECT COUNT(*) total' + from, args)
  const items = await rows<BookFlow>(c, sql + ' LIMIT ? OFFSET ?', [
    ...args,
    flowPageSize,
    (page - 1) * flowPageSize,
  ])
  return { total, items }
}
export const flowColumns: CsvColumns<BookFlow> = {
  流转编号: (r) => r.id,
  馆藏编号: (r) => r.bookId,
  书名: (r) => r.title,
  版本号: (r) => r.isbn,
  业务: (r) => r.kind,
  进度: (r) => r.stage,
  公开架位: (r) => r.shelf,
  起始层: (r) => (r.shelf ? r.tier : null),
  周转位置: (r) => (r.planned ? r.depot : null),
  计划册数: (r) => r.planned,
  实收册数: (r) => r.qty,
  处理册数: (r) => r.actual,
  登记人: (r) => r.creator,
  登记时间: (r) => csvTime(r.created),
  批次: (r) => r.batchNo,
  采购单据: (r) => r.receiptId,
  工单: (r) => r.taskId,
  负责人: (r) => r.staff,
  工单状态: (r) => r.taskStatus,
  办结人: (r) => r.operator,
  办结时间: (r) => csvTime(r.finished),
  原因: (r) => r.reason,
}
