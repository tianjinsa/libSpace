import { watch, type Ref } from 'vue'
import { skin } from '../appearance'

// A selection can reuse the same Vue nodes and editors. Animate their rows
// after patching, without remounting controls, requests or the draggable sheet.
export function useInspectorMotion(
  host: Ref<HTMLElement | undefined>,
  selection: () => string | undefined,
) {
  watch(
    [host, selection, skin],
    ([panel, id, theme], _, cleanup) => {
      if (!panel || !id || theme !== 'endfield-blue') return
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
      if (reduced.matches) return

      const pending: Animation[] = []
      function enter(group: Element) {
        for (const row of group.children) {
          // Large zones can list hundreds of seats. Keep the sequence short
          // and leave controls below the initial viewport immediately available.
          if (pending.length >= 24) break
          if (row.matches('.sheet-grip, hr')) continue
          if (row.matches('.detail-rows, .zone-controls, .slot-timeline')) {
            enter(row)
            continue
          }
          const target = row.matches('.detail-head') ? row.querySelector('.badge') : row
          if (!target) continue
          pending.push(
            target.animate(
              [
                { opacity: 0, translate: '22px 0' },
                { opacity: 1, translate: '0 0' },
              ],
              {
                id: 'ef-detail-row',
                duration: 290,
                delay: Math.min(pending.length, 9) * 29 + Math.max(0, pending.length - 9) * 16,
                easing: 'cubic-bezier(.2,.75,.25,1)',
                fill: 'backwards',
              },
            ),
          )
        }
      }
      enter(panel)
      // A rapid reselect, keyboard focus or touch takes precedence over entry.
      const cancel = () => {
        for (const animation of pending) animation.cancel()
        pending.length = 0
        reduced.removeEventListener('change', cancel)
        panel.removeEventListener('pointerdown', cancel)
        panel.removeEventListener('focusin', cancel)
      }
      reduced.addEventListener('change', cancel)
      panel.addEventListener('pointerdown', cancel)
      panel.addEventListener('focusin', cancel)
      const last = pending.at(-1)
      if (last) last.onfinish = cancel
      cleanup(cancel)
    },
    { flush: 'post' },
  )
}
