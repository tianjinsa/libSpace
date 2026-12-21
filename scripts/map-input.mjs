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
  const checkCanvasGestures = async () => {
    const result = await p.evaluate(() => {
      const canvas = document.querySelector('.viewport canvas')
      const host = getComputedStyle(canvas.closest('.viewport'))
      const types = [
        'touchstart',
        'touchmove',
        'gesturestart',
        'gesturechange',
        'gestureend',
        'contextmenu',
      ]
      const blocked = (el) =>
        types.filter((type) => !el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })))
      return {
        guarded: blocked(canvas).length === types.length,
        outside: ['.map-toolbar', '.inspector'].flatMap((s) => blocked(document.querySelector(s))),
        touch: host.touchAction,
        overscroll: host.overscrollBehavior,
      }
    })
    assert.deepEqual(result, { guarded: true, outside: [], touch: 'none', overscroll: 'none' })
  }
  await go('/kiosk/map?id=F07-T016-S01')
  await checkCanvasGestures()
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
  const pinch = async () => {
    // Wait for the 3D confirmation overlay to finish leaving before sending touch input.
    await p.waitForFunction(() =>
      [155, 235].every((x) => document.elementFromPoint(x, 440)?.matches('.viewport canvas')),
    )
    const scale = await p.evaluate(() => visualViewport.scale)
    const before = await zoom()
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
    await p.waitForTimeout(220)
    const after = await zoom()
    console.log('地图双指缩放', before, after)
    assert.ok(after > before)
    assert.equal(await p.evaluate(() => visualViewport.scale), scale)
  }
  await pinch()
  await snap('mobile')
  assert.ok((await zoom()) > 200)
  assert.equal(await p.getByTitle('关闭详情').count(), 0)
  await p.getByRole('button', { name: '3D', exact: true }).click()
  await p.getByRole('button', { name: '加载 3D 地图' }).click()
  await p.locator('.three-viewport canvas').waitFor({ timeout: 15000 })
  await checkCanvasGestures()
  await pinch()
  assert.equal(error.length, 0)
  console.log('手机预约、2D 和 3D 画布手势、页面缩放与弹层隔离通过')
} finally {
  await browser.close()
}
