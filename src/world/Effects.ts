import * as THREE from 'three';
import { SKY_GLSL, WU } from './Materials';
import { clamp, lerp, rng, smooth, TAU } from '../core/util';

/* ------------------------------------------------------------------ sky dome with stars, moon and aurora */
export class Sky {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  readonly u = {
    uTime: WU.uTime,
    uDawn: WU.uDawn,
    uAurora: { value: 0.28 },
    uStar: { value: 0 },
    /** Direction of the brightest star. */
    uStarAt: { value: new THREE.Vector3(0.045, 0.42, -0.9).normalize() },
    uMoon: { value: new THREE.Vector3(-0.42, 0.52, -0.74).normalize() },
    uSun: WU.uSun,
  };
  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(230, 40, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: this.u,
        vertexShader:
          'varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
        fragmentShader: /* glsl */ `varying vec3 vD; uniform float uTime, uAurora, uStar, uSun; uniform vec3 uMoon, uStarAt; ${SKY_GLSL}
      float h(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); } float h2(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); } float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1,0)), f.x), mix(h2(i + vec2(0,1)), h2(i + vec2(1,1)), f.x), f.y); }
      float fb(vec2 p){ return n2(p) * .5 + n2(p * 2.1 + 3.0) * .27 + n2(p * 4.3 + 7.0) * .15 + n2(p * 9.0) * .08; }
      void main(){ vec3 d = normalize(vD); vec3 c = skyBase(d) * (1.0 - .30 * smoothstep(.03, .13, d.y) * smoothstep(.70, .30, d.y)) + horizon(d);
        for (int k = 0; k < 2; k++) { float s = k == 0 ? 95.0 : 170.0; vec3 q = d * s, id = floor(q); float r = h(id + float(k) * 11.0); if (r > (k == 0 ? .985 : .975)) { vec3 o = vec3(h(id + 1.7), h(id + 5.1), h(id + 9.4)) * .6 + .2; float m = length(fract(q) - o); float tw = .65 + .35 * sin(uTime * (1.0 + 3.0 * h(id + 2.2)) + r * 900.0); c += mix(vec3(.75, .85, 1.0), vec3(1.0, .88, .7), h(id + 4.4)) * smoothstep(k == 0 ? .16 : .13, .0, m) * tw * smoothstep(.02, .25, d.y) * (k == 0 ? 1.5 : .7); } }
        float md = acos(clamp(dot(d, uMoon), -1.0, 1.0)); c += vec3(.85, .92, 1.0) * (smoothstep(.030, .0275, md) * (1.0 - .62 * smoothstep(.38, .72, fb(d.xy * 62.0 + 4.0))) + exp(-md * 13.0) * .10 + exp(-md * 4.0) * .035);
        vec2 cu = d.xz / (d.y + .22); float cl = smoothstep(.48, .82, fb(cu * 1.15 + vec2(uTime * .006, 0.0))); c = mix(c, mix(vec3(.030, .040, .115), vec3(.15, .10, .20), 1.0 - smoothstep(.0, .35, d.y)), cl * .55 * smoothstep(.0, .12, d.y));
        if (uAurora > .01 && d.y > .04) { vec3 a = vec3(0.0); for (int i = 0; i < 3; i++) { float f = float(i); vec2 p = d.xz / (d.y + .28); float bend = fb(vec2(p.x * .55 + uTime * .018 + f * 3.7, f * 2.0)) * 2.6 + sin(p.x * .9 + uTime * .07 + f * 2.0) * .35; float y = p.y + 1.7 + f * .75 - bend; float cur = exp(-max(0.0, y) * 7.0) * exp(-max(0.0, -y) * 1.9) * smoothstep(.55, -.05, y); float ray = .55 + .45 * n2(vec2(p.x * 13.0 + f * 9.0 + uTime * .25, y * .6)); vec3 col = mix(vec3(.08, 1.0, .52), vec3(.45, .25, 1.0), clamp(-y * .75 + .1 + f * .15, 0.0, 1.0)); a += col * cur * ray * (.75 - f * .18); } c += a * uAurora * .55 * smoothstep(.05, .30, d.y) * smoothstep(1.0, .55, d.y); }
        if (uStar > .01) { vec3 sd = uStarAt; float g = acos(clamp(dot(d, sd), -1.0, 1.0)); vec3 rx = normalize(cross(sd, vec3(0,1,0))), ry = cross(rx, sd); vec2 e = vec2(dot(d, rx), dot(d, ry)); float cross_ = exp(-abs(e.x) * 260.0) * exp(-abs(e.y) * 16.0) + exp(-abs(e.y) * 260.0) * exp(-abs(e.x) * 24.0); c += vec3(1.0, .90, .66) * uStar * (smoothstep(.012, .004, g) * 9.0 + exp(-g * 24.0) * .9 + cross_ * 1.7 + exp(-g * 5.0) * .12); }
        c = mix(c, vec3(1.35, .82, .36) * (1.0 - d.y * .5), uSun * .82); gl_FragColor = vec4(c, 1.0); }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }
}

/* ------------------------------------------------------------------ falling snow: one draw call that follows the camera */
export class Snowfall {
  readonly points: THREE.Points;
  readonly u = { uTime: WU.uTime, uC: { value: new THREE.Vector3() }, uH: { value: 720 }, uAmt: { value: 1 }, uIn: WU.uIn, uInY: WU.uInY };
  constructor(n: number) {
    const g = new THREE.BufferGeometry(),
      r = rng(9),
      p = new Float32Array(n * 3),
      s = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      p[i * 3] = r();
      p[i * 3 + 1] = r();
      p[i * 3 + 2] = r();
      s[i * 3] = r();
      s[i * 3 + 1] = r();
      s[i * 3 + 2] = r();
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(s, 3));
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: this.u,
        vertexShader: /* glsl */ `attribute vec3 seed; uniform float uTime, uH, uAmt; uniform vec3 uC; uniform vec4 uIn[2], uInY; varying float vA; varying float vS; const vec3 BOX = vec3(30.0, 17.0, 30.0);
      void main(){ vec3 p = position * BOX; p.y -= uTime * (.55 + seed.x * .55); p.x += uTime * (.12 + seed.y * .2) + sin(uTime * (.4 + seed.y) + seed.x * 40.0) * .5; p.z += cos(uTime * (.35 + seed.z * .7) + seed.y * 40.0) * .45; vec3 b = uC - BOX * .5; p = b + mod(p - b, BOX);
        bool ins = (p.x > uIn[0].x && p.x < uIn[0].z && p.z > uIn[0].y && p.z < uIn[0].w && p.y < uInY.y) || (p.x > uIn[1].x && p.x < uIn[1].z && p.z > uIn[1].y && p.z < uIn[1].w && p.y < uInY.w + 3.0); vec4 mv = viewMatrix * vec4(p, 1.0); float sz = mix(.018, .055, seed.z * seed.z); vS = sz; gl_PointSize = clamp(uH * projectionMatrix[1][1] * sz / -mv.z, 1.2, 46.0); vec3 e = abs((p - uC) / BOX) * 2.0; vA = (1.0 - smoothstep(.75, 1.0, max(e.x, max(e.y, e.z)))) * uAmt * (ins ? 0.0 : 1.0) * smoothstep(.35, 1.4, -mv.z) * clamp(uH * sz / -mv.z / 1.2, .25, 1.0); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `varying float vA; void main(){ vec2 q = gl_PointCoord - .5; float d = length(q); float a = smoothstep(.5, .12, d) * vA; if (a < .01) discard; gl_FragColor = vec4(vec3(.80, .87, 1.0) * .95, a * .85); }`,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }
}

/* ------------------------------------------------------------------ pooled sprites: powder, breath, sparkles, smoke */
export interface Puff {
  p: THREE.Vector3;
  v: THREE.Vector3;
  life: number;
  size: [number, number];
  color: THREE.Color;
  alpha: number;
  g?: number;
  drag?: number;
  add?: boolean;
  kind?: number;
  light?: number;
}
export class Particles {
  readonly points: THREE.Points;
  private n: number;
  private i = 0;
  private data: {
    p: THREE.Vector3;
    v: THREE.Vector3;
    t: number;
    life: number;
    s0: number;
    s1: number;
    a: number;
    g: number;
    drag: number;
    c: THREE.Color;
    k: number;
    add: number;
  }[] = [];
  private pos: Float32Array;
  private col: Float32Array;
  private inf: Float32Array;
  readonly u = { uH: { value: 720 }, uTime: WU.uTime };
  constructor(n = 900) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 4);
    this.inf = new Float32Array(n * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('col', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('inf', new THREE.BufferAttribute(this.inf, 3).setUsage(THREE.DynamicDrawUsage));
    for (let i = 0; i < n; i++)
      this.data.push({
        p: new THREE.Vector3(),
        v: new THREE.Vector3(),
        t: 1,
        life: 0,
        s0: 0,
        s1: 0,
        a: 0,
        g: 0,
        drag: 0,
        c: new THREE.Color(),
        k: 0,
        add: 0,
      });
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: this.u,
        vertexShader: `attribute vec4 col; attribute vec3 inf; uniform float uH; varying vec4 vC; varying vec2 vK; void main(){ vC = col; vK = inf.yz; vec4 mv = viewMatrix * vec4(position, 1.0); gl_PointSize = clamp(uH * projectionMatrix[1][1] * inf.x / -mv.z, 0.0, 260.0); vC.a *= smoothstep(.12, .5, -mv.z); gl_Position = projectionMatrix * mv; if (col.a <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`,
        fragmentShader: `varying vec4 vC; varying vec2 vK; float h2(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); } float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1,0)), f.x), mix(h2(i + vec2(0,1)), h2(i + vec2(1,1)), f.x), f.y); } void main(){ vec2 q = gl_PointCoord - .5; float d = length(q) * 2.0; float a; if (vK.x < .5) { a = smoothstep(1.0, .1, d); a *= a * (.55 + .6 * n2(q * 6.0 + vK.y * 60.0)); } else if (vK.x < 1.5) { a = exp(-d * d * 9.0) + exp(-abs(q.x) * 46.0) * exp(-abs(q.y) * 9.0) * .8 + exp(-abs(q.y) * 46.0) * exp(-abs(q.x) * 9.0) * .8; a *= smoothstep(1.0, .6, d); } else { a = smoothstep(1.0, .75, d); } a *= vC.a; if (a < .004) discard; bool add = vK.x > .5 && vK.x < 1.5; gl_FragColor = vec4(vC.rgb * a, add ? 0.0 : a); }`,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 7;
  }
  emit(o: Puff): void {
    const d = this.data[this.i];
    this.i = (this.i + 1) % this.n;
    d.p.copy(o.p);
    d.v.copy(o.v);
    d.t = 0;
    d.life = o.life;
    d.s0 = o.size[0];
    d.s1 = o.size[1];
    d.a = o.alpha;
    d.g = o.g ?? 0;
    d.drag = o.drag ?? 0;
    d.c.copy(o.color);
    d.k = o.kind ?? 0;
  }
  update(dt: number): void {
    let last = 0;
    for (let i = 0; i < this.n; i++) {
      const d = this.data[i],
        c = i * 4;
      if (d.t >= d.life) {
        this.col[c + 3] = 0;
        continue;
      }
      last = i + 1;
      d.t += dt;
      d.v.y -= d.g * dt;
      d.v.multiplyScalar(Math.exp(-d.drag * dt));
      d.p.addScaledVector(d.v, dt);
      const t = clamp(d.t / d.life),
        o = i * 3;
      this.pos[o] = d.p.x;
      this.pos[o + 1] = d.p.y;
      this.pos[o + 2] = d.p.z;
      this.col[c] = d.c.r;
      this.col[c + 1] = d.c.g;
      this.col[c + 2] = d.c.b;
      this.col[c + 3] = d.a * Math.min(1, t * 8) * (1 - t) * (1 - t * 0.4);
      this.inf[o] = lerp(d.s0, d.s1, Math.sqrt(t));
      this.inf[o + 1] = d.k;
      this.inf[o + 2] = (i % 97) / 97;
    }
    const g = this.points.geometry;
    g.setDrawRange(0, Math.max(1, last));
    for (const n of ['position', 'col', 'inf']) (g.getAttribute(n) as THREE.BufferAttribute).needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ candle flame & hearth fire: camera-facing cards */
export class Flames {
  readonly group = new THREE.Group();
  private mesh?: THREE.InstancedMesh;
  private list: { p: THREE.Vector3; w: number; h: number; k: number }[] = [];
  readonly u = { uTime: WU.uTime, uPow: { value: 1 } };
  add(x: number, y: number, z: number, h: number, kind = 0, w = h * 0.55): void {
    this.list.push({ p: new THREE.Vector3(x, y, z), w, h, k: kind });
  }
  build(): void {
    const g = new THREE.PlaneGeometry(1, 1);
    g.translate(0, 0.5, 0);
    const n = this.list.length,
      s = new Float32Array(n * 2);
    this.list.forEach((f, i) => {
      s[i * 2] = f.k;
      s[i * 2 + 1] = (i * 0.37) % 1;
    });
    g.setAttribute('sd', new THREE.InstancedBufferAttribute(s, 2));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: this.u,
      vertexShader: `attribute vec2 sd; varying vec2 v; varying vec2 vS; void main(){ v = uv; vS = sd; vec3 o = instanceMatrix[3].xyz; vec2 s = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz)); vec3 r = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0])); vec3 w = (modelMatrix * vec4(o, 1.0)).xyz + r * position.x * s.x + vec3(0.0, position.y * s.y, 0.0); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
      fragmentShader: `varying vec2 v; varying vec2 vS; uniform float uTime, uPow; float h2(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); } float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1,0)), f.x), mix(h2(i + vec2(0,1)), h2(i + vec2(1,1)), f.x), f.y); }
      void main(){ vec2 q = v; float t = uTime + vS.y * 30.0; if (vS.x < .5) { q.x += (sin(t * 5.0 + q.y * 5.0) * .045 + sin(t * 11.0) * .02) * q.y * q.y; float y = q.y * (1.03 + .05 * sin(t * 7.3)); float w = .23 * pow(max(0.0, sin(clamp(y, 0.0, 1.0) * 2.55 + .42)), 1.35) * (1.0 - smoothstep(.72, 1.0, y) * .72); float d = abs(q.x - .5); float b = smoothstep(w, w * .25, d) * step(y, 1.0); float core = smoothstep(w * .62, 0.0, d) * smoothstep(.72, .12, y); vec3 c = mix(vec3(1.0, .42, .07), vec3(1.0, .80, .36), b) * b * 2.4 + vec3(1.0, .92, .72) * core * 2.2; c = mix(c, vec3(.16, .28, .9) * b, smoothstep(.16, .0, y) * .6); float halo = exp(-dot((v - vec2(.5, .38)) * vec2(1.5, 1.1), (v - vec2(.5, .38)) * vec2(1.5, 1.1)) * 16.0) * .16; c += vec3(1.0, .55, .18) * halo * smoothstep(0.0, .06, v.x) * smoothstep(1.0, .94, v.x) * smoothstep(1.0, .9, v.y); gl_FragColor = vec4(c * uPow, 1.0); }
        else { float n = n2(vec2(q.x * 4.5 + vS.y * 9.0, q.y * 2.6 - t * 1.9)) * .6 + n2(vec2(q.x * 9.0, q.y * 5.5 - t * 3.3)) * .4; float edge = 1.0 - pow(abs(q.x - .5) * 2.0, 1.7); float f = edge * 1.25 - q.y * 1.25 + (n - .5) * 1.15; float a = smoothstep(.02, .45, f) * smoothstep(0.0, .06, q.y); vec3 c = mix(vec3(1.0, .16, .02), vec3(1.0, .62, .14), smoothstep(.15, .75, f)); c = mix(c, vec3(1.0, .90, .55), smoothstep(.72, 1.15, f)); gl_FragColor = vec4(c * a * 1.7 * uPow, 1.0); } }`,
    });
    this.mesh = new THREE.InstancedMesh(g, m, n);
    const x = new THREE.Matrix4();
    this.list.forEach((f, i) => {
      x.makeScale(f.w, f.h, 1).setPosition(f.p);
      this.mesh!.setMatrixAt(i, x);
    });
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.group.add(this.mesh);
  }
}

/* ------------------------------------------------------------------ soft smoke columns (chimneys, cocoa steam) */
export class Smoke {
  readonly mesh: THREE.InstancedMesh;
  readonly u = { uTime: WU.uTime };
  constructor(list: { x: number; y: number; z: number; w: number; h: number; a: number; c: number }[]) {
    const g = new THREE.PlaneGeometry(1, 1, 1, 10);
    g.translate(0, 0.5, 0);
    const n = list.length,
      s = new Float32Array(n * 4);
    list.forEach((l, i) => {
      const c = new THREE.Color(l.c);
      s.set([l.a, (i * 0.61) % 1, c.r, c.b], i * 4);
    });
    g.setAttribute('sd', new THREE.InstancedBufferAttribute(s, 4));
    this.mesh = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: this.u,
        vertexShader: `attribute vec4 sd; varying vec2 v; varying vec4 vS; uniform float uTime; void main(){ v = uv; vS = sd; vec3 o = instanceMatrix[3].xyz; vec2 s = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz)); vec3 r = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0])); float y = position.y; float sw = sin(uTime * .5 + y * 3.0 + sd.y * 20.0) * .28 * y * s.x; vec3 w = o + r * (position.x * s.x * (.32 + y * .95) + sw) + vec3(y * y * s.y * .16, y * s.y, 0.0); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
        fragmentShader: `varying vec2 v; varying vec4 vS; uniform float uTime; float h2(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); } float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1,0)), f.x), mix(h2(i + vec2(0,1)), h2(i + vec2(1,1)), f.x), f.y); } void main(){ float t = uTime * .32 + vS.y * 20.0; float n = n2(vec2(v.x * 3.2, v.y * 3.6 - t * 1.7)) * .55 + n2(vec2(v.x * 7.0 + 3.0, v.y * 7.5 - t * 2.6)) * .30 + n2(vec2(v.x * 14.0, v.y * 13.0 - t * 3.4)) * .15; float e = max(0.0, 1.0 - pow(abs(v.x - .5) * 2.0, 1.6)); float a = smoothstep(.30, .85, n * (.55 + e * .75)) * e * smoothstep(0.0, .07, v.y) * pow(max(0.0, 1.0 - v.y), 1.25) * vS.x; if (a < .004) discard; vec3 c = mix(vec3(vS.z, (vS.z + vS.w) * .5, vS.w), vec3(.95, .62, .36), smoothstep(.22, .0, v.y) * .35); gl_FragColor = vec4(c, a); }`,
      }),
      n,
    );
    const x = new THREE.Matrix4();
    list.forEach((l, i) => {
      x.makeScale(l.w, l.h, 1).setPosition(l.x, l.y, l.z);
      this.mesh.setMatrixAt(i, x);
    });
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
}

/* ------------------------------------------------------------------ paw prints */
/**
 * One print, 64 x 64: how deep the snow is trodden (R) and its slope to the right and ahead (GB). A round hole with crumbled
 * edges, the pad and four toes pressed a little deeper into its floor.
 */
export function pawField(N = 64): Uint8Array {
  const h = new Float32Array(N * N),
    out = new Uint8Array(N * N * 4),
    r = rng(3),
    crumbs = [...Array(9)].map(() => r() * TAU),
    at = (i: number, j: number): number => h[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)];
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) / N) * 2 - 1,
        y = ((j + 0.5) / N) * 2 - 1,
        a = Math.atan2(y, x),
        rough = crumbs.reduce((s, p, k) => s + Math.sin(a * (k + 2) + p) / (k + 3), 0),
        oval = (cx: number, cy: number, rx: number, ry: number): number => Math.hypot((x - cx) / rx, (y - cy) / ry),
        e = oval(0, 0.01, 0.62, 0.68) + rough * 0.035,
        hole = 1 - smooth(0.5, 1, e);
      let sole = 1 - smooth(0.6, 1.3, oval(0, -0.17, 0.29, 0.2 + 0.05 * Math.cos(x * 9)));
      for (const [cx, cy] of [
        [-0.34, 0.1],
        [-0.14, 0.31],
        [0.14, 0.31],
        [0.34, 0.1],
      ])
        sole = Math.max(sole, 1 - smooth(0.55, 1.35, oval(cx, cy, 0.112, 0.15)));
      h[j * N + i] = hole * (0.6 + 0.4 * sole) - 0.09 * Math.exp(-(((e - 1.13) / 0.12) ** 2)) * (1 + rough);
    }
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const o = (j * N + i) * 4,
        s = N / 4; // per half width of the print
      out[o] = clamp(at(i, j)) * 255;
      out[o + 1] = clamp(((at(i - 1, j) - at(i + 1, j)) * s) / 12 + 0.5) * 255;
      out[o + 2] = clamp(((at(i, j - 1) - at(i, j + 1)) * s) / 12 + 0.5) * 255;
      out[o + 3] = 255;
    }
  return out;
}
export class Footprints {
  readonly mesh: THREE.InstancedMesh;
  private i = 0;
  private born: Float32Array;
  private attr: THREE.InstancedBufferAttribute;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private turn = new THREE.Quaternion();
  private at = new THREE.Vector3();
  private size = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private n: number;
  readonly u = { uTime: WU.uTime, uLife: { value: 75 } };
  constructor(n = 420) {
    this.n = n;
    const t = new THREE.DataTexture(pawField(), 64, 64);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.born = new Float32Array(n * 2).fill(-1e4);
    this.attr = new THREE.InstancedBufferAttribute(this.born, 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('b', this.attr);
    this.mesh = new THREE.InstancedMesh(
      g,
      // the print multiplies whatever snow it lies on: light inside the dent over light on the open snow, lamp by lamp, so it is
      // right in blue moonlight, under a lantern and on the golden trail
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        blending: THREE.CustomBlending,
        blendSrc: THREE.DstColorFactor,
        blendDst: THREE.ZeroFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
        uniforms: { ...this.u, t: { value: t }, tGlow: WU.tGlow, uGlowBox: WU.uGlowBox, uSun: WU.uSun },
        vertexShader: `attribute vec2 b; varying vec2 v; varying float a; varying vec3 w; varying vec3 X; varying vec3 Z; uniform float uTime, uLife;
        void main(){ v = uv; vec4 p = instanceMatrix * vec4(position, 1.0); w = p.xyz; X = normalize(instanceMatrix[0].xyz); Z = normalize(instanceMatrix[2].xyz);
          a = b.y * (1.0 - smoothstep(uLife * .6, uLife, uTime - b.x)) * smoothstep(0.0, .12, uTime - b.x + .02) * smoothstep(34.0, 20.0, distance(w, cameraPosition));
          gl_Position = projectionMatrix * viewMatrix * p; if (a <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`,
        // colours of moon, sun and sky as in World.update, lamps as in glowAt
        fragmentShader: `varying vec2 v; varying float a; varying vec3 w; varying vec3 X; varying vec3 Z; uniform sampler2D t, tGlow; uniform vec4 uGlowBox; uniform float uSun;
        float lum(vec2 p){ return dot(texture2D(tGlow, p).rgb, vec3(.3333)); } float turned(vec3 n, vec3 up, vec3 l){ float u = max(dot(up, l), 0.0); return min(1.0 + (max(dot(n, l), 0.0) - u) / max(u, .2), 1.7); } // 1 wherever the snow lies as it did
        void main(){ vec3 k = texture2D(t, v).rgb; vec2 s = (k.gb - .5) * 12.0; vec3 up = normalize(cross(Z, X)), n = normalize(up - (X * s.x - Z * s.y) * .30);
          vec2 q = (w.xz - uGlowBox.xy) / uGlowBox.zw, e = .55 / uGlowBox.zw; vec4 g = texture2D(tGlow, q); float l = dot(g.rgb, vec3(.3333)) + 1e-4; vec2 d = vec2(lum(q + vec2(e.x, 0.0)) - lum(q - vec2(e.x, 0.0)), lum(q + vec2(0.0, e.y)) - lum(q - vec2(0.0, e.y))) / l;
          vec3 lamp = g.rgb * 1.5, key = mix(vec3(.084, .093, .144), vec3(.92, .61, .25), uSun), sky = mix(vec3(.045, .067, .216), vec3(.43, .30, .16), uSun);
          vec3 toLamp = normalize(vec3(d.x * 1.7, clamp((g.a / l - 12.0 - w.y) * .42, -.7, 1.0) + .22, d.y * 1.7)), toKey = normalize(mix(vec3(-.42, .52, -.74), vec3(-26.0, 24.0, 9.0) / 36.5, uSun));
          float open = 1.0 - .62 * k.r, walls = 1.0 - .34 * k.r;
          vec3 f = (sky * open + key * walls * turned(n, up, toKey) + lamp * walls * turned(n, up, toLamp)) / (sky + key + lamp);
          gl_FragColor = vec4(mix(vec3(1.0), f, a), 1.0); }`,
      }),
      n,
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }
  /** `n`: normal of the ground there. A hind paw set down in the print of a forepaw only treads it a little deeper. */
  add(x: number, y: number, z: number, yaw: number, n: THREE.Vector3, s: number, deep: number, time: number): void {
    const p = this.mesh.instanceMatrix.array;
    for (let k = 1; k <= 7; k++) {
      const j = (this.i - k + this.n) % this.n;
      if (time - this.born[j * 2] > 1.6) break;
      if (Math.hypot(p[j * 16 + 12] - x, p[j * 16 + 14] - z) > s * 0.36) continue;
      this.born[j * 2 + 1] = Math.min(1.15, this.born[j * 2 + 1] + 0.15);
      this.attr.needsUpdate = true;
      return;
    }
    const k = Math.sin(x * 91.7 + z * 47.3); // no two alike
    this.q.setFromUnitVectors(this.up, n).multiply(this.turn.setFromAxisAngle(this.up, yaw + Math.PI + k * 0.13));
    this.m.compose(this.at.set(x, y + 0.01, z), this.q, this.size.set(s * (1 + k * 0.05), 1, s * (1 - k * 0.04)));
    this.mesh.setMatrixAt(this.i, this.m);
    this.born[this.i * 2] = time;
    this.born[this.i * 2 + 1] = deep;
    this.attr.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.i = (this.i + 1) % this.n;
  }
  clear(): void {
    this.born.fill(-1e4);
    this.attr.needsUpdate = true;
  }
}
/* ------------------------------------------------------------------ shooting stars: ribbons that always face the lens */
export class Meteors {
  readonly mesh: THREE.InstancedMesh;
  private a: THREE.InstancedBufferAttribute;
  private b: THREE.InstancedBufferAttribute;
  private i = 0;
  private n: number;
  constructor(n = 14) {
    this.n = n;
    const g = new THREE.PlaneGeometry(1, 1);
    g.translate(0.5, 0, 0);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4).fill(-1e4), 4);
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    g.setAttribute('a', this.a);
    g.setAttribute('b', this.b);
    this.mesh = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: WU.uTime },
        vertexShader:
          'attribute vec4 a, b; uniform float uTime; varying vec2 v; varying float k; void main(){ float t = (uTime - a.w) / 1.15; k = t < 0.0 || t > 1.0 ? 0.0 : smoothstep(0.0, .12, t) * smoothstep(1.0, .55, t); vec3 head = a.xyz + b.xyz * b.w * t, tail = head - b.xyz * b.w * .42 * smoothstep(0.0, .5, t); vec3 p = mix(tail, head, position.x); vec3 s = normalize(cross(b.xyz, p - cameraPosition)); p += s * position.y * mix(.12, 1.05, position.x); v = vec2(position.x, position.y * 2.0); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); if (k <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }',
        fragmentShader:
          'varying vec2 v; varying float k; void main(){ float c = exp(-v.y * v.y * 9.0), t = v.x * v.x; vec3 col = mix(vec3(.35, .55, 1.0), vec3(1.0, .96, .85), t); gl_FragColor = vec4(col * c * (t * 2.6 + exp(-pow((v.x - .985) * 26.0, 2.0)) * 3.0) * k, 1.0); }',
      }),
      n,
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -4;
  }
  shoot(s: THREE.Vector3, d: THREE.Vector3, len: number, time: number): void {
    this.a.setXYZW(this.i, s.x, s.y, s.z, time);
    this.b.setXYZW(this.i, d.x, d.y, d.z, len);
    this.a.needsUpdate = this.b.needsUpdate = true;
    this.i = (this.i + 1) % this.n;
  }
}
export const TWO_PI = TAU;
