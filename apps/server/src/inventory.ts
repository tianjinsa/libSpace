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
  if (stock) await move(ctx, '入库', [{ supplyId: item.supplyId, receiptId: id, qty }], p.note)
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
async function heldLots(c: Conn, claims: Claim[]) {
  const grouped = new Map(claims.map((r) => [r.id, [] as Lot[]]))
  if (!claims.length) return grouped
  const lots = await rows<Lot & { claimId: string }>(
    c,
    `SELECT m.claimId,m.receiptId,-SUM(m.delta) qty,p.supplier,p.batchNo,p.unitCents,p.created
 FROM ls_movement m LEFT JOIN ls_receipt p ON p.id=m.receiptId
 WHERE m.claimId IN (?) AND m.kind IN ('领用','归还')
 GROUP BY m.claimId,m.receiptId,p.id HAVING -SUM(m.delta)>0
 ORDER BY m.claimId,p.created DESC,m.receiptId DESC`,
    [claims.map((r) => r.id)],
  )
  for (const { claimId, ...lot } of lots) grouped.get(claimId)!.push(lot)
  for (const r of claims) {
    // An old claim may include untracked stock from before the ledger existed.
    const held = grouped.get(r.id)!
    const opening = r.qty - r.returnedQty - held.reduce((n, l) => n + l.qty, 0)
    ensure(opening >= 0, '领用批次与申请数量不一致')
    if (opening) held.push({ receiptId: null, qty: opening })
  }
  return grouped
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
type Movement = Pick<Lot, 'receiptId' | 'qty'> & { supplyId: string; claim?: Claim }
type MovementKind = '入库' | '领用' | '归还' | '消耗' | '撤销消耗'

// The caller owns the world lock and transaction. Update each stock and
// receipt once, but retain one ordered ledger entry per original lot.
async function move(ctx: Context, kind: MovementKind, lines: Movement[], note = '', automatic = false) {
  if (!lines.length) return
  const { c, user, now } = ctx
  const sign = kind === '领用' ? -1 : kind === '入库' || kind === '归还' ? 1 : 0
  const totals = new Map<string, number>()
  const receipts = new Map<string, { supplyId: string; delta: number }>()
  for (const { supplyId, receiptId, qty } of lines) {
    const delta = sign * qty
    totals.set(supplyId, (totals.get(supplyId) ?? 0) + delta)
    if (receiptId && delta && kind !== '入库') {
      const old = receipts.get(receiptId)
      ensure(!old || old.supplyId === supplyId, '批次与备品不匹配')
      receipts.set(receiptId, { supplyId, delta: (old?.delta ?? 0) + delta })
    }
  }
  if (sign) {
    const changes = [...totals].map(([id, delta]) => ({ id, delta }))
    const changed = await exec(
      c,
      `UPDATE ls_supply s JOIN JSON_TABLE(?, '$[*]' COLUMNS(
      id VARCHAR(40) CHARACTER SET utf8mb4 PATH '$.id', delta INT PATH '$.delta'
    )) d ON d.id=s.id SET s.qty=s.qty+d.delta WHERE s.qty+d.delta>=0`,
      [JSON.stringify(changes)],
    )
    ensure(changed === totals.size, '备品不存在或库存不足')
  }
  if (receipts.size) {
    const changes = [...receipts].map(([id, row]) => ({ id, ...row }))
    const changed = await exec(
      c,
      `UPDATE ls_receipt r JOIN JSON_TABLE(?, '$[*]' COLUMNS(
      id CHAR(36) CHARACTER SET utf8mb4 PATH '$.id', supplyId VARCHAR(40) CHARACTER SET utf8mb4 PATH '$.supplyId', delta INT PATH '$.delta'
    )) d ON d.id=r.id AND d.supplyId=r.supplyId SET r.remaining=r.remaining+d.delta
    WHERE r.remaining+d.delta BETWEEN 0 AND r.qty`,
      [JSON.stringify(changes)],
    )
    ensure(changed === receipts.size, '该批次可用数量已变化')
  }
  // Keep the input spelling for the JS map even if the MySQL identifier
  // comparison matched a different case in a historical claim.
  const stocks = await rows<{ id: string; qty: number }>(
    c,
    `SELECT d.id,s.qty FROM ls_supply s JOIN JSON_TABLE(?, '$[*]' COLUMNS(
      id VARCHAR(40) CHARACTER SET utf8mb4 PATH '$'
    )) d ON d.id=s.id`,
    [JSON.stringify([...totals.keys()])],
  )
  ensure(stocks.length === totals.size, '备品不存在', 404)
  const balances = new Map(stocks.map((s) => [s.id, s.qty - totals.get(s.id)!]))
  const entries = lines.map(({ supplyId, claim, receiptId, qty }) => {
    const delta = sign * qty
    const balance = balances.get(supplyId)! + delta
    balances.set(supplyId, balance)
    return [
      uid(),
      supplyId,
      claim?.id ?? null,
      claim?.taskId ?? null,
      receiptId,
      user.id,
      kind,
      qty,
      delta,
      balance,
      now,
      note.trim(),
      Number(automatic || !!user.bot),
    ]
  })
  for (let i = 0; i < entries.length; i += 400)
    await exec(
      c,
      `INSERT INTO ls_movement
      (id,supplyId,claimId,taskId,receiptId,actor,kind,qty,delta,balance,created,note,automatic)
      VALUES ?`,
      [entries.slice(i, i + 400)],
    )
  change(ctx, 'supplies')
}

function claimLines(claim: Claim, lots: Lot[]): Movement[] {
  return lots.map(({ qty, receiptId }) => ({ supplyId: claim.supplyId, claim, qty, receiptId }))
}
async function heldLines(c: Conn, claims: Claim[]) {
  const lots = await heldLots(c, claims)
  return claims.flatMap((r) => claimLines(r, lots.get(r.id)!))
}
export async function consumption(ctx: Context, claims: Claim[], undo = false) {
  await move(ctx, undo ? '撤销消耗' : '消耗', await heldLines(ctx.c, claims))
}

// Cancelling a task returns every unconsumed lot, including shared receipts.
export async function cancelClaims(ctx: Context, claims: Claim[]) {
  const used = claims.filter((r) => r.status === '已领用')
  const waiting = claims.filter((r) => r.status === '待处理')
  if (used.length) {
    ensure(ctx.user.role === 'admin', '仅主管可取消任务', 403)
    await move(ctx, '归还', await heldLines(ctx.c, used), '取消任务，退回未消耗备品')
    await exec(ctx.c, "UPDATE ls_claim SET status='已归还',returnedQty=qty WHERE id IN (?)", [
      used.map((r) => r.id),
    ])
  }
  if (waiting.length) {
    await exec(
      ctx.c,
      "UPDATE ls_claim SET status='已撤回',decidedBy=?,decidedAt=?,decisionNote='主管取消任务',automatic=0 WHERE id IN (?)",
      [ctx.user.id, ctx.now, waiting.map((r) => r.id)],
    )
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
    const lots = split((await heldLots(c, [r])).get(r.id)!, qty, opt.receiptId)
    await move(ctx, '归还', claimLines(r, lots), note)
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
      const lots = split(available, r.qty, opt.receiptId)
      await move(ctx, '领用', claimLines(r, lots), note, opt.automatic)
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
    ? (await heldLots(c, [r])).get(r.id)!
    : r.status === '待处理'
      ? availableLots(c, r.supplyId)
      : []
}
