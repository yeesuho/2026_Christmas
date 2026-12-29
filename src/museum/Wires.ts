import * as THREE from 'three';
import { partsOf, type Loose } from '../core/parts';

interface Wire {
  x: number;
  z: number;
  from: number;
  to: number;
  r: number;
}
/** Thin upright parts of a mesh: narrower than `wide`, longer than `long`, in metres. */
export const uprights = (g: THREE.BufferGeometry, at: THREE.Matrix4, wide = 0.03, long = 0.3): Loose[] =>
  partsOf(g, at).filter(({ box: b }) => b.max.x - b.min.x < wide && b.max.z - b.min.z < wide && b.max.y - b.min.y > long);

/**
 * The wires the pictures hang from. As cylinders of four millimetres they fell between the pixels and broke into dashes; here each
 * is a strip that faces the lens, never narrower than about a pixel, with its own soft edge. What a wire is too thin for is taken
 * from its strength, so it fades with the distance and never flickers.
 */
export class Wires {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private list: Wire[] = [];
  constructor() {
    const view = { value: new THREE.Vector4(0, 0, 1280, 720) };
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uView: view },
        vertexShader: /* glsl */ `attribute vec2 wire; uniform vec4 uView; varying vec4 v;
        void main(){ mat4 m = projectionMatrix * viewMatrix; vec4 p = m * vec4(position, 1.0), q = m * vec4(position + vec3(0.0, .05, 0.0), 1.0);
          vec2 way = normalize((q.xy / max(q.w, 1e-3) - p.xy / max(p.w, 1e-3)) * uView.zw + vec2(0.0, 1e-5));
          float real = wire.y * projectionMatrix[1][1] * uView.w * .5 / max(p.w, .05), half_ = max(real, .55), reach = half_ + 1.0;
          p.xy += vec2(way.y, -way.x) * wire.x * reach * 2.0 / uView.zw * p.w; v = vec4(wire.x * reach, half_, mix(.30, 1.0, min(1.0, real / .55)), 1.0) * p.w; gl_Position = p; }`,
        fragmentShader: /* glsl */ `varying vec4 v; void main(){ vec3 k = v.xyz / v.w; float a = clamp(k.y + .5 - abs(k.x), 0.0, 1.0) * k.z * .86; if (a < .004) discard; gl_FragColor = vec4(.040, .017, .015, a); }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.onBeforeRender = (gl) => void gl.getCurrentViewport(view.value);
  }
  /** Takes the wires out of a mesh of the hall and draws them itself. What is left of the mesh may be next to nothing. */
  take(m: THREE.Mesh): void {
    const found = uprights(m.geometry, m.matrixWorld),
      gone = new Set(found.flatMap((f) => f.tris)),
      ix = m.geometry.index!,
      rest: number[] = [];
    for (let i = 0; i < ix.count; i += 3) if (!gone.has(i)) rest.push(ix.getX(i), ix.getX(i + 1), ix.getX(i + 2));
    m.geometry.setIndex(rest);
    m.visible = rest.length > 300; // two hooks behind the frame are not worth a draw call
    for (const { box: b } of found)
      this.list.push({
        x: (b.min.x + b.max.x) / 2,
        z: (b.min.z + b.max.z) / 2,
        from: b.min.y,
        to: b.max.y,
        r: Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2,
      });
    this.build();
  }
  private build(): void {
    const n = this.list.length,
      pos = new Float32Array(n * 12),
      wire = new Float32Array(n * 8),
      idx: number[] = [];
    this.list.forEach((w, i) => {
      for (let k = 0; k < 4; k++) {
        pos.set([w.x, k < 2 ? w.from : w.to, w.z], (i * 4 + k) * 3);
        wire.set([k % 2 ? 1 : -1, w.r], (i * 4 + k) * 2);
      }
      const o = i * 4;
      idx.push(o, o + 1, o + 3, o, o + 3, o + 2);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('wire', new THREE.BufferAttribute(wire, 2));
    g.setIndex(idx);
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
  }
}
