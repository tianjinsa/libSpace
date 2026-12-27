import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useApp } from '../store'

/**
 * The request key includes every filter and page. A new key invalidates
 * results even during debounce. Same-key live updates coalesce behind the
 * current request so a busy WebSocket cannot starve the initial response.
 */
export function useQuery<T>(
  key: () => string,
  stamp?: () => number,
  debounce = 0,
  fetcher?: (path: string) => Promise<T>,
) {
  const a = useApp()
  const query = computed(key)
  const snapshot = shallowRef<{ key: string; value: T }>()
  const failed = ref(false)
  const fetching = ref(false)
  const data = computed(() => (snapshot.value?.key === query.value ? snapshot.value.value : undefined))
  const loading = computed(() => !!query.value && data.value === undefined && !failed.value)
  let generation = 0
  let timer: number | undefined
  let refreshAgain = false
  let disposed = false

  async function load() {
    if (disposed || !query.value) return
    clearTimeout(timer)
    timer = undefined
    const request = ++generation
    const path = query.value
    const current = () => request === generation && path === query.value && !disposed
    fetching.value = true
    failed.value = false
    try {
      const value = await (fetcher ? fetcher(path) : a.api<T>(path))
      if (value == null) throw new Error('未收到有效的查询结果')
      if (current()) snapshot.value = { key: path, value }
    } catch {
      if (current()) {
        failed.value = true
        if (data.value !== undefined) a.say('刷新失败，当前显示上次加载的结果', true)
      }
    } finally {
      if (current()) {
        fetching.value = false
        if (refreshAgain) {
          refreshAgain = false
          void load()
        }
      }
    }
  }
  watch(
    query,
    (path, previous) => {
      generation++
      clearTimeout(timer)
      timer = undefined
      snapshot.value = undefined
      failed.value = fetching.value = refreshAgain = false
      if (!path) return
      if (debounce && previous !== undefined) timer = window.setTimeout(load, debounce)
      else void load()
    },
    { immediate: true },
  )
  if (stamp)
    watch(stamp, () => {
      if (!query.value || timer !== undefined) return
      if (fetching.value) refreshAgain = true
      else void load()
    })
  onScopeDispose(() => {
    disposed = true
    clearTimeout(timer)
  })
  return { data, loading, failed, fetching, load, path: query }
}
