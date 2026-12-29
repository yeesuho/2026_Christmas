import { CONFIG } from '../config';
import { clamp } from '../core/util';

/** Where people can walk in the two rooms. Metres, seen from above; the visitor stands at (0, 0) and +Z is behind him. No three.js here. */
export type P2 = [number, number];
interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
const M = CONFIG.museum,
  R = M.room,
  HALL: Rect = { x0: -R.x, z0: R.front, x1: R.x, z1: R.back },
  NEXT: Rect = { x0: R.x + 0.45, z0: 0, x1: R.nextX, z1: R.back },
  /** The passage reaches into both rooms, so its clearance hands over smoothly to theirs. */
  DOOR: Rect = { x0: R.x - 1.4, z0: R.doorZ[0] + 0.02, x1: R.x + 1.85, z1: R.doorZ[1] - 0.02 },
  BENCH: Rect = { x0: M.bench.x - 0.95, z0: M.bench.z - 0.26, x1: M.bench.x + 0.95, z1: M.bench.z + 0.26 },
  /** The whole view of the card, on the widest screens too. */
  STAGE: Rect = { x0: -4.3, z0: R.front, x1: 4.3, z1: 0.6 },
  OWN = 2.2;

const inside = (r: Rect, x: number, z: number): number => Math.min(x - r.x0, r.x1 - x, z - r.z0, r.z1 - z);
const outside = (r: Rect, x: number, z: number): number => {
  const d = inside(r, x, z);
  return d > 0 ? -d : Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.z0 - z, 0, z - r.z1));
};
/** Distance to the space that belongs to the visitor and the card; negative inside it. */
export const quiet = (x: number, z: number): number => Math.min(outside(STAGE, x, z), Math.hypot(x, z) - OWN);
/** Distance to the nearest wall or to the bench; negative behind them. */
export const solid = (x: number, z: number): number =>
  Math.min(Math.max(inside(HALL, x, z), inside(NEXT, x, z), inside(DOOR, x, z)), outside(BENCH, x, z));
/** Room left for a person's middle: walls count from the shoulder, the quiet zone from the line itself. */
export const clearance = (x: number, z: number): number => Math.min(solid(x, z), quiet(x, z) + 0.3);

/** Somebody who stands in the way, and what he is looking at. */
export interface Standing {
  x: number;
  z: number;
  look?: P2;
}
/** Nobody's middle comes closer to a wall than this. */
export const WALL = 0.36;
const CELL = 0.25,
  NX = Math.round((R.nextX + R.x) / CELL),
  NZ = Math.round((R.back - R.front) / CELL),
  N = NX * NZ,
  cx = (i: number): number => -R.x + ((i % NX) + 0.5) * CELL,
  cz = (i: number): number => R.front + (Math.floor(i / NX) + 0.5) * CELL,
  cell = (x: number, z: number): number =>
    clamp(Math.floor((z - R.front) / CELL), 0, NZ - 1) * NX + clamp(Math.floor((x + R.x) / CELL), 0, NX - 1);
/** Fixed cost of each cell: 0 = closed, 1 = open floor, more along the walls. */
const base = new Float32Array(N).map((_, i) => {
  const c = clearance(cx(i), cz(i));
  return c < WALL + 0.06 ? 0 : 1 + 4 * Math.max(0, 0.9 - c);
});
const cost = new Float32Array(N),
  dist = new Float32Array(N),
  prev = new Int32Array(N),
  heap: number[] = [];

/** People keep this far from someone who stands still when they choose their way. */
const ROOM = 0.8;
function weigh(people: Standing[], to: P2): void {
  cost.set(base);
  for (const p of people) {
    const lx = p.look ? p.look[0] - p.x : 0,
      lz = p.look ? p.look[1] - p.z : 0,
      far = Math.hypot(lx, lz);
    for (let i = 0; i < N; i++) {
      if (!cost[i]) continue;
      const dx = cx(i) - p.x,
        dz = cz(i) - p.z,
        d = Math.hypot(dx, dz);
      if (d < ROOM && Math.hypot(cx(i) - to[0], cz(i) - to[1]) > 0.5) cost[i] = d < ROOM - 0.2 ? 0 : cost[i] + 6;
      else if (d < 1.3) cost[i] += 1.5 * (1.3 - d);
      // walking between somebody and the picture he looks at is possible, but not polite
      if (far > 0.5 && d < 4) {
        const t = (dx * lx + dz * lz) / far;
        if (t > 0.2 && t < far && Math.abs(dx * lz - dz * lx) / far < 0.55) cost[i] += 2.4;
      }
    }
  }
}
function push(i: number): void {
  let k = heap.push(i) - 1;
  while (k) {
    const p = (k - 1) >> 1;
    if (dist[heap[p]] <= dist[heap[k]]) break;
    [heap[p], heap[k]] = [heap[k], heap[p]];
    k = p;
  }
}
function pop(): number {
  const top = heap[0],
    e = heap.pop()!;
  if (heap.length) {
    heap[0] = e;
    for (let k = 0; ;) {
      let c = 2 * k + 1;
      if (c >= heap.length) break;
      if (c + 1 < heap.length && dist[heap[c + 1]] < dist[heap[c]]) c++;
      if (dist[heap[k]] <= dist[heap[c]]) break;
      [heap[k], heap[c]] = [heap[c], heap[k]];
      k = c;
    }
  }
  return top;
}
/** Distance between two points of a finished route. */
export const STRIDE = 0.2;

/**
 * A calm way from one place to another: around the bench, through the door, behind people who are looking at something,
 * with rounded corners. Returns points `STRIDE` apart, or undefined when there is no way.
 */
export function route(from: P2, to: P2, people: Standing[]): P2[] | undefined {
  weigh(people, to);
  const s = cell(...from),
    g = cell(...to);
  dist.fill(Infinity);
  prev.fill(-1);
  heap.length = 0;
  dist[s] = 0;
  push(s);
  while (heap.length) {
    const c = pop();
    if (c === g) break;
    const i = c % NX,
      j = Math.floor(c / NX);
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        const a = i + di,
          b = j + dj,
          n = b * NX + a;
        if ((!di && !dj) || a < 0 || b < 0 || a >= NX || b >= NZ || (!cost[n] && n !== g)) continue;
        if (di && dj && (!cost[j * NX + a] || !cost[b * NX + i])) continue;
        const v = dist[c] + Math.hypot(di, dj) * (cost[n] || 1);
        if (v < dist[n] - 1e-6) {
          dist[n] = v;
          prev[n] = c;
          push(n);
        }
      }
  }
  if (s !== g && prev[g] < 0) return undefined;
  const raw: P2[] = [];
  for (let c = prev[g]; c >= 0 && c !== s; c = prev[c]) raw.push([cx(c), cz(c)]);
  raw.push(from);
  raw.reverse();
  raw.push(to);
  return round(even(pull(raw)));
}
const open = (x: number, z: number): boolean => cost[cell(x, z)] > 0;
/** Pulls the zigzag of the grid straight where the straight line is no worse. */
function pull(p: P2[]): P2[] {
  const out: P2[] = [p[0]];
  for (let a = 0; a < p.length - 1;) {
    let b = p.length - 1;
    while (b > a + 1 && !straight(p, a, b)) b--;
    out.push(p[b]);
    a = b;
  }
  return out;
}
function straight(p: P2[], a: number, b: number): boolean {
  const [ax, az] = p[a],
    [bx, bz] = p[b],
    L = Math.hypot(bx - ax, bz - az),
    n = Math.ceil(L / 0.12);
  let sum = 0,
    old = 0;
  for (let i = 1; i < n; i++) {
    const x = ax + ((bx - ax) * i) / n,
      z = az + ((bz - az) * i) / n;
    if (!open(x, z)) return false;
    sum += (cost[cell(x, z)] * L) / n;
  }
  for (let i = a; i < b; i++) old += cost[cell(...p[i + 1])] * Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
  return sum <= old * 1.03 + 0.05;
}
function even(p: P2[]): P2[] {
  let L = 0;
  for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  const n = Math.max(1, Math.round(L / STRIDE)),
    out: P2[] = [p[0]];
  let i = 1,
    done = 0;
  for (let k = 1; k < n; k++) {
    const at = (L * k) / n;
    let d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    while (done + d < at && i < p.length - 1) {
      done += d;
      i++;
      d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    }
    const t = d ? (at - done) / d : 0;
    out.push([p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t]);
  }
  out.push(p[p.length - 1]);
  return out;
}
/** Rounds every corner as far as the floor allows, without cutting it close; the two ends stay. */
function round(p: P2[]): P2[] {
  for (let k = 0; k < 40; k++)
    for (let i = 1; i < p.length - 1; i++) {
      const x = p[i][0] * 0.4 + (p[i - 1][0] + p[i + 1][0]) * 0.3,
        z = p[i][1] * 0.4 + (p[i - 1][1] + p[i + 1][1]) * 0.3;
      if (!open(...p[i]) || (open(x, z) && clearance(x, z) >= Math.min(0.66, clearance(...p[i])))) p[i] = [x, z];
    }
  return even(p);
}
