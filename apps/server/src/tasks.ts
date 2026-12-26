import { ensureOnDuty } from './attendance'
import { minute, transitions, taskPageSize } from '../../../packages/shared'
import type { Task, Issue, Claim, Supply, TaskState } from '../../../packages/shared'
import { ancestors, byId, liftCode, liftStops, visible } from '../../../packages/spatial'
import { change, validTarget, affected } from './context'
import type { Context } from './context'
import { ensure, exec, insert, one, rows, notice, uid } from './db'
import { createTask, getTask, choose, assignPending } from './dispatch'
import { cancelAffected, active } from './study'
import { fulfillBook, undoBook, releaseShipment } from './books'
import type { BookUndo } from './books'

export async function reportIssue(
  ctx: Context,
  target: string,
  kind: string,
  detail: string,
  blocking?: boolean,
) {
  const { c, user, now } = ctx
  validTarget(target, user.role !== 'student')
  ensure(target !== 'ALL' || user.role === 'admin', '请选择具体位置')
  const id = uid()
  const severe =
    blocking ??
    (['seat', 'desk', 'room', 'lift'].includes(byId.get(target)?.kind ?? '') &&
      ['家具', '电梯'].includes(kind))
  const existing = await one<Issue>(
    c,
    "SELECT id FROM ls_issue WHERE userId=? AND status<>'已解决' AND target=? AND kind=? AND detail=?",
    [user.id, target, kind, detail],
  )
  ensure(!existing, '您已提交相同的问题，请查看处理进度')
  await insert(c, 'issue', {
    id,
    userId: user.id,
    target,
    kind,
    detail,
    blocking: Number(severe),
    created: now,
  })
  if (severe) await cancelAffected(ctx, [target], '设施故障')
  const task = await createTask(ctx, {
    kind: kind === '卫生' ? '保洁' : kind === '噪声' ? '巡检' : '维修',
    target,
    detail: kind + ' · ' + detail.slice(0, 460),
    requester: user.id,
    issueId: id,
    priority: severe ? 3 : 2,
  })
  change(ctx, 'issues', 'map')
  return { id, task }
}
export async function relevant(ctx: Pick<Context, 'c' | 'user'>, target: string) {
  validTarget(target, ctx.user.role !== 'student')
  const search = ancestors(target)
  const lift = liftCode(target)
  if (lift) search.push(...liftStops(lift).filter((id) => visible(id, ctx.user.role !== 'student')))
  return rows<Issue>(
    ctx.c,
    "SELECT id,target,kind,detail,status,blocking,created FROM ls_issue WHERE target IN (?) AND status<>'已解决' ORDER BY created DESC LIMIT 80",
    [search],
  )
}
type Snapshot = {
  status: TaskState
  handoff?: string
  book?: BookUndo
  issue?: Issue
  claimId?: string
  consumed?: string[]
}
type Options = { report?: string; actual?: number; resolved?: boolean; supplyId?: string; qty?: number }
export async function operate(
  ctx: Context,
  id: string,
  version: number,
  action: string,
  opt: Options = {},
) {
  const { c, user, now } = ctx
  const t = await getTask(ctx, id, version)
  if (action !== '申请转派') await ensureOnDuty(ctx)
  const next = transitions[t.status]?.[action]
  ensure(next && typeof next === 'string', '不允许的任务状态变更')
  if (next === '执行中')
    ensure(
      !(await one(c, "SELECT id FROM ls_task WHERE assignee=? AND status='执行中' AND id<>?", [
        t.assignee,
        id,
      ])),
      '请先暂停或完成正在执行的任务',
    )
  const link = uid(),
    snapshot: Snapshot = { status: t.status }
  const patch: Partial<Task> = { status: next, changed: now, version: t.version + 1 }
  if (action === '申请转派') {
    const reason = opt.report?.trim()
    ensure(reason, '请填写转派原因，方便主管安排接替人员')
    snapshot.handoff = reason
    await notice(c, 'admin', t.target + ' · ' + user.name + ' 申请转派 · ' + reason.slice(0, 410), link)
    change(ctx, 'news')
  } else if (action === '申请协助' && opt.report !== undefined) patch.report = opt.report
  if (action === '申请备品') {
    ensure(
      opt.supplyId && opt.qty && (await one(c, 'SELECT id FROM ls_supply WHERE id=?', [opt.supplyId])),
      '请选择备品及数量',
    )
    snapshot.claimId = uid()
    await insert(c, 'claim', {
      id: snapshot.claimId,
      taskId: id,
      supplyId: opt.supplyId,
      qty: opt.qty,
      status: '待处理',
      userId: user.id,
      created: now,
    })
    change(ctx, 'supplies')
  }
  if (action === '申请协助') {
    ensure(opt.report?.trim(), '请说明所需协助')
    await notice(c, 'admin', t.target + ' 需要协助 · ' + opt.report!.slice(0, 440), link)
    change(ctx, 'news')
  }
  if (action === '完成') {
    const actual = opt.actual ?? t.planned
    ensure(actual >= 0 && (actual <= t.planned || t.kind === '盘点'), '实际数量不能超过计划')
    ensure(actual === t.planned || opt.report?.trim(), '请说明数量差异')
    ensure(actual > 0 || !t.bookId || t.kind === '盘点', '未处理副本时请暂停或申请协助')
    patch.actual = actual
    patch.report =
      opt.report?.trim() || t.detail + ' · 已完成' + (t.planned > 1 ? ' ' + actual + ' 项' : '')
    if (t.bookId) snapshot.book = await fulfillBook(ctx, t, actual, link)
    if (t.issueId) {
      const issue = await one<Issue>(c, 'SELECT * FROM ls_issue WHERE id=?', [t.issueId])
      ensure(issue && issue.status !== '已解决', '问题已被其他操作处理')
      snapshot.issue = issue
      const resolved = opt.resolved !== false
      await exec(c, 'UPDATE ls_issue SET status=?,result=? WHERE id=?', [
        resolved ? '已解决' : '待跟进',
        patch.report.slice(0, 650),
        issue.id,
      ])
      if (!resolved) patch.status = '等待协助'
      if (t.requester)
        await notice(
          c,
          t.requester,
          t.target +
            ' ' +
            issue.kind +
            (resolved ? ' 已解决 · ' : ' 尚需跟进 · ') +
            patch.report.slice(0, 460),
          link,
        )
      change(ctx, 'map', 'issues', 'news')
    }
    const used = await rows<Claim>(c, "SELECT * FROM ls_claim WHERE taskId=? AND status='已领用'", [id])
    if (used.length && patch.status === '已完成') {
      snapshot.consumed = used.map((x) => x.id)
      await exec(c, "UPDATE ls_claim SET status='已消耗' WHERE id IN (?)", [snapshot.consumed])
      await exec(c, 'INSERT INTO ls_movement (id,supplyId,taskId,actor,kind,qty,created) VALUES ?', [
        used.map((x) => [uid(), x.supplyId, id, user.id, '消耗', x.qty, now]),
      ])
      change(ctx, 'supplies')
    }
  }
  await exec(c, 'UPDATE ls_task SET ? WHERE id=?', [patch, id])
  await insert(c, 'history', {
    id: link,
    taskId: id,
    actor: user.id,
    action,
    created: now,
    version: version + 1,
    snapshot: JSON.stringify(snapshot),
  })
  change(ctx, 'staff')
  return { id, version: version + 1 }
}
export async function undo(ctx: Context, id: string, version: number) {
  const { c, now, user } = ctx
  const t = await getTask(ctx, id, version)
  const h = await one<{
    id: string
    actor: string
    created: number
    action: string
    snapshot: Snapshot
  }>(c, 'SELECT * FROM ls_history WHERE taskId=? AND version=? AND undone=0', [id, version])
  ensure(
    h && h.actor === user.id && now - h.created <= 30 * minute,
    '仅可在 30 分钟内撤回自己的最近操作，后续流转后请联系主管纠正',
  )
  ensure(!h.action.endsWith('暂停') || h.action === '暂停', '考勤触发的暂停请在返岗后选择继续')
  await ensureOnDuty(ctx)
  const s = h.snapshot
  if (s.status === '执行中')
    ensure(
      !(await one(c, "SELECT id FROM ls_task WHERE assignee=? AND status='执行中' AND id<>?", [
        t.assignee,
        id,
      ])),
      '请先暂停其他执行中任务再撤回',
    )
  if (s.book) await undoBook(ctx, s.book)
  if (s.issue) {
    if (s.issue.blocking) {
      const dependencies = await rows<{ target: string }>(
        c,
        'SELECT target FROM ls_booking WHERE ' + active + ' AND created>=?',
        [h.created],
      )
      ensure(
        !dependencies.some((b) => affected(b.target, s.issue!.target)),
        '修复后已有新预约，请重新报障以联动处理预约',
      )
    }
    await exec(c, 'UPDATE ls_issue SET status=?,result=? WHERE id=?', [
      s.issue.status,
      s.issue.result ?? '',
      s.issue.id,
    ])
    change(ctx, 'issues', 'map')
  }
  if (s.claimId) {
    ensure(
      await exec(c, "UPDATE ls_claim SET status='已撤回' WHERE id=? AND status='待处理'", [s.claimId]),
      '申请已处理，无法直接撤回',
    )
    change(ctx, 'supplies')
  }
  if (s.consumed?.length) {
    ensure(
      (await exec(c, "UPDATE ls_claim SET status='已领用' WHERE id IN (?) AND status='已消耗'", [
        s.consumed,
      ])) === s.consumed.length,
      '备品已发生后续流转',
    )
    await exec(
      c,
      "INSERT INTO ls_movement (id,supplyId,taskId,actor,kind,qty,created) SELECT UUID(),supplyId,taskId,?,'撤销消耗',qty,? FROM ls_claim WHERE id IN (?)",
      [user.id, now, s.consumed],
    )
    change(ctx, 'supplies')
  }
  await exec(c, 'DELETE FROM ls_notice WHERE linkId=?', [h.id])
  if (t.requester && h.action === '完成')
    await notice(c, t.requester, '工作人员已撤回处理结果，任务将继续处理。')
  await exec(c, 'UPDATE ls_history SET undone=1 WHERE id=?', [h.id])
  await exec(c, 'UPDATE ls_task SET status=?,version=version+1,changed=? WHERE id=?', [
    s.status,
    now,
    id,
  ])
  change(ctx, 'staff', 'news')
}
export async function adjustSupply(
  ctx: Context,
  supplyId: string,
  delta: number,
  kind: string,
  taskId: string | null = null,
) {
  const { c, now, user } = ctx
  ensure(
    await exec(c, 'UPDATE ls_supply SET qty=qty+? WHERE id=? AND qty+?>=0', [delta, supplyId, delta]),
    '备品不存在或库存不足，请先补充',
  )
  await insert(c, 'movement', {
    id: uid(),
    supplyId,
    kind,
    qty: Math.abs(delta),
    taskId,
    actor: user.id,
    created: now,
  })
  change(ctx, 'supplies')
}
export async function processClaim(ctx: Context, id: string, action: string) {
  const { c, user, now } = ctx
  const r = await one<Claim>(c, 'SELECT * FROM ls_claim WHERE id=?', [id])
  ensure(r, '申请不存在')
  const t = await one<Task>(c, 'SELECT * FROM ls_task WHERE id=?', [r.taskId])
  ensure(t && t.status !== '已完成' && t.status !== '已取消', '任务已经结束')
  if (action === '归还') {
    ensure(
      r.status === '已领用' && (user.role === 'admin' || r.userId === user.id),
      '仅可归还已领用的备品',
    )
    await adjustSupply(ctx, r.supplyId, r.qty, '归还', t.id)
  } else {
    ensure(
      user.role === 'admin' && r.status === '待处理' && t.status === '等待备品',
      '申请已处理或无权限',
      403,
    )
    if (action === '发放') await adjustSupply(ctx, r.supplyId, -r.qty, '领用', t.id)
    await exec(c, "UPDATE ls_task SET status='已暂停',changed=?,version=version+1 WHERE id=?", [
      now,
      t.id,
    ])
    await notice(
      c,
      r.userId,
      '备品申请' + (action === '发放' ? '已发放，可以继续任务' : '被退回，可联系主管处理'),
      t.id,
    )
  }
  await exec(c, 'UPDATE ls_claim SET status=? WHERE id=?', [
    action === '发放' ? '已领用' : action === '归还' ? '已归还' : '已拒绝',
    id,
  ])
  change(ctx, 'supplies', 'staff', 'news')
}
export async function reassign(ctx: Context, id: string, version: number, to?: string) {
  const { c, now } = ctx,
    t = await getTask(ctx, id, version)
  ensure(!['已完成', '已取消'].includes(t.status), '任务已经结束')
  const pending = await rows<Claim>(
    c,
    "SELECT * FROM ls_claim WHERE taskId=? AND status IN ('待处理','已领用')",
    [id],
  )
  ensure(!to || !pending.length, '请先处理备品申请或归还备品')
  if (!to) {
    ensure(!t.issueId, '未解决的问题请转派，不能直接取消')
    for (const claim of pending) {
      if (claim.status === '已领用') await processClaim(ctx, claim.id, '归还')
      else await exec(c, "UPDATE ls_claim SET status='已撤回' WHERE id=?", [claim.id])
    }
    if (t.kind === '上架' || t.kind === '补货') await releaseShipment(c, t.id)
    if (t.kind === '取书')
      await exec(
        c,
        "UPDATE ls_copy SET reservedFor=NULL,version=version+1 WHERE id=? AND status='内部在库'",
        [t.copyId],
      )
    if (t.requester) await notice(c, t.requester, '服务任务已取消 · ' + t.detail)
    change(ctx, 'books', 'supplies')
  } else {
    ensure(t.assignee !== to, '请选择其他工作人员')
    await choose(ctx, t.kind, to)
    if (t.assignee) await notice(c, t.assignee, t.target + ' · ' + t.kind + '任务已由主管转派', id)
    await notice(c, to, '主管转派任务 · ' + t.detail, id)
  }
  await exec(c, 'UPDATE ls_task SET status=?,assignee=?,version=version+1,changed=? WHERE id=?', [
    to ? '待接收' : '已取消',
    to ?? t.assignee,
    now,
    id,
  ])
  await insert(c, 'history', {
    id: uid(),
    taskId: id,
    actor: ctx.user.id,
    action: to ? '转派' : '取消任务',
    created: now,
    version: t.version + 1,
    snapshot: JSON.stringify({ assignee: t.assignee, status: t.status }),
  })
  change(ctx, 'staff', 'news')
}
// Only untouched, machine-originated handoffs from the old scheduler can be reclaimed.
// Accepted work, manually assigned jobs, reports and attachments stay with the human.
export async function reclaimable(c: Context['c']) {
  return rows<{ id: string; assignee: string }>(
    c,
    `SELECT t.id,t.assignee FROM ls_task t JOIN ls_user u ON u.id=t.assignee
 WHERE t.simulated=1 AND t.status='待接收' AND u.bot=0 AND t.report=''
 AND NOT EXISTS(SELECT 1 FROM ls_history h JOIN ls_user a ON a.id=h.actor WHERE h.taskId=t.id AND a.bot=0)
 AND NOT EXISTS(SELECT 1 FROM ls_photo p WHERE p.taskId=t.id)
 ORDER BY t.created LIMIT 80`,
  )
}
export async function reclaim(ctx: Context) {
  const tasks = await reclaimable(ctx.c)
  if (!tasks.length) return { count: 0 }
  const ids = tasks.map((t) => t.id)
  await exec(
    ctx.c,
    `UPDATE ls_task SET status='待分配',assignee=NULL,changed=?,version=version+1 WHERE id IN (?)`,
    [ctx.now, ids],
  )
  const notices = [...new Set(tasks.map((t) => t.assignee))].map((user) => [
    uid(),
    user,
    '主管已将尚未接收的旧仿真待办交还虚拟馆员。',
    ctx.now,
  ])
  await exec(ctx.c, 'INSERT INTO ls_notice(id,recipient,body,created) VALUES ?', [notices])
  await assignPending(ctx, true)
  change(ctx, 'news', 'staff')
  return { count: tasks.length }
}
type TaskQuery = {
  q?: string
  state?: string
  source?: string
  page?: number
  focus?: string
  kind?: string
  order?: string
  from?: number
  until?: number
}
export async function taskList(c: import('./db').Conn, assignee?: string, filter: TaskQuery = {}) {
  const params: (string | number)[] = [],
    where = ['1=1']
  if (assignee) {
    where.push('t.assignee=?')
    params.push(assignee)
  }
  if (filter.source) {
    where.push('t.simulated=?')
    params.push(filter.source === 'sim' ? '1' : '0')
  }
  if (filter.q?.trim()) {
    const q = filter.q.trim()
    where.push("LOCATE(?,CONCAT_WS(' ',t.id,t.kind,t.target,t.detail,t.report,b.title,u.id,u.name))>0")
    params.push(q)
  }
  // Completion is a terminal transition. Undo removes the task from this
  // status and completing it again stamps a new changed time.
  const completed = filter.state === '已完成'
  if (completed) {
    const filters: string[] = []
    if (filter.kind) {
      filters.push('t.kind=?')
      params.push(filter.kind)
    }
    if (filter.from != null) {
      filters.push('t.changed>=?')
      params.push(filter.from)
    }
    if (filter.until != null) {
      filters.push('t.changed<?')
      params.push(filter.until)
    }
    // Keep pending-tab badges independent of the history date range.
    if (filters.length) where.push("(t.status<>'已完成' OR (" + filters.join(' AND ') + '))')
  }
  const joins =
    ' FROM ls_task t LEFT JOIN ls_book b ON b.id=t.bookId LEFT JOIN ls_user u ON u.id=t.assignee'
  const history = ' LEFT JOIN ls_history h ON t.id=h.taskId AND t.version=h.version AND h.undone=0'
  const fields =
    "SELECT t.*,CASE WHEN t.status='已完成' THEN t.changed END AS completedAt,b.title bookTitle,h.action lastAction,h.actor lastActor,h.created lastTime,h.snapshot->>'$.handoff' AS handoff"
  const counts = await rows<{ status: string; n: number }>(
    c,
    'SELECT t.status,COUNT(*) n' + joins + ' WHERE ' + where.join(' AND ') + ' GROUP BY t.status',
    params,
  )
  const status = filter.state
  const active = (s: string) => !['已完成', '已取消'].includes(s)
  const total = counts
    .filter(
      (t) =>
        !status || status === '全部' || (status === '进行中' ? active(t.status) : status === t.status),
    )
    .reduce((sum, r) => sum + r.n, 0)
  if (status === '进行中') where.push("t.status NOT IN ('已完成','已取消')")
  else if (status && status !== '全部') {
    where.push('t.status=?')
    params.push(status)
  }
  const limit = filter.page ? taskPageSize(status) : 200
  const order = !completed
    ? "(t.status IN ('已完成','已取消')), (t.status='执行中') DESC,t.priority DESC,t.changed DESC"
    : filter.order === 'earliest'
      ? 't.changed ASC'
      : filter.order === 'kind'
        ? 't.kind,t.changed DESC'
        : filter.order === 'target'
          ? 't.target,t.changed DESC'
          : 't.changed DESC'
  const tasks = await rows<Task>(
    c,
    fields +
      joins +
      history +
      ' WHERE ' +
      where.join(' AND ') +
      ' ORDER BY ' +
      order +
      ',t.id LIMIT ? OFFSET ?',
    [...params, limit, ((filter.page ?? 1) - 1) * limit],
  )
  let focused: Task | undefined
  if (filter.focus && !tasks.some((t) => t.id === filter.focus))
    focused = await one<Task>(
      c,
      fields + joins + history + ' WHERE t.id=?' + (assignee ? ' AND t.assignee=?' : ''),
      [filter.focus, ...(assignee ? [assignee] : [])],
    )
  return {
    tasks,
    focused,
    total,
    transfers: counts.find((t) => t.status === '等待转派')?.n ?? 0,
    waiting: counts.find((t) => t.status === '待接收')?.n ?? 0,
  }
}
export async function supplyData(c: import('./db').Conn, assignee?: string) {
  const stocks = await rows<Supply>(c, 'SELECT * FROM ls_supply ORDER BY id')
  const claims = await rows<Claim>(
    c,
    'SELECT * FROM ls_claim' +
      (assignee ? ' WHERE userId=?' : '') +
      " ORDER BY (status='待处理') DESC,(status='已领用') DESC,created DESC LIMIT 200",
    assignee ? [assignee] : [],
  )
  const movements = assignee
    ? []
    : await rows(c, 'SELECT * FROM ls_movement ORDER BY created DESC LIMIT 120')
  return { stocks, claims, movements }
}
