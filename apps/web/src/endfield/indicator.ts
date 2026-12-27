import { watch, type ObjectDirective } from 'vue'
import { skin } from '../appearance'

/**
 * Move a single ink plate behind the selected item. Read the rendered widths so
 * translated labels, badges and the responsive navigation all share the same path.
 * No pointer listeners, polling, or state separate from the controls' ARIA state.
 */
const release = new WeakMap<HTMLElement, () => void>()

function attach(el: HTMLElement) {
  const selected = () =>
    el.querySelector<HTMLElement>(
      ':scope > [aria-pressed="true"], :scope > [aria-current="page"], :scope > [aria-current="location"]',
    )
  let frame = 0
  let snapFrame = 0
  let previous: HTMLElement | null = null
  function measure() {
    const target = selected()
    if (!target || !target.offsetWidth) {
      delete el.dataset.ink
      previous = null
      return
    }
    // Resize and font loading can move the same item across breakpoints.
    // Snap those changes to the new box instead of animating across the viewport.
    cancelAnimationFrame(snapFrame)
    if (target === previous) {
      el.dataset.snap = ''
      snapFrame = requestAnimationFrame(() => delete el.dataset.snap)
    } else delete el.dataset.snap
    previous = target
    // Read all geometry before applying the style to avoid forced layout between writes.
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = target
    el.style.setProperty('--ef-x', offsetLeft + 'px')
    el.style.setProperty('--ef-y', offsetTop + 'px')
    el.style.setProperty('--ef-w', offsetWidth + 'px')
    el.style.setProperty('--ef-h', offsetHeight + 'px')
    el.dataset.ink = ''
  }
  function schedule() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
  }
  const size = new ResizeObserver(schedule)
  function observeItems() {
    size.disconnect()
    size.observe(el)
    for (const item of el.children) size.observe(item)
  }
  const state = new MutationObserver((changes) => {
    if (changes.some((c) => c.type === 'childList' && c.target === el)) observeItems()
    schedule()
  })
  observeItems()
  state.observe(el, {
    attributes: true,
    attributeFilter: ['aria-current', 'aria-pressed'],
    childList: true,
    subtree: true,
  })
  measure()
  return () => {
    size.disconnect()
    state.disconnect()
    cancelAnimationFrame(frame)
    cancelAnimationFrame(snapFrame)
    delete el.dataset.snap
    delete el.dataset.ink
    for (const prop of ['--ef-x', '--ef-y', '--ef-w', '--ef-h']) el.style.removeProperty(prop)
  }
}

export const vIndicator: ObjectDirective<HTMLElement> = {
  mounted(el) {
    release.set(
      el,
      watch(
        skin,
        (value, _, onCleanup) => {
          if (value === 'endfield-blue') onCleanup(attach(el))
        },
        { immediate: true, flush: 'post' },
      ),
    )
  },
  unmounted(el) {
    release.get(el)?.()
    release.delete(el)
  },
}
