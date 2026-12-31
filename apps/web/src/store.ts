import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { useRoute, useRouter } from 'vue-router'
import { useToast } from 'primevue/usetoast'
import { initialLifts, overviewTopics } from '../../../packages/shared'
import { mergeOverview } from './overview'
import type { Overview, OverviewTopic, OverviewPatch, Role, User } from '../../../packages/shared'
import type { Page } from './router'
export * from '../../../packages/shared'
export * from '../../../packages/spatial'
export * from '../../../packages/algorithms'

export const useApp = defineStore('app', () => {
  const route = useRoute(),
    router = useRouter(),
    toast = useToast()
  const role = computed(() => (route.meta.role || 'student') as Role),
    page = computed(() => route.meta.page as Page)
  const internal = computed(() => ['staff', 'admin'].includes(role.value))
  const user = ref<User | null>(null),
    key = ref(''),
    connected = ref(false),
    pending = ref(false)
  const now = ref(Date.now()),
    serverOffset = ref(0)
  const emptyState = (): Overview => ({
    closed: [],
    slots: [],
    faults: [],
    shelves: [],
    jobs: [],
    notices: [],
    emergency: null,
    lifts: initialLifts(),
    revision: 0,
  })
  const state = shallowRef<Overview>(emptyState())
  const ready = shallowRef<OverviewTopic[]>([])
  const overviewFailed = ref(false)
  const pageReady = computed(() => {
    if (!['map', 'escape', 'study', 'lighting', 'manage', 'books'].includes(page.value)) return true
    return needed().every((t) => ready.value.includes(t))
  })
  const count = ref<Record<string, number>>({})
  const logged = computed(
    () => role.value === 'kiosk' || (!!key.value && user.value?.role === role.value),
  )
  function restore() {
    const v = sessionStorage.getItem('ls.' + role.value)
    user.value = null
    key.value = ''
    if (v && role.value !== 'kiosk') {
      const data = JSON.parse(v)
      user.value = data.user
      key.value = data.token
    }
    resetSync()
    state.value = emptyState()
  }
  function say(detail: string, error = false) {
    toast.add({ severity: error ? 'error' : 'success', summary: detail, life: error ? 4600 : 2400 })
  }
  let helloRevision: number | undefined
  let earlyRevision = Infinity
  async function api<T = unknown>(path: string, data?: unknown, access = key.value): Promise<T> {
    const headers: Record<string, string> = {}
    const session = epoch
    const early = data === undefined && helloRevision === undefined && !path.startsWith('overview?')
    if (early) headers['X-LibSpace-Start'] = '1'
    if (access) headers.Authorization = 'Bearer ' + access
    const form = data instanceof FormData
    if (data !== undefined) {
      if (!form) headers['Content-Type'] = 'application/json'
      headers['Idempotency-Key'] =
        crypto.randomUUID?.() ??
        Array.from(crypto.getRandomValues(new Uint8Array(16)))
          .map((v) => v.toString(16).padStart(2, '0'))
          .join('')
    }
    const response = await fetch('/api/' + path, {
      headers,
      method: data === undefined ? 'GET' : 'POST',
      body: form ? data : JSON.stringify(data),
    })
    if (!response.ok) {
      if (response.status === 401 && key.value && access === key.value) {
        sessionStorage.removeItem('ls.' + role.value)
        restore()
      }
      throw new Error((await response.json().catch(() => ({}))).message || '访问失败，请稍后重试')
    }
    if (early && session === epoch) {
      const version = Number(response.headers.get('X-LibSpace-Revision') ?? -1)
      if (helloRevision === undefined) earlyRevision = Math.min(earlyRevision, version)
      else if (version < helloRevision) sync(['all'], helloRevision)
    }
    const mime = response.headers.get('content-type') || ''
    return mime.startsWith('image/') || mime.startsWith('text/csv')
      ? ((await response.blob()) as T)
      : response.json()
  }
  function error(e: unknown) {
    say(e instanceof Error ? e.message : '请求失败，请检查网络', true)
  }
  async function act(path: string, data: unknown, message = '操作成功', done?: (result: any) => void) {
    if (pending.value) return false
    pending.value = true
    try {
      const result = await api(path, data)
      if (message) say(message)
      done?.(result)
      if (!connected.value) sync(['connected'])
      return true
    } catch (e) {
      error(e)
      return false
    } finally {
      pending.value = false
    }
  }
  async function login(id: string, password: string) {
    pending.value = true
    try {
      const result = await api<{ token: string; user: User }>('login', { id, password }, '')
      sessionStorage.setItem('ls.' + result.user.role, JSON.stringify(result))
      if (role.value !== result.user.role) await router.push('/' + result.user.role)
      else {
        restore()
        enterPage()
      }
    } catch (e) {
      error(e)
    } finally {
      pending.value = false
    }
  }
  async function logout() {
    await api('logout', {}).catch(() => {})
    sessionStorage.removeItem('ls.' + role.value)
    restore()
  }
  function link(p: Page, query: Record<string, string> = {}) {
    if (p === 'map') {
      const from = page.value === 'map' ? route.query.from : page.value
      if (
        from === 'study' ||
        from === 'records' ||
        from === 'books' ||
        (from === 'stats' && role.value === 'admin') ||
        (from === 'tasks' && (page.value === 'map' || !!query.id))
      )
        query = { ...query, from }
    }
    return { path: '/' + role.value + '/' + p, query }
  }
  function locate(id: string, showRoute = false, tier?: number) {
    const openMap = page.value === 'map' && route.query.from ? router.replace : router.push
    return openMap(
      link('map', { id, ...(showRoute ? { route: '1' } : {}), ...(tier ? { tier: String(tier) } : {}) }),
    )
  }
  // Serialize reads per session. Topics arriving during a slow request stay queued.
  let view = 0
  let epoch = 0,
    reading = false,
    retry: number | undefined,
    backoff = 1200
  let socket: WebSocket | undefined, reconnect: number | undefined, flush: number | undefined
  // A revision only acknowledges the topics included in that response.
  // Explicit reloads and reconnects have no reliable lower bound.
  const events = new Set<string>(),
    dirty = new Map<OverviewTopic, number>(),
    received = new Map<OverviewTopic, number>()
  let announced = -1
  function resetSync() {
    epoch++
    ready.value = []
    overviewFailed.value = false
    reading = false
    events.clear()
    earlyRevision = Infinity
    announced = -1
    dirty.clear()
    received.clear()
    window.clearTimeout(flush)
    flush = undefined
    window.clearTimeout(retry)
    retry = undefined
    backoff = 1200
  }
  function needed() {
    const map = page.value === 'map',
      study = page.value === 'study',
      escape = page.value === 'escape'
    return overviewTopics.filter(
      (t) =>
        t === 'news' ||
        t === 'map' ||
        (map && (t !== 'staff' || internal.value)) ||
        (study && t === 'study') ||
        (escape && t === 'lifts'),
    )
  }
  // Keep cursors for delta reads, but require a fresh acknowledgement of each
  // topic on entry. A slow response from an earlier page cannot mark it ready.
  function enterPage() {
    view++
    ready.value = []
    dirty.clear()
    received.clear()
    retryOverview()
  }
  function retryOverview() {
    window.clearTimeout(retry)
    retry = undefined
    overviewFailed.value = false
    void refresh()
  }
  async function refresh(topics?: string[], revision = Infinity) {
    if (!logged.value) return
    for (const t of needed()) {
      if (topics && !topics.includes('all') && !topics.includes(t)) continue
      if (revision > (received.get(t) ?? -1)) dirty.set(t, Math.max(revision, dirty.get(t) ?? -1))
    }
    if (reading || !dirty.size || retry !== undefined) return
    const session = epoch,
      ticket = view,
      from = role.value
    reading = true
    const requested = [...dirty.keys()]
    dirty.clear()
    try {
      const started = Date.now()
      const { traffic, slotCursor, shelfCursor } = state.value
      const mine = page.value === 'study' && from === 'student' && requested.includes('study')
      let url = 'overview?topics=' + requested.join(',')
      if (traffic && requested.includes('traffic')) url += '&since=' + traffic.cursor
      if (slotCursor && requested.includes('study')) url += '&slotSince=' + slotCursor
      if (shelfCursor && requested.includes('books'))
        url += '&shelfSince=' + encodeURIComponent(shelfCursor)
      if (mine) url += '&mine=1'
      const patch = await api<OverviewPatch>(url)
      if (session === epoch && ticket === view && from === role.value && logged.value) {
        // Absence of a requested topic is not an empty result. A delta
        // response also carries the array (possibly empty) and its cursor.
        const present: Record<OverviewTopic, boolean> = {
          map: Array.isArray(patch.closed) && Array.isArray(patch.faults) && 'emergency' in patch,
          study: Array.isArray(patch.slots),
          books: Array.isArray(patch.shelves),
          news: Array.isArray(patch.notices),
          staff: Array.isArray(patch.jobs),
          lifts: !!patch.lifts,
          traffic: Array.isArray(patch.traffic?.visits),
        }
        if (!Number.isFinite(patch.revision) || requested.some((t) => !present[t])) {
          throw new Error('数据不完整，正在重新加载')
        }
        if (patch.traffic) serverOffset.value = Math.round(patch.traffic.at - (Date.now() + started) / 2)
        state.value = mergeOverview(state.value, patch)
        for (const t of requested) {
          received.set(t, patch.revision)
          if ((dirty.get(t) ?? Infinity) <= patch.revision) dirty.delete(t)
        }
        if (requested.some((t) => !ready.value.includes(t)))
          ready.value = [...new Set([...ready.value, ...requested])]
        overviewFailed.value = false
        backoff = 1200
      }
    } catch (e) {
      if (session === epoch && ticket === view && logged.value) {
        overviewFailed.value = true
        if (backoff === 1200) error(e)
        retry = window.setTimeout(() => {
          retry = undefined
          void refresh()
        }, backoff)
        backoff = Math.min(20000, backoff * 2)
      }
    } finally {
      if (session === epoch) {
        reading = false
        if (dirty.size) void refresh([])
      }
    }
  }
  function sync(topics: string[], revision = Infinity) {
    for (const t of topics) events.add(t)
    announced = Math.max(announced, revision)
    if (flush !== undefined || document.hidden) return
    flush = window.setTimeout(() => {
      flush = undefined
      if (document.hidden) return
      const revision = announced
      announced = -1
      if (!logged.value) {
        events.clear()
        return
      }
      if (events.has('connected')) events.add('all')
      void refresh([...events], revision)
      for (const t of events) count.value[t] = (count.value[t] || 0) + 1
      events.clear()
    }, 150)
  }
  function resume() {
    if (document.hidden) return
    if (events.size) sync(['all'])
    else void refresh()
  }
  function start() {
    const reconnecting = !!socket
    const ws = new WebSocket(
      (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws',
    )
    socket = ws
    ws.onopen = () => {
      if (socket === ws) connected.value = true
    }
    ws.onmessage = (e) => {
      if (socket !== ws) return
      const { topics, revision } = JSON.parse(e.data)
      if (topics.includes('connected')) {
        // Recheck queries that could have missed a commit before the socket
        // opened. A reconnect always revalidates even after a server restart.
        if (!reconnecting && Number.isSafeInteger(revision) && !document.hidden) {
          helloRevision = revision
          if (logged.value) {
            void refresh(undefined, revision)
            if (earlyRevision < revision) count.value.all = (count.value.all || 0) + 1
          }
        } else {
          helloRevision = -1
          sync(['connected'])
        }
      } else sync(topics, revision)
    }
    ws.onclose = () => {
      if (socket === ws) {
        connected.value = false
        reconnect = window.setTimeout(start, 3000)
      }
    }
  }
  function stop() {
    window.clearTimeout(reconnect)
    resetSync()
    const ws = socket
    socket = undefined
    helloRevision = undefined
    connected.value = false
    ws?.close()
  }
  function stamp(...topics: string[]) {
    return [...topics, 'all'].reduce((n, t) => n + (count.value[t] || 0), 0)
  }
  return {
    role,
    page,
    user,
    internal,
    logged,
    connected,
    state,
    serverOffset,
    now,
    pending,
    api,
    act,
    login,
    logout,
    restore,
    start,
    stop,
    refresh,
    resume,
    enterPage,
    retryOverview,
    pageReady,
    ready,
    overviewFailed,
    stamp,
    link,
    locate,
    say,
    error,
  }
})
