import * as T from 'three'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { states, hatchDegrees, type Footprint, type StatusMark } from './status'
import type { Point } from '../store'

export function floorShape(f: Footprint) {
  const ring = (r: Point[]) => r.map(({ x, y }) => new T.Vector2(x, -y))
  const shape = new T.Shape(ring(f.outer))
  for (const hole of f.holes) shape.holes.push(new T.Path(ring(hole)))
  return shape
}

// A world-aligned procedural hatch avoids textures at building scale. With the
// orthographic camera the derivatives are constant across a plane. Clamp the
// projected spacing and soften each edge by one device pixel at oblique angles.
const vertexShader = `
varying vec2 ground;
void main(){
  ground=position.xz;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`
const fragmentShader = `
varying vec2 ground;
uniform vec3 ink;
uniform float density, wash, stripe;
uniform vec2 direction;
void main(){
  float coord=dot(ground,direction);
  float px=max(.00001,length(vec2(dFdx(coord),dFdy(coord))));
  float pitch=clamp(4.4,13.*px*density,30.*px*density);
  float d=abs(fract(coord/pitch)-.5)*pitch;
  float band=1.-smoothstep(.0525*pitch-.5*px,.0525*pitch+.5*px,d);
  gl_FragColor=vec4(ink, mix(wash,stripe+wash*(1.-stripe),band));
  #include <colorspace_fragment>
}`

export function makeStatusGround() {
  const group = new T.Group()
  const meshes = new Map<Footprint, Map<string, T.Group>>()
  function free(g: T.Group) {
    for (const child of g.children) {
      const m = child as T.Mesh<T.BufferGeometry, T.Material>
      m.geometry.dispose()
      m.material.dispose()
    }
    group.remove(g)
  }
  function update(marks: StatusMark[], density: number) {
    const keep = new Set<T.Group>()
    for (const {
      shape,
      statuses: [key],
    } of marks) {
      if (!shape) continue
      let parts = meshes.get(shape)
      if (!parts) meshes.set(shape, (parts = new Map()))
      const hit = parts.get(key)
      if (hit) {
        keep.add(hit)
        continue
      }
      const theme = states[key]
      const angle = (hatchDegrees(key) * Math.PI) / 180
      const g = new T.Group()
      const geometry = new T.ShapeGeometry(floorShape(shape))
      geometry.rotateX(-Math.PI / 2)
      const material = new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          ink: { value: new T.Color(theme.fill) },
          wash: { value: theme.wash },
          stripe: { value: theme.stripe },
          direction: { value: new T.Vector2(Math.cos(angle), Math.sin(angle)) },
          density: { value: density },
        },
        vertexShader,
        fragmentShader,
      })
      const area = new T.Mesh(geometry, material)
      const vertices: number[] = []
      for (const r of [shape.outer, ...shape.holes]) {
        for (let i = 0; i < r.length; i++) {
          const a = r[i],
            b = r[(i + 1) % r.length]
          vertices.push(a.x, 0, a.y, b.x, 0, b.y)
        }
      }
      const outline = new LineSegments2(
        new LineSegmentsGeometry().setPositions(vertices),
        new LineMaterial({
          color: theme.fill,
          linewidth: (key === 'emergency' ? 2.6 : 1.8) * density,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          toneMapped: false,
        }),
      )
      // Above the paving and carpets, below route arrows. Depth-tested against
      // the opaque models, drawn before the transparent text atlas.
      g.position.y = 0.185
      g.renderOrder = -3
      area.renderOrder = -2
      outline.renderOrder = -1
      g.add(area, outline)
      group.add(g)
      parts.set(key, g)
      keep.add(g)
    }
    for (const [shape, parts] of meshes) {
      for (const [key, g] of parts)
        if (!keep.has(g)) {
          free(g)
          parts.delete(key)
        }
      if (!parts.size) meshes.delete(shape)
    }
  }
  return { group, update, dispose: () => update([], 1) }
}
