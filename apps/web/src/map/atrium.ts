import * as T from 'three'
import { court, storeyHeight, type Place } from '../store'
import { voidRadius } from './status'
import { glazingBays } from './model'

/** One transparent skin for all visible storeys. Depth is read from the
 * opaque scene, never written over the garden, walkers or ground labels. */
export function makeAtrium() {
  const group = new T.Group()
  group.position.set(court.x, 0, court.y)
  const radius = voidRadius + 0.17
  const glass = new T.Mesh(
    new T.CylinderGeometry(radius, radius, 1, glazingBays * 4, 1, true),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      uniforms: { levels: { value: 1 }, tint: { value: new T.Color() }, seam: { value: new T.Color() } },
      vertexShader: `
        varying vec2 panel;
        varying vec3 normalView;
        uniform float levels;
        void main(){
          panel=vec2(uv.x * ${glazingBays}.0,uv.y*levels);
          normalView=normalMatrix*normal;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 panel;
        varying vec3 normalView;
        uniform vec3 tint;
        uniform vec3 seam;
        float stripe(float d,float halfWidth,float aa){
          return 1.-smoothstep(halfWidth-aa,halfWidth+aa,d);
        }
        void main(){
          vec2 edge=abs(fract(panel+.5)-.5);
          vec2 aa=max(fwidth(panel)*.6,vec2(.0001));
          float joint=stripe(edge.x,.018,aa.x)*min(1.,.03/aa.x);
          float band=stripe(abs(fract(panel.y)-.34),.009,aa.y)*min(1.,.023/aa.y);
          float rim=pow(1.-abs(normalize(normalView).z),2.);
          float sheen=pow(max(0.,sin((panel.x-fract(panel.y)*.42)*6.2831853)),12.);
          float shell=.15+.32*rim+.095*sheen;
          vec3 color=mix(mix(tint,vec3(1.),.21*sheen+.34*band),seam,joint);
          gl_FragColor=vec4(color,clamp(shell+.34*band+.58*joint,0.,.92));
          #include <colorspace_fragment>
        }`,
    }),
  )
  const lining = new T.Mesh(
    new T.CylinderGeometry(10.18, 10.18, 1, 128, 1, true),
    new T.MeshLambertMaterial({ side: T.DoubleSide }),
  )
  const bed = new T.Mesh(new T.CylinderGeometry(10.18, 10.18, 0.5, 128), new T.MeshLambertMaterial())
  const profile = [
    [-0.125, 0],
    [0.125, 0],
    [0.125, 0.21],
    [-0.125, 0.21],
    [-0.125, 0],
  ].map(([dr, y]) => new T.Vector2(radius + dr, y))
  const frame = new T.InstancedMesh(
    new T.LatheGeometry(profile, 128),
    new T.MeshLambertMaterial({ side: T.DoubleSide }),
    9,
  )
  group.add(lining, bed, frame, glass)
  function show(p: Place, base: number, muted: boolean, selected: boolean) {
    const levels = Math.round(-base / storeyHeight)
    glass.userData.place = lining.userData.place = bed.userData.place = frame.userData.place = p
    const height = levels * storeyHeight
    glass.scale.y = height
    glass.position.y = storeyHeight - height / 2
    glass.material.uniforms.levels.value = levels
    glass.material.uniforms.tint.value.set(muted ? '#b1b6bc' : '#64c4da')
    glass.material.uniforms.seam.value.set(selected ? '#5048c9' : muted ? '#707881' : '#548496')
    frame.material.color.set(selected ? '#665de1' : muted ? '#81858a' : '#538394')
    frame.count = levels + 1
    const matrix = new T.Matrix4()
    for (let i = 0; i <= levels; i++)
      frame.setMatrixAt(i, matrix.makeTranslation(0, storeyHeight * (1 - i) - (i === 0 ? 0.21 : 0), 0))
    frame.instanceMatrix.needsUpdate = true
    frame.computeBoundingSphere()
    lining.position.y = base / 2
    lining.scale.y = -base
    lining.material.color.set(muted ? '#c3c7cb' : '#b9cad3')
    bed.position.y = base - 0.25
    bed.material.color.set(muted ? '#d9dcde' : '#cee0d3')
    return group
  }
  function dispose() {
    for (const m of [glass, frame, lining, bed]) {
      m.geometry.dispose()
      m.material.dispose()
    }
    frame.dispose()
  }
  return { show, dispose }
}
