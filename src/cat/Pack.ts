import * as THREE from 'three';
import { CONFIG } from '../config';
import { damp, dampAngle, lerp, smooth, wrapAngle } from '../core/util';
import type { P2 } from '../world/Terrain';
import type { World } from '../world/World';
import { Approach } from './Approach';
import type { CatController } from './CatController';
import { Den, type Berth, type Room } from './Den';
import type { Friend } from './Friend';

const W = CONFIG.world,
  STEP = 0.22;
/** What the way and the pack need to know about the cat in front. */
export type Lead = Pick<CatController, 'pos' | 'yaw' | 'speed' | 'grounded'>;
/** A point of the way, and the direction it was walked in. To its left lies (dz, -dx). */
export interface Spot {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
}
const spot = (): Spot => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 });

/** The way the hero took, a point every few steps, the newest first. */
export class Wake {
  readonly p: THREE.Vector3[] = [];
  /** The way he goes on, seen from where he stands; turning on the spot does not change it. */
  yaw = 0;
  add(hero: Lead, dt = 0): void {
    if (!this.p.length) this.yaw = hero.yaw;
    else if (hero.speed > 0.35) this.yaw = dampAngle(this.yaw, hero.yaw, 7, dt);
    const l = this.p,
      last = l[0];
    if (last && Math.hypot(last.x - hero.pos.x, last.z - hero.pos.z) < STEP && Math.abs(last.y - hero.pos.y) < 0.6) return;
    const v = l.length > 90 ? l.pop()! : new THREE.Vector3();
    v.copy(hero.pos);
    // a leap is no path: friends run on below it
    if (!hero.grounded && last) v.y = last.y;
    l.unshift(v);
  }
  clear(): void {
    this.p.length = 0;
  }
  /** Forgets everything before the last step of which `f` is true. */
  cut(f: (p: THREE.Vector3) => boolean): void {
    const i = this.p.findIndex(f);
    if (i >= 0) this.p.length = i + 1;
  }
  private point(hero: Lead, s: number, o: { x: number; y: number; z: number }): void {
    let a = hero.pos,
      left = s;
    for (const b of this.p) {
      const d = Math.sqrt((b.x - a.x) ** 2 + (b.z - a.z) ** 2);
      if (d >= left && d > 0) {
        const k = left / d;
        o.x = lerp(a.x, b.x, k);
        o.y = lerp(a.y, b.y, k);
        o.z = lerp(a.z, b.z, k);
        return;
      }
      left -= d;
      a = b;
    }
    // before the first step he is thought to have come straight along
    o.x = a.x - Math.sin(this.yaw) * left;
    o.y = a.y;
    o.z = a.z - Math.cos(this.yaw) * left;
  }
  private a = { x: 0, y: 0, z: 0 };
  /** The way `s` metres behind the hero, or ahead of him when `s` is negative. */
  at(hero: Lead, s: number, o: Spot): Spot {
    const a = this.a;
    o.dx = Math.sin(this.yaw);
    o.dz = Math.cos(this.yaw);
    if (s <= 0) {
      o.x = hero.pos.x - o.dx * s;
      o.y = hero.pos.y;
      o.z = hero.pos.z - o.dz * s;
      return o;
    }
    // its direction from half a body before to half a body behind
    this.point(hero, Math.max(0, s - 0.3), a);
    this.point(hero, s + 0.3, o);
    const x = a.x - o.x,
      z = a.z - o.z,
      d = Math.hypot(x, z);
    if (d > 0.05) {
      o.dx = x / d;
      o.dz = z / d;
    }
    this.point(hero, s, o);
    return o;
  }
  private q = spot();
  /** Where somebody is in terms of the way: metres behind the hero and metres to the left of it. */
  find(hero: Lead, p: { x: number; z: number }, o: { s: number; side: number }): void {
    let best = Math.hypot(hero.pos.x - p.x, hero.pos.z - p.z),
      s = 0,
      at = 0,
      a = hero.pos;
    for (let i = 0; i < this.p.length; i++) {
      const b = this.p[i];
      s += Math.sqrt((b.x - a.x) ** 2 + (b.z - a.z) ** 2); // no Math.hypot: ninety points a time, and each call of it leaves waste
      a = b;
      // newer steps win, for he may have walked in a loop
      const d = Math.sqrt((b.x - p.x) ** 2 + (b.z - p.z) ** 2) + i * 0.012;
      if (d < best) {
        best = d;
        at = s;
      }
    }
    const q = this.at(hero, at, this.q),
      x = p.x - q.x,
      z = p.z - q.z;
    o.s = at - (x * q.dx + z * q.dz);
    o.side = x * q.dz - z * q.dx;
  }
}

/** Places in the pack: metres to the left of the hero's way, metres behind him. The nearer ones are taken first. */
type Places = readonly (readonly [number, number])[];
/** Fanned out on both sides, so that you see him and all of them and the way ahead stays free. */
const WIDE: Places = [
    [-0.82, 0.42],
    [0.86, 0.66],
    [-1.5, 0.86],
    [1.54, 1.08],
  ],
  /** An upright screen is narrow but deep. */
  TALL: Places = [
    [-0.58, 0.52],
    [0.62, 0.78],
    [-0.52, 1.52],
    [0.56, 1.78],
  ],
  /** Through his own eyes: beside him, near enough to see them run along. */
  EYES: Places = [
    [-0.86, -0.42],
    [0.9, -0.2],
    [-1.62, -0.1],
    [1.66, 0.2],
  ],
  /** With a wall on the other side. */
  FLANK: Places = [
    [0.84, 0.42],
    [1.5, 0.84],
    [0.9, 1.44],
    [1.56, 1.86],
  ];
/** On bridges and between walls: one after the other. */
const FILE = { first: 0.95, next: 0.85, side: 0.1 };
/**
 * Places in the ending, where all of them are seen from behind the hero and a little to his right: metres to his left, metres ahead
 * of him. An upright screen shows little beside him, so one of them sits behind the others. Each can be reached without pushing past.
 */
const ROUND: Places = [
    [0.56, 0.1],
    [-0.6, 0.14],
    [1.14, 0.42],
    [-1.2, 0.5],
  ],
  DEEP: Places = [
    [-0.56, 0.1],
    [0.56, 0.3],
    [-1.2, 0.56],
    [-0.94, -0.85],
  ];
/** Half the train with room for a nose, from the middle of the rails; the engine's buffers and the end of the last car along them. */
const RAIL = { near: 1.22, front: 1.0, end: 6.4, v: 1.15 };
/** Under a roof: how far from the hero each of them likes to lie. Four at the same distance would look like an audience. */
const LIKE = [1.35, 2.1, 1.7, 2.5];
/** Who else moves about and is not to be walked through (tags in World.solids). */
const OTHERS = ['train', 'deer', 'snowman'];

export interface Seat extends Spot {
  /** Its place in terms of the way. */
  s: number;
  side: number;
  /** The way to look while sitting there; only the ending has an opinion about that. */
  face?: number;
  /** And there he only sits down once the hero has. */
  wait?: boolean;
  /** The house in which the place is, or out of which he comes: he walks there by the ways of cat/Den.ts, no faster than `pace`. */
  room?: Room;
  leaves?: boolean;
  pace?: number;
  /** It is his turn at the door. */
  first?: boolean;
  /** What he likes to look at while he lies there. */
  fire?: number;
}

/** The friends who come along, and who of them goes where. */
export class Pack {
  readonly line: Friend[] = [];
  readonly wake = new Wake();
  readonly seats: Seat[] = [0, 1, 2, 3].map(() => ({ ...spot(), s: 1, side: 0 }));
  /** The house the hero is in: they come in after him and lie down wherever they like. */
  roof?: Room;
  private den: Den;
  /** Metres of the way back to the door he has just come out of: nobody lines up inside behind him. */
  private sill = 1e9;
  /** Seconds the hero has tried to walk and has not got on. */
  held = 0;
  /** One of them who is indoors may see the floor there, see room(). */
  private within = false;
  /** How open the land is to the left and to the right of the way, 0..1. */
  private open = [1, 1];
  private form: 'fan' | 'left' | 'right' | 'file' = 'fan';
  private mirror = 1;
  /** 0..1 for every seat: there is no room so far out. */
  private tuck = [0, 0, 0, 0];
  private t = 0;
  /** Runs only while he walks, so nobody shifts about on his seat. */
  private stroll = 0;
  private tall = 0;
  private eyes = 0;
  private lens = new THREE.Vector3();
  private view = new THREE.Vector3();
  private q = spot();
  private w = new THREE.Vector3();
  constructor(
    private world: World,
    readonly friends: Friend[],
  ) {
    this.den = new Den(world);
  }
  /** 0..1: how much of the view from behind is taken by friends who walk one after the other. */
  get queue(): number {
    return this.form === 'file' && !this.roof && this.line.length ? Math.min(1, 0.45 + 0.25 * this.line.length) : 0;
  }
  clear(): void {
    this.line.length = 0;
    this.wake.clear();
    this.move(undefined);
    this.round = this.wonder = undefined;
    for (const S of this.seats) S.face = undefined;
  }
  /** The hero has gone in or out: whatever they had chosen before is of no use any more. */
  private move(to: Room | undefined): void {
    this.roof = to;
    this.first = undefined;
    for (const b of this.den.berths) b.room = undefined;
    for (const S of this.seats) S.room = undefined;
  }
  /** While it is set they sit around the hero instead of following him: their places, and which way he looks. */
  private round?: { at: { x: number; z: number }[]; yaw: number; mid: { x: number; z: number }; ways: Approach };
  /** Something high up that everybody looks at. */
  wonder?: { x: number; y: number; z: number };
  /**
   * Everybody settles down around the hero, who sits at `p` and looks along `yaw`. `tall`: 1 for upright screens. After a jump in the
   * dark (`afar`) they are there with him, a few steps before their places. `man`: where the snowman will stand.
   */
  gather(p: THREE.Vector3, yaw: number, tall: number, afar: boolean, man?: { x: number; z: number }): void {
    this.move(undefined);
    const l = this.line,
      s = Math.sin(yaw),
      c = Math.cos(yaw),
      N = this.world.nav,
      // that grid is coarse: beside something solid the thing itself is asked, or a way leads against its edge
      free = (x: number, z: number): boolean =>
        N.isFree(x, z) &&
        this.den.doorless(x, z) &&
        ((N.isFree(x + 0.5, z) && N.isFree(x - 0.5, z) && N.isFree(x, z + 0.5) && N.isFree(x, z - 0.5)) ||
          !this.world.physics.blockedAt(x, this.world.floorAt(x, z) + 0.1, z, 0.17, 0.5, true)),
      take = (n: number[]): void => {
        const at = n.map((i) => {
          const left = lerp(ROUND[i][0], DEEP[i][0], tall),
            ahead = lerp(ROUND[i][1], DEEP[i][1], tall);
          return { x: p.x + s * ahead + c * left, z: p.z + c * ahead - s * left };
        });
        // the lens comes to rest a little to his right, see Ending.start()
        this.round = { at, yaw, mid: { x: p.x, z: p.z }, ways: new Approach(p, yaw, at, [-0.55, lerp(3.2, 4.4, tall)], man, free) };
        if (!afar) for (let pass = 0; pass < 3; pass++) this.trade(0);
      };
    take(l.map((_f, i) => i));
    if (afar) {
      const { at } = this.round!;
      this.wake.clear();
      l.forEach((f, i) => f.put(at[i].x - s * 2.4, at[i].z - c * 2.4, yaw));
      return;
    }
    // where one side stays empty it is the one that nobody comes from
    if (l.length === 1 || (l.length === 3 && tall < 0.5)) {
      const was = { line: [...l], round: this.round!, sum: this.sum() };
      take(l.length === 1 ? [1] : [0, 1, 3]);
      if (this.sum() >= was.sum) {
        l.splice(0, l.length, ...was.line);
        this.round = was.round;
      }
    }
    for (const f of l) f.called();
    this.fetch();
  }
  /** Whoever is far away and out of the picture comes from beside the lens; and then others may be nearer to his place. */
  private fetch(): void {
    let any = false;
    for (const f of this.line) {
      const at = this.seen(f.pos) && !this.walled(f.pos) ? undefined : this.wings(f);
      if (!at) continue;
      any = true;
      f.enter(at.x, at.z, this.round!.mid);
    }
    if (any) for (let pass = 0; pass < 3; pass++) this.trade(0);
  }
  /** Somebody who came along is still in there. */
  indoors(id: Room['id']): boolean {
    return this.line.some((f) => this.den.within(f.pos)?.id === id);
  }
  /** In a house, and not to be seen through its open door either. */
  private walled(p: THREE.Vector3): boolean {
    const r = this.den.within(p),
      c = this.lens;
    if (!r || this.den.at(c)) return false;
    const a = this.den.before(r, c),
      b = this.den.before(r, p);
    if (b > -0.8 || a < 0.3) return false;
    const k = a / (a - b),
      x = lerp(c.x, p.x, k) - r.door.x,
      z = lerp(c.z, p.z, k) - r.door.z;
    return Math.abs(x * r.out.z - z * r.out.x) > 1.3;
  }
  /** In the last picture, or almost. */
  private seen(p: THREE.Vector3): boolean {
    this.ball.center.copy(p).y += 0.3;
    return this.frame.intersectsSphere(this.ball);
  }
  private frame = new THREE.Frustum();
  private ball = new THREE.Sphere(new THREE.Vector3(), 0.9);
  private m4 = new THREE.Matrix4();
  /** What the way to place `i` costs a friend, squared: a long one for one of them is worse than two short ones. */
  private way(f: Friend, i: number): number {
    const { at, ways } = this.round!;
    return (ways.rest(i, f.pos) ?? 3 + 1.2 * Math.hypot(f.pos.x - at[i].x, f.pos.z - at[i].z)) ** 2;
  }
  private sum(): number {
    return this.line.reduce((a, f, i) => a + this.way(f, i), 0);
  }
  /** Two of them change their places around the hero if that saves both of them together more than `worth`: nobody crosses or blocks. */
  private trade(worth: number): void {
    const l = this.line,
      way = (f: Friend, i: number): number => this.way(f, i);
    for (let i = 0; i < l.length; i++)
      for (let k = 0; k < i; k++) if (way(l[i], k) + way(l[k], i) + worth < way(l[i], i) + way(l[k], k)) [l[i], l[k]] = [l[k], l[i]];
  }
  /** In the ending and under a roof: where to go next on the way to its place. False while that is not known. */
  aim(f: Friend, o: { x: number; z: number }): boolean {
    const i = this.line.indexOf(f),
      R = this.round;
    if (!R) return !!this.seats[i]?.room && this.den.aim(this.den.berths[f.i], f.pos, o);
    if (!R.ways.aim(i, f.pos, o)) return false;
    if (o.x === R.at[i].x && o.z === R.at[i].z) {
      o.x = this.seats[i].x;
      o.z = this.seats[i].z;
    }
    return true;
  }
  /**
   * In the ending: a place out of the picture, beside or behind the lens, for somebody who would have to run too far. He comes into
   * the picture from there on his own feet.
   */
  private wings(f: Friend): { x: number; z: number } | undefined {
    const R = this.round!,
      k = this.line.indexOf(f),
      l = Math.hypot(this.view.x, this.view.z) || 1,
      vx = this.view.x / l,
      vz = this.view.z / l;
    let best = (R.ways.rest(k, f.pos) ?? 99) - 1.5,
      out: { x: number; z: number } | undefined;
    if (best < 5) return undefined;
    for (const back of [1.3, 2, 2.8])
      for (const side of [-0.9, 0.9, -1.6, 1.6, -2.3, 2.3]) {
        const x = this.lens.x - vx * back - vz * side,
          z = this.lens.z - vz * back + vx * side,
          d = R.ways.rest(k, { x, z });
        if (d === undefined || d >= best || this.rails(x, z) || this.room(x, z, this.world.floorAt(x, z)) === undefined) continue;
        if (this.others(x, z) < 0.6 || this.friends.some((c) => c !== f && Math.hypot(c.pos.x - x, c.pos.z - z) < 0.9)) continue;
        best = d;
        out = { x, z };
      }
    return out;
  }
  join(f: Friend): void {
    this.line.push(f);
  }
  part(f: Friend): void {
    this.line.splice(this.line.indexOf(f), 1);
  }

  /** Call after the hero has moved. `cam` is the camera of the last picture. */
  update(dt: number, hero: CatController, indoors: boolean, cam: THREE.PerspectiveCamera, firstPerson: boolean): void {
    const n = this.line.length;
    this.wake.add(hero, dt);
    this.held = hero.will && !this.round && hero.speed < 0.25 ? this.held + dt : 0;
    this.lens.copy(cam.position);
    cam.getWorldDirection(this.view);
    this.frame.setFromProjectionMatrix(this.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    if (this.round) {
      if ((this.t -= dt) < 0) {
        this.t = 0.4;
        this.fetch();
        this.trade(8); // somebody sits in the way of another: he moves up and leaves him his place
      }
      for (const f of this.line) this.wake.find(hero, f.pos, f.along);
      this.line.forEach((_f, i) => this.sit(hero, i));
    } else if (n) {
      if (hero.speed > 0.35) this.stroll += dt;
      this.tall = smooth(1.2, 0.75, cam.aspect);
      this.eyes = damp(this.eyes, firstPerson ? 1 : 0, 1.5, dt);
      this.den.explore(24);
      if ((this.t -= dt) < 0) {
        this.t = 0.12;
        this.sill = this.roof ? 1e9 : this.doorstep();
        if (!this.roof) this.survey(hero);
        for (const f of this.line) this.wake.find(hero, f.pos, f.along);
        if (hero.speed > 0.35 && !this.roof) this.arrange();
      }
      this.tend(dt, hero); // everybody knows his seat now
      const from = this.roof ? this.threshold() : 0;
      for (let i = 0; i < n; i++) {
        const S = this.seats[i];
        if (S.room) continue;
        const at = this.porch(hero, i);
        if (at) {
          this.wake.find(hero, at, S);
          this.wake.at(hero, S.s, S);
          S.x = at.x;
          S.z = at.z;
          S.face = undefined;
        } else if (from >= 0) this.place(hero, i, from);
        else {
          // nobody knows how he got in there: straight to the door
          const r = this.roof!;
          S.s = this.line[i].along.s;
          S.side = 0;
          S.x = r.door.x + r.out.x * 1.2;
          S.z = r.door.z + r.out.z * 1.2;
        }
      }
    }
    for (const f of this.friends) {
      const i = this.line.indexOf(f);
      if (i >= 0) this.wake.find(hero, f.pos, f.along);
      this.within = !!this.round && !!this.world.inside(f.pos);
      f.update(dt, hero, i < 0 ? undefined : this.seats[i], this);
    }
    this.within = false;
  }

  /* ---------------------------------------------------------------- under a roof */
  /** Who goes in, who comes out, and where everybody lies in between. */
  private tend(dt: number, hero: CatController): void {
    const D = this.den,
      r = D.at(hero.pos, this.roof),
      l = this.line;
    if (r !== this.roof) {
      // out again: what he did in there, and before that, is no way for anybody any more, or they would follow him back in
      if (!r) this.wake.cut((p) => !!this.world.inside(p));
      this.move(r);
    }
    this.take(dt);
    // one way per frame is enough
    let work = 1;
    for (let k = 0; k < l.length; k++) {
      const f = l[k],
        b = D.berths[f.i],
        S = this.seats[k],
        // clear of the open leaf as well before he goes his own way again
        own = D.within(f.pos) ?? (b.leaves && b.room && D.close(b.room, f.pos) && D.before(b.room, f.pos) < 1.35 ? b.room : undefined),
        to = r && (own === r || (!own && D.close(r, f.pos))) ? r : own;
      if (!to) {
        if (b.room) f.called();
        S.room = b.room = undefined;
        continue;
      }
      const leaves = to !== r;
      if (Math.hypot(b.x - f.pos.x, b.z - f.pos.z) < 0.35) b.tries = 0;
      if (b.room !== to || b.leaves !== leaves) {
        b.room = to;
        b.leaves = leaves;
        b.t = b.bad = b.since = b.tries = 0;
        b.left.fill(1e9);
        f.called();
        if (!leaves) this.lodge(b, f, hero);
      }
      const e = D.before(to, f.pos);
      // now that he has come to rest it is clear where there is room around him: whoever is not there yet looks again
      if (hero.speed > 0.3) b.calm = false;
      else if (!b.calm && !leaves && work > 0) {
        b.calm = true;
        if (Math.hypot(b.x - f.pos.x, b.z - f.pos.z) > 0.8) {
          work--;
          this.lodge(b, f, hero);
        }
      }
      b.since += dt;
      if (!leaves && this.unfit(b, f, hero)) {
        if ((b.bad += dt) > 0.45 + 0.3 * f.i && b.since > 1) this.lodge(b, f, hero);
      } else if (f.balked && !leaves) {
        // the first time they may change places, then he looks on this side of whoever is in the way, and in the end he stays
        if (b.tries++ || !this.swap(b, f)) this.lodge(b, f, hero);
      } else b.bad = Math.max(0, b.bad - dt);
      if ((b.t -= dt) < 0 && work > 0 && (leaves || Math.hypot(b.x - f.pos.x, b.z - f.pos.z) > 0.3)) {
        work--;
        b.t = 0.45;
        this.heed(to, f, hero);
        D.flow(b, f.pos);
      }
      S.room = to;
      S.leaves = leaves;
      S.fire = b.yaw;
      S.pace = this.pace(k, b, e);
      S.first = f === this.first;
      S.s = f.along.s;
      S.side = f.along.side;
      S.x = leaves ? to.door.x + to.out.x * 2.5 : b.x;
      S.z = leaves ? to.door.z + to.out.z * 2.5 : b.z;
    }
  }
  /** Two who stand in each other's way: each of them takes the place of the other, and nobody has to get past anybody. */
  private swap(b: Berth, f: Friend): boolean {
    f.balked = false;
    for (let i = 0; i < this.line.length; i++) {
      const o = this.line[i],
        q = this.den.berths[o.i];
      if (o === f || q.room !== b.room || q.leaves || Math.hypot(o.pos.x - f.pos.x, o.pos.z - f.pos.z) > 1.3) continue;
      if (Math.hypot(q.x - o.pos.x, q.z - o.pos.z) < 0.6) continue;
      [b.x, b.z, b.yaw, q.x, q.z, q.yaw] = [q.x, q.z, q.yaw, b.x, b.z, b.yaw];
      b.t = q.t = b.bad = q.bad = b.since = q.since = 0;
      f.called();
      o.called();
      return true;
    }
    return false;
  }
  /** Whose turn it is at the door, and for how long it has been. */
  private first?: Friend;
  private firstT = 0;
  /** Still has to go through the door of his room. */
  private due(b: Berth, f: Friend): boolean {
    const e = b.room ? this.den.before(b.room, f.pos) : 0;
    return !!b.room && (b.leaves ? e < 0.45 : e > -0.45);
  }
  /** Through the door they go one after the other: whoever is nearest to it. If he does not get on, it is somebody else's turn. */
  private take(dt: number): void {
    const l = this.line,
      B = this.den.berths,
      was = this.first,
      over = (this.firstT += dt) > 2;
    if (was && !over && l.includes(was) && this.due(B[was.i], was)) return;
    this.first = undefined;
    this.firstT = 0;
    let best = 1e9;
    for (const f of l) {
      const b = B[f.i];
      if (!this.due(b, f)) continue;
      const d = Math.hypot(f.pos.x - b.room!.door.x, f.pos.z - b.room!.door.z) + (over && f === was ? 5 : 0);
      if (d >= best || d > 8) continue;
      best = d;
      this.first = f;
    }
  }
  /** How fast he may go: he waits for his turn at the door, and inside he lets others who are closer than a cat's length go first. */
  private pace(k: number, b: Berth, e: number): number {
    const f = this.line[k],
      r = b.room!,
      p = f.pos;
    if (this.due(b, f)) {
      if (f === this.first) return b.leaves ? 3.4 : 3.2;
      const o = this.first,
        d = Math.hypot(p.x - r.door.x, p.z - r.door.z);
      if (o && d < 1.5 && Math.hypot(p.x - o.pos.x, p.z - o.pos.z) < 1.9) return 0;
      return b.leaves ? 3.2 : 3;
    }
    if (f.speed > 0.4)
      for (let i = 0; i < k; i++) {
        const o = this.line[i];
        if (this.seats[i].room === r && o.speed > 0.25 && Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < 0.8) return 0.8;
      }
    return e > -0.6 ? 3.2 : 2.3 + 0.15 * f.i;
  }
  /** His place is not right any more: the hero is there or has gone far away, or he would sit in the picture. */
  private unfit(b: Berth, f: Friend, hero: CatController): boolean {
    const there = Math.hypot(b.x - f.pos.x, b.z - f.pos.z) < 1.1,
      x = there ? f.pos.x : b.x,
      z = there ? f.pos.z : b.z,
      d = Math.hypot(x - hero.pos.x, z - hero.pos.z);
    if (hero.speed > 0.3) return d > 4 + 0.35 * f.i;
    return d < 0.62 || d > 3.5 + 0.3 * f.i || !!this.hides(x, z, hero) || this.fills(x, z, hero.pos, d);
  }
  /** Through the hero's own eyes: so close before them that there is nothing else to see. */
  private fills(x: number, z: number, p: { x: number; z: number }, d: number): boolean {
    if (this.eyes < 0.5 || d > 1.5) return false;
    return (x - p.x) * this.view.x + (z - p.z) * this.view.z > 0.2 * d * Math.hypot(this.view.x, this.view.z);
  }
  private soon = { x: 0, z: 0 };
  /** Looks for a place to lie: near the hero but not at his feet, not in his way, not in the picture, and not in a row with the others. */
  private lodge(b: Berth, f: Friend, hero: CatController): void {
    const r = b.room!,
      D = this.den,
      p = hero.pos,
      H = this.soon,
      end = hero.path[hero.path.length - 1];
    // where he will be when they get there
    H.x = end ? end[0] : p.x + Math.sin(hero.yaw) * hero.speed * 0.8;
    H.z = end ? end[1] : p.z + Math.cos(hero.yaw) * hero.speed * 0.8;
    if (D.before(r, H) > -0.6 || !D.free(r, H.x, H.z)) {
      H.x = p.x;
      H.z = p.z;
    }
    const mx = H.x - p.x,
      mz = H.z - p.z,
      here = Math.hypot(mx, mz) < 1,
      dx = r.door.x - H.x,
      dz = r.door.z - H.z,
      dl = dx * dx + dz * dz || 1,
      nx = Math.sin(hero.yaw),
      nz = Math.cos(hero.yaw),
      salt = f.i * 3.7 + Math.floor(this.stroll),
      cosy = r.id === 'home' && Math.hypot(H.x + 3.1, H.z - 4) < 1.6;
    // how far everything is from where he stands, with somebody in his way or not
    this.heed(r, f, hero, b.tries ? 6 : 1);
    D.flow(b, f.pos, true);
    const found = D.choose(b, (x, z, far) => {
      const ax = x - H.x,
        az = z - H.z,
        d = Math.hypot(ax, az);
      if (d < 0.9) return undefined;
      let c = 0.55 * (d - LIKE[f.i]) ** 2;
      for (const o of this.friends) {
        if (o === f) continue;
        const q = D.berths[o.i],
          at = q.room === r && !q.leaves ? q : o.pos,
          e = Math.hypot(x - at.x, z - at.z);
        if (e < 0.8) return undefined;
        if (at !== q || e > 6) continue;
        c += 1.1 * smooth(1.4, 0.8, e);
        // not all of them along the same side of the aisle
        if (r.id === 'church') c += 1.3 * smooth(0.6, 0.3, Math.abs(x - at.x)) * smooth(3.2, 2, Math.abs(z - at.z));
        const od = Math.hypot(at.x - H.x, at.z - H.z);
        c += 0.5 * smooth(0.3, 0, Math.abs(d - od));
        c += 0.4 * smooth(0.96, 1, (ax * (at.x - H.x) + az * (at.z - H.z)) / (d * od || 1));
      }
      if (this.hides(x - mx, z - mz, hero)) c += 4;
      else if (this.fills(x, z, H, d)) c += 3;
      if (here && this.seen(this.w.set(x, r.y, z))) c -= this.eyes > 0.5 ? 1.2 : 0.6;
      // not under his nose, and not on his way to the door
      const n = (ax * nx + az * nz) / d;
      if (d < 1.3 && n > 0.85) c += 0.8;
      const t = Math.min(1, Math.max(0, (ax * dx + az * dz) / dl));
      c += 1.8 * smooth(0.75, 0.35, Math.hypot(ax - dx * t, az - dz * t)) + 2.5 * smooth(0.7, 0.4, D.aisle(r, x, z));
      // when he falls asleep by the fire, the lens comes to look at him from there: Play.fireside()
      if (cosy && d < 2.8 && (ax * 0.97 - az * 0.23) / d > 0.75) c += 3;
      const u = Math.sin(x * 12.9 + z * 78.2 + salt) * 437.5;
      return c + 0.4 * (u - Math.floor(u)) + 0.2 * far;
    });
    const same = found && Math.hypot(b.x - f.pos.x, b.z - f.pos.z) < 0.4;
    if (!found) {
      b.x = f.pos.x;
      b.z = f.pos.z;
    }
    // some of them would rather look into the fire
    b.yaw = r.id === 'home' && (f.i + salt) % 2 < 1 && Math.hypot(b.x + 2, b.z - 4) < 1.7 ? Math.atan2(-4.3 - b.x, 4 - b.z) : undefined;
    b.since = b.t = 0;
    // nothing better to be had: he stays there for a while
    b.bad = same || !found ? -3 : 0;
    f.called();
  }
  /** What the way of `f` leads round: the hero, the line of sight to him, and whoever lies about. */
  private heed(r: Room, f: Friend, hero: Lead, k = 1): void {
    const D = this.den,
      p = hero.pos;
    D.clear();
    // whoever has settled there stays: nobody plans to squeeze past him
    D.avoid(r, p.x, p.z, 0.4, 0.85, (hero.speed < 0.3 ? 20 : 8) * k);
    // through his own eyes a cat right before them is all there is to see
    if (this.eyes > 0.5) D.avoid(r, p.x + this.view.x * 0.75, p.z + this.view.z * 0.75, 0.4, 0.8, 8);
    for (const o of this.friends) if (o !== f && o.speed < 0.4) D.avoid(r, o.pos.x, o.pos.z, 0.35, 0.7, (o.speed < 0.05 ? 14 : 5) * k);
    if (D.before(r, f.pos) > -0.3) return;
    const x = this.lens.x - p.x,
      z = this.lens.z - p.z,
      n = Math.floor(Math.hypot(x, z) / 0.4);
    for (let i = 1; i <= n; i++) D.avoid(r, p.x + (x * i) / n, p.z + (z * i) / n, 0.25, 0.55, 3);
  }
  /** Somebody is on his way through this door: how far from it he is, or undefined when it may be shut. */
  passing(id: Room['id']): Friend | undefined {
    let best = 1e9,
      who: Friend | undefined;
    for (let i = 0; i < this.line.length; i++) {
      const S = this.seats[i],
        f = this.line[i];
      if (S.room?.id !== id) continue;
      const e = this.den.before(S.room, f.pos);
      // well clear of the leaf when it swings back
      const d = Math.hypot(f.pos.x - S.room.door.x, f.pos.z - S.room.door.z);
      if (S.leaves ? e > 1.4 : e < -0.6 && (d > 1.7 || f.speed < 0.1)) continue;
      // at rest beside the door, close to the wall
      if (!S.leaves && e < -0.3 && d > 1.7 && f.speed < 0.1) continue;
      if (d >= best) continue;
      best = d;
      who = f;
    }
    return who;
  }
  /** Height of the floor for somebody who walks through that house. */
  boards(r: Room, x: number, z: number): number | undefined {
    return this.den.floor(r, x, z);
  }
  /** The nearest place in or before that house where there is room for a cat. */
  refuge(r: Room, p: { x: number; z: number }, o: { x: number; z: number }): void {
    this.den.refuge(r, p, o);
  }
  private waiting: ({ x: number; z: number } | undefined)[] = [];
  /**
   * While he stands in a doorway or right before it, a place beside his way would be in the wall or in the room, and nobody goes in
   * before him. So whoever is out there has a place in front of the door instead, and keeps it until he walks on.
   */
  private porch(hero: Lead, i: number): { x: number; z: number } | undefined {
    const r = this.roof || hero.speed > 0.3 ? undefined : this.den.sill(hero.pos),
      W = this.waiting,
      f = this.line[i],
      p = f.pos;
    if (!r) {
      W.length = 0;
      return undefined;
    }
    // he does not get there: another one
    if (f.balked) f.called();
    else if (W[i]) return W[i];
    const stays = this.den.before(r, p) > 0.9,
      o = stays ? { x: p.x, z: p.z } : { x: r.door.x + r.out.x * 1.6, z: r.door.z + r.out.z * 1.6 };
    this.den.wait(r, o, (x, z, side) => {
      const l = Math.hypot(x - p.x, z - p.z),
        d = Math.hypot(x - hero.pos.x, z - hero.pos.z);
      if (d < 0.85 || (stays && !this.den.direct(r, p, x, z))) return 9;
      if (W.some((q, k) => k !== i && q && Math.hypot(x - q.x, z - q.z) < 0.8)) return 9;
      // beside his way out rather than on it, and where nobody has to be pushed aside to get there
      let c = 0.6 * l + 0.4 * d + smooth(0.75, 0.35, side) + (this.hides(x, z, hero) ? 3 : 0);
      for (const q of [hero, ...this.line]) {
        const t = Math.min(1, Math.max(0, ((q.pos.x - p.x) * (x - p.x) + (q.pos.z - p.z) * (z - p.z)) / (l * l || 1)));
        if (q !== f && Math.hypot(p.x + (x - p.x) * t - q.pos.x, p.z + (z - p.z) * t - q.pos.z) < 0.5) c += 1.5;
      }
      return c;
    });
    return (W[i] = o);
  }
  /** Far enough from both houses that somebody may stay behind there: he would lock the hero in or out. */
  aloof(f: Friend): boolean {
    return this.den.aloof(f.pos);
  }
  /** How far back on his way the hero has come out of a house. */
  private doorstep(): number {
    const l = this.wake.p;
    let s = 0;
    for (let i = 0; i < l.length && s < 4.5; i++) {
      if (i) s += l[i].distanceTo(l[i - 1]);
      if (this.world.inside(l[i])) return s;
    }
    return 1e9;
  }
  /** Metres of the way he has made since he went through the door; -1 when it is no longer known. */
  private threshold(): number {
    const l = this.wake.p;
    let s = 0;
    for (let i = 0; i < l.length; i++) {
      if (i) s += l[i].distanceTo(l[i - 1]);
      if (!this.world.inside(l[i])) return s + 0.9;
    }
    return -1;
  }

  /** Looks at the ground beside the way, a little ahead of the hero and as far back as the friends are. */
  private survey(hero: Lead): void {
    const q = this.q;
    for (const side of [1, -1]) {
      let free = 0;
      for (let i = 0; i < 4; i++) {
        this.wake.at(hero, i ? Math.min(0.1 + (i - 1) * 0.75, this.sill - 0.4) : -0.3 - hero.speed * 0.5, q);
        // nobody has been there yet, and the ground may rise or fall on the way
        if (!i) q.y = this.world.physics.floor(q.x, q.y + 1.2, q.z, 4) ?? q.y;
        // a wall may be thin: step by step outwards
        const y = this.room(q.x + q.dz * side * 0.45, q.z - q.dx * side * 0.45, q.y, 0.45),
          z = y === undefined ? y : this.room(q.x + q.dz * side * 0.85, q.z - q.dx * side * 0.85, y, 0.4);
        if (z !== undefined && !this.rails(q.x + q.dz * side * 0.85, q.z - q.dx * side * 0.85)) free += i ? 0.2 : 0.4;
      }
      const k = side > 0 ? 0 : 1;
      this.open[k] += (free - this.open[k]) * 0.55;
    }
    // it takes less to close a side than to open it, or they would dance past every lamp
    const wide = (k: number, was: boolean): boolean => this.open[k] > (was ? 0.62 : 0.86),
      l = wide(0, this.form === 'fan' || this.form === 'left'),
      r = wide(1, this.form === 'fan' || this.form === 'right');
    this.form = l && r ? 'fan' : l ? 'left' : r ? 'right' : 'file';
    // the outer ones need more room than that: along a fence they walk behind the inner ones
    for (let i = 2; i < this.line.length; i++) {
      this.want(i, this.o, false);
      this.wake.at(hero, this.o.s, q);
      const free = this.room(q.x + q.dz * this.o.side, q.z - q.dx * this.o.side, q.y, Math.abs(this.o.side)) !== undefined;
      this.tuck[i] += ((free ? 0 : 1) - this.tuck[i]) * 0.4;
    }
  }
  private want(i: number, o: { s: number; side: number }, tucked = this.tuck[i] > 0.5): void {
    const t = this.stroll;
    if (this.form === 'file') {
      o.s = FILE.first + i * FILE.next;
      o.side = i % 2 ? FILE.side : -FILE.side;
      return;
    }
    const e = this.eyes,
      k = this.tall;
    if (this.form === 'fan') {
      o.side = lerp(lerp(WIDE[i][0], TALL[i][0], k), EYES[i][0], e) * this.mirror;
      o.s = lerp(lerp(WIDE[i][1], TALL[i][1], k), EYES[i][1], e);
    } else {
      o.side = FLANK[i][0] * (this.form === 'left' ? 1 : -1) * lerp(1, 0.75, k);
      o.s = FLANK[i][1] * lerp(1, 1.25, k) - 0.5 * e;
    }
    if (tucked) {
      o.side *= 0.55;
      o.s += 0.75;
    }
    // nobody keeps step like a soldier
    o.side += 0.13 * Math.sin(t * 0.43 + i * 2.1);
    o.s += 0.16 * Math.sin(t * 0.31 + i * 1.3);
  }
  private o = { s: 0, side: 0 };
  private cost(f: Friend, i: number): number {
    this.want(i, this.o);
    return (f.along.s - this.o.s) ** 2 + (f.along.side - this.o.side) ** 2;
  }
  /** Whoever is nearer to a place takes it, so nobody has to push past the others. After a turn left and right change sides. */
  private arrange(): void {
    const l = this.line,
      n = l.length,
      sum = (): number => l.reduce((a, f, i) => a + this.cost(f, i), 0);
    if (this.form === 'fan') {
      const now = sum();
      this.mirror *= -1;
      if (sum() > now - 0.6) this.mirror *= -1;
    }
    for (let i = 0; i < n; i++)
      for (let k = 0; k < i; k++)
        if (this.cost(l[i], k) + this.cost(l[k], i) + 0.45 < this.cost(l[i], i) + this.cost(l[k], k)) [l[i], l[k]] = [l[k], l[i]];
  }
  /** Seat `i` around the hero, see gather(). */
  private sit(hero: Lead, i: number): void {
    const S = this.seats[i],
      R = this.round!,
      p = R.at[i];
    this.wake.find(hero, p, S);
    this.wake.at(hero, S.s, S);
    // while he still comes and turns round he needs more room than sitting there
    S.wait = Math.hypot(hero.pos.x - R.mid.x, hero.pos.z - R.mid.z) > 0.3 || Math.abs(wrapAngle(hero.yaw - R.yaw)) > 0.4;
    const x = Math.cos(R.yaw),
      z = -Math.sin(R.yaw),
      out = S.wait ? 0.4 * Math.sign((p.x - R.mid.x) * x + (p.z - R.mid.z) * z) : 0;
    S.x = p.x + x * out;
    S.z = p.z + z * out;
    // those on the outside turn in a little
    S.face = R.yaw + (i > 1 ? 0.22 : 0.08) * Math.sign((p.x - hero.pos.x) * -Math.cos(R.yaw) + (p.z - hero.pos.z) * Math.sin(R.yaw));
  }
  /** How far back seat `i` is; one who is still indoors keeps nobody back. */
  private back(i: number): number {
    return this.seats[i].room ? -9 : this.seats[i].s;
  }
  /** Works out where seat `i` is right now. */
  private place(hero: Lead, i: number, from: number): void {
    const S = this.seats[i],
      f = this.line[i],
      still = hero.speed < 0.3 && !this.roof;
    S.face = undefined;
    this.want(i, S);
    // whoever is still on the way to the house comes to its door first
    if (this.roof) S.s = S.side = 0;
    S.s += from + 0.05 * hero.speed;
    // whoever had to stay further back moves everybody behind him back as well
    if (this.roof) S.s = from;
    else if (i && this.form === 'file') S.s = Math.max(S.s, this.back(i - 1) + 0.8);
    else if (i > 1) S.s = Math.max(S.s, this.back(i - 2) + 0.3);
    if (S.s > this.sill - 0.6) {
      // the way behind him leads back into the house: beside him rather than in the doorway
      S.s = Math.max(-0.3, this.sill - 0.6);
      if (this.form === 'file') S.side = (i % 2 ? 1 : -1) * (0.8 + 0.35 * (i >> 1));
    }
    // nobody waits on the rails: rather a little further back
    for (let k = 0; k < 8; k++) {
      this.wake.at(hero, S.s, S);
      if (!this.rails(S.x + S.dz * S.side, S.z - S.dx * S.side)) break;
      S.s += 0.3;
    }
    S.x += S.dz * S.side;
    S.z -= S.dx * S.side;
    // at rest nobody sits between the lens and the hero, wherever the view has been turned to
    if (still) {
      const d = this.hides(S.x, S.z, hero, f.pos);
      if (d) {
        const ux = this.lens.x - hero.pos.x,
          uz = this.lens.z - hero.pos.z,
          l = Math.hypot(ux, uz) || 1;
        S.x += (-uz / l) * d;
        S.z += (ux / l) * d;
      }
    }
  }
  /**
   * How far somebody at x, z would have to step across the line of sight (to its left as seen from the hero) to leave the hero in view
   * and the lens free; 0 when he is in nobody's way. `now` decides to which side.
   */
  hides(x: number, z: number, hero: { pos: THREE.Vector3 }, now?: { x: number; z: number }): number {
    const c = this.lens,
      ux = c.x - hero.pos.x,
      uz = c.z - hero.pos.z,
      L = Math.hypot(ux, uz);
    if (L < 1) return 0;
    const from = ((x - hero.pos.x) * ux + (z - hero.pos.z) * uz) / L,
      t = L - from;
    if (from < 0.1 || t < -0.4) return 0;
    const side = (-(x - hero.pos.x) * uz + (z - hero.pos.z) * ux) / L,
      // near the hero as wide as two cats, near the lens as wide as the picture
      w = lerp(0.45 + 0.7 * Math.max(0, t), 0.32 + 0.3 * (t / L), smooth(0.9, 1.6, t));
    if (Math.abs(side) >= w) return 0;
    const here = now ? (-(now.x - hero.pos.x) * uz + (now.z - hero.pos.z) * ux) / L : side;
    return ((Math.abs(here) > 0.05 ? here : side) < 0 ? -1 : 1) * (w + 0.14) - side;
  }

  /**
   * The nearest place where a friend would be in nobody's way: not before the lens, not in a wall, not on top of anybody, and to be
   * reached without pushing past the others.
   */
  nook(f: Friend, hero: Lead): { x: number; z: number } | undefined {
    const p = f.pos;
    let best = 1e9,
      out: { x: number; z: number } | undefined;
    for (const r of [0.5, 0.8, 1.15, 1.6, 2.1]) {
      if (r >= best) break;
      for (let i = 0; i < 16; i++) {
        const dx = Math.sin((i * Math.PI) / 8),
          dz = Math.cos((i * Math.PI) / 8),
          x = p.x + dx * r,
          z = p.z + dz * r;
        let cost = r;
        for (let k = -1; k < this.friends.length; k++) {
          const o = k < 0 ? hero : this.friends[k];
          if (o === f) continue;
          const ox = o.pos.x - p.x,
            oz = o.pos.z - p.z,
            t = Math.min(r, Math.max(0, ox * dx + oz * dz));
          if (Math.hypot(o.pos.x - x, o.pos.z - z) < 0.68) cost = 1e9;
          else if (Math.hypot(ox - dx * t, oz - dz * t) < 0.42) cost += 1.2;
        }
        if (cost >= best || this.hides(x, z, hero) || this.rails(x, z) || this.room(x, z, p.y, r) === undefined) continue;
        if (this.den.within(this.w)) continue; // he would be sent out of that doorway again
        best = cost;
        out = { x, z };
      }
    }
    return out;
  }
  private side = { x: 0, z: 0 };
  /** A place for somebody tall who comes along: at the hero's side and a little ahead, on whichever side of the picture he is already. */
  flank(hero: { pos: THREE.Vector3 }, who: { x: number; z: number }): { x: number; z: number } {
    const p = hero.pos,
      x = this.lens.x - p.x,
      z = this.lens.z - p.z,
      l = Math.hypot(x, z) || 1,
      k = (((who.z - p.z) * x - (who.x - p.x) * z < 0 ? -1 : 1) * lerp(2.1, 1.35, this.tall)) / l;
    this.side.x = p.x - z * k - (x / l) * 0.9;
    this.side.z = p.z + x * k - (z / l) * 0.9;
    return this.side;
  }

  /* ---------------------------------------------------------------- the ground and who else is on it */
  /** Height of the floor at a point a cat can step to from height `y` and `run` metres away; undefined for walls, drops and houses. */
  room(x: number, z: number, y: number, run = 0.4): number | undefined {
    const w = this.world,
      f = w.physics.floor(x, y + 0.5, z, 1.5);
    // (a ray that begins inside something, a door for instance, ends where it began)
    if (f === undefined || f > y + 0.49 || Math.abs(f - y) > 0.14 + run * 0.75) return undefined;
    // the grid knows the open ground; on boards and steps above it the walls themselves are asked
    if (f - w.floorAt(x, z) > 0.2 ? w.physics.blockedAt(x, f + 0.3, z, 0.2, 0.3, true) : !w.nav.isFree(x, z)) return undefined;
    this.w.set(x, f + 0.05, z);
    return !this.within && w.inside(this.w) ? undefined : f;
  }
  /** On the railway, or so close that the train would brush against a cat. */
  rails(x: number, z: number): boolean {
    return Math.abs(Math.hypot(x - W.plaza.x, z - W.plaza.z) - W.rail) < RAIL.near;
  }
  /** The shortest way off them. */
  offRails(p: THREE.Vector3): number {
    const x = p.x - W.plaza.x,
      z = p.z - W.plaza.z,
      s = Math.hypot(x, z) > W.rail ? 1 : -1;
    return Math.atan2(x * s, z * s);
  }
  /** The train is there or will be before a cat has crossed. */
  trainAt(x: number, z: number, sec = 1.3): boolean {
    const h = this.world.trainHead,
      d = wrapAngle(Math.atan2(z - W.plaza.z, x - W.plaza.x) - Math.atan2(h.z - W.plaza.z, h.x - W.plaza.x)) * W.rail;
    return d > -RAIL.end - 0.4 && d < RAIL.front + 0.4 + RAIL.v * sec;
  }
  /** Metres to the nearest thing that moves by itself. */
  others(x: number, z: number): number {
    let d = 1e9;
    for (const t of OTHERS) d = Math.min(d, this.world.solids.distance(x, z, undefined, t));
    return d;
  }
  /** The direction in which there is most room between a cat and whatever is coming. */
  away(p: THREE.Vector3, to: number): number {
    let best = -1;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4,
        x = p.x + Math.sin(a) * 0.6,
        z = p.z + Math.cos(a) * 0.6,
        d = this.others(x, z);
      if (d <= best || this.room(x, z, p.y, 0.6) === undefined) continue;
      best = d;
      to = a;
    }
    return to;
  }
  /** Out of the picture behind the lens, on the way: where somebody who was left far behind comes back from. */
  backstage(hero: Lead, o: Spot): boolean {
    // nobody appears in the room: he comes in through the door like everybody else
    if (this.roof) {
      const any = this.den.porch(this.roof, o, (x, z) => !this.seen(this.w.set(x, this.world.floorAt(x, z), z)));
      if (any) o.y = this.world.floorAt(o.x, o.z);
      return any;
    }
    for (let s = 2.4; s < 14; s += 0.6) {
      this.wake.at(hero, s, o);
      if ((o.x - this.lens.x) * this.view.x + (o.z - this.lens.z) * this.view.z < -1) return true;
    }
    return false;
  }
  /** The points of a way for whoever stands at `a` round everything that is fixed, and with `all` round every cat that rests; none when there is no way. */
  around(a: THREE.Vector3, to: { x: number; z: number }, all = false): P2[] {
    const lie = this.friends
      .filter((o) => all && o.pos !== a && o.speed < 0.1)
      .map((o) => [o.pos.x, o.pos.z, 0.3] as [number, number, number]);
    const N = this.world.nav,
      way = N.path([a.x, a.z], [to.x, to.z], lie) ?? [];
    // close to a wall he first has to get to where the ways begin
    return N.isFree(a.x, a.z) ? way.slice(1) : way;
  }
  /** No wall on the straight way from `a` to x, z. */
  direct(a: THREE.Vector3, x: number, z: number): boolean {
    return this.world.nav.clear([a.x, a.z], [x, z]);
  }
}
