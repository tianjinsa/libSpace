<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch, nextTick } from 'vue'
import { Camera } from 'lucide-vue-next'
import { readTerminalFrames } from './terminalScan'

const props = defineProps<{ staff?: boolean; disabled?: boolean; label?: string; autoStart?: boolean }>()
const emit = defineEmits<{ scan: [value: string] }>()
const video = ref<HTMLVideoElement>(),
  scanning = ref(false),
  error = ref('')
let session: AbortController | undefined
function stop() {
  session?.abort()
  session = undefined
  scanning.value = false
}
defineExpose({ stop })
onMounted(() => {
  if (props.autoStart) void scan()
})
onBeforeUnmount(stop)
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) stop()
  },
)
async function scan() {
  if (props.disabled || scanning.value) return
  const { signal } = (session = new AbortController())
  error.value = ''
  scanning.value = true
  await nextTick()
  if (signal.aborted || !video.value) return
  try {
    await readTerminalFrames(video.value, signal, (payload) => {
      const match = payload.match(/^LIBSPACE:(\d{8})(?::([A-F0-9]{32}))?$/)
      const value = match?.[props.staff ? 2 : 1]
      if (!value) {
        error.value = '请扫描馆内公共终端当前显示的签到二维码'
        return
      }
      stop()
      error.value = ''
      emit('scan', value)
    })
  } catch {
    if (signal.aborted) return
    stop()
    error.value = props.staff
      ? '摄像头不可用。请通过 HTTPS 打开员工端并允许相机权限，或联系管理员。'
      : '摄像头不可用。请检查 HTTPS 和相机权限，或输入公共终端上的 8 位动态码。'
  }
}
</script>
<template>
  <video
    v-show="scanning"
    ref="video"
    muted
    autoplay
    playsinline
    style="width: 100%; max-height: 34dvh; border-radius: var(--radius); background: #0f172a"
  ></video>
  <Button v-if="!scanning" type="button" :disabled="disabled" @click="scan"
    ><Camera />{{ label || '打开相机扫码' }}</Button
  >
  <Button v-else type="button" outlined severity="secondary" @click="stop">关闭相机</Button>
  <div v-if="error" role="alert" class="note warn">{{ error }}</div>
</template>
