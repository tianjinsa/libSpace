<script setup lang="ts">
import QRCode from 'qrcode'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { ScanLine, CircleCheck, TriangleAlert } from 'lucide-vue-next'
import { useApp } from '../store'
const props = defineProps<{ id: string; title: string; operation: 'borrow' | 'return' }>()
const emit = defineEmits<{ close: []; done: [] }>()
const a = useApp(),
  qr = ref(''),
  step = ref(0),
  error = ref('')
const verb = props.operation === 'borrow' ? '借阅' : '归还'
const phases = [
  '正在生成一次性身份码',
  '请向自助借还机出示此码',
  '身份已确认，正在读取图书 RFID 标签',
  '正在核对副本并登记' + verb,
  verb + '成功',
]
let timer: number,
  closed = false
function cancel() {
  if (step.value === 3 && !error.value) return
  closed = true
  window.clearTimeout(timer)
  emit('close')
}
onBeforeUnmount(() => {
  closed = true
  window.clearTimeout(timer)
})
onMounted(async () => {
  try {
    const { code } = await a.api<{ code: string }>('machine-pass', {
      id: props.id,
      operation: props.operation,
    })
    if (closed) return
    qr.value = await QRCode.toDataURL('LIBSPACE-MACHINE:' + code, {
      width: 352,
      margin: 2,
      color: { dark: '#142440' },
    })
    if (closed) return
    step.value = 1
    timer = window.setTimeout(() => {
      step.value = 2
      timer = window.setTimeout(async () => {
        if (closed) return
        step.value = 3
        try {
          await a.api('machine-read', { code })
          step.value = 4
          emit('done')
        } catch (e) {
          error.value = (e as Error).message
        }
      }, 2100)
    }, 2200)
  } catch (e) {
    error.value = (e as Error).message
  }
})
</script>
<template>
  <Dialog
    modal
    visible
    header="自助借还机"
    :style="{ width: 'min(412px,94vw)' }"
    :closable="step !== 3 || !!error"
    :close-on-escape="step !== 3 || !!error"
    @update:visible="cancel"
  >
    <div class="machine">
      <small>一层 F01-K02 · 模拟{{ verb }}</small>
      <h3>《{{ title }}》</h3>
      <template v-if="error"
        ><TriangleAlert class="bad result" />
        <p class="bad">{{ error }}</p></template
      >
      <template v-else-if="step === 4"
        ><CircleCheck class="good result" />
        <h2>{{ verb }}成功</h2>
        <p>
          {{
            operation === 'return'
              ? '图书已进入馆内周转，可在借阅记录中查看归还时间。'
              : '可直接带走图书，请在 30 天内归还。'
          }}
        </p>
      </template>
      <template v-else>
        <img v-if="qr" :src="qr" alt="自助借还机一次性身份二维码" />
        <div v-else class="placeholder"></div>
        <b class="row primary" aria-live="polite"><ScanLine />{{ phases[step] }}</b>
        <progress :value="step" max="3" />
        <p>将图书放入感应区。演示环境用身份码代替校园卡，模拟读取 RFID 标签，几秒后自动{{ verb }}。</p>
        <small>仅限本次操作，60 秒内有效</small>
      </template>
      <Button v-if="step !== 3 || error" :outlined="step !== 4" @click="cancel">{{
        step === 4 || error ? '完成' : '取消' + verb
      }}</Button>
    </div>
  </Dialog>
</template>
<style scoped>
.machine {
  display: grid;
  justify-items: center;
  text-align: center;
  gap: 13px;
  line-height: 1.65;
}
.machine p {
  font-size: 14px;
  color: var(--muted);
}
.machine img,
.placeholder {
  width: min(194px, 44vw, 28dvh);
  aspect-ratio: 1;
}
.machine progress {
  width: 85%;
  accent-color: var(--primary);
  height: 7px;
}
.machine .result {
  width: 54px;
  height: 54px;
  margin: 14px;
}
.machine .p-button {
  width: 100%;
}
</style>
