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
const fields = `b.*,COUNT(IF(c.status<>'已注销',1,NULL)) total,
 COALESCE(SUM(c.status='公开在架'),0) available,COALESCE(SUM(c.status='内部在库' AND c.reservedFor IS NULL AND c.shelvingTask IS NULL),0) storage,
 COALESCE(SUM(c.status='内部在库' AND c.shelvingTask IS NOT NULL),0) incoming,
 COALESCE(SUM(c.status='已借出'),0) borrowed,COALESCE(SUM(c.status='待上架'),0) pending,
 COALESCE(SUM(c.status='待领取' OR c.reservedFor IS NOT NULL AND c.status='内部在库'),0) held,
 COALESCE(SUM(c.status='暂不可用'),0) damaged`
export async function searchBooks(c: Conn, q = '', shelf = '', page = 1, id = '') {
  const query = '%' + q.replace(/[\\%_]/g, '\\$&') + '%'
  const where =
    ' WHERE 1=1' +
    (q
      ? ' AND (b.title LIKE ? OR b.author LIKE ? OR b.isbn LIKE ? OR b.category LIKE ? OR b.id=?)'
      : '') +
    (shelf ? ' AND b.shelf=?' : '') +
    (id ? ' AND b.id=?' : '')
  const args = [
    ...(q ? [query, query, query, query, q] : []),
    ...(shelf ? [shelf] : []),
    ...(id ? [id] : []),
  ]
  const limit = shelf ? 80 : 18
  const total = await one<{ n: number }>(c, 'SELECT COUNT(*) n FROM ls_book b' + where, args)
  const items = await rows<Book>(
    c,
    'SELECT ' +
      fields +
      ' FROM (SELECT b.* FROM ls_book b' +
      where +
      ' ORDER BY b.id LIMIT ? OFFSET ?) b LEFT JOIN ls_copy c ON c.bookId=b.id GROUP BY b.id,b.title,b.author,b.category,b.isbn,b.publisher,b.summary,b.shelf,b.tier,b.span,b.allocated ORDER BY b.id',
    [...args, limit, (page - 1) * limit],
  )
  return { items, total: total.n }
}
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
async function storageLocation(c: Conn) {
  const counts = await rows<{ location: string; n: number }>(
    c,
    "SELECT location,COUNT(*) n FROM ls_copy WHERE status='内部在库' GROUP BY location",
  )
  const load = new Map(counts.map((x) => [x.location, x.n]))
  return internalShelves.reduce((left, right) =>
    (load.get(left.id) ?? 0) <= (load.get(right.id) ?? 0) ? left : right,
  ).id
}
export async function storageContents(c: Conn, location: string, q: string, page: number) {
  const shelf = byId.get(location)
  ensure(shelf?.kind === 'shelf' && shelf.private, '请选择内部书架', 400)
  const filter = q.trim(),
    terms = filter ? ' AND (b.title LIKE ? OR b.author LIKE ? OR b.isbn=? OR b.id=?)' : ''
  const args = filter ? [location, '%' + filter + '%', '%' + filter + '%', filter, filter] : [location]
  const from = ` FROM ls_copy c JOIN ls_book b ON b.id=c.bookId WHERE c.location=? AND c.status='内部在库'${terms}`
  const summary = await one<{ total: number; count: number }>(
    c,
    'SELECT COUNT(DISTINCT b.id) total,COUNT(*) count' + from,
    args,
  )
  const items = await rows(
    c,
    `SELECT b.id,b.title,COUNT(*) qty,SUM(c.reservedFor IS NULL AND c.shelvingTask IS NULL) available
 ${from} GROUP BY b.id ORDER BY b.id LIMIT 12 OFFSET ?`,
    [...args, (page - 1) * 12],
  )
  return { ...summary, items }
}
async function plan(ctx: Context, b: Book, allocated: number, shelf?: string, tier?: number) {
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
async function setPlan(c: Conn, b: ShelfAllocation) {
  await exec(c, 'UPDATE ls_book SET shelf=?,tier=?,span=?,allocated=? WHERE id=?', [
    b.shelf,
    b.tier,
    b.span,
    b.allocated,
    b.id,
  ])
}
export async function movePlan(ctx: Context, id: string, amount: number, shelf?: string, tier?: number) {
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
    allocated: number
  },
) {
  const { quantity, allocated, ...info } = input
  const id = uid()
  await insert(ctx.c, 'book', { id, ...info })
  if (allocated) {
    const b = await getBook(ctx.c, id)
    await setPlan(ctx.c, await plan(ctx, b, allocated))
  }
  await addCopies(ctx, id, quantity)
  return { id }
}
export async function addCopies(ctx: Context, id: string, n: number) {
  const b = await getBook(ctx.c, id)
  const amount =
    b.shelf && !(await moving(ctx.c, id))
      ? Math.max(0, Math.min(n, b.allocated - b.available - b.pending - b.incoming))
      : 0
  const task = amount
    ? await createTask(ctx, {
        kind: '上架',
        target: b.shelf!,
        bookId: id,
        detail: '新书上架 · ' + b.title,
        planned: amount,
      })
    : null
  const storage = n > amount ? await storageLocation(ctx.c) : null
  await exec(ctx.c, 'INSERT INTO ls_copy (id,bookId,status,location,shelvingTask) VALUES ?', [
    Array.from({ length: n }, (_, i) => [
      uid(),
      id,
      i < amount ? '待上架' : '内部在库',
      i < amount ? 'B01-SV001' : storage,
      i < amount ? task : null,
    ]),
  ])
  change(ctx, 'books')
}
export async function restock(ctx: Context, b: Book, requested?: number) {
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
  ensure(hold || b.shelf, '此书仅可申请内部取书')
  await requireOpen(ctx, hold ? pickup : b.shelf!)
  const limit = await one<{ n: number }>(
    c,
    'SELECT COUNT(*) n FROM ls_loan WHERE userId=? AND returned IS NULL',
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
    'SELECT l.*,c.bookId FROM ls_loan l JOIN ls_copy c ON c.id=l.copyId WHERE l.id=? AND l.userId=? AND l.returned IS NULL',
    [id, user.id],
  )
  ensure(loan, '没有可归还的借阅记录')
  const b = await getBook(c, loan.bookId)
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
export async function manageCopy(ctx: Context, id: string, operation: string) {
  const c = ctx.c,
    copy = await one<Copy>(c, 'SELECT * FROM ls_copy WHERE id=?', [id])
  ensure(
    copy &&
      !copy.shelvingTask &&
      !copy.reservedFor &&
      ['公开在架', '内部在库', '暂不可用'].includes(copy.status),
    '副本状态不允许执行此操作',
  )
  ensure(
    !(await one(c, 'SELECT id FROM ls_task WHERE copyId=? AND ' + unfinished, [id])),
    '副本已有未完成任务',
  )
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
  if (t.kind === '迁移') {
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
        s.shipment?.taskId ?? null,
        s.copies.map((x) => x.id),
      ],
    )
  }
  change(ctx, 'books')
}
