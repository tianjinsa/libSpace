<script setup lang="ts">
import { ref, onBeforeUnmount, watch } from 'vue'
import RequestState from '../components/RequestState.vue'
import { Camera } from 'lucide-vue-next'
import FileUpload from 'primevue/fileupload'
import { useApp } from '../store'
const props = defineProps<{ id: string; readonly?: boolean; files: { id: string }[] }>()
const emit = defineEmits<{ uploaded: [] }>()
const loading = ref(false),
  failed = ref(false)
const a = useApp(),
  photos = ref<string[]>([]),
  preview = ref(''),
  uploading = ref(false)
let seq = 0
function clear() {
  for (const url of photos.value) URL.revokeObjectURL(url)
  photos.value = []
}
async function load() {
  const n = ++seq
  clear()
  loading.value = !!props.files.length
  failed.value = false
  try {
    for (const f of props.files) {
      const blob = await a.api<Blob>('photo/' + f.id)
      if (n !== seq) return
      photos.value.push(URL.createObjectURL(blob))
    }
  } catch (e) {
    if (n === seq) failed.value = true
  } finally {
    if (n === seq) loading.value = false
  }
}
watch(() => [props.id, ...props.files.map((f) => f.id)].join(','), load, { immediate: true })
onBeforeUnmount(() => {
  seq++
  clear()
})
async function upload(event: { files: File | File[] }) {
  const file = Array.isArray(event.files) ? event.files[0] : event.files
  if (!file || uploading.value) return
  uploading.value = true
  try {
    if (file.size > 15 * 1024 * 1024) throw new Error('原图片请限制在 15 MB 内')
    const image = await createImageBitmap(file)
    const canvas = document.createElement('canvas'),
      scale = Math.min(1, 1600 / Math.max(image.width, image.height))
    canvas.width = image.width * scale
    canvas.height = image.height * scale
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    image.close()
    const data = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.82))
    if (!data || data.size > 3 * 1024 * 1024) throw new Error('压缩后仍超过 3 MB，请换用较小的图片')
    const body = new FormData()
    body.append('photo', data, 'photo.jpg')
    await a.api('photo/' + props.id, body)
    emit('uploaded')
    a.say('照片已上传')
  } catch (e) {
    a.error(e)
  } finally {
    uploading.value = false
  }
}
</script>
<template>
  <div class="stack gap10">
    <div class="between">
      <b>工作照片 · {{ files.length }} / 6</b><small v-if="!readonly">选填</small>
    </div>
    <RequestState v-if="loading || failed" label="工作照片" :failed="failed" @retry="load" />
    <div v-else-if="photos.length" class="actions">
      <button v-for="src in photos" :key="src" class="thumb" @click="preview = src">
        <img :src="src" alt="查看任务照片" />
      </button>
    </div>
    <FileUpload
      v-if="!readonly && files.length < 6"
      mode="basic"
      name="photo"
      accept="image/jpeg,image/png,image/webp"
      :disabled="uploading"
      auto
      custom-upload
      :choose-label="uploading ? '正在上传…' : '拍照或选择图片'"
      :choose-button-props="{ outlined: true, severity: 'secondary' }"
      @uploader="upload"
    >
      <template #chooseicon><Camera /></template>
    </FileUpload>
  </div>
  <Dialog :visible="!!preview" modal header="工作照片" @update:visible="preview = ''"
    ><img v-if="preview" :src="preview" style="width: 100%" alt="工作照片"
  /></Dialog>
</template>
<style scoped>
.thumb {
  background: none;
  border: 0;
  padding: 0;
}
.thumb img {
  display: block;
  width: 72px;
  height: 72px;
  object-fit: cover;
  border-radius: 8px;
}
</style>
