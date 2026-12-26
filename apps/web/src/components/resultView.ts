import { ref, watch } from 'vue'

export function useListView(section: 'books' | 'study') {
  const key = 'ls.view.' + section
  const list = ref(localStorage.getItem(key) === 'list')
  watch(list, (enabled) => localStorage.setItem(key, enabled ? 'list' : 'cards'))
  return list
}
