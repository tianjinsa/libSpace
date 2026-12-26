import { ref, watch, nextTick, useTemplateRef } from 'vue'

export function useListView(section: 'books' | 'study' | 'history') {
  const key = 'ls.view.' + section
  const list = ref((localStorage.getItem(key) ?? (section === 'history' ? 'list' : 'cards')) === 'list')
  watch(list, (enabled) => localStorage.setItem(key, enabled ? 'list' : 'cards'))
  return list
}

/** Reserve height before Vue removes the old rows. Setting it via a style
 * binding is too late when a child reads layout during unmount. Release
 * after the replacement rows have been rendered, including on failure. */
export function useResultArea(name: string, pending: () => boolean) {
  const area = useTemplateRef<HTMLElement>(name)
  watch(pending, async (busy) => {
    const el = area.value
    if (!el) return
    if (busy) el.style.minHeight = el.offsetHeight + 'px'
    else {
      await nextTick()
      if (!pending()) el.style.removeProperty('min-height')
    }
  })
}
