import * as THREE from 'three';
import { CONFIG, type QualitySettings } from '../config';
import { clamp, fbm, lerp, noise2, rng, smooth, TAU, wrapAngle } from '../core/util';
import { SKY_GLSL, WU } from './Materials';
import type { FarTree } from './baked';
import { NOISE } from './Detail';
import type { Tree } from './Scenery';
import { edgeDist, lakeD, rawHeight } from './Terrain';

/**
 * Everything the cat can see but never reach: the valley behind the rim, wooded hills, a lower range, snow peaks and two or
 * three hamlets with a light in the window. One land mesh, one batch of painted pines, one batch of lights.
 */
const W = CONFIG.world,
  B = W.bounds,
  HX = (B.x1 - B.x0) / 2,
  HZ = (B.z1 - B.z0) / 2,
  CX = B.x0 + HX,
  CZ = B.z0 + HZ,
  /** Bearings (seen from the middle of the village) in which the land lies lower and the view opens. */
  LAKE = Math.atan2(W.lake.z - CZ, B.x1 - CX),
  LOOKOUT = Math.atan2(B.z0 - CZ, W.lookout.x - CX);

/* ------------------------------------------------------------------ shape of the land */
/** Noise around a circle with about `k` features per turn. */
const ring = (a: number, k: number, seed: number): number =>
  noise2((Math.cos(a) * k) / TAU + seed * 13.1, (Math.sin(a) * k) / TAU - seed * 7.7);
const layered = (octaves: number, f: (i: number, k: number) => number, gain = 0.5): number => {
  let s = 0,
    a = 1,
    k = 1;
  for (let i = 0; i < octaves; i++) {
    s += a * f(i, k);
    a *= gain;
    k *= 2.13;
  }
  return s;
};
/** Rolling and jagged skylines, both about -1..1. */
const soft = (a: number, k: number, seed: number): number => layered(5, (i, m) => ring(a, k * m, seed + i)) / 1.15;
const sharp = (a: number, k: number, seed: number): number =>
  layered(7, (i, m) => 0.62 - 2.1 * Math.abs(ring(a, k * m, seed + i)), 0.58) / 1.3;
const near = (a: number, b: number, w: number): number => Math.exp(-((wrapAngle(a - b) / w) ** 2));

/** One slice of the landscape: radius and height of foot, hill crest, hollow, range, hollow, peaks and their far side. */
interface Slice {
  r: number[];
  h: number[];
}
function slice(a: number): Slice {
  const c = Math.cos(a),
    s = Math.sin(a),
    edge = Math.min(HX / Math.max(1e-6, Math.abs(c)), HZ / Math.max(1e-6, Math.abs(s))),
    north = 0.5 - 0.5 * s,
    gap = Math.max(near(a, LAKE, 0.36), near(a, LOOKOUT, 0.32)),
    hill = 178 + 12 * soft(a, 7, 1.3),
    range = 236 + 11 * soft(a, 6, 3.7),
    peak = 296 + 8 * soft(a, 5, 6.1),
    rise = (36 + 32 * sharp(a, 7, 7.7)) * (1 - 0.42 * north),
    hp = 19 - 6 * north + 0.5 * (rise + Math.hypot(rise, 9)); // even a pass stays a mountain
  return {
    r: [lerp(edge, hill, 0.52), hill, lerp(hill, range, 0.5), range, lerp(range, peak, 0.42), peak, peak + 20],
    h: [
      -25 + 5 * soft(a, 8, 9.2),
      2 + 7 * soft(a, 12, 2.1) - 6 * gap,
      -10 + 4 * soft(a, 10, 11.4),
      (25 + 14 * soft(a, 9, 4.9)) * (1 - 0.3 * north),
      2 + 5 * soft(a, 10, 13.2),
      hp,
      hp - 26,
    ],
  };
}
/** Ribs that run down a mountainside; they drift sideways with distance, as real spurs do. */
const spur = (a: number, r: number, k: number, seed: number): number =>
  1 - 2.2 * Math.abs(noise2((Math.cos(a) * k) / TAU + r / 95 + seed, (Math.sin(a) * k) / TAU + r / 140 - seed));
const ease = (t: number): number => t * t * (3 - 2 * t);

/** The outer side of the rim, before it runs out into the valley floor. */
const flank = (x: number, z: number, s: number): number =>
  rawHeight(x, z) + (s > 5 ? 3 * fbm(x * 0.035 + 40, z * 0.035) * smooth(5, 30, s) : 0);
function sliceHeight(S: Slice, a: number, r: number, x: number, z: number, near?: number): number {
  const bump = 2.2 * fbm(x * 0.04, z * 0.04 + 60);
  if (r <= S.r[0]) {
    const y = near ?? flank(x, z, -edgeDist(x, z)),
      f = S.h[0] + bump,
      k = Math.max(0, 9 - Math.abs(y - f)) / 9;
    return Math.max(y, f) + k * k * 2.25;
  }
  let i = 0;
  while (i < S.r.length - 2 && r > S.r[i + 1]) i++;
  const t = clamp((r - S.r[i]) / (S.r[i + 1] - S.r[i])),
    up = i % 2 === 0 && i < 5,
    hollow = i < 2 ? 0 : i < 4 ? 0.5 : 0.85,
    p = up ? lerp(ease(t), t ** 1.7, hollow) : ease(t),
    body = 4 * t * (1 - t);
  let h = lerp(S.h[i], S.h[i + 1], p) + bump * (i === 0 ? 1 - smooth(0, 0.7, t) : 0);
  if (i < 2) h += 3.2 * body * fbm(x * 0.03 + 9, z * 0.03);
  else if (i < 4) h += 7 * body * (spur(a, r, 66, 3.1) + 0.45 * spur(a, r, 150, 8.3) - 0.3);
  else h += 13 * body * (spur(a, r, 58, 5.7) + 0.5 * spur(a, r, 135, 2.9) - 0.3);
  return h;
}
/** Height of the ground anywhere: the playable field inside, the painted distance outside. */
export function landHeight(x: number, z: number): number {
  const s = -edgeDist(x, z);
  if (s <= 0) return rawHeight(x, z);
  const near = s < 40 ? flank(x, z, s) : undefined;
  if (near !== undefined && near > -7) return near; // still high above the valley floor
  const a = Math.atan2(z - CZ, x - CX);
  return sliceHeight(slice(a), a, Math.hypot(x - CX, z - CZ), x, z, near);
}
/** Radius at which the ray `a` is `s` metres outside the walkable ground. */
function radiusAt(a: number, s: number): number {
  const c = Math.abs(Math.cos(a)),
    d = Math.abs(Math.sin(a)),
    r = Math.min((HX + s) / Math.max(1e-6, c), (HZ + s) / Math.max(1e-6, d));
  if (r * c <= HX || r * d <= HZ) return r;
  // corner: the outline is an arc around the corner of the ground
  const p = HX * c + HZ * d;
  return p + Math.sqrt(Math.max(0, p * p - HX * HX - HZ * HZ + s * s));
}
/** How much of the ground trees may take: groves with clearings, and thin where a view is meant to stay open. */
function woods(x: number, z: number, y: number, r: number, S: Slice): number {
  const grove = smooth(-0.16, 0.12, fbm(x * 0.026 + 9, z * 0.026 - 4)),
    front = (ox: number, oz: number, a: number, far: number): number => {
      const dx = x - ox,
        dz = z - oz,
        d = Math.hypot(dx, dz);
      return 1 - 0.92 * smooth(0.62, 0.36, Math.abs(wrapAngle(Math.atan2(dz, dx) - a))) * smooth(far, far * 0.6, d);
    };
  let k = r < S.r[0] ? 0.25 + 0.75 * grove : r < S.r[2] ? 0.08 + 0.92 * grove : grove * smooth(28, 10, y);
  if (r > S.r[4]) k = 0;
  if (r < S.r[1])
    k *=
      front(W.lookout.x, W.lookout.z, -Math.PI / 2, 74) *
      front(56, W.lake.z, 0.05, 62) *
      front(-76, -56, Math.PI, 66) *
      smooth(2, 7, lakeD(x, z));
  return k;
}

/* ------------------------------------------------------------------ shared light and air */
const AIR = /* glsl */ `
uniform float uSun, uFog, uFogMax; uniform vec3 uMoon;
${SKY_GLSL}
vec3 lightOn(vec3 n, vec3 moonward){ float k = mix(.95, 1.5, uSun); vec3 sky = mix(vec3(.115, .19, .68), vec3(.9, .62, .34), uSun) * k, ground = mix(vec3(.07, .08, .22), vec3(.35, .22, .10), uSun) * k, moon = mix(vec3(.55, .61, .94) * .92, vec3(1.0, .66, .27) * 4.4, uSun);
  vec3 l = normalize(mix(moonward, vec3(-.71, .655, .246), uSun)); return (mix(ground, sky, .5 + .5 * n.y) + moon * max(0.0, dot(n, l)) + vec3(.030, .026, .034)) * .3183; }
// clear air as over the village, plus mist that lies in the valleys (its density falls off with height, integrated along the view)
vec4 airOf(vec3 p, float mist){ vec3 v = p - cameraPosition; float d = length(v), f = 1.0 - exp(-pow(d * uFog, 1.45)); f *= mix(1.0, .55, smoothstep(-2.0, 14.0, p.y));
  float a = exp(-(cameraPosition.y + 21.0) * .1), b = exp(-(p.y + 21.0) * .1), k = (cameraPosition.y - p.y) * .1, m = abs(k) < .01 ? a : (b - a) / k; f = 1.0 - (1.0 - f) * exp(-m * d * .0135 * mist);
  vec3 lo = normalize(vec3(v.x, max(v.y, 0.0) + d * .05, v.z)); vec3 c = mix(skyBase(lo), vec3(.031, .046, .118), .45) + horizon(lo) * .55 * smoothstep(60.0, 260.0, d); return vec4(mix(c, vec3(1.2, .72, .30), uSun * .75), min(f, uFogMax)); }
vec4 air(vec3 p){ return airOf(p, 1.0); }`;
const airUniforms = (moon: THREE.Vector3): Record<string, THREE.IUniform> => ({
  uSun: WU.uSun,
  uFog: WU.uFog,
  uFogMax: WU.uFogMax,
  uMoon: { value: moon },
});

/** Detail per quality level: columns, rings beyond the skirt, rows per flank and number of pines. */
interface Detail {
  n: number;
  rings: number[];
  rows: number[][];
  pines: number;
}
const FINE = [[0.25, 0.5, 0.72, 0.9, 1], [0.35, 0.7, 1], [0.25, 0.5, 0.72, 0.9, 1], [0.5, 1], [0.28, 0.52, 0.74, 0.9, 1], [1]],
  PLAIN = [[0.4, 0.75, 1], [0.5, 1], [0.35, 0.7, 1], [1], [0.35, 0.7, 1], [1]];
const detail = (q: QualitySettings): Detail =>
  q.trees < 0.7
    ? { n: 300, rings: [19, 25, 36], rows: PLAIN, pines: 2400 }
    : q.trees < 0.9
      ? { n: 440, rings: [19, 25, 36], rows: PLAIN, pines: 4800 }
      : { n: 720, rings: [19, 23, 29, 36], rows: FINE, pines: 9000 };
/** Rings of near ground that the terrain itself carries on; the distant mesh starts underneath the last of them. */
export const skirtOf = (q: QualitySettings): number[] => (q.trees < 0.9 ? [2, 6, 12, 19, 26] : [1.5, 3.5, 6, 9, 12.5, 16.5, 21, 26]);

/** Tree models that are photographed for the distant woods: node, height, widest radius. */
export const PINES: [string, number, number][] = [
  ['pineA', 6.2, 1.85],
  ['pineB', 7.6, 1.95],
  ['pineC', 4.0, 1.4],
  ['pineTall', 12.5, 2.5],
];
/** Hamlets: bearing, spread, distance and number of houses. The second one has a little church. */
const HAMLETS: { a: number; spread: number; r: number; n: number; church?: boolean }[] = [
  { a: -0.5, spread: 0.2, r: 151, n: 9 },
  { a: -1.27, spread: 0.13, r: 153, n: 7, church: true },
  { a: 2.42, spread: 0.12, r: 156, n: 6 },
];

/** Land and woods are cut into so many slices, like a cake: those behind the lens are left out. */
const SLICES = 8,
  sliceOf = (x: number, z: number): number => Math.min(SLICES - 1, Math.floor(((Math.atan2(z - CZ, x - CX) + Math.PI) / TAU) * SLICES));
/** Corners of a box around one slice, bent with it. */
function hullOf(points: Iterable<[x: number, y: number, z: number]>, k: number): Float32Array {
  let r0 = Infinity,
    r1 = 0,
    y0 = Infinity,
    y1 = -Infinity;
  for (const [x, y, z] of points) {
    const r = Math.hypot(x - CX, z - CZ);
    r0 = Math.min(r0, r);
    r1 = Math.max(r1, r);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const out: number[] = [];
  // a little wider than the slice, for whatever stands on its border
  for (const a of [-0.04, 0.5, 1.04])
    for (const r of [r0, r1 * 1.05])
      for (const y of [y0, y1]) {
        const w = ((k + a) / SLICES) * TAU - Math.PI;
        out.push(CX + Math.cos(w) * r, y, CZ + Math.sin(w) * r);
      }
  return Float32Array.from(out);
}

export class Outland {
  readonly group = new THREE.Group();
  /** The slices, for whoever decides what is drawn. */
  readonly slabs: { o: THREE.Mesh; hull: Float32Array }[] = [];
  /** Everything else out here: seen from anywhere in the open. */
  readonly rest: THREE.Object3D[] = [];
  /** How much of the picture of each tree of the village is there, 0..1. */
  nearby?: THREE.InstancedBufferAttribute;
  private pines: { g: THREE.InstancedBufferGeometry; n: number }[] = [];
  private look?: THREE.ShaderMaterial;
  private sown = 1;
  constructor(
    private gl: THREE.WebGLRenderer,
    private moon: THREE.Vector3,
    snowN: THREE.Texture,
    private q: QualitySettings,
  ) {
    this.group.name = 'outland';
    this.land(snowN);
  }

  /* ---------------------------------------------------------------- land and hamlets: one mesh */
  private land(snowN: THREE.Texture): void {
    const D = detail(this.q),
      n = D.n,
      slices = (this.slices = Array.from({ length: n }, (_, i) => slice((i / n) * TAU - Math.PI))),
      m = D.rings.length + 2 + D.rows.reduce((s, r) => s + r.length, 0),
      pos: number[] = [],
      kind: number[] = [],
      idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU - Math.PI,
        S = slices[i],
        c = Math.cos(a),
        s = Math.sin(a),
        last = radiusAt(a, D.rings[D.rings.length - 1]);
      const put = (r: number, alt: number, zone: number, sink = 0): void => {
        const x = CX + c * r,
          z = CZ + s * r,
          y = sliceHeight(S, a, r, x, z);
        pos.push(x, y - sink, z);
        kind.push(woods(x, z, y, r, S), alt, zone);
      };
      D.rings.forEach((e, k) => put(radiusAt(a, e), 0, 0, k ? 0 : 1.8));
      put(lerp(last, S.r[0], 0.5), 0, 0);
      put(S.r[0], 0, 0);
      D.rows.forEach((ts, k) => {
        for (const t of ts) put(lerp(S.r[k], S.r[k + 1], t), k % 2 ? 1 - t : t, k < 2 ? 0 : k < 4 ? 1 : 2);
      });
    }
    const id = (i: number, j: number): number => ((i + n) % n) * m + j;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m - 1; j++) idx.push(id(i, j), id(i + 1, j), id(i, j + 1), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1));
    const nor = new Array<number>(pos.length),
      u = new THREE.Vector3(),
      v = new THREE.Vector3(),
      w = new THREE.Vector3(),
      at = (k: number, o: THREE.Vector3): THREE.Vector3 => o.fromArray(pos, k * 3);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        // the sunk first ring would tilt its neighbour's normal
        at(id(i + 1, j), u).sub(at(id(i - 1, j), w));
        at(id(i, Math.min(m - 1, j + 1)), v).sub(at(id(i, j > 1 ? j - 1 : j === 1 ? 1 : 0), w));
        u.cross(v)
          .normalize()
          .toArray(nor, id(i, j) * 3);
      }
    const paint = new Array<number>((pos.length / 3) * 4).fill(0);
    this.hamlets(pos, nor, kind, paint, idx);
    const all = {
        position: new THREE.Float32BufferAttribute(pos, 3),
        normal: new THREE.Float32BufferAttribute(nor, 3),
        kind: new THREE.Float32BufferAttribute(kind, 3),
        paint: new THREE.BufferAttribute(
          Uint8Array.from(paint, (p) => Math.round(p * 255)),
          4,
          true,
        ),
      },
      parts = Array.from({ length: SLICES }, () => [] as number[]),
      mat = new THREE.ShaderMaterial({
        uniforms: { ...airUniforms(this.moon), tSnowN: { value: snowN }, uMid: { value: new THREE.Vector2(CX, CZ) } },
        vertexShader:
          'attribute vec3 kind; attribute vec4 paint; varying vec3 vP, vN, vK; varying vec4 vC; void main(){ vP = (modelMatrix * vec4(position, 1.0)).xyz; vN = normal; vK = kind; vC = paint; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }',
        fragmentShader: /* glsl */ `varying vec3 vP, vN, vK; varying vec4 vC; uniform sampler2D tSnowN; uniform vec2 uMid; ${AIR}
        void main(){ vec3 n = normalize(vN); vec4 fog = air(vP);
          if (vC.a > .1) { vec3 c = vC.a > .7 ? vC.rgb * 2.6 : vC.rgb * lightOn(n, uMoon); gl_FragColor = vec4(mix(c, fog.rgb, fog.a * (vC.a > .7 ? .55 : 1.0)), 1.0); return; }
          // broad brush strokes: two blurred looks at the snow's own relief break up slopes, snow line and woods
          vec2 q = vP.xz; vec2 a = texture2D(tSnowN, q * .0043, 3.2).xy, b = texture2D(tSnowN, q.yx * .0113 + .3, 3.4).xy, g = a + b - 1.0; float r = min(vK.z, 1.0), hi = max(0.0, vK.z - 1.0), nz = g.x * 1.7 + g.y * 1.3;
          n = normalize(vec3(n.x, n.y * mix(1.0, 1.7, r), n.z) + vec3(g.x, 0.0, g.y) * mix(.5, 1.0, r));
          // the peaks are lit from the side nearest to the moon, as a painter would, so every range shows its ribs
          vec2 f = normalize(q - uMid), m = normalize(uMoon.xz), s = vec2(f.y, -f.x); s *= dot(s, m) < 0.0 ? -1.0 : 1.0; vec3 l = normalize(mix(uMoon, vec3(m * .45 + s * .9 - f * .35, .62).xzy, r));
          vec3 snow = vec3(.815, .855, .965), rock = vec3(.105, .115, .19), wood = vec3(.040, .075, .085);
          float bare = smoothstep(.80, .52, n.y + nz * .30) * smoothstep(1.02, .62, vK.y + nz * .55) * r; vec3 c = mix(snow, rock, bare * .85);
          float trees = mix(vK.x * .62, (1.0 - smoothstep(.18, .56, vK.y + nz * .75)) * mix(.92, .8, hi), r); c = mix(c, wood, clamp(trees, 0.0, .95));
          c *= lightOn(n, l); gl_FragColor = vec4(mix(c, fog.rgb, fog.a), 1.0); }`,
      });
    for (let i = 0; i < idx.length; i += 3) {
      const mid = (o: number): number => (pos[idx[i] * 3 + o] + pos[idx[i + 1] * 3 + o] + pos[idx[i + 2] * 3 + o]) / 3;
      parts[sliceOf(mid(0), mid(2))].push(idx[i], idx[i + 1], idx[i + 2]);
    }
    parts.forEach((list, k) => {
      const g = new THREE.BufferGeometry();
      for (const [n, a] of Object.entries(all)) g.setAttribute(n, a);
      g.setIndex(list);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(CX, 0, CZ), 340);
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = 'land';
      mesh.frustumCulled = false;
      mesh.renderOrder = -5;
      this.group.add(mesh);
      this.slabs.push({
        o: mesh,
        hull: hullOf(
          list.map((v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]),
          k,
        ),
      });
    });
  }
  private slices: Slice[] = [];
  private lights: THREE.Vector3[] = [];
  /** Small gabled houses under thick snow, a light in every window; they are written straight into the land mesh. */
  private hamlets(pos: number[], nor: number[], kind: number[], paint: number[], idx: number[]): void {
    const WALL = [0.27, 0.12, 0.06, 0.5],
      SNOW = [0.82, 0.86, 0.96, 0.5],
      STONE = [0.15, 0.13, 0.13, 0.5],
      PANE = [1, 0.58, 0.2, 1],
      r = rng(41),
      house = new THREE.Object3D(),
      piece = new THREE.Object3D(),
      p = new THREE.Vector3(),
      n = new THREE.Vector3();
    const put = (g: THREE.BufferGeometry, col: number[], x: number, y: number, z: number, ry = 0, rz = 0): void => {
      piece.position.set(x, y, z);
      piece.rotation.set(0, ry, rz);
      piece.updateMatrix();
      const P = g.getAttribute('position'),
        N = g.getAttribute('normal'),
        first = pos.length / 3,
        order = g.index ? Array.from(g.index.array) : Array.from({ length: P.count }, (_, i) => i);
      for (let i = 0; i < P.count; i++) {
        p.fromBufferAttribute(P, i).applyMatrix4(piece.matrix).applyMatrix4(house.matrix).toArray(pos, pos.length);
        n.fromBufferAttribute(N, i).transformDirection(piece.matrix).transformDirection(house.matrix).toArray(nor, nor.length);
        kind.push(0, 0, 0);
        paint.push(...col);
      }
      for (const i of order) idx.push(first + i);
      g.dispose();
    };
    const box = (x: number, y: number, z: number): THREE.BufferGeometry => new THREE.BoxGeometry(x, y, z),
      pane = (x: number, y: number): THREE.BufferGeometry => new THREE.PlaneGeometry(x, y);
    const build = (x: number, z: number, ry: number, size: number, church: boolean): void => {
      // half width, half depth, height of the walls and of the ridge
      const [w, d, h, top] = church ? [2.3, 3.6, 3, 5.8] : [2.7, 2.5, 2.3, 4.4],
        slope = Math.atan2(top - h, w),
        out = (w + 0.55) / Math.cos(slope);
      house.position.set(x, landHeight(x, z) - 0.25, z);
      house.rotation.y = ry;
      house.scale.setScalar(size);
      house.updateMatrix();
      const front = new THREE.Shape([[-w, -1], [w, -1], [w, h], [0, top], [-w, h]].map(([a, b]) => new THREE.Vector2(a, b))); // prettier-ignore
      put(new THREE.ExtrudeGeometry(front, { depth: 2 * d, bevelEnabled: false }), WALL, 0, 0, -d);
      for (const s of [1, -1]) {
        const mid = ((w + 0.55) / 2) * s;
        put(box(out, 0.5, 2 * d + 1), SNOW, mid, top + 0.25 - Math.abs(mid) * Math.tan(slope), 0, 0, -slope * s);
        const turn = s > 0 ? 0 : Math.PI;
        for (const u of [-1.25, 1.25]) {
          put(pane(0.84, 1.1), PANE, u, 1.15, (d + 0.04) * s, turn);
          put(pane(0.84, 1.1), PANE, (w + 0.04) * s, 1.15, u * 0.9, (Math.PI / 2) * s);
        }
        put(pane(0.6, 0.6), PANE, 0, h + 0.75, (d + 0.04) * s, turn);
      }
      if (church) {
        put(box(2, 5.4, 2), WALL, 0, 4.7, d - 0.9);
        put(new THREE.ConeGeometry(1.9, 3.5, 4, 1, true).toNonIndexed(), SNOW, 0, 9.1, d - 0.9, Math.PI / 4);
        put(pane(0.7, 1.2), PANE, 0, 6, d + 0.16);
      } else {
        put(box(0.8, 2.5, 0.8), STONE, 1.3, top - 0.35, -0.5);
        put(box(1, 0.25, 1), SNOW, 1.3, top + 1, -0.5);
      }
      this.lights.push(new THREE.Vector3(0, 1.6, d).applyMatrix4(house.matrix));
    };
    for (const H of HAMLETS)
      for (let i = 0; i < H.n; i++) {
        const a = H.a + ((i + 0.5) / H.n - 0.5) * 2 * H.spread + (r() - 0.5) * 0.03,
          b = H.r + (i % 2 ? 9 : 0) + (r() - 0.5) * 5,
          facing = Math.atan2(-Math.cos(a), -Math.sin(a)) + (r() - 0.5) * 1.1;
        build(CX + Math.cos(a) * b, CZ + Math.sin(a) * b, facing, 1 + r() * 0.15, !!H.church && i === 3);
      }
  }
  /* ---------------------------------------------------------------- distant pines: photographs of the real models */
  /**
   * `models` are the detailed trees of the village; each is drawn once from two sides into a small atlas. `near` are the trees
   * that stand in the village itself: `nearby` holds how much of the picture of each is there, see Scenery.melt().
   */
  async plant(models: THREE.Object3D[], needles: THREE.Texture, rest: () => Promise<void>, near: Tree[], known?: FarTree[]): Promise<void> {
    const D = detail(this.q),
      atlas = this.photograph(models, needles),
      list = known?.slice(0, D.pines) ?? (await this.sow(D.pines, rest)),
      card = new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3),
      cards = (l: typeof list): THREE.InstancedBufferGeometry => {
        const g = new THREE.InstancedBufferGeometry();
        g.setAttribute('position', card);
        g.setIndex([0, 1, 2, 0, 2, 3]);
        g.setAttribute('aP', new THREE.InstancedBufferAttribute(Float32Array.from(l.flatMap((t) => [t.x, t.y, t.z, t.s])), 4));
        g.setAttribute('aQ', new THREE.InstancedBufferAttribute(Float32Array.from(l.flatMap((t) => [t.k, t.side, t.flip, t.tone])), 4));
        g.instanceCount = l.length;
        return g;
      };
    this.sown = D.pines;
    const mat = (this.look = new THREE.ShaderMaterial({
        alphaToCoverage: true,
        uniforms: {
          ...airUniforms(this.moon),
          tPine: { value: atlas },
          uDim: { value: PINES.map(([, h, r]) => new THREE.Vector2(r * 1.2, h * 1.03)) },
          uTile: { value: (atlas.image as { width: number }).width },
          uSmooth: { value: this.q.msaa ? 1 : 0 },
          tGlow: WU.tGlow,
          uGlowBox: WU.uGlowBox,
          uGlowK: WU.uGlowK,
        },
        vertexShader: /* glsl */ `attribute vec4 aP, aQ; attribute float aIn; uniform vec2 uDim[4]; uniform sampler2D tGlow; uniform vec4 uGlowBox; uniform float uGlowK; varying vec2 vU; varying vec3 vP, vR, vF, vWarm; varying float vT, vIn;
      void main(){ float own = step(5.0, aQ.w); vIn = own > .5 ? aIn : 2.0; vWarm = vec3(0.0);
        if (vIn <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec2 d = uDim[int(aQ.x + .5)] * aP.w; vec2 f = normalize(cameraPosition.xz - aP.xz); vF = vec3(f.x, 0.0, f.y); vR = vec3(f.y, 0.0, -f.x);
        vP = aP.xyz + vR * position.x * d.x + vec3(0.0, position.y * d.y, 0.0); vU = vec2((aQ.x + .5 + position.x * aQ.z * .49) * .25, (aQ.y + position.y * .985 + .006) * .5); vR *= aQ.z; vT = aQ.w - own * 10.0; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
        // lamps and windows of the village, as in glowAt: a third of their light meets a round tree; the constant is what the models get from their surroundings (measured against them)
        if (own > .5) { vec4 g = texture2D(tGlow, (aP.xz + vF.xz * d.x * .5 - uGlowBox.xy) / uGlowBox.zw); float l = dot(g.rgb, vec3(.3333)) + 1e-4; vWarm = vec3(.055, .030, .060) + g.rgb * exp(-max(0.0, abs(vP.y - g.a / l + 12.6) - 1.4) * .40) * uGlowK * .75; } }`,
        fragmentShader: /* glsl */ `varying vec2 vU; varying vec3 vP, vR, vF, vWarm; varying float vT, vIn; uniform sampler2D tPine; uniform float uTile, uSmooth; ${AIR}
      void main(){ if (vIn < .999 && ${NOISE} < 1.0 - vIn) discard; vec4 t = texture2D(tPine, vU); t.rgb /= max(t.a, .02); vec2 px = fwidth(vU) * uTile; float mip = max(0.0, log2(max(px.x, px.y))), a = t.a * (1.0 + mip * .22);
        a = uSmooth > .5 ? clamp((a - .5) / max(fwidth(a), .02) + .5, 0.0, 1.0) : a; if (a < (uSmooth > .5 ? .04 : .5)) discard;
        vec2 q = t.yz * 2.0 - 1.0; vec3 n = normalize(vR * q.x + vec3(0.0, q.y, 0.0) + vF * sqrt(max(.04, 1.0 - dot(q, q))));
        vec3 needle = vec3(.030, .072, .058), c = t.x < .4 ? mix(mix(vec3(.069, .031, .017), vec3(.006, .012, .016), smoothstep(.03, .07, t.x)), needle, max(0.0, t.x - .07) / .33) : mix(needle, vec3(.80, .86, .97), (t.x - .4) / .6); c *= vT * (lightOn(n, uMoon) + vWarm);
        vec4 fog = airOf(vP, step(1.5, vIn)); gl_FragColor = vec4(mix(c, fog.rgb, fog.a), a); }`,
      })),
      woods = (l: typeof list, name: string): THREE.Mesh => {
        const m = new THREE.Mesh(cards(l), mat);
        m.name = name;
        m.frustumCulled = false;
        this.group.add(m);
        return m;
      };
    for (let k = 0; k < SLICES; k++) {
      const l = list.filter((t) => sliceOf(t.x, t.z) === k);
      if (!l.length) continue;
      const o = woods(l, 'distant pines');
      this.pines.push({ g: o.geometry as THREE.InstancedBufferGeometry, n: l.length });
      this.slabs.push({ o, hull: hullOf(l.flatMap((t): [number, number, number][] => [[t.x, t.y, t.z], [t.x, t.y + PINES[t.k][1] * t.s, t.z]]), k) }); // prettier-ignore
    }
    // ten more in the last number marks the trees of the village
    if (near.length) {
      const own = woods(
        near.map((t, i) => ({ ...t, side: i % 2, flip: i % 3 ? 1 : -1, tone: 11 })),
        'pines afar',
      );
      this.nearby = new THREE.InstancedBufferAttribute(new Float32Array(near.length), 1).setUsage(THREE.DynamicDrawUsage);
      own.geometry.setAttribute('aIn', this.nearby);
      this.rest.push(own);
    }
    const lights = this.windows();
    this.rest.push(lights);
    this.group.add(lights);
  }
  /** Visitors get the result from a file, see baked.ts. */
  async sow(goal = detail(this.q).pines, rest: () => Promise<void> = async () => {}): Promise<FarTree[]> {
    const r = rng(97),
      out: FarTree[] = [],
      cell = 2.7,
      taken = new Set<number>(),
      home = HAMLETS.map((h) => ({ x: CX + Math.cos(h.a) * h.r, z: CZ + Math.sin(h.a) * h.r, r: h.spread * h.r + 6 }));
    // most trees stand on the near slope, the rest thin out towards the range
    for (let i = 0; i < goal * 7 && out.length < goal; i++) {
      if (i % 256 === 0) await rest();
      const n = this.slices.length,
        column = Math.floor(r() * n),
        a = ((column + (r() - 0.5) * 0.9) / n) * TAU - Math.PI,
        S = this.slices[column],
        u = r(),
        r0 = radiusAt(a, 5),
        b =
          u < 0.5
            ? lerp(r0, S.r[0], (u / 0.5) ** 0.85)
            : u < 0.86
              ? lerp(S.r[0], S.r[2], (u - 0.5) / 0.36)
              : lerp(S.r[2], S.r[3], (u - 0.86) / 0.14),
        x = CX + Math.cos(a) * b,
        z = CZ + Math.sin(a) * b,
        key = Math.round(x / cell) * 4096 + Math.round(z / cell);
      if (taken.has(key)) continue;
      const y = sliceHeight(S, a, b, x, z);
      if (
        r() > woods(x, z, y, b, S) * smooth(20, 46, Math.abs(wrapAngle(a - LAKE)) * b + lakeD(x, z)) ||
        home.some((h) => Math.hypot(x - h.x, z - h.z) < h.r * 0.5)
      )
        continue;
      taken.add(key);
      const tall = r() < (Math.cos(a) < -0.3 && b < S.r[0] ? 0.3 : 0.08),
        k = tall ? 3 : r() < 0.5 ? 0 : r() < 0.6 ? 1 : 2;
      out.push({
        x,
        y: y - 0.3,
        z,
        k,
        s: tall ? 0.8 + r() * 0.3 : 0.8 + r() * 0.55,
        side: r() < 0.5 ? 0 : 1,
        flip: r() < 0.5 ? -1 : 1,
        tone: 0.85 + r() * 0.3,
      });
    }
    // any prefix of the list is an even sample, so lower levels simply draw fewer
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  /** Red: bark, then the tones from deep shade over needles to snow. Green, blue: normal. Alpha: outline (colours are premultiplied by it). */
  private photograph(models: THREE.Object3D[], needles: THREE.Texture): THREE.Texture {
    const gl = this.gl,
      w = this.q.trees < 0.9 ? 512 : 1024,
      // drawn with smooth edges into a heavy buffer, then copied into a plain texture so that the buffer can go
      heavy = new THREE.WebGLRenderTarget(w, w, { samples: 4 }),
      atlas = new THREE.WebGLRenderTarget(w, w, {
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
        anisotropy: 4,
      }),
      copy = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.ShaderMaterial({
          uniforms: { map: { value: heavy.texture } },
          vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
          fragmentShader: 'varying vec2 v; uniform sampler2D map; void main(){ gl_FragColor = texture2D(map, v); }',
          depthTest: false,
          blending: THREE.NoBlending,
        }),
      ),
      scene = new THREE.Scene(),
      cam = new THREE.OrthographicCamera(0, 4, 2, 0, 0, 10),
      size = { value: new THREE.Vector3() },
      base = { value: new THREE.Vector3() },
      mat = (mode: number): THREE.ShaderMaterial =>
        new THREE.ShaderMaterial({
          side: mode ? THREE.FrontSide : THREE.DoubleSide,
          uniforms: { map: { value: needles }, uMode: { value: mode }, uSize: size, uBase: base },
          vertexShader:
            'attribute vec4 color; uniform vec3 uSize, uBase; varying vec2 vU; varying vec3 vN, vP; varying float vA; void main(){ mat3 m = mat3(modelMatrix); vU = uv; vN = m * normal / uSize; vA = color.r; vec4 p = modelMatrix * vec4(position, 1.0); vP = (p.xyz - uBase) / uSize; gl_Position = projectionMatrix * viewMatrix * p; }',
          fragmentShader: /* glsl */ `varying vec2 vU; varying vec3 vN, vP; varying float vA; uniform sampler2D map; uniform float uMode;
          void main(){ if (vP.y < 0.0) discard; vec3 n = normalize(vN); float t;
            if (uMode < .5) { vec4 m = texture2D(map, vU); if (m.a < .42) discard; t = .07 + .825 * min(.4, dot(m.rgb, vec3(.8, 2.4, .8)) * vA * 1.35);
              vec3 s = vP * 1.9; float k = sin(s.x * 1.7 + sin(s.z * 2.3)) * sin(s.z * 1.9 + sin(s.y * 3.1)) * .5 + .5; t = mix(t, .80, smoothstep(.34, .78, k) * smoothstep(.12, .5, vU.x) * .55 * vA); }
            else t = uMode < 1.5 ? .02 : .50 + .48 * vA;
            gl_FragColor = vec4(t, n.xy * .5 + .5, 1.0); }`,
        }),
      mats: Record<string, THREE.ShaderMaterial> = { sprig: mat(0), bark: mat(1), snowTree: mat(2) };
    cam.position.z = 5;
    models.forEach((src, k) => {
      const [, H, R] = PINES[k];
      for (const side of [0, 1]) {
        // every tile is filled completely; the shader undoes the stretching for the normals
        const box = new THREE.Group(),
          turn = new THREE.Group();
        box.position.set(k + 0.5, side, 0);
        box.scale.set(1 / (2 * R * 1.2), 1 / (H * 1.03), 0.2);
        turn.rotation.y = side * 1.9 + k;
        turn.add(src.clone(true));
        turn.traverse((c) => {
          const m = c as THREE.Mesh;
          if (!m.isMesh) return;
          m.material = mats[(m.material as THREE.Material).name.replace(/\.\d+$/, '')] ?? mats.bark;
          m.onBeforeRender = (_r, _s, _c, _g, used) => {
            size.value.copy(box.scale);
            base.value.copy(box.position);
            (used as THREE.ShaderMaterial).uniformsNeedUpdate = true;
          };
        });
        scene.add(box.add(turn));
      }
    });
    const old = gl.getRenderTarget(),
      cc = gl.getClearColor(new THREE.Color()),
      ca = gl.getClearAlpha();
    gl.setClearColor(0, 0);
    gl.setRenderTarget(heavy);
    gl.clear();
    gl.render(scene, cam);
    copy.frustumCulled = false;
    gl.setRenderTarget(atlas);
    gl.render(new THREE.Scene().add(copy), cam);
    gl.setRenderTarget(old);
    gl.setClearColor(cc, ca);
    for (const m of [...Object.values(mats), copy.material]) m.dispose();
    copy.geometry.dispose();
    heavy.dispose();
    return atlas.texture;
  }

  /** Warm breath of light around the far windows, and a few sparks of life deeper in the valleys. */
  private windows(): THREE.Points {
    const r = rng(12),
      p: number[] = [],
      s: number[] = [];
    for (const l of this.lights) {
      p.push(l.x, l.y, l.z);
      s.push(7.5, 0.16);
    }
    for (const [a, b, n] of [
      [-2.3, 172, 6],
      [-0.95, 214, 7],
      [0.55, 165, 6],
      [1.45, 172, 7],
      [3.0, 166, 6],
      [-1.75, 226, 5],
    ] as const)
      for (let i = 0; i < n; i++) {
        const t = a + (r() - 0.5) * 0.12,
          d = b + (r() - 0.5) * 16,
          x = CX + Math.cos(t) * d,
          z = CZ + Math.sin(t) * d;
        p.push(x, landHeight(x, z) + 1.6, z);
        s.push(1.3 + r() * 0.8, 0.95);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('sd', new THREE.Float32BufferAttribute(s, 2));
    const o = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { ...airUniforms(this.moon), uTime: WU.uTime, uH: this.uH },
        vertexShader: `attribute vec2 sd; varying float vA; uniform float uTime, uH; ${AIR}
        // a little nearer than the wall it shines on, so that the house does not cut the glow in half
        void main(){ vec4 mv = viewMatrix * vec4(position, 1.0); mv.xyz *= 1.0 - 6.0 / max(length(mv.xyz), 12.0); float px = uH * projectionMatrix[1][1] * sd.x / -mv.z; vA = sd.y * (1.0 - air(position).a * .6) * (.88 + .12 * sin(uTime * 1.7 + position.x)) * (1.0 - uSun) * min(1.0, px / 2.4); gl_PointSize = clamp(px, 2.4, 160.0); gl_Position = projectionMatrix * mv; }`,
        fragmentShader:
          'varying float vA; void main(){ float d = length(gl_PointCoord - .5) * 2.0; float g = exp(-d * d * 4.5) * smoothstep(1.0, .6, d); gl_FragColor = vec4(vec3(1.0, .56, .20) * g * vA, 1.0); }',
      }),
    );
    o.name = 'far windows';
    o.frustumCulled = false;
    o.renderOrder = 3;
    return o;
  }
  /** Half the picture height in pixels, for the size of the lights. */
  readonly uH = { value: 360 };
  setQuality(q: QualitySettings): void {
    this.q = q;
    if (!this.look) return;
    for (const p of this.pines) p.g.instanceCount = Math.min(p.n, Math.ceil((p.n * detail(q).pines) / this.sown));
    this.look.uniforms.uSmooth.value = q.msaa ? 1 : 0;
  }
}
