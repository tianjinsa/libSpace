<script setup lang="ts">
import ExportCsv from '../components/ExportCsv.vue'
import PurchaseFields from '../trace/PurchaseFields.vue'
import { newPurchase, validPurchase } from '../trace/ui'
import { ref, reactive, computed, watch } from 'vue'
import { useQuery } from '../components/useQuery'
import RequestState from '../components/RequestState.vue'
import { useApp, publicShelves, nameOf, shelfCategory } from '../store'
import type { ShelfChoice } from '../../../../packages/shared/bookFlow'
import type { Book } from '../store'

const props = defineProps<{ book?: Book }>(),
  emit = defineEmits<{ close: []; ordered: [] }>(),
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
  shelf: '',
})
const {
  data: free,
  failed: choiceError,
  load: reloadChoices,
} = useQuery<ShelfChoice[]>(
  () => (!props.book && form.quantity ? 'shelf-choices?quantity=' + form.quantity : ''),
  () => a.stamp('books'),
  180,
)
const choices = computed(() => {
  const available = new Map(free.value?.map((s) => [s.shelf, s]))
  return publicShelves
    .filter((p) => available.has(p.id))
    .map((p) => {
      const spot = available.get(p.id)!
      const category = shelfCategory(p)
      return {
        ...spot,
        category,
        label:
          p.id +
          ' · ' +
          category +
          ' · 第 ' +
          spot.tier +
          (spot.span > 1 ? '–' + (spot.tier + spot.span - 1) : '') +
          ' 层',
      }
    })
    .sort(
      (a, b) =>
        Number(b.category === form.category) - Number(a.category === form.category) ||
        a.shelf.localeCompare(b.shelf),
    )
})
const placement = computed(() => choices.value.find((p) => p.shelf === form.shelf))
watch(
  () => form.quantity,
  () => {
    form.shelf = ''
  },
)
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
  if (path === 'copies' && !validPurchase(purchase.value)) return
  if (!b && !placement.value) return
  const data = !b
    ? { ...form, tier: placement.value!.tier, publishedYear: form.publishedYear ?? undefined }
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
        ? '已预留架位，实物到馆后请在馆藏流转中确认到货'
        : path === 'allocate' && b.available
          ? '已创建整体迁移任务'
          : path === 'restock'
            ? '已创建补货任务'
            : '馆藏更新成功',
    )
  ) {
    if (!b) emit('ordered')
    else emit('close')
  }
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
  <Dialog
    :visible="true"
    modal
    :header="book ? book.title : '新增图书'"
    :style="{ width: book ? 'min(540px,94vw)' : 'min(620px,94vw)' }"
    @update:visible="emit('close')"
  >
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
        <label>简介<Textarea v-model="form.summary" required maxlength="500" rows="2" /></label>
        <div class="placement">
          <label
            >计划册数<InputNumber
              v-model="form.quantity"
              input-id="order-quantity"
              show-buttons
              :min="1"
              :max="72"
              :allow-empty="false"
          /></label>
          <label
            >目标书架<Select
              v-model="form.shelf"
              :options="choices"
              filter
              :loading="!free && !choiceError"
              :disabled="!free || choiceError"
              option-label="label"
              option-value="shelf"
              aria-label="目标书架"
              placeholder="请选择可用书架"
          /></label>
        </div>
        <RequestState v-if="choiceError" label="可用书架" failed @retry="reloadChoices" />
        <p v-else-if="free && !free.length" class="note warn">
          没有可容纳整批图书的连续架位。请减少册数或释放架位后再试。
        </p>
        <div v-else class="note stack gap6">
          <b v-if="placement">{{ placement.label }} · 预留 {{ form.quantity }} 格</b>
          <span
            >只列出能放下整批的开放书架，同类优先。保存后进入待到货，验收时登记采购批次和实收数量，馆员上架后方可借阅。</span
          >
        </div>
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
          <div class="between wrap">
            <RouterLink :to="a.link('trace', { tab: 'copies', bookId: book.id })"
              >完整副本履历 · 按批次和状态查询</RouterLink
            >
            <ExportCsv
              :file="'副本盘点-' + book.id"
              :source="'copies?id=' + encodeURIComponent(book.id)"
              :disabled="!copies?.length || failed"
            />
          </div>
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
        unit="册"
        v-if="book && tab === '追加副本'"
        v-model="purchase"
        :qty="book ? qty : form.quantity"
      />
      <Button
        v-if="tab !== '副本盘点'"
        type="submit"
        :disabled="!book ? !placement || choiceError : tab === '追加副本' && !validPurchase(purchase)"
        :loading="a.pending"
        >{{ book ? '提交' + tab : '保存待到货计划' }}</Button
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
<style scoped>
.placement {
  display: grid;
  grid-template-columns: minmax(125px, 0.7fr) minmax(0, 1.4fr);
  gap: 12px;
}
.placement label,
.placement :deep(.p-inputnumber-input) {
  min-width: 0;
  width: 100%;
}
@media (max-width: 520px) {
  .placement {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
