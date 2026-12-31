import type { PoolConnection } from 'mysql2/promise'
import type { User, World, Overview, OverviewTopic, Visit } from '../../../packages/shared'
import { ancestors, byId, scopes, visible, sameLift } from '../../../packages/spatial'
import { effects } from '../../../packages/algorithms'
import { rows, ensure } from './db'
import type { Conn } from './db'
export type Topic = OverviewTopic | 'issues' | 'attendance' | 'sim' | 'supplies' | 'trace' | 'terminal'
export type VisitRequest = Visit & { booking?: string; earliest?: number; returnTime?: number }
export type Context = {
  c: PoolConnection
  w: World
  user: User
  now: number
  topics: Set<Topic>
  visits?: VisitRequest[]
}
export function change(ctx: Context, ...topics: Topic[]) {
  for (const t of topics) ctx.topics.add(t)
}
export function validTarget(id: string, internal = true) {
  ensure(scopes.includes(id) && visible(id, internal), '无效的空间位置', 400)
}
export function affected(id: string, scope: string) {
  return ancestors(id).includes(scope) || sameLift(id, scope)
}
export async function availability(c: Conn, w: World) {
  const status = await rows<Overview['faults'][number] | { target: string; kind: null; blocking: null }>(
    c,
    `SELECT target,NULL AS kind,NULL AS blocking FROM ls_closed
     UNION ALL SELECT target,kind,blocking FROM ls_issue WHERE status<>'已解决'`,
  )
  const closed: string[] = [],
    faults: Overview['faults'] = []
  for (const row of status) {
    if (row.kind === null) closed.push(row.target)
    else faults.push(row)
  }
  return { closed, faults, emergency: w.emergency, utilities: w.utilities }
}
export async function requireOpen(ctx: Context, id: string) {
  const status = effects(id, await availability(ctx.c, ctx.w))
  ensure(!status.blocked, '该位置已关闭或有阻断使用的故障')
  return status
}
export function location(id: string) {
  return (byId.get(id)?.name ?? '') + ' ' + id
}
