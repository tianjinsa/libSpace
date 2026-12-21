import type { FastifyInstance } from 'fastify'
import { mkdir, readFile, unlink, writeFile, readdir, stat } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import multipart from '@fastify/multipart'
import { current } from './api'
import { db, ensure, exec, insert, one, rows, transaction, uid } from './db'
import { day } from '../../../packages/shared'

const directory = resolve(
  process.env.UPLOAD_DIR || fileURLToPath(new URL('../../../data/photos/', import.meta.url)),
)
const max = 3 * 1024 * 1024
function mime(b: Buffer) {
  if (b.subarray(0, 3).toString('hex') === 'ffd8ff' && b.subarray(-2).toString('hex') === 'ffd9')
    return 'image/jpeg'
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png'
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
}
export async function attachments(app: FastifyInstance) {
  await mkdir(directory, { recursive: true })
  await app.register(multipart, { limits: { fileSize: max, files: 1, parts: 1 } })
  app.post('/api/photo/:id', async (req) => {
    const user = (await current(req, ['staff']))!
    const taskId = (req.params as { id: string }).id
    const file = await req.file()
    ensure(file, '请选择图片', 400)
    const data = await file.toBuffer(),
      type = mime(data)
    ensure(
      type && type === file.mimetype && !file.file.truncated,
      '请上传 3 MB 以内的 JPEG、PNG 或 WebP 图片',
      400,
    )
    const id = uid()
    await transaction(async (c) => {
      const task = await one(c, 'SELECT id FROM ls_task WHERE id=? AND assignee=? FOR UPDATE', [
        taskId,
        user.id,
      ])
      ensure(task, '无权上传', 403)
      const count = await one<{ n: number }>(c, 'SELECT COUNT(*) n FROM ls_photo WHERE taskId=?', [
        taskId,
      ])
      ensure(count.n < 6, '每项任务最多 6 张照片')
      await writeFile(join(directory, id), data, { flag: 'wx' })
      await insert(c, 'photo', { id, taskId, actor: user.id, created: Date.now(), mime: type })
    })
    return { id }
  })
  app.get('/api/photo/:id', async (req, reply) => {
    const user = (await current(req, ['staff', 'admin']))!
    const file = await one<{ id: string; mime: string; assignee: string }>(
      db,
      'SELECT p.id,p.mime,t.assignee FROM ls_photo p JOIN ls_task t ON t.id=p.taskId WHERE p.id=?',
      [(req.params as { id: string }).id],
    )
    ensure(file && (user.role === 'admin' || file.assignee === user.id), '无访问权限', 403)
    return reply
      .header('Cache-Control', 'private,no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .type(file.mime)
      .send(await readFile(join(directory, file.id)))
  })
  async function cleanup() {
    const expired = await rows<{ id: string }>(
      db,
      `SELECT p.id FROM ls_photo p JOIN ls_task t ON p.taskId=t.id WHERE t.status IN ('已完成','已取消') AND t.changed<? LIMIT 100`,
      [Date.now() - 180 * day],
    )
    if (expired.length)
      await exec(db, 'DELETE FROM ls_photo WHERE id IN (?)', [expired.map((p) => p.id)])
    for (const id of await readdir(directory)) {
      if (!/^[0-9a-f-]{36}$/.test(id)) continue
      const path = join(directory, id)
      if (
        (await stat(path)).mtimeMs < Date.now() - day &&
        !(await one(db, 'SELECT id FROM ls_photo WHERE id=?', [id]))
      )
        await unlink(path)
    }
  }
  const timer = setInterval(() => cleanup().catch((err) => app.log.warn(err)), day)
  timer.unref()
  app.addHook('onClose', async () => clearInterval(timer))
}
