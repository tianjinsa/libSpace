// Explicit local demo only. Real API writes, a real QR decoder and an emulated camera.
import { chromium } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { mkdir } from 'node:fs/promises'
const root = process.env.APP_URL || 'http://127.0.0.1:5173'
assert.equal(new URL(root).hostname, '127.0.0.1')
assert.equal(process.env.NODE_ENV === 'production', false)
assert.ok(process.argv.includes('--local-demo') && process.env.DEMO_PASSWORD && process.env.KIOSK_PIN)
await mkdir('.tmp/screens', { recursive: true })
const browser = await chromium.launch({
  channel: process.env.BROWSER,
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE,
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
const page = async (mobile = true) => {
  const p = await browser.newPage(
    mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1180, height: 860 } },
  )
  p.setDefaultTimeout(9500)
  p.on('pageerror', (e) => errors.push(e.message.slice(0, 190)))
  return p
}
const button = (p, name) => p.getByRole('button', { name, exact: true })
const snap = async (p, name) => {
  await p.waitForTimeout(370)
  await p.screenshot({ path: '.tmp/screens/flow-' + name + '.png' })
}
async function login(p, path, id) {
  await p.goto(root + path)
  await p.getByPlaceholder('输入账号').fill(id)
  await p.getByPlaceholder('输入密码').fill(process.env.DEMO_PASSWORD)
  await button(p, '登录').click()
  await p.getByPlaceholder('输入账号').waitFor({ state: 'hidden' })
}
const [s, k, w] = await Promise.all([page(), page(false), page()])
let active,
  target,
  punched = false
try {
  await Promise.all([
    login(s, '/student/study', 'student'),
    login(w, '/staff/tasks', 'staff'),
    k.goto(root + '/kiosk/qr'),
  ])
  await button(s, '更多筛选').click()
  await s.getByText('需要电源', { exact: true }).click()
  await s.getByText('环境正常', { exact: true }).click()
  const resource = s
    .locator('.resource')
    .filter({ hasText: '有电源' })
    .filter({ hasText: '选择预约' })
    .first()
  target = await resource.locator('h3').innerText()
  await button(resource, '选择预约').click()
  const quarter = 15 * 60 * 1000
  const options = await s.locator('.times button').allTextContents()
  assert.equal(options.length, 24)
  assert.ok(options.every((t) => /:([03]0|15|45)$/.test(t.trim())))
  await snap(s, 'book')
  const reservation = s.waitForResponse((r) => r.url().endsWith('/api/reserve') && r.status() === 200)
  await button(s, '确认预约').click()
  const booked = await reservation
  active = (await booked.json()).id
  const payload = booked.request().postDataJSON()
  assert.equal(payload.starts % quarter, 0)
  assert.equal(payload.ends % quarter, 0)
  const other = await page(false)
  await other.goto(root + '/kiosk/study?id=' + encodeURIComponent(target))
  await other.locator('.schedule .occupied').first().waitFor()
  await other.locator('.times button.occupied:disabled').first().waitFor()
  await snap(other, 'timeline')
  await other.getByRole('combobox', { name: '选择预约日期' }).click()
  const days = other.getByRole('option')
  assert.equal(await days.count(), 8)
  await days.last().click()
  await other.locator('.periods button').last().click()
  await other.locator('.times button').filter({ hasText: '23:45' }).click()
  await other.locator('.chosen-time').filter({ hasText: '23:45 – 次日 00:45' }).waitFor()
  await snap(other, 'last')
  await other.close()
  console.log('跨端占用、整刻选择与第七天 23:45 可选通过')
  console.log('筛选供电正常的空座并预约', target)
  const booking = s.locator('article').filter({ hasText: target }).first()
  await button(booking, '扫码签到').click()
  await k.getByPlaceholder('终端授权码').fill(process.env.KIOSK_PIN)
  await button(k, '启用动态签到码').click()
  const qr = k.getByAltText('签到动态二维码')
  await qr.waitFor()
  if (await k.locator('.bar div').evaluate((el) => parseFloat(el.style.width) < 20)) {
    const before = await qr.getAttribute('src')
    await k.waitForFunction((prev) => document.querySelector('.code-card img')?.src !== prev, before)
    await qr.waitFor()
  }
  await s.evaluate(
    async (src) => {
      const img = new Image()
      img.src = src
      await img.decode()
      const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 })
      const ctx = canvas.getContext('2d')
      function draw() {
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, 640, 480)
        ctx.drawImage(img, 100, 20, 440, 440)
      }
      draw()
      const stream = canvas.captureStream(10)
      const timer = setInterval(() => (stream.active ? draw() : clearInterval(timer)), 90)
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: async () => stream,
      })
    },
    await qr.getAttribute('src'),
  )
  await button(s, '打开相机扫码').click()
  await booking
    .getByText(/正常签到|迟到签到/)
    .first()
    .waitFor()
  await button(k, '锁定发码').click()
  await k.getByPlaceholder('终端授权码').waitFor()
  console.log('公共终端生成动态二维码，学生浏览器使用模拟摄像头实际解码并签到')
  await snap(s, 'checked')
  const release = booking.getByRole('button', { name: /提前结束|取消预约/ })
  await release.click()
  await release.waitFor({ state: 'hidden' })
  active = undefined
  await w.locator('#my-attendance').waitFor({ state: 'attached' })
  if (!(await w.locator('#my-attendance').isVisible())) await button(w, '考勤打卡').click()
  await w.getByText('我的考勤').waitFor()
  const clockIn = w.getByRole('button', { name: /^(提前)?打卡上班$|^恢复上班$/ })
  if ((await clockIn.isVisible()) && !(await button(w, '打卡下班').isVisible())) {
    await clockIn.click()
    await button(w, '打卡下班').waitFor()
    punched = true
  }
  if (!(await button(w, '打卡下班').isVisible())) throw new Error('请在常规班次时间运行自动派单验收')
  const marker = '移动端验收 ' + Date.now().toString().slice(-8)
  await s.goto(root + '/student/map?id=' + target)
  await button(s, '上报').click()
  await s.getByPlaceholder('请描述现象和影响范围').fill('阅读桌插座接触不良 · ' + marker)
  await button(s, '提交问题').click()
  await s.getByPlaceholder('请描述现象和影响范围').waitFor({ state: 'hidden' })
  await s.goto(root + '/student/records?tab=' + encodeURIComponent('问题上报'))
  await s.getByText(marker, { exact: false }).first().waitFor()
  console.log('释放预约及学生上报', marker)
  await w.getByLabel('任务搜索').fill(marker)
  const job = w.locator('.task-card').filter({ hasText: marker })
  await button(job, '接收').click()
  await button(job, '开始').click()
  await button(job, '完成').waitFor()
  await snap(w, 'task')
  const complete = async (report) => {
    await button(job, '完成').click()
    await w.getByPlaceholder('原因、处理方式、实际结果与异常情况').fill(report)
    await button(w, '提交实际结果').click()
    await w.locator('.undo-banner').filter({ hasText: '已完成' }).waitFor()
    await s.getByText(report, { exact: false }).first().waitFor()
  }
  await complete('已重新插接电源模块，测试供电正常')
  await button(w.locator('.undo-banner'), '撤回').click()
  await complete('复核完毕，插座已恢复正常供电')
  await snap(s, 'resolved')
  assert.deepEqual(errors, [])
  console.log('工作人员手机视口接收、开始、完成、撤回、再次完成，以及学生端实时反馈通过')
} finally {
  try {
    if (punched && (await button(w, '打卡下班').isVisible())) {
      await button(w, '打卡下班').click()
      await w.getByLabel('早退原因', { exact: true }).fill('本地验收结束，演示任务已完成')
      await button(w, '确认下班').click()
      await button(w, '打卡下班').waitFor({ state: 'hidden' })
    }
    if (active) {
      await s.goto(root + '/student/records')
      await s
        .locator('article')
        .filter({ hasText: target })
        .first()
        .getByRole('button', { name: /提前结束|取消预约/ })
        .click({ timeout: 3000 })
      await s.getByText('已释放资源').first().waitFor({ timeout: 3000 })
    }
  } finally {
    if (await button(k, '锁定发码').isVisible()) await button(k, '锁定发码').click()
    await browser.close()
  }
}
