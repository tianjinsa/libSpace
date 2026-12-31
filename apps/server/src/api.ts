import { createHmac, randomBytes } from 'node:crypto'
import {
  ledgerViews,
  type LedgerQuery,
  type LedgerView,
  lossActions,
} from '../../../packages/shared/trace'
import {
  taskHistoryColumns,
  bookingColumns,
  studentColumns,
  personalLoanColumns,
  issueColumns,
  holdColumns,
  copyColumns,
  bookColumns,
  operationColumns,
  taskColumns,
  ledgerColumns,
} from './exportColumns'
import { ledger, ledgerQuery, traceDetail } from './ledger'
import { receive, processClaim, requestReplenishment, decideReplenishment } from './inventory'
import { reportLoss, resolveLoss } from './loss'
import { streamCsv } from './csv'
import {
  attendanceQuery,
  shiftColumns,
  changeColumns,
  attendance,
  punch,
  schedule,
  endDueShifts,
  globalSchedule,
  reviewClockOut,
  shiftRecords,
} from './attendance'
import { resetVisits } from './traffic'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Type as T } from '@sinclair/typebox'
import type { TSchema, Static } from '@sinclair/typebox'
import {
  workPosts,
  terminalInterval,
  reviewDecisions,
  reviewKinds,
  shiftStates,
  shiftKinds,
  changeKinds,
  bookingStates,
  studentSorts,
  bookFields,
  bookStates,
  bookOrders,
  type BookFilters,
  readerLimit,
  overviewTopics,
  libraryDay,
  taskKinds,
  transferKinds,
  taskOrders,
  problemKinds,
  day,
  terminal,
} from '../../../packages/shared'
import type { Role, User, Task, Booking } from '../../../packages/shared'
import { byId, liftCode, liftStops } from '../../../packages/spatial'
import { db, ensure, exec, insert, notice, one, rows, transaction, world, publicUser } from './db'
import { digest, token, verify } from './security'
import { change, validTarget, requireOpen } from './context'
import type { Context } from './context'
import {
  missedQuery,
  cancelAffected,
  checkIn,
  correct,
  release,
  reserve,
  statistics,
  studentPage,
  studentQuery,
} from './study'
import { lockTerminal, terminalCode } from './terminal'
import {
  overview,
  studyInfo,
  personal,
  personalQueries,
  analytics,
  currentStatistics,
  allTimeStatistics,
} from './views'
import { periodReport, operationRecords, operationQuery } from './operations'
import { measures, origins, type Period, type Breakdown } from '../../../packages/shared/operations'
import { parkLifts, configure, modes, persist } from './simulation'
import type { Publish } from './simulation'
import {
  addCopies,
  borrow,
  getBook,
  giveBack,
  manageCopy,
  movePlan,
  requestBook,
  requireCirculating,
  restock,
  storageContents,
  storageQuery,
  storageLocation,
} from './books'
import { flowStages } from '../../../packages/shared/bookFlow'
import {
  freeShelves,
  orderTitle,
  arrive,
  cancelOrder,
  withdraw,
  flowList,
  flowQuery,
  flowColumns,
} from './bookFlow'
import { searchBooks, catalogueQuery } from './catalogue'
import { createTask, workers } from './dispatch'
import {
  operate,
  reassign,
  reclaim,
  reclaimable,
  relevant,
  reportIssue,
  supplyData,
  taskList,
  taskQuery,
  undo,
} from './tasks'

export function bearer(req: FastifyRequest) {
  return req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1] ?? ''
}
export async function current(req: FastifyRequest, allowed?: Role[]) {
  const key = bearer(req)
  if (!key && !allowed) return undefined
  const u = key
    ? await one<User>(
        db,
        `SELECT u.id,u.name,u.role,u.skills,u.duty,u.bot FROM ls_session s JOIN ls_user u ON u.id=s.userId WHERE s.id=? AND s.expires>? AND u.bot=0`,
        [digest(key), Date.now()],
      )
    : undefined
  ensure(u, '请重新登录', 401)
  ensure(!allowed || allowed.includes(u.role), '没有访问权限', 403)
  return u
}
const str = (length = 48) => T.String({ minLength: 1, maxLength: length, pattern: '\\S' })
const num = (min = 1, max = 1000) => T.Integer({ minimum: min, maximum: max })
const opt = T.Optional
const obj = T.Object
const choice = (values: string[]) => T.Unsafe<string>({ type: 'string', enum: values })
const format = opt(choice(['csv']))
const id = str(),
  target = str(),
  version = num(0, 1e9),
  bodyId = obj({ id })
const admin: Role[] = ['admin'],
  staff: Role[] = ['staff'],
  student: Role[] = ['student'],
  back: Role[] = ['admin', 'staff']
const rolesAll: Role[] = ['admin', 'staff', 'student']
const limited = { rateLimit: { max: 12, timeWindow: 60000 } }
function query(req: FastifyRequest) {
  const params = req.query as Record<string, string>
  ensure(
    Object.values(params).every((v) => typeof v === 'string' || typeof v === 'number'),
    '无效的查询条件',
    400,
  )
  return params
}
async function bookingCounts(c: import('./db').Conn, now: number) {
  const today = libraryDay(now)
  const counts = await rows<{ offsetDays: number; counted: number; later: number }>(
    c,
    `SELECT FLOOR((b.starts-?)/?) offsetDays,COUNT(*) counted,SUM(b.starts>=?) later
    FROM ls_booking b JOIN ls_user u ON u.id=b.userId
    WHERE u.bot=1 AND b.status='已预约' AND b.ends>? GROUP BY offsetDays`,
    [today, day, now + 15 * 60000, now],
  )
  const days = Array.from({ length: 7 }, (_, i) => ({
    at: today + (i + 1) * day,
    count: counts.find((d) => Number(d.offsetDays) === i + 1)?.counted ?? 0,
  }))
  return {
    total: counts.reduce((s, d) => s + d.counted, 0),
    later: Number(counts.find((d) => Number(d.offsetDays) === 0)?.later ?? 0),
    future: days.reduce((s, d) => s + d.count, 0),
    days,
  }
}
export function register(app: FastifyInstance, publish: Publish) {
  app.get('/api/health', async () => {
    const w = await world(db)
    return { ok: true, version: '1.0.0', revision: w.revision }
  })
  app.post(
    '/api/login',
    { schema: { body: obj({ id: str(40), password: str(128) }) }, config: limited },
    async (req) => {
      const { id, password } = req.body as { id: string; password: string }
      const u = await one<User & { passhash: string }>(
        db,
        'SELECT ' + publicUser + ',passhash FROM ls_user WHERE id=? AND bot=0',
        [id],
      )
      ensure(u && (await verify(password, u.passhash)), '账号或密码错误', 401)
      const { passhash, ...user } = u
      const key = token()
      await insert(db, 'session', { id: digest(key), userId: u.id, expires: Date.now() + day / 2 })
      return { token: key, user }
    },
  )
  app.post('/api/logout', async (req) => {
    await exec(db, 'DELETE FROM ls_session WHERE id=?', [digest(bearer(req))])
    return { ok: true }
  })
  const kioskSessions = new Map<string, number>()
  function revokeTerminal(session: string) {
    lockTerminal(session)
    kioskSessions.delete(session)
  }
  app.post(
    '/api/terminal/unlock',
    { config: limited, schema: { body: obj({ pin: str(64) }) } },
    async (req) => {
      const pin = process.env.KIOSK_PIN
      ensure(
        pin && pin.length >= 6 && pin === (req.body as { pin: string }).pin,
        '公共终端授权码错误或未配置',
        403,
      )
      const key = token()
      if (kioskSessions.size >= 32) revokeTerminal(kioskSessions.keys().next().value!)
      kioskSessions.set(digest(key), Date.now() + day / 2)
      return { token: key }
    },
  )
  app.post('/api/terminal/lock', async (req) => {
    revokeTerminal(digest(bearer(req)))
    return { ok: true }
  })
  app.get('/api/terminal/settings', async (req) => {
    await current(req, admin)
    const { policy } = await world(db)
    return { seconds: policy.terminalSeconds ?? terminalInterval.default }
  })
  app.get(
    '/api/terminal/code',
    { config: { rateLimit: { max: 60, timeWindow: 60000 } } },
    async (req, reply) => {
      const session = digest(bearer(req))
      const expires = kioskSessions.get(session)
      ensure(expires && expires > Date.now(), '请先授权公共终端', 403)
      const w = await world(db)
      const { effects } = await import('../../../packages/algorithms')
      const { availability } = await import('./context')
      ensure(!effects(terminal, await availability(db, w)).blocked, '签到终端暂停服务')
      reply.header('Cache-Control', 'no-store')
      ensure(kioskSessions.has(session) && expires > Date.now(), '请先授权公共终端', 403)
      return terminalCode(session, expires, Date.now(), w.policy.terminalSeconds)
    },
  )
  app.get(
    '/api/overview',
    {
      schema: {
        querystring: obj({
          topics: opt(str(64)),
          since: opt(num(0, Number.MAX_SAFE_INTEGER)),
          slotSince: opt(num(0, Number.MAX_SAFE_INTEGER)),
          shelfSince: opt(str(64)),
          mine: opt(choice(['1'])),
        }),
      },
    },
    async (req) => {
      const user = await current(req)
      const q = query(req)
      const names = q.topics?.split(',')
      const topics = names ? overviewTopics.filter((t) => names.includes(t)) : overviewTopics
      ensure(!names || topics.length === new Set(names).size, '未知的概览数据类型', 400)
      const read = async (c: import('./db').Conn) =>
        overview(
          c,
          await world(c),
          user,
          topics,
          q.since === undefined ? undefined : Number(q.since),
          q.slotSince === undefined ? undefined : Number(q.slotSince),
          q.shelfSince,
          q.mine === '1',
        )
      // Both topics use only the world row and the anonymous in-memory trips.
      return topics.every((t) => t === 'traffic' || t === 'lifts') ? read(db) : transaction(read)
    },
  )
  // A physical shelf also includes reserved slots and books awaiting removal.
  // Keep these separate from searchable, circulating editions.
  app.get('/api/shelf-contents', { schema: { querystring: obj({ id }) } }, async (req) => {
    const shelf = query(req).id
    const location = byId.get(shelf)
    ensure(location?.kind === 'shelf' && !location.private, '请选择公开书架', 400)
    const staffView = (await current(req))?.role === 'admin'
    const items = await rows<{
      restriction: string | null
      title: string
      author: string
      isbn: string
    }>(
      db,
      `SELECT b.id,b.title,b.author,b.isbn,b.shelf,b.tier,b.span,b.allocated,
        COUNT(c.id) available,f.stage restriction FROM ls_book b
        LEFT JOIN ls_book_flow f ON f.lockedBook=b.id
        LEFT JOIN ls_copy c ON c.bookId=b.id AND c.status='公开在架'
        WHERE b.shelf=? GROUP BY b.id,f.stage ORDER BY b.tier,b.title,b.id`,
      [shelf],
    )
    if (!staffView)
      for (const r of items)
        if (r.restriction) {
          r.title = r.restriction === '待下架' ? '撤藏处理中' : '预留架位'
          r.author = r.isbn = ''
        }
    return { items }
  })
  app.get(
    '/api/shelf-choices',
    { schema: { querystring: obj({ quantity: num(1, 72) }) } },
    async (req) => {
      await current(req, admin)
      return transaction(async (c) => freeShelves(c, Number(query(req).quantity), await world(c)))
    },
  )
  app.get(
    '/api/book-flows',
    {
      schema: {
        querystring: obj({
          q: opt(T.String({ maxLength: 160 })),
          stage: opt(choice([...flowStages])),
          page: opt(num(1, 100000)),
          format,
        }),
      },
    },
    async (req, reply) => {
      await current(req, admin)
      const { q, stage, page, format } = query(req)
      const selection = flowQuery(q, stage)
      if (format === 'csv') return streamCsv(reply, selection, flowColumns)
      return transaction((c) => flowList(c, selection, Number(page || 1)))
    },
  )
  app.get(
    '/api/books',
    {
      schema: {
        querystring: obj({
          format,
          q: opt(T.String({ maxLength: 160 })),
          field: opt(choice(Object.keys(bookFields))),
          match: opt(choice(['exact', 'contains'])),
          state: opt(choice(Object.keys(bookStates))),
          sort: opt(choice(Object.keys(bookOrders))),
          author: opt(str(80)),
          publisher: opt(str(100)),
          titleWords: opt(str(160)),
          yearFrom: opt(num(1000, 9999)),
          yearTo: opt(num(1000, 9999)),
          category: opt(str(60)),
          floor: opt(choice(['internal', 'F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08'])),
          title: opt(str(160)),
          group: opt(choice(['title', 'edition'])),
          facets: opt(choice(['1'])),
          shelf: opt(id),
          page: opt(num(1, 10000)),
          id: opt(id),
        }),
      },
    },
    async (req, reply) => {
      const { q, shelf, page, id, format, ...filters } = query(req)
      if (format === 'csv') {
        await current(req, admin)
        return streamCsv(
          reply,
          await catalogueQuery(db, q, shelf, null, id, filters as BookFilters),
          bookColumns,
        )
      }
      return transaction((c) => searchBooks(c, q, shelf, Number(page || 1), id, filters as BookFilters))
    },
  )
  app.get(
    '/api/me',
    {
      schema: {
        querystring: obj({
          format,
          tab: opt(choice(Object.keys(personalQueries))),
          view: opt(choice(['study'])),
        }),
      },
    },
    async (req, reply) => {
      const u = (await current(req, student))!
      const { format, tab } = query(req)
      if (format === 'csv') {
        ensure(tab, '请选择记录类型', 400)
        const sql = { sql: personalQueries[tab as keyof typeof personalQueries], args: [u.id] }
        switch (tab) {
          case 'bookings':
            return streamCsv(reply, sql, bookingColumns)
          case 'loans':
            return streamCsv(reply, sql, personalLoanColumns)
          case 'issues':
            return streamCsv(reply, sql, issueColumns)
          case 'holds':
            return streamCsv(reply, sql, holdColumns)
        }
      }
      if (query(req).view === 'study') return studyInfo(db, u.id)
      return personal(db, await world(db), u.id)
    },
  )
  app.get('/api/related', { schema: { querystring: obj({ target }) } }, async (req) => {
    const user = (await current(req, rolesAll))!
    return transaction((c) => relevant({ c, user }, query(req).target))
  })
  app.get(
    '/api/tasks',
    {
      schema: {
        querystring: obj({
          format,
          q: opt(T.String({ maxLength: 120 })),
          focus: opt(id),
          state: opt(str(16)),
          source: opt(choice(['sim', 'human'])),
          kind: opt(choice(taskKinds)),
          order: opt(choice(Object.keys(taskOrders))),
          from: opt(num(0, 8640000000000000)),
          until: opt(num(1, 8640000000000000)),
          page: opt(num(1, 100000)),
          view: opt(choice(['team', 'tasks', 'supplies'])),
        }),
      },
    },
    async (req, reply) => {
      const u = (await current(req, back))!,
        q = query(req)
      const assignee = u.role === 'staff' ? u.id : undefined
      const filters = {
        ...q,
        from: q.from == null ? undefined : Number(q.from),
        until: q.until == null ? undefined : Number(q.until),
        page: q.page ? Number(q.page) : undefined,
      }
      if (q.format === 'csv') {
        ensure(!q.view || q.view === 'tasks', '请选择任务视图', 400)
        return streamCsv(reply, taskQuery(assignee, filters), taskColumns)
      }
      return transaction(async (c) => {
        if (q.view === 'supplies') return supplyData(c, assignee)
        const people = (await workers(c)).map((w) =>
          !assignee || w.id === assignee
            ? w
            : {
                ...w,
                shiftId: undefined,
                isLate: undefined,
                started: null,
                planned: null,
                untilAt: null,
                startMinute: undefined,
                independent: undefined,
                endMinute: undefined,
              },
        )
        if (q.view === 'team') return { workers: people }
        const list = await taskList(c, assignee, filters)
        const stock = await supplyData(c, assignee, [
          ...list.tasks.map((t) => t.id),
          ...(list.focused ? [list.focused.id] : []),
        ])
        return { workers: people, ...stock, ...list }
      })
    },
  )
  app.get('/api/ledger/vendors', async (req) => {
    await current(req, admin)
    return (
      await rows<{ supplier: string }>(
        db,
        'SELECT name AS supplier FROM ls_supplier ORDER BY lastReceived DESC,id DESC LIMIT 80',
      )
    ).map((r) => r.supplier)
  })
  const view = choice([...ledgerViews])
  app.get(
    '/api/ledger',
    {
      schema: {
        querystring: obj({
          view,
          format,
          q: opt(str(120)),
          category: opt(str(60)),
          state: opt(str(24)),
          source: opt(choice(['sim', 'human'])),
          from: opt(num(0, 9e12)),
          until: opt(num(1, 9e12)),
          clock: opt(choice(['processed', 'returned', 'purchased'])),
          order: opt(choice(['early', 'late'])),
          page: opt(num(1, 1000000)),
          supplierId: opt(num(1, 4294967295)),
          supplyId: opt(id),
          bookId: opt(id),
          copyId: opt(id),
          receiptId: opt(id),
          claimId: opt(id),
          id: opt(id),
          type: opt(choice(['supply', 'book'])),
        }),
      },
    },
    async (req, reply) => {
      const u = (await current(req, back))!
      const params = req.query as LedgerQuery
      if (query(req).format === 'csv')
        return streamCsv(reply, ledgerQuery(u, params), ledgerColumns[params.view])
      return transaction((c) => ledger(c, u, params))
    },
  )
  app.get('/api/ledger/detail', { schema: { querystring: obj({ view, id }) } }, async (req) => {
    const u = (await current(req, back))!,
      q = query(req)
    return transaction((c) => traceDetail(c, u, q.view as LedgerView, q.id))
  })
  app.get('/api/details', { schema: { querystring: obj({ id, format }) } }, async (req, reply) => {
    const u = (await current(req, back))!,
      { id } = query(req)
    const t = await one<Task>(db, 'SELECT * FROM ls_task WHERE id=?', [id])
    ensure(t && (u.role === 'admin' || t.assignee === u.id), '没有权限', 403)
    const historySql =
      "SELECT h.actor,u.name actorName,h.action,h.created,h.version,h.undone, h.snapshot->>'$.handoff' AS handoff FROM ls_history h JOIN ls_user u ON u.id=h.actor WHERE h.taskId=? ORDER BY h.version DESC"
    if (query(req).format === 'csv')
      return streamCsv(reply, { sql: historySql, args: [id] }, taskHistoryColumns(t))
    return {
      flow: t.bookId
        ? await one(db, 'SELECT stage,depot,shelf FROM ls_book_flow WHERE taskId=?', [id])
        : undefined,
      shipments: await rows(
        db,
        'SELECT location,COUNT(*) qty FROM ls_copy WHERE shelvingTask=? GROUP BY location',
        [id],
      ),
      history: await rows(db, historySql + ' LIMIT 100', [id]),
      photos: await rows(db, 'SELECT id,created FROM ls_photo WHERE taskId=? ORDER BY created', [id]),
    }
  })
  app.get('/api/control', async (req) => {
    await current(req, admin)
    return transaction(async (c) => ({
      world: await world(c),
      reclaimable: (await reclaimable(c)).length,
      planned: await bookingCounts(c, Date.now()),
      occupied: (
        await one<{ n: number }>(
          c,
          "SELECT COUNT(*) n FROM ls_booking WHERE status='已签到' AND starts<=? AND ends>? AND target LIKE '%-T%-S%'",
          [Date.now(), Date.now()],
        )
      ).n,
    }))
  })
  const periodFields = {
    from: num(0, Number.MAX_SAFE_INTEGER),
    until: num(0, Number.MAX_SAFE_INTEGER),
    source: choice([...origins]),
  }
  app.get('/api/analytics', { schema: { querystring: obj(periodFields) } }, async (req) => {
    await current(req, admin)
    return transaction((c) => periodReport(c, req.query as Period))
  })
  app.get(
    '/api/analytics/records',
    {
      schema: {
        querystring: obj({
          ...periodFields,
          format,
          through: num(0, Number.MAX_SAFE_INTEGER),
          page: num(1, 1000000),
          metric: choice([...measures]),
          status: opt(choice([...bookingStates])),
          date: opt(num(0, Number.MAX_SAFE_INTEGER)),
          hour: opt(num(0, 23)),
          kind: opt(str(30)),
          book: opt(str(40)),
          category: opt(str(60)),
        }),
      },
    },
    async (req, reply) => {
      await current(req, admin)
      const filters = req.query as Period & Breakdown & { through: number; page: number }
      if (query(req).format === 'csv')
        return streamCsv(reply, operationQuery(filters), operationColumns(filters.metric))
      return operationRecords(db, filters)
    },
  )
  app.get('/api/admin', async (req) => {
    await current(req, admin)
    return transaction(async (c) => {
      const w = await world(c)
      const at = Date.now()
      const view = query(req).view
      if (view === 'snapshot') return { at, stats: await currentStatistics(c, w, at) }
      if (view === 'totals')
        return { at, stats: await allTimeStatistics(c), events: w.simulation.events }
      return { world: w, stats: await analytics(c, w, at) }
    })
  })
  app.get(
    '/api/students',
    {
      schema: {
        querystring: obj({
          format,
          q: opt(T.String({ maxLength: 100 })),
          restricted: opt(choice(['1'])),
          sort: opt(choice([...studentSorts])),
          order: opt(choice(['asc', 'desc'])),
          page: opt(num(1, 1000000)),
        }),
      },
    },
    async (req, reply) => {
      await current(req, admin)
      const { q, restricted, sort, order, page, format } = query(req)
      const filters = { q, restricted: restricted === '1', sort, order }
      if (format === 'csv') {
        const { policy } = await world(db)
        const now = Date.now()
        return streamCsv(reply, studentQuery(policy, filters, now), studentColumns(now))
      }
      if (!page && !q && !restricted && !sort)
        return { students: await statistics(db, (await world(db)).policy) }
      return transaction(async (c) =>
        studentPage(c, (await world(c)).policy, {
          ...filters,
          page: Number(page ?? 1),
        }),
      )
    },
  )
  app.get(
    '/api/students/missed',
    {
      schema: {
        querystring: obj({ format, q: opt(T.String({ maxLength: 100 })), page: opt(num(1, 1000000)) }),
      },
    },
    async (req, reply) => {
      await current(req, admin)
      const { q, page, format } = query(req)
      const select = missedQuery(q ?? '')
      if (format === 'csv')
        return streamCsv<Booking & { studentName: string }>(reply, select, {
          ...bookingColumns,
          学生: (b) => b.studentName,
        })
      return transaction(async (c) => {
        const { total } = await one<{ total: number }>(
          c,
          'SELECT COUNT(*) total' + select.from,
          select.args,
        )
        const items = await rows(c, select.sql + ' LIMIT 10 OFFSET ?', [
          ...select.args,
          (Number(page ?? 1) - 1) * 10,
        ])
        return { items, total }
      })
    },
  )
  app.get(
    '/api/storage',
    {
      schema: {
        querystring: obj({ id, format, q: opt(T.String({ maxLength: 80 })), page: opt(num(1, 10000)) }),
      },
    },
    async (req, reply) => {
      const { id, q, page, format } = query(req)
      await current(req, format === 'csv' ? admin : back)
      if (format === 'csv')
        return streamCsv<{
          id: string
          title: string
          qty: number
          available: number
          restriction?: string
        }>(reply, storageQuery(id, q ?? ''), {
          内部书架: () => id,
          馆藏编号: (r) => r.id,
          书名: (r) => r.title,
          在库册数: (r) => r.qty,
          可取册数: (r) => r.available,
          流转限制: (r) => r.restriction,
        })
      return transaction((c) => storageContents(c, id, q ?? '', Number(page || 1)))
    },
  )
  app.get('/api/copies', { schema: { querystring: obj({ id, format }) } }, async (req, reply) => {
    await current(req, admin)
    const { id, format } = query(req)
    const sql = 'SELECT * FROM ls_copy WHERE bookId=? ORDER BY id'
    if (format === 'csv') return streamCsv(reply, { sql, args: [id] }, copyColumns)
    return rows(db, sql + ' LIMIT 500', [id])
  })
  // A same-key retry within the validity window can reconstruct its ticket
  // without putting a live credential in the durable action receipt.
  const ticketKey = randomBytes(32)
  const ticketFor = (user: string, requestId: string) =>
    createHmac('sha256', ticketKey)
      .update(JSON.stringify([user, requestId]))
      .digest('base64url')
  function mutation<S extends TSchema>(
    name: string,
    allowed: Role[],
    schema: S,
    fn: (ctx: Context, input: Static<S>, requestId: string) => Promise<unknown>,
  ) {
    app.post(
      '/api/' + name,
      { schema: { body: schema }, config: name === 'check-in' ? limited : undefined },
      async (req) => {
        const user = (await current(req, allowed))!
        const requestId = req.headers['idempotency-key']
        ensure(typeof requestId === 'string' && /^[\w-]{12,48}$/.test(requestId), '需要操作标识', 400)
        const payload = digest(name + JSON.stringify(req.body))
        const result = await transaction(async (c) => {
          // All domain writers, including simulation and expiry, acquire this row first.
          // One library and one short transaction per action, consistent lock order.
          const w = await world(c, true)
          const previous = await one<{ payload: string; result: unknown }>(
            c,
            'SELECT payload,result FROM ls_action WHERE userId=? AND requestId=?',
            [user.id, requestId],
          )
          if (previous) {
            ensure(previous.payload === payload, '重复的操作标识')
            if (name === 'machine-pass') {
              const code = ticketFor(user.id, requestId)
              ensure(
                await one(
                  c,
                  'SELECT 1 FROM ls_machine_pass WHERE codeHash=? AND userId=? AND expires>?',
                  [digest(code), user.id, Date.now()],
                ),
                '身份码已失效，请重新出示',
              )
              return { data: { code } }
            }
            return { data: previous.result }
          }
          const wasRunning = w.simulation.running
          const ctx: Context = { c, w, user, now: Date.now(), topics: new Set() }
          if (name !== 'punch' && !user.bot && user.role !== 'student') await endDueShifts(ctx)
          const data = (await fn(ctx, req.body as Static<S>, requestId)) ?? { ok: true }
          await persist(ctx)
          await insert(c, 'action', {
            userId: user.id,
            requestId,
            payload,
            result: JSON.stringify(name === 'machine-pass' ? { issued: true } : data),
            created: ctx.now,
          })
          return {
            data,
            topics: [...ctx.topics],
            revision: w.revision,
            clearMotion: ctx.topics.has('traffic'),
            keepTrips: name === 'simulation' && wasRunning && w.simulation.running,
          }
        })
        if (result.topics?.length && result.clearMotion) resetVisits(!!result.keepTrips)
        if (result.topics?.length) publish(result.topics, result.revision!)
        return result.data
      },
    )
  }
  mutation(
    'reserve',
    student,
    obj({
      target,
      starts: num(1, 9e12),
      ends: num(1, 9e12),
      people: num(1, 12),
      needPower: opt(T.Boolean()),
    }),
    (c, b) => reserve(c, b.target, b.starts, b.ends, b.people, b.needPower),
  )
  mutation('release', student, bodyId, (c, b) => release(c, b.id))
  mutation('check-in', student, obj({ id, code: str(8) }), (c, b) => checkIn(c, b.id, b.code))
  const cents = num(0, 100000000)
  const optionalText = (length: number) => opt(T.String({ maxLength: length }))
  const purchase = obj({
    buyer: optionalText(60),
    purchasedOn: opt(num(0, 9e12)),
    supplier: str(100),
    batchNo: str(64),
    unitCents: cents,
    referenceNo: optionalText(80),
    note: optionalText(400),
  })
  mutation('report-loss', ['admin', 'student'], obj({ id, note: str(400) }), (ctx, b) =>
    reportLoss(ctx, b.id, b.note),
  )
  mutation(
    'resolve-loss',
    admin,
    obj({
      id,
      version,
      action: choice(lossActions),
      note: str(400),
      referenceNo: optionalText(80),
      compensation: opt(cents),
      fine: opt(cents),
    }),
    (ctx, b) => resolveLoss(ctx, b, () => storageLocation(ctx.c)),
  )
  mutation('borrow', student, obj({ id, copyId: opt(id) }), (c, b) => borrow(c, b.id, b.copyId))
  // A short-lived opaque code is scoped to a single reader, action and book/loan.
  // No account or session credential is encoded into the picture.
  mutation(
    'machine-pass',
    student,
    obj({ id, operation: choice(['borrow', 'return']) }),
    async (ctx, b, requestId) => {
      await requireOpen(ctx, 'F01-K02')
      if (b.operation === 'return')
        ensure(
          await one(ctx.c, 'SELECT id FROM ls_loan WHERE id=? AND userId=? AND activeCopy IS NOT NULL', [
            b.id,
            ctx.user.id,
          ]),
          '该借阅已归还或不属于你',
        )
      else {
        await requireCirculating(ctx.c, b.id)
        ensure((await getBook(ctx.c, b.id)).available > 0, '暂无可借副本')
      }
      const code = ticketFor(ctx.user.id, requestId)
      await insert(ctx.c, 'machine_pass', {
        codeHash: digest(code),
        userId: ctx.user.id,
        operation: b.operation,
        target: b.id,
        expires: ctx.now + 60000,
      })
      return { code }
    },
  )
  mutation('machine-read', student, obj({ code: str(64) }), async (ctx, b) => {
    const hash = digest(b.code)
    const pass = await one<{ operation: string; target: string }>(
      ctx.c,
      'SELECT operation,target FROM ls_machine_pass WHERE codeHash=? AND userId=? AND expires>? FOR UPDATE',
      [hash, ctx.user.id, ctx.now],
    )
    ensure(pass, '身份码已失效，请重新出示')
    await requireOpen(ctx, 'F01-K02')
    await exec(ctx.c, 'DELETE FROM ls_machine_pass WHERE codeHash=?', [hash])
    return pass.operation === 'return' ? giveBack(ctx, pass.target) : borrow(ctx, pass.target)
  })
  mutation('return', student, bodyId, (c, b) => giveBack(c, b.id))
  mutation('request-book', student, bodyId, (c, b) => requestBook(c, b.id))
  mutation('restock', admin, obj({ id, amount: num(1, 72) }), async (c, b) => ({
    id: await restock(c, await getBook(c.c, b.id), b.amount),
  }))
  mutation(
    'allocate',
    admin,
    obj({ id, amount: num(1, 72), shelf: opt(id), tier: opt(num(1, 6)) }),
    (c, b) => movePlan(c, b.id, b.amount, b.shelf, b.tier),
  )
  mutation(
    'intake',
    admin,
    obj({
      title: str(160),
      author: str(80),
      publisher: str(100),
      publishedYear: opt(num(1000, 9999)),
      summary: str(500),
      category: str(60),
      isbn: str(60),
      shelf: id,
      tier: num(1, 6),
      quantity: num(1, 72),
    }),
    (c, b) => orderTitle(c, b),
  )
  mutation('confirm-arrival', admin, obj({ id, quantity: num(1, 72), purchase }), (c, b) =>
    arrive(c, b.id, b.quantity, b.purchase),
  )
  mutation('cancel-order', admin, obj({ id, reason: str(300) }), (c, b) =>
    cancelOrder(c, b.id, b.reason),
  )
  mutation('withdraw-book', admin, obj({ id, reason: str(300) }), (c, b) => withdraw(c, b.id, b.reason))
  mutation('copies', admin, obj({ id, amount: num(1, 200), purchase }), (c, b) =>
    addCopies(c, b.id, b.amount, b.purchase),
  )
  mutation('copy', admin, obj({ id, operation: choice(['维修', '注销']), note: str(400) }), (c, b) =>
    manageCopy(c, b.id, b.operation, b.note),
  )
  mutation(
    'issue',
    rolesAll,
    obj({ target, kind: choice(problemKinds), detail: str(450), blocking: opt(T.Boolean()) }),
    (c, b) =>
      reportIssue(c, b.target, b.kind, b.detail, c.user.role === 'admin' ? b.blocking : undefined),
  )
  mutation(
    'task',
    admin,
    obj({
      target,
      kind: choice(taskKinds.filter((k) => !transferKinds.includes(k))),
      priority: num(1, 3),
      planned: num(1, 200),
      detail: str(450),
      weight: num(1, 12),
      assignee: opt(id),
      due: opt(num(1, 9e12)),
    }),
    async (c, b) => ({ id: await createTask(c, b) }),
  )
  mutation(
    'operate',
    staff,
    obj({
      id,
      version,
      action: choice(['接收', '开始', '暂停', '继续', '完成', '申请备品', '申请协助', '申请转派']),
      report: opt(T.String({ maxLength: 1100 })),
      actual: opt(num(0, 5000)),
      resolved: opt(T.Boolean()),
      supplyId: opt(id),
      qty: opt(num(1, 200)),
    }),
    (c, b) => operate(c, b.id, b.version, b.action, b),
  )
  mutation('undo', staff, obj({ id, version }), (c, b) => undo(c, b.id, b.version))
  mutation('assign', admin, obj({ id, version, to: opt(id) }), (c, b) =>
    reassign(c, b.id, b.version, b.to),
  )
  mutation(
    'claim',
    back,
    obj({
      id,
      action: choice(['发放', '归还', '拒绝', '撤回']),
      note: optionalText(400),
      qty: opt(num(1, 200)),
      receiptId: opt(id),
      expectedReturned: opt(num(0, 200)),
      expectedStock: opt(num(0, 2147483647)),
    }),
    (ctx, b) =>
      processClaim(ctx, b.id, b.action, {
        qty: b.qty,
        receiptId: b.receiptId,
        note: b.note,
        expectedReturned: b.expectedReturned,
        expectedStock: b.expectedStock,
      }),
  )
  mutation('supply', admin, obj({ id, qty: num(1, 5000), purchase, requisitionId: opt(id) }), (ctx, b) =>
    receive(ctx, { supplyId: b.id }, b.qty, b.purchase, b.requisitionId),
  )
  mutation('replenish', back, obj({ supplyId: id, qty: num(1, 5000), purpose: str(300) }), (ctx, b) =>
    requestReplenishment(ctx, b.supplyId, b.qty, b.purpose),
  )
  mutation(
    'replenish-decision',
    back,
    obj({
      id,
      action: choice(['批准', '退回', '撤回', '终止']),
      note: optionalText(400),
      qty: opt(num(1, 5000)),
    }),
    (ctx, b) => decideReplenishment(ctx, b),
  )
  app.get(
    '/api/attendance',
    { schema: { querystring: obj({ days: opt(num(1, 31)) }) } },
    async (req) => {
      const u = (await current(req, back))!
      return transaction((c) =>
        attendance(c, Number(query(req).days || 7), u.role === 'staff' ? u.id : undefined),
      )
    },
  )
  mutation(
    'punch',
    staff,
    obj({
      action: choice(['上班', '下班', '加班', '休息', '返岗']),
      minutes: opt(num(15, 240)),
      reviewReason: optionalText(300),
      withoutScan: opt(T.Boolean()),
      shiftId: opt(id),
      scanToken: opt(str(32)),
    }),
    (ctx, b) => punch(ctx, b.action, b),
  )
  mutation(
    'attendance/review',
    admin,
    obj({ shiftId: id, decision: choice([...reviewDecisions]), note: optionalText(300) }),
    reviewClockOut,
  )
  app.get(
    '/api/attendance/history',
    {
      schema: {
        querystring: obj({
          staff: opt(id),
          format,
          q: opt(str(100)),
          post: opt(choice([...workPosts])),
          kind: opt(choice([...new Set([...shiftKinds, ...changeKinds])])),
          state: opt(choice([...shiftStates])),
          reviewKind: opt(choice([...reviewKinds])),
          order: opt(choice(['asc', 'desc'])),
          from: opt(num(0, 8640000000000000)),
          until: opt(num(1, 8640000000000000)),
          page: opt(num(1, 1000000)),
          view: opt(choice(['shifts', 'changes'])),
        }),
      },
    },
    async (req, reply) => {
      const q = query(req),
        changes = q.view === 'changes'
      const u = (await current(req, changes ? admin : back))!
      const filters = {
        changes,
        reviewKind: q.reviewKind,
        q: q.q,
        post: q.post,
        kind: q.kind,
        state: q.state,
        order: q.order,
        page: Number(q.page || 1),
        staff: u.role === 'staff' ? u.id : q.staff,
        from: q.from != null ? Number(q.from) : undefined,
        until: q.until != null ? Number(q.until) : undefined,
      }
      if (q.format === 'csv') {
        const sql = attendanceQuery(filters)
        return changes
          ? streamCsv(reply, sql, changeColumns)
          : streamCsv(reply, sql, shiftColumns(Date.now()))
      }
      return transaction((c) => shiftRecords(c, filters))
    },
  )
  mutation(
    'shift-default',
    admin,
    obj({
      startMinute: num(0, 1438),
      endMinute: num(1, 1439),
      lateGraceMinutes: opt(num(0, 1439)),
      earlyStartMinute: opt(num(0, 1439)),
      requirePunchScan: opt(T.Boolean()),
    }),
    globalSchedule,
  )
  mutation(
    'duty',
    admin,
    obj({
      id,
      startMinute: opt(num(0, 1438)),
      endMinute: num(0, 1439),
      inherit: opt(T.Boolean()),
      workPost: opt(choice([...workPosts])),
      skills: T.Array(choice(['图书', '维修', '巡检', '保洁']), {
        minItems: 1,
        maxItems: 4,
        uniqueItems: true,
      }),
    }),
    (ctx, b) => schedule(ctx, b),
  )
  mutation(
    'terminal/settings',
    admin,
    obj({ seconds: num(terminalInterval.min, terminalInterval.max) }),
    async (ctx, b) => {
      ctx.w.policy.terminalSeconds = b.seconds
      change(ctx, 'terminal')
    },
  )
  mutation(
    'policy',
    admin,
    obj({ period: num(1, 90), warning: num(1, 10), threshold: num(1, 15), banDays: num(1, 30) }),
    async (ctx, b) => {
      ensure(b.warning <= b.threshold, '提醒阈值不能高于限制阈值')
      // Reservation edits must not overwrite a concurrently changed terminal interval.
      const { period, warning, threshold, banDays } = b
      Object.assign(ctx.w.policy, { period, warning, threshold, banDays })
      change(ctx, 'study')
    },
  )
  mutation('correct', admin, obj({ id, reason: str(150) }), (ctx, b) => correct(ctx, b.id, b.reason))
  mutation(
    'utilities',
    admin,
    obj({ target, light: opt(T.Boolean()), power: opt(T.Boolean()) }),
    async (ctx, b) => {
      const id = b.target
      ensure(byId.get(id)?.kind === 'zone', '请选择馆内功能分区', 400)
      ensure(b.light !== undefined || b.power !== undefined, '请指定照明或供电开关状态', 400)
      // Every zone has lighting. A supply switch never creates new socket seats.
      const settings = (ctx.w.utilities ??= {})
      const current = settings[id]
      const light = b.light ?? current?.light ?? true,
        power = b.power ?? current?.power ?? true
      if (light && power) delete settings[id]
      else settings[id] = { light, power }
      change(ctx, 'map')
    },
  )
  mutation('opening', admin, obj({ target, closed: T.Boolean() }), async (ctx, b) => {
    validTarget(b.target)
    const code = liftCode(b.target)
    if (b.closed) {
      await exec(ctx.c, 'INSERT IGNORE INTO ls_closed (target,created) VALUES (?,?)', [
        b.target,
        ctx.now,
      ])
      await cancelAffected(ctx, [b.target], '暂停开放')
    } else
      await exec(ctx.c, 'DELETE FROM ls_closed WHERE target IN (?)', [
        code ? liftStops(code) : [b.target],
      ])
    change(ctx, 'map')
  })
  mutation('notice', admin, obj({ body: str(500) }), async (ctx, b) => {
    await notice(ctx.c, null, b.body)
    change(ctx, 'news')
  })
  mutation(
    'emergency',
    admin,
    obj({
      text: T.String({ maxLength: 350 }),
      blocked: T.Array(id, { maxItems: 60, uniqueItems: true }),
      enabled: T.Boolean(),
    }),
    async (ctx, b) => {
      b.blocked.forEach((t) => validTarget(t))
      ensure(!b.enabled || b.text.trim(), '请填写应急通知')
      ctx.w.emergency = b.enabled ? { text: b.text, blocked: b.blocked } : null
      if (b.enabled) {
        parkLifts(ctx.w, ctx.now)
        change(ctx, 'lifts', 'traffic')
        await cancelAffected(ctx, b.blocked, '应急封闭')
      }
      await notice(ctx.c, null, b.enabled ? '模拟应急 · ' + b.text : '模拟应急状态已解除')
      change(ctx, 'map', 'news')
    },
  )
  mutation('reclaim', admin, obj({}), (ctx) => reclaim(ctx))
  mutation(
    'simulation',
    admin,
    obj({
      running: T.Boolean(),
      movement: opt(T.Boolean()),
      mode: choice(modes),
      speed: num(1, 10),
      population: num(5, readerLimit),
      seed: opt(num(0, 4294967295)),
    }),
    (ctx, b) => configure(ctx, b),
  )
}
