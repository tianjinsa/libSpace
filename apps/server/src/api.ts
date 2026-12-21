import { clearVisits } from './traffic'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Type as T } from '@sinclair/typebox'
import type { TSchema, Static } from '@sinclair/typebox'
import {
  readerLimit,
  overviewTopics,
  taskKinds,
  problemKinds,
  day,
  terminal,
} from '../../../packages/shared'
import type { Role, User, Task } from '../../../packages/shared'
import { liftCode, liftStops } from '../../../packages/spatial'
import { db, ensure, exec, insert, notice, one, rows, transaction, world, publicUser } from './db'
import { digest, token, verify } from './security'
import { change, validTarget } from './context'
import type { Context } from './context'
import { cancelAffected, checkIn, correct, issueCode, release, reserve, statistics } from './study'
import { overview, personal, analytics } from './views'
import { parkLifts, configure, modes, persist } from './simulation'
import type { Publish } from './simulation'
import {
  addCopies,
  borrow,
  getBook,
  giveBack,
  intake,
  manageCopy,
  movePlan,
  requestBook,
  restock,
  searchBooks,
  storageContents,
} from './books'
import { createTask, workers, assignPending } from './dispatch'
import {
  adjustSupply,
  operate,
  processClaim,
  reassign,
  reclaim,
  reclaimable,
  relevant,
  reportIssue,
  supplyData,
  taskList,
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
      if (kioskSessions.size >= 32) kioskSessions.delete(kioskSessions.keys().next().value!)
      kioskSessions.set(digest(key), Date.now() + day / 2)
      return { token: key }
    },
  )
  app.post('/api/terminal/lock', async (req) => {
    kioskSessions.delete(digest(bearer(req)))
    return { ok: true }
  })
  app.get(
    '/api/terminal/code',
    { config: { rateLimit: { max: 20, timeWindow: 60000 } } },
    async (req, reply) => {
      ensure((kioskSessions.get(digest(bearer(req))) ?? 0) > Date.now(), '请先授权公共终端', 403)
      const w = await world(db)
      const { effects } = await import('../../../packages/algorithms')
      const { availability } = await import('./context')
      ensure(!effects(terminal, await availability(db, w)).blocked, '签到终端暂停服务')
      reply.header('Cache-Control', 'no-store')
      return issueCode()
    },
  )
  app.get('/api/overview', { schema: { querystring: obj({ topics: opt(str(64)) }) } }, async (req) => {
    const user = await current(req)
    const names = query(req).topics?.split(',')
    const topics = names ? overviewTopics.filter((t) => names.includes(t)) : overviewTopics
    ensure(!names || topics.length === new Set(names).size, '未知的概览数据类型', 400)
    return transaction(async (c) => overview(c, await world(c), user, topics))
  })
  app.get(
    '/api/books',
    {
      schema: {
        querystring: obj({
          q: opt(T.String({ maxLength: 80 })),
          shelf: opt(id),
          page: opt(num(1, 10000)),
          id: opt(id),
        }),
      },
    },
    async (req) => {
      const { q, shelf, page, id } = query(req)
      return searchBooks(db, q, shelf, Number(page || 1), id)
    },
  )
  app.get('/api/me', async (req) => {
    const u = (await current(req, student))!
    return personal(db, await world(db), u.id)
  })
  app.get('/api/related', { schema: { querystring: obj({ target }) } }, async (req) => {
    const user = (await current(req, rolesAll))!
    return transaction((c) => relevant({ c, user }, query(req).target))
  })
  app.get(
    '/api/tasks',
    {
      schema: {
        querystring: obj({
          q: opt(T.String({ maxLength: 120 })),
          focus: opt(id),
          state: opt(str(16)),
          source: opt(choice(['sim', 'human'])),
          page: opt(num(1, 100000)),
          view: opt(choice(['team', 'tasks', 'supplies'])),
        }),
      },
    },
    async (req) => {
      const u = (await current(req, back))!,
        q = query(req)
      const assignee = u.role === 'staff' ? u.id : undefined
      return transaction(async (c) => {
        const people = await workers(c)
        if (q.view === 'team') return { workers: people }
        const stock = await supplyData(c, assignee)
        if (q.view === 'supplies') return { workers: people, ...stock }
        const list = await taskList(c, assignee, { ...q, page: q.page ? Number(q.page) : undefined })
        return { workers: people, ...stock, ...list }
      })
    },
  )
  app.get('/api/details', { schema: { querystring: bodyId } }, async (req) => {
    const u = (await current(req, back))!,
      { id } = query(req)
    const t = await one<Task>(db, 'SELECT * FROM ls_task WHERE id=?', [id])
    ensure(t && (u.role === 'admin' || t.assignee === u.id), '没有权限', 403)
    return {
      shipments: await rows(
        db,
        'SELECT location,COUNT(*) qty FROM ls_copy WHERE shelvingTask=? GROUP BY location',
        [id],
      ),
      history: await rows(
        db,
        "SELECT actor,action,created,version,undone, snapshot->>'$.handoff' AS handoff FROM ls_history WHERE taskId=? ORDER BY version DESC LIMIT 100",
        [id],
      ),
      photos: await rows(db, 'SELECT id,created FROM ls_photo WHERE taskId=? ORDER BY created', [id]),
    }
  })
  app.get('/api/control', async (req) => {
    await current(req, admin)
    return transaction(async (c) => ({
      world: await world(c),
      reclaimable: (await reclaimable(c)).length,
      occupied: (
        await one<{ n: number }>(
          c,
          "SELECT COUNT(*) n FROM ls_booking WHERE status='已签到' AND starts<=? AND ends>? AND target LIKE '%-T%-S%'",
          [Date.now(), Date.now()],
        )
      ).n,
    }))
  })
  app.get('/api/admin', async (req) => {
    await current(req, admin)
    return transaction(async (c) => {
      const w = await world(c)
      return { world: w, stats: await analytics(c, w) }
    })
  })
  app.get('/api/students', async (req) => {
    await current(req, admin)
    return {
      students: await statistics(db, (await world(db)).policy),
      missed: await rows(
        db,
        "SELECT * FROM ls_booking WHERE status='未到' ORDER BY starts DESC LIMIT 300",
      ),
    }
  })
  app.get(
    '/api/storage',
    {
      schema: {
        querystring: obj({ id, q: opt(T.String({ maxLength: 80 })), page: opt(num(1, 10000)) }),
      },
    },
    async (req) => {
      await current(req, back)
      const { id, q, page } = query(req)
      return transaction((c) => storageContents(c, id, q ?? '', Number(page || 1)))
    },
  )
  app.get('/api/copies', { schema: { querystring: bodyId } }, async (req) => {
    await current(req, admin)
    return rows(db, 'SELECT * FROM ls_copy WHERE bookId=? ORDER BY id LIMIT 500', [query(req).id])
  })
  function mutation<S extends TSchema>(
    name: string,
    allowed: Role[],
    schema: S,
    fn: (ctx: Context, input: Static<S>) => Promise<unknown>,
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
            return { data: previous.result }
          }
          const ctx: Context = { c, w, user, now: Date.now(), topics: new Set() }
          const data = (await fn(ctx, req.body as Static<S>)) ?? { ok: true }
          await persist(ctx)
          await insert(c, 'action', {
            userId: user.id,
            requestId,
            payload,
            result: JSON.stringify(data),
            created: ctx.now,
          })
          return { data, topics: [...ctx.topics], revision: w.revision }
        })
        if (
          result.topics?.length &&
          (name === 'emergency' ||
            (name === 'simulation' && !(req.body as { running: boolean }).running))
        )
          clearVisits()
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
  mutation('borrow', student, obj({ id, copyId: opt(id) }), (c, b) => borrow(c, b.id, b.copyId))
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
      summary: str(500),
      category: str(60),
      isbn: str(60),
      quantity: num(1, 200),
      allocated: num(0, 72),
    }),
    (c, b) => intake(c, b),
  )
  mutation('copies', admin, obj({ id, amount: num(1, 200) }), (c, b) => addCopies(c, b.id, b.amount))
  mutation('copy', admin, obj({ id, operation: choice(['维修', '注销']) }), (c, b) =>
    manageCopy(c, b.id, b.operation),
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
      kind: choice(taskKinds.filter((k) => !['上架', '补货', '取书', '迁移', '图书修复'].includes(k))),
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
  mutation('claim', back, obj({ id, action: choice(['发放', '归还', '拒绝']) }), (c, b) =>
    processClaim(c, b.id, b.action),
  )
  mutation('supply', admin, obj({ id, qty: num(1, 5000) }), (c, b) =>
    adjustSupply(c, b.id, b.qty, '入库'),
  )
  mutation(
    'duty',
    back,
    obj({
      id,
      duty: choice(['空闲', '工作中', '休息', '下班']),
      skills: opt(
        T.Array(choice(['图书', '维修', '巡检', '保洁']), {
          minItems: 1,
          maxItems: 4,
          uniqueItems: true,
        }),
      ),
    }),
    async (ctx, b) => {
      ensure(ctx.user.role === 'admin' || (ctx.user.id === b.id && !b.skills), '无权限调整', 403)
      ensure(
        await exec(ctx.c, "UPDATE ls_user SET ? WHERE id=? AND role='staff' AND bot=0", [
          { duty: b.duty, ...(b.skills ? { skills: b.skills.join(',') } : {}) },
          b.id,
        ]),
        '人员不存在',
      )
      await assignPending(ctx)
      change(ctx, 'staff')
    },
  )
  mutation(
    'policy',
    admin,
    obj({ period: num(1, 90), warning: num(1, 10), threshold: num(1, 15), banDays: num(1, 30) }),
    async (ctx, b) => {
      ensure(b.warning <= b.threshold, '提醒阈值不能高于限制阈值')
      ctx.w.policy = b
      change(ctx, 'study')
    },
  )
  mutation('correct', admin, obj({ id, reason: str(150) }), (ctx, b) => correct(ctx, b.id, b.reason))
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
      mode: choice(modes),
      speed: num(1, 10),
      population: num(5, readerLimit),
      seed: opt(num(0, 4294967295)),
    }),
    (ctx, b) => configure(ctx, b),
  )
}
