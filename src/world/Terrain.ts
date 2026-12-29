import * as THREE from 'three';
import { CONFIG } from '../config';
import { inject, patch } from '../core/patch';
import { clamp, fbm, lerp, smooth } from '../core/util';
import type { WorldMaterials } from './Materials';

const W = CONFIG.world,
  B = W.bounds,
  G = W.ground;
export type P2 = [number, number];
/** Walkable routes; they are painted into the ground, keep trees away and guide the automatic stroll. */
export const PATHS: { pts: P2[]; w: number }[] = [
  {
    pts: [
      [5.6, 2.3],
      [9.2, 1.4],
      [12.6, -3],
      [13.4, -10],
      [11.4, -18.5],
      [8.6, -26],
    ],
    w: 1.35,
  },
  {
    pts: [
      [6.4, -50],
      [4.6, -56],
      [2.2, -61.5],
      [1.5, -66],
      [1.5, -70],
    ],
    w: 1.5,
  },
  {
    pts: [
      [18.2, -43.4],
      [20.8, -47.3],
      [24.6, -49.7],
      [28.6, -52.0],
      [32.2, -46],
      [36.6, -38],
      [36.4, -30],
      [31.5, -23.4],
      [24.5, -19.4],
      [18, -14.5],
      [13.2, -10],
    ],
    w: 1.25,
  },
  {
    pts: [
      [-4.8, -40],
      [-10, -41.4],
      [-17, -42.2],
      [-24.5, -48],
      [-31, -53.4],
      [-36, -60],
      [-41, -68],
      [-44, -76],
      [-45.2, -79.4],
    ],
    w: 1.15,
  },
  {
    pts: [
      [4.6, -68.6],
      [9.4, -73.4],
      [13.2, -80],
      [16.4, -83.6],
    ],
    w: 1.05,
  },
  {
    pts: [
      [-35, -58],
      [-42, -61],
      [-49, -60.5],
    ],
    w: 0.8,
  },
  {
    pts: [
      [8.6, -26],
      [2, -30],
      [-6, -33.5],
      [-11.5, -33.5],
    ],
    w: 0.9,
  },
];
export const TRAIL: P2[] = [
  [-49, -60.5],
  [-54, -58.5],
  [-59, -59.8],
  [-64, -57.6],
  [-69, -58.8],
  [-74.5, -56],
];
export const POND = { x: 21, z: -43.4, r: 3.5 },
  CHANNEL: P2[] = [
    [21, -43.4],
    [24.6, -49.7],
    [31, -61],
  ];

/** Three houses on the other side of the lake, each on its own little terrace. */
export const FAR_SHORE = [
  { x: 57, z: -96.5, ry: 0.3 },
  { x: 64.6, z: -93, ry: -0.3 },
  { x: 47.5, z: -99.2, ry: 0.1 },
];

const segDist = (x: number, z: number, a: P2, b: P2): number => {
  const dx = b[0] - a[0],
    dz = b[1] - a[1],
    t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
};
export const polyDist = (x: number, z: number, p: P2[]): number => {
  let d = 1e9;
  for (let i = 1; i < p.length; i++) d = Math.min(d, segDist(x, z, p[i - 1], p[i]));
  return d;
};
export const spline = (p: P2[], step = 0.8): P2[] => {
  const c = new THREE.CatmullRomCurve3(
    p.map((q) => new THREE.Vector3(q[0], 0, q[1])),
    false,
    'centripetal',
  );
  const n = Math.max(2, Math.ceil(c.getLength() / step));
  return c.getSpacedPoints(n).map((v) => [v.x, v.z]);
};
/** Paving from the lanes to both ends of the bridge. Only painted: trees and rocks were sown around the lanes above and stay where they are. */
const LINKS: { pts: P2[]; w: number }[] = [
  {
    pts: [
      [17.8, -45.2],
      [17.5, -48.6],
      [18.6, -51.6],
      [20.2, -52.3],
      [21.7, -51.5],
    ],
    w: 1.05,
  },
  {
    pts: [
      [27.4, -48.1],
      [29.4, -47.0],
      [32.0, -46.4],
    ],
    w: 1.05,
  },
];
const PSPL = PATHS.map((p) => ({ pts: spline(p.pts, 1.6), w: p.w })),
  LSPL = LINKS.map((p) => ({ pts: spline(p.pts, 1.2), w: p.w })),
  TSPL = spline(TRAIL, 1.6);
export const pathDist = (x: number, z: number): number => {
  let d = 1e9;
  for (const p of PSPL) d = Math.min(d, polyDist(x, z, p.pts) - p.w);
  return Math.min(d, polyDist(x, z, TSPL) - 1.3);
};
export const lakeD = (x: number, z: number): number => {
  const e = Math.hypot((x - W.lake.x) / W.lake.rx, (z - W.lake.z) / W.lake.rz);
  return (e - 1 + 0.045 * Math.sin(Math.atan2(z - W.lake.z, x - W.lake.x) * 5)) * W.lake.rz;
};
export const waterD = (x: number, z: number): number =>
  Math.min(lakeD(x, z), Math.hypot(x - POND.x, z - POND.z) - POND.r, polyDist(x, z, CHANNEL) - 1.55);

/** The ways the walk grid prefers. Where the painted lane simply ends at the frozen channel, they lead over the bridge. */
export const lanes = (): P2[][] => [...PATHS.map((p) => p.pts), LINKS.flatMap((p) => p.pts), TRAIL].map((p) => spline(p, 2));
/** A place on the bridge in its own measure: [along from its middle, across]. */
export const onBridge = (x: number, z: number): P2 => {
  const { x: bx, z: bz, ry } = W.bridge,
    c = Math.cos(ry),
    s = Math.sin(ry);
  return [(x - bx) * c - (z - bz) * s, (x - bx) * s + (z - bz) * c];
};
/** Extra cost of a step for the walk grid: a cat may cross the frozen channel and the pond, but the bridge is worth a small detour. */
export const toll = (x: number, z: number): number => {
  if (lakeD(x, z) < 1.5 || waterD(x, z) > 0.3) return 0;
  const [along, across] = onBridge(x, z);
  return Math.abs(along) < 4.2 && Math.abs(across) < 1 ? 0 : 3;
};

/** Metres to the edge of the walkable ground: positive inside, negative beyond it. */
export const edgeDist = (x: number, z: number): number => {
  const ox = Math.max(B.x0 - x, x - B.x1),
    oz = Math.max(B.z0 - z, z - B.z1);
  return ox > 0 && oz > 0 ? -Math.hypot(ox, oz) : -Math.max(ox, oz);
};
/** The rim stands high in the woods, stays low around the lake and opens in front of the lookout, so the eye can leave the bowl. */
const rim = (x: number, z: number): number =>
  7.8 * lerp(0.1, 1, smooth(3, 30, lakeD(x, z))) * (1 - 0.97 * Math.exp(-(((x - W.lookout.x) / 13) ** 2)) * smooth(-74, -92, z));
/** Its crest is a narrow shelf from which the land begins to fall just before the walkable ground ends. */
const fall = (e: number): number => {
  const u = 5 - e;
  return u <= 0 ? 0 : u < 10 ? 0.03 * u * u : 3 + 0.62 * (u - 10);
};

/** Height field: a home hill overlooking a bowl with church hill, forest rise, lake basin and a wooded rim. Also valid beyond the rim. */
export function rawHeight(x: number, z: number): number {
  let h = G + 0.55 * fbm(x * 0.045 + 3, z * 0.045) + 0.16 * fbm(x * 0.21, z * 0.21 + 7);
  const flat = (cx: number, cz: number, y: number, r0: number, r1: number): void => {
    h = lerp(y, h, smooth(r0, r1, Math.hypot(x - cx, z - cz)));
  };
  // forest rises gently to the west
  h += 2.1 * smooth(-22, -52, x) * smooth(-34, -62, z);
  flat(W.plaza.x, W.plaza.z, G, 12.6, 18);
  flat(W.cabin.x, W.cabin.z, W.cabin.y, 5.8, 17);
  flat(W.church.x, W.church.z, W.church.y, 8.4, 16.5);
  flat(W.lookout.x, W.lookout.z, W.lookout.y, 3.2, 13);
  flat(W.clearing.x, W.clearing.z, -3.3, 5, 13);
  {
    const dx = Math.max(0, Math.abs(x - 0.6) - 6.4),
      dz = Math.max(0, Math.abs(z - 4) - 5.6),
      d = Math.hypot(dx, dz),
      t = smooth(0.5, 25, d);
    if (t < 1) h = lerp(-0.12, h, t) + 0.35 * Math.sin(Math.PI * t) * fbm(x * 0.12, z * 0.12);
  }
  // secret trail: a sheltered cutting between steep banks; it ends at a low pass in the rim, open to the valley
  const k = smooth(-46, -52, x),
    d = k > 0 ? polyDist(x, z, TSPL) : 99,
    open = smooth(-68, -76, x) * Math.exp(-(((z + 56) / 9.5) ** 2));
  if (d < 18)
    h =
      lerp(h, -2.2 + 0.12 * fbm(x * 0.4, z * 0.4), k * (1 - smooth(1.6, 4.2, d))) +
      k * 2.6 * (1 - open) * smooth(2.6, 7, d) * (1 - smooth(9, 18, d));
  // wooded rim
  const e = edgeDist(x, z),
    wd = x > 0 && z < -20 ? waterD(x, z) : 99;
  if (e < 22) {
    const n = fbm(x * 0.05, z * 0.05 + 20),
      pass = (1 - 0.42 * k * Math.exp(-((d / 9) ** 2))) * (1 - 0.94 * open);
    h += rim(x, z) * pass * (1 - smooth(4.5, 17.5 + 4 * n, e)) - fall(e) * smooth(3, 16, wd);
  }
  if (z < -80 && x > 36) for (const f of FAR_SHORE) h = lerp(-4.25, h, smooth(3.8, 9.5, Math.hypot(x - f.x, z - f.z)));
  h = lerp(W.lake.y - 0.75, h, smooth(-1.6, 2.6, wd));
  // the rim must not lift the snow through the floor boards of the cat's home; through the cat's eyes one sees every crack
  if (Math.abs(x) < 5 && z > -0.4 && z < 8.6) h = Math.min(h, -0.12);
  return h;
}

/** Half of a soft edge: 0 far outside, 1 far inside, `d` metres from it (Gauss, `s` wide). */
const edge = (d: number, s: number): number => {
  const x = d / (Math.SQRT2 * s),
    t = 1 / (1 + 0.3275911 * Math.abs(x)),
    e = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 + 0.5 * (x < 0 ? -e : e);
};
/** Pixels of public/textures/ground.webp. */
export const MASK = { w: 1024, h: Math.round((1024 * (B.z1 - B.z0)) / (B.x1 - B.x0)) };
/**
 * What the snow lets through at a point, 0..1: paving, trodden snow, bare golden trail. Working it out takes a phone a second, so
 * `node tools/ground.mjs` keeps the answer as a picture; tests/loading.test.ts notices when the picture is out of date.
 */
export function groundMask(x: number, z: number): [number, number, number] {
  const line = (d: number, w: number, soft: number): number => edge(w / 2 - d, soft) + edge(w / 2 + d, soft) - 1,
    disc = (cx: number, cz: number, r: number, soft: number): number => edge(r - Math.hypot(x - cx, z - cz), soft);
  let r = 0,
    g = 0,
    b = 0;
  for (const p of [...PSPL, ...LSPL]) {
    const d = polyDist(x, z, p.pts);
    if (d > p.w * 1.7 + 3) continue;
    g += 0.565 * line(d, p.w * 3.4, 0.7);
    r += line(d, p.w * 2, 0.22);
  }
  const { plaza, church, cabin } = W;
  g = Math.min(1, g) + 0.502 * disc(plaza.x, plaza.z, 13.5, 0.8);
  r = Math.min(1, r) + disc(plaza.x, plaza.z, 11.9, 0.25);
  // under the big tree lies snow again
  const tree = disc(plaza.x, plaza.z, 7.05, 0.22);
  r = lerp(Math.min(1, r), 0, tree);
  g = lerp(Math.min(1, g), 0.251, tree);
  r += disc(church.x, church.z + 6.6, 3.1, 0.3) + 0.565 * disc(cabin.x + 1.5, cabin.z + 4.2, 1.7, 0.4) + disc(6.2, 2.3, 1.3, 0.3);
  if (x < -40) {
    const d = polyDist(x, z, TSPL);
    b = line(d, 2.7, 0.75) + 0.439 * line(d, 5.6, 1.3);
  }
  return [Math.min(1, r), Math.min(1, g), Math.min(1, b)];
}

const STEP = 0.8;
/** The hills at every corner of the grid. Visitors get them from a file, see baked.ts. */
export function heightsOf(): Float32Array {
  const nx = Math.round((B.x1 - B.x0) / STEP) + 1,
    nz = Math.round((B.z1 - B.z0) / STEP) + 1,
    h = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = rawHeight(B.x0 + i * STEP, B.z0 + j * STEP);
  return h;
}

export class Terrain {
  readonly mesh: THREE.Mesh;
  readonly nx: number;
  readonly nz: number;
  readonly step = STEP;
  private h: Float32Array;
  private mask: Uint8ClampedArray;
  /**
   * `beyond` is the height of the land outside the walkable ground. The mesh runs on over it for a few metres in the same
   * snow (`skirt`: distances of its rings), so the ground has no edge to see or to fall from.
   */
  constructor(
    mats: WorldMaterials,
    private beyond: (x: number, z: number) => number = rawHeight,
    skirt: readonly number[] = [],
    heights: Float32Array = heightsOf(),
  ) {
    this.nx = Math.round((B.x1 - B.x0) / this.step) + 1;
    this.nz = Math.round((B.z1 - B.z0) / this.step) + 1;
    this.h = heights;
    const g = new THREE.BufferGeometry(),
      loop = 2 * (this.nx + this.nz - 2),
      pos = new Float32Array((this.h.length + loop * skirt.length) * 3),
      nor = new Float32Array(pos.length),
      idx = new Uint32Array(((this.nx - 1) * (this.nz - 1) + loop * skirt.length) * 6),
      at = (i: number, j: number): number =>
        i < 0 || j < 0 || i >= this.nx || j >= this.nz ? beyond(B.x0 + i * this.step, B.z0 + j * this.step) : this.h[j * this.nx + i];
    let k = 0;
    for (let j = 0; j < this.nz; j++)
      for (let i = 0; i < this.nx; i++) {
        const o = (j * this.nx + i) * 3;
        pos[o] = B.x0 + i * this.step;
        pos[o + 1] = this.h[j * this.nx + i];
        pos[o + 2] = B.z0 + j * this.step;
        const a = at(i - 1, j),
          b = at(i + 1, j),
          c = at(i, j - 1),
          d = at(i, j + 1),
          nX = a - b,
          nZ = c - d,
          nY = 2 * this.step,
          l = Math.hypot(nX, nY, nZ);
        nor[o] = nX / l;
        nor[o + 1] = nY / l;
        nor[o + 2] = nZ / l;
      }
    for (let j = 0; j < this.nz - 1; j++)
      for (let i = 0; i < this.nx - 1; i++) {
        const a = j * this.nx + i;
        idx[k++] = a;
        idx[k++] = a + this.nx;
        idx[k++] = a + 1;
        idx[k++] = a + 1;
        idx[k++] = a + this.nx;
        idx[k++] = a + this.nx + 1;
      }
    this.skirt(pos, nor, idx, k, skirt);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const c = document.createElement('canvas');
    c.width = MASK.w;
    c.height = MASK.h;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(mats.texture('ground').image as CanvasImageSource, 0, 0);
    this.mask = x.getImageData(0, 0, MASK.w, MASK.h).data;
    const m = mats.snow(true);
    this.ground(m, mats);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.name = 'terrain';
  }
  /** Rings of ground around the grid: the first one shares the border vertices, the last two sink under the distant landscape. */
  private skirt(pos: Float32Array, nor: Float32Array, idx: Uint32Array, k: number, rings: readonly number[]): void {
    const { nx, nz } = this,
      x1 = B.x0 + (nx - 1) * this.step,
      z1 = B.z0 + (nz - 1) * this.step,
      edge: number[] = [];
    for (let i = 0; i < nx - 1; i++) edge.push(i);
    for (let j = 0; j < nz - 1; j++) edge.push(j * nx + nx - 1);
    for (let i = nx - 1; i > 0; i--) edge.push((nz - 1) * nx + i);
    for (let j = nz - 1; j > 0; j--) edge.push(j * nx);
    const n = edge.length,
      base = nx * nz,
      id = (r: number, i: number): number => (r < 0 ? edge[(i + n) % n] : base + r * n + ((i + n) % n));
    rings.forEach((s, r) => {
      const sink = r === rings.length - 1 ? 1.8 : r === rings.length - 2 ? 0.25 : 0;
      for (let i = 0; i < n; i++) {
        // outward direction: square to the sides, fanning out towards the corners
        const e = edge[i] * 3,
          x = pos[e],
          z = pos[e + 2],
          dx = x - clamp(x, B.x0 + 30, x1 - 30),
          dz = z - clamp(z, B.z0 + 30, z1 - 30),
          l = Math.hypot(dx, dz),
          o = id(r, i) * 3;
        pos[o] = x + (dx / l) * s;
        pos[o + 2] = z + (dz / l) * s;
        pos[o + 1] = this.beyond(pos[o], pos[o + 2]) - sink;
        const a = id(r - 1, i),
          b = id(r - 1, i + 1),
          c = id(r, i),
          d = id(r, i + 1);
        for (const v of [a, b, c, b, d, c]) idx[k++] = v;
      }
    });
    const u = new THREE.Vector3(),
      v = new THREE.Vector3(),
      p = (i: number, o: THREE.Vector3): THREE.Vector3 => o.fromArray(pos, i * 3);
    for (let r = 0; r < rings.length; r++)
      for (let i = 0; i < n; i++) {
        const far = Math.min(r + 1, rings.length - 1);
        p(id(r, i + 1), u).sub(p(id(r, i - 1), v));
        const w = p(id(far, i), new THREE.Vector3()).sub(p(id(r - 1, i), v));
        u.cross(w)
          .normalize()
          .toArray(nor, id(r, i) * 3);
      }
  }

  maskAt(x: number, z: number): [number, number, number] {
    const i = clamp(Math.floor(((x - B.x0) / (B.x1 - B.x0)) * MASK.w), 0, MASK.w - 1),
      j = clamp(Math.floor(((z - B.z0) / (B.z1 - B.z0)) * MASK.h), 0, MASK.h - 1),
      o = (j * MASK.w + i) * 4;
    return [this.mask[o] / 255, this.mask[o + 1] / 255, this.mask[o + 2] / 255];
  }
  /** How far it is from any place on level `y` to the nearest ground above it, 1 = a metre or more: one texel per corner of the grid. */
  shore(y: number): THREE.DataTexture {
    const { nx, nz, h } = this,
      out = new Uint8Array(nx * nz).fill(255),
      N = 2; // a bank further away than two squares is none
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const here = h[j * nx + i] - y;
        if (here >= 0) {
          out[j * nx + i] = 0;
          continue;
        }
        let d = 1;
        for (let b = Math.max(0, j - N); b <= Math.min(nz - 1, j + N); b++)
          for (let a = Math.max(0, i - N); a <= Math.min(nx - 1, i + N); a++) {
            const there = h[b * nx + a] - y;
            if (there > 0) d = Math.min(d, (Math.hypot(a - i, b - j) * this.step * here) / (here - there));
          }
        out[j * nx + i] = Math.round(d * 255);
      }
    const t = new THREE.DataTexture(out, nx, nz, THREE.RedFormat);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    return t;
  }
  /** Exact height of the rendered triangle under (x, z). */
  height(x: number, z: number): number {
    if (edgeDist(x, z) < 0) return this.beyond(x, z);
    const u = clamp((x - B.x0) / this.step, 0, this.nx - 1.001),
      v = clamp((z - B.z0) / this.step, 0, this.nz - 1.001),
      i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j,
      o = j * this.nx + i,
      h = this.h;
    const h00 = h[o],
      h10 = h[o + 1],
      h01 = h[o + this.nx],
      h11 = h[o + this.nx + 1];
    return a + b <= 1 ? h00 + (h10 - h00) * a + (h01 - h00) * b : h11 + (h01 - h11) * (1 - a) + (h10 - h11) * (1 - b);
  }
  /** Normal of the rendered triangle under (x, z): what lies flat on the snow has to follow it. */
  facet(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    const u = (x - B.x0) / this.step,
      v = (z - B.z0) / this.step,
      i = Math.floor(u),
      j = Math.floor(v);
    if (i < 0 || j < 0 || i > this.nx - 2 || j > this.nz - 2) return this.normal(x, z, out);
    const o = j * this.nx + i,
      h = this.h,
      far = u - i + v - j > 1,
      dx = far ? h[o + this.nx + 1] - h[o + this.nx] : h[o + 1] - h[o],
      dz = far ? h[o + this.nx + 1] - h[o + 1] : h[o + this.nx] - h[o];
    return out.set(-dx, this.step, -dz).normalize();
  }
  normal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    const e = 0.35;
    return out.set(this.height(x - e, z) - this.height(x + e, z), 2 * e, this.height(x, z - e) - this.height(x, z + e)).normalize();
  }
  private ground(m: THREE.MeshStandardMaterial, mats: WorldMaterials): void {
    patch(m, 'ground', (s) => {
      Object.assign(s.uniforms, {
        tMask: { value: mats.texture('ground') },
        tFlagC: { value: mats.texture('flag_c') },
        tFlagN: { value: mats.texture('flag_n') },
      });
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <common>',
        '#include <common>\nuniform sampler2D tMask, tFlagC, tFlagN; vec3 gM; float gStone, gBare; vec2 gStraw;',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <map_fragment>',
        `gM = texture2D(tMask, (vWorld.xz - uGlowBox.xy) / uGlowBox.zw).rgb; vec4 fc = texture2D(tFlagC, vWorld.xz * .235); vec3 sn = texture2D(tSnowN, vWorld.xz * .12).xyz; float nz = sn.x + sn.y - 1.0; gStone = smoothstep(.36, .60, gM.r + nz * .55) * smoothstep(${(W.lake.y + 0.03).toFixed(2)}, ${(W.lake.y + 0.2).toFixed(2)}, vWorld.y + nz * .15); gBare = smoothstep(.32, .62, gM.b + nz * .6);
        vec3 snowc = diffuseColor.rgb * mix(1.0, .93, gM.g); vec3 grass = mix(vec3(.21, .135, .05), vec3(.34, .24, .075), clamp(.5 + nz * 2.0, 0.0, 1.0)); vec3 g1 = texture2D(tSnowN, vWorld.xz * .37).xyz, g2 = texture2D(tSnowN, vWorld.zx * 1.7).xyz; float gv = (g1.x + g1.y - 1.0) * 1.6 + (g2.x - .5) * 2.4; grass = mix(grass, vec3(.13, .15, .035), smoothstep(-.1, .55, gv)); grass = mix(grass, vec3(.42, .27, .08), smoothstep(.35, .8, -gv + nz)); grass *= .75 + .5 * g2.y; // dry blades lying crosswise in two layers; the slopes are taken outside of the branch, where they are defined on every card
        vec2 bp = vWorld.xz + (g1.xy - .5) * .12, b1 = vec2(dot(bp, vec2(.83, .56)) * 1.1, dot(bp, vec2(-.56, .83)) * 9.0), b2 = vec2(dot(bp, vec2(-.38, .92)) * 1.2 + .3, dot(bp, vec2(.92, .38)) * 11.0); vec4 bx = vec4(dFdx(b1), dFdx(b2)), by = vec4(dFdy(b1), dFdy(b2)); gStraw = vec2(0.0);
        if (gBare > .01) { vec2 s1 = textureGrad(tSnowN, b1, bx.xy, by.xy).xy - .5, s2 = textureGrad(tSnowN, b2, bx.zw, by.zw).xy - .5; float over = step(.5, g1.y), b = mix(s1.y, s2.y, over); gStraw = mix(vec2(-.56, .83) * s1.y, vec2(.92, .38) * s2.y, over); grass = mix(grass * .62, grass * 1.35 + vec3(.05, .035, .0), smoothstep(-.16, .20, b)); }
        // in the sun two tones of straw run along the path; by night it is dusty and pale, with some snow left between the blades
        { vec4 st = texture2D(tSnowN, vWorld.xz * vec2(.05, .42) + nz * .06); grass = mix(grass * mix(vec3(.55, .60, .75), vec3(1.25, 1.08, .80), smoothstep(-.14, .14, st.x + st.y - 1.0 + gv * .08)), mix(grass * 2.4 + vec3(.035, .03, .03), vec3(.62, .66, .74), .42 * smoothstep(-.02, .28, nz + gv * .22)), 1.0 - uSun); } diffuseColor.rgb = mix(snowc, fc.rgb * vec3(.92, .86, .82), gStone); diffuseColor.rgb = mix(diffuseColor.rgb, grass, gBare);`,
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .62, gStone); roughnessFactor = mix(roughnessFactor, .95, gBare);',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>\n{ vec3 wn = inverseTransformDirection(normal, viewMatrix); vec3 a = texture2D(tSnowN, vWorld.xz * .11).xyz * 2.0 - 1.0, b = texture2D(tSnowN, vWorld.xz * .53 + .3).xyz * 2.0 - 1.0; vec3 f = texture2D(tFlagN, vWorld.xz * .235).xyz * 2.0 - 1.0; vec2 t = mix((a.xy * .55 + b.xy * .30) * (1.0 - .4 * gM.g), vec2(f.x, -f.y) * .95, gStone); t = mix(t, t * .4 + gStraw * 1.5, gBare); wn = normalize(wn + vec3(t.x, 0.0, t.y)); normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); }`,
      );
    });
  }
}
