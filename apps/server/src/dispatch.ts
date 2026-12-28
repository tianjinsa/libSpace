import { hour, taskKinds, placementPresets } from '../../../packages/shared'
import type { Task, User, ClockPolicy, WorkHours } from '../../../packages/shared'
import { dispatch, skillFor } from '../../../packages/algorithms'
import { change, validTarget, requireOpen } from './context'
import type { Context } from './context'
import { rows, insert, uid, exec, notice, ensure, one } from './db'
import type { Conn } from './db'
export const unfinished = "status NOT IN ('已完成','已取消')"
export async function workers(c: Conn, now = Date.now()) {
  return rows<
    User &
      WorkHours &
      ClockPolicy & {
        load: number
        active: number
        pending: number
        shiftId: string | null
        isLate: number | null
        requirePunchScan: number
        started: number | null
        planned: number | null
        untilAt: number | null
        defaultStart: number
        defaultEnd: number
        independent: number
      }
  >(
    c,
    `SELECT u.id,u.name,u.skills,u.role,u.bot,u.workPost,
    CASE WHEN u.bot=0 AND (s.id IS NULL OR s.untilAt<=?) THEN '下班' ELSE u.duty END duty,
    s.id shiftId,s.isLate,d.lateGraceMinutes,d.earlyStartMinute,d.requirePunchScan,
    s.started,s.planned,s.untilAt,COALESCE(sc.endMinute,d.endMinute) endMinute,COALESCE(sc.startMinute,d.startMinute) startMinute,
    d.startMinute defaultStart,d.endMinute defaultEnd,sc.userId IS NOT NULL independent,
    COUNT(t.id) AS pending, COALESCE(SUM(t.weight),0) AS \`load\`,COALESCE(SUM(t.status='执行中'),0) AS active
    FROM ls_user u JOIN ls_shift_default d ON d.id=1 LEFT JOIN ls_shift s ON s.activeUser=u.id LEFT JOIN ls_schedule sc ON sc.userId=u.id
    LEFT JOIN ls_task t ON t.assignee=u.id AND t.status NOT IN ('已完成','已取消')
    WHERE u.role='staff' GROUP BY u.id,s.id,sc.userId,d.id ORDER BY u.bot,u.id`,
    [now],
  )
}
export async function choose(ctx: Context, kind: string, requested?: string) {
  const list = await workers(ctx.c, ctx.now)
  if (requested) {
    ensure(
      list.some((w) => w.id === requested && w.skills.split(',').includes(skillFor(kind)) && !w.bot),
      '人员不存在、未启用或不具备相关能力',
    )
    return requested
  }
  // Pausing a simulation never hands off its work to a human without an explicit transfer.
  if (ctx.user.bot && !ctx.w.simulation.running) return null
  return dispatch(
    list.filter((w) => !!w.bot === !!ctx.user.bot && (!w.planned || w.planned > ctx.now)),
    kind,
  )
}
type Input = Pick<Task, 'kind' | 'target' | 'detail'> &
  Partial<
    Pick<Task, 'priority' | 'planned' | 'weight' | 'issueId' | 'requester' | 'copyId' | 'bookId' | 'due'>
  > & { assignee?: string }
export async function createTask(ctx: Context, task: Input) {
  const { c, now } = ctx
  validTarget(task.target)
  const preset = placementPresets.find((p) => p.kind === task.kind)
  if (preset) {
    ensure(preset.zones.includes(task.target), '请选择与摆放任务相符的实际区域', 400)
    await requireOpen(ctx, task.target)
  }
  const assignee = await choose(ctx, task.kind, task.assignee)
  const id = uid()
  await insert(c, 'task', {
    ...task,
    id,
    simulated: Number(!!ctx.user.bot),
    assignee,
    created: now,
    changed: now,
    due: task.due ?? now + (task.priority === 3 ? 2 : 24) * hour,
    status: assignee ? '待接收' : '待分配',
  })
  if (assignee && !ctx.user.bot)
    await notice(c, assignee, '新任务 · ' + task.kind + ' · ' + task.target, id)
  change(ctx, 'staff')
  if (assignee && !ctx.user.bot) change(ctx, 'news')
  return id
}
export async function assignPending(ctx: Context, simulated = false) {
  const { c, now } = ctx
  if (simulated && !ctx.w.simulation.running) return 0
  const list = (await workers(c, now)).filter(
    (w) => !!w.bot === simulated && (!w.planned || w.planned > now),
  )
  if (!list.length) return 0
  const skills = new Set(
    list.filter((w) => ['空闲', '工作中'].includes(w.duty)).flatMap((w) => w.skills.split(',')),
  )
  const allowed = taskKinds.filter((k) => skills.has(skillFor(k)))
  if (!allowed.length) return 0
  const pending = await rows<Task>(
    c,
    "SELECT id,weight,kind FROM ls_task WHERE status='待分配' AND simulated=? AND kind IN (?) ORDER BY priority DESC,due,id LIMIT 80",
    [Number(simulated), allowed],
  )
  const chosen: { id: string; kind: string; assignee: string }[] = []
  for (const task of pending) {
    const assignee = dispatch(list, task.kind)
    if (!assignee) continue
    list.find((w) => w.id === assignee)!.load += task.weight
    chosen.push({ id: task.id, kind: task.kind, assignee })
  }
  if (!chosen.length) return 0
  const match = chosen.map(() => 'WHEN ? THEN ?').join(' ')
  await exec(
    c,
    `UPDATE ls_task SET assignee=CASE id ${match} END,status='待接收',version=version+1,changed=? WHERE id IN (?) AND status='待分配'`,
    [...chosen.flatMap((t) => [t.id, t.assignee]), now, chosen.map((t) => t.id)],
  )
  if (!simulated) {
    await exec(c, 'INSERT INTO ls_notice(id,recipient,body,created,linkId) VALUES ?', [
      chosen.map((t) => [uid(), t.assignee, '已分配任务 · ' + t.kind, now, t.id]),
    ])
    change(ctx, 'news')
  }
  change(ctx, 'staff')
  return chosen.length
}
export async function getTask(ctx: Context, id: string, version: number) {
  const t = await one<Task>(ctx.c, 'SELECT * FROM ls_task WHERE id=?', [id])
  ensure(t && (t.assignee === ctx.user.id || ctx.user.role === 'admin'), '无权操作此任务', 403)
  ensure(t.version === version, '任务已变化，请刷新后重试')
  return t
}
