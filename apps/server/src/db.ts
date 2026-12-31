import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import mysql from 'mysql2/promise'
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { World } from '../../../packages/shared'
const env = process.env
if (!env.DB_PASSWORD || !env.DB_NAME || !env.DB_USER || !env.DB_HOST)
  throw new Error('缺少数据库配置，请参阅 .env.example')
const localDev = env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(env.DB_HOST)
const tls = env.DB_TLS === 'true' || !localDev
const root = fileURLToPath(new URL('../../../', import.meta.url))
const ca = env.DB_CA ? readFileSync(resolve(root, env.DB_CA)) : undefined
export const db = mysql.createPool({
  host: env.DB_HOST,
  port: Number(env.DB_PORT || 3306),
  database: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  ssl: tls
    ? { rejectUnauthorized: true, verifyIdentity: !(localDev && ca), ...(ca ? { ca } : {}) }
    : undefined,
  connectionLimit: 5,
  maxIdle: 2,
  idleTimeout: 60000,
  queueLimit: 80,
  charset: 'utf8mb4',
  timezone: 'Z',
  decimalNumbers: true,
  enableKeepAlive: true,
})
export type Conn = PoolConnection | typeof db
export const uid = () => randomUUID()
export class Problem extends Error {
  constructor(
    message: string,
    readonly statusCode = 409,
  ) {
    super(message)
  }
}
export function ensure(ok: unknown, msg: string, code = 409): asserts ok {
  if (!ok) throw new Problem(msg, code)
}
export async function rows<T>(c: Conn, sql: string, args: unknown[] = []): Promise<T[]> {
  const [data] = await c.query(sql, args)
  return data as T[]
}
export async function one<T>(c: Conn, sql: string, args: unknown[] = []) {
  return (await rows<T>(c, sql, args))[0]
}
export async function exec(c: Conn, sql: string, args: unknown[] = []) {
  const [r] = await c.query<ResultSetHeader>(sql, args)
  return r.affectedRows
}
export async function insert(c: Conn, table: string, record: object) {
  await exec(c, 'INSERT INTO ?? SET ?', ['ls_' + table, record])
}
export function world(c: Conn, lock: true): Promise<World & { heartbeat: number }>
export function world(c: Conn, lock?: boolean): Promise<World>
export async function world(c: Conn, lock = false) {
  const r = await one<World>(
    c,
    'SELECT revision,policy,simulation,emergency,utilities,lift AS lifts' +
      (lock ? ',heartbeat' : '') +
      ' FROM ls_world WHERE id=1' +
      (lock ? ' FOR UPDATE' : ''),
  )
  ensure(r, '请先初始化演示数据', 503)
  ensure(r.lifts?.EL03, '请先执行数据库迁移', 503)
  // Older dev snapshots stored 0–100. Keep the switch's intent even during a power cut.
  for (const setting of Object.values(r.utilities ?? {}))
    if (typeof setting.light === 'number') setting.light = setting.light > 0
  return r
}
export async function transaction<T>(fn: (c: PoolConnection) => Promise<T>) {
  const c = await db.getConnection()
  try {
    await c.beginTransaction()
    const result = await fn(c)
    await c.commit()
    return result
  } catch (e) {
    await c.rollback()
    throw e
  } finally {
    c.release()
  }
}
export async function notice(
  c: Conn,
  recipient: string | null,
  body: string,
  linkId: string | null = null,
) {
  await insert(c, 'notice', { id: uid(), recipient, body, created: Date.now(), linkId })
}
export const publicUser = 'id,name,role,skills,duty,bot'
