import { onBeforeUnmount } from 'vue'
import { W, H, center, court, ringPoint, type Place, type Point } from '../store'
import type { MapViewpoint } from './model'

type Pose = Point & { zoom: number; bearing: number; tilt: number }
export type Frame = Pose & { width: number; height: number; scale: number; cx: number; cy: number }
const home = (): Pose => ({ x: W / 2, y: H / 2, zoom: 1, bearing: 0, tilt: 0.54 })
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const angle = (a: Point, b: Point) => Math.atan2(a.y - b.y, a.x - b.x)

/** Orthographic orbit over the floor. Both renderers use the same ground projection,
 * including the inverse for hit testing and two-finger, cursor-anchored gestures. */
export function useCamera(
  three: boolean,
  floor: () => string,
  paint: (frame: Frame) => void,
  pick: (screen: Point, ground: Point) => void,
  hover?: (screen?: Point) => void,
) {
  let pose = home(),
    width = 0,
    height = 0,
    fit = 1,
    cx = 0,
    cy = 0,
    raf = 0
  const tilt = () => (three ? pose.tilt : 0)
  function ground(p: Point) {
    const dx = (p.x - cx) / (fit * pose.zoom),
      dy = (p.y - cy) / (fit * pose.zoom * Math.cos(tilt()))
    const c = Math.cos(pose.bearing),
      s = Math.sin(pose.bearing)
    return { x: pose.x + dx * c + dy * s, y: pose.y - dx * s + dy * c }
  }
  function redraw() {
    if (!width || !height) return
    pose.x = clamp(pose.x, (-width * 0.29) / (fit * pose.zoom), W + (width * 0.29) / (fit * pose.zoom))
    pose.y = clamp(pose.y, (-height * 0.29) / (fit * pose.zoom), H + (height * 0.29) / (fit * pose.zoom))
    paint({ ...pose, tilt: tilt(), width, height, scale: fit * pose.zoom, cx, cy })
  }
  const stop = () => {
    cancelAnimationFrame(raf)
    raf = 0
    hover?.()
  }
  function tween(to: Pose, ms = 320) {
    stop()
    if (!width || !height || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      pose = to
      redraw()
      return
    }
    const start = performance.now(),
      from = { ...pose }
    const tick = (now: number) => {
      const t = clamp((now - start) / ms, 0, 1),
        k = 1 - (1 - t) ** 3
      pose = {
        x: from.x + k * (to.x - from.x),
        y: from.y + k * (to.y - from.y),
        zoom: from.zoom * (to.zoom / from.zoom) ** k,
        bearing: wrap(from.bearing + k * wrap(to.bearing - from.bearing)),
        tilt: from.tilt + k * (to.tilt - from.tilt),
      }
      redraw()
      raf = t < 1 ? requestAnimationFrame(tick) : 0
    }
    raf = requestAnimationFrame(tick)
  }
  function resize(w: number, h: number) {
    if (!w || !h) return
    width = w
    height = h
    const compact = window.innerWidth <= 820
    cx = w / 2
    cy = h / 2 + (compact ? 22 : 0)
    fit = Math.max(0.48, Math.min((w - (compact ? 16 : 110)) / W, (h - (compact ? 134 : 144)) / H))
    redraw()
  }
  const viewpoint = (): MapViewpoint => ({ ...pose, floor: floor() })
  function restore(initial?: MapViewpoint) {
    stop()
    if (initial?.floor === floor()) pose = { ...initial }
    else pose = home()
    redraw()
  }
  function focus(p?: Place, level = 1) {
    const target = p ? (p.design === 'arc' ? ringPoint(p.angle) : center(p)) : { x: W / 2, y: H / 2 }
    const zoom = p?.kind === 'seat' ? clamp(Math.max(level, 19.6 / fit), 1, 16) : level
    tween(p ? { ...pose, ...target, zoom } : home())
  }
  function overview(points: Point[]) {
    if (!points.length) return
    const c = Math.cos(pose.bearing),
      s = Math.sin(pose.bearing)
    const xs = points.map((p) => p.x * c - p.y * s),
      ys = points.map((p) => p.x * s + p.y * c)
    const x = (Math.max(...xs) + Math.min(...xs)) / 2,
      y = (Math.max(...ys) + Math.min(...ys)) / 2
    const compact = window.innerWidth <= 820
    const zoom = clamp(
      Math.min(
        (width - (compact ? 52 : 165)) / (Math.max(...xs) - Math.min(...xs) + 13),
        (height - (compact ? 235 : 148)) / ((Math.max(...ys) - Math.min(...ys)) * Math.cos(tilt()) + 15),
      ) / fit,
      0.6,
      9,
    )
    const lift = compact ? Math.min(56, height * 0.07) / (fit * zoom * Math.cos(tilt())) : 0
    tween({ ...pose, x: c * x + s * (y + lift), y: -s * x + c * (y + lift), zoom }, 380)
  }
  function inspectLift(p: Place, elevation = 0) {
    if (!three || p.kind !== 'lift') return
    const bearing = wrap((p.angle * Math.PI) / 180 - p.rotation + 0.27),
      tilt = 0.96
    const c = center(p),
      rise = (5 + Math.max(0, elevation) * 0.5) * Math.tan(tilt)
    const zoom = clamp(
      Math.min(width / (32 * fit), height / ((28 + Math.max(0, elevation) * 0.96) * fit)),
      1,
      14,
    )
    tween(
      { bearing, tilt, zoom, x: c.x - rise * Math.sin(bearing), y: c.y - rise * Math.cos(bearing) },
      480,
    )
  }
  function lookDown(p?: Place) {
    tween(
      {
        ...pose,
        ...(p?.kind === 'lift' ? center(p) : { x: court.x, y: court.y }),
        tilt: p?.kind === 'lift' ? 0.038 : 0.025,
        zoom: clamp(Math.min(width, height) / ((p?.kind === 'lift' ? 27 : 42) * fit), 1, 15),
      },
      400,
    )
  }
  function change(factor: number) {
    tween({ ...pose, zoom: clamp(pose.zoom * factor, 0.6, 16) }, 165)
  }
  function pin(before: Point, after: Point, ratio: number, delta: number) {
    const old = ground(before)
    pose.zoom = clamp(pose.zoom * ratio, 0.6, 16)
    pose.bearing = wrap(pose.bearing + delta)
    const next = ground(after)
    pose.x += old.x - next.x
    pose.y += old.y - next.y
    redraw()
  }
  const pointers = new Map<number, Point>()
  let start: Point | undefined,
    drag = false,
    rotating = false
  function local(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  function down(e: PointerEvent) {
    if ((e.button !== 0 && e.button !== 2) || pointers.size >= 2) return
    stop()
    const host = e.currentTarget as HTMLElement
    host.setPointerCapture(e.pointerId)
    const p = local(e)
    if (!pointers.size) {
      start = p
      rotating = e.button === 2
      drag = false
    } else drag = true
    pointers.set(e.pointerId, p)
  }
  function move(e: PointerEvent) {
    const prev = pointers.get(e.pointerId),
      pt = local(e)
    if (!prev) {
      if (!pointers.size && e.pointerType === 'mouse' && !raf) hover?.(pt)
      return
    }
    const other = [...pointers.entries()].find(([id]) => id !== e.pointerId)?.[1]
    if (!drag && start && gap(pt, start) < 4) return
    drag = true
    if (other) {
      const d = gap(prev, other)
      if (d > 5 && gap(pt, other) > 5)
        pin(
          midpoint(prev, other),
          midpoint(pt, other),
          gap(pt, other) / d,
          angle(pt, other) - angle(prev, other),
        )
    } else if (rotating) {
      pose.bearing = wrap(pose.bearing + (pt.x - prev.x) * 0.007)
      if (three) pose.tilt = clamp(pose.tilt + (pt.y - prev.y) * 0.005, 0.08, 1.18)
      redraw()
    } else pin(prev, pt, 1, 0)
    pointers.set(e.pointerId, pt)
  }
  function up(e: PointerEvent) {
    if (!pointers.delete(e.pointerId) || pointers.size) return
    const pt = local(e)
    if (!drag && !rotating && e.button === 0 && start && gap(pt, start) < 4) pick(pt, ground(pt))
    start = undefined
  }
  function cancel(e: PointerEvent) {
    if (pointers.delete(e.pointerId)) drag = true
  }
  // Both canvases handle taps and drags through Pointer Events. Only cancel
  // native actions on their host, never on the sheet, toolbar or document.
  function preventNative(e: Event) {
    if (e.cancelable) e.preventDefault()
  }
  function wheel(e: WheelEvent) {
    preventNative(e)
    if (!e.deltaY) return
    stop()
    const p = local(e)
    pin(p, p, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.045 : 0.0014)), 0)
  }
  function key(e: KeyboardEvent) {
    if (e.key === '+' || e.key === '=') change(1.25)
    else if (e.key === '-') change(0.8)
    else if (e.key === '0') focus()
    else if (e.key.toLowerCase() === 'q' || e.key.toLowerCase() === 'e')
      tween(
        { ...pose, bearing: pose.bearing + ((e.key.toLowerCase() === 'q' ? -1 : 1) * Math.PI) / 12 },
        175,
      )
    else if (e.key.startsWith('Arrow')) {
      stop()
      const dx = e.key === 'ArrowLeft' ? 36 : e.key === 'ArrowRight' ? -36 : 0
      const dy = e.key === 'ArrowUp' ? 36 : e.key === 'ArrowDown' ? -36 : 0
      pin({ x: cx, y: cy }, { x: cx + dx, y: cy + dy }, 1, 0)
    } else return
    e.preventDefault()
  }
  onBeforeUnmount(stop)
  return {
    events: {
      pointerdown: down,
      pointermove: move,
      pointerup: up,
      pointercancel: cancel,
      lostpointercapture: cancel,
      keydown: key,
      wheel,
      contextmenu: preventNative,
      dragstart: preventNative,
      touchstart: preventNative,
      touchmove: preventNative,
      // WebKit can also emit its own pinch and rotation events.
      gesturestart: preventNative,
      gesturechange: preventNative,
      gestureend: preventNative,
    },
    focus,
    overview,
    lookDown,
    inspectLift,
    change,
    resize,
    viewpoint,
    restore,
    ground,
  }
}
