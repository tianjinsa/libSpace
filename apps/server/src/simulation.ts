import { endDueShifts, refreshDuties } from './attendance'
import { admitReaders } from './admissions'
import { commitVisits, visit } from './traffic'
import {
  liftPose,
  unloadTime,
  levelOf,
  liftDoorTime,
  liftSettleTime,
  day,
  minute,
  liftCodes,
  bookingStep,
  bookingBounds,
  readerPresets,
} from '../../../packages/shared'
import type { User, Loan, Task, World } from '../../../packages/shared'
import { effects } from '../../../packages/algorithms'
import { resources, pad, floors } from '../../../packages/spatial'
import { transaction, world, exec, rows, one, Problem } from './db'
import { availability, change } from './context'
import type { Context, Topic } from './context'
import { expire, reserve } from './study'
import { borrow, giveBack } from './books'
import { reportIssue, operate, processClaim } from './tasks'
import { assignPending } from './dispatch'

export const modes = ['普通工作日', '考试周', '高借阅需求', '集中维修']
const system: User = { id: 'admin', name: '系统', role: 'admin', duty: '空闲', bot: 0, skills: '' }
function bot(id: string, staff = false): User {
  return {
    id,
    name: id,
    role: staff ? 'staff' : 'student',
    duty: '空闲',
    bot: 1,
    skills: staff ? '图书,维修,巡检,保洁' : '',
  }
}
const rooms = resources.filter((p) => p.kind === 'room')
const seats = resources.filter((p) => p.kind === 'seat')
const supplyParts: Record<string, string> = {
  供电: 'S02',
  照明: 'S03',
  网络: 'S04',
  家具: 'S01',
  多媒体: 'S05',
}
async function work(ctx: Context, task: Task, random: () => number) {
  const worker = { ...ctx, user: bot(task.assignee!, true) }
  if (task.status === '等待备品') {
    const r = await one<{ id: string; enough: number }>(
      ctx.c,
      `SELECT a.id, (s.qty>=a.qty) enough FROM ls_claim a JOIN ls_supply s ON s.id=a.supplyId
    WHERE a.taskId=? AND a.status='待处理'`,
      [task.id],
    )
    if (r) await processClaim(ctx, r.id, r.enough ? '发放' : '拒绝')
    return
  }
  const part = supplyParts[task.detail.split(' · ')[0]]
  const action =
    task.status === '待接收'
      ? '接收'
      : task.status === '待执行'
        ? '开始'
        : task.status === '已暂停'
          ? '继续'
          : task.kind === '维修' && part && task.version <= 4 && random() < 0.24
            ? '申请备品'
            : '完成'
  if (action === '完成') {
    await exec(ctx.c, 'SAVEPOINT before_completion')
    try {
      let result = {}
      if (task.kind === '补货') {
        const room = await one<{ n: number }>(
          ctx.c,
          `SELECT LEAST(SUM(c.shelvingTask=?),b.allocated-SUM(c.status IN ('公开在架','待上架'))) n
       FROM ls_copy c JOIN ls_book b ON b.id=c.bookId WHERE b.id=? GROUP BY b.id`,
          [task.id, task.bookId],
        )
        if (room?.n < task.planned)
          result = { actual: Math.max(0, room.n), report: '已扣除近期归还副本的上架空间' }
      }
      await operate(worker, task.id, task.version, action, result)
      const s = ctx.w.simulation
      s.completed = (s.completed ?? 0) + 1
    } catch (e) {
      if (!(e instanceof Problem)) throw e
      await exec(ctx.c, 'ROLLBACK TO SAVEPOINT before_completion')
      // A changed allocation or an unavailable item must not block all other workers.
      await operate(worker, task.id, task.version, '申请协助', {
        report: '仿真馆员需要协助 · ' + e.message,
      })
    }
  } else await operate(worker, task.id, task.version, action, { qty: 1, supplyId: part })
}
function randomSource(w: World) {
  return () => {
    const s = w.simulation
    s.seed = (Math.imul(s.seed, 1664525) + 1013904223) >>> 0
    return s.seed / 4294967296
  }
}
// Each movement has a start and end time. Maps interpolate between snapshots,
// including after a reload, without needing a WebSocket message for every frame.
export async function advanceLifts(ctx: Context, random: () => number) {
  const { w, now, c } = ctx
  if (!w.simulation.running || w.emergency) return
  const ready = liftCodes.filter((k) => {
    const car = w.lifts[k]
    return (car.trip ? car.trip.end + (car.people ? unloadTime : 0) : (car.nextAt ?? 0)) <= now
  })
  if (!ready.length) return
  const state = await availability(c, w)
  for (const code of ready) {
    const car = w.lifts[code]
    delete car.openingAt
    const stops = floors.filter((f) => !effects(f.id + '-' + code, state).blocked)
    if (!stops.length) {
      car.nextAt = now + 7000
      if (car.trip) {
        car.floor = liftPose(car, now).floor
        delete car.trip
        car.direction = '停靠'
        car.door = '关'
        change(ctx, 'lifts')
      }
      continue
    }
    if (car.trip) {
      car.floor = car.trip.to
      delete car.trip
      car.nextAt = now + 2300 + Math.floor(random() * 2100)
      car.direction = '停靠'
      car.door = '开'
      car.people = 0
    } else {
      const other = stops.filter((f) => f.id !== car.floor)
      if (!other.length) continue
      const lobby = other.find((f) => f.id === 'F01')
      const publicStops = other.filter((f) => f.id >= 'F02' && f.id <= 'F07')
      const choices = publicStops.length && random() < 0.9 ? publicStops : other
      const to = lobby ? lobby.id : choices[Math.floor(random() * choices.length)].id
      car.people = 0
      const delta = levelOf(to) - levelOf(car.floor)
      car.direction = delta > 0 ? '上行' : '下行'
      car.door = '关'
      const start = now + 200
      car.trip = {
        to,
        start,
        end:
          start +
          2 * (liftDoorTime + liftSettleTime) +
          Math.round((1700 + Math.abs(delta) * 950) / Math.min(1.6, Math.sqrt(w.simulation.speed))),
      }
    }
    change(ctx, 'lifts')
  }
}
export function parkLifts(w: World, now: number) {
  for (const code of liftCodes) {
    const car = w.lifts[code]
    car.floor = liftPose(car, now).floor
    car.people = 0
    delete car.trip
    delete car.nextAt
    delete car.openingAt
    car.direction = '停靠'
    car.door = '关'
  }
}
/** One bounded scheduler. Speed changes event arrivals, never wall clock durations. */
async function event(ctx: Context) {
  const { c, w, now } = ctx,
    s = w.simulation
  const random = randomSource(w)
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]
  const roll = random(),
    exam = s.mode === '考试周',
    books = s.mode === '高借阅需求',
    repair = s.mode === '集中维修'
  const student = { ...ctx, user: bot('sim' + pad(1 + Math.floor(random() * s.population), 3)) }
  // Work under pressure takes precedence over new failures and intake. Never run a
  // human's job. One tick advances at most one task through its real state machine.
  if (roll >= 0.1 && roll < 0.92) {
    const queued = await rows<Task>(
      c,
      `SELECT t.* FROM ls_task t JOIN ls_user u ON u.id=t.assignee
    WHERE u.bot=1 AND t.simulated=1 AND t.status IN ('待接收','待执行','执行中','已暂停','等待备品')
    ORDER BY (t.status='执行中') DESC,t.priority DESC,t.changed,t.id LIMIT 16`,
    )
    const rate = queued.length >= 12 ? 0.92 : queued.length >= 6 ? 0.75 : repair ? 0.57 : 0.46
    if (queued.length && roll < rate) {
      await work(ctx, queued[0], random)
      return
    }
  }
  if (roll < 0.1) {
    // A short walk-in visit, for readers who browse without reserving a seat.
    if (w.emergency) return
    const destination = pick([
      'F01-K01',
      'F01-K02',
      'F01-SV002',
      'F01-SV001',
      'F01-LK01',
      'F01-WT02',
      'F01-Z07',
      'F01-Z08',
    ])
    visit(ctx, destination, 'visit')
  } else if (roll < (repair ? 0.7 : books ? 0.165 : 0.22)) {
    const p = pick(resources)
    const kinds = [
      '卫生',
      '网络',
      '家具',
      '照明',
      ...(p.power ? ['供电'] : []),
      ...(p.kind === 'room' ? ['多媒体'] : []),
    ]
    const kind = pick(kinds)
    if (await one(c, "SELECT id FROM ls_issue WHERE target=? AND status<>'已解决' LIMIT 1", [p.id]))
      return
    await reportIssue(student, p.id, kind, '模拟巡检发现' + kind + '异常')
    visit(ctx, p.id, 'visit')
  } else if (roll < (books ? 0.76 : exam ? 0.34 : repair ? 0.78 : 0.54)) {
    if (random() < 0.49) {
      const loan = await one<Loan & { userId: string }>(
        c,
        'SELECT l.* FROM ls_loan l JOIN ls_user u ON u.id=l.userId WHERE u.bot=1 AND returned IS NULL ORDER BY l.created LIMIT 1',
      )
      if (loan) {
        await giveBack({ ...ctx, user: bot(loan.userId) }, loan.id)
        visit(ctx, 'F01-K02', 'visit')
        return
      }
    }
    const book = 'BK' + pad(1 + Math.floor(random() * (books ? 48 : 3016)), 4)
    await borrow(student, book)
    const location = await one<{ shelf: string }>(c, 'SELECT shelf FROM ls_book WHERE id=?', [book])
    if (location?.shelf) visit(ctx, location.shelf, 'visit')
  } else {
    // Independent occasional room/seat reservations, including later dates.
    if (random() > 0.04) return
    const p = random() < 0.24 ? pick(rooms) : pick(seats)
    const { first, last } = bookingBounds(now)
    const start = first + Math.floor(random() * (1 + (last - first) / bookingStep)) * bookingStep
    await reserve(
      student,
      p.id,
      start,
      start + (readerPresets[s.mode].steps + Math.floor(random() * 6)) * bookingStep,
      1,
    )
  }
}
export async function configure(ctx: Context, config: Partial<World['simulation']>) {
  const s = ctx.w.simulation
  const starting = config.running && !s.running
  const reset =
    starting ||
    !config.running ||
    (config.movement !== undefined && config.movement !== (s.movement !== false))
  Object.assign(s, config)
  s.nextPlan = 0
  s.nextArrival = 0
  s.nextTrip = 0
  if (starting) {
    await assignPending(ctx, true)
    for (const [i, code] of liftCodes.entries()) {
      const car = ctx.w.lifts[code]
      car.people = 0
      car.door = '开'
      car.direction = '停靠'
      car.openingAt = ctx.now + 200
      car.nextAt = car.openingAt + liftDoorTime + 1100 + i * 1480
    }
  }
  if (!s.running) parkLifts(ctx.w, ctx.now)
  if (reset) {
    change(ctx, 'traffic')
  }
  change(ctx, 'sim', 'lifts', 'staff')
}
export type Publish = (topics: Topic[], revision: number) => void
export async function persist(ctx: Context) {
  const { c, w, topics } = ctx
  if (!topics.size) return
  await refreshDuties(ctx)
  if (topics.has('map') && liftCodes.some((code) => w.lifts[code].trip)) {
    const status = await availability(c, w)
    for (const code of liftCodes) {
      const car = w.lifts[code]
      if (!car.trip || ![car.floor, car.trip.to].some((f) => effects(f + '-' + code, status).blocked))
        continue
      car.floor = liftPose(car, ctx.now).floor
      delete car.trip
      car.direction = '停靠'
      car.door = '关'
      car.nextAt = ctx.now + 4200
      change(ctx, 'lifts')
    }
  }
  w.revision++
  await exec(
    c,
    'UPDATE ls_world SET revision=?,policy=?,simulation=?,emergency=?,utilities=?,lift=? WHERE id=1',
    [
      w.revision,
      JSON.stringify(w.policy),
      JSON.stringify(w.simulation),
      w.emergency ? JSON.stringify(w.emergency) : null,
      JSON.stringify(w.utilities ?? {}),
      JSON.stringify(w.lifts),
    ],
  )
}
export function scheduler(publish: Publish, onError: (err: unknown) => void) {
  let timer: ReturnType<typeof setTimeout>,
    stopped = false,
    lastAttendance = 0,
    lastMaintenance = 0,
    lastCleanup = 0
  let delay = 1000
  const tick = async () => {
    try {
      const result = await transaction(async (c) => {
        const w = (await world(c, true)) as World & { heartbeat: number }
        const now = Date.now(),
          ctx: Context = { c, w, now, user: system, topics: new Set(), visits: [] }
        const s = w.simulation
        if (now - lastAttendance >= 1500) {
          await endDueShifts(ctx)
          lastAttendance = now
        }
        if (now - lastMaintenance >= 10000) {
          const r = await one<{ heartbeat: number }>(c, 'SELECT heartbeat FROM ls_world WHERE id=1')
          await expire(ctx, r.heartbeat)
          await exec(c, 'UPDATE ls_world SET heartbeat=? WHERE id=1', [now])
          lastMaintenance = now
        }
        if (now - lastCleanup >= hourMs) {
          await exec(c, 'DELETE FROM ls_machine_pass WHERE expires<? LIMIT 1000', [now])
          await exec(c, 'DELETE FROM ls_session WHERE expires<? LIMIT 1000', [now])
          await exec(c, 'DELETE FROM ls_action WHERE created<? LIMIT 1000', [now - day])
          await exec(c, 'DELETE FROM ls_notice WHERE created<? AND recipient IS NOT NULL LIMIT 1000', [
            now - 90 * day,
          ])
          lastCleanup = now
        }
        delay = s.running ? Math.max(240, Math.floor(2400 / s.speed)) : 3000
        if (s.running) {
          if (process.memoryUsage().rss > 230 * 1024 * 1024) delay = Math.max(delay, 2500)
          const random = randomSource(w)
          await advanceLifts(ctx, random)
          if (process.memoryUsage().rss < 230 * 1024 * 1024) await admitReaders(ctx, random)
          const committed = ctx.visits!.length
          await exec(c, 'SAVEPOINT simulation')
          const eventTopics = new Set<Topic>()
          s.attempts = (s.attempts ?? s.events) + 1
          try {
            if (s.attempts % 50 === 0) await assignPending({ ...ctx, topics: eventTopics }, true)
            if (!w.emergency) await event({ ...ctx, topics: eventTopics })
            if (eventTopics.size) {
              s.events++
              change(ctx, ...eventTopics)
            }
          } catch (e) {
            if (!(e instanceof Problem)) throw e
            ctx.visits!.length = committed
            await exec(c, 'ROLLBACK TO SAVEPOINT simulation')
          }
          change(ctx, 'sim')
        }
        await persist(ctx)
        return { topics: [...ctx.topics], revision: w.revision, visits: ctx.visits! }
      })
      commitVisits(result.visits)
      if (result.topics.length) publish(result.topics, result.revision)
    } catch (e) {
      delay = 5000
      onError(e)
    } finally {
      if (!stopped) timer = setTimeout(tick, delay)
    }
  }
  const hourMs = 60 * minute
  timer = setTimeout(tick, 1)
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
