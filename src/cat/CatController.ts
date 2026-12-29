import * as THREE from 'three';
import { CONFIG } from '../config';
import { clamp, damp, dampAngle, lerp, smooth, wrapAngle } from '../core/util';
import { WU } from '../world/Materials';
import type { Fit, Probe } from '../world/Physics';
import type { Surface, World } from '../world/World';
import type { P2 } from '../world/Terrain';
import { busy, gaits, postureOf, risen, settle, stand, stride, type Posture } from './Bearing';
import type { CatClip } from './CatClips';
import type { CatModel } from './CatModel';

const C = CONFIG.cat,
  V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z),
  FALL = { Fall: 1 },
  SLIDE = { Slide: 1 },
  GAIT = gaits(),
  /** The capsule floats this high above whatever it stands on (Physics); the paws do not. */
  SKIN = 0.02,
  foot = V(),
  tv = V(),
  real = V(),
  UP = V(0, 1, 0),
  /** Turns that might make room, the smallest first. */
  TWIST = [0.25, -0.25, 0.6, -0.6, 1, -1, 1.5, -1.5];
/**
 * The room a cat takes, measured on the model: head, chest and rump as balls [ahead, to the left, height, radius]. Their undersides
 * stay above a doorstep, so that the paws still climb it.
 */
const SHAPE: Record<Posture | 'roll', readonly (readonly [number, number, number, number])[]> = {
  stand: [[0.4, 0, 0.48, 0.2], [0.22, 0, 0.43, 0.16], [-0.18, 0, 0.47, 0.2]], // prettier-ignore
  sit: [[0.17, 0, 0.52, 0.2], [0, 0, 0.45, 0.18], [-0.2, 0, 0.47, 0.2]], // prettier-ignore
  loaf: [[0.3, 0, 0.47, 0.2], [0.1, 0, 0.43, 0.16], [-0.18, 0, 0.47, 0.2]], // prettier-ignore
  curl: [[0.24, 0.08, 0.47, 0.2], [0.02, 0.16, 0.47, 0.2], [-0.2, 0, 0.47, 0.2]], // prettier-ignore
  roll: [[0.12, 0, 0.47, 0.2], [0, 0, 0.47, 0.2], [-0.22, 0, 0.47, 0.2]], // prettier-ignore
};
export interface Intent {
  x: number;
  z: number;
  run: boolean;
  jump: boolean;
  walk?: boolean;
  /** Steps backwards without turning round (first person): x, z point to where it goes, the nose keeps its direction. */
  back?: boolean;
  /** Turns on the spot, in radians per second (first person: the body comes round after the gaze). */
  turn?: number;
}
export type CatEvent = 'step' | 'land' | 'jump' | 'shake' | 'sleep' | 'wake' | 'slip' | 'yawn';

/** Things a cat does for itself; it drops them the moment something is asked of it. */
const WHIMS = new Set<CatClip>(['Stretch', 'Yawn', 'LookAround', 'TailWag', 'Groom', 'PawShake']);

/** Turns player intent into motion: true ground speed drives the gaits, the surface decides grip, sound and prints. */
export class CatController {
  readonly pos = V();
  readonly vel = V();
  yaw = 0;
  grounded = true;
  surface: Surface = 'snow';
  speed = 0;
  yawRate = 0;
  frozen = false;
  idle = 0;
  snowLoad = 0;
  asleep = false;
  resting?: CatClip;
  rolling = false;
  slipping = 0;
  spin = 0;
  lookAt?: THREE.Vector3;
  path: P2[] = [];
  pathRun = false;
  onArrive?: () => void;
  /** `k`: speed of a step (share of a full run) or force of a landing; `leg`: 0, 1 in front, 2, 3 behind. */
  onEvent: (e: CatEvent, k?: number, leg?: number) => void = () => {};
  airTime = 0;
  /** Fallen through the ground; the story brings the cat back (gameplay/Notices). */
  lost = false;
  private backing = false;
  private coyote = 0;
  private vy = 0;
  private breathT = 1;
  private shakeT = 8;
  private turnV = 0;
  /** Turns this way on the spot before anything else happens. */
  private heading?: number;
  /** Seconds a hand still rests on its head. */
  private bliss = 0;
  /** Counts down from the crouch to the moment the cat leaves the ground. */
  private spring = -1;
  private rush = 0;
  private lastSpeed = 0;
  private blinkT = 0;
  private yawnT = -1;
  private whimT = 3;
  /** The cat lay down of its own accord and may go on to fall asleep. */
  drowsy = false;
  private look = V();
  private lookT = 5;
  private lastYaw = 0;
  private stuck = 0;
  /** The corner it is heading for, how close it has come to it, and for how long it has not come any closer. */
  private mark?: P2;
  private near = 0;
  private idleWay = 0;
  /** Stands on the train. */
  private riding = false;
  /** Where the way leads, how often it was sought anew, and how long something has been let pass. */
  private goal: P2 = [0, 0];
  private tries = 0;
  private held = 0;
  /** The way already leads round the train. */
  private skirts = false;
  private limbs = SHAPE.stand.map(([z, x, y, r]) => ({ z, x, y, r }));
  /** The same turned with the body, and the feet. */
  private probes: Probe[] = [...SHAPE.stand, [0, 0, 0.25, C.radius]].map(([z, x, y, r]) => ({ x, y, z, r }));
  /** Radius of the snowball it rolls in. */
  bulk = 0;
  /** Seconds in which there was no room to turn round. */
  private cramped = 0;
  /** It is told to walk, whether it gets on or not. */
  will = false;
  /** Seconds it faces a corner that leads nowhere. */
  private corner = 0;
  scripted = false;
  /** Seen through its own eyes: the gaits then swing the forelegs further out (…Near), and Reach.ts carries the paws into view. */
  firstPerson = false;
  private nrm = V(0, 1, 0);
  private tilt = new THREE.Quaternion();
  constructor(
    readonly model: CatModel,
    readonly world: World,
  ) {
    model.motion.onStep = (leg, at) => this.footfall(leg, at);
    world.hero = this;
  }

  place(x: number, y: number, z: number, yaw: number): void {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.vy = this.turnV = this.yawRate = this.speed = this.lastSpeed = this.rush = 0;
    this.spring = -1;
    this.heading = undefined;
    this.yaw = this.lastYaw = yaw;
    // nothing it looked at before is still there: straight ahead, until something catches its eye
    this.look.set(x + Math.sin(yaw) * 5, y + 0.42, z + Math.cos(yaw) * 5);
    this.lookT = 1.6;
    this.world.physics.teleport(x, y, z);
    this.sync(1);
  }
  stop(): void {
    this.vel.set(0, 0, 0);
    this.path = [];
    this.onArrive = undefined;
  }
  /** Tap-to-move: walks around obstacles, runs if the way is long. */
  goTo(x: number, z: number, run = false, done?: () => void): boolean {
    this.goal = [x, z];
    this.tries = 0;
    if (!this.route('deer snowman gift')) return false;
    this.pathRun = run;
    this.onArrive = done;
    return true;
  }
  /** Finds the way to the goal around everything that is fixed, and around the things with these tags where they are now. */
  private route(tags: string): boolean {
    this.skirts = tags.includes('train');
    const N = this.world.nav,
      from = this.world.wayFrom(this.pos),
      q = N.path(from, this.goal, this.world.solids.spots(tags)),
      // it has not got away from here on that way, or there is none: perhaps it is in a corner behind the furniture
      out = this.grounded && (!q || this.tries === 1 || this.tries === 3) ? N.creep(this.pos, this.goal) : undefined,
      p = out ? [from, ...out] : q;
    this.stuck = this.held = 0;
    this.mark = undefined;
    if (p) this.path = from[0] === this.pos.x ? p.slice(1) : p;
    return !!p;
  }
  wake(): void {
    if (this.asleep) {
      this.asleep = false;
      this.model.eyesClosed = 0;
      this.onEvent('wake');
    }
    this.resting = this.heading = undefined;
    this.drowsy = false;
    this.idle = 0;
  }
  /** Another scene begins: nothing it was in the middle of goes on there, no yawn, no roll, no dream, no glance. */
  forget(): void {
    const m = this.model;
    this.asleep = false; // first, or waking up would be heard
    this.wake();
    this.frozen = this.rolling = false;
    this.lookAt = undefined;
    this.bulk = this.slipping = this.spin = this.bliss = this.blinkT = 0;
    this.yawnT = -1;
    m.stopShot();
    m.yawn = m.eyesClosed = 0;
  }
  /** Lies down and falls asleep; with `yaw` it turns that way first, as cats do before they settle. */
  sleep(yaw?: number): void {
    if (this.asleep) return;
    this.asleep = true;
    this.resting = undefined;
    this.face(yaw);
    this.onEvent('sleep');
  }
  sit(yaw?: number): void {
    this.resting = 'Sit';
    this.drowsy = false;
    this.idle = 0;
    this.stop();
    this.face(yaw);
  }
  /** Turns on the spot, paw by paw. Any step the player takes ends it. */
  face(yaw?: number): void {
    this.heading = yaw !== undefined && Math.abs(wrapAngle(yaw - this.yaw)) > 0.2 ? yaw : undefined;
  }
  /** A hand on its head: standing it rubs against it, sitting or lying it leans into it. */
  enjoy(sec: number): void {
    if (postureOf(this.model.base) === 'stand') {
      if (this.model.playing !== 'PetReaction') this.model.play('PetReaction', { fade: 0.35 });
    } else this.bliss = sec;
  }
  /** True while the cat is in the middle of something it has to finish before it can walk. */
  get busy(): boolean {
    return busy(this.model);
  }

  update(dt: number, i: Intent, indoors: boolean): void {
    if (!(dt > 0)) return; // speeds divide by it, and springs would carry the nonsense on for good
    const W = this.world,
      m0 = this.model;
    let ix = i.x,
      iz = i.z,
      run = i.run;
    const moving = Math.hypot(ix, iz) > 0.05;
    if (moving && !this.scripted) {
      this.path = [];
      this.onArrive = undefined;
    }
    if (!moving && this.path.length) {
      const [px, pz] = this.path[0],
        dx = px - this.pos.x,
        dz = pz - this.pos.z,
        d = Math.hypot(dx, dz),
        last = this.path.length === 1,
        next = this.path[1],
        // points close together lead out of a corner, see Nav.creep(): none of them may be cut
        near = last || Math.hypot(next[0] - px, next[1] - pz) < 0.2 ? 0.14 : 0.42,
        // on the ice it cannot stop on a spot: gliding past close by is as good
        past = last && d < 0.9 && this.surface === 'ice' && this.vel.x * dx + this.vel.z * dz < 0.3 * d * this.speed;
      if (d < near || past) {
        this.path.shift();
        if (!this.path.length) {
          const f = this.onArrive;
          this.onArrive = undefined;
          f?.();
        }
      } else if (this.passing(dx / d, dz / d)) {
        // the train goes by: wait, and walk on behind it; if it stands still itself, walk round it
        this.held += dt;
        if (this.held > (W.trainSpeed < 0.05 ? 1.2 : 5) && !this.route('train deer snowman gift')) this.held = 0;
      } else {
        const far = this.surface === 'ice' ? 4 : 1, // it takes longer to come to rest there
          k = last ? clamp(d / (0.7 * far), 0.35, 1) : 1;
        ix = (dx / d) * k;
        iz = (dz / d) * k;
        run = this.pathRun && (!last || d > 2 * far);
        this.held = 0;
        this.stuck = this.speed < 0.15 && !this.busy ? this.stuck + dt : 0;
        // running to and fro along something leads nowhere either
        if (this.mark !== this.path[0] || d < this.near - 0.2 || this.busy) {
          this.mark = this.path[0];
          this.near = d;
          this.idleWay = 0;
        } else if ((this.idleWay += dt) > 1.6) this.stuck = 1;
        if (last && d < 0.85 && this.stuck > 0.25) {
          // with the nose at the thing it was sent to, it has arrived
          const f = this.onArrive;
          this.stop();
          f?.();
        } else if (
          // most likely a door has opened into the way
          this.stuck > 0.9 &&
          (++this.tries > 4 || !this.route(this.tries > 1 ? 'train deer snowman gift door friend' : 'deer snowman gift door'))
        )
          this.stop();
      }
    }
    let mag = Math.min(1, Math.hypot(ix, iz));
    const active = mag > 0.05 || i.jump;
    if (active) {
      if (this.asleep || this.resting) this.wake();
      this.idle = 0;
    } else this.idle = this.rolling || this.frozen ? 0 : this.idle + dt;
    // no step before the cat is on its feet
    if (this.frozen || this.busy || this.asleep || this.resting || postureOf(m0.base) !== 'stand') mag = 0;
    this.backing = !!i.back && mag > 0.05;
    this.will = mag > 0.05;
    this.shape(dt);
    const ice = this.surface === 'ice',
      yaw0 = this.yaw,
      goal = mag > 0.05 && !i.back ? Math.atan2(ix, iz) : this.yaw,
      // between two pews there is no room to turn round: it backs out tail first, the way it came
      way = mag > 0.05 && !i.back && !this.rolling ? this.around(goal, dt) : goal,
      retreat = this.cramped > 0 && mag > 0.05 && !i.back && Math.cos(way - this.yaw) < 0.2,
      wantYaw = retreat ? way + Math.PI : way,
      max = i.back
        ? C.walkSpeed * 0.55
        : i.walk
          ? C.walkSpeed
          : run
            ? C.runSpeed
            : lerp(C.walkSpeed * 0.7, C.trotSpeed, smooth(0.25, 0.95, mag)),
      top = this.rolling ? 2.3 : max * (indoors ? 0.72 : 1);
    // turning: the body steers, it never snaps
    const diff = wrapAngle(wantYaw - this.yaw),
      rate = lerp(C.turn, C.turnRun, smooth(2, 5, this.speed));
    let turn = mag > 0.05 && this.slipping <= 0 ? clamp(diff * 13, -rate, rate) : 0;
    if (mag > 0.05 || this.rolling) this.heading = undefined;
    else if (this.heading !== undefined && !this.frozen && !this.busy && postureOf(m0.base) === 'stand') {
      const d = wrapAngle(this.heading - this.yaw);
      turn = clamp(d * 7, -5.2, 5.2);
      if (Math.abs(d) < 0.04) this.heading = undefined;
    }
    this.turnV += clamp(turn - this.turnV, -75 * dt, 75 * dt);
    this.yaw += (this.turnV + (i.turn ?? 0)) * dt;
    const face = mag > 0.05 ? Math.max(0, Math.cos(diff)) : 1;
    tv.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)).multiplyScalar(
      mag > 0.05 ? top * Math.min(1, mag * 1.1) * lerp(0.25, 1, face) * (i.back ? -1 : 1) : 0,
    );
    if (this.rolling && mag < 0.05) tv.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)).multiplyScalar(1.7);
    this.cramped -= dt;
    if (retreat) {
      tv.set(Math.sin(way), 0, Math.cos(way)).multiplyScalar(C.walkSpeed * 0.65);
      this.backing = true;
    }
    const k = (this.grounded ? (mag > 0.05 ? C.accel : C.brake) : C.airAccel) * (ice ? C.iceGrip * (this.slipping > 0 ? 0.35 : 1.6) : 1);
    const h = V(this.vel.x, 0, this.vel.z);
    h.lerp(tv, 1 - Math.exp(-k * dt * (this.grounded ? 0.85 : 1)));
    const off = this.grounded && this.surface === 'wood' ? W.offFir(this.pos) : undefined;
    if (off) {
      h.x += off.x * 22 * dt;
      h.z += off.z * 22 * dt;
    }
    if (this.slipping > 0) {
      this.slipping -= dt;
      this.yaw += this.spin * dt;
      this.spin *= Math.exp(-dt * 1.4);
    }
    this.coyote = this.grounded ? 0.12 : this.coyote - dt;
    // lying down it only gets up; from a seat it can leap at once
    const from = postureOf(m0.base);
    if (
      i.jump &&
      this.coyote > 0 &&
      this.spring < 0 &&
      !this.frozen &&
      !this.busy &&
      this.slipping <= 0 &&
      m0.playing !== 'Roll' && // not from its back
      (from === 'stand' || from === 'sit')
    ) {
      this.spring = this.speed > 2.5 ? 0.05 : 0.09;
      m0.setBase('Idle');
      this.model.play('Jump', { fade: 0.07, at: 0.1 - this.spring });
    }
    if (this.spring >= 0 && (this.spring -= dt) < 0) {
      this.vy = C.jump;
      this.coyote = 0;
      this.grounded = false;
      this.airTime = 0;
      this.onEvent('jump');
      this.puff(7, 0.9);
      h.multiplyScalar(1.08);
      if (mag > 0.05) h.lerp(tv, 0.6); // the leap itself carries it forward, also from a stand in front of a wall
    }
    this.vy -= C.gravity * (this.vy < 0 ? 1.15 : 1) * dt;
    if (this.grounded && this.vy < 0) this.vy = Math.max(this.vy, -2.2);
    // a slope must not carry on a cat that has come to rest
    if (mag < 0.05 && this.grounded && !ice && !off && !this.rolling && Math.hypot(h.x, h.z) < 0.15) h.x = h.z = 0;
    const turned = this.grounded && !this.frozen ? W.solids.carry(this.pos, mag < 0.05 ? 0.7 * dt : 0) : undefined;
    this.riding = turned !== undefined;
    if (turned !== undefined) {
      // riding along: the ground moves, the paws stay where they are on it
      W.physics.teleport(this.pos.x, this.pos.y, this.pos.z);
      this.yaw += turned;
      this.lastYaw += turned;
    }
    W.solids.sync(this.pos);
    if (!this.frozen) {
      this.soften(h);
      this.duck(dt);
    }
    const r = W.physics.slide(h.x * dt, this.vy * dt, h.z * dt),
      was = this.grounded,
      drop = this.vy;
    let { x, y, z } = r,
      lost = r.blocked;
    if (!this.frozen) {
      let f = W.physics.fit(this.body(this.yaw));
      const before = yaw0 + (turned ?? 0);
      if (f.left > 0.012 && Math.abs(this.yaw - before) > 1e-4) {
        // no room for the whole cat in this direction
        this.yaw = before;
        this.turnV = 0;
        this.cramped = 0.8;
        f = W.physics.fit(this.body(before));
      }
      if (f.left > 0.012) f = this.twist(dt, f);
      ({ x, y, z } = f);
      const w = Math.hypot(h.x, h.z);
      if (f.pushed > 1e-4 && w > 0.01) lost = Math.max(lost, 1 - ((x - this.pos.x) * h.x + (z - this.pos.z) * h.z) / (w * w * dt));
    }
    real.set((x - this.pos.x) / dt, 0, (z - this.pos.z) / dt);
    // going up beside something it wants to land on, the cat keeps its swing
    if (lost > 0.25 && (r.grounded || this.vy < 0)) h.lerp(real, 0.6);
    this.vel.set(h.x, this.vy, h.z);
    this.pos.set(x, y, z);
    this.grounded = r.grounded;
    if (r.grounded && this.vy < 0) this.vy = 0;
    if (this.vy > 0 && !r.grounded && r.y - this.pos.y < 0) this.vy = 0;
    this.lost = this.pos.y < W.terrain.height(this.pos.x, this.pos.z) - 1.2;
    this.airTime = this.grounded ? 0 : this.airTime + dt;
    if (!was && this.grounded && drop < -2.2) {
      // on the move the stride goes on and only the body gives way; from a stand the whole cat takes the landing
      if (this.speed > 1.4) {
        if (m0.playing === 'Jump') m0.stopShot();
        m0.motion.bump(clamp(-drop / 7) * 0.95);
      } else m0.play('Land', { fade: 0.07 });
      this.onEvent('land', clamp(-drop / 7));
      this.puff(Math.round(clamp(-drop / 6) * 14), 1.1);
    }
    if (this.grounded) this.surface = W.surface(this.pos.x, this.pos.y - this.lift(), this.pos.z);
    this.speed = Math.hypot(real.x, real.z);
    this.yawRate = damp(this.yawRate, wrapAngle(this.yaw - this.lastYaw) / Math.max(dt, 1e-3), 8, dt);
    this.lastYaw = this.yaw;
    this.sync(dt);
    this.animate(dt, mag, active);
    this.weather(dt, indoors);
  }

  /** Dropped into a gap across which it does not fit, a cat turns until it does. */
  private twist(dt: number, f: Fit): Fit {
    const P = this.world.physics,
      was = f.left;
    for (const a of TWIST)
      if (P.spare(this.body(this.yaw + a)) < was * 0.6) {
        this.yaw += clamp(a, -9 * dt, 9 * dt);
        this.turnV = 0;
        return P.fit(this.body(this.yaw));
      }
    return f;
  }
  /** Sitting, lying or rolled up it takes less room; getting up, it needs its place back little by little. */
  private shape(dt: number): void {
    const to = SHAPE[this.rolling ? 'roll' : postureOf(this.model.base)],
      k = 1 - Math.exp(-7 * dt),
      R = this.bulk;
    this.limbs.forEach((l, i) => {
      if (R > 0.24) {
        // all of it is inside the ball
        l.x = l.z = 0;
        l.y = R * 0.94;
        l.r = R;
        return;
      }
      const [z, x, y, r] = to[i];
      l.z += (z - l.z) * k;
      l.x += (x - l.x) * k;
      l.y += (y - l.y) * k;
      l.r += (r - l.r) * k;
    });
  }
  private body(yaw: number): Probe[] {
    const s = Math.sin(yaw),
      c = Math.cos(yaw);
    this.limbs.forEach((l, i) => {
      const p = this.probes[i];
      p.x = s * l.z + c * l.x;
      p.y = l.y;
      p.z = c * l.z - s * l.x;
      p.r = l.r;
    });
    return this.probes;
  }
  /**
   * The way along a wall instead of into it. What counts is where the head would be if the cat went as it was told: that stays true
   * all along the wall and ends where the wall ends. Square on, the cat means the wall itself and stops in front of it.
   */
  private around(yaw: number, dt: number): number {
    const P = this.world.physics,
      p = this.pos,
      l = this.limbs[0],
      s = Math.sin(yaw),
      c = Math.cos(yaw);
    this.corner -= dt;
    const deep = P.press(p.x + s * l.z, p.y + l.y, p.z + c * l.z, l.r + 0.07);
    if (deep <= 0) return yaw;
    const { x: nx, z: nz } = P.n,
      into = -(s * nx + c * nz),
      along = Math.sqrt(Math.max(0, 1 - into * into));
    if (into < 0.02 || along < 0.3 || this.corner > 0) return yaw;
    const k = into * clamp(deep / 0.1) * smooth(0.3, 0.5, along),
      to = Math.atan2(s + nx * k, c + nz * k),
      s2 = Math.sin(to),
      c2 = Math.cos(to);
    if (P.press(p.x + s2 * l.z, p.y + l.y, p.z + c2 * l.z, l.r) > 0.1) {
      this.corner = 0.4;
      return yaw;
    }
    return to;
  }
  /** Walls are met softly: the closer, the slower, but only as far as they are in the way. */
  private soften(h: THREE.Vector3): void {
    const v = Math.hypot(h.x, h.z);
    if (v < 0.25) return;
    const x = h.x / v,
      z = h.z / v,
      P = this.world.physics,
      b = this.body(this.yaw),
      p = this.pos;
    // whichever part of the body goes first
    let q = b[0];
    for (let i = 1; i < 3; i++) if (b[i].x * x + b[i].z * z > q.x * x + q.z * z) q = b[i];
    const far = v * 0.17 + 0.04,
      free = P.ahead(p.x + q.x, p.y + q.y, p.z + q.z, q.r * 0.97, x, z, far);
    if (free < far) {
      const { x: nx, z: nz } = P.n,
        into = -(h.x * nx + h.z * nz),
        most = Math.max(0.05, (free * into) / v) * 8;
      if (into > most) {
        h.x += nx * (into - most);
        h.z += nz * (into - most);
      }
    }
  }
  /** Nor does a leap lead up through a shelf, a railing or the bridge. */
  private duck(dt: number): void {
    const b = this.body(this.yaw),
      p = this.pos;
    for (let i = 0; i < 3 && this.vy > 0 && !this.grounded; i++) {
      foot.set(p.x + b[i].x, p.y + b[i].y, p.z + b[i].z);
      if (this.world.physics.sweep(foot, UP, this.vy * dt + 0.03, b[i].r * 0.85) < this.vy * dt) this.vy = 0;
    }
  }
  /** Something that will be gone in a moment crosses the way right ahead. */
  private passing(x: number, z: number): boolean {
    const S = this.world.solids,
      p = this.pos;
    if (this.riding || (this.skirts && this.world.trainSpeed < 0.05) || S.distance(p.x, p.z, undefined, 'train') > 2) return false;
    return (
      S.distance(p.x + x * 0.8, p.z + z * 0.8, undefined, 'train') < 0.34 ||
      S.distance(p.x + x * 1.2, p.z + z * 1.2, undefined, 'train') < 0.3
    );
  }

  private animate(dt: number, mag: number, active: boolean): void {
    const m = this.model,
      s = this.speed;
    if (this.rolling) {
      if (m.playing !== 'Roll') m.play('Roll', { fade: 0.14 });
      m.setBase('Idle');
      m.actions.get('Roll')!.timeScale = clamp(s / 1.7, 0.6, 1.8);
    } else if (m.playing === 'Roll' && this.slipping <= 0) {
      // the turn is finished first: faded out on its back, the cat would flip over the other way from one picture to the next
      const a = m.actions.get('Roll')!;
      if (a.time > 0.7) m.stopShot();
      else a.timeScale = 1.8;
    }
    if (m.playing === 'Jump' && this.vy < -0.4 && this.airTime > 0.1) m.stopShot();
    // whoever sets off does not glide along on the legs of a landing or of shaking off the snow
    if (mag > 0.05 && s > 0.6 && (m.playing === 'Land' || m.playing === 'ShakeSnow')) m.stopShot();
    let blend: Partial<Record<CatClip, number>> | undefined;
    const air = !this.grounded && this.airTime > 0.1;
    if (air && !m.playing) blend = FALL;
    else if (this.surface === 'ice' && s > 2.2 && mag < 0.05 && this.slipping <= 0) blend = SLIDE;
    else if (s > 0.12 && !this.asleep && !this.resting) {
      blend = stride(GAIT, s, this.firstPerson ? 1 : 0);
    }
    if (active && m.playing && (WHIMS.has(m.playing) || (risen(m.playing) && !this.busy))) m.stopShot();
    if (m.playing === 'TailWag' && (this.wagT -= dt) < 0) m.stopShot();
    if (!blend || blend === GAIT) this.posture();
    this.sway(dt, air);
    m.motion.airborne = !this.grounded && this.airTime > 0.04;
    m.update(dt, { speed: blend && this.grounded ? (this.backing ? -s : s) : undefined, time: this.world.time, blend });
  }
  /** Sits, lies down, curls up and gets up again, as the hero of the story or the player wants it. */
  private posture(): void {
    const m = this.model,
      want: Posture = this.heading !== undefined ? 'stand' : this.asleep ? 'curl' : this.resting ? postureOf(this.resting) : 'stand';
    if (this.asleep) m.eyesClosed = postureOf(m.base) === 'curl' && !m.playing ? 1 : 0.62;
    // whatever it was doing for itself can wait
    if (m.playing && WHIMS.has(m.playing) && (want !== postureOf(m.base) || this.heading !== undefined)) m.stopShot();
    settle(m, want);
  }
  /** A paw has taken weight: sound, print and powder at exactly that place. */
  private footfall(leg: number, at: THREE.Vector3): void {
    const s = this.speed;
    if (!this.grounded || this.rolling || this.slipping > 0 || this.asleep || this.frozen) return;
    this.onEvent('step', clamp(s / C.runSpeed), leg);
    const f = V(Math.sin(this.yaw), 0, Math.cos(this.yaw)),
      p = at.clone().addScaledVector(f, -0.02);
    if (this.surface === 'snow') {
      const [st, tr] = this.world.terrain.maskAt(p.x, p.z),
        y = this.world.terrain.height(p.x, p.z);
      if (st < 0.4 && Math.abs(y - this.pos.y) < 0.25)
        this.world.prints.add(p.x, y, p.z, this.yaw, this.world.terrain.facet(p.x, p.z, this.nrm), 0.17, 1 - tr * 0.4, this.world.time);
    }
    if (s > 3 && (this.surface === 'snow' || (this.surface === 'stone' && Math.random() < 0.5))) this.kick(p, f, s);
  }
  /** Powder thrown back by the paws at speed. */
  private kick(p: THREE.Vector3, f: THREE.Vector3, s: number): void {
    const n = this.surface === 'snow' ? 5 : 2;
    for (let i = 0; i < n; i++)
      this.world.fx.emit({
        p: V(p.x, p.y, p.z),
        v: V(-f.x * s * 0.22 + (Math.random() - 0.5) * 0.9, 0.7 + Math.random() * 1.1, -f.z * s * 0.22 + (Math.random() - 0.5) * 0.9),
        life: 0.5 + Math.random() * 0.4,
        size: [0.05, 0.26],
        color: this.snowColor(),
        alpha: 0.42,
        g: 3.4,
        drag: 1.7,
      });
  }
  puff(n: number, k = 1): void {
    if (this.surface !== 'snow' && this.surface !== 'stone') return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28,
        r = 0.5 + Math.random() * 0.8;
      this.world.fx.emit({
        p: V(this.pos.x + Math.cos(a) * 0.14, this.pos.y + 0.03, this.pos.z + Math.sin(a) * 0.14),
        v: V(Math.cos(a) * r * k, 0.4 + Math.random() * 0.7 * k, Math.sin(a) * r * k),
        life: 0.6 + Math.random() * 0.5,
        size: [0.07, 0.36],
        color: this.snowColor(),
        alpha: 0.38,
        g: 2.2,
        drag: 2.3,
      });
    }
  }
  private snowColor(): THREE.Color {
    return new THREE.Color(0.4, 0.46, 0.66).lerp(new THREE.Color(0.85, 0.66, 0.46), 0.35);
  }

  private weather(dt: number, indoors: boolean): void {
    const m = this.model;
    this.snowLoad = clamp(this.snowLoad + (indoors ? -0.03 : this.surface === 'earth' ? -0.05 : C.snowGain) * dt);
    m.u.uSnow.value = damp(m.u.uSnow.value, this.snowLoad, 3, dt);
    this.shakeT -= dt;
    if (this.snowLoad > 0.75 && this.shakeT < 0 && this.speed < 0.2 && this.grounded && !m.playing && !this.asleep && !this.resting)
      this.shake();
    this.breathT -= dt;
    if (!indoors && this.surface !== 'earth' && this.breathT < 0) {
      this.breathT = this.asleep ? 2.6 : lerp(2.1, 0.75, smooth(1, 5, this.speed));
      const h = m.bones.head.getWorldPosition(V()),
        f = V(0, 0, 1).applyQuaternion(m.root.getWorldQuaternion(new THREE.Quaternion())),
        // one's own breath rises from below the lens, thin and already soft; at a run it stays behind
        own = this.firstPerson;
      for (let i = 0; i < (own && this.speed > 1.5 ? 0 : 4); i++)
        this.world.fx.emit({
          p: h
            .clone()
            .addScaledVector(f, own ? 0.5 : 0.27)
            .add(V((Math.random() - 0.5) * (own ? 0.3 : 0.02), own ? -0.24 - Math.random() * 0.1 : -0.03, 0)),
          v: f
            .clone()
            .multiplyScalar(0.34 + Math.random() * 0.12)
            .add(V(0, 0.1 + Math.random() * 0.06, 0))
            .addScaledVector(this.vel, 0.4),
          life: 1.1 + Math.random() * 0.5,
          size: own ? [0.2, 0.5] : [0.03, 0.24],
          color: new THREE.Color(0.5, 0.55, 0.72),
          alpha: own ? 0.032 : 0.17,
          drag: 1.4,
        });
    }
  }
  shake(): void {
    this.shakeT = 16;
    this.model.play('ShakeSnow', { fade: 0.08 });
    this.onEvent('shake');
    const n = Math.round(18 + 30 * this.snowLoad);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28,
        r = 1 + Math.random() * 1.3;
      this.world.fx.emit({
        p: V(this.pos.x + Math.cos(a) * 0.12, this.pos.y + 0.36 + Math.random() * 0.16, this.pos.z + Math.sin(a) * 0.12),
        v: V(Math.cos(a) * r, 0.7 + Math.random(), Math.sin(a) * r),
        life: 0.7 + Math.random() * 0.5,
        size: [0.025, 0.05],
        color: new THREE.Color(0.75, 0.82, 1),
        alpha: 0.8,
        g: 5,
        drag: 1.2,
        kind: 2,
      });
    }
    this.snowLoad = 0.05;
  }

  /** What the body adds to the clip: it looks about, leans into curves, sits back on its haunches when it brakes. */
  private sway(dt: number, air: boolean): void {
    const m = this.model,
      w = m.motion.want,
      p = m.playing,
      free = !this.asleep && !this.rolling && (!p || p === 'SitDown' || p === 'StandUp' || p === 'Settle' || p === 'RiseUp');
    let yaw = 0,
      nod = 0;
    if (free) {
      this.lookT -= dt;
      if (this.lookAt) this.look.copy(this.lookAt);
      else if (this.lookT < 0) {
        this.lookT = 2 + Math.random() * 4;
        const a = this.yaw + (Math.random() - 0.5) * 1.8;
        this.look.set(this.pos.x + Math.sin(a) * 5, this.pos.y + 0.3 + Math.random() * 1.4, this.pos.z + Math.cos(a) * 5);
      }
      const dx = this.look.x - this.pos.x,
        dz = this.look.z - this.pos.z,
        d = Math.hypot(dx, dz),
        k = this.lookAt ? 1 : smooth(1.2, 0.2, this.speed) * 0.75;
      yaw = clamp(wrapAngle(Math.atan2(dx, dz) - this.yaw), -1.15, 1.15) * k + clamp(this.yawRate * 0.1, -0.35, 0.35);
      nod = -clamp(Math.atan2(this.look.y - this.pos.y - 0.42, Math.max(0.3, d)), -0.75, 0.75) * k;
    }
    // a yawn lifts the chin and sinks back with a small nod, sitting, lying or standing
    if (this.yawnT >= 0) {
      this.yawnT += dt;
      const t = this.yawnT,
        a = smooth(0, 0.7, t) * smooth(2.1, 1.5, t);
      nod += (-0.42 - nod) * a + 0.1 * smooth(1.8, 2.05, t) * smooth(2.5, 2.1, t);
      yaw *= 1 - a;
      m.yawn = smooth(0.25, 0.8, t) * smooth(2.05, 1.5, t);
      if (t > 2.6) this.yawnT = -1;
    } else m.yawn = damp(m.yawn, 0, 9, dt);
    if (this.blinkT > 0 && (this.blinkT -= dt) <= 0 && !this.asleep) m.eyesClosed = 0;
    this.bliss = Math.max(0, this.bliss - dt);
    const joy = smooth(0, 0.6, this.bliss);
    w.lookYaw = yaw * (1 - joy);
    w.lookPitch = nod * (1 - joy) - 0.2 * joy;
    w.lookRoll = joy * (0.16 + 0.12 * Math.sin(this.world.time * 2.4));
    const a = (this.speed - this.lastSpeed) / Math.max(dt, 1e-3);
    this.lastSpeed = this.speed;
    this.rush = damp(this.rush, this.grounded && !this.rolling ? clamp(a, -22, 22) : 0, 12, dt);
    const push = Math.max(0, this.rush) / 22,
      brake = Math.max(0, -this.rush) / 22,
      still = this.rolling || air || !!this.resting || this.asleep;
    w.lean = still ? 0 : clamp(this.yawRate * this.speed * 0.03, -0.3, 0.3);
    w.bend = still ? 0 : clamp(this.yawRate * 0.11, -0.55, 0.55);
    w.pitch = still ? 0 : -0.07 * push - 0.15 * brake;
    w.dip = still ? 0 : 0.012 * push + 0.034 * brake;
    w.shift = still ? 0 : -0.012 * push - 0.03 * brake;
  }
  /**
   * What a cat does while nothing is asked of it: it looks about, sits down, licks a paw, follows a snowflake, lies down and at
   * last falls asleep. Never two things at once, and never in a hurry.
   */
  fidget(dt: number, indoors: boolean): void {
    const m = this.model;
    if (this.asleep || m.playing || this.speed > 0.1 || !this.grounded || this.frozen || this.yawnT >= 0) return;
    if (this.idle > C.sleepAfter && (!this.resting || this.drowsy)) {
      this.sleep();
      return;
    }
    if (!this.resting && this.idle > C.lookAfter + 2) {
      this.resting = 'Sit';
      this.drowsy = true;
      this.whimT = 3;
      return;
    }
    if (this.drowsy && this.resting === 'Sit' && this.idle > C.sleepAfter - 9) {
      this.resting = 'Loaf';
      this.whimT = 3.5;
      return;
    }
    if (this.idle < 2.5 || (this.whimT -= dt) > 0) return;
    this.whimT = 3.5 + Math.random() * 3.5;
    const r = Math.random();
    if (r < 0.2) {
      // the slow blink of a cat that trusts you
      m.eyesClosed = 1;
      this.blinkT = 0.55;
    } else if (r < 0.34) this.yawn();
    else if (r < 0.56 && !indoors) {
      // a snowflake high above
      const a = this.yaw + (Math.random() - 0.5) * 1.2;
      this.look.set(this.pos.x + Math.sin(a) * 2, this.pos.y + 2.2, this.pos.z + Math.cos(a) * 2);
      this.lookT = 2.6;
    } else if (this.resting === 'Sit') m.play('Groom', { fade: 0.25 });
    else if (!this.resting)
      m.play(!indoors && this.surface === 'snow' && r < 0.75 ? 'PawShake' : r < 0.88 ? 'TailWag' : 'Stretch', { fade: 0.25 });
    if (m.playing === 'TailWag') this.wagT = 1.6;
  }
  private wagT = 0;
  yawn(): void {
    this.yawnT = 0;
    this.onEvent('yawn');
  }
  /** The body follows the slope, more so when it lies on it; the paws find the rest of the way to the ground by themselves. */
  private sync(dt: number): void {
    const W = this.world,
      off = W.terrain.height(this.pos.x, this.pos.z) - this.pos.y,
      // at the edge of the ice the snow goes on below it: the cat stands on the ice, only what reaches the shore climbs it
      ice = this.surface === 'ice' && off < -SKIN,
      up = ice ? 0 : this.lift(),
      land = this.grounded && !W.inside(this.pos) && Math.abs(off + up) < 0.12;
    foot.copy(this.pos).y -= SKIN + (land ? up : 0);
    this.floor = ice ? foot.y : -Infinity;
    stand(this.model, foot, this.yaw, this.tilt, dt, land && !ice ? W.terrain : undefined);
    this.model.motion.ground = land ? this.under : undefined;
    WU.uCat.value.copy(this.pos);
  }
  private floor = -Infinity;
  private under = (x: number, z: number): number => Math.max(this.floor, this.world.terrain.height(x, z));
  /** The capsule is round below: on a slope it touches the ground beside its middle, and its middle rides that much above it. */
  private lift(): number {
    return C.radius * (1 / this.world.terrain.normal(this.pos.x, this.pos.z, this.nrm).y - 1);
  }
  startSlip(): void {
    this.slipping = 2.35; // the spin and the tumble after it, see Play 14
    this.spin = (Math.random() < 0.5 ? -1 : 1) * 9;
    this.onEvent('slip');
  }
  headPos(): THREE.Vector3 {
    return this.model.bones.head.getWorldPosition(V());
  }
}
export { dampAngle };
