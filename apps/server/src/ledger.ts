import { ensure, one, rows, type Conn } from './db'
import type { Claim, User } from '../../../packages/shared'
import {
  ledgerSize,
  type LedgerData,
  type LedgerQuery,
  type LedgerRow,
  type TraceDetail,
  type AuditEvent,
  type LedgerView,
} from '../../../packages/shared/trace'
import { claimLots } from './inventory'

const receiptFields =
  'p.id receiptId,p.supplierId,p.requisitionId,p.buyer,p.purchasedOn,p.supplier,p.batchNo,p.unitCents,p.referenceNo,p.note receiptNote,p.created registered,p.actor receiptActor,receiver.name receivedBy'
const receiptJoin = ' LEFT JOIN ls_user receiver ON receiver.id=p.actor'
const receiptSearch = [
  'p.id',
  'p.requisitionId',
  'p.buyer',
  'p.supplier',
  'p.batchNo',
  'p.referenceNo',
  'p.actor',
  'receiver.name',
  'p.note',
]
const loanStatus =
  "CASE WHEN l.returned IS NOT NULL THEN '已归还' WHEN l.lostAt IS NOT NULL THEN '已遗失' WHEN x.status='待核实' THEN '遗失待核实' WHEN l.due<? THEN '已超期' ELSE '借阅中' END"

// All identifiers and sort expressions come from this module. Request values are bound parameters.
export function ledgerQuery(user: User, q: LedgerQuery) {
  const { view } = q,
    admin = user.role === 'admin'
  ensure(
    admin || (user.role === 'staff' && ['claims', 'replenishments'].includes(view)),
    '无权访问该台账',
    403,
  )
  ensure(q.from == null || q.until == null || q.from < q.until, '起始日期应早于或等于结束日期', 400)
  const conditions: string[] = [],
    args: unknown[] = [],
    selectArgs: unknown[] = []
  const filter = (sql: string, ...values: unknown[]) => {
    conditions.push(sql)
    args.push(...values)
  }
  let fields: string,
    joins: string,
    at: string,
    key: string,
    category: string,
    search: string[],
    origin: string | undefined
  let priority = ''
  const taskInfo = 't.target,t.kind,t.status taskStatus,t.detail,t.simulated'
  const now = Date.now()
  if (view === 'replenishments') {
    key = 'a.id'
    at = q.clock === 'processed' ? 'a.decidedAt' : 'a.created'
    category = 's.category'
    fields = `a.*,s.name title,s.category,a.userId actor,u.name actorName,u.name person,h.name handlerName,closed.name closedName,
    (SELECT COALESCE(SUM(qty),0) FROM ls_receipt WHERE requisitionId=a.id) receivedQty`
    joins =
      'ls_replenishment a JOIN ls_supply s ON s.id=a.supplyId JOIN ls_user u ON u.id=a.userId LEFT JOIN ls_user h ON h.id=a.decidedBy LEFT JOIN ls_user closed ON closed.id=a.closedBy'
    search = [
      'a.id',
      'a.userId',
      'u.name',
      's.name',
      'a.supplyId',
      'a.purpose',
      'a.decisionNote',
      'a.decidedBy',
      'h.name',
      'a.closedBy',
      'closed.name',
      'a.closeNote',
    ]
    if (!admin) filter('a.userId=?', user.id)
    if (q.supplyId) filter('a.supplyId=?', q.supplyId)
    if (q.state) filter('a.status=?', q.state)
    if (q.clock === 'processed') filter('a.decidedAt IS NOT NULL')
    if (!q.order) priority = "(a.status='待审批') DESC,(a.status IN ('待到货','部分到货')) DESC,"
  } else if (view === 'claims') {
    key = 'a.id'
    at = q.clock === 'processed' ? 'a.decidedAt' : 'a.created'
    category = 's.category'
    origin = 't.simulated'
    fields = `a.*,s.name title,s.category,a.userId actor,u.name actorName,u.name person,h.name handlerName,${taskInfo}`
    joins =
      'ls_claim a JOIN ls_supply s ON s.id=a.supplyId JOIN ls_task t ON t.id=a.taskId JOIN ls_user u ON u.id=a.userId LEFT JOIN ls_user h ON h.id=a.decidedBy'
    search = [
      'a.id',
      'a.userId',
      'u.name',
      'a.supplyId',
      's.name',
      't.id',
      't.target',
      't.detail',
      'a.purpose',
      'a.decidedBy',
      'h.name',
      'a.decisionNote',
    ]
    if (!admin) filter('a.userId=?', user.id)
    if (q.supplyId) filter('a.supplyId=?', q.supplyId)
    if (q.state) filter('a.status=?', q.state)
    if (q.clock === 'processed') filter('a.decidedAt IS NOT NULL')
    if (!q.order) priority = "(a.status='待处理') DESC,(a.status='已领用') DESC,"
  } else if (view === 'movements') {
    key = 'm.id'
    at = 'm.created'
    category = 's.category'
    origin = 'COALESCE(t.simulated,0)'
    fields = `m.*,m.kind status,s.name title,s.category,u.name actorName,a.userId,v.name person,t.target,t.detail,t.status taskStatus,${origin} simulated,${receiptFields}`
    joins = `ls_movement m JOIN ls_supply s ON s.id=m.supplyId JOIN ls_user u ON u.id=m.actor
   LEFT JOIN ls_task t ON t.id=m.taskId LEFT JOIN ls_claim a ON a.id=m.claimId LEFT JOIN ls_user v ON v.id=a.userId
   LEFT JOIN ls_receipt p ON p.id=m.receiptId${receiptJoin}`
    search = [
      'm.id',
      's.name',
      'm.supplyId',
      'm.taskId',
      't.target',
      'm.actor',
      'u.name',
      'a.userId',
      'v.name',
      'm.claimId',
      'm.note',
      ...receiptSearch,
    ]
    if (q.supplyId) filter('m.supplyId=?', q.supplyId)
    if (q.claimId) filter('m.claimId=?', q.claimId)
    if (q.receiptId) filter('m.receiptId=?', q.receiptId)
    if (q.state) filter('m.kind=?', q.state)
  } else if (view === 'receipts') {
    key = 'p.id'
    at = q.clock === 'purchased' ? 'p.purchasedOn' : 'p.created'
    if (q.clock === 'purchased') filter('p.purchasedOn IS NOT NULL')
    category = 'COALESCE(s.category,b.category)'
    fields = `p.*,p.id receiptId,COALESCE(s.name,b.title) title,b.isbn,${category} category,receiver.name actorName,IF(p.supplyId IS NULL,'图书','备品') status`
    joins =
      'ls_receipt p LEFT JOIN ls_supply s ON s.id=p.supplyId LEFT JOIN ls_book b ON b.id=p.bookId' +
      receiptJoin
    search = [...receiptSearch, 's.name', 's.id', 'b.id', 'b.title', 'b.isbn']
    if (q.supplyId) filter('p.supplyId=?', q.supplyId)
    if (q.bookId) filter('p.bookId=?', q.bookId)
    if (q.supplierId) filter('p.supplierId=?', q.supplierId)
    if (q.type === 'book') filter('p.bookId IS NOT NULL')
    if (q.type === 'supply') filter('p.supplyId IS NOT NULL')
  } else {
    category = 'b.category'
    const book = 'b.id bookId,b.title,b.isbn,b.category,cp.id copyId,cp.status copyStatus'
    const bookJoin =
      ' JOIN ls_book b ON b.id=cp.bookId LEFT JOIN ls_receipt p ON p.id=cp.receiptId' + receiptJoin
    search = ['b.id', 'b.title', 'b.isbn', 'cp.id', ...receiptSearch]
    if (q.bookId) filter('b.id=?', q.bookId)
    if (q.copyId) filter('cp.id=?', q.copyId)
    if (q.receiptId) filter('cp.receiptId=?', q.receiptId)
    if (view === 'copies') {
      key = 'cp.id'
      at = 'p.created'
      fields = `cp.id,cp.status,cp.location target,p.created,p.actor,receiver.name actorName,${book},${receiptFields}`
      joins = 'ls_copy cp' + bookJoin
      if (q.state) filter('cp.status=?', q.state)
    } else {
      const loss = view === 'losses'
      key = 'l.id'
      at = loss
        ? q.clock === 'processed'
          ? 'x.changed'
          : 'x.created'
        : q.clock === 'returned'
          ? 'l.returned'
          : 'l.created'
      origin = 'u.bot'
      fields = `l.id,l.userId,u.name person,l.created loanCreated,l.due,l.returned,l.lostAt,u.bot simulated,
    ${book},${receiptFields},x.status lossStatus,x.changed,x.version,x.compensation,x.fine,x.handler decidedBy,h.name handlerName,
    ${loss ? 'x.created,x.status,x.reporter actor,v.name actorName' : 'l.created,l.userId actor,u.name actorName,' + loanStatus + ' status'}`
      joins = `ls_loan l JOIN ls_user u ON u.id=l.userId JOIN ls_copy cp ON cp.id=l.copyId${bookJoin}
    ${loss ? 'JOIN' : 'LEFT JOIN'} ls_loss x ON x.loanId=l.id LEFT JOIN ls_user v ON v.id=x.reporter LEFT JOIN ls_user h ON h.id=x.handler`
      search.push('l.id', 'l.userId', 'u.name', 'x.reporter', 'v.name', 'x.handler', 'h.name')
      if (!loss) selectArgs.push(now)
      if (!loss && q.clock === 'returned') filter('l.returned IS NOT NULL')
      if (q.state) {
        if (loss) filter('x.status=?', q.state)
        else if (q.state === '未归还') filter('l.activeCopy IS NOT NULL')
        else filter('(' + loanStatus + ')=?', now, q.state)
      }
      if (loss && !q.order) priority = "(x.status='待核实') DESC,(x.status='待赔付') DESC,"
    }
  }
  if (q.id) filter(key + '=?', q.id)
  if (q.category) filter(category + '=?', q.category)
  if (q.source && origin) filter(origin + '=?', q.source === 'sim' ? 1 : 0)
  if (q.from != null) filter(at + '>=?', q.from)
  if (q.until != null) filter(at + '<?', q.until)
  const term = q.q?.trim()
  if (term) {
    const parts = search.map((col) => 'LOCATE(?,' + col + ')>0')
    const words = search.map(() => term)
    if (view === 'losses' || view === 'loans') {
      parts.push(
        'EXISTS(SELECT 1 FROM ls_loss_event e JOIN ls_user eu ON e.actor=eu.id WHERE e.loanId=l.id AND (LOCATE(?,e.referenceNo)>0 OR LOCATE(?,e.note)>0 OR LOCATE(?,eu.name)>0 OR LOCATE(?,e.actor)>0))',
      )
      words.push(term, term, term, term)
    }
    if (view === 'replenishments' && admin) {
      parts.push(
        'EXISTS(SELECT 1 FROM ls_receipt pp WHERE pp.requisitionId=a.id AND (LOCATE(?,pp.batchNo)>0 OR LOCATE(?,pp.supplier)>0))',
      )
      words.push(term, term)
    }
    if (view === 'claims' && admin) {
      parts.push(
        'EXISTS(SELECT 1 FROM ls_movement mm JOIN ls_receipt pp ON pp.id=mm.receiptId WHERE mm.claimId=a.id AND (LOCATE(?,pp.batchNo)>0 OR LOCATE(?,pp.supplier)>0))',
      )
      words.push(term, term)
    }
    filter('(' + parts.join(' OR ') + ')', ...words)
  }
  const from = ' FROM ' + joins + (conditions.length ? ' WHERE ' + conditions.join(' AND ') : '')
  const direction = q.order === 'early' ? ' ASC' : ' DESC'
  const ordering =
    ' ORDER BY ' +
    priority +
    at +
    direction +
    ',' +
    (view === 'movements' ? 'm.entryNo' : key) +
    direction
  return {
    fields,
    joins,
    key,
    from,
    ordering,
    whereArgs: args,
    simple: !conditions.length,
    sql: 'SELECT ' + fields + from + ordering,
    args: [...selectArgs, ...args],
  }
}

export async function ledger(c: Conn, user: User, q: LedgerQuery, detail = false): Promise<LedgerData> {
  const { view } = q
  const query = ledgerQuery(user, q)
  const { fields, joins, key, from, ordering, whereArgs: args } = query
  // Without filters these one-to-one joins do not affect cardinality. Count the
  // owning table alone, then join just one page of high-volume records.
  const owners = {
    copies: 'ls_copy cp',
    loans: 'ls_loan l',
    movements: 'ls_movement m',
    claims: 'ls_claim a',
    replenishments: 'ls_replenishment a',
    receipts: 'ls_receipt p',
    losses: 'ls_loss x',
  }
  const simple = query.simple && !detail
  const summary = detail
    ? { total: 1 }
    : await one<{ total: number; amount?: number }>(
        c,
        'SELECT COUNT(*) total' +
          (view === 'receipts' ? ',COALESCE(SUM(p.qty*p.unitCents),0) amount' : '') +
          (simple ? ' FROM ' + owners[view] : from),
        args,
      )
  const pagination = ' LIMIT ? OFFSET ?'
  const offset = ((q.page ?? 1) - 1) * ledgerSize
  let dataQuery = query.sql + pagination
  if (simple && ['copies', 'loans', 'movements'].includes(view)) {
    const source =
      owners[view] + (view === 'copies' ? ' LEFT JOIN ls_receipt p ON p.id=cp.receiptId' : '')
    // Materialize IDs before joining titles, borrowers, operators and suppliers.
    const page = 'SELECT ' + key + ' pageId FROM ' + source + ordering + pagination
    dataQuery =
      'SELECT ' +
      fields +
      ' FROM (' +
      page +
      ') ids JOIN ' +
      owners[view] +
      ' ON ' +
      key +
      '=ids.pageId' +
      joins.slice(owners[view].length) +
      ordering
  }
  const items = summary.total
    ? await rows<LedgerRow>(c, dataQuery, [...query.args, ledgerSize, offset])
    : []
  let categories: string[] = []
  if (!detail) {
    const stocks =
      view === 'claims' ||
      view === 'replenishments' ||
      view === 'movements' ||
      (view === 'receipts' && q.type === 'supply')
    const sql =
      view === 'receipts' && !q.type
        ? 'SELECT category FROM ls_book UNION SELECT category FROM ls_supply'
        : stocks
          ? 'SELECT DISTINCT category FROM ls_supply'
          : 'SELECT DISTINCT category FROM ls_book'
    categories = (await rows<{ category: string }>(c, sql + ' ORDER BY category')).map((r) => r.category)
  }
  return { ...summary, items, categories }
}

export async function traceDetail(
  c: Conn,
  user: User,
  view: LedgerView,
  id: string,
): Promise<TraceDetail> {
  const [row] = (await ledger(c, user, { view, id }, true)).items
  ensure(row, '找不到可查看的记录', 404)
  const result: TraceDetail = { row, events: [] }
  if (view === 'replenishments') {
    result.available = (
      await one<{ qty: number }>(c, 'SELECT qty FROM ls_supply WHERE id=?', [row.supplyId])
    ).qty
    result.arrivals = await rows(
      c,
      'SELECT ' +
        (user.role === 'admin' ? 'p.id,p.batchNo,' : '') +
        'p.qty,p.created,u.name actorName FROM ls_receipt p JOIN ls_user u ON u.id=p.actor WHERE p.requisitionId=? ORDER BY p.created,p.id',
      [id],
    )
  } else if (view === 'claims') {
    result.available = (
      await one<{ qty: number }>(c, 'SELECT qty FROM ls_supply WHERE id=?', [row.supplyId])
    ).qty
    const claim = row as unknown as Claim
    const lots = await claimLots(c, claim)
    if (user.role === 'admin') {
      result.lots = lots
      result.movements = await rows<LedgerRow>(
        c,
        `SELECT m.id,m.created,m.kind status,m.qty,m.delta,m.balance,m.automatic,m.actor,u.name actorName,m.note,${receiptFields}
   FROM ls_movement m JOIN ls_user u ON u.id=m.actor LEFT JOIN ls_receipt p ON p.id=m.receiptId${receiptJoin}
   WHERE m.claimId=? ORDER BY m.created,m.entryNo`,
        [id],
      )
    } else if (row.status === '已领用') {
      result.lots = lots.map(({ receiptId, qty, batchNo }) => ({ receiptId, qty, batchNo }))
    }
  } else if (view === 'receipts' && row.bookId) {
    result.copies = await rows(
      c,
      'SELECT id,status,location FROM ls_copy WHERE receiptId=? ORDER BY id',
      [id],
    )
  } else if (view === 'loans' || view === 'losses') {
    result.events = await rows<AuditEvent>(
      c,
      `SELECT e.*,u.name actorName FROM ls_loss_event e JOIN ls_user u ON u.id=e.actor WHERE e.loanId=? ORDER BY e.id`,
      [id],
    )
  } else if (view === 'copies') {
    result.loanCount = (
      await one<{ n: number }>(c, 'SELECT COUNT(*) n FROM ls_loan WHERE copyId=?', [id])
    ).n
    result.events = await rows<AuditEvent>(
      c,
      `SELECT e.actor,u.name actorName,e.action,e.note,e.created,NULL taskId
  FROM ls_copy_event e JOIN ls_user u ON u.id=e.actor WHERE e.copyId=?
  UNION ALL SELECT e.actor,u.name,e.action,e.note,e.created,NULL FROM ls_loss_event e JOIN ls_loan l ON l.id=e.loanId JOIN ls_user u ON u.id=e.actor WHERE l.copyId=?
  UNION ALL SELECT h.actor,u.name,CONCAT(t.kind,' · ',h.action),t.report,h.created,h.taskId
  FROM ls_task t JOIN ls_history h ON h.taskId=t.id JOIN ls_user u ON u.id=h.actor
  WHERE t.copyId=? AND h.action IN ('完成','取消任务') AND h.undone=0 ORDER BY created`,
      [id, id, id],
    )
  }
  return result
}
