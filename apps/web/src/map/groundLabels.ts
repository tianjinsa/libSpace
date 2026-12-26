import * as T from 'three'
import type { Place } from '../store'
import { isLit } from './model'
import {
  followsLighting,
  nightInk,
  mapLabelFont,
  mapLabelPixels,
  mapLabels,
  type MapLabel,
} from './mapLabels'

type Piece = { matrix: T.Matrix4; sitter?: string }
type Point2 = [x: number, z: number]
type Point3 = [x: number, y: number, z: number]
type Rect = { x: number; z: number; c: number; s: number; halfW: number; halfH: number }
type Bounds = { left: number; right: number; near: number; far: number }
type Support = {
  rect: Rect
  bounds: Bounds
  top: number
  matrix: T.Matrix4
  round: boolean
  triangles?: Point3[]
}
const clearance = 0.035
const cell = 12
const atlasSize = 1024
const atlasScale = 4

function rect(x: number, z: number, w: number, h: number, c: number, s: number): Rect {
  return { x, z, c, s, halfW: w / 2, halfH: h / 2 }
}
function at(r: Rect, u: number, v: number): Point2 {
  return [r.x + u * r.c - v * r.s, r.z + u * r.s + v * r.c]
}
function bounds(r: Rect): Bounds {
  const x = Math.abs(r.c) * r.halfW + Math.abs(r.s) * r.halfH
  const z = Math.abs(r.s) * r.halfW + Math.abs(r.c) * r.halfH
  return { left: r.x - x, right: r.x + x, near: r.z - z, far: r.z + z }
}
function intersects(a: Rect, b: Rect) {
  // SAT in both local X/Z frames; axis-aligned extents alone overestimate around rotated objects.
  const dx = a.x - b.x,
    dz = a.z - b.z
  const c = Math.abs(a.c * b.c + a.s * b.s),
    s = Math.abs(a.c * b.s - a.s * b.c)
  return (
    Math.abs(dx * a.c + dz * a.s) <= a.halfW + c * b.halfW + s * b.halfH &&
    Math.abs(-dx * a.s + dz * a.c) <= a.halfH + s * b.halfW + c * b.halfH &&
    Math.abs(dx * b.c + dz * b.s) <= b.halfW + c * a.halfW + s * a.halfH &&
    Math.abs(-dx * b.s + dz * b.c) <= b.halfH + s * a.halfW + c * a.halfH
  )
}
function eachCell(b: Bounds, use: (key: string) => void) {
  for (let x = Math.floor(b.left / cell); x <= Math.floor(b.right / cell); x++)
    for (let z = Math.floor(b.near / cell); z <= Math.floor(b.far / cell); z++) use(x + ':' + z)
}
function clip(poly: Point3[], axis: 0 | 2, edge: number, sign: number) {
  const out: Point3[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length]
    const x = (a[axis] - edge) * sign,
      y = (b[axis] - edge) * sign
    if (x >= 0) out.push(a)
    if (x < 0 !== y < 0) {
      const t = x / (x - y)
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])
    }
  }
  return out
}

function makeSupportGrid(boxes: Piece[], round: Piece[], roundGeometry: T.BufferGeometry) {
  const buckets = new Map<string, Support[]>()
  const pos = roundGeometry.getAttribute('position')
  const index = roundGeometry.getIndex()
  const vertex = new T.Vector3()
  function add(piece: Piece, round: boolean) {
    if (piece.sitter) return
    const m = piece.matrix.elements
    const w = Math.hypot(m[0], m[2]),
      h = Math.hypot(m[8], m[10])
    if (!w || !h) return
    const r = rect(m[12], m[14], w, h, m[0] / w, m[2] / w)
    const support: Support = {
      rect: r,
      bounds: bounds(r),
      top: m[13] + Math.abs(m[5]) / 2,
      matrix: piece.matrix,
      round,
    }
    eachCell(support.bounds, (key) => {
      const list = buckets.get(key)
      if (list) list.push(support)
      else buckets.set(key, [support])
    })
  }
  for (const p of boxes) add(p, false)
  for (const p of round) add(p, true)
  function roundTop(support: Support, footprint: Rect, highest: number) {
    support.triangles ??= Array.from({ length: index?.count ?? pos.count }, (_, i) => {
      vertex.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(support.matrix)
      return [vertex.x, vertex.y, vertex.z]
    })
    const t = support.triangles
    const local = ([x, y, z]: Point3): Point3 => {
      x -= footprint.x
      z -= footprint.z
      return [x * footprint.c + z * footprint.s, y, -x * footprint.s + z * footprint.c]
    }
    // Clip the actual low-poly mesh to the full text footprint so a leaf does not
    // raise nearby words solely because its bounding box overlaps their corners.
    for (let i = 0; i < t.length; i += 3) {
      if (Math.max(t[i][1], t[i + 1][1], t[i + 2][1]) <= highest) continue
      let poly = [local(t[i]), local(t[i + 1]), local(t[i + 2])]
      poly = clip(poly, 0, -footprint.halfW, 1)
      poly = clip(poly, 0, footprint.halfW, -1)
      poly = clip(poly, 2, -footprint.halfH, 1)
      poly = clip(poly, 2, footprint.halfH, -1)
      for (const p of poly) highest = Math.max(highest, p[1])
    }
    return highest
  }
  return (footprint: Rect, floorY: number) => {
    let top = floorY
    const candidates = new Set<Support>()
    eachCell(bounds(footprint), (key) => {
      for (const candidate of buckets.get(key) ?? []) candidates.add(candidate)
    })
    for (const e of candidates)
      if (e.top > top && intersects(footprint, e.rect))
        top = e.round ? roundTop(e, footprint, top) : e.top
    return top
  }
}

type LOD = 'main' | 'detail' | 'seat'
type Packed = { page: Page; x: number; y: number; w: number; h: number }
type Caption = { p: Place; offset: number; ink: T.Color }
type Vertices = { captions: Caption[]; xyz: number[]; uv: number[]; rgb: number[]; idx: number[] }
type Page = {
  canvas: HTMLCanvasElement
  context: CanvasRenderingContext2D
  x: number
  y: number
  row: number
  buffers: Map<LOD, Vertices>
}
type Drawable = { label: MapLabel; rect: Rect; packed: Packed }
type FloorLayer = {
  group: T.Group
  detail: T.Group
  seat: T.Group
  geometries: T.BufferGeometry[]
  materials: T.MeshBasicMaterial[]
  textures: T.Texture[]
  luminance: (dark: ReadonlySet<string>) => void
}

function labelFootprint(labels: Drawable[]): Rect {
  const ref = labels[0].rect
  let minU = Infinity,
    minV = Infinity,
    maxU = -Infinity,
    maxV = -Infinity
  for (const { rect: r } of labels)
    for (const [s, t] of [
      [-1, -1],
      [-1, 1],
      [1, 1],
      [1, -1],
    ]) {
      const [x, z] = at(r, s * r.halfW, t * r.halfH)
      const dx = x - ref.x,
        dz = z - ref.z
      const u = dx * ref.c + dz * ref.s,
        v = -dx * ref.s + dz * ref.c
      minU = Math.min(minU, u)
      maxU = Math.max(maxU, u)
      minV = Math.min(minV, v)
      maxV = Math.max(maxV, v)
    }
  const [x, z] = at(ref, (minU + maxU) / 2, (minV + maxV) / 2)
  return rect(x, z, maxU - minU, maxV - minV, ref.c, ref.s)
}

function makeFloorLayer(
  objects: Place[],
  boxes: Piece[],
  round: Piece[],
  sphere: T.BufferGeometry,
  surfaces: ReadonlyMap<string, number>,
  muted: T.IUniform<boolean>,
): FloorLayer | undefined {
  const pages: Page[] = []
  const measure = document.createElement('canvas').getContext('2d')
  if (!measure) return
  const cache = new Map<string, Packed>()
  let lastPage: Page | undefined
  function loadLabel(label: MapLabel) {
    const { text, size, strong, color } = label
    // White shelf and sign lettering follows the plain-white 2D style.
    const outlined = !/^#(?:fff|ffffff)$/i.test(color)
    const key = JSON.stringify([text, size, strong, outlined])
    const hit = cache.get(key)
    if (hit) return hit
    const font = (strong ? '700 ' : '') + size * atlasScale + 'px ' + mapLabelFont
    measure!.font = font
    const metrics = measure!.measureText(text)
    const drawn = Math.max(metrics.width, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight)
    const pad = Math.ceil(2 + size * 0.095 * atlasScale)
    const h = Math.ceil(size * atlasScale * 1.16) + 2 * pad
    const w = Math.min(atlasSize, Math.ceil(drawn) + 2 * pad)
    if (lastPage && lastPage.x + w > atlasSize) {
      lastPage.x = 0
      lastPage.y += lastPage.row
      lastPage.row = 0
    }
    if (!lastPage || lastPage.y + h > atlasSize) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = atlasSize
      const context = canvas.getContext('2d')
      if (!context || h > atlasSize) return
      // Store coverage only, so minification never blends the glyph color with the atlas background.
      context.fillStyle = '#000'
      context.fillRect(0, 0, atlasSize, atlasSize)
      lastPage = { canvas, context, x: 0, y: 0, row: 0, buffers: new Map() }
      pages.push(lastPage)
    }
    const page = lastPage,
      ctx = page.context
    const packed = { page, x: page.x, y: page.y, w, h }
    ctx.font = font
    ctx.textAlign = 'center'
    const y = page.y + h / 2 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2
    // Green stores overall coverage, red stores just the fill. Filter both before blending.
    if (outlined) {
      ctx.lineJoin = 'round'
      ctx.lineWidth = Math.max(1.25, size * atlasScale * 0.065)
      ctx.strokeStyle = '#0f0'
      ctx.strokeText(text, page.x + w / 2, y, w - 2 * pad)
    }
    ctx.fillStyle = '#ff0'
    ctx.fillText(text, page.x + w / 2, y, w - 2 * pad)
    page.x += w
    page.row = Math.max(page.row, h)
    cache.set(key, packed)
    return packed
  }
  const support = makeSupportGrid(boxes, round, sphere)
  for (const p of objects) {
    const labels: Drawable[] = []
    for (const label of mapLabels(p)) {
      const packed = loadLabel(label)
      if (!packed) continue
      labels.push({
        label,
        packed,
        rect: rect(
          label.worldX,
          label.worldY,
          packed.w / (atlasScale * mapLabelPixels),
          packed.h / (atlasScale * mapLabelPixels),
          Math.cos(label.bearing),
          Math.sin(label.bearing),
        ),
      })
    }
    if (!labels.length) continue
    // Seat numbers follow the cushion, and Z03 follows its own floor.
    // The title of a duty office is independent of its desk text.
    const surface = surfaces.get(p.id)
    const dutyTitle = (label: MapLabel) =>
      p.kind === 'office' && p.name.endsWith('值班办公室') && label.text === p.name
    const fixed =
      p.kind === 'atrium' && p.design === 'void'
        ? 0
        : p.kind === 'seat' || (p.kind === 'zone' && p.id.endsWith('-Z03'))
          ? surface
          : undefined
    const supported = fixed === undefined ? labels.filter(({ label }) => !dutyTitle(label)) : []
    const base = fixed ?? (supported.length ? support(labelFootprint(supported), 0) : 0)
    for (const { label, packed, rect: r } of labels) {
      const y = (dutyTitle(label) ? (surface ?? 0) : base) + clearance
      const { page } = packed
      const layer = label.layer === 'car' ? 'main' : label.layer
      let vtx = page.buffers.get(layer)
      if (!vtx) page.buffers.set(layer, (vtx = { captions: [], xyz: [], uv: [], rgb: [], idx: [] }))
      const ink = new T.Color(label.color)
      const offset = vtx.xyz.length / 3
      if (followsLighting(p, label)) vtx.captions.push({ p, offset, ink })
      for (const [u, v] of [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
      ]) {
        const [x, z] = at(r, (2 * u - 1) * r.halfW, (2 * v - 1) * r.halfH)
        vtx.xyz.push(x, y, z)
        vtx.rgb.push(ink.r, ink.g, ink.b)
        vtx.uv.push((packed.x + u * packed.w) / atlasSize, 1 - (packed.y + v * packed.h) / atlasSize)
      }
      vtx.idx.push(offset, offset + 1, offset + 2, offset, offset + 2, offset + 3)
    }
  }
  const group = new T.Group(),
    detail = new T.Group(),
    seat = new T.Group()
  group.add(detail, seat)
  // Reuse the glyph atlas when a circuit is switched. Only change the
  // colour of the affected caption quads, including on cached floors.
  const colors: { attribute: T.Float32BufferAttribute; captions: Caption[] }[] = []
  const bright = new T.Color(nightInk)
  let previous: ReadonlySet<string> = new Set()
  const layer = {
    luminance(dark: ReadonlySet<string>) {
      if (dark.size === previous.size && [...dark].every((id) => previous.has(id))) return
      for (const { attribute, captions } of colors) {
        let changed = false
        for (const { p, offset, ink } of captions) {
          const on = isLit(p, dark)
          if (on === isLit(p, previous)) continue
          const c = on ? ink : bright
          for (let j = 0; j < 4; j++) attribute.setXYZ(offset + j, c.r, c.g, c.b)
          changed = true
        }
        if (changed) attribute.needsUpdate = true
      }
      previous = dark
    },
    group,
    detail,
    seat,
    geometries: [] as T.BufferGeometry[],
    materials: [] as T.MeshBasicMaterial[],
    textures: [] as T.Texture[],
  }
  for (const { canvas, buffers } of pages) {
    const texture = new T.CanvasTexture(canvas)
    texture.anisotropy = 8
    const material = new T.MeshBasicMaterial({
      alphaMap: texture,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      alphaTest: 0.01,
      toneMapped: false,
    })
    material.onBeforeCompile = (shader) => {
      shader.uniforms.muted = muted
      shader.fragmentShader =
        'uniform bool muted;\n' +
        shader.fragmentShader.replace(
          '#include <alphamap_fragment>',
          `vec2 glyph = texture2D(alphaMap, vAlphaMapUv).rg;
        vec3 outline = diffuseColor.g > 0.75 ? vec3(0.025,0.04,0.08) : vec3(1.0);
        diffuseColor.rgb = mix(outline, diffuseColor.rgb, clamp(glyph.r / max(glyph.g, 0.0001), 0.0, 1.0));
        if(muted) diffuseColor.rgb=vec3(dot(diffuseColor.rgb,vec3(.2126,.7152,.0722)));
        diffuseColor.a *= glyph.g;`,
        )
    }
    layer.textures.push(texture)
    layer.materials.push(material)
    for (const [lod, { xyz, uv, rgb, idx, captions }] of buffers) {
      const geo = new T.BufferGeometry()
      geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
      geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
      const attribute = new T.Float32BufferAttribute(rgb, 3)
      geo.setAttribute('color', attribute)
      if (captions.length) colors.push({ attribute, captions })
      geo.setIndex(idx)
      layer.geometries.push(geo)
      ;(lod === 'seat' ? seat : lod === 'detail' ? detail : group).add(new T.Mesh(geo, material))
    }
  }
  return layer
}
function release(layer: FloorLayer) {
  for (const geo of layer.geometries) geo.dispose()
  for (const material of layer.materials) material.dispose()
  for (const texture of layer.textures) texture.dispose()
  layer.group.clear()
  layer.detail.clear()
  layer.seat.clear()
}

export function makeGroundLabels() {
  const group = new T.Group()
  const floors = new Map<string, FloorLayer>()
  const muted = { value: false }
  let current: FloorLayer | undefined
  let currentKey = ''
  let detail = false,
    seat = false
  const refresh = () => {
    if (current) {
      current.detail.visible = detail
      current.seat.visible = seat
    }
  }
  return {
    group,
    update(
      key: string,
      objects: Place[],
      boxes: Piece[],
      round: Piece[],
      sphere: T.BufferGeometry,
      surfaces: ReadonlyMap<string, number>,
      grey: boolean,
      dark: ReadonlySet<string>,
    ) {
      muted.value = grey
      if (key === currentKey) return current?.luminance(dark)
      currentKey = key
      group.clear()
      current = floors.get(key)
      if (current) floors.delete(key)
      else current = makeFloorLayer(objects, boxes, round, sphere, surfaces, muted)
      if (!current) return
      current.luminance(dark)
      floors.set(key, current)
      group.add(current.group)
      if (floors.size > 2) {
        const old = floors.keys().next().value!
        release(floors.get(old)!)
        floors.delete(old)
      }
      refresh()
    },
    showDetails(showDetails: boolean, showSeats: boolean) {
      detail = showDetails
      seat = showSeats
      refresh()
    },
    dispose() {
      group.clear()
      for (const layer of floors.values()) release(layer)
      floors.clear()
      current = undefined
      currentKey = ''
    },
  }
}
