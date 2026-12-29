import { smooth } from '../core/util';

type P = { x: number; z: number };
const CELL = 0.25,
  /** Cells along one side, and how much further that reaches behind the hero, where they come from, than ahead of him. */
  N = 56,
  BACK = 2.75,
  FAR = 1e9,
  AROUND = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.414],
    [1, -1, 1.414],
    [-1, 1, 1.414],
    [-1, -1, 1.414],
  ];

/**
 * The ways to the places around the hero in the ending. There is no time to push past anybody, so they are worked out once, for all of
 * the ground close by: round him, round the places of the others, and not through the picture that the lens behind him takes of him.
 */
export class Approach {
  /** What a metre costs on top, for each place, and what is left of the way from everywhere. */
  private toll: Float32Array[] = [];
  private left: Float32Array[] = [];
  private x0: number;
  private z0: number;
  /** `p`, `yaw`: where he sits and looks; `lens`: metres to his left and behind him from where he is seen; `man`: the snowman's place. */
  constructor(
    p: P,
    yaw: number,
    private at: readonly P[],
    lens: readonly [number, number],
    man: P | undefined,
    free: (x: number, z: number) => boolean,
  ) {
    const s = Math.sin(yaw),
      c = Math.cos(yaw),
      base = new Float32Array(N * N);
    this.x0 = p.x - s * BACK - (N * CELL) / 2;
    this.z0 = p.z - c * BACK - (N * CELL) / 2;
    /** Adds what `f` says to the cells around `o`. */
    const near = (t: Float32Array, o: P, r: number, f: (x: number, z: number) => number): void => {
        const m = Math.ceil(r / CELL),
          i = Math.floor((o.x - this.x0) / CELL),
          j = Math.floor((o.z - this.z0) / CELL);
        for (let v = Math.max(0, j - m); v <= Math.min(N - 1, j + m); v++)
          for (let u = Math.max(0, i - m); u <= Math.min(N - 1, i + m); u++) t[v * N + u] += f(this.x(u), this.z(v * N));
      },
      /** Somebody sits there: all the length of him. */
      body = (t: Float32Array, o: P): void =>
        near(t, o, 1.1, (x, z) => {
          const d = Math.min(Math.hypot(o.x + s * 0.36 - x, o.z + c * 0.36 - z), Math.hypot(o.x - s * 0.14 - x, o.z - c * 0.14 - z));
          return 10 * smooth(0.72, 0.35, d);
        });
    for (let i = 0; i < N * N; i++) {
      const x = this.x(i),
        z = this.z(i),
        back = -(x - p.x) * s - (z - p.z) * c;
      if (!free(x, z)) base[i] = FAR;
      else if (back > 0.35 && back < lens[1] + 0.3) {
        const side = (x - p.x) * c - (z - p.z) * s - (lens[0] * back) / lens[1];
        if (Math.abs(side) < 0.5 + 0.35 * smooth(1.2, 0, lens[1] - back)) base[i] = 8;
      }
    }
    body(base, p);
    if (man) near(base, man, 1.5, (x, z) => 10 * smooth(1.45, 0.9, Math.hypot(man.x - x, man.z - z)));
    for (const o of at) {
      const t = base.slice();
      for (const q of at) if (q !== o) body(t, q);
      // not from the front: whoever turns round right beside him pushes him
      near(t, o, 1.2, (x, z) => {
        const ahead = (x - o.x) * s + (z - o.z) * c;
        return ahead > 0.2 && ahead < 1.1 && Math.abs((x - o.x) * c - (z - o.z) * s) < 0.4 ? 6 : 0;
      });
      this.toll.push(t);
      this.left.push(this.spread(t, this.id(o.x, o.z)));
    }
  }
  private x(i: number): number {
    return this.x0 + ((i % N) + 0.5) * CELL;
  }
  private z(i: number): number {
    return this.z0 + (Math.floor(i / N) + 0.5) * CELL;
  }
  private id(x: number, z: number): number {
    const i = Math.floor((x - this.x0) / CELL),
      j = Math.floor((z - this.z0) / CELL);
    return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
  }
  private each(i: number, f: (n: number) => void): void {
    for (const [u, v] of AROUND) {
      const a = (i % N) + u,
        b = Math.floor(i / N) + v;
      if (a >= 0 && b >= 0 && a < N && b < N) f(b * N + a);
    }
  }
  /** Metres and tolls from everywhere to cell `g`: in rings of equal cost, a quarter of a metre at a time. */
  private spread(toll: Float32Array, g: number): Float32Array {
    const F = new Float32Array(N * N).fill(FAR),
      rings: number[][] = [[g]];
    F[g] = 0;
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      if (!ring) continue;
      // it grows while it is walked through
      for (let q = 0; q < ring.length; q++) {
        const i = ring[q],
          f = F[i],
          a = i % N,
          b = (i - a) / N;
        if (Math.floor(f / CELL) !== r) continue;
        for (let k = 0; k < 8; k++) {
          const u = a + AROUND[k][0],
            w = b + AROUND[k][1],
            n = w * N + u;
          if (u < 0 || w < 0 || u >= N || w >= N || toll[n] >= FAR) continue;
          const v = f + AROUND[k][2] * CELL * (1 + toll[n]);
          if (v >= F[n] - 1e-4) continue;
          F[n] = v;
          (rings[Math.floor(v / CELL)] ??= []).push(n);
        }
      }
    }
    return F;
  }
  /** The cell somebody is in, or next to when he stands close to a wall; -1 when he is further away or shut in. */
  private cell(k: number, x: number, z: number): number {
    const i = this.id(x, z),
      F = this.left[k];
    if (i < 0 || F[i] < FAR) return i;
    let best = -1,
      least = FAR;
    this.each(i, (n) => {
      // the nearest rather than the best: that one may lie on the other side of what he stands against
      const d = F[n] + 4 * Math.hypot(this.x(n) - x, this.z(n) - z);
      if (d >= least) return;
      least = d;
      best = n;
    });
    return best;
  }
  /** What is left of the way to place `k`, tolls included; undefined from where it is not known. */
  rest(k: number, p: P): number | undefined {
    const i = this.cell(k, p.x, p.z);
    return i < 0 ? undefined : this.left[k][i];
  }
  private straight(k: number, p: P, x: number, z: number): number {
    const d = Math.hypot(x - p.x, z - p.z),
      n = Math.ceil(d / 0.15);
    let v = d;
    for (let i = 1; i <= n; i++) {
      const c = this.id(p.x + ((x - p.x) * i) / n, p.z + ((z - p.z) * i) / n);
      v += c < 0 ? FAR : (this.toll[k][c] * d) / n;
    }
    return v;
  }
  /** Where to go next on the way to place `k`: as far ahead as nothing is in between. False where the way is not known. */
  aim(k: number, p: P, o: P): boolean {
    let i = this.cell(k, p.x, p.z);
    if (i < 0) return false;
    const F = this.left[k],
      all = F[i],
      to = this.at[k];
    o.x = to.x;
    o.z = to.z;
    if (all < 0.6 || this.straight(k, p, to.x, to.z) <= all + 0.2) return true;
    if (i !== this.id(p.x, p.z)) {
      // clear of the wall first
      o.x = this.x(i);
      o.z = this.z(i);
      return true;
    }
    for (let n = 0; n < 9; n++) {
      let next = i;
      this.each(i, (c) => {
        if (F[c] < F[next]) next = c;
      });
      if (next === i) break;
      i = next;
      // the first steps are taken in any case
      if (n > 1 && this.straight(k, p, this.x(i), this.z(i)) > all - F[i] + 0.12) break;
      o.x = this.x(i);
      o.z = this.z(i);
    }
    return true;
  }
}
