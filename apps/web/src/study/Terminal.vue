<script setup lang="ts">
import { onBeforeUnmount, ref, computed, onMounted, watch } from 'vue'
import QRCode from 'qrcode'
import { ScanLine, ShieldCheck, LockKeyhole, Clock3 } from 'lucide-vue-next'
import { useApp } from '../store'
const a = useApp(),
  pin = ref(''),
  key = ref(sessionStorage.getItem('ls.terminal') || ''),
  code = ref(''),
  qr = ref(''),
  expires = ref(0),
  seconds = ref(0),
  error = ref(''),
  loading = ref(false)
const remaining = computed(() =>
  Math.min(seconds.value, Math.max(0, Math.ceil((expires.value - a.now) / 1000))),
)
let timer: number,
  request = 0,
  disposed = false
async function unlock() {
  if (!pin.value) return
  loading.value = true
  try {
    const result = await a.api<{ token: string }>('terminal/unlock', { pin: pin.value }, '')
    key.value = result.token
    pin.value = ''
    sessionStorage.setItem('ls.terminal', key.value)
    await refresh()
  } catch (e) {
    a.error(e)
  } finally {
    loading.value = false
  }
}
function lock() {
  clearTimeout(timer)
  request++
  if (key.value) void a.api('terminal/lock', {}, key.value).catch(() => {})
  sessionStorage.removeItem('ls.terminal')
  key.value = ''
  code.value = ''
  qr.value = ''
}
async function refresh() {
  clearTimeout(timer)
  const original = key.value
  if (!original || disposed) return
  const ticket = ++request
  try {
    const start = Date.now()
    const result = await a.api<{
      code: string
      expires: number
      at: number
      seconds: number
      qr: string
    }>('terminal/code', undefined, original)
    if (ticket !== request || disposed) return
    const localExpiry = (start + Date.now()) / 2 + result.expires - result.at
    const url = await QRCode.toDataURL(result.qr, {
      width: 592,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: { dark: '#101a30' },
    })
    if (disposed || ticket !== request) return
    code.value = result.code
    expires.value = localExpiry
    seconds.value = result.seconds
    qr.value = url
    error.value = ''
    timer = window.setTimeout(refresh, Math.max(200, localExpiry - Date.now() + 20))
  } catch (e) {
    if (disposed || ticket !== request) return
    error.value = e instanceof Error ? e.message : '暂时无法发码'
    if (error.value.includes('授权')) lock()
    else if (!disposed) timer = window.setTimeout(refresh, 10000)
  }
}
function resume() {
  if (document.visibilityState === 'visible' && expires.value <= Date.now()) void refresh()
}
watch(
  () => a.stamp('terminal'),
  () => {
    void refresh()
  },
)
onMounted(() => {
  document.addEventListener('visibilitychange', resume)
  void refresh()
})
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(timer)
  document.removeEventListener('visibilitychange', resume)
})
</script>
<template>
  <div class="content terminal">
    <section v-if="key" class="panel code-card">
      <div class="row center primary">
        <ScanLine />
        <h1>到馆签到</h1>
      </div>
      <p>学生扫码签到 · 工作人员按考勤提示扫码打卡</p>
      <template v-if="qr && remaining && !error">
        <img :src="qr" alt="签到动态二维码" />
        <div class="row center muted"><Clock3 />{{ remaining }} 秒后失效 · 每 {{ seconds }} 秒刷新</div>
        <div class="bar">
          <div :style="{ width: (remaining / seconds) * 100 + '%' }"></div>
        </div>
        <small>无法扫码时，在学生端输入本次动态码</small>
        <strong class="digits">{{ code.slice(0, 4) }} {{ code.slice(4) }}</strong>
      </template>
      <p v-else class="note">{{ error || '正在更新动态码…' }}</p>
      <div class="between">
        <small>公共终端 · F01-K01</small
        ><Button text severity="secondary" @click="lock"><LockKeyhole />锁定发码</Button>
      </div>
    </section>
    <form v-else class="panel authorize" @submit.prevent="unlock">
      <div class="icon-box"><ShieldCheck /></div>
      <h1>授权签到终端</h1>
      <p class="muted">请由值班人员在公共设备上输入终端授权码。图书检索、地图与自习资源查询无需授权。</p>
      <InputText
        v-model="pin"
        type="password"
        autocomplete="off"
        aria-label="终端授权码"
        placeholder="终端授权码"
        required
      />
      <Button type="submit" :loading="loading">启用动态签到码</Button>
    </form>
  </div>
</template>
<style scoped>
.terminal {
  display: grid;
  place-items: center;
  min-height: 100%;
  padding-block: 20px;
  background: linear-gradient(135deg, #edf0ff, #f4f8fc 52%, #e1f6f3);
}
.authorize,
.code-card {
  width: min(480px, 100%);
  padding: 32px;
  gap: 18px;
}
.code-card {
  text-align: center;
  gap: 12px;
}
.code-card img {
  width: min(320px, 100%, 40dvh);
  margin: auto;
  display: block;
}
.digits {
  color: var(--primary);
  font-family: Consolas, monospace;
  font-size: clamp(24px, 5vw, 36px);
  letter-spacing: 0.12em;
}
.bar {
  background: var(--line);
  height: 5px;
  border-radius: 5px;
  overflow: hidden;
  margin: 4px 16px;
}
.bar div {
  height: 100%;
  background: var(--teal);
}
.primary svg {
  width: 27px;
  height: 27px;
}
</style>
