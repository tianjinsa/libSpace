import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  useApp,
  effects,
  pickup,
  type BookFilters,
  type BookResults,
  type Book,
  type BookHit,
  type BookFacet,
} from '../store'

export type SearchForm = Required<
  Pick<BookFilters, 'field' | 'state' | 'sort' | 'category' | 'floor'>
> & {
  q: string
  expanded: boolean
  grouped: boolean
  exact: boolean
  author: string
  publisher: string
  titleWords: string
  yearFrom: string
  yearTo: string
}
type Comparison = { title: string; previousPage: number; previousScroll: number }
type Draft = {
  owner?: string
  role: string
  form: SearchForm
  page: number
  scroll: number
  selected?: string
  comparison?: Comparison
}
const scrollTop = () => document.querySelector('.page')?.scrollTop ?? 0
const scrollTo = (top: number) => document.querySelector('.page')?.scrollTo(0, top)

export function useCatalogue() {
  const a = useApp(),
    route = useRoute(),
    router = useRouter()
  const advancedKeys = ['author', 'publisher', 'titleWords', 'yearFrom', 'yearTo'] as const
  const defaults = (): SearchForm => ({
    q: '',
    expanded: false,
    exact: false,
    author: '',
    publisher: '',
    titleWords: '',
    yearFrom: '',
    yearTo: '',
    field: 'all',
    sort: 'relevance',
    state: 'all',
    category: '',
    floor: '',
    grouped: !a.internal,
  })
  // Only restore data belonging to this role and this local browser history entry.
  const saved: Draft | undefined = history.state?.bookDraft
  const draft = saved && saved.owner === a.user?.id && saved.role === a.role ? saved : undefined
  if (saved) history.replaceState({ ...history.state, bookDraft: null }, '')
  const form = reactive<SearchForm>(
    draft?.form ?? { ...defaults(), q: String(route.query.q || '').slice(0, 160) },
  )
  const page = ref(draft?.page ?? 1),
    comparison = ref<Comparison | undefined>(draft?.comparison)
  const exportPath = ref(''),
    items = ref<BookHit[]>([]),
    facets = ref<BookFacet[]>([]),
    total = ref(0),
    selected = ref<Book>(),
    changing = ref(true),
    paging = ref(false),
    loading = ref(false),
    failed = ref(false)
  const yearError = computed(() => {
    const { yearFrom, yearTo } = form
    if ([yearFrom, yearTo].some((y) => y && !/^[1-9]\d{3}$/.test(y))) return '出版年份请填写四位数字'
    return yearFrom && yearTo && yearFrom > yearTo ? '出版起年不能晚于止年' : ''
  })
  const grouped = computed(() => form.grouped && !comparison.value && !route.query.id)
  const editionCount = computed(() =>
    facets.value.reduce(
      (n, x) =>
        n +
        ((!form.category || x.category === form.category) && (!form.floor || x.floor === form.floor)
          ? x.n
          : 0),
      0,
    ),
  )
  const pickupClosed = computed(() => effects(pickup, a.state).blocked)
  const closed = (b: Book) => effects(b.shelf || pickup, a.state).blocked
  const status = (b: Book) =>
    b.available && !closed(b)
      ? '在架可借'
      : b.storage && !pickupClosed.value
        ? '可申请取书'
        : closed(b)
          ? '暂停开放'
          : '暂不可借'
  let seq = 0,
    timer: number | undefined,
    opened = false,
    queued = false
  let restoreScroll = draft?.scroll,
    restoreBook = draft?.selected
  async function load() {
    const request = ++seq
    if (yearError.value) {
      loading.value = false
      return
    }
    failed.value = false
    loading.value = true
    try {
      const id = route.query.id
      const { q, field, category, floor, state, sort } = form
      const params = new URLSearchParams(
        id
          ? { id: String(id) }
          : {
              q: q.trim(),
              ...Object.fromEntries(
                advancedKeys.flatMap((key) => {
                  const value = form[key].trim()
                  return value ? [[key, value]] : []
                }),
              ),
              field,
              match: form.exact ? 'exact' : 'contains',
              state,
              sort,
              page: String(page.value),
              group: grouped.value ? 'title' : 'edition',
              ...(floor ? { floor } : {}),
              ...(category ? { category } : {}),
              ...(comparison.value ? { title: comparison.value.title } : { facets: '1' }),
            },
      )
      const data = await a.api<BookResults>('books?' + params)
      if (request !== seq) return
      const last = Math.max(1, Math.ceil(data.total / 18))
      if (!id && page.value > last) {
        page.value = last
        void load()
        return
      }
      exportPath.value = 'books?' + params
      changing.value = false
      paging.value = false
      items.value = data.items
      total.value = data.total
      if (data.facets) facets.value = data.facets
      failed.value = false
      if (id && !opened) {
        selected.value = data.items[0]
        opened = true
      } else if (restoreBook || selected.value)
        selected.value = data.items.find((b) => b.id === (restoreBook ?? selected.value?.id))
      restoreBook = undefined
      if (restoreScroll !== undefined) {
        const top = restoreScroll
        restoreScroll = undefined
        await nextTick()
        scrollTo(top)
      }
    } catch (e) {
      if (request === seq) {
        failed.value = true
        a.error(e)
      }
    } finally {
      if (request === seq) {
        loading.value = false
        if (queued) {
          queued = false
          void load()
        }
      }
    }
  }
  function stop() {
    clearTimeout(timer)
    timer = undefined
    queued = false
    paging.value = false
    changing.value = true
    failed.value = false
    loading.value = true
    seq++
  }
  function search() {
    stop()
    comparison.value = undefined
    selected.value = undefined
    page.value = 1
    restoreScroll = undefined
    restoreBook = undefined
    // Keep visible fields still while editing. From deep in a long list only
    // scroll enough to reveal the result count and the first matching row.
    const tools = document.querySelector('.result-tools')
    const viewport = document.querySelector('.page')
    if (!tools) scrollTo(0)
    else if (viewport && tools.getBoundingClientRect().top < viewport.getBoundingClientRect().top)
      tools.scrollIntoView({ block: 'start' })
    if (route.query.id || route.query.q) void router.replace(a.link('books'))
    else void load()
  }
  function update(changes: Partial<SearchForm>) {
    Object.assign(form, changes)
    if (
      Object.keys(changes).length === 1 &&
      ['q', 'titleWords', 'author', 'publisher', 'yearFrom', 'yearTo'].includes(Object.keys(changes)[0])
    ) {
      stop()
      timer = window.setTimeout(search, 320)
    } else search()
  }
  function clearFilter() {
    update(defaults())
  }
  function go(n: number, sameResults = true) {
    stop()
    paging.value = sameResults
    page.value = n
    void load()
  }
  function compare(book: Book) {
    comparison.value = { title: book.title, previousPage: page.value, previousScroll: scrollTop() }
    selected.value = undefined
    scrollTo(0)
    go(1, false)
  }
  function previous() {
    const previous = comparison.value
    if (!previous) return
    comparison.value = undefined
    restoreScroll = previous.previousScroll
    go(previous.previousPage, false)
  }
  function locate(book: Book, showRoute = false) {
    if (!book.shelf) return
    const bookDraft: Draft = {
      owner: a.user?.id,
      role: a.role,
      form: { ...form },
      page: page.value,
      selected: selected.value?.id,
      comparison: comparison.value ? { ...comparison.value } : undefined,
      scroll: scrollTop(),
    }
    history.replaceState({ ...history.state, bookDraft }, '')
    void a.locate(book.shelf, showRoute, book.tier)
  }
  watch([() => route.query.id, () => route.query.q], ([id, q]) => {
    if (a.page !== 'books') return
    stop()
    opened = false
    if (id || q) Object.assign(form, defaults(), { q: String(q || '').slice(0, 160) })
    comparison.value = undefined
    selected.value = undefined
    page.value = 1
    void load()
  })
  watch(
    () => a.stamp('books', 'map'),
    () => {
      if (timer !== undefined) return
      if (loading.value) queued = true
      else void load()
    },
  )
  onBeforeUnmount(stop)
  void load()
  return {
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
  }
}
