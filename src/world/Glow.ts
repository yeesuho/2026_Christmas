import * as THREE from 'three';
import { CONFIG } from '../config';

export interface GlowLight {
  x: number;
  y: number;
  z: number;
  r: number;
  color: THREE.Color;
  power: number;
  group: string;
  flicker?: number;
}
const B = CONFIG.world.bounds;

/**
 * Every lamp, window and fire is splatted into one top-down irradiance map that all world materials sample.
 * Cost is constant however many lights the village has, and groups can be dimmed for the bell, storm and ending scenes.
 */
export class GlowField {
  readonly lights: GlowLight[] = [];
  readonly power = new Map<string, number>();
  readonly target: THREE.WebGLRenderTarget;
  master = 1;
  private scene = new THREE.Scene();
  private cam: THREE.OrthographicCamera;
  private mesh?: THREE.InstancedMesh;
  private col?: THREE.InstancedBufferAttribute;
  private dirty = true;
  constructor(size = 768) {
    this.target = new THREE.WebGLRenderTarget(size, Math.round((size * (B.z1 - B.z0)) / (B.x1 - B.x0)), {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.cam = new THREE.OrthographicCamera(B.x0, B.x1, B.z1, B.z0, -10, 10);
  }
  add(x: number, y: number, z: number, r: number, color: number | THREE.Color, power: number, group = 'village', flicker = 0): GlowLight {
    const l = { x, y, z, r, color: color instanceof THREE.Color ? color : new THREE.Color(color), power, group, flicker };
    this.lights.push(l);
    this.mesh = undefined;
    this.dirty = true;
    return l;
  }
  set(group: string, v: number): void {
    if (this.power.get(group) !== v) {
      this.power.set(group, v);
      this.dirty = true;
    }
  }
  get(group: string): number {
    return this.power.get(group) ?? 1;
  }
  private build(): void {
    this.scene.clear();
    const g = new THREE.PlaneGeometry(2, 2),
      m = new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        blendSrcAlpha: THREE.OneFactor,
        blendDstAlpha: THREE.OneFactor,
        vertexShader:
          'attribute vec4 aCol; varying vec2 v; varying vec4 c; void main(){ v = position.xy; c = aCol; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }',
        fragmentShader:
          'varying vec2 v; varying vec4 c; void main(){ float d = dot(v, v); if (d > 1.0) discard; float f = pow(1.0 - d, 2.0) / (1.0 + 9.0 * d); vec3 e = c.rgb * f; gl_FragColor = vec4(e, dot(e, vec3(.3333)) * (c.a + 12.0)); }',
      });
    const n = this.lights.length;
    this.mesh = new THREE.InstancedMesh(g, m, n);
    this.col = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    g.setAttribute('aCol', this.col);
    const x = new THREE.Matrix4();
    this.lights.forEach((l, i) => {
      x.makeScale(l.r, l.r, 1).setPosition(l.x, l.z, 0);
      this.mesh!.setMatrixAt(i, x);
    });
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }
  update(gl: THREE.WebGLRenderer, time: number, live: boolean): void {
    if (!this.mesh) this.build();
    if (!this.dirty && !live) return;
    const c = this.col!;
    this.lights.forEach((l, i) => {
      const f = l.flicker
        ? 1 + l.flicker * (Math.sin(time * 9.1 + i) * 0.5 + Math.sin(time * 14.7 + i * 2.1) * 0.3 + Math.sin(time * 3.3 + i) * 0.4)
        : 1;
      const p = l.power * this.get(l.group) * this.master * f;
      c.setXYZW(i, l.color.r * p, l.color.g * p, l.color.b * p, l.y);
    });
    c.needsUpdate = true;
    const old = gl.getRenderTarget(),
      cc = gl.getClearColor(new THREE.Color()),
      ca = gl.getClearAlpha();
    gl.setClearColor(0, 0);
    gl.setRenderTarget(this.target);
    gl.clear();
    gl.render(this.scene, this.cam);
    gl.setRenderTarget(old);
    gl.setClearColor(cc, ca);
    this.dirty = false;
  }
}
