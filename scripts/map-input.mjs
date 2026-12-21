import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const base = process.env.APP_URL || 'http://127.0.0.1:5173'
assert.equal(new URL(base).hostname, '127.0.0.1', '只在本机演示环境提交演示账号')
await mkdir('.tmp/screens', { recursive: true })
const browser = await chromium.launch({
  channel: process.env.BROWSER,
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE,
  args: ['--enable-unsafe-swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1620, height: 1020 } })
  const error = []
  p.on('pageerror', (e) => {
    console.error(e)
    error.push(e)
  })
  p.on('console', (e) => {
    if (e.type() === 'error') console.error(e.text())
  })
  p.setDefaultTimeout(4800)
  const zoom = async () => parseInt(await p.locator('.zoom-buttons small').innerText())
  const snap = async (n) => {
    await p.mouse.move(0, 0)
    await p.waitForTimeout(485)
    await p.screenshot({ path: '.tmp/screens/input-' + n + '.png' })
    console.log(n, await zoom())
  }
  const go = async (url) => {
    await p.goto(base + url)
    await p.locator('.plan canvas').waitFor()
    await p.waitForTimeout(620)
  }
  await go('/kiosk/map?id=F07-T016-S01')
  const rect = await p.locator('.plan canvas').boundingBox()
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2
  const initial = await zoom()
  const pick = async (xx, yy) => {
    await p.getByTitle('关闭详情').click()
    await p.getByTitle('关闭详情').waitFor({ state: 'hidden' })
    await p.mouse.click(xx, yy)
    await p.locator('.inspector h2').filter({ hasText: 'T016-S01' }).waitFor()
    await p.waitForTimeout(350)
    assert.equal(await zoom(), initial)
  }
  await pick(x, y)
  await p.mouse.move(x, y)
  await p.mouse.down({ button: 'right' })
  await p.mouse.move(x - Math.PI / 6 / 0.007, y, { steps: 6 })
  await p.mouse.up({ button: 'right' })
  await pick(x, y)
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + 74, y + 25, { steps: 6 })
  await p.mouse.up()
  await pick(x + 74, y + 25)
  await p.getByText('查看路线', { exact: true }).click()
  await snap('rotate')
  assert.equal(await zoom(), initial)
  await p.getByText('收起路线', { exact: true }).click()
  await pick(x + 74, y + 25)
  await p.mouse.wheel(0, -156)
  await p.waitForTimeout(240)
  assert.ok((await zoom()) > initial)
  console.log('旋转、平移、命中与路线视角通过')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.goto(base + '/student/map')
  await p.getByPlaceholder('输入账号').fill('student')
  await p.getByPlaceholder('输入密码').fill(process.env.DEMO_PASSWORD)
  await p.getByRole('button', { name: '登录' }).click()
  await p.locator('.plan canvas').waitFor()
  await go('/student/map?id=F07-T016-S01')
  const book = p.getByRole('button', { name: '预约', exact: true })
  if (await p.locator('.inspector .note.warn').count()) {
    const disabled = await p.locator('.inspector').innerText()
    if (disabled.includes('故障停用')) assert.ok(await book.isDisabled())
  }
  await go('/student/map?id=' + encodeURIComponent(process.env.MAP_TEST_SEAT || 'F03-T001-S01'))
  await snap('mobile-seat')
  await book.click()
  await p.locator('.p-dialog').getByText('确认预约信息', { exact: true }).waitFor()
  assert.ok(p.url().includes('/student/map'))
  await snap('mobile-book')
  await p.keyboard.press('Escape')
  await go('/student/map?floor=F03')
  const c = await p.context().newCDPSession(p)
  await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 })
  const touch = async (type, pts) =>
    c.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: pts.map(([x, y], id) => ({ x, y, id: id + 1 })),
    })
  await touch('touchStart', [[185, 310]])
  await touch('touchMove', [[190, 320]])
  await touch('touchMove', [[204, 296]])
  await touch('touchEnd', [])
  await touch('touchStart', [
    [155, 440],
    [235, 440],
  ])
  for (let i = 1; i <= 6; i++)
    await touch('touchMove', [
      [155 - i * 12, 440 - i * 5],
      [235 + i * 12, 440 + i * 5],
    ])
  await touch('touchEnd', [])
  await snap('mobile')
  assert.ok((await zoom()) > 200)
  assert.equal(await p.getByTitle('关闭详情').count(), 0)
  assert.equal(error.length, 0)
  console.log('手机预约弹窗和触控组合手势通过')
} finally {
  await browser.close()
}
