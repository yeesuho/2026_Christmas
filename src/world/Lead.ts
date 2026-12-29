import * as THREE from 'three';
import { WU } from './Materials';

/** How many arrows of light there can be at once, those that are just fading included. */
export const ARROWS = 16;
/** Half the width and half the length of an arrow with its glow, in metres at size 1. */
export const SPAN = { x: 0.36, z: 0.46 };
const HASH = `float h2(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }`;

/** Arrows of light that lie on the ground, and a shaft of light above a star. One draw call each, none while nothing is lit. */
export class Lead {
  readonly arrows: THREE.Mesh;
  readonly shaft: THREE.Mesh;
  private at = new THREE.InstancedBufferAttribute(new Float32Array(ARROWS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private way = new THREE.InstancedBufferAttribute(new Float32Array(ARROWS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private rise = new THREE.InstancedBufferAttribute(new Float32Array(ARROWS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private u = { uTime: WU.uTime, uAt: { value: new THREE.Vector3() }, uK: { value: 0 } };
  constructor() {
    // three rows of three points: the light bends over a bump and a doorstep
    const g = new THREE.InstancedBufferGeometry(),
      p = new THREE.PlaneGeometry(2, 2, 2, 2).rotateX(Math.PI / 2);
    g.setIndex(p.index);
    g.setAttribute('position', p.getAttribute('position'));
    g.setAttribute('at', this.at);
    g.setAttribute('way', this.way);
    g.setAttribute('rise', this.rise);
    g.instanceCount = ARROWS;
    this.arrows = new THREE.Mesh(
      g,
      // like the sparks it is light added to the picture, but it also takes away a little of what is below, or it would drown in lamplit snow
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { uTime: WU.uTime },
        // seen as if it lay 6 cm nearer to the lens: paving and rugs are not as even as the ground it was measured on
        vertexShader: `attribute vec4 at, way, rise; varying vec2 q; varying vec3 w; varying float a;
        void main(){ q = position.xz * vec2(${SPAN.x}, ${SPAN.z}); a = way.z; float s = at.w; vec2 p = position.xz; vec3 f = vec3(way.x, 0.0, way.y), r = vec3(-way.y, 0.0, way.x);
          float h = p.y * (p.y > 0.0 ? rise.x : -rise.y) + p.x * (p.x > 0.0 ? rise.w : -rise.z);
          w = at.xyz + (r * q.x + f * q.y) * s + vec3(0.0, h + .02, 0.0); vec4 c = projectionMatrix * viewMatrix * vec4(w, 1.0), n = projectionMatrix * viewMatrix * vec4(w + normalize(cameraPosition - w) * .06, 1.0); c.z = n.z / n.w * c.w;
          gl_Position = a > .002 ? c : vec4(2.0, 2.0, 2.0, 1.0); }`,
        // an arrowhead with round corners, brightest in its middle and a little streaky like a stroke of a brush, a halo around it and a little glitter;
        // around all that the ground is a little deeper in colour, so that it can be told from golden grass and lamplit snow
        fragmentShader: `varying vec2 q; varying vec3 w; varying float a; uniform float uTime; ${HASH}
        // distance to the stroke from a to b; side is above 0 on the inner side of it
        float line(vec2 p, vec2 a, vec2 b, out float side){ vec2 d = b - a, q = p - a; side = d.x * q.y - d.y * q.x; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
        void main(){ vec2 p = vec2(abs(q.x), q.y); const vec2 T = vec2(0.0, .285), W = vec2(.205, -.225), N = vec2(0.0, -.10);
          float u, v, d = min(line(p, W, T, u), line(p, N, W, v)); d = (u > 0.0 && v > 0.0 ? -d : d) - .03;
          float body = smoothstep(.026, -.04, d) * (.88 + .12 * sin(p.x * 62.0 + sin(q.y * 23.0) * 1.6)), core = smoothstep(-.012, -.075, d), halo = exp(-max(d, 0.0) * 17.0) * (1.0 - body), rim = exp(-max(d, 0.0) * 13.0) * (1.0 - body) * .55, out_ = smoothstep(${SPAN.x.toFixed(2)}, ${(SPAN.x - 0.13).toFixed(2)}, p.x) * smoothstep(${SPAN.z.toFixed(2)}, ${(SPAN.z - 0.14).toFixed(2)}, abs(q.y));
          vec2 g = w.xz * 26.0, id = floor(g); float r = h2(id), glit = smoothstep(.34, .05, length(fract(g) - .5 - (vec2(h2(id + 3.1), h2(id + 7.7)) - .5) * .5)) * step(.72, r) * pow(.5 + .5 * sin(uTime * (1.4 + r * 2.6) + r * 60.0), 4.0);
          vec3 c = vec3(1.0, .46, .07) * body * 1.0 + vec3(1.0, .38, .05) * halo * .36 + vec3(.30, .08, .01) * rim + vec3(1.0, .68, .28) * core * .6 + vec3(1.0, .88, .62) * glit * (body * 2.6 + halo * .9);
          gl_FragColor = vec4(c * a * out_, (body * .94 + halo * .45 + rim) * min(a * 1.5, 1.0) * out_); }`,
      }),
    );
    const s = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    this.shaft = new THREE.Mesh(
      s,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: this.u,
        // it always faces the lens and grows a little with the distance, or it would be a hair at the other end of the village
        vertexShader: `uniform vec3 uAt; uniform float uK; varying vec2 v; varying float k; varying float wide;
        void main(){ v = vec2(position.x * 2.0, position.y); float d = distance(uAt.xz, cameraPosition.xz); wide = clamp(d / 16.0, 1.0, 3.0); k = uK * smoothstep(3.6, 8.5, d) * smoothstep(95.0, 55.0, d);
          vec3 r = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0])), p = uAt + r * position.x * 1.3 * wide + vec3(0.0, position.y * (7.0 + wide * 1.5) - .25, 0.0); gl_Position = k > .002 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0); }`,
        fragmentShader: `varying vec2 v; varying float k; varying float wide; uniform float uTime; ${HASH}
        void main(){ float x = abs(v.x), up = smoothstep(0.0, .06, v.y) * pow(max(0.0, 1.0 - v.y), 1.5); float sway = .9 + .1 * sin(uTime * .8 + v.y * 9.0);
          float beam = (exp(-x * x * 70.0) * .55 + exp(-x * x * 9.0) * .17) * sway * smoothstep(1.0, .6, x);
          vec2 g = vec2((v.x * .5 + .5) * 7.0, v.y * 26.0 - uTime * .42), id = floor(g); float r = h2(id); vec2 o = (vec2(h2(id + 5.3), h2(id + 9.1)) - .5) * .6;
          float spark = exp(-dot((fract(g) - .5 - o) , fract(g) - .5 - o) * 90.0) * step(.80, r) * (.55 + .45 * sin(uTime * 3.0 + r * 50.0)) * exp(-x * x * 5.0) * smoothstep(1.0, .8, x);
          gl_FragColor = vec4(vec3(1.0, .72, .32) * (beam + spark * 1.1) * up * k, 1.0); }`,
      }),
    );
    for (const m of [this.arrows, this.shaft]) {
      m.frustumCulled = false;
      m.visible = false;
    }
    this.arrows.renderOrder = 2;
    this.shaft.renderOrder = 6;
  }
  /** Arrow `i`; `rise`: how much higher the ground is at its tip, its tail, left and right; `light` 0 puts it out; `k` makes all of it smaller. */
  set(
    i: number,
    x: number,
    y: number,
    z: number,
    size: number,
    dx: number,
    dz: number,
    light: number,
    rise: ArrayLike<number>,
    k = 1,
  ): void {
    this.at.setXYZW(i, x, y, z, size * k);
    this.way.setXYZW(i, dx, dz, light, 0);
    this.rise.setXYZW(i, rise[0] * k, rise[1] * k, rise[2] * k, rise[3] * k);
  }
  /** After all of them are set: `any` tells whether one is lit. */
  show(any: boolean): void {
    this.arrows.visible = any;
    if (any) this.at.needsUpdate = this.way.needsUpdate = this.rise.needsUpdate = true;
  }
  /** The shaft of light above a star, 0..1. */
  beam(k: number, p?: THREE.Vector3): void {
    this.u.uK.value = k;
    this.shaft.visible = k > 0.002;
    if (p) this.u.uAt.value.copy(p);
  }
}
