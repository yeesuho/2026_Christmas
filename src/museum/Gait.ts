import { clamp, lerp, smooth, wrapAngle } from '../core/util';

/** What the feet need to know about the body they carry. Yaw 0 looks along +Z; a person's left is +X then. */
export interface Mover {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  /** Turning speed, rad/s. */
  turn: number;
  /** The speed it is heading for and how hard it gets there (m/s²), so that every foot lands where the body will be. */
  aim: number;
  push: number;
  /** Wants to walk. */
  going: boolean;
}
export interface Foot {
  /** Where the ball of the foot stands (or would, were the sole flat): the point a foot rolls over and swivels on. */
  x: number;
  z: number;
  yaw: number;
  /** Height above the floor, and pitch: positive = heel up over the ball, negative = toes up over the heel. */
  lift: number;
  roll: number;
  /** Progress of the swing, 0..1, or -1 while the foot carries weight. */
  u: number;
  /** Seconds since it landed. */
  age: number;
  from: { x: number; z: number; yaw: number; roll: number };
  hit: number;
}
/** Share of a cycle that a foot stays on the floor; below 1 m/s both feet overlap for about a tenth of it. */
const DUTY = 0.61,
  /** Slower than this counts as standing. */
  CREEP = 0.05,
  /** The ball of the foot is this far in front of the middle of the body when somebody stands. */
  BALL = 0.07,
  /** The body can turn this far over a foot before the foot swivels along. */
  TWIST = 0.8;

/**
 * Two feet that stay where they were put down. The body moves over them; each foot waits for its turn and then swings to where
 * the body is going to be. When the body stops, the foot left behind closes up beside the other, so nobody can freeze in a stride.
 */
export class Gait {
  /** In cycles: the left heel lands at whole numbers, the right one half a cycle later. The arms follow it. */
  phase = 0;
  readonly feet: [Foot, Foot];
  /** Place of each foot beside the standing body: across, along, and how far it points outwards. */
  private rest: { x: number; z: number; out: number }[] = [];
  private stride = false;

  /** `leg`: size of the person's legs relative to a 1.8 m adult. */
  constructor(
    readonly leg: number,
    at: Mover,
  ) {
    this.shift(0, 0);
    this.feet = [0, 1].map((i) => {
      const p = this.beside(i, at.x, at.z, at.yaw, 0);
      return { ...p, lift: 0, roll: 0, u: -1, age: 9, from: { x: p.x, z: p.z, yaw: p.yaw, roll: 0 }, hit: 0 };
    }) as [Foot, Foot];
  }
  /** Settles into a slightly different stance; a and b run from -1 to 1. */
  shift(a: number, b: number): void {
    const k = this.leg;
    this.rest = [
      { x: (0.1 + a * 0.015) * k, z: (0.03 + a * 0.05) * k, out: 0.12 + b * 0.09 },
      { x: -(0.1 + b * 0.015) * k, z: (-0.03 - a * 0.04) * k, out: -0.12 + a * 0.09 },
    ];
  }
  private beside(i: number, x: number, z: number, yaw: number, walk: number): { x: number; z: number; yaw: number } {
    const r = this.rest[i],
      a = lerp(r.x, Math.sign(r.x) * 0.062 * this.leg, walk),
      b = lerp(BALL + r.z / this.leg, 0.025, walk) * this.leg,
      s = Math.sin(yaw),
      c = Math.cos(yaw);
    return { x: x + c * a + s * b, z: z - s * a + c * b, yaw: yaw + r.out * (1 - walk * 0.55) };
  }
  /** Length of one step at speed v. */
  private step(v: number): number {
    return this.leg * (0.24 + (0.34 * v) / Math.sqrt(this.leg));
  }
  /**
   * Cycles per second: set by the speed, but never so slow that a foot hangs in the air; the first and the last steps are quick,
   * and steps sideways or backwards are short.
   */
  private rate(m: Mover, v: number): number {
    const long = lerp(0.52, 1, ahead(m, m.yaw));
    return Math.max(lerp(1.2, 0.7, clamp(v / 0.55)) / Math.sqrt(this.leg), v / (2 * this.step(v) * long));
  }
  /** Where foot i will have to stand when it lands in `t` seconds. */
  private aim(i: number, m: Mover, v: number, t: number, rate: number): { x: number; z: number; yaw: number } {
    const a = m.aim > v ? m.push : -m.push,
      tc = Math.min(t, (m.aim - v) / a),
      vl = v + a * tc,
      way = (v + 0.5 * a * tc) * tc + vl * (t - tc),
      d = v > 1e-3 ? (way + (vl * DUTY) / (2 * rate)) / v : 0,
      yaw = m.yaw + clamp(m.turn * (t + (vl > CREEP ? (0.4 * DUTY) / rate : 0)), -0.9, 0.9);
    return this.beside(i, m.x + m.vx * d, m.z + m.vz * d, yaw, Math.min(1, vl / 0.45));
  }
  /** How badly a foot stands in the wrong place, 0 = fine. */
  private need(i: number, m: Mover): number {
    const p = this.beside(i, m.x, m.z, m.yaw, 0),
      f = this.feet[i],
      d = Math.hypot(p.x - f.x, p.z - f.z) / (0.05 * this.leg),
      a = Math.abs(wrapAngle(p.yaw - f.yaw)) / 0.3;
    return d > 1 || a > 1 ? d + a : 0;
  }
  private start(i: number): void {
    const p = Math.floor(this.phase) + DUTY + (i ? 0.5 : 0);
    this.phase = p - this.phase > 1 ? p - 1 : p < this.phase ? p + 1 : p;
    this.stride = true;
  }
  get standing(): boolean {
    return !this.stride;
  }

  update(dt: number, m: Mover): void {
    const v = Math.hypot(m.vx, m.vz),
      [l, r] = this.feet;
    for (const f of this.feet) f.age += dt;
    if (l.u < 0 && r.u < 0) {
      if (v < CREEP && !m.going) {
        // standing: only a foot that is out of place moves, one at a time
        const a = this.need(0, m),
          b = this.need(1, m);
        if (!a && !b) {
          this.stride = false;
          this.settle(dt, m, v);
          return;
        }
        if (Math.min(l.age, r.age) > 0.06) this.start(a >= b ? 0 : 1);
      } else if (!this.stride) {
        // the first step belongs to the foot that is further behind, or to the side one turns to
        const s = v > CREEP ? 1 / v : 0,
          back = (f: Foot): number => (f.x - m.x) * m.vx * s + (f.z - m.z) * m.vz * s;
        this.start(Math.abs(m.turn) > 0.4 ? (m.turn > 0 ? 0 : 1) : back(l) < back(r) ? 0 : 1);
      }
    }
    if (!this.stride) return;
    const rate = this.rate(m, v),
      was = this.phase;
    this.phase += rate * dt;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i],
        p = this.phase + i * 0.5,
        q = p - Math.floor(p);
      if (q >= DUTY) {
        if (f.u < 0) {
          // a standing person's other foot has no reason to lift
          if (v < CREEP && !m.going && !this.need(i, m)) {
            this.phase = was;
            this.stride = false;
            break;
          }
          f.from.x = f.x;
          f.from.z = f.z;
          f.from.yaw = f.yaw;
          f.from.roll = f.roll;
        }
        f.u = (q - DUTY) / (1 - DUTY);
        this.swing(m, f, this.aim(i, m, v, ((1 - f.u) * (1 - DUTY)) / rate, rate));
      } else if (f.u >= 0) {
        this.swing(m, f, this.aim(i, m, v, 0, rate));
        f.u = -1;
        f.age = 0;
        f.lift = 0;
      }
    }
    this.settle(dt, m, v);
  }
  private swing(m: Mover, f: Foot, to: { x: number; z: number; yaw: number }): void {
    const u = f.u,
      e = u * u * (3 - 2 * u),
      a = f.from,
      len = Math.hypot(to.x - a.x, to.z - a.z) / this.leg,
      // only a step forwards rolls from heel to toe; sideways and backwards the foot stays level
      k = clamp(len / 0.95) * ahead(m, to.yaw);
    f.x = lerp(a.x, to.x, e);
    f.z = lerp(a.z, to.z, e);
    f.yaw = a.yaw + wrapAngle(to.yaw - a.yaw) * e;
    f.lift = Math.sin(Math.PI * Math.min(1, u * 1.04)) * (0.028 + 0.055 * clamp(len / 0.95)) * this.leg;
    // the toes leave last, pass low over the floor and lead with the heel
    f.hit = 0.3 * k;
    f.roll = u < 0.5 ? lerp(a.roll, 0.1 * k, smooth(0, 0.5, u)) : lerp(0.1 * k, -f.hit, smooth(0.5, 0.95, u));
  }
  /** Feet on the floor: the sole claps down after the heel, and the heel comes up as the body leaves the foot behind. */
  private settle(dt: number, m: Mover, v: number): void {
    const s = v > 1e-3 ? 1 / v : 0;
    for (const f of this.feet) {
      if (f.u >= 0) continue;
      const lag = ((m.x - f.x) * m.vx + (m.z - f.z) * m.vz) * s + BALL * this.leg,
        up = 0.8 * smooth(0.1, 0.4, lag / this.leg) * clamp(v / 0.3) * ahead(m, f.yaw),
        to = f.age < 0.14 ? -f.hit * (1 - smooth(0, 0.14, f.age)) : up;
      f.roll += (to - f.roll) * (f.age < 0.14 ? 1 : 1 - Math.exp(-22 * dt));
      const t = wrapAngle(f.yaw - m.yaw);
      if (Math.abs(t) > TWIST) f.yaw -= t - Math.sign(t) * TWIST;
    }
  }
}
/** 1 when the body moves where the foot points, 0 when it moves sideways or backwards. */
function ahead(m: Mover, yaw: number): number {
  const v = Math.hypot(m.vx, m.vz);
  return v < 0.05 ? 0 : clamp(((m.vx * Math.sin(yaw) + m.vz * Math.cos(yaw)) / v) * 1.5 - 0.3);
}
