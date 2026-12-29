import * as THREE from 'three';
import { LEAVES } from '../cat/Den';
import { CONFIG } from '../config';
import { clamp, damp, lerp, smooth, wrapAngle } from '../core/util';
import { Field, Way } from '../world/Field';
import { ARROWS, SPAN } from '../world/Lead';
import type { P2 } from '../world/Terrain';
import type { World } from '../world/World';

/** Where the seven stars are, as the end of "다음 별은 … 반짝여요." */
export const PLACES: Record<string, string> = {
  home: '집 안 구석, 상자 위에서',
  tree: '광장의 큰 트리 아래에서',
  belfry: '언덕 위 교회 모퉁이에서',
  forest: '소나무 숲 안에서',
  lake: '얼어붙은 호수 위에서',
  cabin: '숲속 오두막 뒤편에서',
  trail: '숲 너머 오솔길 끝에서',
};
export const FOLLOW = '금빛 화살표를 따라가면 별이 있어요.';
/** The goal after all seven stars: the place in front of the church where the ending begins, see Play.stars(). */
export const CHURCH = 'church';

const C = CONFIG.world.church,
  /** Seconds, unless something else is said. */
  T = {
    /** Free to walk for the first time: look round first. */
    first: 10,
    /** After a star was found. */
    found: 3.4,
    /** Standing about. */
    idle: 5,
    /** Not come closer to any star. */
    lost: 20,
    /** Going elsewhere on purpose. */
    astray: 4,
    /** After a rest, a caress, a roll in the snow. */
    again: 1.2,
    come: 0.8,
    go: 0.6,
  },
  /** Portion of the search per frame: cells and milliseconds. */
  PART = { cells: 1500, ms: 0.5 },
  /** The first ones of the list lie still along the way, the last ones turn in front of the lens like a needle. */
  NEEDLE = 4,
  LYING = ARROWS - NEEDLE,
  /**
   * Circles over the leaves of the doors on the way to a star: these open for whoever comes by, and the walk grid knows nothing about
   * them. The door of the house opens into the room only for somebody who comes home.
   */
  doors = (id: string): [number, number, number][] =>
    [LEAVES.home[id === 'home' ? 1 : 0], ...LEAVES.church].flatMap(([ax, az, bx, bz]) =>
      [0.15, 0.4, 0.65, 0.92].map((k): [number, number, number] => [lerp(ax, bx, k), lerp(az, bz, k), 0.08]),
    );

/** One arrow of light on the ground. */
export interface Arrow {
  x: number;
  y: number;
  z: number;
  /** Where it points. */
  dx: number;
  dz: number;
  size: number;
  /** How much of it is there, 0..1; `on`: it is to stay. */
  k: number;
  on: boolean;
  wait: number;
  /** Its place in the stream. */
  nr: number;
  /** Ground at its tip, its tail, left and right against the middle. */
  rise: [number, number, number, number];
  /** As it is drawn: what the rules leave of it, without the shimmer of the stream. */
  a: number;
}
export interface Moment {
  pos: THREE.Vector3;
  speed: number;
  /** He may be guided at all right now. */
  free: boolean;
  /** The settings lie over the picture: the clocks stand still. */
  paused: boolean;
  inside?: 'home' | 'church';
  cam: THREE.PerspectiveCamera;
  /** Through the eyes of the cat. */
  eyes: boolean;
  calm: boolean;
}

/** Leads whoever does not know where the stars are: which star, when, and along which way (drawn by world/Lead.ts). */
export class Guide {
  /** The star it leads to, or CHURCH. */
  goal?: string;
  /** The rules want to show the way, whether anything hides it for the moment or not. */
  on = false;
  /** How much of the light is there, 0..1. */
  k = 0;
  readonly arrows: Arrow[] = Array.from({ length: ARROWS }, () => ({
    x: 0,
    y: 0,
    z: 0,
    dx: 0,
    dz: 1,
    size: 1,
    k: 0,
    on: false,
    wait: 0,
    nr: 0,
    rise: [0, 0, 0, 0],
    a: 0,
  }));
  /** Cells looked at in the last portion of the search. */
  portion = 0;
  private fields = new Map<string, Field>();
  private way = new Way();
  private t = 0;
  private roam = 0;
  private begun = false;
  private soon = 0;
  private idle = 0;
  private lost = 0;
  private astray = 0;
  private hush = 0;
  private free = 0;
  private closest = Infinity;
  private last = Infinity;
  private low = new Map<string, number>();
  private rival?: string;
  private rivalT = 0;
  private tick = 0;
  /** Share of the arrows that the star itself, close and in the picture, does not outshine. */
  private far = 1;
  private near = false;
  private needle = 0;
  private needleT = 0;
  private turned = false;
  private odd = false;
  /** How many arrows of the needle found a place; if there were too few, it is not tried again before he has moved or turned. */
  private lies = 0;
  private stuck = false;
  private jam = { x: 0, z: 0, yaw: 0 };
  private yaw?: number;
  private beam = 0;
  private wasOn = true;
  constructor(
    private world: World,
    /** Stars that are still to be found. */
    private left: () => readonly { id: string; p: THREE.Vector3 }[],
    private armed: () => boolean,
    /** The switch in the settings. */
    private wanted: () => boolean,
  ) {}
  /** Nothing is left of it; the next walk begins with looking round. */
  reset(): void {
    this.goal = this.rival = this.yaw = undefined;
    this.on = this.begun = this.near = this.turned = false;
    this.k = this.roam = this.soon = this.idle = this.lost = this.astray = this.hush = this.free = this.needle = this.needleT = 0;
    this.beam = this.side = 0;
    this.stuck = this.bare = false;
    this.far = 1;
    this.closest = this.last = Infinity;
    this.low.clear();
    this.drop();
    this.world.lead.show(false);
    this.world.lead.beam(0);
  }
  private drop(): void {
    for (const a of this.arrows) {
      a.k = a.a = 0;
      a.on = false;
    }
  }
  /** Something else has his attention for a moment. */
  quiet(sec: number): void {
    this.hush = Math.max(this.hush, sec);
  }
  /** A star was found at `p`: returns the next one, to which it will lead in a moment. */
  found(p: THREE.Vector3, inside?: 'home' | 'church'): string | undefined {
    this.goal = this.rival = undefined;
    this.on = false;
    this.begun = true;
    this.soon = T.found;
    this.choose(p, inside, 0, true);
    return this.goal;
  }
  /** Anybody can see them now. */
  get shown(): boolean {
    return this.k > 0.7 && this.arrows.filter((a) => a.a > 0.5).length > 1;
  }

  update(dt: number, m: Moment): void {
    this.t += dt;
    const wish = this.wanted();
    // switched on again it answers at once, or nobody would know what the switch is good for
    if (wish && !this.wasOn) this.soon = 0.5;
    this.wasOn = wish;
    if (wish) this.search(m);
    if (!m.paused) this.mind(dt, m, wish);
    const may = m.free && wish && this.hush <= 0;
    this.free = may ? this.free + dt : 0;
    const lit = may && this.on && !!this.goal && this.free > (this.k > 0 ? 0 : T.again);
    this.k = clamp(this.k + (lit ? dt / T.come : -dt / (may ? T.go : 0.35)));
    this.see(dt, m);
    if ((this.tick -= dt) <= 0) {
      this.tick = m.speed > 0.4 ? 0.1 : 0.2;
      this.lay(m);
    }
    this.point(dt, m);
    this.draw(dt, m);
  }

  /* ---------------------------------------------------------------- the search, a little per frame */
  private place(id: string): P2 | undefined {
    if (id === CHURCH) return [C.x, C.z + 8.2];
    const s = this.world.stars.find((q) => q.id === id);
    return s && [s.p.x, s.p.z];
  }
  private search(m: Moment): void {
    this.portion = 0;
    // one after the other: what is begun is brought to its end
    for (const f of this.fields.values())
      if (!f.ready) {
        this.portion = f.work(PART.cells, PART.ms);
        return;
      }
    const L = this.left();
    let next: string | undefined,
      bd = Infinity;
    for (const s of L) {
      if (this.fields.has(s.id)) continue;
      const d = s.id === 'home' && m.inside === 'home' ? 0 : Math.hypot(s.p.x - m.pos.x, s.p.z - m.pos.z);
      if (d >= bd) continue;
      bd = d;
      next = s.id;
    }
    if (!L.length && this.armed() && !this.fields.has(CHURCH)) next = CHURCH;
    const p = next && this.place(next);
    if (!p) return;
    // what is no longer needed makes room
    for (const id of this.fields.keys()) if (id !== CHURCH && !L.some((s) => s.id === id)) this.fields.delete(id);
    this.fields.set(next!, new Field(this.world.nav, p, [...this.world.solids.spots('snowman gift deer'), ...doors(next!)]));
  }
  /** Metres to `id` at the prices of the grid; Infinity as long as the search has not come here. */
  private metres(id: string, x: number, z: number): number {
    const f = this.fields.get(id);
    if (!f) return Infinity;
    const c = f.cellAt(x, z);
    return c < 0 ? Infinity : f.far[c] * f.nav.cell;
  }

  /* ---------------------------------------------------------------- which star */
  /**
   * The nearest one by walking. It keeps to its choice until another star is clearly nearer, and says nothing while a star that nobody
   * has measured yet might still be the nearest; `guess` does with what is known.
   */
  private choose(p: THREE.Vector3, inside: 'home' | 'church' | undefined, dt: number, guess = false): void {
    const L = this.left();
    if (!L.length) {
      this.goal = this.armed() ? CHURCH : undefined;
      return;
    }
    if (this.goal && !L.some((s) => s.id === this.goal)) this.goal = undefined;
    if (inside === 'home' && L.some((s) => s.id === 'home')) {
      this.goal = 'home';
      return;
    }
    let best: string | undefined,
      bd = Infinity,
      doubt = Infinity,
      now = Infinity;
    for (const s of L) {
      const f = this.fields.get(s.id),
        d = this.metres(s.id, p.x, p.z),
        air = Math.hypot(s.p.x - p.x, s.p.z - p.z);
      if (d === Infinity && !f?.ready) doubt = Math.min(doubt, Math.max(air, (f?.edge ?? 0) * this.world.nav.cell));
      const v = d === Infinity && guess ? air * 1.5 : d;
      if (s.id === this.goal) now = v;
      if (v >= bd) continue;
      bd = v;
      best = s.id;
    }
    if (!best || best === this.goal || (!guess && bd > doubt)) {
      this.rivalT = 0;
      return;
    }
    if (!this.goal) {
      this.take(best);
      return;
    }
    // clearly nearer, and not only for a moment
    this.rivalT = best === this.rival && bd < now * 0.6 - 3 ? this.rivalT + dt : 0;
    this.rival = best;
    if (this.rivalT > 1.5) this.take(best);
  }
  private take(id: string): void {
    this.goal = id;
    this.rivalT = this.astray = 0;
    this.closest = this.last = Infinity;
  }

  /* ---------------------------------------------------------------- when */
  private mind(dt: number, m: Moment, wish: boolean): void {
    this.roam += dt;
    this.hush -= dt;
    if (!wish) {
      this.on = false;
      this.begun ||= this.roam > T.first;
      return;
    }
    if (!m.free) {
      this.idle = 0;
      return;
    }
    this.idle = m.speed < 0.15 ? this.idle + dt : 0;
    this.choose(m.pos, m.inside, dt);
    const d = this.goal ? this.metres(this.goal, m.pos.x, m.pos.z) : Infinity;
    if (this.on) this.watch(dt, d, m.speed);
    else {
      let closer = false;
      for (const s of this.left()) {
        const v = this.metres(s.id, m.pos.x, m.pos.z);
        if (v < (this.low.get(s.id) ?? Infinity) - 1) {
          closer = true;
          this.low.set(s.id, v);
        }
      }
      this.lost = closer ? 0 : this.lost + dt;
      const due = this.soon > 0 ? (this.soon -= dt) <= 0 : !this.begun ? this.roam > T.first : this.idle > T.idle || this.lost > T.lost;
      if (due && this.goal && d < Infinity) {
        this.on = this.begun = true;
        this.soon = this.astray = 0;
        this.closest = d;
      } else if (due && this.soon <= 0) this.soon = 0.1; // the search is not through yet: it stays due
    }
    this.last = d;
  }
  /** He follows, or he has something else in mind. */
  private watch(dt: number, d: number, speed: number): void {
    if (d < this.last) {
      this.astray = Math.max(0, this.astray - dt * 1.5);
      if (!this.astray) this.closest = d;
    } else if (speed > 0.5 && d > this.closest + 1.5) this.astray += dt;
    this.closest = Math.min(this.closest, d);
    if (this.astray < T.astray) return;
    this.on = false;
    this.idle = this.lost = this.astray = 0;
    this.low.clear();
  }

  /* ---------------------------------------------------------------- the star itself */
  private v = new THREE.Vector3();
  private see(dt: number, m: Moment): void {
    const s = this.goal && this.goal !== CHURCH ? this.world.stars.find((q) => q.id === this.goal) : undefined;
    if (s) {
      const v = this.v.copy(s.p),
        d = Math.hypot(v.x - m.pos.x, v.z - m.pos.z),
        r = this.near ? 3.8 : 3;
      v.project(m.cam);
      // close by it is seen: but only if it is in the picture and no wall stands between
      this.near = d < r && this.way.whole && this.way.length < r + 1.6 && v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1;
    } else this.near = false;
    this.far = clamp(this.far + (this.near ? -dt : dt) / 0.5);
    // the one in the house shines for the house only
    const open = s && s.id !== 'home' && !m.inside;
    this.beam = clamp(this.beam + (this.k > 0 && open ? dt / 1.6 : -dt / 0.7));
    if (this.world.lead.shaft.visible || this.beam > 0) this.world.lead.beam(smooth(0, 1, this.beam) * smooth(0, 0.6, this.k), s?.p);
  }

  /* ---------------------------------------------------------------- arrows that lie along the way */
  private spot = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  /** The way leads on behind the back of the cat, as it mostly does: then they lie beside it, on the right (1) or on the left (-1). */
  private side = 0;
  /** How far to the side at the most: on the bridge there is not much room. */
  private most = 9;
  /** The last time there was no place for a single one. */
  private bare = false;
  /** Up to where they lie, in metres along the way. */
  private reach = 0;
  private rest = (x: number, z: number): number => this.metres(this.goal!, x, z);
  private from = new THREE.Vector3();
  /** Nothing in the way of the first steps from where he stands towards (x, z). */
  private straight = (x: number, z: number): boolean => {
    const { o, d, from } = this,
      l = Math.hypot(x - from.x, z - from.z);
    if (l < 0.1) return true;
    o.x = from.x;
    o.y = from.y + 0.31;
    o.z = from.z;
    d.x = (x - from.x) / l;
    d.z = (z - from.z) / l;
    const far = Math.min(l, 0.8);
    // up and down with the slope
    d.y = ((this.world.bedAt(o.x + d.x * far, from.y, o.z + d.z * far) ?? from.y) - from.y) / far;
    return this.world.physics.sweep(o, d, far, 0.2, true) >= far;
  };
  private lay(m: Moment): void {
    const f = this.goal ? this.fields.get(this.goal) : undefined,
      W = this.way,
      A = this.arrows;
    this.hs = Infinity;
    this.from.copy(m.pos);
    if (!f || !W.trace(f, m.pos.x, m.pos.z, 7, this.world.wayOut(m.pos, this.rest), this.straight)) {
      W.n = 0;
      W.whole = false;
      for (let i = 0; i < LYING; i++) A[i].on = false;
      return;
    }
    const p = this.spot;
    W.at(0.6, p);
    const cam = m.cam.matrixWorld.elements,
      // 1: away from the lens, -1: towards it
      ahead = -(p.dx * cam[8] + p.dz * cam[10]) / (Math.hypot(cam[8], cam[10]) || 1),
      behind = !m.eyes && ahead > (this.side ? 0.7 : 0.82),
      // towards the lens there is little ground left in the picture
      gap = lerp(0.5, 0.68, smooth(-0.8, -0.1, ahead)),
      end = W.whole ? W.length - 0.35 : W.length,
      // arrows on both sides of a sharp bend would point in two directions at once: there the needle is clearer
      bend = W.straight + 0.1,
      upTo = (s0: number, step: number): number => Math.min(end, bend, s0 + step * 4 + 0.1);
    this.reach = upTo(0.6, gap + 0.2);
    if (!behind) this.side = 0;
    else if (!this.side || this.bare) this.side = this.freer(m);
    const s0 = (this.side ? 0.4 : 0.6) + 0.12 * m.speed,
      step = gap + (this.side ? 0.2 : 0);
    this.reach = upTo(s0, step);
    let n = 0,
      hi = -Infinity,
      lo = Infinity,
      hiNr = 0,
      loNr = 0;
    for (let i = 0; i < LYING; i++) {
      const a = A[i];
      if (!a.on) continue;
      if (!this.stays(m, a.x, a.z, a.dx, a.dz, this.side, 0)) {
        a.on = false;
        continue;
      }
      n++;
      const s = W.along(a.x, a.z);
      if (s > hi) {
        hi = s;
        hiNr = a.nr;
      }
      if (s < lo) {
        lo = s;
        loNr = a.nr;
      }
    }
    if (!this.on || this.k <= 0) {
      this.facing(m, s0, step, end);
      return;
    }
    const fresh = !n;
    if (fresh) {
      hi = s0 - step;
      hiNr = -1;
    }
    for (let s = hi + step, i = hiNr + 1; s <= this.reach && n < 5; s += step, i++) if (this.put(m, s, i, fresh ? i * 0.16 : 0)) n++;
    if (!fresh) for (let s = lo - step, i = loNr - 1; s >= s0 - 0.05 && n < 5; s -= step, i--) if (this.put(m, s, i, 0)) n++;
    this.bare = !n;
    this.facing(m, s0, step, end);
  }
  /** Where an arrow lies after `s` metres. Further ahead the cat hides more of the ground, so they lie further to the side. */
  private slot(s: number, side: number, most: number): void {
    const p = this.spot;
    this.way.at(s, p);
    const off = side * Math.min(0.56 + 0.1 * s, most);
    p.x -= p.dz * off;
    p.z += p.dx * off;
  }
  private q = { x: 0, z: 0, dx: 0, dz: 1 };
  /** An arrow at (x, z) belongs to the way as it runs now. `air`: a new one has to fit a little better, or it would come and go. */
  private stays(m: Moment, x: number, z: number, dx: number, dz: number, side: number, air: number): boolean {
    const W = this.way,
      q = this.q,
      s = W.along(x, z);
    if (W.off > (side ? 1.25 : 0.4) - air || s < (side ? 0.05 : 0.32) + air || s > this.reach + (this.reach < 2 ? 0.3 : 1.2) - air)
      return false;
    W.at(s, q);
    return dx * q.dx + dz * q.dz >= 0.8 + air && !(side && this.hidden(m, x, z, air));
  }
  /** How far along the way the ground was followed, and its height there. */
  private hs = Infinity;
  private hy = 0;
  /** The ground after `s` metres, up and down with it from where he stands: below a bridge and on it are two places. */
  private level(m: Moment, s: number): number {
    if (this.hs > s) {
      this.hs = 0;
      this.hy = m.pos.y;
    }
    while (this.hs + 0.35 < s) {
      this.way.at((this.hs += 0.35), this.q);
      this.hy = this.world.bedAt(this.q.x, this.hy, this.q.z) ?? this.hy;
    }
    return this.hy;
  }
  /** Whether an arrow finds a place after `s` metres; `spot` is where. */
  private fits(m: Moment, s: number, side = this.side, most = this.most): boolean {
    const w = this.world,
      p = this.spot,
      y = this.level(m, s);
    this.slot(s, side, most);
    // it points where the way beside it leads: round a bend that is not where it led at the point it was measured from
    this.way.at(this.way.along(p.x, p.z), this.q);
    p.dx = this.q.dx;
    p.dz = this.q.dz;
    let at = w.bedAt(p.x, y, p.z);
    if (at === undefined || Math.abs(at - y) > 0.45) {
      // beside the way a slope is soon a good deal higher or lower
      const hill = m.inside ? NaN : w.floorAt(p.x, p.z);
      if (!(Math.abs(hill - y) < 1.1) || Math.abs(w.floorAt(m.pos.x, m.pos.z) - m.pos.y) > 0.4) return false;
      at = w.bedAt(p.x, hill, p.z);
      if (at === undefined || Math.abs(at - hill) > 0.2) return false;
    }
    p.y = at;
    if (!this.stays(m, p.x, p.z, p.dx, p.dz, side, 0.08) || w.physics.blockedAt(p.x, at + 0.24, p.z, 0.2, 0.3, true)) return false;
    return !side || this.open(m, p.x, p.z, at) > 0;
  }
  /** Seen from the lens the cat stands in front of it. */
  private hidden(m: Moment, x: number, z: number, air = 0): boolean {
    const e = m.cam.matrixWorld.elements,
      ux = m.pos.x - e[12],
      uz = m.pos.z - e[14],
      l = Math.hypot(ux, uz) || 1,
      d = ((x - e[12]) * ux + (z - e[14]) * uz) / l;
    return d > l && d < l * 1.9 && Math.abs((x - e[12]) * uz - (z - e[14]) * ux) / l < ((0.34 + air) * d) / l;
  }
  /** Seen from the lens the brow of a hill lies before it. */
  private sunk(m: Moment, x: number, y: number, z: number): boolean {
    const e = m.cam.matrixWorld.elements;
    if (m.inside) return false;
    for (let k = 0.6; k < 0.97; k += 0.06)
      if (this.world.terrain.height(lerp(e[12], x, k), lerp(e[14], z, k)) > lerp(e[13], y + 0.03, k)) return true;
    return false;
  }
  /** Seen from the lens a wall stands before it, or the open leaf of a door. */
  private walled(m: Moment, x: number, y: number, z: number): boolean {
    const { o, d } = this,
      e = m.cam.matrixWorld.elements,
      l = Math.hypot(x - e[12], y - e[13], z - e[14]);
    o.x = e[12];
    o.y = e[13];
    o.z = e[14];
    d.x = (x - o.x) / l;
    d.y = (y - o.y) / l;
    d.z = (z - o.z) / l;
    return this.world.physics.sweep(o, d, l, 0.02, true) < l - 0.3;
  }
  /** On which side of the way more of them find a place; the way itself (0) if there is none, as in a door. */
  private freer(m: Moment): number {
    let best = 0,
      top = 1;
    for (const most of [9, 0.62])
      for (const side of [1, -1]) {
        let n = 0;
        for (let s = 0.4; s < 3.4; s += 0.7) if (this.fits(m, s, side, most)) n++;
        if (n <= top) continue;
        top = n;
        best = side;
        this.most = most;
      }
    return best;
  }
  /** Lays a new arrow down after `s` metres. */
  private put(m: Moment, s: number, nr: number, wait: number): boolean {
    if (!this.fits(m, s)) return false;
    const p = this.spot;
    let a: Arrow | undefined;
    for (let i = 0; i < LYING; i++) {
      const o = this.arrows[i];
      if (o.on && Math.hypot(o.x - p.x, o.z - p.z) < 0.3) return false;
      if (!a && !o.on && o.k <= 0) a = o;
    }
    if (!a) return false;
    a.x = p.x;
    a.y = p.y;
    a.z = p.z;
    a.dx = p.dx;
    a.dz = p.dz;
    a.size = 1;
    a.on = true;
    a.wait = wait;
    a.nr = nr;
    this.bend(a, 1);
    return true;
  }
  /** Measures the ground below its four ends; where there is none, or a step too high for it, it stays level. */
  private bend(a: Arrow, k: number): void {
    const l = SPAN.z * a.size * 0.75,
      r = SPAN.x * a.size * 0.75;
    for (let i = 0; i < 4; i++) {
      const u = i === 0 ? l : i === 1 ? -l : 0,
        v = i === 2 ? -r : i === 3 ? r : 0,
        y = this.world.bedAt(a.x + a.dx * u - a.dz * v, a.y, a.z + a.dz * u + a.dx * v),
        h = y === undefined || Math.abs(y - a.y) > 0.35 ? 0 : (y - a.y) / 0.75;
      a.rise[i] += (h - a.rise[i]) * k;
    }
  }

  /* ---------------------------------------------------------------- the needle in front of the lens */
  /** Whether the way can be read from where it begins, or has to be shown in front of the eyes. */
  private facing(m: Moment, s0: number, step: number, end: number): void {
    const p = this.spot,
      v = this.v,
      e = m.cam.matrixWorld.elements,
      yaw = Math.atan2(e[8], e[10]),
      { jam } = this;
    let seen = 0,
      all = 0;
    const see = (o: { x: number; y: number; z: number }): void => {
      v.set(o.x, o.y, o.z).project(m.cam);
      if (v.z > 1 || Math.abs(v.x) > 0.82 || v.y < -0.82 || v.y > 0.95 || this.hidden(m, o.x, o.z)) return;
      if (this.sunk(m, o.x, o.y, o.z) || this.walled(m, o.x, o.y, o.z)) return;
      seen++;
    };
    // those that lie there, or would lie there in a moment
    const real = this.on && this.k > 0;
    for (let i = 0; i < 5; i++) {
      const s = s0 + step * i;
      if (s > end && i) break;
      all++;
      if (!real && this.fits(m, s)) see(p);
    }
    if (real) for (let i = 0; i < LYING; i++) if (this.arrows[i].on) see(this.arrows[i]);
    // on a narrow bridge there is no ground between the lens and the cat: then the way has to do as it is
    if (this.turned && !m.eyes && this.needle >= 1 && this.lies < 2) {
      this.stuck = true;
      jam.x = m.pos.x;
      jam.z = m.pos.z;
      jam.yaw = yaw;
    } else if (this.stuck && (Math.hypot(m.pos.x - jam.x, m.pos.z - jam.z) > 0.6 || Math.abs(wrapAngle(yaw - jam.yaw)) > 0.5))
      this.stuck = false;
    const turned = m.eyes || !(this.stuck || seen >= Math.min(this.turned ? 4 : 3, all));
    // not for every glance: only when the view stays that way
    this.needleT = turned === this.turned ? 0 : this.needleT + this.tick;
    if (turned !== this.turned && (this.needleT > 0.35 || this.k <= 0.05 || m.eyes)) {
      this.turned = turned;
      this.needleT = 0;
    }
  }
  private point(dt: number, m: Moment): void {
    const W = this.way,
      A = this.arrows,
      w = this.world,
      lit = this.turned && W.n > 1 && this.k > 0;
    this.needle = clamp(this.needle + (lit ? dt : -dt) / 0.35);
    if (this.needle <= 0) {
      this.yaw = undefined;
      for (let i = LYING; i < ARROWS; i++) A[i].k = 0;
      return;
    }
    if (W.n > 1) {
      const p = this.spot;
      // no further than the way runs straight, or it would cut the corner
      W.at(Math.min(W.length, clamp(W.s[1], 0.5, 1.6)), p);
      const x = p.x - m.pos.x,
        z = p.z - m.pos.z,
        to = Math.hypot(x, z) > 0.2 ? Math.atan2(x, z) : Math.atan2(p.dx, p.dz);
      this.yaw = this.yaw === undefined ? to : this.yaw + wrapAngle(to - this.yaw) * (1 - Math.exp(-6 * dt));
    }
    if (this.yaw === undefined) return;
    const e = m.cam.matrixWorld.elements,
      l = Math.hypot(e[8], e[10]) || 1,
      fx = -e[8] / l,
      fz = -e[10] / l,
      // where the lower edge of the picture meets the ground
      high = Math.max(0.2, e[13] - m.pos.y),
      low = Math.asin(clamp(e[9], -1, 1)) + (m.cam.fov * Math.PI) / 360,
      near = low > 0.12 ? high / Math.tan(low) : 9,
      wide = Math.tan((m.cam.fov * Math.PI) / 360) * m.cam.aspect,
      turn = wrapAngle(this.yaw - Math.atan2(fx, fz)),
      along = Math.abs(Math.cos(turn)),
      across = Math.abs(Math.sin(turn)),
      dx = Math.sin(this.yaw),
      dz = Math.cos(this.yaw);
    let far: number, size: number, gap: number;
    if (m.eyes) {
      // through the eyes right before the paws
      const out = Math.min(3.6, Math.max(0.85, near + 0.35) + 0.8 * lerp(0.75, 1, along)),
        // close before a wall there is only a little ground to be seen: then all of it is smaller and nearer
        tight = clamp(this.room(dt, m, fx, fz, wide, out) / out, 0.45, 1);
      far = Math.max(out * tight, Math.min(near + 0.12, out));
      gap = Math.min(0.54 * tight, (wide * far * 0.86) / (across + 0.01) / 1.85);
      size = gap * 1.4;
    } else {
      // from behind on the ground between the lens and the cat, where nothing hides it, as large as it fits in there
      const back = Math.hypot(m.pos.x - e[12], m.pos.z - e[14]) - 0.4,
        from = Math.min(near + 0.2, back - 0.3);
      this.aside = 0;
      far = Math.max(lerp(from, back, 0.62), back - 0.55 - 0.6 * along);
      gap = clamp(Math.min((wide * far * 0.8) / (across + 0.01), (back - from) / 2 / (along + 0.01)) / 1.85, 0.27, 0.55);
      size = 0.12 + gap * 1.4;
    }
    const gx = Math.sin(this.aside),
      gz = Math.cos(this.aside),
      cx = e[12] + (fx * gz + fz * gx) * far,
      cz = e[14] + (fz * gz - fx * gx) * far,
      // out in the open the hill says how high the ground is over there, on boards and on the bridge it is level
      hilly = !m.inside && Math.abs(w.floorAt(m.pos.x, m.pos.z) - m.pos.y) < 0.4;
    this.lies = 0;
    this.odd = !this.odd;
    for (let i = 0; i < NEEDLE; i++) {
      const a = A[LYING + i],
        s = (i - (NEEDLE - 1) / 2) * gap;
      a.x = cx + dx * s;
      a.z = cz + dz * s;
      a.dx = dx;
      a.dz = dz;
      a.size = size * (m.eyes ? clamp(Math.hypot(a.x - e[12], a.z - e[14]) / 1.7, 0.7, 1.25) : 1);
      a.nr = i;
      const fresh = a.k <= 0,
        y = w.bedAt(a.x, hilly ? w.floorAt(a.x, a.z) : m.pos.y, a.z),
        // the closer to a wall the fainter, and nothing of it behind one
        air = y === undefined ? 0 : this.open(m, a.x, a.z, y);
      if (y !== undefined) a.y = fresh || Math.abs(y - a.y) < 0.1 ? y : clamp(damp(a.y, y, 22, dt), y - 0.1, y + 0.1); // up a step it glides
      // every ray costs a little and leaves waste behind: half of them bend in one frame, the others in the next
      if (y !== undefined && (fresh || !(i & 1) === this.odd)) this.bend(a, fresh ? 1 : 1 - Math.exp(-44 * dt));
      a.on = air > 0;
      if (air > 0.5) this.lies++;
      a.k = Math.min(air, a.k + dt / 0.25);
    }
  }
  private o = { x: 0, y: 0, z: 0 };
  private d = { x: 0, y: 0, z: 0 };
  /** 1: nothing stands between the cat and that place, nor close behind it; 0: something does. */
  private open(m: Moment, x: number, z: number, y: number): number {
    const { o, d } = this,
      l = Math.hypot(x - m.pos.x, z - m.pos.z);
    if (l < 0.05) return 1;
    o.x = m.pos.x;
    o.y = m.pos.y + 0.26;
    o.z = m.pos.z;
    d.x = (x - o.x) / l;
    d.y = (y - m.pos.y) / l;
    d.z = (z - o.z) / l;
    return clamp((this.world.physics.sweep(o, d, l + 0.4, 0.1, true) - l - 0.12) / 0.26);
  }
  /** Where there is most room for them in the picture, as an angle from its middle. */
  private aside = 0;
  /** Metres of free ground there; `wide` is half the width of the picture one metre away. */
  private room(dt: number, m: Moment, fx: number, fz: number, wide: number, most: number): number {
    const { o, d } = this;
    let best = 0,
      to = 0,
      top = -1;
    o.x = m.pos.x;
    o.y = m.pos.y + 0.3;
    o.z = m.pos.z;
    d.y = 0;
    for (let i = 0; i < 5; i++) {
      const a = ((i + 1) >> 1) * (i & 1 ? 0.31 : -0.31) * Math.atan(wide),
        s = Math.sin(a),
        c = Math.cos(a);
      d.x = fx * c + fz * s;
      d.z = fz * c - fx * s;
      const r = this.world.physics.sweep(o, d, most + 0.6, 0.1, true) - 0.6, // the eyes are ahead of its middle, and it is not to touch the wall
        v = Math.min(1, r / most) - 0.3 * Math.abs(a) + (Math.abs(a - this.aside) < 0.1 ? 0.08 : 0);
      if (v <= top) continue;
      top = v;
      to = a;
      best = r;
      if (!i && r >= most) break; // straight ahead there is room enough
    }
    this.aside = this.needle < 0.1 ? to : damp(this.aside, to, 5, dt);
    return best;
  }

  /* ---------------------------------------------------------------- the light */
  private draw(dt: number, m: Moment): void {
    const A = this.arrows,
      L = this.world.lead,
      all = smooth(0, 1, this.k) * smooth(0, 1, this.far),
      turn = smooth(0, 1, this.needle);
    let any = false;
    if (this.k <= 0) this.drop();
    for (let i = 0; i < ARROWS; i++) {
      const a = A[i];
      if (i < LYING) {
        if (a.on && a.wait > 0) a.wait -= dt;
        else a.k = clamp(a.k + (a.on ? dt / 0.45 : -dt / 0.35));
      }
      a.a = smooth(0, 1, a.k) * all * (i < LYING ? 1 - turn : turn);
      if (a.a > 0.002) any = true;
      // the stream: each one flares up a moment after the one before it and dies down slowly
      const u = this.t * 1.05 - a.nr * 0.2,
        q = u - Math.floor(u),
        glow = m.calm ? 0.85 : 0.55 + 0.7 * smooth(0, 0.14, q) * (1 - smooth(0.14, 0.8, q));
      // right before the lens they would grow out of the picture
      const e = m.cam.position,
        near = i < LYING ? clamp(Math.hypot(a.x - e.x, a.y - e.y, a.z - e.z) / 3.4, 0.5, 1) : 1;
      L.set(i, a.x, a.y, a.z, a.size, a.dx, a.dz, a.a * glow, a.rise, near);
    }
    if (any || L.arrows.visible) L.show(any);
  }
}
