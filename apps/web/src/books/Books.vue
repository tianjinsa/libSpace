<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import PageTitle from '../components/PageTitle.vue'
import { computed, ref, defineAsyncComponent, watch } from 'vue'
import RequestState from '../components/RequestState.vue'
import CatalogueSearch from './CatalogueSearch.vue'
import BookMatch from './BookMatch.vue'
import { useCatalogue } from './catalogue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  Layers,
  Search,
  MapPin,
  BookOpen,
  Library,
  Route,
  PackagePlus,
  ClipboardList,
  Trash2,
  Boxes,
  ChevronRight,
  BookMarked,
} from 'lucide-vue-next'
import PageBar from '../components/PageBar.vue'
import ResultView from '../components/ResultView.vue'
import { useListView, useResultArea } from '../components/resultView'
import { useApp, nameOf } from '../store'
import type { Book } from '../store'
const Machine = defineAsyncComponent(() => import('./Machine.vue'))
const machine = ref<Book>()
const list = useListView('books')
const BookFlows = defineAsyncComponent(() => import('./BookFlows.vue'))
const Manager = defineAsyncComponent(() => import('./Manager.vue'))
const a = useApp(),
  route = useRoute(),
  router = useRouter(),
  admin = computed(() => a.role === 'admin')
const {
  form,
  exportPath,
  yearError,
  items,
  page,
  selected,
  comparison,
  facets,
  editionCount,
  total,
  grouped,
  changing,
  paging,
  loading,
  failed,
  pickupClosed,
  closed,
  status,
  load,
  search,
  clearFilter,
  update,
  go,
  locate,
  compare,
  previous,
} = useCatalogue()
useResultArea('resultArea', () => changing.value && !failed.value && !yearError.value)
const ready = computed(() => !changing.value && !failed.value && !yearError.value)
const scan = ref<string>()
watch(
  () => selected.value?.id,
  () => {
    scan.value = undefined
  },
)
async function confirmScan() {
  const book = selected.value
  if (!book || book.id !== scan.value || !book.available || closed(book) || !ready.value || a.pending)
    return
  await take(book, false)
  scan.value = undefined
}
const manager = ref(false),
  managedBook = ref<Book>()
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
function sameAuthor(book: Book) {
  update({
    q: book.author,
    field: 'author',
    category: '',
    floor: '',
    state: 'all',
    exact: true,
    author: '',
    publisher: '',
    titleWords: '',
    yearFrom: '',
    yearTo: '',
  })
}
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
function requestWithdrawal() {
  reason.value = ''
  retiring.value = selected.value
}
function manage(b?: Book) {
  managedBook.value = b
  manager.value = true
}
const flowGeneration = ref(0)
const flows = computed(() => admin.value && route.query.flow === '1')
const retiring = ref<Book>()
const reason = ref('')
const blockers = computed(() => {
  const b = retiring.value
  if (!b) return []
  return [
    b.borrowed && b.borrowed + ' 册尚未归还，请先办理归还或遗失手续。',
    b.held && b.held + ' 册已预留或待领取，请先办结取书和归还。',
    b.damaged && b.damaged + ' 册暂不可用，请先办结维修或核销。',
    b.incoming + b.pending && '有上架或补货任务，请先完成或取消。',
  ].filter(Boolean)
})
function openFlows() {
  selected.value = undefined
  manager.value = false
  retiring.value = undefined
  flowGeneration.value++
  void router.push(a.link('books', { flow: '1' }))
}
async function withdraw() {
  const b = retiring.value
  if (!b || blockers.value.length || !reason.value.trim()) return
  if (
    await a.act(
      'withdraw-book',
      { id: b.id, reason: reason.value.trim() },
      b.available ? '已停止流通，已生成下架入库任务' : '没有在架副本，已完成撤藏',
    )
  )
    openFlows()
}
function done() {
  manager.value = false
  selected.value = undefined
  void load()
}
</script>
<template>
  <BookFlows v-if="flows" :key="flowGeneration" @create="manage()" />
  <div v-else class="content paged catalogue">
    <div class="section-head">
      <div>
        <PageTitle section="Catalogue">{{ admin ? '馆藏管理' : '图书检索' }}</PageTitle>
        <p>
          {{
            admin
              ? '管理公开书架、内部书库与馆藏副本。'
              : '多个关键词用空格分隔，例如“人工智能 林晓”。合并同名时，库存和借阅量按当前版本显示。'
          }}
        </p>
      </div>
      <div v-if="a.role !== 'kiosk'" class="actions">
        <Button
          v-if="admin"
          outlined
          size="small"
          severity="secondary"
          @click="router.push(a.link('trace'))"
          >资产追溯</Button
        ><Button v-if="admin" size="small" outlined @click="openFlows"><ClipboardList />馆藏流转</Button>
        <Button v-if="admin" size="small" @click="manage()"><PackagePlus />新增图书</Button>
        <Button
          v-if="a.role === 'student'"
          outlined
          severity="secondary"
          @click="router.push(a.link('records', { tab: '借阅' }))"
          ><BookMarked />我的借阅</Button
        >
      </div>
    </div>
    <div class="catalogue-body" :class="{ split: !comparison }">
      <CatalogueSearch
        v-if="!comparison"
        :form="form"
        :facets="facets"
        :total="total"
        :editions="editionCount"
        :loading="loading"
        :ready="ready"
        :deep="!!route.query.id"
        @toggle="form.expanded = !form.expanded"
        @update="update"
        @search="search"
        @clear="clearFilter"
        ><div class="row gap6">
          <ExportCsv
            v-if="admin"
            :file="grouped ? '馆藏检索-合并同名' : '馆藏检索'"
            :source="exportPath"
            :disabled="!ready || !total || paging"
          /><ResultView v-model="list" /></div
      ></CatalogueSearch>
      <div v-else class="comparison-head panel">
        <Button text size="small" @click="previous"><ArrowLeft />返回检索结果</Button>
        <h2>《{{ comparison.title }}》</h2>
        <span class="grow"
          ><template v-if="ready">符合当前条件的 {{ total }} 个版本</template></span
        >
        <div class="row gap6">
          <ExportCsv
            v-if="admin"
            :file="grouped ? '馆藏检索-合并同名' : '馆藏检索'"
            :source="exportPath"
            :disabled="!ready || !total || paging"
          /><ResultView v-model="list" />
        </div>
      </div>
      <section
        ref="resultArea"
        aria-label="馆藏检索结果"
        class="catalogue-results"
        :aria-busy="changing && !failed && !yearError"
      >
        <div v-if="yearError" role="alert" class="note warn">{{ yearError }}</div>
        <div v-else-if="failed" class="empty">
          暂时无法读取馆藏，请稍后重试。<Button outlined @click="load">重新加载</Button>
        </div>
        <RequestState v-else-if="changing" label="馆藏检索结果" />
        <div v-else-if="!items.length" class="empty">
          <BookOpen />
          <strong>{{ route.query.id ? '找不到这条馆藏记录' : '没有匹配的图书' }}</strong>
          <span v-if="!route.query.id">试试缩短关键词，或放宽分类、楼层和状态限制。</span>
          <div class="actions">
            <Button v-if="comparison" text @click="previous">返回检索结果</Button>
            <Button v-else-if="form.exact && form.q" outlined @click="update({ exact: false })"
              >改为模糊检索</Button
            >
            <Button
              v-else-if="form.category || form.floor || form.state !== 'all'"
              outlined
              @click="update({ category: '', floor: '', state: 'all' })"
              >仅保留关键词</Button
            >
            <Button text @click="clearFilter">查看全部馆藏</Button>
          </div>
        </div>
        <div v-else class="book-grid" :class="{ 'book-list': list }" :aria-busy="loading">
          <article v-for="b in items" :key="b.id" class="book panel">
            <div class="book-info">
              <button class="book-face" @click="selected = b">
                <span class="cover" :style="{ backgroundColor: paint(b) }" aria-hidden="true">
                  <small>{{ b.category }}</small><strong>{{ b.title }}</strong> <Library /><i
                    >LIBSPACE</i
                  >
                </span>
                <div class="metadata grow">
                  <span class="book-title" :title="b.title"
                    ><BookMatch :text="b.title" :form="form" field="title"
                  /></span>
                  <span class="author" :title="b.author + ' · ' + b.category"
                    ><BookMatch :text="b.author" :form="form" field="author" /> 著
                    <span class="sep">·</span
                    ><BookMatch :text="b.category" :form="form" field="category"
                  /></span>
                  <small :title="b.publisher"
                    ><BookMatch :text="b.publisher" :form="form" field="publisher" /> ·
                    {{
                      b.publishedYear
                        ? b.publishedYear + ' 年' + (b.simulatedYear ? '（模拟）' : '')
                        : '出版年未知'
                    }}</small
                  >
                  <small class="identifier"
                    ><BookMatch :text="b.isbn" :form="form" field="isbn" /><span
                      v-if="
                        form.field === 'id' ||
                        admin ||
                        comparison ||
                        b.id.toLowerCase() === form.q.trim().toLowerCase()
                      "
                    >
                      · <BookMatch :text="b.id" :form="form" field="id" /></span
                  ></small>
                </div>
              </button>
              <p v-if="form.field === 'summary' && form.q" class="excerpt">
                <BookMatch :text="b.summary" :form="form" field="summary" />
              </p>
              <div class="availability">
                <span
                  class="status"
                  :class="{
                    ready: b.available && !closed(b),
                    request: (!b.available || closed(b)) && b.storage && !pickupClosed,
                  }"
                  >{{ status(b) }}</span
                >
                <small class="loan-count" title="当前版本累计借阅次数，含已归还记录"
                  >累计借阅 {{ b.loanCount }} 次</small
                >
                <button v-if="grouped && b.editions > 1" class="versions" @click="compare(b)">
                  <Layers />对比 {{ b.editions }} 个版本<ChevronRight />
                </button>
              </div>
            </div>
            <div class="stock" aria-label="当前版本库存">
              <span
                >馆藏 <b>{{ b.total }}</b></span
              >
              <span
                >在架 <b>{{ b.available }}</b></span
              >
              <span
                >可申请 <b>{{ pickupClosed ? 0 : b.storage }}</b></span
              >
              <span
                >借出 <b>{{ b.borrowed }}</b></span
              >
            </div>
            <div class="book-actions">
              <button v-if="b.shelf" class="plain location" @click="locate(b)">
                <MapPin /><span>{{ location(b) }}</span>
              </button>
              <small v-else>内部馆藏 · 一层领取</small>
              <div class="row gap6">
                <button
                  v-if="b.shelf"
                  class="plain route"
                  @click="locate(b, true)"
                  :aria-label="'查看路线 ' + b.id"
                >
                  <Route />路线
                </button>
                <Button size="small" text @click="selected = b">详情<ChevronRight /></Button>
              </div>
            </div>
          </article>
        </div>
        <PageBar
          v-if="ready || (paging && !failed)"
          :page="page"
          :rows="18"
          :total="total"
          @update:page="go"
        />
      </section>
    </div>
  </div>
  <Dialog
    modal
    :visible="!!selected && !manager && !retiring && !flows"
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
          <div class="row wrap gap6">
            <span>{{ selected.author }} 著</span>
            <button class="versions" @click="sameAuthor(selected)"><Search />同作者馆藏</button>
          </div>
          <small>{{ selected.publisher }} · {{ selected.category }}</small
          ><small
            >出版年份 {{ selected.publishedYear ?? '未知'
            }}{{ selected.simulatedYear ? '（模拟）' : '' }}</small
          ><small>ISBN / 版本号 {{ selected.isbn }}</small
          ><small>编号 {{ selected.id }}</small>
        </div>
      </div>
      <p class="muted">{{ selected.summary }}</p>
      <small v-if="'loanCount' in selected"
        >本版本累计借阅 {{ selected.loanCount }} 次，含已归还记录。</small
      >
      <div class="book-stats">
        <div
          v-for="[k, v] in [
            ['馆藏', selected.total],
            ['在架', selected.available],
            ['可申请', pickupClosed ? 0 : selected.storage],
            ['借出', selected.borrowed],
          ]"
          :key="k"
          class="metric"
        >
          <strong>{{ v }}</strong><small>{{ k }}</small>
        </div>
      </div>
      <p v-if="pickupClosed" class="note warn">一层图书领取台暂停开放，暂时无法申请内部取书。</p>
      <small v-if="admin"
        >待上架 {{ selected.pending }} · 补货预留 {{ selected.incoming }} · 预留和待领取
        {{ selected.held }} · 暂不可用 {{ selected.damaged }} · 公开分配
        {{ selected.allocated }} 格</small
      >
      <div v-if="selected.shelf" class="stack gap10">
        <b>{{ nameOf(selected.shelf) }} · {{ location(selected) }}</b>
        <div class="actions">
          <Button severity="secondary" outlined @click="locate(selected)"><MapPin />书架定位</Button>
          <Button severity="secondary" outlined @click="locate(selected, true)"
            ><Route />查看路线</Button
          >
        </div>
      </div>
      <p v-else class="note">非公开馆藏，请申请工作人员取书，完成后前往一层领取。</p>
      <div v-if="a.role === 'student' && selected.shelf" class="note stack gap6">
        <b>{{ selected.available && !closed(selected) ? '在馆可借' : '暂不可借' }} · 手机自助借书</b>
        <span
          >按书架位置找到实体书并取出，扫描条码或 RFID
          标签。演示环境没有真实标签数据。模拟扫码后需再次确认，确认会写入借阅记录并扣减一册在架库存。</span
        >
        <small>也可到一层自助借还机，用校园卡或身份码验证后，将图书放入感应区。</small>
      </div>
      <div v-if="a.role === 'student'" class="actions">
        <Button
          :disabled="!selected.available || closed(selected) || a.pending"
          @click="scan = selected.id"
          ><BookOpen />模拟扫码借阅</Button
        >
        <Button
          v-if="selected.shelf"
          outlined
          :disabled="!selected.available || closed(selected) || a.pending"
          @click="machine = selected"
          >借还机借书</Button
        >
        <Button
          :disabled="!selected.storage || pickupClosed || a.pending"
          outlined
          @click="take(selected, true)"
          >申请内部取书</Button
        >
      </div>
      <div v-if="admin" class="actions">
        <Button @click="manage(selected)"><Boxes />分配位置与管理副本</Button>
        <Button outlined severity="danger" @click="requestWithdrawal"><Trash2 />删除图书</Button>
        <RouterLink :to="a.link('trace', { tab: 'receipts', bookId: selected.id })">采购批次</RouterLink>
        <RouterLink :to="a.link('trace', { tab: 'loans', bookId: selected.id })">借阅履历</RouterLink>
      </div>
    </div>
  </Dialog>
  <Dialog
    :visible="!!scan && selected?.id === scan"
    modal
    header="确认模拟借阅"
    @update:visible="scan = undefined"
    :style="{ width: 'min(420px,94vw)' }"
  >
    <div v-if="selected" class="form">
      <h3>《{{ selected.title }}》</h3>
      <small>{{ selected.id }} · {{ selected.author }} · {{ location(selected) }}</small>
      <p>
        确认后会在演示库中为 {{ a.user?.name }} 新增一条借阅记录，在架库存减少 1 册。请在 30 天内归还。
      </p>
      <p v-if="!selected.available || closed(selected)" class="note warn">当前已不可借，请重新选择。</p>
    </div>
    <template #footer>
      <Button severity="secondary" outlined :disabled="a.pending" @click="scan = undefined">取消</Button>
      <Button
        :loading="a.pending"
        :disabled="!ready || !selected?.available || closed(selected)"
        @click="confirmScan"
        >确认借阅</Button
      >
    </template>
  </Dialog>
  <Machine
    v-if="machine"
    :id="machine.id"
    :title="machine.title"
    operation="borrow"
    @close="machine = undefined"
    @done="machineDone"
  />
  <Manager v-if="manager" :book="managedBook" @ordered="openFlows" @close="done" />
  <Dialog
    :visible="!!retiring"
    header="删除图书 · 撤藏入库"
    modal
    @update:visible="retiring = undefined"
  >
    <form v-if="retiring" class="form" @submit.prevent="withdraw">
      <h2>《{{ retiring.title }}》</h2>
      <small>{{ retiring.author }} · {{ retiring.isbn }} · {{ location(retiring) }}</small>
      <div class="note stack gap6" v-if="blockers.length">
        <b>请先办结以下事项，再重新发起撤藏</b>
        <span v-for="item in blockers" :key="String(item)">{{ item }}</span>
        <RouterLink :to="a.link('trace', { tab: 'loans', bookId: retiring.id })"
          >核对借阅记录</RouterLink
        >
      </div>
      <template v-else>
        <div class="note warn stack gap6">
          <b>确认后停止本版本的公开借阅和内部取书。</b>
          <span v-if="retiring.available"
            >馆员需从原架取下
            {{ retiring.available }}
            册。搬运完成后才释放架位、计入内部书库。完成前可在任务中取消撤藏。</span
          >
          <span v-else>本书没有公开在架副本，将直接完成撤藏。</span>
          <span
            >已在内部书库的
            {{ retiring.storage }} 册保留原位。采购、借阅和副本记录可在资产追溯中查阅。</span
          >
        </div>
        <label
          >撤藏原因<Textarea
            required
            v-model.trim="reason"
            maxlength="300"
            rows="3"
            placeholder="填写审批依据或撤藏原因"
        /></label>
      </template>
      <div class="actions">
        <Button type="button" severity="secondary" outlined @click="retiring = undefined"
          >返回详情</Button
        >
        <Button
          v-if="!blockers.length"
          type="submit"
          severity="danger"
          :disabled="!reason.trim()"
          :loading="a.pending"
          >{{ retiring.available ? '确认撤藏并安排下架' : '确认撤藏' }}</Button
        >
      </div>
    </form>
  </Dialog>
</template>
<style scoped>
.catalogue-results > :deep(.request-state) {
  position: sticky;
  top: 38%;
}
.catalogue {
  container: catalogue / inline-size;
  gap: 18px;
}
.catalogue-body,
.catalogue-results {
  flex: 1;
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: inherit;
}
.book-dialog .form {
  overflow-wrap: anywhere;
}

.book-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(326px, 100%), 1fr));
  gap: 16px;
}
.book {
  display: flex;
  flex-direction: column;
  gap: 13px;
  padding: 18px 18px 9px;
  transition: border-color 0.15s;
}
.book:hover {
  border-color: #bbc5ed;
}
.book-info {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
  min-width: 0;
}
.book-face {
  display: flex;
  flex: 1;
  gap: 17px;
  background: none;
  border: 0;
  padding: 0;
  align-items: flex-start;
  text-align: left;
  min-width: 0;
  color: inherit;
}
.metadata {
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow-wrap: anywhere;
}
.metadata .book-title {
  font-size: 1.17rem;
  color: var(--ink);
  font-weight: 650;
  line-height: 1.45;
}
.book-face:hover .book-title {
  color: var(--primary);
}
.author {
  color: #475569;
  line-height: 1.55;
}
.sep {
  padding: 0 6px;
  color: #94a3b8;
}
.identifier {
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}
.excerpt {
  color: var(--muted);
  font-size: 0.94rem;
}
.availability,
.versions,
.status,
.stock,
.book-actions,
.stock span {
  display: flex;
  align-items: center;
}
.availability,
.book-actions {
  justify-content: space-between;
  gap: 4px;
}
.loan-count {
  margin-right: auto;
  margin-left: 6px;
  font-size: 0.86rem;
  white-space: nowrap;
}
.availability {
  flex-wrap: wrap;
}
.status,
.versions {
  font-size: 0.91rem;
  font-weight: 550;
  gap: 6px;
  white-space: nowrap;
}
.status {
  color: #64748b;
  background: #f1f5f9;
  padding: 4px 9px;
  border-radius: 6px;
}
.status:before {
  content: '';
  display: block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.status.ready {
  background: #ecfdf5;
  color: #047857;
}
.status.request {
  background: #eff6ff;
  color: #1d4ed8;
}
.versions {
  border: 0;
  background: none;
  padding: 5px 0 5px 4px;
  color: var(--primary);
}
.versions:hover {
  text-decoration: underline;
}
.versions svg,
.book-actions .lucide {
  width: 15px;
  height: 15px;
}
.stock {
  padding: 11px 0;
  background: #f6f8fc;
  border-radius: 8px;
  font-size: 0.88rem;
  color: #64748b;
  justify-content: space-evenly;
  font-variant-numeric: tabular-nums;
}
.stock span {
  gap: 5px;
  justify-content: center;
  flex: auto;
  white-space: nowrap;
}
.stock span + span {
  border-left: 1px solid #dce3ed;
}
.stock b {
  color: #24364e;
  font-size: 1rem;
}
.book-actions {
  border-top: 1px solid #edf1f7;
  padding-top: 5px;
  flex-wrap: wrap;
}
.book-actions .plain {
  font-size: 0.91rem;
  gap: 5px;
  padding: 7px 3px;
}
.book-actions .location {
  padding-left: 0;
  color: #465c78;
}
.book-actions .location:hover {
  color: var(--primary);
}
.book-actions .p-button {
  padding-inline: 5px;
  gap: 3px;
}
.comparison-head {
  flex-direction: row;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 12px 16px;
}
.comparison-head h2 {
  overflow-wrap: anywhere;
}
.comparison-head span {
  color: var(--muted);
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
.book-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  text-align: center;
  background: #f6f8fc;
  padding: 14px 0;
  border-radius: 10px;
}
@media (max-width: 560px) {
  .catalogue {
    gap: 12px;
  }
  .book-grid {
    gap: 12px;
  }
  .book {
    padding: 14px 14px 7px;
    gap: 10px;
  }
  .book-face {
    gap: 14px;
  }
  .cover {
    width: 76px;
    height: 108px;
  }
  .book-actions .plain {
    font-size: 0.85rem;
  }
  .book-actions .row {
    gap: 2px;
  }
  .metadata {
    gap: 3px;
  }
  .metadata .book-title {
    font-size: 1.08rem;
  }
  .section-head p {
    display: none;
  }
  .comparison-head {
    align-items: flex-start;
    flex-direction: column;
    gap: 5px;
  }
}
@media (max-width: 365px) {
  .book {
    padding-inline: 10px;
  }
  .book-actions .plain {
    font-size: 0.82rem;
  }
  .book-actions .route .lucide {
    display: none;
  }
  .book-actions .p-button {
    padding-inline: 2px;
  }
  .stock span {
    gap: 3px;
  }
}
/* Measure the space left by the application navigation, including the admin rail. */
@container catalogue (min-width: 960px) {
  .catalogue-body.split {
    display: grid;
    grid-template-columns: clamp(300px, 26cqi, 336px) minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    align-items: start;
    gap: 12px 22px;
  }
  .split .catalogue-results {
    grid-column: 2;
    align-self: stretch;
  }
}
.catalogue-results {
  container: matches / inline-size;
}
.metadata > span,
.metadata > small,
.excerpt {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.book-face {
  width: 100%;
}
.metadata .book-title {
  font-size: 1.08rem;
}
.book-info {
  gap: 10px;
}
.book-list {
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  background: white;
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.book-list .book {
  border: none;
  box-shadow: none;
  background: transparent;
  border-radius: 0;
  padding: 13px 16px;
  gap: 8px;
}
.book-list .book + .book {
  border-top: 1px solid var(--line);
}
.book-list .book:hover {
  background: #f8faff;
}
.book-list .cover {
  display: none;
}
.book-list .book-info,
.book-list .metadata {
  gap: 3px;
}
.book-list .book-actions {
  border: 0;
  padding: 0;
}
.book-list .stock {
  padding: 5px 0;
}
.book-list .availability {
  gap: 4px 10px;
}
.book-list .loan-count {
  margin-left: 0;
}
.book-list .status {
  padding: 2px 6px;
  font-size: 0.86rem;
}
.book-list .identifier {
  font-size: 0.84rem;
}
.book-list .versions {
  padding: 3px 0;
  gap: 2px;
  font-size: 0.86rem;
}
@container matches (min-width: 570px) {
  .book-list .book {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 246px;
    align-items: center;
    gap: 6px 20px;
  }
  .book-list .book-info {
    grid-row: span 2;
  }
  .book-list .stock {
    align-self: end;
    padding-block: 9px;
  }
  .book-list .book-actions {
    align-self: start;
    gap: 4px;
  }
  .book-list .book-actions .plain {
    font-size: 0.87rem;
    padding-inline: 0;
  }
  .book-list .book-actions .p-button {
    padding-right: 0;
  }
}
@container matches (min-width: 810px) {
  .book-list .book {
    grid-template-columns: minmax(0, 1fr) 231px 146px;
    gap: 16px;
  }
  .book-list .book-info {
    grid-row: auto;
  }
  .book-list .stock {
    align-self: center;
    padding-block: 12px;
  }
  .book-list .stock span {
    flex-direction: column-reverse;
  }
  .book-list .metadata {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 2px 10px;
  }
  .book-list .metadata .book-title {
    width: 100%;
  }
  .book-list .metadata .identifier {
    width: 100%;
  }
  .book-list .book-actions {
    flex-direction: column;
    align-self: center;
    align-items: flex-end;
  }
  .book-list .book-actions .row {
    gap: 14px;
  }
}
@container matches (max-width: 357px) {
  .book {
    padding-inline: 12px;
  }
  .availability {
    column-gap: 5px;
  }
  .loan-count {
    margin-left: 0;
  }
  .versions {
    gap: 2px;
    font-size: 0.85rem;
  }
  .book-list .book {
    padding-inline: 10px;
  }
  .book-list .book-actions .plain {
    font-size: 0.84rem;
  }
}
</style>
