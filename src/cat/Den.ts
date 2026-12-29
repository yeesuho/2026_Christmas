import type * as THREE from 'three';
import { CONFIG } from '../config';
import { smooth } from '../core/util';
import { polyDist, type P2 } from '../world/Terrain';
import type { World } from '../world/World';

type P = { x: number; z: number };
const W = CONFIG.world,
  CELL = 0.25,
  /** Room for a paw's breadth less than half a cat: its head and rump are kept out of the walls by World.giveWay(). */
  R = 0.18,
  FAR = 1e9,
  LEAF = 4,
  AROUND = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.414],
    [1, -1, 1.414],
    [-1, 1, 1.414],
    [-1, -1, 1.414],
  ] as const;

/** Where the leaves of the doors are while they are open: from x, z to x, z. The one of the house swings away from whoever opens it: out or in. */
export const LEAVES: Record<'home' | 'church', readonly (readonly [number, number, number, number])[]> = {
  home: [
    [4.62, 1.55, 5.97, 1],
    [4.62, 1.55, 3.26, 1],
  ],
  church: [-1, 1].map((s) => [W.church.x + s * 0.95, W.church.z + 4.46, W.church.x + s * 1.12, W.church.z + 5.4] as const),
};

/** One of the two houses that can be entered, with the ground in front of its door. */
export interface Room {
  id: 'home' | 'church';
  /** The corner of its grid, and how many cells there are. */
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  /** Height of the boards. */
  y: number;
  /** The middle of the doorway and the way out. */
  door: P;
  out: P;
  /** Where the leaves of the door are while it is open: from x, z to x, z. */
  leaves: readonly (readonly [number, number, number, number])[];
  /** Where cats like to lie: x, z, how far around that, and what it is worth to them. */
  nice: readonly (readonly [number, number, number, number])[];
  /** 0 = no way there, 1 = inside, 2 = in the doorway, 3 = in front of it, 4 = where the open leaf is, 9 = not looked at yet. */
  kind: Uint8Array;
  floor: Float32Array;
  /** Cells looked at so far. */
  seen: number;
}
const room = (
  id: Room['id'],
  [x0, x1, z0, z1]: readonly [number, number, number, number],
  y: number,
  door: P,
  out: P,
  leaves: Room['leaves'],
  nice: Room['nice'],
): Room => {
  const nx = Math.round((x1 - x0) / CELL) + 1,
    nz = Math.round((z1 - z0) / CELL) + 1;
  return {
    id,
    x0,
    z0,
    nx,
    nz,
    y,
    door,
    out,
    leaves,
    nice,
    kind: new Uint8Array(nx * nz).fill(9),
    floor: new Float32Array(nx * nz),
    seen: 0,
  };
};

/** Where one of the friends stays under a roof, and its way there. */
export interface Berth {
  room?: Room;
  /** On its way out instead. */
  leaves: boolean;
  x: number;
  z: number;
  /** The way it likes to look there, if there is something better to look at than the hero. */
  yaw?: number;
  /** Seconds until its way is worked out again, and seconds the place has not been right any more. */
  t: number;
  bad: number;
  /** How often it has not got through to a place. */
  tries: number;
  /** Chosen since the hero has come to rest. */
  calm: boolean;
  /** Seconds it has had this place. */
  since: number;
  /** Metres and tolls from everywhere to the goal, and the next cell on the way there. */
  left: Float32Array;
  next: Int16Array;
}

/**
 * The rooms as the friends know them: where there is floor to walk and to lie on, and the ways between there and the doorstep. All of
 * it is looked at once, a little per frame; after that nobody has to ask the walls any more.
 */
export class Den {
  readonly rooms: readonly [Room, Room] = [
    room('home', [-4.5, 8, 0, 8], 0, { x: 4.6, z: 2.3 }, { x: 1, z: 0 }, LEAVES.home, [
      [-1.9, 4, 1.35, 0.9], // the rug before the fire
      [-2.7, 3.2, 0.7, 0.4],
      [1.2, 5.6, 0.9, 0.35],
    ]),
    room(
      'church',
      [W.church.x - 3.25, W.church.x + 3.25, W.church.z - 4.5, W.church.z + 8.25],
      W.church.y + 0.05,
      { x: W.church.x, z: W.church.z + 4.6 },
      { x: 0, z: 1 },
      LEAVES.church,
      [[W.church.x, W.church.z - 1.9, 2.6, 0.5]], // before the crib, in the light of the candles
    ),
  ];
  readonly berths: Berth[] = [];
  private toll: Float32Array;
  private keys = new Float32Array(8192);
  private ids = new Int16Array(8192);
  private n = 0;
  constructor(private world: World) {
    const most = Math.max(...this.rooms.map((r) => r.nx * r.nz));
    this.toll = new Float32Array(most);
    for (let i = 0; i < 4; i++)
      this.berths.push({
        leaves: false,
        x: 0,
        z: 0,
        t: 0,
        bad: 0,
        tries: 0,
        calm: false,
        since: 0,
        left: new Float32Array(most).fill(FAR),
        next: new Int16Array(most),
      });
  }
  private id(r: Room, x: number, z: number): number {
    const i = Math.round((x - r.x0) / CELL),
      j = Math.round((z - r.z0) / CELL);
    return i < 0 || j < 0 || i >= r.nx || j >= r.nz ? -1 : j * r.nx + i;
  }
  /** Metres in front of the door; negative inside. */
  before(r: Room, p: P): number {
    return (p.x - r.door.x) * r.out.x + (p.z - r.door.z) * r.out.z;
  }
  /** Metres to the side of the middle of the door. */
  private beside(r: Room, p: P): number {
    return Math.abs((p.x - r.door.x) * r.out.z - (p.z - r.door.z) * r.out.x);
  }
  /** Where a leaf of its door is while it stands open. */
  private leaf(r: Room, x: number, z: number): boolean {
    return r.leaves.some((l) => polyDist(x, z, [l.slice(0, 2) as P2, l.slice(2) as P2]) < 0.24);
  }
  /** No open door in the way there, whichever house it belongs to. */
  doorless(x: number, z: number): boolean {
    return !this.rooms.some((r) => this.leaf(r, x, z));
  }
  private look(r: Room, i: number): number {
    const x = r.x0 + (i % r.nx) * CELL,
      z = r.z0 + Math.floor(i / r.nx) * CELL,
      w = this.world,
      e = this.before(r, { x, z }),
      leaf = this.leaf(r, x, z),
      f = w.physics.floor(x, r.y + 0.6, z, 1.2) ?? w.floorAt(x, z),
      in_ = e < -0.4;
    r.floor[i] = f;
    // no cat lies down in the fire
    const hot = r.id === 'home' && x < -3.45 && Math.abs(z - 4) < 0.8,
      shut = hot || Math.abs(f - r.y) > (in_ ? 0.06 : 0.3) || w.physics.blockedAt(x, f + 0.1, z, R, 0.5, true);
    r.kind[i] = shut ? 0 : leaf ? LEAF : in_ ? 1 : e < 0.4 ? 2 : 3;
    return r.kind[i] === LEAF ? 0 : r.kind[i];
  }
  private kind(r: Room, i: number): number {
    return i < 0 || r.kind[i] === LEAF ? 0 : r.kind[i] === 9 ? this.look(r, i) : r.kind[i];
  }
  /** Looks at a few more cells, so that all of them are known before anybody goes in. */
  explore(n: number): void {
    for (const r of this.rooms) for (; n > 0 && r.seen < r.kind.length; r.seen++) if (r.kind[r.seen] === 9) (this.look(r, r.seen), n--);
  }
  /** The room somebody is in or in the doorway of. `was`: he is thought to be there until he has quite left. */
  at(p: THREE.Vector3, was?: Room): Room | undefined {
    const id = this.world.inside(p);
    for (const r of this.rooms) if (id === r.id ? r === was || this.before(r, p) < -0.6 : r === was && this.step(r, p, 0.4)) return r;
    return undefined;
  }
  /** On the doorstep, up to `e` metres in front of the door. */
  private step(r: Room, p: P & { y: number }, e: number): boolean {
    const b = this.before(r, p);
    return b > -0.2 && b < e && this.beside(r, p) < 0.9 && Math.abs(p.y - r.y) < 2;
  }
  /** In the room or in its doorway, so that he has to come out first. */
  within(p: THREE.Vector3): Room | undefined {
    const id = this.world.inside(p);
    for (const r of this.rooms) if (id === r.id || this.step(r, p, 0.55)) return r;
    return undefined;
  }
  /** The house in whose doorway or right before whose door somebody stands. */
  sill(p: THREE.Vector3): Room | undefined {
    const id = this.world.inside(p);
    return this.rooms.find((r) => id === r.id || this.step(r, p, 1.6));
  }
  /** Somebody could sit down there for good without being in anybody's way in or out. */
  aloof(p: THREE.Vector3): boolean {
    return !this.world.inside(p) && this.rooms.every((r) => Math.hypot(p.x - r.door.x, p.z - r.door.z) > 4);
  }
  /** Close enough to the door to know the way in from there. */
  close(r: Room, p: P): boolean {
    return this.id(r, p.x, p.z) >= 0 && this.kind(r, this.near(r, p)) > 0;
  }
  /** Height of the boards or the ground, undefined where there is no room for a cat. */
  floor(r: Room, x: number, z: number): number | undefined {
    const i = this.id(r, x, z);
    // nobody plans to walk where the door swings, but whoever stands there gets away
    return this.kind(r, i) || (i >= 0 && r.kind[i] === LEAF) ? r.floor[i] : undefined;
  }
  free(r: Room, x: number, z: number): boolean {
    return this.kind(r, this.id(r, x, z)) > 0;
  }
  /** Room enough to turn round and lie down. */
  private wide(r: Room, i: number): boolean {
    const a = i % r.nx,
      b = (i - a) / r.nx;
    if (a < 1 || b < 1 || a > r.nx - 2 || b > r.nz - 2) return false;
    for (const [u, v] of AROUND) if (!this.kind(r, i + v * r.nx + u)) return false;
    return true;
  }
  /** Room enough for one who lies along the aisle, close to the pews. */
  private edge(r: Room, i: number): boolean {
    if (r.id !== 'church') return false;
    const n = r.nx;
    return !!(this.kind(r, i - n) && this.kind(r, i + n) && this.kind(r, i - 2 * n) && this.kind(r, i + 2 * n));
  }
  /** Metres from the middle of the aisle, along which everybody comes and goes. */
  aisle(r: Room, x: number, z: number): number {
    if (r.id !== 'church') return 9;
    const e = this.before(r, { x, z });
    return e < -6.6 ? 9 : Math.abs(x - r.door.x);
  }
  /** The best place inside to lie down, by what `cost` says about it (undefined: not there); `far` as flow() has left it. */
  choose(b: Berth, cost: (x: number, z: number, far: number) => number | undefined): boolean {
    const r = b.room!;
    let best = FAR,
      at = -1;
    for (let i = 0; i < r.kind.length; i++) {
      if (r.kind[i] !== 1 || b.left[i] >= FAR || !(this.wide(r, i) || this.edge(r, i))) continue;
      const x = r.x0 + (i % r.nx) * CELL,
        z = r.z0 + Math.floor(i / r.nx) * CELL;
      // the doorway stays free, and so does the leaf that swings in
      if (this.before(r, { x, z }) > -1.9 && this.beside(r, { x, z }) < 1.7) continue;
      let c = cost(x, z, b.left[i]);
      if (c === undefined || c - 1.5 >= best) continue;
      for (const [u, v, d, k] of r.nice) c -= k * smooth(d, d * 0.6, Math.hypot(x - u, z - v));
      if (c >= best) continue;
      best = c;
      at = i;
    }
    if (at < 0) return false;
    b.x = r.x0 + (at % r.nx) * CELL;
    b.z = r.z0 + Math.floor(at / r.nx) * CELL;
    return true;
  }
  /** Somebody or something that the ways lead round: `t` is what a metre costs right there. */
  avoid(r: Room, x: number, z: number, near: number, far: number, t: number): void {
    const m = Math.ceil(far / CELL),
      i = Math.round((x - r.x0) / CELL),
      j = Math.round((z - r.z0) / CELL);
    for (let v = Math.max(0, j - m); v <= Math.min(r.nz - 1, j + m); v++)
      for (let u = Math.max(0, i - m); u <= Math.min(r.nx - 1, i + m); u++)
        this.toll[v * r.nx + u] += t * smooth(far, near, Math.hypot(r.x0 + u * CELL - x, r.z0 + v * CELL - z));
  }
  /** Forgets what was to be avoided. */
  clear(): void {
    this.toll.fill(0);
  }
  private push(k: number, i: number): void {
    const K = this.keys,
      I = this.ids;
    if (this.n >= K.length) return;
    let a = this.n++;
    while (a) {
      const p = (a - 1) >> 1;
      if (K[p] <= k) break;
      K[a] = K[p];
      I[a] = I[p];
      a = p;
    }
    K[a] = k;
    I[a] = i;
  }
  private pop(): number {
    const K = this.keys,
      I = this.ids,
      top = I[0],
      k = K[--this.n],
      i = I[this.n];
    let a = 0;
    for (;;) {
      let c = 2 * a + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && K[c + 1] < K[c]) c++;
      if (K[c] >= k) break;
      K[a] = K[c];
      I[a] = I[c];
      a = c;
    }
    K[a] = k;
    I[a] = i;
    return top;
  }
  /**
   * Works out the way of somebody at `p` to his place, or out of the door, round everything that avoid() was told about; with `away`
   * how far it is from there to everywhere else instead.
   */
  flow(b: Berth, p: P, away = false): void {
    const r = b.room!,
      { nx, nz } = r,
      F = b.left,
      T = this.toll,
      from = this.id(r, p.x, p.z);
    F.fill(FAR);
    this.n = 0;
    const goal = (i: number): void => {
      if (!this.kind(r, i)) return;
      F[i] = 0;
      b.next[i] = i;
      this.push(0, i);
    };
    if (away) goal(this.near(r, p));
    else if (b.leaves) {
      // out is out: whichever side of the step is free
      const s = 5;
      for (let k = -s; k <= s; k++)
        goal(this.id(r, r.door.x + r.out.x * 1.5 + r.out.z * k * CELL, r.door.z + r.out.z * 1.5 + r.out.x * k * CELL));
    } else goal(this.id(r, b.x, b.z));
    let most = FAR;
    while (this.n) {
      const f = this.keys[0],
        i = this.pop();
      if (f > most) break;
      if (f > F[i]) continue;
      // a little further than where he is, for he may be pushed aside
      if (i === from && !away) most = f + 1.5;
      const a = i % nx,
        c = (i - a) / nx;
      for (let k = 0; k < 8; k++) {
        const u = a + AROUND[k][0],
          v = c + AROUND[k][1],
          n = v * nx + u;
        if (u < 0 || v < 0 || u >= nx || v >= nz || !this.kind(r, n)) continue;
        if (k > 3 && !(this.kind(r, c * nx + u) && this.kind(r, v * nx + a))) continue;
        const g = f + AROUND[k][2] * CELL * (1 + T[n]);
        if (g >= F[n] - 1e-4) continue;
        F[n] = g;
        b.next[n] = i;
        this.push(g, n);
      }
    }
  }
  /** A cell to walk on where he is or right beside him. */
  private near(r: Room, p: P): number {
    const i = this.id(r, p.x, p.z);
    if (this.kind(r, i)) return i;
    for (let m = 1; m < 4; m++)
      for (const [u, v] of AROUND) {
        const n = this.id(r, p.x + u * m * CELL, p.z + v * m * CELL);
        if (this.kind(r, n) && this.wide(r, n)) return n;
      }
    return i;
  }
  refuge(r: Room, p: P, o: P): void {
    const i = this.near(r, p);
    if (i < 0) return;
    o.x = r.x0 + (i % r.nx) * CELL;
    o.z = r.z0 + Math.floor(i / r.nx) * CELL;
  }
  /** The cell he is in, or the best one next to it when he has been pushed against something. */
  private cell(b: Berth, p: P): number {
    const r = b.room!,
      i = this.id(r, p.x, p.z);
    if (i < 0 || b.left[i] < FAR) return i;
    let best = -1;
    // the hero may have pushed him into a corner behind the candles
    for (let m = 1; m < 4 && best < 0; m++)
      for (const [u, v] of AROUND) {
        const n = this.id(r, p.x + u * m * CELL, p.z + v * m * CELL);
        if (n >= 0 && b.left[n] < FAR && (best < 0 || b.left[n] < b.left[best])) best = n;
      }
    return best;
  }
  /** What is left of his way, tolls included; undefined where it is not known. */
  rest(b: Berth, p: P): number | undefined {
    const i = this.cell(b, p);
    return i < 0 ? undefined : b.left[i];
  }
  /** Where to go next: as far ahead as nothing is in between. */
  aim(b: Berth, p: P, o: P): boolean {
    let i = this.cell(b, p);
    if (i < 0) return false;
    const r = b.room!,
      own = this.id(r, p.x, p.z) === i;
    for (let n = 0; n < 7; n++) {
      const k = b.next[i];
      if (n === 0 || k === i || this.straight(b, p, k)) {
        i = n === 0 && !own ? i : k;
        o.x = r.x0 + (i % r.nx) * CELL;
        o.z = r.z0 + Math.floor(i / r.nx) * CELL;
        if (b.next[i] === i) break;
      } else break;
    }
    if (b.leaves && b.next[i] === i) {
      // he does not slow down on the step
      o.x += r.out.x;
      o.z += r.out.z;
    }
    return true;
  }
  /** Straight there without bumping into anything and without a dearer cell in between. */
  private straight(b: Berth, p: P, to: number): boolean {
    const r = b.room!,
      dx = r.x0 + (to % r.nx) * CELL - p.x,
      dz = r.z0 + Math.floor(to / r.nx) * CELL - p.z,
      n = Math.ceil(Math.hypot(dx, dz) / 0.15);
    let was = FAR;
    for (let k = 1; k <= n; k++) {
      const f = b.left[this.id(r, p.x + (dx * k) / n, p.z + (dz * k) / n)];
      if (f === undefined || f >= FAR || f > was + 0.04) return false;
      was = f;
    }
    return true;
  }
  /** Nothing in between, and no open leaf either. */
  direct(r: Room, a: P, x: number, z: number): boolean {
    const n = Math.ceil(Math.hypot(x - a.x, z - a.z) / 0.15);
    for (let k = 1; k < n; k++) if (!this.free(r, a.x + ((x - a.x) * k) / n, a.z + ((z - a.z) * k) / n)) return false;
    return true;
  }
  /** The best place to wait in front of the door, clear of its leaves, by what `cost` says; 9 or more: not there. */
  wait(r: Room, o: P, cost: (x: number, z: number, side: number) => number): void {
    let best = 9;
    for (let e = 1.2; e < 2.8; e += 0.3)
      for (let s = -1.75; s < 1.8; s += 0.35) {
        const x = r.door.x + r.out.x * e + r.out.z * s,
          z = r.door.z + r.out.z * e + r.out.x * s,
          i = this.id(r, x, z);
        if (i < 0 || !this.wide(r, i)) continue;
        const c = cost(x, z, Math.abs(s));
        if (c >= best) continue;
        best = c;
        o.x = x;
        o.z = z;
      }
  }
  /** A place in front of the door that `ok` agrees with, for somebody who was left far behind. */
  porch(r: Room, o: P & { dx: number; dz: number }, ok: (x: number, z: number) => boolean): boolean {
    for (const e of [3.2, 2.7, 2.2])
      for (const s of [0, 0.75, -0.75, 1.5, -1.5]) {
        const x = r.door.x + r.out.x * e + r.out.z * s,
          z = r.door.z + r.out.z * e + r.out.x * s;
        if (!this.free(r, x, z) || !ok(x, z)) continue;
        o.x = x;
        o.z = z;
        o.dx = -r.out.x;
        o.dz = -r.out.z;
        return true;
      }
    return false;
  }
}
