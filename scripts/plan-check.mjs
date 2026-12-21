import { chromium } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { mkdir } from 'node:fs/promises'
const root = process.env.APP_URL || 'http://127.0.0.1:5173'
assert.equal(new URL(root).hostname, '127.0.0.1', '只在本机演示环境提交演示账号')
await mkdir('.tmp/screens', { recursive: true })
const browser = await chromium.launch({
  channel: process.env.BROWSER,
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--enable-precise-memory-info'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1550, height: 960 } })
  const errors = []
  page.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.message.slice(0, 200))
  })
  page.on('console', (entry) => {
    if (entry.type() === 'error' && !entry.text().includes('net::ERR_FAILED'))
      errors.push(entry.text().slice(0, 180))
  })
  page.setDefaultTimeout(9000)
  await page.goto(root + '/admin')
  await page.getByPlaceholder('输入账号').fill('admin')
  await page.getByPlaceholder('输入密码').fill(process.env.DEMO_PASSWORD)
  await page.getByRole('button', { name: '登录' }).click()
  await page.locator('.plan canvas').waitFor()
  async function snap(name) {
    await page.mouse.move(0, 0)
    await page.waitForTimeout(520)
    console.log(
      name,
      '页面 JS 堆 MiB',
      await page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576)),
    )
    await page.screenshot({ path: '.tmp/screens/plan-' + name + '.png' })
  }
  async function floor(f) {
    await page.locator('.floor-list button').getByText(f, { exact: true }).click()
    await page.locator('.floor-title span').getByText(f, { exact: true }).waitFor()
  }
  async function find(name) {
    await page.getByLabel('地图搜索').fill(name)
    await page.locator('.suggest button').first().click()
  }
  assert.equal(await page.locator('button.quick-place').filter({ hasText: '号电梯' }).count(), 3)
  await snap('6')
  await page.getByTitle('展开大图').click()
  await snap('large')
  await page.getByTitle('退出大图').click()
  await page.getByTitle('放大', { exact: true }).click()
  await page.locator('.zoom-buttons small').filter({ hasText: '125%' }).waitFor()
  const rect = await page.locator('.plan canvas').boundingBox()
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 85, y - 52, { steps: 6 })
  await page.mouse.up()
  await page.getByTitle('重置视角').click()
  await page.getByRole('button', { name: '3D' }).click()
  await page.getByText('加载 3D 地图').click()
  await page.locator('.three-viewport canvas').waitFor()
  await snap('6-3d')
  await page.getByRole('button', { name: '2D', exact: true }).click()
  await page.locator('.plan canvas').waitFor()
  for (const f of ['F07', 'F02', 'B01', 'F01', 'F03', 'F04', 'F05', 'F08']) {
    await floor(f)
    if (['F02', 'F07', 'F08'].includes(f)) await snap(f)
  }
  await find('B01-BK001')
  await page.getByText('册，含预留及补货副本', { exact: false }).waitFor()
  await snap('internal')
  await find('F03-BK001')
  await page.locator('.shelf-elevation button').first().waitFor()
  assert.equal(await page.locator('.shelf-elevation button').count(), 6)
  await page.locator('.shelf-elevation button').nth(3).click()
  await page.getByText('第 3 层 ·', { exact: false }).first().waitFor()
  await snap('shelf')
  await find('馆长办公室')
  await page.getByText('查看路线').click()
  await page.locator('.inspector .note').filter({ hasText: '沿指示线前往 F01-OF001' }).waitFor()
  await snap('office')
  await find('F06-EL02')
  await page.locator('.inspector h2').filter({ hasText: '2 号电梯' }).waitFor()
  await page.getByRole('button', { name: '暂停开放', exact: true }).click()
  await page.getByText('这部电梯在所有楼层', { exact: false }).waitFor()
  await page.locator('.p-dialog').getByRole('button', { name: '返回' }).click()
  await snap('lift')
  await find('F06-T054-S04')
  await page.getByText('临窗沙发席 T054-S04', { exact: true }).waitFor()
  await page.mouse.move(0, 0)
  await snap('salon')
  const selectedScale = await page.locator('.zoom-buttons small').innerText()
  await page.getByRole('button', { name: '3D' }).click()
  await page.locator('.three-viewport canvas').waitFor()
  await snap('salon-3d')
  assert.equal(await page.locator('.zoom-buttons small').innerText(), selectedScale)
  await page.getByRole('button', { name: '2D', exact: true }).click()
  await page.locator('.plan canvas').waitFor()
  await find('F07-T016-S01')
  await page.locator('.inspector h2').filter({ hasText: 'T016-S01' }).waitFor()
  await page.waitForTimeout(430)
  const originalZoom = await page.locator('.zoom-buttons small').innerText()
  await page.getByText('查看路线', { exact: true }).click()
  await page.locator('.inspector .note').filter({ hasText: '沿指示线前往 F07-T016-S01' }).waitFor()
  await snap('east')
  assert.equal(await page.locator('.zoom-buttons small').innerText(), originalZoom)
  await page.getByText('安排任务').click()
  await page.locator('.p-dialog').getByText('新建后勤任务', { exact: true }).waitFor()
  assert.ok(page.url().includes('/admin/map'))
  assert.ok((await page.locator('.p-dialog').innerText()).includes('F07-T016-S01'))
  await page.keyboard.press('Escape')
  await page.locator('.p-dialog').waitFor({ state: 'hidden' })
  await page.getByText('收起路线', { exact: true }).click()
  await page.getByText('查看路线', { exact: true }).waitFor()
  assert.equal(await page.locator('.zoom-buttons small').innerText(), originalZoom)
  await page.getByLabel('地图搜索').fill('F07-T051-S06')
  await page.locator('.suggest button').first().click()
  await page.getByText('查看路线').click()
  await page.getByRole('combobox', { name: '导览起点' }).click()
  const lifts = page.getByRole('option', { name: /号电梯/ })
  const name = (await lifts.last().innerText()).trim()
  await lifts.last().click()
  await page
    .locator('.inspector .note')
    .filter({ hasText: '从' + name + '沿指示线' })
    .waitFor()
  await page.getByRole('button', { name: '显示全程' }).click()
  await snap('route')
  await page.getByTitle('聚焦目标').click()
  await snap('focused')
  await page.setViewportSize({ width: 390, height: 844 })
  await snap('mobile')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(root + '/admin/escape?floor=F06')
  await page.locator('.plan canvas').waitFor()
  const exits = await page.locator('.inspector .good').allTextContents()
  assert.ok(exits.length > 0 && exits.every((text) => text.includes('楼梯') && !text.includes('电梯')))
  await snap('escape')
  await page.goto(root + '/admin/map?floor=F06')
  await page.locator('.plan canvas').waitFor()
  await page.route('**/ThreeView-*.js', (route) => route.abort())
  await page.getByRole('button', { name: '3D' }).click()
  await page.getByText('加载 3D 地图').click()
  await page.getByText('无法下载 3D 模块', { exact: false }).waitFor()
  await page.locator('.plan canvas').waitFor()
  assert.deepEqual(errors, [])
  console.log('九层切换、平移、缩放、3D 展示与下载失败回退、座位搜索与路线检查通过')
} finally {
  await browser.close()
}
