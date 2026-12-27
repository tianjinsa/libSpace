import { ref } from 'vue'

export type Skin = 'classic' | 'endfield-blue'
const defaultSkin: Skin = 'endfield-blue'
export const skin = ref<Skin>(defaultSkin)
const key = 'libspace.appearance'

function apply(value: string | null) {
  skin.value = value === 'classic' ? 'classic' : defaultSkin
  const root = document.documentElement
  if (skin.value === 'classic') delete root.dataset.skin
  else root.dataset.skin = skin.value
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', skin.value === 'classic' ? '#4f46e5' : '#191d22')
}
export function changeSkin(next: Skin) {
  apply(next)
  try {
    localStorage.setItem(key, next)
  } catch {
    /* Local storage can be disabled in private sessions. */
  }
}

export function initAppearance() {
  try {
    apply(localStorage.getItem(key))
  } catch {
    apply(null)
  }
  window.addEventListener('storage', sync)
}
function sync(event: StorageEvent) {
  if (event.key === key || event.key === null) apply(event.newValue)
}
if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener('storage', sync))
