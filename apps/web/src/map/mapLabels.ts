import type { Place } from '../store'
import { center, contains } from '../store'
import { face, type Scene } from './model'

export const mapLabelPixels = 10
export const mapLabelFont = '"Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
export const mapDetailScale = 1.05
export const mapSeatScale = 1.75

export type MapLabelLayer = 'main' | 'detail' | 'seat' | 'car'
type LocalLabel = {
  text: string
  x: number
  y: number
  size: number
  color: string
  strong: boolean
  angle: number
  layer: MapLabelLayer
}
export type MapLabel = LocalLabel & { worldX: number; worldY: number; bearing: number }

// Some room names are drawn in the adjacent, still-lit hallway.
export const nightInk = '#eaf5ff'
export const followsLighting = (p: Place, label: MapLabel) =>
  !/^#(?:fff|ffffff)$/i.test(label.color) &&
  (p.kind !== 'zone' || contains(p, label.worldX, label.worldY))

// Keep the floor plan's existing label copy, offsets, rotation and detail levels in one place.
export function mapLabels(p: Place, scene?: Pick<Scene, 'selected'>): MapLabel[] {
  const { localX: x, localY: y, w, h, id, name } = p
  const cx = x + w / 2,
    cy = y + h / 2
  const n = Number(id.slice(-2)) - 1
  const specs: LocalLabel[] = []
  const text = (
    text: string,
    x: number,
    y: number,
    size: number,
    color: string,
    strong = false,
    angle = 0,
    layer: MapLabelLayer = 'main',
  ) => specs.push({ text, x, y, size, color, strong, angle, layer })
  switch (p.kind) {
    case 'entrance':
    case 'exit': {
      const { lateral, offset } = face(p)
      const d = offset(0, -1.9)
      text(
        p.kind === 'entrance' ? '正门入口' : '出入口',
        cx + d.x,
        cy + d.y,
        p.kind === 'entrance' ? 19.5 : 16,
        '#ffffff',
        true,
        lateral ? 90 : 0,
      )
      break
    }
    case 'water': {
      const { width } = face(p)
      text(
        '饮水',
        cx,
        cy - 0.3,
        Math.min(17, width * 3.8),
        '#155475',
        true,
        p.design === 'recess' ? -90 : 0,
      )
      break
    }
    case 'atrium':
      if (p.design === 'void') {
        text('中庭挑空', cx, cy - 0.88, 23, '#375668', true)
        text('↓  F01 庭园', cx, cy + 1.55, 15.8, '#4b6c75')
      } else {
        text('一层庭园', cx, cy - 0.35, 21, '#346859', true)
        text('ATRIUM', cx, cy + 1.8, 12, '#477d6c')
      }
      break
    case 'door':
      if (p.design === 'staff') text('员工门', cx + 4.6, cy + 4.1, 15, '#814f1b', true)
      break
    case 'dock':
      text('卸货入口', cx + 1.6, cy, 18, '#fff', true)
      break
    case 'freight':
      text('货梯', cx, cy - 1.1, 24, '#714c27', true)
      text(p.floor === 'F01' ? '↓  B01' : '↑  F01', cx, cy + 1.65, 18, '#714c27')
      break
    case 'printer':
    case 'kiosk':
      text(p.kind === 'printer' ? '打印' : '自助', cx, cy, 21, '#fff', true)
      break
    case 'zone':
      if (p.design === 'freight') {
        text(name, cx, y + 36, 21, '#916638', true)
      } else if (!['salon', 'rooms', 'window', 'gallery'].includes(p.design || '')) {
        const caption = (w > 33 ? 'Z' + id.slice(-2) + '  ' : '') + name
        const mixed = p.design === 'study' || (p.design === 'stacks' && p.floor !== 'F01')
        const captionY =
          mixed && p.rotation ? (n === 1 ? 24.8 : 87.25) : mixed ? y + (n === 0 ? -1.6 : 1.25) : y + 2.04
        if (!(mixed && w < 23))
          text(caption, cx, captionY, w < 23 ? 16 : w < 34 ? 19.5 : 22, '#45566f', true)
      }
      break
    case 'aisle':
      if (p.design === 'arc') break
      if (p.design === 'landing')
        text(
          name.endsWith('前室') ? '楼梯前室' : '电梯厅',
          cx,
          cy - (name.endsWith('前室') ? 0.55 : 0),
          14.6,
          '#60748b',
          true,
          0,
          'detail',
        )
      else if (p.design === 'side') text(name, cx, cy, 13, '#60748b', true, 90, 'detail')
      else if (id.endsWith('-C18') && p.floor !== 'F01' && p.floor !== 'F08')
        text(name, cx + 0.83, cy, 15.5, '#5b7389', true, 90)
      else if (h > w && h > 25)
        text(name, cx, p.floor === 'B01' && h > 90 ? 131 : cy, 18.4, '#5b7389', true, 90)
      else if (w > 45)
        text(
          name,
          p.design === 'gallery' ? cx - 12 : cx,
          cy,
          p.design === 'gallery' ? 19.4 : 22.5,
          '#5c728b',
          true,
        )
      break
    case 'desk': {
      if (p.design === 'alcove')
        text(
          id.slice(-4),
          cx,
          cy + 1.86,
          10.4,
          scene?.selected === id ? '#fff' : '#654e35',
          true,
          0,
          'detail',
        )
      else
        text(
          id.slice(-4),
          cx,
          cy,
          10.6,
          p.power ? '#0e746f' : '#51473c',
          true,
          p.angle === 90 || p.angle === 270 ? -90 : 0,
          'detail',
        )
      break
    }
    case 'seat':
      text(id.slice(-2), cx, cy, p.design === 'sofa' ? 9.4 : 7.7, '#ffffff', true, 0, 'seat')
      break
    case 'shelf':
    case 'storage':
      text(id.slice(-3), cx, cy, 13, '#fff', true, -90)
      break
    case 'room':
    case 'office': {
      text(id.slice(4), cx, cy - 0.62, 12.5, '#2c4163', true)
      text(p.capacity ? p.capacity + ' 人' : '办公', cx, cy + 0.85, 12.2, '#42556d')
      const dir = p.angle === 180 ? 1 : -1
      text(
        name,
        cx,
        cy + dir * (h / 2 - 2.68),
        Math.min(18.2, ((w - 1.7) * 10) / name.length),
        '#3e526f',
        true,
      )
      break
    }
    case 'lift':
      text('电梯 ' + id.slice(-2), cx, y + h - 1.9, 16.5, '#ffffff', true, 0, 'car')
      break
    case 'stair':
      text('楼梯间', cx, y + h - 2.4, 22, '#fff', true)
      break
    case 'restroom':
      text('WC  卫生间', cx, cy + (p.angle === 180 ? -1 : 1) * 2.14, 21, '#405276', true)
      break
    case 'counter':
      text(name, cx, cy, w < 20 ? 22 : 28, '#fff', true)
      break
  }
  if (!specs.length) return []
  const c = center(p),
    cos = Math.cos(p.rotation),
    sin = Math.sin(p.rotation)
  return specs.map((spec) => {
    const dx = spec.x - cx,
      dy = spec.y - cy
    return {
      ...spec,
      worldX: c.x + (p.rotation ? dx * cos - dy * sin : dx),
      worldY: c.y + (p.rotation ? dx * sin + dy * cos : dy),
      bearing: p.rotation + (spec.angle * Math.PI) / 180,
    }
  })
}
