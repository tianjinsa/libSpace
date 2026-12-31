import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import rateLimit from '@fastify/rate-limit'
import { db, Problem, world } from './db'
import { attachments } from './attachments'
import { register } from './api'
import { scheduler } from './simulation'
import type { Publish } from './simulation'

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL || 'warn' },
  bodyLimit: 32 * 1024,
  trustProxy: 'loopback',
  ajv: { customOptions: { removeAdditional: 'all' } },
})
app.setErrorHandler((error, req, reply) => {
  const e = error as { statusCode?: number; code?: string; validation?: unknown }
  const status = e.statusCode ?? (e.code === 'ER_DUP_ENTRY' ? 409 : 500)
  if (status >= 500) req.log.error({ code: e.code, error: String(error) }, '请求失败')
  reply.code(status).send({
    message:
      error instanceof Problem
        ? error.message
        : e.validation
          ? '参数格式不正确'
          : status === 429
            ? '操作过于频繁，请稍后重试'
            : status === 413
              ? '文件或请求超出大小限制'
              : status === 409
                ? '记录已存在'
                : '请求处理失败',
  })
})
app.addHook('onSend', async (_req, reply, data) => {
  reply.header('Cache-Control', 'no-store')
  return data
})
let publishedRevision = (await world(db)).revision
app.addHook('onRequest', async (req, reply) => {
  // A page can start its list query before the first WebSocket greeting.
  // Mark the lower bound before any handler reads its database snapshot.
  if (req.method === 'GET' && req.headers['x-libspace-start'] === '1')
    reply.header('X-LibSpace-Revision', publishedRevision)
})
await app.register(rateLimit, { max: 500, timeWindow: 60000 })
await app.register(websocket, { options: { maxPayload: 1024, perMessageDeflate: false } })
app.get('/ws', { websocket: true }, (ws) => {
  if (app.websocketServer.clients.size > 200) {
    ws.close(1013)
    return
  }
  ws.on('error', () => ws.terminate())
  ws.on('message', () => ws.close(1008))
  ws.send(JSON.stringify({ topics: ['connected'], revision: publishedRevision }))
})
const publish: Publish = (topics, revision) => {
  publishedRevision = Math.max(publishedRevision, revision)
  const data = JSON.stringify({ revision, topics })
  for (const ws of app.websocketServer.clients) {
    if (ws.bufferedAmount > 64 * 1024) {
      ws.terminate()
      continue
    }
    if (ws.readyState === 1) ws.send(data)
  }
}
const waitingForPong = new WeakSet<object>()
const keepalive = setInterval(() => {
  for (const ws of app.websocketServer.clients) {
    if (ws.readyState !== 1) continue
    if (waitingForPong.has(ws)) {
      ws.terminate()
      continue
    }
    waitingForPong.add(ws)
    ws.once('pong', () => waitingForPong.delete(ws))
    ws.ping()
  }
}, 25000)
await attachments(app)
register(app, publish)
const host = process.env.HOST ?? '127.0.0.1',
  port = Number(process.env.PORT ?? 3100)
await app.listen({ host, port })
console.log('LibSpace API · http://' + host + ':' + port)
const stop = scheduler(publish, (err) => app.log.error({ error: String(err) }, '调度失败'))
async function close() {
  clearInterval(keepalive)
  stop()
  for (const ws of app.websocketServer.clients) ws.terminate()
  await app.close()
  await db.end()
}
process.once('SIGTERM', close)
process.once('SIGINT', close)
