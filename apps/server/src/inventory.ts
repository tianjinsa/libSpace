import { libraryDay } from '../../../packages/shared'
import type { Claim, Task } from '../../../packages/shared'
import type { Purchase, Lot } from '../../../packages/shared/trace'
import type { Context } from './context'
import { change } from './context'
import { ensure, exec, insert, one, rows, notice, uid, type Conn } from './db'

export async function receive(
  ctx: Context,
  item: { bookId: string } | { supplyId: string },
  qty: number,
  p: Purchase,
  requisitionId?: string,
) {
  const { c, user, now } = ctx
  ensure(user.role === 'admin', '仅主管可办理采购入库', 403)
  const supplier = p.supplier.trim(),
    batchNo = p.batchNo.trim()
  ensure(
    supplier && batchNo && Number.isSafeInteger(p.unitCents) && p.unitCents >= 0,
    '请核对供应商、批次及单价',
    400,
  )
  const id = uid(),
    stock = 'supplyId' in item
  if (p.purchasedOn != null)
    ensure(
      p.purchasedOn === libraryDay(p.purchasedOn) && p.purchasedOn <= libraryDay(now),
      '采购日期不能晚于今天',
      400,
    )
  ensure(Number.isSafeInteger(qty) && qty > 0, '入库数量必须是正整数', 400)
  await exec(
    c,
    'INSERT INTO ls_supplier(name,lastReceived) VALUES (?,?) ON DUPLICATE KEY UPDATE lastReceived=GREATEST(lastReceived,?)',
    [supplier, now, now],
  )
  const { supplierId } = await one<{ supplierId: number }>(
    c,
    'SELECT id supplierId FROM ls_supplier WHERE name=?',
    [supplier],
  )
  const existing = await one(
    c,
    'SELECT id FROM ls_receipt WHERE supplierId=? AND batchNo=? AND ' +
      (stock ? 'supplyId' : 'bookId') +
      '=?',
    [supplierId, batchNo, stock ? item.supplyId : item.bookId],
  )
  ensure(!existing, '该供应商、批次与品种已登记，请先核对采购批次，避免重复入库')
  if (stock)
    ensure(await one(c, 'SELECT id FROM ls_supply WHERE id=?', [item.supplyId]), '找不到备品', 404)
  if (requisitionId) {
    ensure(stock, '仅备品入库可关联补库申请', 400)
    const request = await one<{ userId: string; approvedQty: number; status: string }>(
      c,
      'SELECT userId,approvedQty,status FROM ls_replenishment WHERE id=? AND supplyId=? FOR UPDATE',
      [requisitionId, item.supplyId],
    )
    ensure(
      request && ['待到货', '部分到货'].includes(request.status),
      '该补库申请未批准、已关闭或物资不符',
    )
    const { arrived } = await one<{ arrived: number }>(
      c,
      'SELECT COALESCE(SUM(qty),0) arrived FROM ls_receipt WHERE requisitionId=?',
      [requisitionId],
    )
    ensure(qty + arrived <= request.approvedQty, '到货数量超过申请待收数量')
    const status = qty + arrived === request.approvedQty ? '已入库' : '部分到货'
    await exec(c, 'UPDATE ls_replenishment SET status=? WHERE id=?', [status, requisitionId])
    if (request.userId !== user.id)
      await notice(
        c,
        request.userId,
        '补库申请 ' +
          item.supplyId +
          ' ' +
          status +
          ' · 累计 ' +
          (arrived + qty) +
          ' / ' +
          request.approvedQty +
          ' 件',
        requisitionId,
      )
    change(ctx, 'news')
  }
  await insert(c, 'receipt', {
    id,
    ...item,
    supplierId,
    supplier,
    batchNo,
    buyer: p.buyer?.trim() || null,
    purchasedOn: p.purchasedOn ?? null,
    requisitionId: requisitionId ?? null,
    unitCents: p.unitCents,
    referenceNo: p.referenceNo?.trim() || '',
    qty,
    remaining: stock ? qty : null,
    note: p.note?.trim() || '',
    actor: user.id,
    created: now,
  })
  change(ctx, 'trace')
  if (stock) await move(ctx, item.supplyId, '入库', { receiptId: id, qty }, undefined, p.note)
  return { receiptId: id }
}

export async function requestReplenishment(
  ctx: Context,
  supplyId: string,
  qty: number,
  purpose: string,
) {
  const { user, now, c } = ctx
  ensure(['admin', 'staff'].includes(user.role) && purpose.trim(), '请说明补库原因', 400)
  const stock = await one<{ name: string }>(c, 'SELECT name FROM ls_supply WHERE id=?', [supplyId])
  ensure(stock, '找不到备品', 404)
  const id = uid()
  await insert(c, 'replenishment', {
    id,
    supplyId,
    userId: user.id,
    created: now,
    status: '待审批',
    qty,
    purpose: purpose.trim(),
  })
  if (user.role !== 'admin')
    await notice(c, 'admin', user.name + ' 申请补库 · ' + stock.name + ' × ' + qty, id)
  change(ctx, 'supplies', 'news')
  return { id }
}
export async function decideReplenishment(
  ctx: Context,
  b: { id: string; action: string; note?: string; qty?: number },
) {
  const { user, now, c } = ctx
  const r = await one<{ status: string; userId: string; supplyId: string }>(
    c,
    'SELECT * FROM ls_replenishment WHERE id=? FOR UPDATE',
    [b.id],
  )
  ensure(r, '申请不存在', 404)
  const note = b.note?.trim() || ''
  const withdraw = b.action === '撤回'
  ensure(withdraw ? user.id === r.userId : user.role === 'admin', '无权处理这份申请', 403)
  let status: string
  if (b.action === '终止') {
    ensure(['待到货', '部分到货'].includes(r.status) && note, '仅可终止未完成到货的申请，请填写终止原因')
    status = '已终止'
    await exec(c, 'UPDATE ls_replenishment SET ? WHERE id=?', [
      { status, closedAt: now, closedBy: user.id, closeNote: note },
      b.id,
    ])
  } else {
    ensure(r.status === '待审批', '申请已处理')
    if (b.action === '退回') ensure(note, '请填写退回原因', 400)
    if (b.action === '批准') ensure(b.qty, '请填写实际批准数量', 400)
    status = withdraw ? '已撤回' : b.action === '批准' ? '待到货' : '已退回'
    await exec(c, 'UPDATE ls_replenishment SET ? WHERE id=?', [
      {
        status,
        decidedAt: now,
        decidedBy: user.id,
        decisionNote: note,
        approvedQty: b.action === '批准' ? b.qty : null,
      },
      b.id,
    ])
  }
  if (r.userId !== user.id)
    await notice(
      c,
      r.userId,
      '补库申请 ' + r.supplyId + ' · ' + status + (note ? ' · ' + note : ''),
      b.id,
    )
  change(ctx, 'supplies', 'news')
}

// The difference between physical stock and traceable lots is the opening stock.
// It has no known vendor or price. Never invent a purchase for it.
export async function availableLots(c: Conn, supplyId: string) {
  const stock = await one<{ qty: number }>(c, 'SELECT qty FROM ls_supply WHERE id=?', [supplyId])
  ensure(stock, '备品不存在', 404)
  const lots = await rows<Lot>(
    c,
    'SELECT id receiptId,remaining qty,created,supplier,batchNo,unitCents FROM ls_receipt WHERE supplyId=? AND remaining>0 ORDER BY created,id',
    [supplyId],
  )
  const opening = stock.qty - lots.reduce((n, l) => n + l.qty, 0)
  ensure(opening >= 0, '批次数量与仓库库存不一致，请先盘点')
  if (opening) lots.unshift({ receiptId: null, qty: opening })
  return lots
}
async function heldLots(c: Conn, r: Claim) {
  const lots = await rows<Lot>(
    c,
    `SELECT m.receiptId,-SUM(m.delta) qty,p.supplier,p.batchNo,p.unitCents,p.created
 FROM ls_movement m LEFT JOIN ls_receipt p ON p.id=m.receiptId
 WHERE m.claimId=? AND m.kind IN ('领用','归还') GROUP BY m.receiptId,p.id HAVING -SUM(m.delta)>0 ORDER BY p.created DESC,m.receiptId DESC`,
    [r.id],
  )
  // Old claims may lack a link to their issue. Only the unassigned remainder is untracked.
  const opening = r.qty - r.returnedQty - lots.reduce((n, l) => n + l.qty, 0)
  ensure(opening >= 0, '领用批次与申请数量不一致')
  if (opening) lots.push({ receiptId: null, qty: opening })
  return lots
}
function split(lots: Lot[], amount: number, chosen?: string) {
  const parts: Lot[] = []
  for (const lot of lots) {
    if (chosen && (lot.receiptId ?? 'opening') !== chosen) continue
    const qty = Math.min(amount, lot.qty)
    parts.push({ receiptId: lot.receiptId, qty })
    amount -= qty
    if (!amount) break
  }
  ensure(amount === 0, chosen ? '所选批次数量不足，请核对批次' : '可用数量不足，请核对库存或退回数量')
  return parts
}
async function move(
  ctx: Context,
  supplyId: string,
  kind: string,
  lot: Lot,
  r?: Claim,
  note = '',
  automatic = false,
) {
  const { c, user, now } = ctx
  const { qty, receiptId } = lot
  const delta = kind === '领用' ? -qty : kind === '入库' || kind === '归还' ? qty : 0
  if (delta) {
    ensure(
      await exec(c, 'UPDATE ls_supply SET qty=qty+? WHERE id=? AND qty+?>=0', [delta, supplyId, delta]),
      '备品不存在或库存不足',
    )
    if (receiptId && kind !== '入库') {
      ensure(
        await exec(
          c,
          'UPDATE ls_receipt SET remaining=remaining+? WHERE id=? AND supplyId=? AND remaining+? BETWEEN 0 AND qty',
          [delta, receiptId, supplyId, delta],
        ),
        '该批次可用数量已变化',
      )
    }
  }
  const { qty: balance } = await one<{ qty: number }>(c, 'SELECT qty FROM ls_supply WHERE id=?', [
    supplyId,
  ])
  await insert(c, 'movement', {
    id: uid(),
    supplyId,
    claimId: r?.id ?? null,
    taskId: r?.taskId ?? null,
    receiptId,
    actor: user.id,
    kind,
    qty,
    delta,
    balance,
    created: now,
    note: note.trim(),
    automatic: Number(automatic || !!user.bot),
  })
  change(ctx, 'supplies')
}
export async function consumption(ctx: Context, claims: Claim[], undo = false) {
  for (const claim of claims) {
    for (const lot of await heldLots(ctx.c, claim))
      await move(ctx, claim.supplyId, undo ? '撤销消耗' : '消耗', lot, claim)
  }
}
type ClaimAction = {
  expectedReturned?: number
  expectedStock?: number
  qty?: number
  receiptId?: string
  note?: string
  automatic?: boolean
}
export async function processClaim(ctx: Context, id: string, action: string, opt: ClaimAction = {}) {
  const { c, user, now } = ctx
  const r = await one<Claim>(c, 'SELECT * FROM ls_claim WHERE id=? FOR UPDATE', [id])
  ensure(r, '申请不存在', 404)
  const t = await one<Task>(c, 'SELECT * FROM ls_task WHERE id=?', [r.taskId])
  ensure(t && !['已完成', '已取消'].includes(t.status), '任务已经结束')
  const note = opt.note?.trim() || ''
  if (action === '归还') {
    ensure(
      r.status === '已领用' && (user.role === 'admin' || r.userId === user.id),
      '仅可归还已领用的备品',
      403,
    )
    ensure(
      opt.expectedReturned == null || opt.expectedReturned === r.returnedQty,
      '退回数量已变化，请重新核对',
    )
    const qty = opt.qty ?? r.qty - r.returnedQty
    ensure(qty > 0 && qty <= r.qty - r.returnedQty, '超过尚未退回的领用数量')
    for (const lot of split(await heldLots(c, r), qty, opt.receiptId))
      await move(ctx, r.supplyId, '归还', lot, r, note)
    await exec(
      c,
      "UPDATE ls_claim SET status=IF(returnedQty+?=qty,'已归还','已领用'),returnedQty=returnedQty+? WHERE id=?",
      [qty, qty, id],
    )
  } else {
    const withdraw = action === '撤回'
    ensure(
      r.status === '待处理' && t.status === '等待备品' && t.assignee === r.userId,
      '申请已处理或任务状态已变更',
    )
    ensure(
      withdraw ? user.id === r.userId : user.role === 'admin' && ['发放', '拒绝'].includes(action),
      '没有处理该申请的权限',
      403,
    )
    if (action === '拒绝') ensure(note, '请填写退回原因，以便申请人重新处理', 400)
    if (action === '发放') {
      const available = await availableLots(c, r.supplyId)
      ensure(
        opt.expectedStock == null || available.reduce((n, l) => n + l.qty, 0) === opt.expectedStock,
        '可用库存已变化，请重新确认发放批次',
      )
      for (const lot of split(available, r.qty, opt.receiptId))
        await move(ctx, r.supplyId, '领用', lot, r, note, opt.automatic)
    }
    const status = withdraw ? '已撤回' : action === '发放' ? '已领用' : '已拒绝'
    await exec(
      c,
      'UPDATE ls_claim SET status=?,decidedBy=?,decidedAt=?,decisionNote=?,automatic=? WHERE id=?',
      [status, user.id, now, note, Number(!!opt.automatic), id],
    )
    await exec(c, "UPDATE ls_task SET status='已暂停',changed=?,version=version+1 WHERE id=?", [
      now,
      t.id,
    ])
    await insert(c, 'history', {
      id: uid(),
      taskId: t.id,
      actor: user.id,
      action: (opt.automatic ? '自动' : '') + action + '备品',
      created: now,
      version: t.version + 1,
      snapshot: JSON.stringify({ claimId: id, decision: true, status: t.status }),
    })
    if (!withdraw)
      await notice(
        c,
        r.userId,
        '备品申请' +
          (action === '发放' ? '已发放，可以继续任务' : '被退回') +
          (note ? ' · ' + note : ''),
        t.id,
      )
  }
  change(ctx, 'supplies', 'staff', 'news')
}
export async function claimLots(c: Conn, r: Claim) {
  return r.status === '已领用'
    ? heldLots(c, r)
    : r.status === '待处理'
      ? availableLots(c, r.supplyId)
      : []
}
