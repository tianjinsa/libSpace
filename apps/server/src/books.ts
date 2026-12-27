import { closeReportOnReturn } from './loss'
import { receive } from './inventory'
import type { Purchase } from '../../../packages/shared/trace'
import type { Book, Loan, Task, ShelfAllocation } from '../../../packages/shared'
import { day, pickup } from '../../../packages/shared'
import { byId, internalShelves, tierCapacity } from '../../../packages/spatial'
import { allocate, validateAllocation } from '../../../packages/algorithms'
import { ensure, exec, insert, notice, one, rows, uid } from './db'
import type { Conn } from './db'
import { change, requireOpen } from './context'
import type { Context } from './context'
import { createTask, unfinished } from './dispatch'

export type Copy = {
  id: string
  bookId: string
  status: string
  version: number
  location: string | null
  reservedFor: string | null
  shelvingTask: string | null
}
export const fields = `b.*,COUNT(IF(c.status<>'已注销',1,NULL)) total,
 COALESCE(SUM(c.status='公开在架'),0) available,COALESCE(SUM(c.status='内部在库' AND c.reservedFor IS NULL AND c.shelvingTask IS NULL),0) storage,
 COALESCE(SUM(c.status='内部在库' AND c.shelvingTask IS NOT NULL),0) incoming,
 COALESCE(SUM(c.status='已借出'),0) borrowed,COALESCE(SUM(c.status='待上架'),0) pending,
 COALESCE(SUM(c.status='待领取' OR c.reservedFor IS NOT NULL AND c.status='内部在库'),0) held,
 COALESCE(SUM(c.status='暂不可用'),0) damaged`
export async function getBook(c: Conn, id: string) {
  const b = await one<Book>(
    c,
    'SELECT ' +
      fields +
      ' FROM ls_book b LEFT JOIN ls_copy c ON b.id=c.bookId WHERE b.id=? GROUP BY b.id',
    [id],
  )
  ensure(b, '未找到该书', 404)
  return b
}
export async function requireCirculating(c: Conn, id: string) {
  const flow = await one<{ stage: string }>(c, 'SELECT stage FROM ls_book_flow WHERE lockedBook=?', [id])
  ensure(!flow, '图书' + flow?.stage + '，暂不能办理此业务')
}
export async function allocations(c: Conn, except: string) {
  // Both the original stack and an unfinished move's destination stay reserved.
  return rows<ShelfAllocation>(
    c,
    `SELECT id,shelf,tier,span,allocated FROM ls_book WHERE shelf IS NOT NULL AND id<>?
 UNION ALL SELECT id,target,destTier,CEIL(planned/?),planned FROM ls_task
 WHERE bookId<>? AND kind='迁移' AND destTier IS NOT NULL AND ${unfinished}`,
    [except, tierCapacity, except],
  )
}
async function moving(c: Conn, id: string) {
  return !!(await one(c, "SELECT id FROM ls_task WHERE bookId=? AND kind='迁移' AND " + unfinished, [
    id,
  ]))
}
export async function storageLocation(c: Conn) {
  const counts = await rows<{ location: string; n: number }>(
    c,
    "SELECT location,COUNT(*) n FROM ls_copy WHERE status='内部在库' GROUP BY location",
  )
  const load = new Map(counts.map((x) => [x.location, x.n]))
  return internalShelves.reduce((left, right) =>
    (load.get(left.id) ?? 0) <= (load.get(right.id) ?? 0) ? left : right,
  ).id
}
export function storageQuery(location: string, q: string) {
  const shelf = byId.get(location)
  ensure(shelf?.kind === 'shelf' && shelf.private, '请选择内部书架', 400)
  const filter = q.trim(),
    terms = filter ? ' AND (b.title LIKE ? OR b.author LIKE ? OR b.isbn=? OR b.id=?)' : ''
  const args = filter ? [location, '%' + filter + '%', '%' + filter + '%', filter, filter] : [location]
  const from = ` FROM ls_copy c JOIN ls_book b ON b.id=c.bookId LEFT JOIN ls_book_flow f ON f.lockedBook=b.id WHERE c.location=? AND c.status='内部在库'${terms}`
  const sql =
    'SELECT b.id,b.title,MAX(f.stage) restriction,COUNT(*) qty,SUM(f.id IS NULL AND c.reservedFor IS NULL AND c.shelvingTask IS NULL) available' +
    from +
    ' GROUP BY b.id ORDER BY b.id'
  return { from, sql, args }
}
export async function storageContents(c: Conn, location: string, q: string, page: number) {
  const { sql, from, args } = storageQuery(location, q)
  const summary = await one<{ total: number; count: number }>(
    c,
    'SELECT COUNT(DISTINCT b.id) total,COUNT(*) count' + from,
    args,
  )
  const items = await rows(c, sql + ' LIMIT 12 OFFSET ?', [...args, (page - 1) * 12])
  return { ...summary, items }
}
export async function plan(ctx: Context, b: Book, allocated: number, shelf?: string, tier?: number) {
  const others = await allocations(ctx.c, b.id)
  const result =
    shelf && tier
      ? { id: b.id, shelf, tier, allocated, span: Math.ceil(allocated / tierCapacity) }
      : allocate(others, b.id, allocated, b.category, shelf)
  ensure(result && validateAllocation(others, result), '没有满足连续、独占及容量要求的书架位置')
  await requireOpen(ctx, result.shelf!)
  ensure(allocated >= b.available, '分配空间不得小于当前在架量')
  return result
}
export async function setPlan(c: Conn, b: ShelfAllocation) {
  await exec(c, 'UPDATE ls_book SET shelf=?,tier=?,span=?,allocated=? WHERE id=?', [
    b.shelf,
    b.tier,
    b.span,
    b.allocated,
    b.id,
  ])
}
export async function movePlan(ctx: Context, id: string, amount: number, shelf?: string, tier?: number) {
  await requireCirculating(ctx.c, id)
  const b = await getBook(ctx.c, id)
  ensure(
    !(await one(
      ctx.c,
      "SELECT id FROM ls_task WHERE bookId=? AND kind IN ('上架','补货','迁移') AND " + unfinished,
      [id],
    )),
    '请先处理已有上架、补货或迁移任务',
  )
  const p = await plan(ctx, b, amount, shelf, tier)
  ensure(
    b.shelf !== p.shelf || b.tier !== p.tier || b.allocated !== p.allocated,
    '当前书架、起始层和容量与分配方案相同',
  )
  if (!b.available) {
    await setPlan(ctx.c, p)
    change(ctx, 'books')
    return { shelf: p.shelf }
  }
  const task = await createTask(ctx, {
    kind: '迁移',
    target: p.shelf!,
    bookId: id,
    planned: amount,
    detail: '《' + b.title + '》迁往 ' + p.shelf + '，起始层 ' + p.tier + '，分配 ' + amount + ' 格',
  })
  // Tier is stored separately from the human-readable task description.
  await exec(ctx.c, 'UPDATE ls_task SET destTier=? WHERE id=?', [p.tier, task])
  return { id: task }
}
export async function intake(
  ctx: Context,
  input: Pick<Book, 'title' | 'author' | 'isbn' | 'category' | 'publisher' | 'summary'> & {
    quantity: number
    purchase: Purchase
    publishedYear?: number
    allocated: number
  },
) {
  const { quantity, allocated, purchase, ...info } = input
  const id = uid()
  await insert(ctx.c, 'book', { id, ...info })
  if (allocated) {
    const b = await getBook(ctx.c, id)
    await setPlan(ctx.c, await plan(ctx, b, allocated))
  }
  const receipt = await addCopies(ctx, id, quantity, purchase)
  return { id, ...receipt }
}
export async function addCopies(ctx: Context, id: string, n: number, purchase: Purchase) {
  await requireCirculating(ctx.c, id)
  return receiveCopies(ctx, await getBook(ctx.c, id), n, purchase)
}
export async function receiveCopies(ctx: Context, b: Book, n: number, purchase: Purchase) {
  const id = b.id
  const { receiptId } = await receive(ctx, { bookId: id }, n, purchase)
  const amount =
    b.shelf && !(await moving(ctx.c, id))
      ? Math.max(0, Math.min(n, b.allocated - b.available - b.pending - b.incoming))
      : 0
  const task = amount
    ? await createTask(ctx, {
        kind: '上架',
        target: b.shelf!,
        bookId: id,
        detail:
          '从 B01-SV001 图书周转工作台领取《' +
          b.title +
          '》' +
          amount +
          ' 册，送至 ' +
          b.shelf +
          ' 第 ' +
          b.tier +
          (b.span > 1 ? '–' + (b.tier + b.span - 1) : '') +
          ' 层，核对批次 ' +
          purchase.batchNo +
          ' 后上架。',
        planned: amount,
      })
    : null
  const storage = n > amount ? await storageLocation(ctx.c) : null
  await exec(ctx.c, 'INSERT INTO ls_copy (id,bookId,status,location,shelvingTask,receiptId) VALUES ?', [
    Array.from({ length: n }, (_, i) => [
      uid(),
      id,
      i < amount ? '待上架' : '内部在库',
      i < amount ? 'B01-SV001' : storage,
      i < amount ? task : null,
      receiptId,
    ]),
  ])
  change(ctx, 'books')
  return { receiptId, taskId: task }
}
export async function restock(ctx: Context, b: Book, requested?: number) {
  await requireCirculating(ctx.c, b.id)
  if (requested) ensure(b.shelf, '请先分配公开书架位置')
  if (
    !b.shelf ||
    (!requested && (b.available >= Math.ceil(b.allocated / 2) || b.incoming || b.pending || !b.storage))
  )
    return
  const locked = await moving(ctx.c, b.id)
  // Automatic replenishment keeps one slot for a likely return, except on one-copy shelves.
  const reserve = !requested && b.allocated > 1 && b.borrowed ? 1 : 0
  const room = b.allocated - b.available - b.pending - b.incoming - reserve
  const amount = Math.min(b.storage, room, requested ?? b.allocated)
  if (requested) {
    ensure(!locked, '此书正在迁移，请先完成或取消迁移')
    ensure(amount > 0 && requested === amount, '无可用空间或内部库存不足，已扣除待执行任务')
  }
  if (amount <= 0 || locked) return
  const id = await createTask(ctx, {
    kind: '补货',
    bookId: b.id,
    target: b.shelf,
    planned: amount,
    detail: '从内部书库补充《' + b.title + '》',
  })
  const n = await exec(
    ctx.c,
    `UPDATE ls_copy SET shelvingTask=?,version=version+1
 WHERE bookId=? AND status='内部在库' AND reservedFor IS NULL AND shelvingTask IS NULL ORDER BY location,id LIMIT ?`,
    [id, b.id, amount],
  )
  ensure(n === amount, '可用的内部副本已变化')
  change(ctx, 'books')
  return id
}
export async function borrow(ctx: Context, id: string, hold?: string) {
  const { c, user, now } = ctx,
    b = await getBook(c, id)
  await requireCirculating(c, id)
  ensure(hold || b.shelf, '此书仅可申请内部取书')
  await requireOpen(ctx, hold ? pickup : b.shelf!)
  const limit = await one<{ n: number }>(
    c,
    'SELECT COUNT(*) n FROM ls_loan WHERE userId=? AND activeCopy IS NOT NULL',
    [user.id],
  )
  ensure(limit.n < 10, '最多同时借阅 10 册')
  const copy = hold
    ? await one<Copy>(
        c,
        "SELECT * FROM ls_copy WHERE id=? AND bookId=? AND reservedFor=? AND status='待领取'",
        [hold, id, user.id],
      )
    : await one<Copy>(
        c,
        "SELECT * FROM ls_copy WHERE bookId=? AND status='公开在架' ORDER BY id LIMIT 1",
        [id],
      )
  ensure(copy, '暂无可借副本或待领取记录已失效')
  const loan = uid()
  await insert(c, 'loan', {
    id: loan,
    userId: user.id,
    copyId: copy.id,
    created: now,
    due: now + 30 * day,
  })
  await exec(
    c,
    "UPDATE ls_copy SET status='已借出',location=NULL,reservedFor=NULL,version=version+1 WHERE id=?",
    [copy.id],
  )
  if (!hold) {
    b.available--
    b.borrowed++
    await restock(ctx, b)
  }
  change(ctx, 'books')
  return { id: loan, copyId: copy.id }
}
export async function giveBack(ctx: Context, id: string) {
  const { c, user, now } = ctx
  const loan = await one<Loan>(
    c,
    'SELECT l.*,c.bookId FROM ls_loan l JOIN ls_copy c ON c.id=l.copyId WHERE l.id=? AND l.userId=? AND l.activeCopy IS NOT NULL',
    [id, user.id],
  )
  ensure(loan, '没有可归还的借阅记录')
  const b = await getBook(c, loan.bookId)
  await closeReportOnReturn(ctx, id)
  await exec(c, 'UPDATE ls_loan SET returned=? WHERE id=?', [now, id])
  const pending =
    b.shelf && b.allocated > b.pending + b.available + b.incoming && !(await moving(c, b.id))
  const task = pending
    ? await createTask(ctx, {
        kind: '上架',
        target: b.shelf!,
        bookId: b.id,
        copyId: loan.copyId,
        detail: '归还上架 · ' + b.title,
      })
    : null
  await exec(c, 'UPDATE ls_copy SET status=?,location=?,shelvingTask=?,version=version+1 WHERE id=?', [
    pending ? '待上架' : '内部在库',
    pending ? 'B01-SV001' : await storageLocation(c),
    task,
    loan.copyId,
  ])
  change(ctx, 'books')
}
export async function requestBook(ctx: Context, id: string) {
  const { c, user } = ctx
  await requireCirculating(c, id)
  await requireOpen(ctx, pickup)
  const b = await getBook(c, id)
  ensure(
    !(await one(c, 'SELECT id FROM ls_copy WHERE reservedFor=? AND bookId=?', [user.id, id])),
    '您已有该书的取书申请',
  )
  const copy = await one<Copy>(
    c,
    "SELECT * FROM ls_copy WHERE bookId=? AND status='内部在库' AND reservedFor IS NULL AND shelvingTask IS NULL ORDER BY location,id LIMIT 1",
    [id],
  )
  ensure(copy, '暂无可申请的内部副本')
  await exec(c, 'UPDATE ls_copy SET reservedFor=?,version=version+1 WHERE id=?', [user.id, copy.id])
  const task = await createTask(ctx, {
    kind: '取书',
    target: copy.location!,
    detail: '取出《' + b.title + '》送至一层图书领取台',
    requester: user.id,
    bookId: id,
    copyId: copy.id,
  })
  change(ctx, 'books')
  return { id: task }
}
export async function manageCopy(ctx: Context, id: string, operation: string, note: string) {
  const c = ctx.c,
    copy = await one<Copy>(c, 'SELECT * FROM ls_copy WHERE id=?', [id])
  ensure(
    copy &&
      !copy.shelvingTask &&
      !copy.reservedFor &&
      ['公开在架', '内部在库', '暂不可用'].includes(copy.status),
    '副本状态不允许执行此操作',
  )
  await requireCirculating(c, copy.bookId)
  ensure(
    !(await one(c, 'SELECT id FROM ls_task WHERE copyId=? AND ' + unfinished, [id])),
    '副本已有未完成任务',
  )
  await insert(c, 'copy_event', {
    copyId: id,
    actor: ctx.user.id,
    action: operation,
    created: ctx.now,
    note: note.trim(),
  })
  if (operation === '维修') {
    await createTask(ctx, {
      kind: '图书修复',
      target: 'B01-SV002',
      copyId: id,
      bookId: copy.bookId,
      detail: '检查并修复副本 ' + id,
    })
  }
  await exec(c, 'UPDATE ls_copy SET status=?,location=?,version=version+1 WHERE id=?', [
    operation === '注销' ? '已注销' : '暂不可用',
    operation === '注销' ? null : 'B01-SV002',
    id,
  ])
  change(ctx, 'books')
}
// Release all unprocessed units. Newly catalogued items go to B01, never to the public stack.
export async function releaseShipment(c: Conn, taskId: string) {
  const remaining = await rows<Copy>(c, 'SELECT * FROM ls_copy WHERE shelvingTask=? ORDER BY id', [
    taskId,
  ])
  if (!remaining.length) return remaining
  const shelf = remaining.some((v) => v.status === '待上架') ? await storageLocation(c) : null
  await exec(
    c,
    `UPDATE ls_copy SET location=IF(status='待上架',?,location),status='内部在库',
 shelvingTask=NULL,version=version+1 WHERE shelvingTask=?`,
    [shelf, taskId],
  )
  return remaining
}
export type BookUndo = {
  copies: Copy[]
  allocation?: ShelfAllocation
  after?: ShelfAllocation
  withdrawal?: { taskId: string; original: ShelfAllocation }
  shipment?: { bookId: string; shelf: string; tier: number; taskId: string; actual: number }
}
export async function fulfillBook(
  ctx: Context,
  t: Task & { destTier?: number },
  actual: number,
  link: string,
): Promise<BookUndo> {
  const { c } = ctx
  const b = await getBook(c, t.bookId!)
  let copies: Copy[] = [],
    location: string | null = b.shelf,
    status = '公开在架'
  const undo: BookUndo = { copies }
  if (t.kind === '下架入库') {
    const flow = await one<{ depot: string }>(
      c,
      "SELECT depot FROM ls_book_flow WHERE taskId=? AND stage='待下架' AND bookId=?",
      [t.id, b.id],
    )
    ensure(
      flow && b.shelf === t.target && actual === t.planned && b.available === actual,
      '请核对全部在架副本后一次性下架，数量不符请申请协助',
    )
    await requireOpen(ctx, t.target)
    await requireOpen(ctx, flow.depot)
    copies = await rows<Copy>(
      c,
      "SELECT * FROM ls_copy WHERE bookId=? AND shelvingTask=? AND location=? AND status='公开在架' AND reservedFor IS NULL",
      [b.id, t.id, t.target],
    )
    ensure(copies.length === actual, '待下架副本与任务不符')
    undo.withdrawal = {
      taskId: t.id,
      original: { id: b.id, shelf: b.shelf, tier: b.tier, span: b.span, allocated: b.allocated },
    }
    await setPlan(c, { id: b.id, shelf: null, tier: 1, span: 1, allocated: 0 })
    status = '内部在库'
    location = flow.depot
  } else if (t.kind === '迁移') {
    ensure(actual === t.planned, '同一种书必须整体迁移，请调整分配或报告异常')
    const p = await plan(ctx, b, t.planned, t.target, t.destTier)
    undo.allocation = { id: b.id, shelf: b.shelf, tier: b.tier, span: b.span, allocated: b.allocated }
    undo.after = p
    await setPlan(c, p)
    location = t.target
    copies = await rows<Copy>(c, "SELECT * FROM ls_copy WHERE bookId=? AND status='公开在架'", [b.id])
  } else if (t.kind === '补货' || t.kind === '上架') {
    ensure(
      b.shelf === t.target && b.available + actual <= b.allocated,
      '书架位置或剩余容量已改变，请调整数量',
    )
    await requireOpen(ctx, t.target)
    const source = t.kind === '上架' ? '待上架' : '内部在库'
    const room = b.allocated - b.available - (t.kind === '补货' ? b.pending : 0)
    ensure(actual <= room, '需为已归还的待上架副本留位，本次最多处理 ' + Math.max(0, room) + ' 册')
    copies = await rows<Copy>(
      c,
      'SELECT * FROM ls_copy WHERE bookId=? AND status=? AND shelvingTask=? AND reservedFor IS NULL ORDER BY id LIMIT ?',
      [b.id, source, t.id, actual],
    )
    ensure(copies.length === actual, '已分配到本任务的副本不足，请核对实际数量')
    undo.shipment = { bookId: b.id, shelf: t.target, tier: b.tier, taskId: t.id, actual }
  } else if (t.kind === '取书' || t.kind === '图书修复') {
    const copy = await one<Copy>(c, 'SELECT * FROM ls_copy WHERE id=?', [t.copyId])
    ensure(actual === 1 && copy, '需处理指定副本')
    if (t.kind === '取书') {
      ensure(copy.status === '内部在库' && copy.reservedFor === t.requester, '该副本已不可领取')
      status = '待领取'
      location = pickup
      await notice(c, t.requester, '《' + b.title + '》已送达一层图书领取台，请凭个人记录领取。', link)
    } else {
      ensure(copy.status === '暂不可用', '副本状态已变化')
      status = '内部在库'
      location = await storageLocation(c)
    }
    copies = [copy]
  }
  undo.copies = copies
  if (copies.length)
    await exec(
      c,
      'UPDATE ls_copy SET status=?,location=?,shelvingTask=NULL,version=version+1 WHERE id IN (?)',
      [status, location, copies.map((x) => x.id)],
    )
  if (undo.shipment && actual < t.planned) undo.copies.push(...(await releaseShipment(c, t.id)))
  change(ctx, 'books', 'news')
  return undo
}
export async function undoBook(ctx: Context, s: BookUndo) {
  const { c } = ctx
  if (s.withdrawal) {
    const { original } = s.withdrawal
    const b = await getBook(c, original.id)
    ensure(
      !b.shelf && validateAllocation(await allocations(c, b.id), original),
      '原架位已被占用，无法撤回下架入库',
    )
    await setPlan(c, original)
  } else if (s.copies.length || s.allocation) {
    await requireCirculating(c, s.allocation?.id ?? s.copies[0].bookId)
  }
  if (s.shipment) {
    const { bookId, shelf, tier } = s.shipment
    const b = await getBook(c, bookId)
    ensure(
      b.available + b.incoming + b.pending + s.copies.length - s.shipment.actual <= b.allocated,
      '上架余量已被占用，无法恢复全部预留副本，请联系主管',
    )
    ensure(
      b.shelf === shelf && b.tier === tier && !(await moving(c, b.id)),
      '位置已改变或正在迁移，无法恢复原上架任务',
    )
  }
  if (s.allocation) {
    const b = await getBook(c, s.allocation.id)
    ensure(
      b.shelf === s.after?.shelf &&
        b.tier === s.after.tier &&
        b.allocated === s.after.allocated &&
        b.available === s.copies.length &&
        !b.pending &&
        !b.incoming &&
        !(await moving(c, b.id)) &&
        validateAllocation(await allocations(c, b.id), s.allocation),
      '原位置已被使用或现有分配已变化，请另建迁移任务',
    )
    await setPlan(c, s.allocation)
  }
  if (s.copies.length) {
    const current = await rows<Copy>(c, 'SELECT * FROM ls_copy WHERE id IN (?)', [
      s.copies.map((x) => x.id),
    ])
    ensure(
      s.copies.every((row) => current.find((v) => v.id === row.id)?.version === row.version + 1),
      '副本已被借阅或发生后续变更，请通过归还或盘点纠正',
    )
    const first = s.copies[0]
    // All units in a shipment start in one state. Restore the original stack of each copy.
    const match = s.copies.map(() => 'WHEN ? THEN ?').join(' ')
    await exec(
      c,
      `UPDATE ls_copy SET location=CASE id ${match} END,status=?,shelvingTask=?,version=version+1 WHERE id IN (?)`,
      [
        ...s.copies.flatMap((x) => [x.id, x.location]),
        first.status,
        s.withdrawal?.taskId ?? s.shipment?.taskId ?? null,
        s.copies.map((x) => x.id),
      ],
    )
  }
  change(ctx, 'books')
}
