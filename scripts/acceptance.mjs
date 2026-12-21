// Bounded development-only exercise. Uses real demo accounts and leaves traceable demo activity.
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { writeFile, mkdir } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { platform, arch, cpus } from 'node:os'
const root = process.env.API_URL || 'http://127.0.0.1:3100'
assert.equal(new URL(root).hostname, '127.0.0.1')
assert.equal(process.env.NODE_ENV === 'production', false)
assert.equal(process.argv.includes('--local-demo'), true, '仅允许在本机演示环境显式运行 --local-demo')
const minutes = Number(process.argv.find((s) => s.startsWith('--steady-minutes='))?.split('=')[1] ?? 0)
assert.ok(Number.isInteger(minutes) && minutes >= 0 && minutes <= 120)
const output = '.tmp/measure-' + Date.now() + '.json'
const results = {
  platform: platform(),
  arch: arch(),
  cpu: cpus()[0].model,
  node: process.version,
  events: [],
  phases: [],
}
let stopRequested = false
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    stopRequested = true
  })
const sockets = []
let running = false,
  original,
  admin,
  reader
const call = async (path, data, key, requestId = randomUUID(), expected = 200) => {
  const response = await fetch(root + '/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      ...(key ? { authorization: 'Bearer ' + key } : {}),
      ...(data !== undefined
        ? { 'idempotency-key': requestId, 'content-type': 'application/json' }
        : {}),
    },
    body: JSON.stringify(data),
  })
  const out = await response.json()
  assert.equal(response.status, expected, path + ' ' + response.status + ' ' + (out.message || ''))
  return out
}
const login = async (id) => (await call('login', { id, password: process.env.DEMO_PASSWORD })).token
function phase(name, details = {}) {
  const now = Date.now()
  if (results.phases.length) results.phases.at(-1).end = now
  results.phases.push({ name, start: now, ...details })
  console.log(name, new Date(now).toISOString())
}
async function simulation(config) {
  const { running: enabled, mode, speed, population } = config
  await call('simulation', { mode, speed, population, running: enabled }, admin)
  running = enabled
}
try {
  phase('正常操作')
  admin = await login('admin')
  const [s1, s2, staff] = await Promise.all(['student', 'student2', 'staff'].map(login))
  const state = await call('admin', undefined, admin)
  original = state.world.simulation
  results.original = original
  assert.equal(original.running, false, '请先暂停当前仿真')
  await call('admin', undefined, s1, undefined, 403)
  await call('tasks', undefined, undefined, undefined, 401)
  await call('terminal/code', undefined, s1, undefined, 403)
  await call('storage?id=B01-BK001', undefined, s1, undefined, 403)
  const internal = await call('storage?id=B01-BK001', undefined, admin)
  assert.ok(internal.count && internal.items.length)
  const liftState = await call('overview?topics=lifts')
  assert.deepEqual(Object.keys(liftState).sort(), ['lifts', 'revision'])
  assert.equal(Object.keys(liftState.lifts).length, 3)
  const catalogue = await call('books?q=' + encodeURIComponent('人工智能'))
  const available = catalogue.items.find((b) => b.available > 0)
  assert.ok(available)
  const locations = await call('overview')
  assert.equal(
    locations.shelves.some((s) => s.shelf.startsWith('B01')),
    false,
  )
  results.publicShelves = locations.shelves.length
  results.seats = state.stats.usage
  results.liftBytes = JSON.stringify(liftState).length
  results.snapshotBytes = Buffer.byteLength(JSON.stringify(locations))
  await sleep(900)
  phase('多端连接', { connections: 16 })
  let pushes = 0
  await Promise.all(
    Array.from(
      { length: 16 },
      () =>
        new Promise((resolve, reject) => {
          const ws = new WebSocket(root.replace('http', 'ws') + '/ws')
          sockets.push(ws)
          ws.onmessage = (e) => {
            const payload = JSON.parse(e.data)
            if (payload.topics.includes('connected')) resolve()
            else pushes++
          }
          ws.onerror = reject
        }),
    ),
  )
  await Promise.all(Array.from({ length: 16 }, () => call('overview')))
  await sleep(800)
  phase('并发业务')
  const quarter = 15 * 60 * 1000
  const starts = Math.ceil(Date.now() / quarter) * quarter,
    target = 'F06-T010-S02',
    ends = starts + 3600000
  const request = { target, starts, ends, people: 1, needPower: true }
  const key = randomUUID()
  const outcomes = await Promise.allSettled([s1, s2].map((t) => call('reserve', request, t, key)))
  assert.equal(outcomes.filter((v) => v.status === 'fulfilled').length, 1)
  const idx = outcomes.findIndex((v) => v.status === 'fulfilled')
  reader = [s1, s2][idx]
  assert.match(outcomes[1 - idx].reason.message, /409/)
  const booked = outcomes[idx].value
  assert.deepEqual(await call('reserve', request, reader, key), booked)
  const kiosk = await call('terminal/unlock', { pin: process.env.KIOSK_PIN })
  const qr = await call('terminal/code', undefined, kiosk.token)
  const valid = { id: booked.id, code: qr.code }
  const checks = await Promise.allSettled([
    call('check-in', valid, reader),
    call('check-in', valid, reader),
  ])
  assert.equal(checks.filter((r) => r.status === 'fulfilled').length, 1)
  const publicState = await call('overview')
  assert.ok(publicState.slots.find((s) => s.target === target && s.checked))
  assert.equal(
    publicState.slots.some((s) => 'userId' in s),
    false,
  )
  assert.equal(publicState.jobs.length, 0)
  await call('release', { id: booked.id }, reader)
  await call('terminal/lock', {}, kiosk.token)
  await call('terminal/code', undefined, kiosk.token, undefined, 403)
  const actionId = randomUUID(),
    params = { id: available.id }
  const [a, b] = await Promise.all([
    call('borrow', params, s1, actionId),
    call('borrow', params, s1, actionId),
  ])
  assert.equal(a.id, b.id)
  await call('return', { id: a.id }, s1)
  const issue = await call(
    'issue',
    { target, kind: '供电', detail: '东侧桌面供电时断时续 · ' + new Date().toLocaleTimeString('zh-CN') },
    s1,
  )
  const readTask = async () =>
    (await call('tasks', undefined, staff)).tasks.find((t) => t.id === issue.task)
  const t = await readTask()
  assert.ok(t)
  const act = async (action, version, extra = {}) =>
    call('operate', { id: t.id, action, version, ...extra }, staff)
  await act('接收', 0)
  await act('开始', 1)
  await sleep(650)
  phase('照片上传')
  const photo = new FormData()
  const sample = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4z8DwHwAFgAI/ScL1kwAAAABJRU5ErkJggg==',
    'base64',
  )
  photo.append('photo', new Blob([sample], { type: 'image/png' }), 'demo.png')
  const upload = await fetch(root + '/api/photo/' + t.id, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + staff },
    body: photo,
  })
  assert.equal(upload.status, 200, 'photo ' + upload.status)
  const file = await upload.json()
  const download = await fetch(root + '/api/photo/' + file.id, {
    headers: { authorization: 'Bearer ' + admin },
  })
  assert.equal(download.status, 200)
  assert.equal((await download.arrayBuffer()).byteLength, sample.length)
  await call('photo/' + file.id, undefined, s1, undefined, 403)
  await sleep(600)
  phase('业务撤回和通知')
  await act('完成', 2, { report: '校正电源模块，设备恢复正常', actual: 1, resolved: true })
  assert.equal((await readTask()).status, '已完成')
  await call('undo', { id: t.id, version: 3 }, staff)
  assert.equal((await readTask()).status, '执行中')
  const details = await call('details?id=' + t.id, undefined, staff)
  assert.equal(details.photos.length, 1)
  assert.ok((await call('related?target=' + target, undefined, s1)).some((i) => i.id === issue.id))
  await act('完成', 4, { report: '复查供电正常，已恢复', resolved: true })
  assert.ok(pushes >= 16)
  results.pushes = pushes
  console.log('业务与并发校验通过，共收到', pushes, '次推送')
  await sleep(700)
  for (const [name, mode, speed, seconds] of [
    ['普通仿真', '普通工作日', 2, 50],
    ['高频仿真', '考试周', 10, 75],
    ['集中维修', '集中维修', 8, 40],
    ['高借阅', '高借阅需求', 6, 30],
    ...(minutes ? [['持续运行', '普通工作日', 1, minutes * 60]] : []),
  ]) {
    phase(name, { mode, speed, seconds, population: 120 })
    await simulation({ mode, speed, population: 120, running: true })
    const baseline = (await call('control', undefined, admin)).world.simulation
    Object.assign(results.phases.at(-1), { initialEvents: baseline.events })
    await writeFile(output, JSON.stringify(results, null, 2))
    const interval = name === '持续运行' ? 30 : 5
    for (let i = 0; i < seconds / interval && !stopRequested; i++) {
      await sleep(interval * 1000)
      if (name === '持续运行' && i % 10 === 9)
        console.log('持续运行已过', Math.round(((i + 1) * interval) / 60), '分钟')
      await Promise.all([
        call('overview'),
        call('books?q=' + encodeURIComponent('历史')),
        call('me', undefined, s1),
        call('tasks', undefined, staff),
      ])
    }
    const status = await call('admin', undefined, admin)
    const events = status.world.simulation.events - baseline.events
    assert.ok(events > 0)
    results.events.push({
      name,
      events,
      occupied: status.stats.service.occupied,
      completed: (status.world.simulation.completed ?? 0) - (baseline.completed ?? 0),
      attempts: (status.world.simulation.attempts ?? 0) - (baseline.attempts ?? baseline.events),
      openSockets: sockets.filter((s) => s.readyState === 1).length,
      books: status.stats.books,
      tasks: status.stats.tasks,
    })
    console.log(name, '完成', events, '个事件')
    if (stopRequested) break
    await writeFile(output, JSON.stringify(results, null, 2))
  }
  await simulation(original)
  phase('结束')
  results.totalPushes = pushes
  results.final = (await call('control', undefined, admin)).world.simulation
  assert.equal(results.final.running, false)
  console.log('采样阶段记录', output)
} finally {
  if (running && original) await simulation(original).catch(console.error)
  for (const ws of sockets) ws.close()
  await mkdir('.tmp', { recursive: true })
  await writeFile(output, JSON.stringify(results, null, 2))
}
