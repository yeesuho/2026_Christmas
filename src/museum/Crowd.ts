import { CONFIG } from '../config';
import { clamp, damp, lerp, rng, smooth, wrapAngle } from '../core/util';
import { clearance, route, STRIDE, WALL, type P2, type Standing } from './Floor';
import { Gait, type Mover } from './Gait';

/**
 * What the people in the hall do, without a single mesh: who looks at what, the way from one picture to the next, and good
 * manners on the way. It runs in fixed steps, so every visit is the same on every device and half an hour can be tested in seconds.
 */
export type ClipName = 'walk' | 'stand' | 'admire' | 'talk' | 'listen' | 'point' | 'follow' | 'sit' | 'read' | 'photo' | 'guard';
/** A place to stop: where to stand, what to face, what to do there and for how long (seconds, from–to). */
export interface Stop {
  at: P2;
  look: P2;
  clip: ClipName;
  stay: [number, number];
}
export interface Cast {
  model: string;
  /** Visited in turn; a single stop means the person stays for good. */
  stops: Stop[];
  /** Enters the scene on the way to the first stop. */
  from?: P2;
  /** Seconds of the first gesture that have already gone by. */
  start: number;
  /** Metres per second when strolling. */
  pace: number;
  height: number;
  /** Colour of the coat, where a model is used again. */
  dye?: number;
  /** With another coat go another scarf and other hair (woman2 only, both or none). */
  scarf?: number;
  hair?: number;
  /** People who came together may stand closer. */
  sync?: string;
  phone?: boolean;
  priority: number;
}
const M = CONFIG.museum;
/** Centres of the paintings, for passing glances. */
export const PICTURES: [number, number, number][] = [
  [-M.room.x, 1.62, 0.2],
  [-M.room.x, 1.66, 3.1],
  [-M.room.x, 1.66, 6.5],
  [-4.2, 1.62, M.room.back],
  [0.2, 2.05, M.room.back],
  [4.4, 1.62, M.room.back],
  [M.room.x, 1.62, 0.3],
  [M.room.x, 1.6, 8.4],
  [M.room.nextX, 1.62, 2.2],
  [M.room.nextX, 1.75, 5.4],
  [M.room.nextX, 1.62, 8.2],
];

export const STEP = 1 / 60;
const /** Personal space that people keep while walking, and the distance nobody ever comes below. */
  SPACE = 0.78,
  CLOSE = 0.56,
  START = 0.9,
  BRAKE = 0.5,
  ANGLES = [0, 0.18, -0.18, 0.38, -0.38, 0.62, -0.62, 0.92, -0.92, 1.3, -1.3],
  SPEEDS = [1, 0.62, 0.32];
/** Layout of a pose: body, then for each foot x, z, yaw, lift, roll. */
export const POSE = { x: 0, z: 1, yaw: 2, walk: 3, phase: 4, foot: [5, 10] } as const;

export class Person implements Mover {
  x: number;
  z: number;
  yaw: number;
  vx = 0;
  vz = 0;
  turn = 0;
  aim = 0;
  push = 1;
  going = false;
  speed = 0;
  /** 0 = standing, 1 = striding: how much of the walking pose the upper body shows. */
  walk = 0;
  readonly gait: Gait;
  readonly seated: boolean;
  /** Number of the current stop, and seconds left there. */
  stop = 0;
  left: number;
  /** Seconds this person has been doing the current thing. */
  clock = 0;
  path?: P2[];
  /** Shuffles a step or two back or aside, eyes on the picture. */
  edging = false;
  /** Seconds on the way without getting anywhere. */
  stuck = 0;
  /** A picture or a person that draws the eyes for a moment. */
  gaze?: { x: number; y: number; z: number };
  /** Interpolated for the moment that is being drawn. */
  readonly pose = new Float64Array(15);
  private old = new Float64Array(15);
  private now = new Float64Array(15);
  // way-finding
  node = 0;
  bend = 0;
  drive = 1;
  think = 0;
  reroute = 0;
  gazeT: number;
  shy = 0;
  sway: number;

  constructor(
    readonly cast: Cast,
    readonly id: number,
    readonly rnd: () => number,
  ) {
    const s = cast.stops[0];
    this.x = cast.from?.[0] ?? s.at[0];
    this.z = cast.from?.[1] ?? s.at[1];
    this.yaw = cast.from ? Math.atan2(s.at[0] - this.x, s.at[1] - this.z) : Math.atan2(s.look[0] - this.x, s.look[1] - this.z);
    this.seated = s.clip === 'sit';
    this.left = Math.max(4, lerp(s.stay[0], s.stay[1], rnd()) - cast.start);
    this.gait = new Gait(cast.height * (cast.model === 'child' ? 0.66 : 1), this);
    this.gait.shift(rnd() * 2 - 1, rnd() * 2 - 1);
    this.gazeT = 1 + rnd() * 3;
    this.sway = 6 + rnd() * 16;
    this.think = rnd() * 0.1;
    this.save();
    this.save();
    this.blend(1);
  }
  get at(): Stop {
    return this.cast.stops[this.stop];
  }
  /** What the body is doing, apart from walking there. */
  get clip(): ClipName {
    return this.path ? 'stand' : this.at.clip;
  }
  save(): void {
    [this.old, this.now] = [this.now, this.old];
    const n = this.now;
    n[POSE.x] = this.x;
    n[POSE.z] = this.z;
    n[POSE.yaw] = this.yaw;
    n[POSE.walk] = this.walk;
    n[POSE.phase] = this.gait.phase;
    for (let i = 0; i < 2; i++) {
      const f = this.gait.feet[i],
        o = POSE.foot[i];
      n[o] = f.x;
      n[o + 1] = f.z;
      n[o + 2] = f.yaw;
      n[o + 3] = f.lift;
      n[o + 4] = f.roll;
    }
  }
  /** The pose between the last two steps; screens do not run at exactly 60 Hz. */
  blend(k: number): void {
    const { old, now, pose } = this;
    for (let i = 0; i < pose.length; i++) pose[i] = old[i] + (now[i] - old[i]) * k;
    if (Math.abs(now[POSE.phase] - old[POSE.phase]) > 0.2) pose[POSE.phase] = now[POSE.phase];
  }
}

export class Crowd {
  readonly people: Person[];
  private acc = 0;
  constructor(cast: Cast[]) {
    const seed = rng(2026);
    this.people = cast.map((c, i) => new Person(c, i, rng(Math.floor(seed() * 1e9))));
    for (const p of this.people) if (p.cast.from) this.go(p, 0);
  }
  /** dt = 0 holds everybody exactly where they are. */
  update(dt: number): void {
    this.acc += dt;
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.step();
    }
    for (const p of this.people) p.blend(this.acc / STEP);
  }
  step(): void {
    for (const p of this.people) {
      if (p.path) this.advance(p);
      else this.rest(p);
      this.look(p);
      if (!p.seated) p.gait.update(STEP, p);
      p.clock += STEP;
      p.save();
    }
  }

  /* ---------------------------------------------------------------- standing */
  private rest(p: Person): void {
    p.left -= STEP;
    p.going = false;
    p.aim = 0;
    if (p.left <= 0 && p.cast.stops.length > 1 && !this.leave(p)) p.left = 2 + p.rnd() * 3;
    if (p.seated) return;
    p.vx = p.vz = p.speed = 0;
    p.walk = damp(p.walk, 0, 7, STEP);
    this.face(p, Math.atan2(p.at.look[0] - p.x, p.at.look[1] - p.z));
    // nobody stands like a post: now and then the weight finds a new place
    p.sway -= STEP;
    if (p.sway < 0) {
      p.sway = 11 + p.rnd() * 20;
      p.gait.shift(p.rnd() * 2 - 1, p.rnd() * 2 - 1);
    }
  }
  /** Sets off for the next stop that nobody else has or wants. */
  private leave(p: Person): boolean {
    const n = p.cast.stops.length;
    for (let k = 1; k < n; k++) if (this.vacant(p, (p.stop + k) % n) && this.go(p, (p.stop + k) % n)) return true;
    return false;
  }
  private vacant(p: Person, i: number): boolean {
    const [x, z] = p.cast.stops[i].at;
    for (const o of this.people) {
      if (o === p) continue;
      if (Math.hypot(o.x - x, o.z - z) < SPACE + 0.1 && !o.path) return false;
      if (o.path && Math.hypot(o.at.at[0] - x, o.at.at[1] - z) < SPACE + 0.1) return false;
    }
    return true;
  }
  private go(p: Person, i: number): boolean {
    const s = p.cast.stops[i],
      path = route([p.x, p.z], s.at, this.standing(p));
    if (!path) return false;
    // half a step back from a picture is taken without turning away from it
    p.edging =
      path.length * STRIDE < 1.7 && Math.abs(wrapAngle(Math.atan2(s.look[0] - s.at[0], s.look[1] - s.at[1]) - p.yaw)) < 0.7 && !p.cast.from;
    p.stop = i;
    p.path = path;
    p.node = 0;
    p.clock = p.stuck = p.bend = p.think = 0;
    p.drive = 1;
    p.reroute = 1;
    return true;
  }
  /** Everybody who will not get out of the way by himself. */
  private standing(p: Person): Standing[] {
    const out: Standing[] = [];
    for (const o of this.people)
      if (o !== p && (!o.path || o.speed < 0.1)) out.push({ x: o.x, z: o.z, look: o.path ? undefined : o.at.look });
    return out;
  }

  /* ---------------------------------------------------------------- walking */
  private advance(p: Person): void {
    const path = p.path!,
      n = path.length - 1;
    while (p.node < n && far(p, path[p.node + 1]) <= far(p, path[p.node])) p.node++;
    const left = this.remaining(p, path, n),
      ahead = path[Math.min(n, p.node + 1 + Math.round((0.32 + 0.5 * p.speed) / STRIDE))];
    let dx = ahead[0] - p.x,
      dz = ahead[1] - p.z;
    const dl = Math.hypot(dx, dz);
    if (dl > 1e-4) {
      dx /= dl;
      dz /= dl;
    }
    const heading = Math.atan2(dx, dz),
      // first turn towards the way, then go; the last steps may well be sideways
      turned = clamp(Math.cos(wrapAngle(heading - p.yaw)) * 1.1 + 0.25, 0.1, 1),
      free = p.edging ? 1 : lerp(p.speed > 0.35 ? Math.max(turned, 0.6) : turned, 1, smooth(1.1, 0.6, left)),
      v = Math.min(p.edging ? 0.42 : p.cast.pace * free, Math.sqrt(2 * BRAKE * Math.max(0, left - 0.012)));
    p.think -= STEP;
    if (p.think <= 0) {
      p.think = 0.1;
      this.decide(p, heading, v, left);
    }
    const want = v * p.drive,
      a = heading + p.bend,
      ax = Math.sin(a) * want - p.vx,
      az = Math.cos(a) * want - p.vz,
      al = Math.hypot(ax, az),
      lim = (want < p.speed ? 1.5 : START) * STEP,
      k = al > lim ? lim / al : 1;
    p.vx += ax * k;
    p.vz += az * k;
    this.move(p);
    p.going = want > 0.06;
    if (left < (p.speed * p.speed) / (2 * BRAKE) + 0.05) {
      p.aim = 0;
      p.push = BRAKE;
    } else {
      p.aim = want;
      p.push = want < p.speed ? 1.2 : START;
    }
    p.walk = damp(p.walk, smooth(0.14, 0.62, p.speed), 6, STEP);
    // the last steps already turn towards the picture
    const own = p.speed > 0.16 ? Math.atan2(p.vx, p.vz) : heading,
      face = Math.atan2(p.at.look[0] - p.at.at[0], p.at.look[1] - p.at.at[1]);
    this.face(p, p.edging ? face : own + wrapAngle(face - own) * smooth(0.85, 0.12, left));
    p.stuck = p.speed < 0.1 && p.clock > 1.2 ? p.stuck + STEP : Math.max(0, p.stuck - 3 * STEP);
    if (left < 0.035 && p.speed < 0.09) this.arrive(p);
    else if (p.stuck > 1.5) this.unstick(p);
  }
  /** Metres still to go, measured along the way, so that braking is even. */
  private remaining(p: Person, path: P2[], n: number): number {
    const i = p.node;
    if (i === n) return far(p, path[n]);
    const [ax, az] = path[i],
      [bx, bz] = path[i + 1],
      s = Math.hypot(bx - ax, bz - az) || 1e-6;
    return Math.max(0.05, (n - i) * s + ((ax - p.x) * (bx - ax) + (az - p.z) * (bz - az)) / s);
  }
  private arrive(p: Person): void {
    const [a, b] = p.at.stay;
    p.path = undefined;
    p.left = lerp(a, b, p.rnd());
    p.clock = p.stuck = 0;
  }
  /** Moves by one step, but never into somebody: whoever would come too close slides past instead. */
  private move(p: Person): void {
    for (const o of this.people) {
      if (o === p) continue;
      const min = o.cast.sync && o.cast.sync === p.cast.sync ? CLOSE - 0.08 : CLOSE,
        rx = o.x - p.x,
        rz = o.z - p.z,
        d = Math.hypot(rx, rz);
      if (d > min + 0.1) continue;
      const nx = rx / (d || 1),
        nz = rz / (d || 1),
        toward = p.vx * nx + p.vz * nz,
        may = Math.max(0, (d - min) * 6);
      if (toward > may) {
        p.vx -= nx * (toward - may);
        p.vz -= nz * (toward - may);
      }
    }
    const c = clearance(p.x, p.z);
    if (c < WALL + 0.16) {
      // the closer to a wall, the slower towards it: people slide along, they do not bump
      const e = 0.04,
        gx = clearance(p.x + e, p.z) - clearance(p.x - e, p.z),
        gz = clearance(p.x, p.z + e) - clearance(p.x, p.z - e),
        g = Math.hypot(gx, gz) || 1,
        k = (WALL - c) * 5 - (p.vx * gx + p.vz * gz) / g;
      if (k > 0) {
        p.vx += (gx / g) * k;
        p.vz += (gz / g) * k;
      }
    }
    p.x += p.vx * STEP;
    p.z += p.vz * STEP;
    p.speed = Math.hypot(p.vx, p.vz);
  }
  /** Weighs a few directions and speeds against each other: straight on is best, bumping into anybody is worst. */
  private decide(p: Person, heading: number, v: number, left: number): void {
    // somebody has stopped right on the way: go round him properly
    p.reroute -= 0.1;
    if (p.reroute <= 0 && this.barred(p)) {
      p.reroute = 1;
      const path = route([p.x, p.z], p.at.at, this.standing(p));
      if (path) {
        p.path = path;
        p.node = 0;
        return;
      }
    }
    let best = 1e9,
      bend = 0,
      drive = 0;
    const horizon = Math.min(2.4, left / Math.max(0.2, v));
    for (const s of SPEEDS)
      for (const a of ANGLES) {
        const vx = Math.sin(heading + a) * v * s,
          vz = Math.cos(heading + a) * v * s;
        // like in the street, people keep to the right when they meet
        let c = Math.abs(a) * 0.85 + (1 - s) * 0.75 + Math.abs(a - p.bend) * 0.35 + Math.abs(s - p.drive) * 0.15 + (a > 0 ? 0.07 : 0);
        c += this.crowding(p, vx, vz, horizon);
        for (let t = 0.4; t < 1.5; t += 0.5) {
          const r = clearance(p.x + vx * t, p.z + vz * t);
          if (r < WALL) c += 2 + (WALL - r) * 14;
        }
        if (c < best) {
          best = c;
          bend = a;
          drive = s;
        }
      }
    const wait = 1.15 + this.crowding(p, 0, 0, horizon) + p.stuck * 0.25;
    if (wait < best) {
      bend = p.bend;
      drive = 0;
    }
    p.bend = bend;
    p.drive = drive;
  }
  private crowding(p: Person, vx: number, vz: number, horizon: number): number {
    let c = 0;
    for (const o of this.people) {
      if (o === p) continue;
      const rx = o.x - p.x,
        rz = o.z - p.z;
      if (rx * rx + rz * rz > 16) continue;
      const wx = vx - o.vx,
        wz = vz - o.vz,
        ww = wx * wx + wz * wz,
        t = ww > 1e-4 ? clamp((rx * wx + rz * wz) / ww, 0, horizon) : 0,
        d = Math.hypot(rx - wx * t, rz - wz * t);
      if (d < SPACE) {
        const k = (SPACE - d) / SPACE;
        c += (1.2 + 13 * k) * k * (1.25 - (0.6 * t) / 2.4);
      }
    }
    return c;
  }
  private barred(p: Person): boolean {
    const path = p.path!;
    for (const o of this.people)
      if (o !== p && o.speed < 0.05)
        for (let i = p.node; i < Math.min(path.length, p.node + 11); i++)
          if (Math.hypot(path[i][0] - o.x, path[i][1] - o.z) < 0.66) return true;
    return false;
  }
  /** Two people in each other's way: first another way round, then another picture, at last a step aside. */
  private unstick(p: Person): void {
    if (p.stuck > 5) {
      if (!this.leave(p)) this.arrive(p);
      p.stuck = 0;
    } else if (p.reroute <= -1) {
      p.reroute = 1;
      const path = route([p.x, p.z], p.at.at, this.standing(p));
      if (path) {
        p.path = path;
        p.node = 0;
      }
    }
  }
  /** Turns like a body does: gathers speed, slows down in time. */
  private face(p: Person, yaw: number): void {
    const e = wrapAngle(yaw - p.yaw),
      acc = clamp(e * 16 - p.turn * 7.5, -7, 7);
    p.turn = clamp(p.turn + acc * STEP, -1.9, 1.9);
    if (Math.abs(e) < 0.004 && Math.abs(p.turn) < 0.02) p.turn = 0;
    p.yaw += p.turn * STEP;
  }

  /* ---------------------------------------------------------------- eyes */
  /** Passers-by draw a glance, and so do the pictures along the way. */
  private look(p: Person): void {
    p.gazeT -= STEP;
    p.shy -= STEP;
    if (p.shy < 0)
      for (const o of this.people) {
        if (o === p || o.speed < 0.3 || (o.cast.sync && o.cast.sync === p.cast.sync)) continue;
        const dx = o.x - p.x,
          dz = o.z - p.z,
          d = Math.hypot(dx, dz);
        if (d > 2.1 || Math.abs(wrapAngle(Math.atan2(dx, dz) - p.yaw)) > 1.25) continue;
        p.shy = 6 + p.rnd() * 9;
        if (p.rnd() < (p.path ? 0.7 : 0.4)) {
          p.gaze = { x: o.x + o.vx * 0.4, y: 1.52 * o.cast.height, z: o.z + o.vz * 0.4 };
          p.gazeT = 0.7 + p.rnd() * 0.5;
          return;
        }
        break;
      }
    if (p.gazeT > 0) return;
    p.gaze = undefined;
    p.gazeT = 1.6 + p.rnd() * 3.2;
    if (!p.path || p.rnd() < 0.35) return;
    let best = 5.5;
    for (const [x, y, z] of PICTURES) {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < best && Math.abs(wrapAngle(Math.atan2(x - p.x, z - p.z) - p.yaw)) < 1.35) {
        best = d;
        p.gaze = { x, y, z };
        p.gazeT = 1.3 + p.rnd() * 1.5;
      }
    }
  }
}
const far = (p: Person, q: P2): number => Math.hypot(q[0] - p.x, q[1] - p.z);
