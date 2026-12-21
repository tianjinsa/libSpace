<script setup lang="ts">
import { ref, onBeforeUnmount, watch, nextTick } from 'vue'
import { Camera, ScanLine } from 'lucide-vue-next'
import { useApp } from '../store'
const id = defineModel<string>({ required: true })
const a = useApp(),
  video = ref<HTMLVideoElement>(),
  code = ref(''),
  scanning = ref(false),
  error = ref('')
let controls: { stop: () => void } | undefined,
  seq = 0
function stop() {
  seq++
  controls?.stop()
  controls = undefined
  const stream = video.value?.srcObject as MediaStream | null
  stream?.getTracks().forEach((t) => t.stop())
  scanning.value = false
}
watch(id, () => {
  stop()
  code.value = ''
  error.value = ''
})
onBeforeUnmount(stop)
async function submit() {
  if (!/^\d{8}$/.test(code.value)) return
  stop()
  if (await a.act('check-in', { id: id.value, code: code.value }, '签到成功，使用时间以原预约为准'))
    id.value = ''
}
async function scan() {
  stop()
  error.value = ''
  scanning.value = true
  await nextTick()
  const n = seq
  try {
    if (!window.isSecureContext || !navigator.mediaDevices) throw new Error()
    const { BrowserQRCodeReader } = await import('@zxing/browser')
    if (n !== seq) return
    const reader = new BrowserQRCodeReader()
    const controller = await reader.decodeFromConstraints(
      { video: { facingMode: { ideal: 'environment' } } },
      video.value!,
      (result) => {
        if (!result || n !== seq) return
        const match = result.getText().match(/^LIBSPACE:(\d{8})$/)
        if (match) {
          code.value = match[1]
          void submit()
        } else error.value = '请扫描馆内公共终端的签到二维码'
      },
    )
    if (n !== seq) controller.stop()
    else controls = controller
  } catch {
    if (n === seq) {
      stop()
      error.value = '摄像头不可用。请检查 HTTPS 和相机权限，或输入公共终端上的 8 位动态码。'
    }
  }
}
</script>
<template>
  <Dialog modal :visible="!!id" header="扫码签到" @update:visible="id = ''">
    <div class="form">
      <p class="muted">请前往一层公共终端，扫描屏幕上的动态二维码。动态码会定期更新。</p>
      <video
        v-show="scanning"
        ref="video"
        muted
        autoplay
        playsinline
        style="width: 100%; max-height: 34dvh; border-radius: 12px; background: #0f172a"
      ></video>
      <Button v-if="!scanning" @click="scan"><Camera />打开相机扫码</Button>
      <Button v-else outlined severity="secondary" @click="stop">关闭相机</Button>
      <div v-if="error" class="note warn">{{ error }}</div>
      <hr />
      <form class="form" @submit.prevent="submit">
        <label
          >手动输入终端动态码<InputText
            v-model="code"
            inputmode="numeric"
            maxlength="8"
            pattern="[0-9]{8}"
            placeholder="8 位动态码"
            autocomplete="off"
        /></label>
        <Button outlined type="submit" :loading="a.pending" :disabled="!/^\d{8}$/.test(code)"
          ><ScanLine />验证并签到</Button
        >
      </form>
    </div>
  </Dialog>
</template>
