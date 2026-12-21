<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, defineAsyncComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Search,
  MapPin,
  BookOpen,
  Library,
  Route,
  PackagePlus,
  Boxes,
  ChevronRight,
  BookMarked,
} from 'lucide-vue-next'
import Paginator from 'primevue/paginator'
import { useApp, nameOf, effects } from '../store'
import type { Book } from '../store'
const Machine = defineAsyncComponent(() => import('./Machine.vue'))
const machine = ref<Book>()
const Manager = defineAsyncComponent(() => import('./Manager.vue'))
const a = useApp(),
  route = useRoute(),
  router = useRouter(),
  admin = computed(() => a.role === 'admin')
const q = ref(String(route.query.q || '')),
  page = ref(1),
  items = ref<Book[]>([]),
  total = ref(0),
  selected = ref<Book>(),
  loading = ref(false),
  manager = ref(false)
const palette = ['#354e7c', '#23685f', '#805440', '#5b5393', '#34668d', '#7f4956', '#355d66', '#506289']
function machineDone() {
  selected.value = undefined
  void load()
}
function paint(b: Book) {
  return palette[[...b.id].reduce((s, x) => s + x.charCodeAt(0), 0) % palette.length]
}
function location(b: Book) {
  return b.shelf
    ? b.shelf + ' · ' + b.tier + (b.span > 1 ? '–' + (b.tier + b.span - 1) : '') + ' 层'
    : '内部馆藏'
}
const closed = (b: Book) => effects(b.shelf || 'F01-SV002', a.state).blocked
const openedDeep = ref(false)
watch(
  () => route.query.id,
  () => (openedDeep.value = false),
)
let seq = 0,
  timer: number
async function load() {
  const request = ++seq
  loading.value = true
  try {
    const id = route.query.id
    const params = new URLSearchParams(
      id ? { id: String(id) } : { q: q.value.trim(), page: String(page.value) },
    )
    const data = await a.api<{ items: Book[]; total: number }>('books?' + params)
    if (request !== seq) return
    items.value = data.items
    total.value = data.total
    if (id && (selected.value || !openedDeep.value)) {
      selected.value = data.items[0]
      openedDeep.value = true
    } else if (selected.value) selected.value = items.value.find((b) => b.id === selected.value?.id)
  } catch (e) {
    a.error(e)
  } finally {
    if (request === seq) loading.value = false
  }
}
function search() {
  clearTimeout(timer)
  page.value = 1
  if (route.query.id) void router.replace(a.link('books'))
  else void load()
}
function scrollUp() {
  document.querySelector('.page')?.scrollTo(0, 0)
}
function clearFilter() {
  q.value = ''
  selected.value = undefined
  search()
}
watch(q, () => {
  clearTimeout(timer)
  timer = window.setTimeout(search, 320)
})
watch(() => [a.stamp('books'), route.query.id], load, { immediate: true })
onBeforeUnmount(() => clearTimeout(timer))
async function take(b: Book, hold: boolean) {
  if (
    await a.act(
      hold ? 'request-book' : 'borrow',
      { id: b.id },
      hold ? '取书申请已提交，请在个人记录查看进度' : '借阅成功，可直接带走图书。请在 30 天内归还',
    )
  )
    selected.value = undefined
}
function manage(b?: Book) {
  selected.value = b
  manager.value = true
}
function done() {
  manager.value = false
  selected.value = undefined
  void load()
}
</script>
<template>
  <div class="content catalogue">
    <div class="section-head">
      <div>
        <h1>{{ admin ? '馆藏管理' : '图书检索' }}</h1>
        <p>
          {{
            admin ? '管理公开书架、内部书库与馆藏副本。' : '查找馆藏、查看可借数量，跟随地图到达书架。'
          }}
        </p>
      </div>
      <Button v-if="admin" @click="manage()"><PackagePlus />新书入库</Button>
      <Button
        v-if="a.role === 'student'"
        outlined
        severity="secondary"
        @click="router.push(a.link('records', { tab: '借阅' }))"
        ><BookMarked />我的借阅</Button
      >
    </div>
    <form class="book-search row" @submit.prevent="search">
      <div class="search grow">
        <Search /><InputText
          v-model="q"
          maxlength="80"
          type="search"
          placeholder="搜索书名、作者、分类、ISBN 或馆藏编号"
          aria-label="图书检索"
        />
      </div>
      <Button type="submit" :loading="loading">搜索</Button>
      <Button v-if="route.query.id" severity="secondary" outlined @click="clearFilter">全部馆藏</Button>
    </form>
    <div class="between wrap">
      <strong>共 {{ total }} 种馆藏</strong>
      <small>在架数随借阅和上架任务实时更新</small>
    </div>
    <div class="book-grid">
      <article v-for="b in items" :key="b.id" class="book panel">
        <button class="book-face" @click="selected = b">
          <span class="cover" :style="{ backgroundColor: paint(b) }"
            ><small>{{ b.category }}</small
            ><strong>{{ b.title }}</strong
            ><Library /><i>LIBSPACE</i></span
          >
          <div class="stack gap6 grow">
            <b class="book-title">{{ b.title }}</b>
            <small>{{ b.author }} 著 · {{ b.category }}</small>
            <small>{{ b.publisher }}</small>
            <div class="row wrap gap6">
              <Tag
                :severity="
                  closed(b) ? 'secondary' : b.available ? 'success' : b.storage ? 'info' : 'warn'
                "
                :value="
                  closed(b)
                    ? '暂停开放'
                    : b.available
                      ? '在架 ' + b.available + ' 册'
                      : b.storage
                        ? '可申请取书'
                        : '暂无可借'
                "
              /><small>馆藏 {{ b.total }} 册</small>
            </div>
          </div>
        </button>
        <div class="between book-actions">
          <button v-if="b.shelf" class="plain" @click="a.locate(b.shelf, false, b.tier)">
            <MapPin />{{ location(b) }}
          </button>
          <small v-else>内部馆藏 · 一层领取</small>
          <Button size="small" text @click="selected = b">详情<ChevronRight /></Button>
        </div>
      </article>
    </div>
    <div v-if="!loading && !items.length" class="empty">
      <BookOpen />没有匹配的图书<Button text @click="clearFilter">查看全部馆藏</Button>
    </div>
    <Paginator
      v-if="total > 18"
      :first="(page - 1) * 18"
      :rows="18"
      :total-records="total"
      :page-link-size="3"
      @page="
        (e) => {
          page = e.page + 1
          load()
          scrollUp()
        }
      "
    />
  </div>
  <Dialog
    modal
    :visible="!!selected && !manager"
    header="馆藏详情"
    class="book-dialog"
    @update:visible="selected = undefined"
  >
    <div v-if="selected" class="form">
      <div class="row start">
        <span class="cover large" :style="{ backgroundColor: paint(selected) }"
          ><small>{{ selected.category }}</small
          ><strong>{{ selected.title }}</strong
          ><Library /><i>LIBSPACE</i></span
        >
        <div class="stack gap6 grow">
          <h2>{{ selected.title }}</h2>
          <p>{{ selected.author }} 著</p>
          <small>{{ selected.publisher }} · {{ selected.category }}</small
          ><small>版本号 {{ selected.isbn }}</small
          ><small>编号 {{ selected.id }}</small>
        </div>
      </div>
      <p class="muted">{{ selected.summary }}</p>
      <div class="book-stats">
        <div
          v-for="[k, v] in [
            ['馆藏', selected.total],
            ['在架', selected.available],
            ['可申请', selected.storage],
            ['借出', selected.borrowed],
          ]"
          :key="k"
          class="metric"
        >
          <strong>{{ v }}</strong><small>{{ k }}</small>
        </div>
      </div>
      <small v-if="admin"
        >待上架 {{ selected.pending }} · 补货预留 {{ selected.incoming }} · 预留和待领取
        {{ selected.held }} · 暂不可用 {{ selected.damaged }} · 公开分配
        {{ selected.allocated }} 格</small
      >
      <div v-if="selected.shelf" class="stack gap10">
        <b>{{ nameOf(selected.shelf) }} · {{ location(selected) }}</b>
        <div class="actions">
          <Button severity="secondary" outlined @click="a.locate(selected.shelf, false, selected.tier)"
            ><MapPin />书架定位</Button
          >
          <Button severity="secondary" outlined @click="a.locate(selected.shelf, true, selected.tier)"
            ><Route />查看路线</Button
          >
        </div>
      </div>
      <p v-else class="note">非公开馆藏，请申请工作人员取书，完成后前往一层领取。</p>
      <div v-if="a.role === 'student' && selected.shelf" class="note stack gap6">
        <b>{{ selected.available && !closed(selected) ? '在馆可借' : '暂不可借' }} · 手机自助借书</b>
        <span
          >按书架位置找到实体书并取出，扫描条码或 RFID
          标签。演示环境没有真实标签数据，点击下方按钮模拟扫描。借阅成功后可直接带走，无需去前台。</span
        >
        <small>也可到一层自助借还机，用校园卡或身份码验证后，将图书放入感应区。</small>
      </div>
      <div v-if="a.role === 'student'" class="actions">
        <Button
          :disabled="!selected.available || closed(selected) || a.pending"
          @click="take(selected, false)"
          ><BookOpen />模拟扫码借阅</Button
        >
        <Button
          v-if="selected.shelf"
          outlined
          :disabled="!selected.available || closed(selected) || a.pending"
          @click="machine = selected"
          >借还机借书</Button
        >
        <Button :disabled="!selected.storage || a.pending" outlined @click="take(selected, true)"
          >申请内部取书</Button
        >
      </div>
      <Button v-if="admin" @click="manage(selected)"><Boxes />分配位置与管理副本</Button>
    </div>
  </Dialog>
  <Machine
    v-if="machine"
    :id="machine.id"
    :title="machine.title"
    operation="borrow"
    @close="machine = undefined"
    @done="machineDone"
  />
  <Manager v-if="manager" :book="selected" @close="done" />
</template>
<style scoped>
.book-search {
  padding: 14px;
  background: white;
  border-radius: 14px;
  border: 1px solid var(--line);
}
.book-search .p-button {
  height: 40px;
  padding: 0 22px;
}
.book-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(315px, 100%), 1fr));
  gap: 16px;
}
.book {
  gap: 15px;
  padding: 18px 18px 10px;
  transition: border-color 0.15s;
}
.book:hover {
  border-color: #bcc5ef;
}
.book-face {
  border: 0;
  background: none;
  display: flex;
  gap: 17px;
  padding: 0;
  text-align: left;
  align-items: center;
  color: inherit;
  min-width: 0;
}
.cover {
  width: 84px;
  height: 117px;
  border-radius: 3px 6px 6px 3px;
  box-shadow:
    inset 4px 0 #ffffff21,
    inset 6px 0 #00000017,
    0 3px 5px #0f172a1f;
  color: white;
  padding: 12px 8px 8px 13px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  position: relative;
  overflow: hidden;
  flex: none;
}
.cover:after {
  content: '';
  position: absolute;
  transform: rotate(-27deg);
  border: 1px solid #ffffff35;
  border-radius: 50%;
  width: 130%;
  height: 55%;
  bottom: -10%;
  left: 3%;
  box-shadow:
    0 0 0 6px #ffffff0a,
    0 0 0 12px #ffffff0a,
    0 0 0 18px #ffffff0a;
}
.cover small {
  font-size: 8px;
  color: #ffffffda;
}
.cover strong {
  font-size: 12px;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.cover i {
  font-size: 7px;
  font-style: normal;
  letter-spacing: 0.2em;
}
.cover svg {
  margin-top: auto;
  width: 15px;
  height: 15px;
}
.cover.large {
  width: 104px;
  height: 145px;
  margin-right: 6px;
}
.cover.large strong {
  font-size: 15px;
}
.book-title {
  font-size: 1.12rem;
  overflow-wrap: anywhere;
}
.book-actions {
  border-top: 1px solid #edf1f7;
  padding-top: 9px;
}
.book-actions .plain {
  font-size: 0.89rem;
  padding-left: 0;
  gap: 6px;
}
.book-actions .lucide {
  width: 15px;
}
.book-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  text-align: center;
  background: #f6f8fc;
  padding: 14px 0;
  border-radius: 10px;
}
@media (max-width: 560px) {
  .book-search {
    padding: 9px;
    gap: 8px;
  }
  .book-search .p-button {
    padding: 0 12px;
  }
  .book-grid {
    gap: 12px;
  }
  .book {
    padding: 14px 14px 8px;
  }
  .cover {
    width: 76px;
    height: 108px;
  }
  .book-actions .plain {
    font-size: 0.84rem;
  }
}
</style>
