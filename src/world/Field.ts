import { CONFIG } from '../config';
import { Nav } from './Physics';
import type { P2 } from './Terrain';

const B = CONFIG.world.bounds;

/**
 * How far it is to one place from everywhere on the walk grid, at the prices of Nav.search. Worked out once, from the goal outwards, a
 * few cells per frame; from then on the way from anywhere is a walk downhill, and nobody who strays has to be searched for again.
 */
export class Field {
  /** Price of the way from each cell: Infinity where nothing is known yet, below 0 where something stands. */
  readonly far: Float32Array;
  /** Everything that costs less than this is final. */
  edge = 0;
  // a heap in two plain lists: nothing for the garbage collector while it grows and shrinks
  private keys = new Float32Array(4096);
  private ids = new Int32Array(4096);
  private n = 0;
  /** `around`: circles that are in the way although the grid knows nothing about them, as in Nav.path. */
  constructor(
    readonly nav: Nav,
    readonly goal: P2,
    around: readonly [number, number, number][] = [],
  ) {
    this.far = new Float32Array(nav.nx * nav.nz).fill(Infinity);
    const wide = 0.34;
    for (const [x, z, r] of around)
      for (let dz = -r - wide; dz <= r + wide; dz += nav.cell / 2)
        for (let dx = -r - wide; dx <= r + wide; dx += nav.cell / 2) {
          const i = nav.id(x + dx, z + dz);
          if (i >= 0 && Math.hypot(dx, dz) <= r + wide) this.far[i] = -1;
        }
    const g = nav.nearest(goal[0], goal[1], 4),
      i = g ? nav.id(g[0], g[1]) : -1;
    if (i < 0) return;
    this.far[i] = 0;
    this.push(0, i);
  }
  get ready(): boolean {
    return !this.n;
  }
  /** Goes on for at most `most` cells and about `ms` milliseconds; returns how many cells it was. */
  work(most: number, ms: number): number {
    const { nav, far } = this,
      { nx, nz, cost } = nav,
      from = performance.now();
    let done = 0;
    while (this.n && done < most) {
      if (++done % 16 === 0 && performance.now() - from > ms) break;
      const d = this.keys[0],
        c = this.pop();
      this.edge = d;
      if (d > far[c]) continue; // a cheaper way was found in the meantime
      const ci = c % nx,
        cj = (c - ci) / nx;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const i = ci + di,
            j = cj + dj;
          if ((!di && !dj) || i < 0 || j < 0 || i >= nx || j >= nz) continue;
          const o = j * nx + i,
            v = Math.fround(d + (di && dj ? 1.414 : 1) * cost[c]);
          if (v >= far[o] || !nav.open(o) || (di && dj && (!nav.open(cj * nx + i) || !nav.open(j * nx + ci)))) continue;
          far[o] = v;
          this.push(v, o);
        }
    }
    if (!this.n) {
      this.edge = Infinity;
      this.keys = new Float32Array(0);
      this.ids = new Int32Array(0);
    }
    return done;
  }
  private push(d: number, i: number): void {
    if (this.n === this.ids.length) {
      const k = new Float32Array(this.n * 2),
        o = new Int32Array(this.n * 2);
      k.set(this.keys);
      o.set(this.ids);
      this.keys = k;
      this.ids = o;
    }
    const K = this.keys,
      I = this.ids;
    let k = this.n++;
    while (k) {
      const p = (k - 1) >> 1;
      if (K[p] <= d) break;
      K[k] = K[p];
      I[k] = I[p];
      k = p;
    }
    K[k] = d;
    I[k] = i;
  }
  private pop(): number {
    const K = this.keys,
      I = this.ids,
      top = I[0],
      n = --this.n,
      d = K[n],
      i = I[n];
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= n) break;
      if (c + 1 < n && K[c + 1] < K[c]) c++;
      if (d <= K[c]) break;
      K[k] = K[c];
      I[k] = I[c];
      k = c;
    }
    K[k] = d;
    I[k] = i;
    return top;
  }
  private known(c: number): boolean {
    return this.far[c] >= 0 && this.far[c] <= this.edge && this.far[c] < Infinity;
  }
  /** The cell from which somebody at (x, z) sets out, -1 if no way is known: up on a chair or close to a wall it is the next free one. */
  cellAt(x: number, z: number): number {
    const { nav } = this,
      here = nav.id(x, z);
    if (here < 0) return -1;
    if (this.known(here)) return here;
    const zone = Nav.zone(x, z);
    let best = -1,
      bd = Infinity;
    for (let dj = -5; dj <= 5; dj++)
      for (let di = -5; di <= 5; di++) {
        const px = x + di * nav.cell,
          pz = z + dj * nav.cell,
          c = nav.id(px, pz),
          d = di * di + dj * dj;
        if (c < 0 || d >= bd || !this.known(c) || Nav.zone(px, pz) !== zone) continue;
        bd = d;
        best = c;
      }
    return best;
  }
  /** The next cell on the way from `c`, or `c` itself at the goal. */
  next(c: number): number {
    const { nav, far } = this,
      { nx, nz, cost } = nav,
      ci = c % nx,
      cj = (c - ci) / nx;
    if (far[c] === 0) return c;
    let best = c,
      bd = Infinity;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        const i = ci + di,
          j = cj + dj;
        if ((!di && !dj) || i < 0 || j < 0 || i >= nx || j >= nz) continue;
        const o = j * nx + i;
        if (!(far[o] >= 0 && far[o] < far[c]) || (di && dj && (!nav.open(cj * nx + i) || !nav.open(j * nx + ci)))) continue;
        const v = far[o] + (di && dj ? 1.414 : 1) * cost[o];
        if (v < bd) {
          bd = v;
          best = o;
        }
      }
    return best;
  }
}

const CELLS = 40;
/** The next few metres of the way, pulled tight like a string; the same lists are used again and again. */
export class Way {
  readonly x = new Float32Array(CELLS + 2);
  readonly z = new Float32Array(CELLS + 2);
  /** Metres from the beginning to each corner. */
  readonly s = new Float32Array(CELLS + 2);
  n = 0;
  /** It leads all the way to the goal. */
  whole = false;
  private cells = new Int32Array(CELLS);
  get length(): number {
    return this.n ? this.s[this.n - 1] : 0;
  }
  /** Up to this corner nobody asks the grid whether he may stand where he does. */
  private start = 1;
  /**
   * Walks downhill in `f` from (x, z) for at least `reach` metres. False if no way is known from there. `via`: where the grid begins to
   * know the way, if that is not where he stands. `free`: whether he gets straight to a point from there: half a
   * metre is too coarse to tell when he stands with a shoulder at a post.
   */
  trace(f: Field, x: number, z: number, reach: number, via: P2 = [x, z], free?: (x: number, z: number) => boolean): boolean {
    const { nav } = f,
      C = this.cells;
    let c = f.cellAt(via[0], via[1]),
      m = 0;
    this.n = 0;
    this.whole = false;
    if (c < 0) return false;
    C[m++] = c;
    while (m < CELLS) {
      const o = f.next(c);
      if (o === c) break;
      C[m++] = c = o;
    }
    const done = f.far[c] === 0,
      px = (i: number): number => B.x0 + ((C[i] % nav.nx) + 0.5) * nav.cell,
      pz = (i: number): number => B.z0 + (Math.floor(C[i] / nav.nx) + 0.5) * nav.cell;
    this.add(x, z);
    if (via[0] !== x || via[1] !== z) this.add(via[0], via[1]);
    this.start = this.n;
    const ask = this.start === 1 ? free : undefined;
    for (let i = 0; i < m && this.length < reach;) {
      let b = m - 1;
      while (b > i && !this.clear(f, px(b), pz(b), 0.2)) b--;
      // through a door and between two trunks it is a tight fit
      if (b < i + 3) for (b = m - 1; b > i && !this.clear(f, px(b), pz(b), 0);) b--;
      if (ask && !i) while (b > 0 && !ask(px(b), pz(b))) b--;
      this.add(px(b), pz(b));
      i = b + 1;
      this.whole = done && i >= m;
    }
    return true;
  }
  private add(x: number, z: number): void {
    const n = this.n++;
    this.x[n] = x;
    this.z[n] = z;
    this.s[n] = n ? this.s[n - 1] + Math.hypot(x - this.x[n - 1], z - this.z[n - 1]) : 0;
  }
  /** Nothing in between the last corner and (x, z), nor `air` metres to both sides: nobody wants to be led along with a shoulder at the wall. */
  private clear(f: Field, x: number, z: number, air: number): boolean {
    const a = this.x[this.n - 1],
      b = this.z[this.n - 1],
      l = Math.hypot(x - a, z - b),
      n = Math.ceil(l / 0.25),
      sx = (-(z - b) / l) * air,
      sz = ((x - a) / l) * air;
    // whoever starts beside the grid, on a chair or close to a wall, first has to get onto it
    let beside = this.n === this.start && this.shut(f, a, b);
    for (let i = 1; i < n; i++) {
      const px = a + ((x - a) * i) / n,
        pz = b + ((z - b) * i) / n;
      if (beside && i <= 2 && this.shut(f, px, pz)) continue;
      beside = false;
      if (this.shut(f, px, pz) || (air && (this.shut(f, px + sx, pz + sz) || this.shut(f, px - sx, pz - sz)))) return false;
    }
    return true;
  }
  private shut(f: Field, x: number, z: number): boolean {
    const c = f.nav.id(x, z);
    return c < 0 || !f.nav.open(c) || f.far[c] < 0;
  }
  /** Metres to the corner behind which it leads in quite another direction than at its beginning. */
  get straight(): number {
    const { x, z, s } = this;
    let a = 1;
    while (a < this.n - 1 && s[a] < 0.5) a++;
    for (let i = a + 1; i < this.n; i++) {
      const l = (s[a] - s[a - 1]) * (s[i] - s[i - 1]);
      if ((x[a] - x[a - 1]) * (x[i] - x[i - 1]) + (z[a] - z[a - 1]) * (z[i] - z[i - 1]) < 0.4 * l) return s[i - 1];
    }
    return this.length;
  }
  /** The point after `s` metres, and where the way goes there; corners are taken in a bend. */
  at(s: number, o: { x: number; z: number; dx: number; dz: number }): void {
    const ax = this.on(this.x, s - 0.3),
      az = this.on(this.z, s - 0.3),
      bx = this.on(this.x, s + 0.3) - ax,
      bz = this.on(this.z, s + 0.3) - az,
      l = Math.hypot(bx, bz) || 1;
    o.x = this.on(this.x, s);
    o.z = this.on(this.z, s);
    o.dx = bx / l;
    o.dz = bz / l;
  }
  private on(v: Float32Array, s: number): number {
    let i = 1;
    while (i < this.n - 1 && this.s[i] < s) i++;
    if (this.n < 2) return v[0];
    const l = this.s[i] - this.s[i - 1],
      k = l > 0 ? Math.min(1, Math.max(0, (s - this.s[i - 1]) / l)) : 0;
    return v[i - 1] + (v[i] - v[i - 1]) * k;
  }
  /** How far along the way the point (x, z) lies; `off` is its distance from it. */
  along(x: number, z: number): number {
    let best = 0;
    this.off = Infinity;
    for (let i = 1; i < this.n; i++) {
      const ax = this.x[i - 1],
        az = this.z[i - 1],
        dx = this.x[i] - ax,
        dz = this.z[i] - az,
        l = this.s[i] - this.s[i - 1],
        k = l > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (l * l))) : 0,
        d = Math.hypot(x - ax - dx * k, z - az - dz * k);
      if (d >= this.off) continue;
      this.off = d;
      best = this.s[i - 1] + k * l;
    }
    return best;
  }
  off = 0;
}
