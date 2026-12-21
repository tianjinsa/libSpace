import { chromium } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
const host = process.env.APP_URL || 'http://127.0.0.1:5173'
const output = '.tmp/screens'
await mkdir(output, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.BROWSER,
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE,
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})
let errors = []
try {
  for (const [id, w, h, pages] of [
    ['admin', 1440, 900, ['map', 'books', 'manage', 'stats', 'tasks', 'students']],
    ['student', 390, 844, ['books', 'study', 'records', 'map']],
    ['staff', 375, 812, ['tasks', 'supplies']],
    ['kiosk', 1280, 820, ['map', 'qr', 'study']],
  ]) {
    const page = await browser.newPage({
      viewport: { width: w, height: h },
      hasTouch: w < 600,
      deviceScaleFactor: 1,
    })
    page.setDefaultTimeout(7000)
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error('JS', id, e.message.slice(0, 200))
    })
    page.on('response', (res) => {
      if (res.status() >= 400) console.error('HTTP', res.status(), res.url())
    })
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 240))
    })
    const assets = []
    page.on('request', (r) => assets.push(r.url()))
    await page.goto(host + '/' + id)
    if (id !== 'kiosk') {
      await page.getByPlaceholder('输入账号').fill(id)
      await page.getByPlaceholder('输入密码').fill(process.env.DEMO_PASSWORD)
      await page.getByRole('button', { name: '登录' }).click()
      await page.locator('.shell').waitFor()
    }
    async function snap(name) {
      await page.waitForTimeout(370)
      const overflow = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.shell,.main,.page,.content,.map-layout,.task-card,.p-dialog,.top',
          ),
        ]
          .filter((x) => x.scrollWidth > x.clientWidth + 3)
          .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
      )
      if (overflow.length) errors.push([id, name, overflow])
      console.log(
        id,
        name,
        await page
          .locator('.page')
          .innerText()
          .then((s) => s.slice(0, 42).replaceAll('\n', ' ')),
        JSON.stringify(overflow),
      )
      await page.screenshot({ path: output + '/' + id + '-' + name + '.png' })
    }
    for (const p of pages) {
      if (!page.url().endsWith('/' + p)) await page.goto(host + '/' + id + '/' + p)
      await page.locator('.page > *').first().waitFor()
      if (p === 'map')
        await page
          .locator('.viewport canvas')
          .waitFor()
          .catch(() => errors.push(id + ' canvas unavailable'))
      if (p === 'qr') {
        await page.getByPlaceholder('终端授权码').fill(process.env.KIOSK_PIN)
        await page.getByText('启用动态签到码').click()
        await page.locator('.digits').waitFor()
      }
      await snap(p)
      if (p === 'map' && id === 'admin') {
        assert.equal(
          assets.some((u) => u.includes('ThreeView')),
          false,
        )
        await page.getByRole('button', { name: '3D' }).click()
        await page.getByText('加载 3D 地图').click()
        await page
          .locator('.three-viewport canvas')
          .waitFor()
          .catch(() => errors.push('three failed'))
        await snap('3d')
        await page.getByRole('button', { name: '2D', exact: true }).click()
        await page.getByLabel('地图搜索').fill('F03-BK003')
        await page.locator('.suggest button').first().click()
        await page.locator('.shelf-elevation button').first().click()
        await page.getByText('查看路线').click()
        await snap('shelf')
        await page.locator('.escape-link').click()
        await snap('escape')
      }
    }
    await page.close()
  }
} finally {
  await browser.close()
  console.log('问题', JSON.stringify(errors))
  if (errors.length) process.exitCode = 1
}
