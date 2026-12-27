<script setup lang="ts">
import PurchaseFields from '../trace/PurchaseFields.vue'
import { newPurchase, validPurchase } from '../trace/ui'
import { ref, reactive } from 'vue'
import { useQuery } from '../components/useQuery'
import RequestState from '../components/RequestState.vue'
import { useApp, publicShelves, nameOf, shelfCategory } from '../store'
import type { Book } from '../store'

const props = defineProps<{ book?: Book }>(),
  emit = defineEmits<{ close: [] }>(),
  a = useApp()
const purchase = ref(newPurchase())
const categories = [...new Set(publicShelves.map(shelfCategory)), '内部珍藏']
const form = reactive({
  title: '',
  author: '',
  isbn: '',
  publisher: '',
  publishedYear: null as number | null,
  category: categories[0],
  summary: '',
  quantity: 5,
  allocated: 5,
})
const shelves = publicShelves.map((p) => ({ label: p.id + ' · ' + nameOf(p.parent), value: p.id }))
const shelf = ref<string>(),
  tier = ref<number>(),
  amount = ref(props.book?.allocated || 5),
  qty = ref(1)
const tabs = ['位置分配', '补货', '追加副本', '副本盘点'],
  tab = ref(tabs[0])
type Copy = {
  id: string
  status: string
  location: string
  reservedFor: string | null
  shelvingTask: string | null
}
const confirm = ref<Copy>(),
  operation = ref(''),
  reason = ref('')
function inspect(copy: Copy, action: string) {
  confirm.value = copy
  operation.value = action
  reason.value = ''
}
const {
  data: copies,
  failed,
  load,
} = useQuery<Copy[]>(
  () => (props.book && tab.value === '副本盘点' ? 'copies?id=' + encodeURIComponent(props.book.id) : ''),
  () => a.stamp('books'),
)
async function save() {
  const b = props.book
  const path = !b
    ? 'intake'
    : tab.value === tabs[0]
      ? 'allocate'
      : tab.value === tabs[1]
        ? 'restock'
        : 'copies'
  if (tab.value === '副本盘点') return
  if ((path === 'copies' || path === 'intake') && !validPurchase(purchase.value)) return
  const data = !b
    ? { ...form, purchase: purchase.value, publishedYear: form.publishedYear ?? undefined }
    : path === 'allocate'
      ? {
          id: b.id,
          amount: amount.value,
          shelf: shelf.value || undefined,
          tier: shelf.value ? tier.value || undefined : undefined,
        }
      : { id: b.id, amount: qty.value, ...(path === 'copies' ? { purchase: purchase.value } : {}) }
  if (
    await a.act(
      path,
      data,
      !b
        ? '馆藏已入库'
        : path === 'allocate' && b.available
          ? '已创建整体迁移任务'
          : path === 'restock'
            ? '已创建补货任务'
            : '馆藏更新成功',
    )
  )
    emit('close')
}
async function manage(copy: Copy, operation: string) {
  if (
    await a.act(
      'copy',
      { id: copy.id, operation, note: reason.value.trim() },
      operation === '维修' ? '已送修' : '已注销副本',
    )
  )
    emit('close')
}
</script>
<template>
  <Dialog :visible="true" modal :header="book ? book.title : '新书入库'" @update:visible="emit('close')">
    <form class="form" @submit.prevent="save">
      <div v-if="!book" class="form">
        <label>书名<InputText v-model="form.title" required maxlength="160" /></label>
        <div class="two">
          <label>作者<InputText v-model="form.author" required maxlength="80" /></label
          ><label>分类<Select v-model="form.category" :options="categories" /></label>
        </div>
        <div class="two">
          <label>版本号 / ISBN<InputText v-model="form.isbn" required maxlength="60" /></label
          ><label>出版信息<InputText v-model="form.publisher" required maxlength="100" /></label>
        </div>
        <label
          >出版年份（可选）<InputNumber
            v-model="form.publishedYear"
            :use-grouping="false"
            :min="1000"
            :max="9999"
            placeholder="未知可留空"
        /></label>
        <label>简介<Textarea v-model="form.summary" required maxlength="500" rows="3" /></label>
        <div class="two">
          <label
            >入库数量<InputNumber
              v-model="form.quantity"
              show-buttons
              :min="1"
              :max="200"
              :allow-empty="false" /></label
          ><label
            >公开分配格数<InputNumber
              v-model="form.allocated"
              show-buttons
              :min="0"
              :max="72"
              :allow-empty="false"
          /></label>
        </div>
        <p class="note">按分类自动分配书架，系统会为公开副本生成上架任务。分配 0 格可仅入内部书库。</p>
      </div>
      <template v-else>
        <div class="tabs">
          <button
            v-for="t in tabs"
            :key="t"
            type="button"
            :class="{ active: t === tab }"
            @click="tab = t"
          >
            {{ t }}
          </button>
        </div>
        <small
          >公开在架 {{ book.available }} / {{ book.allocated }} · 内部可用 {{ book.storage }} · 待上架
          {{ book.pending }} · 补货预留 {{ book.incoming }}</small
        >
        <template v-if="tab === '位置分配'">
          <label
            >分配容量<InputNumber
              v-model="amount"
              :min="Math.max(book.available, 1)"
              :max="72"
              show-buttons
              :allow-empty="false"
          /></label>
          <label
            >目标书架<Select
              v-model="shelf"
              :options="shelves"
              show-clear
              filter
              option-label="label"
              option-value="value"
              placeholder="自动选择分类匹配的最优位置"
          /></label>
          <label v-if="shelf"
            >起始层<Select
              v-model="tier"
              :options="[1, 2, 3, 4, 5, 6]"
              show-clear
              placeholder="自动选择"
          /></label>
          <div class="note">
            每层 12 格，跨层必须连续且独占。已有在架副本时将安排工作人员整体迁移，完成后更新位置。
          </div>
        </template>
        <template v-else-if="tab === '副本盘点'">
          <RouterLink :to="a.link('trace', { tab: 'copies', bookId: book.id })"
            >完整副本履历 · 按批次和状态查询</RouterLink
          >
          <RequestState v-if="!copies" label="图书副本" :failed="failed" @retry="load" />
          <p v-else-if="!copies.length" class="muted">暂无副本记录</p>
          <div v-else class="stack gap10" style="max-height: 46dvh; overflow: auto">
            <div v-for="cp in copies" :key="cp.id" class="between list-row">
              <div class="grow">
                <RouterLink :to="a.link('trace', { tab: 'copies', id: cp.id })" class="code"
                  >{{ cp.id }} · 追溯</RouterLink
                >
                <small
                  >{{ cp.status }} · {{ cp.location || '无馆内位置' }}
                  {{ cp.reservedFor ? '已预留' : cp.shelvingTask ? '已关联上架或补货任务' : '' }}</small
                >
              </div>
              <div
                v-if="
                  !cp.shelvingTask &&
                  !cp.reservedFor &&
                  ['公开在架', '内部在库', '暂不可用'].includes(cp.status)
                "
                class="actions"
              >
                <Button
                  size="small"
                  type="button"
                  text
                  :disabled="a.pending"
                  @click="inspect(cp, '维修')"
                  >送修</Button
                >
                <Button size="small" type="button" text severity="danger" @click="inspect(cp, '注销')"
                  >注销</Button
                >
              </div>
            </div>
          </div>
        </template>
        <template v-else>
          <label
            >{{ tab }}数量<InputNumber
              v-model="qty"
              :min="1"
              :max="tab === '补货' ? 72 : 200"
              show-buttons
              :allow-empty="false"
          /></label>
          <p class="note">
            {{
              tab === '补货'
                ? '创建任务时预留具体副本和书架空间。结单时按实际数量上架，多余副本解除预留。'
                : '优先进入待上架区，超出公开分配的副本转入内部书库。'
            }}
          </p>
        </template>
      </template>
      <PurchaseFields
        v-if="!book || tab === '追加副本'"
        v-model="purchase"
        :qty="book ? qty : form.quantity"
      />
      <Button
        v-if="tab !== '副本盘点'"
        type="submit"
        :disabled="(!book || tab === '追加副本') && !validPurchase(purchase)"
        :loading="a.pending"
        >{{ book ? '提交' + tab : '确认入库' }}</Button
      >
    </form>
  </Dialog>
  <Dialog
    modal
    :visible="!!confirm"
    :header="operation + '馆藏副本'"
    @update:visible="confirm = undefined"
  >
    <div class="form">
      <p>
        {{ operation === '注销' ? '注销后该副本将退出有效馆藏。' : '将生成图书修复任务。' }}请核对编号
        {{ confirm?.id }}。
      </p>
      <label>处理原因<Textarea v-model="reason" rows="3" maxlength="400" required /></label>
      <Button
        :severity="operation === '注销' ? 'danger' : 'primary'"
        :disabled="!reason.trim()"
        :loading="a.pending"
        @click="manage(confirm!, operation)"
        >确认{{ operation }}</Button
      >
    </div>
  </Dialog>
</template>
