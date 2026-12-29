import * as THREE from 'three';
import { clamp, damp, lerp, smooth, wrapAngle } from '../core/util';
import type { P2 } from '../world/Terrain';
import type { World } from '../world/World';
import { busy, gaits, postureOf, settle, stand, stride, type Posture } from './Bearing';
import type { CatController } from './CatController';
import type { CatModel } from './CatModel';
import type { Room } from './Den';
import type { Pack, Seat, Spot } from './Pack';

const V = (): THREE.Vector3 => new THREE.Vector3(),
  /** A cat is longer than it is wide: middle of the head and of the rump along its axis, and the room both of them need. */
  ENDS = [0.36, -0.14],
  ROOM = 0.42,
  /** Metres it looks ahead along the way, and its best speed (a little more than yours, or it would never catch up). */
  LOOK = 1.3,
  FAST = 6.5,
  head = V(),
  next = { x: 0, z: 0 },
  q: Spot = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };

/**
 * A village cat: found asleep or sitting somewhere, it gets up, looks at you and comes along. It steers like a cat, with its nose
 * ahead and its own pace, makes room for you and for the others, and settles down next to you when you rest.
 */
export class Friend {
  readonly pos = V();
  yaw = 0;
  speed = 0;
  /** Has walked enough and goes home as soon as nobody looks; until you have gone far away it cannot be met again. */
  tired = false;
  /** Where it is in terms of the way you took: metres behind you, metres to the left of it. */
  readonly along = { s: 0, side: 0 };
  /** A paw has taken weight. */
  onStep?: (leg: number, at: THREE.Vector3) => void;
  private t = 0;
  private turnV = 0;
  private yawRate = 0;
  private rush = 0;
  private tilt = new THREE.Quaternion();
  private gait = gaits();
  private going = false;
  /** Seconds somebody has been in its way. */
  private jam = 0;
  private pause = 0;
  /** Seconds it has stood about. */
  private still = 0;
  /** How fast it really gets on, and where it was: pressed against a post its legs would go on walking. */
  private real = 0;
  private last = V();
  /** How near it has come to a place that waits for it, and for how long it has not come any nearer. */
  private best = 1e9;
  private vain = 0;
  private base = 0;
  private dodge = 0;
  private side = 1;
  /** Straight away from him instead, in that direction. */
  private flee?: number;
  private restYaw?: number;
  private lookT = 0;
  private look: 'you' | 'about' = 'you';
  private aside = 1;
  private glance = 1;
  private blinkT = 4;
  private met = false;
  private comes = false;
  /** Seconds it has hidden you from the camera, and seconds it has been far behind and out of sight. */
  private hiding = 0;
  private lost = 0;
  /** Lets the train pass. */
  private waits = false;
  /** Stands well enough where it is until you walk on, and seconds it has looked for something better while you rest. */
  private content = false;
  private fuss = 0;
  /** A place of its own choice, because it was in the way of the picture. */
  private nook?: { x: number; z: number };
  /** The straight way to its place is free and much shorter than yours was. */
  private short = false;
  private shortT = 0;
  /** The points of a way round something it could not get past. */
  private detour: P2[] = [];
  /** Did not get through to its place under a roof: it had better look for another one. */
  balked = false;
  /** The house it is walking about in, and who knows the floor there. */
  private room?: Room;
  /** The last place where there was room for it, or the nearest one. */
  private safe = { x: 0, z: 0 };
  private pack?: Pack;
  /** Everyone has their own idea of how long to stand before sitting down, and of the side to walk on. */
  private lazy: number;
  constructor(
    readonly i: number,
    readonly m: CatModel,
    private home: THREE.Vector3,
    private ry: number,
    private world: World,
  ) {
    this.lazy = 0.7 + i * 0.8;
    this.side = i % 2 ? 1 : -1;
    m.motion.onStep = (leg, at) => {
      // hind paws step into the prints of the forepaws; and the snow only remembers so many
      if (leg < 2 && this.comes && this.i < 2) this.mark(at);
      this.onStep?.(leg, at);
    };
    this.reset();
  }
  /** The first and the third of them are met asleep. */
  private get sleeper(): boolean {
    return this.i % 2 === 0;
  }
  /** What has pushed it from x, z to where it is now (World.giveWay) may have pushed it into a wall, and on to the other side of it. */
  hold(x: number, z: number): void {
    const p = this.pos,
      s = this.safe,
      o = this.m.root;
    if (!this.room || this.pack!.boards(this.room, p.x, p.z) !== undefined) return;
    if (Math.hypot(p.x - s.x, p.z - s.z) <= Math.hypot(x - s.x, z - s.z)) return;
    o.position.x += x - p.x;
    o.position.z += z - p.z;
    p.x = x;
    p.z = z;
    o.updateMatrixWorld(true);
  }
  /** Back where it was first met. */
  reset(): void {
    this.pos.copy(this.home);
    this.yaw = this.ry;
    this.speed = this.turnV = this.yawRate = this.rush = this.still = this.dodge = this.jam = this.pause = this.t = 0;
    this.hiding = this.lost = this.fuss = 0;
    this.going = this.met = this.tired = this.comes = this.short = this.waits = false;
    this.detour = [];
    this.content = false;
    this.nook = this.restYaw = undefined;
    this.base = this.home.y;
    this.m.snap(this.sleeper ? 'Sleep' : 'Sit', this.i * 1.1);
    this.m.eyesClosed = this.sleeper ? 1 : 0;
    stand(this.m, this.pos, this.yaw, this.tilt, 1, this.world.terrain);
  }
  /** Set down somewhere else while nobody looks, on its feet. */
  put(x: number, z: number, yaw: number): void {
    this.pos.set(x, this.world.floorAt(x, z), z);
    this.base = this.pos.y;
    this.yaw = yaw;
    this.speed = this.turnV = this.yawRate = this.rush = this.still = this.dodge = this.jam = this.pause = this.fuss = 0;
    this.detour = [];
    this.nook = this.restYaw = undefined;
    this.going = this.content = false;
    this.m.snap('Idle');
    this.m.eyesClosed = 0;
  }
  /** Close enough to notice you. */
  meets(hero: CatController): boolean {
    const d = this.pos.distanceTo(hero.pos);
    if (this.tired) {
      if (d > 14 && !this.m.root.visible) this.reset();
      return false;
    }
    return !this.met && d < 1.6;
  }
  greet(): void {
    this.met = true;
    this.t = 0;
    this.lookT = 2.5;
    this.look = 'you';
    this.m.eyesClosed = 0;
  }
  /** Seconds it has come along. */
  get since(): number {
    return this.t;
  }
  /** Its place is somewhere else from now on, as when the hero enters a house or the ending begins: whatever it was busy with is of no use any more. */
  called(): void {
    this.detour = [];
    this.nook = undefined;
    this.content = this.short = this.balked = false;
    this.jam = this.pause = this.fuss = 0;
  }
  /** Comes running into the picture from x, z, towards `to`. */
  enter(x: number, z: number, to: { x: number; z: number }): void {
    this.put(x, z, Math.atan2(to.x - x, to.z - z));
    this.speed = 3;
    this.going = true;
  }
  leave(): void {
    this.tired = true;
    this.going = false;
    this.speed = 0; // or the others would take him for somebody who is about to be gone
  }
  /** It has sat down where you want to pass: it gets up again and comes along a little further. */
  rise(): void {
    this.tired = false;
    this.t = 270;
    this.called();
  }

  /** `seat` is its place in the pack, or nothing while it stays at home. */
  update(dt: number, hero: CatController, seat: Seat | undefined, pack: Pack): void {
    const m = this.m,
      p = this.pos,
      s = m.root.scale.x,
      dx = hero.pos.x - p.x,
      dz = hero.pos.z - p.z,
      d = Math.hypot(dx, dz);
    this.t += dt;
    this.comes = !!seat;
    this.pack = pack;
    this.room = undefined;
    const roomy = !seat?.room || pack.boards(seat.room, p.x, p.z) !== undefined;
    this.real = damp(this.real, Math.min(FAST, Math.hypot(p.x - this.last.x, p.z - this.last.z) / Math.max(dt, 1e-3)), 6, dt);
    this.last.copy(p);
    if (roomy) {
      this.safe.x = p.x;
      this.safe.z = p.z;
    } else if (pack.boards(seat!.room!, this.safe.x, this.safe.z) === undefined) pack.refuge(seat!.room!, p, this.safe);
    if (!seat) {
      if (!this.met) this.atHome(dt, d);
      settle(m, this.met || !this.sleeper ? 'sit' : 'curl');
      this.gaze(dt, hero, d);
      this.finish(dt, 0, s, true);
      return;
    }
    this.missing(dt, hero, seat, pack);
    const up = postureOf(m.base) === 'stand' && !busy(m),
      lag = this.along.s - seat.s,
      // under a roof it has a place of its own and does not follow every step
      roof = seat.room,
      rest = Math.hypot(seat.x - p.x, seat.z - p.z),
      // he is indoors, and through the wall it seems to be close to his way: it still has to come round to the door
      apart = !!pack.roof && !roof && lag <= LOOK && rest > 0.5,
      hs = roof || apart ? 0 : hero.speed;
    this.room = roof;
    let v = 0,
      to = this.yaw,
      turning = false;
    // straight to its place, unless a corner or the way itself lies in between
    if ((this.shortT -= dt) < 0) {
      this.shortT = 0.35;
      this.short = lag > LOOK && Math.hypot(seat.x - p.x, seat.z - p.z) < lag * 0.75 && pack.direct(p, seat.x, seat.z);
    }
    // a place chosen for the picture is kept to the inch, and from close by the way there is known (cat/Approach.ts)
    const posed = seat.face !== undefined,
      // the same under a roof (cat/Den.ts)
      fixed = posed || !!roof,
      led = fixed && pack.aim(this, next);
    if (posed && !led && !this.detour.length && this.shortT === 0.35) this.detour = pack.around(p, seat);
    if (apart && !this.detour.length && this.shortT === 0.35 && !pack.direct(p, seat.x, seat.z)) {
      this.detour = pack.around(p, seat);
      this.shortT = 3;
    }
    const D = this.detour;
    while (D.length && (this.short || led || Math.hypot(D[0][0] - p.x, D[0][1] - p.z) < 0.45)) D.shift();
    const round = D.length > 0,
      far = round || (!fixed && lag > LOOK && !this.short);
    // in the way of the picture while everybody rests: that is worth getting up for, after a moment
    this.hiding = !fixed && hs < 0.3 && !far && pack.hides(p.x, p.z, hero) ? this.hiding + dt : 0;
    if (fixed || apart || hs > 0.4 || far || (this.nook && pack.hides(this.nook.x, this.nook.z, hero))) this.nook = undefined;
    else if (!this.nook && this.hiding > 0.8) {
      this.nook = pack.nook(this, hero);
      this.hiding = 0;
    }
    const own = fixed ? seat : this.nook;
    let tx = own?.x ?? seat.x,
      tz = own?.z ?? seat.z;
    if (round) [tx, tz] = D[0];
    // (beside a post there is no room for him: away from it first)
    else if (led) ({ x: tx, z: tz } = roomy ? next : this.safe);
    else if (far) {
      // along the way you took, on its own side of it where there is room, wide enough to pass the lens and not through it
      pack.wake.at(hero, this.along.s - LOOK, q);
      const o = Math.abs(seat.side) < 0.3 ? seat.side : Math.sign(seat.side) * Math.max(1.15, Math.abs(seat.side));
      tx = q.x + q.dz * o;
      tz = q.z - q.dx * o;
      if (pack.room(tx, tz, q.y, Math.abs(o)) === undefined) {
        tx = q.x;
        tz = q.z;
      }
    }
    const ex = tx - p.x,
      ez = tz - p.z,
      e = Math.hypot(ex, ez),
      ahead = ex * seat.dx + ez * seat.dz,
      across = ex * seat.dz - ez * seat.dx;
    const goal = fixed ? Math.hypot(seat.x - p.x, seat.z - p.z) : e,
      miss = fixed ? goal : far || this.short || own || apart ? e : Math.hypot(Math.max(0, ahead), across),
      // sitting comfortably it does not get up for a single step
      enough = posed
        ? this.content
          ? 0.7
          : 0.2
        : own
          ? roof && this.content
            ? 0.9
            : 0.3
          : apart
            ? 0.4
            : this.content || postureOf(m.base) !== 'stand'
              ? 1.3
              : this.still > 4
                ? 0.9
                : 0.5;
    this.pause -= dt;
    if (miss < 0.3) this.balked = false;
    if (hs > 0.4) this.content = false;
    if (this.t < 1.5) this.going = false;
    // somebody who is ahead of its place lets you go by
    else if (hs > 0.4 ? lag > -0.5 || (this.going && lag > -1.6) : miss > enough) this.going ||= this.pause <= 0;
    else if (hs > 0.4 || miss < (posed ? 0.09 : 0.17)) this.going = false;
    if (roof && !led) this.going = false; // it still has to find out which way
    // running to and fro before something that is in between leads nowhere: round it
    if (!this.going || fixed || round || hs > 0.4 || rest < this.best - 0.25) {
      this.best = this.going && !round ? rest : 1e9;
      this.vain = 0;
    } else if ((this.vain += dt) > 1.4 && rest > 1.2) {
      this.vain = 0;
      this.detour = pack.around(p, seat, this.balked);
      this.balked = true;
      this.short = false;
      this.shortT = 3;
    }
    // no way through at the moment: better wait a little than march on the spot
    const held = this.speed < 0.08 || (!posed && this.speed > 0.5 && this.real < 0.15);
    this.jam = this.going && held && up && !(roof && !seat.pace) && !(posed && Math.abs(this.turnV) > 0.5) ? this.jam + dt : 0;
    this.fuss =
      hs > 0.4 ? 0 : this.going && !far && !(fixed && (miss > (posed ? 1.2 : 0.8) || (roof && !seat.pace))) ? this.fuss + dt : this.fuss;
    if ((this.jam > 0.35 && !round && hs < 0.3 && miss < (posed ? 0.65 : 0.8)) || this.fuss > 3.5) {
      // the place is taken but this one is nearly as good, or it has tried for long enough: no need to push
      this.fuss = 1.5;
      this.going = false;
      this.content = true;
      this.nook = undefined;
    } else if (this.jam > (roof ? 0.6 : 1)) {
      this.going = false;
      this.jam = 0;
      this.pause = roof ? 0.1 + 0.1 * this.i : 0.8 + 0.3 * this.i;
      // still far from its place: something is in between that has to be walked round
      if (!led && Math.hypot(seat.x - p.x, seat.z - p.z) > 1.2) {
        this.detour = pack.around(p, seat, this.balked);
        this.short = false;
        this.shortT = 3;
      }
      this.balked = true;
    }
    this.waits = false;
    if (this.going) {
      turning = true;
      if (far || hs < 0.4) {
        to = Math.atan2(ex, ez);
        v = far
          ? clamp(hs * 0.9 + Math.max(lag, round ? 1.2 : 0, apart ? rest : 0) * 1.5, 0.8, FAST)
          : clamp(goal * 1.7, 0.5, this.nook ? 1.1 : FAST);
        // slow enough to get to the next point instead of running in circles around it
        if (round) v = Math.min(v, 1.2 + 2.5 * e);
        if (roof) v = Math.min(v, seat.pace!);
      } else {
        // it keeps your pace and drifts to its place on the way, never sideways
        const va = clamp(hs + ahead * 1.9, 0, FAST),
          vl = clamp(across * 1.9, -0.5 * va - 0.4, 0.5 * va + 0.4);
        to = Math.atan2(seat.dx * va + seat.dz * vl, seat.dz * va - seat.dx * vl);
        v = Math.hypot(va, vl);
      }
      // others close by bend its way a little, long before they touch; its own place it takes all the same
      const shy = 2.4 * (far ? 1 : smooth(0.25, 1, goal));
      let sx = Math.sin(to) * v,
        sz = Math.cos(to) * v;
      for (let i = -1; i < pack.friends.length; i++) {
        const o = i < 0 ? hero : pack.friends[i],
          ox = p.x - o.pos.x,
          oz = p.z - o.pos.z,
          c = Math.hypot(ox, oz);
        if (o === this || c > 0.95 || c < 1e-3) continue;
        const k = (shy * smooth(0.95, 0.45, c)) / c;
        sx += ox * k;
        sz += oz * k;
      }
      if (led) {
        // the way there keeps clear of them already: they push it aside, but never back
        const a = Math.sin(to),
          b = Math.cos(to),
          k = Math.max(0, v * (roof ? 0.2 : 0.8) - sx * a - sz * b);
        sx += a * k;
        sz += b * k;
      }
      const w = Math.hypot(sx, sz);
      if (w > 0.2) to = Math.atan2(sx, sz);
      v = Math.min(Math.max(v, 0.6), w);
      if (roof && !seat.pace) v = 0;
      if (!roof) [to, v] = this.course(hero, pack, to, v);
      else if (pack.boards(roof, p.x + Math.sin(to) * 0.4, p.z + Math.cos(to) * 0.4) === undefined) to = Math.atan2(ex, ez);
    }
    // you walk up to it: it steps aside before you touch
    const hx = Math.sin(hero.yaw),
      hz = Math.cos(hero.yaw);
    // (one who stands in his way in a narrow place has stopped him already)
    const facing = -(dx * hx + dz * hz) / Math.max(d, 1e-3),
      will = hero.will && !posed; // in the ending the story leads him
    if ((hero.speed > 0.4 || will) && d < 1.3 && facing > (will && d < 0.65 ? 0 : 0.55) && this.dodge <= 0) {
      this.dodge = 0.7;
      this.aside = -dx * hz + dz * hx > 0 ? 1 : -1;
      const x = p.x + hz * this.aside * 0.7,
        z = p.z - hx * this.aside * 0.7;
      if (roof) this.aside = this.giving(roof, hero, pack);
      else if (pack.room(x, z, p.y, 0.7) === undefined) this.aside *= -1;
    }
    // he cannot even turn, because somebody sits at his flank: everybody who is that close moves away from him
    if (pack.held > 0.3 && d < 0.95 && d > 0.01 && (this.dodge <= 0 || this.flee === undefined)) {
      const a = Math.atan2(-dx, -dz),
        ok = (b: number): boolean => {
          const x = p.x + Math.sin(b) * 0.45,
            z = p.z + Math.cos(b) * 0.45;
          return (roof ? pack.boards(roof, x, z) : pack.room(x, z, p.y, 0.45)) !== undefined;
        };
      this.dodge = 0.5;
      this.flee = a + ([0, 0.7, -0.7, 1.3, -1.3].find((o) => ok(a + o)) ?? 0);
    } else if (this.dodge <= 0) this.flee = undefined;
    if (this.dodge > 0) {
      this.dodge -= dt;
      to = hero.yaw + this.aside * 1.35;
      // no room to either side any more: on ahead of him
      if (roof && pack.boards(roof, p.x + Math.sin(to) * 0.4, p.z + Math.cos(to) * 0.4) === undefined) to = hero.yaw + this.aside * 0.4;
      if (this.flee !== undefined) to = this.flee;
      v = 1.6 + hero.speed * 0.5;
      turning = true;
    }
    // the train, or a snowman on his way: out of its path; and nobody stays on the rails
    const close = pack.others(p.x, p.z) < 0.42;
    if (close || (!this.going && hs < 0.4 && up && pack.rails(p.x, p.z))) {
      to = close ? pack.away(p, to) : pack.offRails(p);
      v = close ? 2.2 : 1.2;
      turning = true;
      if (close) this.pause = 0.6;
    }
    // room for everybody
    let px = 0,
      pz = 0,
      tight = 0;
    const fx = Math.sin(this.yaw),
      fz = Math.cos(this.yaw),
      all = pack.friends;
    for (let i = -1; i < all.length; i++) {
      const o = i < 0 ? hero : all[i];
      if (o === this || Math.abs(o.pos.x - p.x) > 2 || Math.abs(o.pos.z - p.z) > 2) continue;
      const gx = Math.sin(o.yaw),
        gz = Math.cos(o.yaw);
      // the ways under a roof lead round whoever rests there: only right before its nose is he in the way
      const cone = roof && o.speed < 0.1 ? 0.85 : 0.45;
      let deep = 0,
        ux = 0,
        uz = 0;
      for (const mine of ENDS)
        for (const theirs of ENDS) {
          const ax = o.pos.x + gx * theirs - p.x - fx * mine,
            az = o.pos.z + gz * theirs - p.z - fz * mine,
            c = Math.max(1e-3, Math.hypot(ax, az));
          // somebody ahead: no faster than they are
          // (nose to nose under a roof, one of them has to begin)
          if (
            mine > 0 &&
            v > 0 &&
            this.dodge <= 0 &&
            !(roof && i >= 0 && (seat.first || (i > this.i && this.jam > 0.4))) &&
            (ax * fx + az * fz) / c > cone
          )
            v = Math.min(v, Math.max(0, (c - ROOM - 0.06) * 5 + o.speed * Math.max(0, gx * fx + gz * fz)));
          if (ROOM - c > deep) {
            deep = ROOM - c;
            ux = ax / c;
            uz = az / c;
          }
        }
      // two that press against each other on their way: the one who has the other before him lets him go first
      if (
        !posed &&
        i >= 0 &&
        !seat.first &&
        this.dodge <= 0 &&
        deep > 0.05 &&
        o.speed > 0.2 &&
        ux * fx + uz * fz > (i < this.i ? -0.1 : 0.1)
      )
        v = roof ? Math.min(v, 0.3) : v * 0.6;
      if (deep > (up ? 0 : 0.12)) {
        const share = Math.min(1, 14 * dt);
        if (!posed && deep > 0.09) {
          // crossed over each other, one end pushes one way and the other end back again: apart from middle to middle
          const mx = o.pos.x + gx * 0.11 - p.x - fx * 0.11,
            mz = o.pos.z + gz * 0.11 - p.z - fz * 0.11,
            m = Math.hypot(mx, mz);
          if (m > 0.05) {
            ux = mx / m;
            uz = mz / m;
          }
          tight = Math.max(tight, deep - 0.07);
        }
        px -= ux * deep * share;
        pz -= uz * deep * share;
      }
    }
    // they give way with a step to the side, not like pieces on a board
    const shove = Math.hypot(px, pz),
      most = (0.65 + 0.15 * this.speed + (this.dodge > 0 ? 1.2 : 0) + (posed ? 0 : 22 * tight)) * dt;
    if (shove > most) {
      px *= most / shove;
      pz *= most / shove;
    }
    // where to look while resting: more or less at you, everyone a little differently
    this.still = this.speed < 0.1 && !this.going && this.dodge <= 0 ? this.still + dt : 0;
    if (this.still === 0) this.restYaw = undefined;
    else if (this.still > 0.35 && this.restYaw === undefined && d > 0.3) {
      // as far as there is room for its other end
      const a = seat.face ?? (roof && seat.fire) ?? Math.atan2(dx, dz) + Math.sign(this.along.side || this.side) * (0.3 + 0.12 * this.i),
        fits = (b: number): boolean =>
          this.footing(p.x - Math.sin(b) * 0.34, p.z - Math.cos(b) * 0.34) !== undefined &&
          this.footing(p.x + Math.sin(b) * 0.4, p.z + Math.cos(b) * 0.4) !== undefined;
      this.restYaw = a + ([0, 0.5, -0.5, 1, -1, 1.5, -1.5].find((o) => fits(a + o)) ?? 0);
    }
    const askew = Math.abs(wrapAngle((this.restYaw ?? this.yaw) - this.yaw));
    if (this.restYaw !== undefined && up && askew > (Math.abs(this.turnV) > 0.3 ? 0.06 : posed ? 0.15 : 0.9)) {
      to = this.restYaw;
      turning = true;
    }
    let want: Posture = 'stand';
    if (v === 0 && !turning && this.t > 1.5 && !(posed && seat.wait)) {
      const rest = this.still - (posed ? 0.45 + 0.3 * this.i : this.lazy * (roof ? 0.6 : 1));
      if (hero.asleep && rest > 1.5) want = 'curl';
      else if ((posed || (roof && !seat.leaves) || hero.resting || hero.idle > 4) && rest > 0)
        want = hero.resting === 'Loaf' || rest > (roof && seat.fire !== undefined ? 3 + this.i : 14) ? 'loaf' : 'sit';
    }
    settle(m, want);
    if (want === 'curl') m.eyesClosed = 1;
    // nose first, never sideways
    const diff = turning && up ? wrapAngle(to - this.yaw) : 0,
      rate = lerp(7.2, 5, smooth(1.5, 5, this.speed));
    this.turnV += clamp(clamp(diff * 8, -rate, rate) - this.turnV, -50 * dt, 50 * dt);
    this.yaw += this.turnV * dt;
    v = up ? v * Math.max(0, Math.cos(diff)) : 0;
    const was = this.speed;
    this.speed += clamp(v - was, -15 * dt, (this.dodge > 0 ? 16 : 11) * dt);
    this.rush = damp(this.rush, clamp((this.speed - was) / Math.max(dt, 1e-3), -20, 20), 12, dt);
    this.step(dt, Math.sin(this.yaw) * this.speed * dt + px, Math.cos(this.yaw) * this.speed * dt + pz);
    this.gaze(dt, hero, d, pack.wonder);
    this.finish(dt, this.speed, s, Math.abs(this.base - this.world.floorAt(p.x, p.z)) < 0.06);
  }
  /** Between walls and furniture: to which side it steps out of his way, in terms of 1.35 radians; less where it can only go on ahead. */
  private giving(r: Room, hero: CatController, pack: Pack): number {
    const p = this.pos,
      hx = Math.sin(hero.yaw),
      hz = Math.cos(hero.yaw),
      off = (p.x - hero.pos.x) * hz - (p.z - hero.pos.z) * hx;
    let best = -9,
      a = this.aside;
    for (const s of [1, -1, 0.6, -0.6, 0.2, -0.2]) {
      const b = hero.yaw + s * 1.35,
        sx = Math.sin(b),
        sz = Math.cos(b);
      let far = 0;
      while (far < 0.9 && pack.boards(r, p.x + sx * (far + 0.3), p.z + sz * (far + 0.3)) !== undefined) far += 0.3;
      if (!far) continue;
      const x = p.x + sx * far,
        z = p.z + sz * far;
      // how far from his line that is, how far it runs before him, and whether somebody is there already
      let v = Math.min(0.75, Math.abs(off + Math.sin(s * 1.35) * far)) * 2 + far * 0.3;
      for (const o of pack.friends) if (o !== this && Math.hypot(o.pos.x - x, o.pos.z - z) < 0.55) v -= 0.8;
      if (v <= best) continue;
      best = v;
      a = s;
    }
    return a;
  }
  /** Left behind far out of sight: it comes running from behind the lens instead of staying away. */
  private missing(dt: number, hero: CatController, seat: Seat, pack: Pack): void {
    const out = !!pack.roof && !seat.room,
      // as the crow flies when he is indoors: his way may lie right behind the wall
      lag = Math.max(this.along.s - seat.s, out ? Math.hypot(seat.x - this.pos.x, seat.z - this.pos.z) : -1e9);
    // on its way out of a house after somebody who is already far away
    const behind = seat.room ? (seat.leaves ? this.pos.distanceTo(hero.pos) : 0) : lag;
    // while he waits indoors, somebody who has got stuck out there is brought to the door a little sooner
    const most = seat.room ? 11 : pack.roof && this.real < 0.3 ? 3 : 6;
    this.lost = !this.m.root.visible && behind > most && this.t > 1.5 ? this.lost + dt : 0;
    // in the ending the pack sees to that
    if (seat.face !== undefined || this.lost < 0.6 || !pack.backstage(hero, q)) return;
    const o = Math.abs(seat.side) < 0.3 ? seat.side : Math.sign(seat.side) * 0.9,
      x = q.x + q.dz * o,
      z = q.z - q.dx * o,
      f = pack.room(x, z, q.y, Math.abs(o)),
      nearer = out || Math.hypot(x - hero.pos.x, z - hero.pos.z) < Math.hypot(this.pos.x - hero.pos.x, this.pos.z - hero.pos.z) - 1.5;
    if (
      f === undefined ||
      // beside the way that is the top of a fence, not a bridge
      (Math.abs(o) > 0.3 && f - this.world.floorAt(x, z) > 0.2) ||
      !nearer ||
      pack.rails(x, z) ||
      pack.friends.some((c) => c !== this && Math.hypot(c.pos.x - x, c.pos.z - z) < 0.9)
    )
      return;
    this.lost = 0;
    this.pos.set(x, f, z);
    this.base = f;
    this.yaw = Math.atan2(q.dx, q.dz);
    this.speed = Math.min(FAST, hero.speed);
    this.going = true;
    // a way round something back there would lead it away again
    this.detour = [];
    pack.wake.find(hero, this.pos, this.along);
  }
  /** Bends its course round walls and trees, or back to the way you took, which is known to be free; lets the train pass. */
  private course(hero: CatController, pack: Pack, to: number, v: number): [number, number] {
    const p = this.pos,
      r = 0.4 + this.speed * 0.13,
      free = (a: number, k: number): boolean => pack.room(p.x + Math.sin(a) * k, p.z + Math.cos(a) * k, p.y, k) !== undefined,
      x = p.x + Math.sin(to) * r,
      z = p.z + Math.cos(to) * r;
    // before the rails it looks for the train and stops in time; once on them it hurries across, or back if there is no way through
    const b = 0.5 + this.speed ** 2 / 22,
      ax = p.x + Math.sin(to) * b,
      az = p.z + Math.cos(to) * b;
    if (pack.rails(p.x, p.z)) {
      this.waits = pack.trainAt(p.x + Math.sin(to) * 0.8, p.z + Math.cos(to) * 0.8, 0.7);
      if (this.waits) return [pack.offRails(p), 1.6];
      v = Math.max(v, 1.8);
    } else if (pack.rails(ax, az) && pack.trainAt(ax, az, 2.2 / Math.max(1.4, v))) {
      this.waits = true;
      this.jam = 0;
      return [to, 0];
    }
    if (pack.others(x, z) < 0.3) return [to, 0];
    if (free(to, r)) return [to, v];
    for (const a of [0.6, -0.6, 1.1, -1.1]) if (free(to + a, r) && free(to + a, r * 2)) return [to + a, Math.min(v, 3.5)];
    pack.wake.at(hero, this.along.s - 0.7, q);
    return [Math.atan2(q.x - p.x, q.z - p.z), Math.min(v, 2.6)];
  }
  /** Moves by dx, dz if there is floor to stand on: what rises like a wall or falls away like one is no way for it. */
  private step(dt: number, dx: number, dz: number): void {
    const p = this.pos;
    if (dx || dz) {
      let x = p.x + dx,
        z = p.z + dz,
        f = this.footing(x, z);
      // past a corner rather than into it
      if (f === undefined && (f = this.footing(x, p.z)) !== undefined) z = p.z;
      else if (f === undefined && (f = this.footing(p.x, z)) !== undefined) x = p.x;
      // or slowly along whatever is round; pushed on to the edge of it there is room only a few steps further
      else if (f === undefined && !this.room)
        for (const a of [0, 0.8, -0.8, 1.5, -1.5]) {
          const s = Math.sin(a) * 0.6,
            c = Math.cos(a) * 0.6,
            k = Math.max(1, 0.1 / Math.hypot(dx, dz));
          x = p.x + dx * c + dz * s;
          z = p.z + dz * c - dx * s;
          f = this.footing(p.x + (x - p.x) * k, p.z + (z - p.z) * k);
          // but never up on to it
          if (f !== undefined && f > this.base + 0.08) f = undefined;
          if (f === undefined) continue;
          this.speed = Math.min(this.speed, 0.9);
          break;
        }
      if (f === undefined) {
        this.speed = 0;
        // pushed so close to a post that it cannot take a step in any direction: out of there sideways
        const P = this.world.physics,
          need = this.room ? 0 : P.press(p.x, p.y + 0.45, p.z, 0.2, P.walls);
        if (need > 0) {
          p.x += P.n.x * Math.min(need, 1.2 * dt);
          p.z += P.n.z * Math.min(need, 1.2 * dt);
        }
      } else {
        const rise = f - this.base;
        this.base = f;
        if (Math.abs(rise) < 0.01 + this.speed * dt * 1.2) p.y += rise;
        p.x = x;
        p.z = z;
      }
    }
    p.y = damp(p.y, this.base, 12, dt);
  }
  /** Height of the floor there, or nothing where it cannot go. */
  private footing(x: number, z: number): number | undefined {
    if (this.room) {
      const y = this.pack!.boards(this.room, x, z),
        s = this.safe;
      if (y !== undefined) return y;
      // pushed to where there is no room it has to get out of there again: back the way it came, or it would end up behind the wall
      const now = Math.hypot(this.pos.x - s.x, this.pos.z - s.z);
      return this.pack!.boards(this.room, this.pos.x, this.pos.z) === undefined && Math.hypot(x - s.x, z - s.z) < now
        ? this.base
        : undefined;
    }
    const w = this.world,
      f = w.physics.floor(x, this.pos.y + 0.45, z, 1.3) ?? w.floorAt(x, z);
    if (Math.abs(f - this.base) > 0.3) return undefined;
    // the grid is coarse: where it sees no way, the walls themselves are asked. Your own steps lead it anywhere
    if (Math.abs(this.along.side) < 0.25 || w.nav.isFree(x, z)) return f;
    return w.physics.blockedAt(x, f + 0.3, z, 0.17, 0.3, true) ? undefined : f;
  }
  /** Not met yet: the sleeper hears you coming, the other one watches you. */
  private atHome(dt: number, d: number): void {
    if (this.sleeper && d < 4 && (this.lookT -= dt) < 0) {
      this.lookT = 1.2 + d * 0.5 + Math.random();
      this.m.twitchNow();
    }
  }
  /** Its eyes are on you most of the time, but not always; now and then a slow blink. A `wonder` is looked at even longer. */
  private gaze(dt: number, hero: CatController, d: number, wonder?: Pack['wonder']): void {
    const m = this.m,
      w = m.motion.want,
      asleep = postureOf(m.base) === 'curl' && !m.playing;
    if ((this.blinkT -= dt) < 0) {
      if (m.eyesClosed < 1) {
        if (d < 5) m.eyesClosed = 1;
        this.blinkT = 0.5;
      } else {
        if (!asleep) m.eyesClosed = 0;
        this.blinkT = 5 + Math.random() * 7;
      }
    }
    if (asleep || (!this.met && this.sleeper)) {
      w.lookYaw = w.lookPitch = 0;
      return;
    }
    if (this.met && (this.lookT -= dt) < 0) {
      this.look = this.look === 'you' && Math.random() < 0.45 ? 'about' : 'you';
      this.lookT = 1.5 + Math.random() * 3;
      this.glance = Math.random() < 0.5 ? -1 : 1;
    }
    let yaw = 0,
      nod = 0;
    const k = smooth(1.4, 0.2, this.speed) * smooth(8, 5, d);
    if (this.waits) {
      // the engine it is waiting for
      const h = this.world.trainHead;
      yaw = clamp(wrapAngle(Math.atan2(h.x - this.pos.x, h.z - this.pos.z) - this.yaw), -1.1, 1.1);
    } else if ((this.look === 'you' || wonder) && k > 0) {
      // they look up at it, and now and then at you, whether you have seen it too
      if (wonder && this.look === 'you') head.set(wonder.x, wonder.y, wonder.z);
      else hero.model.bones.head.getWorldPosition(head);
      yaw = clamp(wrapAngle(Math.atan2(head.x - this.pos.x, head.z - this.pos.z) - this.yaw), -1.1, 1.1) * k;
      nod =
        -clamp(Math.atan2(head.y - this.pos.y - 0.42, Math.max(0.35, Math.hypot(head.x - this.pos.x, head.z - this.pos.z))), -0.6, 0.6) * k;
    } else if (this.speed < 0.3) yaw = this.glance * 0.55;
    w.lookYaw = yaw + clamp(this.turnV * 0.09, -0.35, 0.35);
    w.lookPitch = nod;
  }
  private finish(dt: number, speed: number, s: number, open: boolean): void {
    const m = this.m,
      w = m.motion.want,
      push = Math.max(0, this.rush) / 20,
      brake = Math.max(0, -this.rush) / 20,
      // no snow on the boards, although the hill goes on right below them
      snow =
        open &&
        !this.room &&
        !this.world.inside(this.pos) &&
        Math.abs(this.world.terrain.height(this.pos.x, this.pos.z) - this.pos.y) < 0.12;
    this.yawRate = damp(this.yawRate, this.turnV, 10, dt);
    w.lean = clamp(this.yawRate * speed * 0.03, -0.3, 0.3);
    w.bend = clamp(this.yawRate * 0.11, -0.55, 0.55);
    w.pitch = -0.07 * push - 0.14 * brake;
    w.dip = 0.012 * push + 0.03 * brake;
    w.shift = -0.012 * push - 0.025 * brake;
    stand(m, this.pos, this.yaw, this.tilt, dt, snow ? this.world.terrain : undefined);
    m.motion.ground = snow ? this.under : undefined;
    m.root.userData.v = speed;
    const walks = speed > 0.12 && postureOf(m.base) === 'stand';
    m.update(dt, { time: this.world.time, speed: walks ? speed : undefined, blend: walks ? stride(this.gait, speed / s) : undefined });
  }
  private under = (x: number, z: number): number => this.world.terrain.height(x, z);
  /** Its own track in the snow, next to yours. */
  private mark(at: THREE.Vector3): void {
    const T = this.world.terrain,
      y = T.height(at.x, at.z);
    if (!this.m.root.visible || this.world.inside(this.pos) || Math.abs(y - this.pos.y) > 0.2 || T.maskAt(at.x, at.z)[0] > 0.4) return;
    this.world.prints.add(at.x, y, at.z, this.yaw, T.facet(at.x, at.z, head), 0.15, 0.8, this.world.time);
  }
}
