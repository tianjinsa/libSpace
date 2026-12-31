// Deterministic browser regressions. All API responses are local fixtures,
// including login, and this check never submits a change to a running library.
import { strict as assert } from 'node:assert'
import { chromium } from '@playwright/test'
const root = process.env.APP_URL || 'http://127.0.0.1:5173'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(root).hostname))
const browser = await chromium.launch({
  channel: process.env.BROWSER,
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE,
  args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 850 } })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const now = Date.parse('2026-12-26T22:35:00+08:00')
  await page.clock.setFixedTime(now)
  let socket, reconnectRevision
  await page.routeWebSocket('**/ws', (ws) => {
    socket = ws
    if (reconnectRevision !== undefined)
      ws.send(JSON.stringify({ topics: ['connected'], revision: reconnectRevision }))
  })
  const sample = {
    id: 'A1',
    title: '导航示例',
    author: '测试作者',
    category: '历史',
    isbn: 'demo',
    publisher: '示例',
    summary: '',
    shelf: 'F05-BK007',
    tier: 1,
    span: 1,
    allocated: 7,
    available: 5,
    total: 7,
    borrowed: 2,
    loanCount: 11,
    storage: 0,
    editions: 1,
  }
  const lifts = Object.fromEntries(
    ['EL01', 'EL02', 'EL03'].map((code) => [
      code,
      { floor: 'F01', people: 0, direction: '停靠', door: '关' },
    ]),
  )
  const overview = {
    revision: 1,
    notices: [],
    faults: [],
    closed: [],
    utilities: {},
    emergency: null,
    jobs: [],
    lifts,
    traffic: { running: false, enabled: false, at: now, visits: [], cursor: 1 },
    slots: [
      { target: 'F06-T001-S01', starts: now - 60000, ends: now + 3600000, checked: now, people: 1 },
    ],
    shelves: [{ shelf: sample.shelf, available: 5, allocated: 7, tiers: [5, 0, 0, 0, 0, 0] }],
  }
  const work = {
    id: 'example',
    kind: '保洁',
    target: sample.shelf,
    detail: '清理书架',
    report: '已清洁',
    assignee: 'worker',
    status: '已完成',
    priority: 2,
    weight: 1,
    planned: 1,
    actual: 1,
    version: 2,
    due: now + 3600000,
    created: now - 3600000,
    changed: now,
    completedAt: now,
  }
  let borrowed = 0
  const writes = []
  await page.route('**/api/**', (r) => {
    const req = r.request(),
      url = new URL(req.url()),
      key = url.pathname.slice(5)
    const send = (json) => r.fulfill({ json })
    if (key === 'login') {
      const role = req.postDataJSON().id
      return send({
        user: { id: role, name: '测试', role, skills: '', duty: '工作中', bot: 0 },
        token: 'test-only',
      })
    }
    if (key === 'borrow') {
      borrowed++
      return send({})
    }
    if (req.method() !== 'GET') writes.push(key)
    if (key === 'overview') return send(overview)
    if (key === 'students') return send({ students: [], total: 0, period: 30, nextExpiry: null })
    if (key === 'analytics') {
      const q = url.searchParams,
        source = q.get('source'),
        from = Number(q.get('from')),
        until = Number(q.get('until'))
      const none = { total: 0, elapsed: 0, overdue: 0 }
      return send({
        source,
        from,
        until,
        through: now,
        seats: 1841,
        hours: [],
        bookings: [],
        popular: [],
        categories: [],
        days: Array.from({ length: (until - from) / 86400000 }, (_, i) => ({
          date: from + i * 86400000,
          human: 0,
          sim: i === 0 && source !== 'human' ? 1 : 0,
          tasks: none,
        })),
        completions: { human: none, sim: none },
        kinds: [],
      })
    }
    if (key === 'analytics/records') {
      const q = url.searchParams
      if (
        q.get('metric') !== 'loans' ||
        q.get('source') !== 'sim' ||
        q.get('date') !== q.get('from') ||
        Number(q.get('through')) !== now
      )
        errors.push('丢失统计筛选')
      return send({
        total: 1,
        items: [
          {
            id: 'loan01',
            actor: '测试读者',
            simulated: 1,
            at: Number(q.get('date')),
            target: sample.shelf,
            status: '已归还',
            title: sample.title,
            copyId: 'A1-01',
            returned: now,
          },
        ],
      })
    }
    if (key === 'books') return send({ items: [sample], total: 1, facets: [] })
    if (key === 'shelf-contents') return send({ items: [{ ...sample, restriction: null }] })
    if (key === 'me')
      return send({ stats: { banUntil: 0 }, bookings: [], loans: [], issues: [], holds: [] })
    if (key === 'details') return send({ photos: [], shipments: [], history: [] })
    if (key === 'tasks') {
      const q = url.searchParams
      const done = q.get('state') === '已完成',
        human = q.get('source') === 'human'
      const total = human || !done ? 1 : 96
      const offset = (Number(q.get('page') || 1) - 1) * 48
      const tasks = Array.from({ length: Math.min(48, total) }, (_, i) => ({
        ...work,
        id: 't' + (offset + i),
        status: done ? '已完成' : '待接收',
        simulated: human ? 0 : 1,
      }))
      return send({
        tasks,
        total,
        waiting: 1,
        transfers: 0,
        workers: [{ id: 'worker', name: '测试馆员', skills: '保洁', bot: 0 }],
        claims: [],
        stocks: [],
      })
    }
    errors.push('意外请求 ' + key)
    return r.fulfill({ status: 404, json: {} })
  })
  // A gate is released explicitly so slow machines exercise the same order.
  const delay = async (path, match = () => true) => {
    const release = Promise.withResolvers()
    const mask = '**/api/' + path + '**'
    const handler = async (r) => {
      if (!match(new URL(r.request().url()).searchParams)) return r.fallback()
      await release.promise
      await r.fallback()
    }
    await page.route(mask, handler)
    return {
      async unblock() {
        release.resolve()
        await page.unroute(mask, handler)
      },
    }
  }
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first()
  const choose = async (name, value) => {
    await page.getByRole('combobox', { name, exact: true }).click()
    await page.getByRole('option', { name: value, exact: true }).click()
  }
  const login = async (role, path) => {
    await page.goto(root + '/' + role + '/' + path)
    await page.getByPlaceholder('输入账号').fill(role)
    await page.getByPlaceholder('输入密码').fill('test-only')
    await button('登录').click()
    await page.locator('.page').waitFor()
  }
  // A failed query must not become the legitimate empty response on retry.
  const students = await delay('students')
  await login('admin', 'students')
  assert.equal(await page.locator('html').getAttribute('data-skin'), 'endfield-blue')
  await page.getByText('正在加载预约行为…').waitFor()
  assert.equal(await page.getByText('暂无数据').count(), 0)
  await students.unblock()
  await page.locator('.p-datatable').waitFor()
  const failure = (r) => r.fulfill({ status: 503, json: { message: '测试失败' } })
  await page.route('**/api/students**', failure)
  await page.reload()
  await button('重新加载').waitFor()
  assert.equal(await page.locator('.p-datatable').count(), 0)
  await page.unroute('**/api/students**', failure)
  await button('重新加载').click()
  await page.locator('.p-datatable').waitFor()

  const report = await delay('analytics?')
  await page.goto(root + '/admin/stats')
  await page.getByText('正在加载期间统计…').waitFor()
  assert.equal(await page.locator('.empty-period,.kpi').count(), 0)
  await report.unblock()
  await page.locator('.kpi').first().waitFor()
  await page.route('**/api/analytics?**', failure, { times: 1 })
  await button('人工业务').click()
  await button('重新加载').waitFor()
  assert.equal(await page.locator('.empty-period,.kpi').count(), 0)
  await button('重新加载').click()
  await page.locator('.empty-period').waitFor()
  await button('仿真业务').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.trend').last().locator('.columns button').first().click()
  const drill = page.locator('.operation-dialog')
  await drill.getByText(sample.title).waitFor()
  assert.ok(await page.locator('.page').evaluate((e) => e.scrollWidth <= e.clientWidth))
  assert.ok(await drill.evaluate((e) => e.scrollWidth <= e.clientWidth))
  await drill.locator('article button').click()
  await button('返回统计').click()
  await drill.getByText(sample.title).waitFor()
  assert.equal(await button('仿真业务').getAttribute('aria-pressed'), 'true')
  await page.setViewportSize({ width: 1440, height: 850 })
  const rows = page.locator('.history-list tbody tr')
  await page.goto(root + '/admin/tasks')
  await page.locator('.task-card').waitFor()
  const tabBoxes = () =>
    page.locator('.task-tabs button').evaluateAll((items) =>
      items.map((el) => {
        const r = el.getBoundingClientRect()
        return [r.x, r.y, r.width, r.height]
      }),
    )
  const desktopTabs = await tabBoxes()
  const completed = await delay('tasks?', (q) => q.get('state') === '已完成')
  await button('已完成', page.locator('.tabs')).click()
  await page.getByText('正在加载任务列表…').waitFor()
  assert.equal(await page.locator('.task-card').count(), 0)
  assert.deepEqual(await tabBoxes(), desktopTabs)
  await completed.unblock()
  await rows.first().waitFor()
  assert.equal(await rows.count(), 48)
  assert.deepEqual(await tabBoxes(), desktopTabs)
  const viewport = page.locator('.page')
  const scroll = () => viewport.evaluate((e) => e.scrollTop)
  await viewport.evaluate((e) => (e.scrollTop = 1000))
  const secondPage = page.waitForResponse((r) => {
    const url = new URL(r.url())
    return url.pathname === '/api/tasks' && url.searchParams.get('page') === '2'
  })
  const pageButton = await button('下一页').boundingBox()
  await page.mouse.click(pageButton.x + pageButton.width / 2, pageButton.y + pageButton.height / 2)
  await secondPage
  await rows.first().waitFor()
  assert.equal(await scroll(), 1000)
  // Let the default theme finish sliding in the row before pressing its detail action.
  await rows.nth(19).evaluate(async (row) => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await Promise.all(row.getAnimations({ subtree: true }).map((animation) => animation.finished))
  })
  await button('查看详情', rows.nth(19)).click()
  const location = await scroll()
  const modal = page.locator('.work-dialog')
  await modal.getByText('任务编号 t67').waitFor()
  await button('位置与路线', modal).click()
  await button('返回任务').waitFor()
  await page.goBack()
  await modal.getByText('任务编号 t67').waitFor()
  assert.equal(await scroll(), location)
  assert.equal(await page.locator('.p-paginator-page[aria-current="page"]').innerText(), '2')
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  const late = await delay('tasks?', (q) => q.get('source') === 'sim')
  const requested = page.waitForRequest((r) => r.url().includes('source=sim'))
  await choose('任务来源', '仿真业务')
  await requested
  await choose('任务来源', '人工业务')
  await rows.first().waitFor()
  const response = page.waitForResponse((r) => r.url().includes('source=sim'))
  await late.unblock()
  await (await response).finished()
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(await rows.count(), 1)
  assert.match(await rows.first().innerText(), /人工/)
  await button('查看详情', rows.first()).click()
  const locations = await delay('overview?', (q) => q.get('topics')?.includes('study'))
  const tiers = await delay('shelf-contents?', (q) => q.get('id') === sample.shelf)
  await button('位置与路线', modal).click()
  await page.getByText('正在加载楼层与实时状态…').waitFor()
  assert.equal(await page.locator('.shelf-numbers').count(), 0)
  await locations.unblock()
  await page.getByText('正在加载书架分层…').waitFor()
  assert.equal(await page.locator('.shelf-elevation').count(), 0)
  await tiers.unblock()
  await page.locator('.shelf-elevation').getByText('5 / 7 / 12').waitFor()
  await button('返回任务').click()
  await modal.waitFor()
  assert.match(await page.locator('.job-search').innerText(), /人工业务/)
  assert.equal(await page.locator('.tabs .active').innerText(), '已完成')
  await page.keyboard.press('Escape')
  await button('新建任务').click()
  await page.getByPlaceholder('说明处理范围、要求与注意事项').fill('无位置时禁止创建')
  assert.equal(await button('创建任务').isEnabled(), false)

  const map = await delay('overview?', (q) => q.get('topics')?.includes('study'))
  await page.goto(root + '/admin/map?floor=F06')
  await page.getByText('正在加载楼层与实时状态…').waitFor()
  assert.equal(await page.locator('.map-numbers').count(), 0)
  await map.unblock()
  assert.match(await page.locator('.map-numbers').first().innerText(), /487\s*\/\s*488/)

  const seats = await delay('overview?', (q) => q.get('topics')?.includes('study'))
  await login('student', 'study')
  await page.getByText('正在加载预约时段…').waitFor()
  assert.equal(await page.locator('.study-summary').count(), 0)
  await seats.unblock()
  const count = page.locator('.study-summary h2')
  const before = await count.innerText()
  assert.match(before, /1840 个匹配座位/)
  assert.equal(await page.locator('.csv-action').count(), 0)
  const time = page.getByRole('combobox', { name: '开始时间', exact: true })
  assert.equal(await time.innerText(), '22:45')
  await button('选择预约').click()
  await page.locator('.times button').filter({ hasText: '23:45' }).click()
  await page.locator('.chosen-time').filter({ hasText: '23:45' }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.chosen-time').waitFor({ state: 'hidden' })
  assert.equal(await time.innerText(), '22:45')
  assert.equal(await count.innerText(), before)
  await page.goto(root + '/student/books')
  await page.locator('.book-face').first().waitFor()
  assert.equal(await page.locator('.csv-action').count(), 0)
  await page.locator('.book-face').first().click()
  await button('模拟扫码借阅').click()
  await button('确认借阅').waitFor()
  assert.equal(borrowed, 0)
  await button('取消', page.locator('.p-dialog:visible').last()).click()
  await button('确认借阅').waitFor({ state: 'hidden' })
  assert.equal(borrowed, 0)
  await button('模拟扫码借阅').click()
  const loan = page.waitForResponse((r) => r.url().endsWith('/api/borrow'))
  await button('确认借阅').click()
  await loan
  assert.equal(borrowed, 1)

  // Appearance is browser-local. Exercise the actual portal, responsive controls
  // and navigation without changing the library or depending on screenshot timing.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(root + '/admin/tasks')
  const setStyle = async (label) => {
    await button('界面设置').click()
    await button(label).click()
    await page.keyboard.press('Escape')
    await page.locator('.appearance-dialog').waitFor({ state: 'hidden' })
  }
  const fits = (selector) => page.locator(selector).evaluate((e) => e.scrollWidth <= e.clientWidth + 1)
  const edges = () =>
    page.locator('.content').evaluate((e) => {
      const r = e.getBoundingClientRect()
      return [r.left, r.right, getComputedStyle(e).paddingInline]
    })
  await setStyle('简约凌厉')
  await page.locator('.rail nav[data-ink]').waitFor()
  await button('收起侧栏').click()
  assert.ok(await page.locator('.rail').evaluate((e) => e.offsetWidth <= 72))
  await button('展开侧栏').click()
  const taskWidth = await edges()
  await page.setViewportSize({ width: 320, height: 740 })
  assert.equal(await page.locator('.jobs .tabs button').count(), 6)
  assert.ok(await fits('.jobs .tabs'))
  await page.locator('.task-card').first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  const narrowTabs = await tabBoxes()
  const searchBox = await page.locator('.job-search').boundingBox()
  assert.ok(searchBox.height <= 48, '手机任务搜索和来源应在同一行')
  assert.ok((await page.locator('.task-card').first().boundingBox()).height < 150)
  await choose('任务来源', '人工业务')
  await page.locator('.task-results[aria-busy=false]').waitFor()
  const pendingHistory = await delay('tasks?', (q) => q.get('state') === '已完成')
  await button('已完成', page.locator('.tabs')).click()
  await page.getByText('正在加载任务列表…').waitFor()
  assert.deepEqual(await tabBoxes(), narrowTabs)
  await pendingHistory.unblock()
  await rows.first().waitFor()
  assert.deepEqual(await tabBoxes(), narrowTabs)
  assert.equal(await page.locator('.history-tools input[type=date]').first().isVisible(), false)
  await button('筛选排序').click()
  assert.ok(await fits('.history-tools'))
  assert.ok(await page.locator('.history-tools input[type=date]').first().isVisible())
  await button('筛选排序').click()
  for (const i of [5, 1, 2, 3, 0]) {
    await page.locator('.task-tabs button').nth(i).click()
    await page.locator('.task-results[aria-busy=false]').waitFor()
    assert.deepEqual(await tabBoxes(), narrowTabs)
  }
  await page.goto(root + '/admin/map?floor=F06')
  await page.locator('.floor-list[data-ink]').waitFor()
  assert.ok(await fits('.floor-list'))
  assert.equal(await page.locator('.floor-list [aria-current]').innerText(), 'F06')
  await button('地图信息图层').click()
  const layer = button('供电服务', page.locator('.lens-grid'))
  await layer.click()
  assert.equal(await layer.getAttribute('aria-pressed'), 'true')
  assert.deepEqual(
    await layer.evaluate((el) => [
      getComputedStyle(el).borderRadius,
      getComputedStyle(el, '::before').width,
    ]),
    ['0px', '4px'],
  )
  assert.ok(await fits('.layer-panel'))
  await page.keyboard.press('Escape')
  await page.locator('.zone-list button').first().click()
  await page.locator('.place-title').waitFor()
  assert.ok(
    await page
      .locator('.inspector')
      .evaluate((el) => el.getAnimations({ subtree: true }).every((a) => a.id !== 'ef-detail-row')),
  )
  await page.setViewportSize({ width: 1440, height: 850 })
  await page.goto(root + '/admin/stats')
  assert.deepEqual(await edges(), taskWidth)
  await page.goto(root + '/student/books')
  await page.setViewportSize({ width: 320, height: 740 })
  await page.locator('.advanced-btn').click()
  assert.ok(await fits('.search-panel'))
  assert.ok(await fits('.page'))
  assert.ok(await page.locator('.advanced-btn').evaluate((e) => e.offsetHeight < 60))
  await page.goto(root + '/student/study')
  const more = button('更多筛选')
  await more.click()
  assert.ok(await fits('.filter-grid'))
  const seatType = page.getByRole('combobox', { name: '座位类型' })
  assert.ok(await seatType.isVisible())
  await button('收起筛选').click()
  assert.equal(await seatType.isVisible(), false)
  assert.ok(await page.locator('.available-only').isVisible())
  const date = page.getByRole('combobox', { name: '预约日期', exact: true })
  await date.click()
  const popup = page.locator('.p-select-overlay')
  await popup.waitFor()
  assert.deepEqual(
    await popup.evaluate((e) => [
      getComputedStyle(e).borderRadius,
      getComputedStyle(e, '::before').backgroundColor,
      e.getAnimations().length,
    ]),
    ['0px', 'rgb(0, 97, 213)', 0],
  )
  const initialDay = await date.innerText()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await popup.waitFor({ state: 'hidden' })
  assert.notEqual(await date.innerText(), initialDay)
  await setStyle('LibSpace 经典')
  assert.equal(await page.locator('html').getAttribute('data-skin'), null)
  assert.equal(await page.locator('[data-ink]').count(), 0)
  await page.reload()
  await page.locator('.study').waitFor()
  assert.equal(await page.locator('html').getAttribute('data-skin'), null)

  // A first greeting and an already-covered change must not launch more
  // queries. A newer change during a slow read still needs another request.
  const reads = []
  let revision = 30
  const announce = (topic, version) =>
    socket.send(JSON.stringify({ topics: [topic], revision: version }))
  await page.route('**/api/**', (r) => {
    const url = new URL(r.request().url())
    if (url.pathname === '/api/me') errors.push('预约页重复拉取个人记录')
    if (url.pathname !== '/api/overview') return r.fallback()
    const params = url.searchParams
    const version = params.get('slotSince') === '30' ? 31 : revision
    reads.push(params)
    return r.fulfill({
      json: {
        ...overview,
        revision: version,
        slotCursor: version,
        ...(params.has('slotSince') ? { slots: [], removedSlots: [] } : {}),
        myStudy: { stats: { banUntil: version === 32 ? now + 60000 : 0 }, bookings: [] },
      },
    })
  })
  await page.reload()
  await page.locator('.study-summary').waitFor()
  announce('connected', revision)
  announce('study', revision)
  await page.waitForTimeout(300)
  assert.equal(reads.length, 1)
  assert.equal(reads[0].get('mine'), '1')
  const slow = await delay('overview?', (q) => q.get('slotSince') === '30')
  const pending = page.waitForRequest((r) => r.url().includes('slotSince=30'))
  announce('study', ++revision)
  await pending
  announce('study', ++revision)
  await page.waitForTimeout(270)
  await slow.unblock()
  await page.getByText(/因未到次数达到限制/).waitFor()
  assert.equal(reads[1].get('slotSince'), '30')
  assert.equal(reads[2].get('slotSince'), '31')
  // All background updates should be covered by one refresh on return.
  const visibility = (hidden) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await visibility(true)
  announce('study', ++revision)
  await page.waitForTimeout(270)
  announce('study', ++revision)
  await page.waitForTimeout(270)
  assert.equal(reads.length, 3)
  await visibility(false)
  await page.getByText(/因未到次数达到限制/).waitFor({ state: 'hidden' })
  assert.equal(reads.length, 4)
  assert.equal(reads[3].get('slotSince'), '32')
  // A reconnect covers possible gaps even if the server revision is unchanged.
  reconnectRevision = revision
  const reconnected = page.waitForResponse((r) => r.url().includes('slotSince=34'))
  await socket.close()
  await reconnected
  assert.equal(reads.length, 5)
  assert.equal(reads[4].get('mine'), '1')
  // A paged list can finish before the first greeting. Only replay its
  // request if a commit was missed between the request and the greeting.
  reconnectRevision = undefined
  const pages = []
  await page.route('**/api/students?**', (r) => {
    pages.push(r.request())
    return r.fulfill({
      headers: { 'X-LibSpace-Revision': String(revision) },
      json: { students: [], total: 0, period: 30, nextExpiry: null },
    })
  })
  await page.goto(root + '/admin/students')
  await page.locator('.p-datatable').waitFor()
  announce('connected', revision)
  await page.waitForTimeout(300)
  assert.equal(pages.length, 1)
  assert.equal(pages[0].headers()['x-libspace-start'], '1')
  assert.equal(new URL(pages[0].url()).searchParams.get('page'), '1')
  await page.reload()
  await page.locator('.p-datatable').waitFor()
  assert.equal(pages.length, 2)
  const missed = page.waitForResponse((r) => r.url().includes('/api/students?'))
  announce('connected', ++revision)
  await missed
  assert.equal(pages.length, 3)
  assert.equal(pages[2].headers()['x-libspace-start'], undefined)
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  console.log(
    '异步加载、失败重试、乱序筛选、统计下钻、任务返回、预约草稿、借阅确认、主题适配及增量同步检查通过',
  )
} finally {
  await browser.close()
}
