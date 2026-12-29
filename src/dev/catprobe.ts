/**
 * Dev and test only: skins the cat on the CPU and measures how well its surface survives a pose.
 * Only skin that somebody could see counts: folds hidden under a lying cat are allowed to be ugly.
 */
import * as THREE from 'three';

type Part = 'trunk' | 'head' | 'fL' | 'fR' | 'hL' | 'hR' | 'tail';
export type PawName = 'fL' | 'fR' | 'hL' | 'hR';
const PAWS: PawName[] = ['fL', 'fR', 'hL', 'hR'];
const partOf = (bone: string): Part =>
  /^(head|ear)/.test(bone)
    ? 'head'
    : /^tail/.test(bone)
      ? 'tail'
      : /^[fh](Up|Lo|Paw)[LR]$/.test(bone)
        ? (`${bone[0]}${bone.at(-1)}` as Part)
        : 'trunk';
/** Directions people see the cat from: all around, level and from above. */
const EYES = [
  ...[0, 45, 90, 135, 180, 225, 270, 315].map((a) => [Math.sin((a * Math.PI) / 180), 0.22, Math.cos((a * Math.PI) / 180)]),
  ...[20, 110, 200, 290].map((a) => [Math.sin((a * Math.PI) / 180), 0.9, Math.cos((a * Math.PI) / 180)]),
  [0.01, 1, 0],
];
const RES = 150;

export interface Report {
  /** Over the visible skin: share pressed to under 1/4 of its area, share pulled to more than 2.5 times, worst edge stretch (99.8 %). */
  crushed: number;
  torn: number;
  stretch: number;
  /** Share of all visible pixels that show the inside of the skin: the sure sign of a collapsed joint. */
  flipped: number;
  /** Volume against rest. */
  volume: number;
  /** Deepest point under the floor in metres, the bone it hangs on, and the share of skin more than 1 cm under. */
  floor: number;
  under: string;
  sunk: number;
  /** Share of each paw, and of the skull, that is buried in the trunk; share of a paw inside another leg. */
  buried: Record<PawName | 'head', number>;
  crossed: number;
  /** Share of each paw that can be seen from somewhere. */
  seen: Record<PawName, number>;
  /** Lowest point of each paw. */
  sole: Record<PawName, number>;
}

export class Probe {
  readonly n: number;
  readonly p: Float32Array;
  /** Per triangle: area against rest, and whether it was seen in the last measure(): 1 from outside, 2 from inside. */
  readonly ratio: Float32Array;
  readonly lit: Uint8Array;
  readonly index: ArrayLike<number>;
  readonly bone: string[] = [];
  private rest: Float32Array;
  private si: Uint8Array;
  private sw: Float32Array;
  private area: Float32Array;
  private vol = 1;
  private part: Part[];
  private tris: Record<Part, number[]> = { trunk: [], head: [], fL: [], fR: [], hL: [], hR: [], tail: [] };
  private paws: Record<PawName, number[]> = { fL: [], fR: [], hL: [], hR: [] };
  private skull: number[] = [];
  private depth = new Float32Array(RES * RES);
  private owner = new Int32Array(RES * RES);

  constructor(
    readonly mesh: THREE.SkinnedMesh,
    readonly root: THREE.Object3D,
  ) {
    const g = mesh.geometry,
      pos = g.getAttribute('position'),
      j = g.getAttribute('skinIndex'),
      w = g.getAttribute('skinWeight'),
      n = (this.n = pos.count);
    this.p = new Float32Array(n * 3);
    this.rest = new Float32Array(n * 3);
    this.si = new Uint8Array(n * 4);
    this.sw = new Float32Array(n * 4);
    this.index = g.index!.array;
    const names = mesh.skeleton.bones.map((b) => b.name);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) this.rest[i * 3 + k] = pos.getComponent(i, k);
      let top = 0;
      for (let k = 0; k < 4; k++) {
        this.si[i * 4 + k] = j.getComponent(i, k);
        this.sw[i * 4 + k] = w.getComponent(i, k);
        if (this.sw[i * 4 + k] > this.sw[i * 4 + top]) top = k;
      }
      this.bone.push(names[this.si[i * 4 + top]]);
    }
    this.part = this.bone.map(partOf);
    const T = this.index.length / 3;
    this.area = new Float32Array(T);
    this.ratio = new Float32Array(T);
    this.lit = new Uint8Array(T);
    for (let t = 0; t < T; t++) {
      const [a, b, c] = this.tri(t);
      this.area[t] = this.triArea(this.rest, a, b, c);
      // a triangle counts for a part only if all of it belongs there, so the seams between parts stay open
      if (this.part[a] === this.part[b] && this.part[b] === this.part[c]) this.tris[this.part[a]].push(t * 3);
    }
    this.vol = this.volumeOf(this.rest);
    for (let i = 0; i < n; i++) {
      const m = /^([fh])Paw([LR])$/.exec(this.bone[i]);
      if (m) this.paws[`${m[1]}${m[2]}` as PawName].push(i);
      if (this.bone[i] === 'head' && this.rest[i * 3 + 2] > 0.36) this.skull.push(i);
    }
  }
  private tri(t: number): [number, number, number] {
    return [this.index[t * 3], this.index[t * 3 + 1], this.index[t * 3 + 2]];
  }
  /** Linear blend skinning with the skeleton as it stands; results are in the space of `root`'s parent. */
  skin(): Float32Array {
    this.root.updateMatrixWorld(true);
    this.mesh.skeleton.update();
    const M = this.mesh.skeleton.boneMatrices!,
      { rest: r, p, si, sw } = this;
    for (let i = 0; i < this.n; i++) {
      const x = r[i * 3],
        y = r[i * 3 + 1],
        z = r[i * 3 + 2];
      let a = 0,
        b = 0,
        c = 0;
      for (let k = i * 4; k < i * 4 + 4; k++) {
        const w = sw[k],
          o = si[k] * 16;
        if (!w) continue;
        a += w * (M[o] * x + M[o + 4] * y + M[o + 8] * z + M[o + 12]);
        b += w * (M[o + 1] * x + M[o + 5] * y + M[o + 9] * z + M[o + 13]);
        c += w * (M[o + 2] * x + M[o + 6] * y + M[o + 10] * z + M[o + 14]);
      }
      p[i * 3] = a;
      p[i * 3 + 1] = b;
      p[i * 3 + 2] = c;
    }
    return p;
  }
  private dist(p: Float32Array, a: number, b: number): number {
    return Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
  }
  private triArea(p: Float32Array, a: number, b: number, c: number): number {
    const ux = p[b * 3] - p[a * 3],
      uy = p[b * 3 + 1] - p[a * 3 + 1],
      uz = p[b * 3 + 2] - p[a * 3 + 2],
      vx = p[c * 3] - p[a * 3],
      vy = p[c * 3 + 1] - p[a * 3 + 1],
      vz = p[c * 3 + 2] - p[a * 3 + 2];
    return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  private volumeOf(p: Float32Array): number {
    let v = 0;
    for (let t = 0; t < this.index.length; t += 3) {
      const a = this.index[t] * 3,
        b = this.index[t + 1] * 3,
        c = this.index[t + 2] * 3;
      v +=
        p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) +
        p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) +
        p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    return v / 6;
  }
  /** Draws the cat from every side into a small depth buffer; returns [pixels, pixels showing the inside]. */
  private look(y0: number): [number, number] {
    const p = this.p,
      T = this.index.length / 3,
      m = [0, 0, 0];
    for (let i = 0; i < this.n; i++) for (let k = 0; k < 3; k++) m[k] += p[i * 3 + k] / this.n;
    this.lit.fill(0);
    let all = 0,
      bad = 0;
    const X = new Float32Array(this.n),
      Y = new Float32Array(this.n),
      Z = new Float32Array(this.n),
      f = new THREE.Vector3(),
      r = new THREE.Vector3(),
      u = new THREE.Vector3();
    for (const e of EYES) {
      f.set(e[0], e[1], e[2]).normalize();
      r.set(f.z, 0, -f.x).normalize();
      u.crossVectors(f, r);
      const s = RES / 1.6;
      for (let i = 0; i < this.n; i++) {
        const x = p[i * 3] - m[0],
          y = p[i * 3 + 1] - m[1],
          z = p[i * 3 + 2] - m[2];
        X[i] = RES / 2 + s * (r.x * x + r.y * y + r.z * z);
        Y[i] = RES / 2 - s * (u.x * x + u.y * y + u.z * z);
        Z[i] = f.x * x + f.y * y + f.z * z;
      }
      this.depth.fill(-1e9);
      this.owner.fill(-1);
      for (let t = 0; t < T; t++) {
        const [a, b, c] = this.tri(t);
        if (p[a * 3 + 1] < y0 && p[b * 3 + 1] < y0 && p[c * 3 + 1] < y0) continue;
        const A = (X[b] - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (Y[b] - Y[a]);
        if (Math.abs(A) < 1e-9) continue;
        const x0 = Math.max(0, Math.ceil(Math.min(X[a], X[b], X[c]) - 0.5)),
          x1 = Math.min(RES - 1, Math.floor(Math.max(X[a], X[b], X[c]) - 0.5)),
          ya = Math.max(0, Math.ceil(Math.min(Y[a], Y[b], Y[c]) - 0.5)),
          yb = Math.min(RES - 1, Math.floor(Math.max(Y[a], Y[b], Y[c]) - 0.5));
        for (let y = ya; y <= yb; y++)
          for (let x = x0; x <= x1; x++) {
            const w1 = ((x + 0.5 - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (y + 0.5 - Y[a])) / A,
              w2 = ((X[b] - X[a]) * (y + 0.5 - Y[a]) - (x + 0.5 - X[a]) * (Y[b] - Y[a])) / A;
            if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
            const d = Z[a] + (Z[b] - Z[a]) * w1 + (Z[c] - Z[a]) * w2,
              q = y * RES + x;
            if (d <= this.depth[q]) continue;
            // points under the floor are hidden by it
            const h = (1 - w1 - w2) * p[a * 3 + 1] + w1 * p[b * 3 + 1] + w2 * p[c * 3 + 1];
            if (h < y0) continue;
            this.depth[q] = d;
            this.owner[q] = A < 0 ? t : t + T;
          }
      }
      for (const o of this.owner)
        if (o >= 0) {
          all++;
          if (o >= T) bad++;
          this.lit[o % T] = Math.max(this.lit[o % T], o >= T ? 2 : 1);
        }
    }
    return [all, bad];
  }
  /** How often a surface wraps around a point: near 1 inside, near 0 outside, also for surfaces with holes. */
  private winding(x: number, y: number, z: number, tris: number[]): number {
    const p = this.p;
    let s = 0;
    for (const t of tris) {
      const a = this.index[t] * 3,
        b = this.index[t + 1] * 3,
        c = this.index[t + 2] * 3,
        ax = p[a] - x,
        ay = p[a + 1] - y,
        az = p[a + 2] - z,
        bx = p[b] - x,
        by = p[b + 1] - y,
        bz = p[b + 2] - z,
        cx = p[c] - x,
        cy = p[c + 1] - y,
        cz = p[c + 2] - z,
        la = Math.sqrt(ax * ax + ay * ay + az * az),
        lb = Math.sqrt(bx * bx + by * by + bz * bz),
        lc = Math.sqrt(cx * cx + cy * cy + cz * cz),
        det = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
      s += Math.atan2(
        det,
        la * lb * lc + (ax * bx + ay * by + az * bz) * lc + (bx * cx + by * cy + bz * cz) * la + (cx * ax + cy * ay + cz * az) * lb,
      );
    }
    return s / (2 * Math.PI);
  }
  private inside(points: number[], tris: number[], want: number): number {
    const step = Math.max(1, Math.floor(points.length / want));
    let hit = 0,
      all = 0;
    for (let i = 0; i < points.length; i += step) {
      const v = points[i] * 3;
      all++;
      if (this.winding(this.p[v], this.p[v + 1], this.p[v + 2], tris) > 0.6) hit++;
    }
    return all ? hit / all : 0;
  }
  /** Measures the pose last skinned. */
  measure(y0 = 0): Report {
    const p = this.p,
      T = this.area.length,
      [all, bad] = this.look(y0),
      edge: number[] = [];
    let crushed = 0,
      torn = 0,
      lit = 0,
      floor = Infinity,
      under = '',
      sunk = 0,
      total = 0;
    for (let t = 0; t < T; t++) {
      const [a, b, c] = this.tri(t),
        k = (this.ratio[t] = this.triArea(p, a, b, c) / Math.max(1e-9, this.area[t]));
      total += this.area[t];
      if (Math.max(p[a * 3 + 1], p[b * 3 + 1], p[c * 3 + 1]) < y0 - 0.01) sunk += this.area[t];
      if (!this.lit[t]) continue;
      lit += this.area[t];
      if (k < 0.25) crushed += this.area[t];
      if (k > 2.5) torn += this.area[t];
      for (const [u, v] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const l = this.dist(this.rest, u, v);
        if (l > 0.004) edge.push(this.dist(p, u, v) / l);
      }
    }
    edge.sort((a, b) => a - b);
    for (let i = 0; i < this.n; i++)
      if (p[i * 3 + 1] < floor) {
        floor = p[i * 3 + 1];
        under = this.bone[i];
      }
    const sole = {} as Report['sole'],
      seen = {} as Report['seen'],
      buried = { head: this.inside(this.skull, this.tris.trunk, 50) } as Report['buried'];
    let crossed = 0;
    for (const l of PAWS) {
      sole[l] = Math.min(...this.paws[l].map((i) => p[i * 3 + 1])) - y0;
      buried[l] = this.inside(this.paws[l], this.tris.trunk, 40);
      for (const o of PAWS) if (o !== l) crossed = Math.max(crossed, this.inside(this.paws[l], this.tris[o], 40));
      let a = 0,
        s = 0;
      for (let t = 0; t < T; t++)
        if (this.part[this.index[t * 3]] === l && /Paw/.test(this.bone[this.index[t * 3]])) {
          a += this.area[t];
          if (this.lit[t]) s += this.area[t];
        }
      seen[l] = s / a;
    }
    return {
      crushed: crushed / lit,
      torn: torn / lit,
      stretch: edge[Math.floor(edge.length * 0.998)] ?? 1,
      flipped: bad / Math.max(1, all),
      volume: this.volumeOf(p) / this.vol,
      floor: floor - y0,
      under,
      sunk: sunk / total,
      buried,
      crossed,
      seen,
      sole,
    };
  }
}
/** One line of numbers for logs. */
export const line = (r: Report): string => {
  const f = (x: number): string => x.toFixed(3);
  return [
    `crushed ${f(r.crushed)} torn ${f(r.torn)} stretch ${r.stretch.toFixed(2)} flipped ${r.flipped.toFixed(4)} vol ${r.volume.toFixed(2)}`,
    `floor ${f(r.floor)} ${r.under} sunk ${f(r.sunk)}`,
    `buried ${PAWS.map((l) => r.buried[l].toFixed(2)).join('/')} head ${r.buried.head.toFixed(2)} crossed ${r.crossed.toFixed(2)}`,
    `seen ${PAWS.map((l) => r.seen[l].toFixed(2)).join('/')} soles ${PAWS.map((l) => f(r.sole[l])).join('/')}`,
  ].join(' | ');
};
