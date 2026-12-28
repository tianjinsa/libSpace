<script setup lang="ts">
import { ref, watch } from 'vue'
import { ScanLine } from 'lucide-vue-next'
import { useApp } from '../store'
import TerminalCamera from '../components/TerminalCamera.vue'
const id = defineModel<string>({ required: true })
const a = useApp(),
  camera = ref<InstanceType<typeof TerminalCamera>>(),
  code = ref('')
watch(id, () => {
  camera.value?.stop()
  code.value = ''
})
async function submit(value = code.value) {
  if (!/^\d{8}$/.test(value)) return
  camera.value?.stop()
  if (await a.act('check-in', { id: id.value, code: value }, '签到成功，使用时间以原预约为准'))
    id.value = ''
}
</script>
<template>
  <Dialog modal :visible="!!id" header="扫码签到" @update:visible="id = ''">
    <div class="form">
      <p class="muted">请前往一层公共终端，扫描屏幕上的动态二维码。动态码会定期更新。</p>
      <TerminalCamera v-if="id" ref="camera" :disabled="a.pending" @scan="submit" />
      <hr />
      <form class="form" @submit.prevent="submit()">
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
