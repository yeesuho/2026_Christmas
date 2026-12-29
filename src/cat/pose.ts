import * as THREE from 'three';
import { v3, type Rig, type Vec } from '../core/Rig';
import { clamp, smooth } from '../core/util';

/**
 * A cat pose as plain numbers in model axes (+X = the cat's left, +Y up, +Z nose, metres, radians), so poses can be mixed,
 * keyed and shifted in time channel by channel. Positive pitch lowers the nose, positive yaw turns to the cat's left.
 */
const LAYOUT = {
  root: 3,
  /** The whole pose turned about its middle: pitch, roll, height of the middle. Paws come along (tumbling). */
  spin: 3,
  pelvis: 3,
  spine1: 3,
  spine2: 3,
  chest: 3,
  neck: 3,
  head: 3,
  /** Neck pulled out of the shoulders. */
  reach: 3,
  /** Pitch left, pitch right, outward turn. */
  ears: 3,
  scapL: 3,
  scapR: 3,
  /** Sole offset from its rest print (x points outward), then pitch, yaw (outward), roll of the paw, then where elbow or knee points. */
  fL: 9,
  fR: 9,
  hL: 9,
  hR: 9,
  /** Elevation and azimuth of each segment in model space: 0 azimuth is straight back, positive swings it to the left. */
  tail: 12,
  /** Belly pushed up, breadth and length of the soft underside, extra tail length. */
  soft: 4,
} as const;
export type Channel = keyof typeof LAYOUT;
export type Pose = Float64Array;
export const CHANNELS = Object.keys(LAYOUT) as Channel[];
export const AT = {} as Record<Channel, number>;
let size = 0;
for (const c of CHANNELS) {
  AT[c] = size;
  size += LAYOUT[c];
}
export const SIZE = size;
export const span = (c: Channel): number => LAYOUT[c];
export type Leg = 'fL' | 'fR' | 'hL' | 'hR';
export const LEGS: Leg[] = ['fL', 'fR', 'hL', 'hR'];
export const DEG = Math.PI / 180;

/** Channel values; `f`, `h`, `scap` set both sides at once. Shorter lists leave the rest of a channel alone. */
export type Spec = Partial<Record<Channel | 'f' | 'h' | 'scap', number[]>>;
export function pose(spec: Spec, from: Pose = REST): Pose {
  const p = Float64Array.from(from);
  const put = (c: Channel, v: number[]): void => p.set(v, AT[c]);
  for (const [k, v] of Object.entries(spec) as [keyof Spec, number[]][])
    if (k === 'f' || k === 'h' || k === 'scap') {
      put(`${k}L`, v);
      put(`${k}R`, v);
    } else put(k, v);
  return p;
}
export const REST: Pose = new Float64Array(SIZE);
for (const l of ['fL', 'fR'] as const) REST.set([0.479, -0.2, -0.856], AT[l] + 6);
for (const l of ['hL', 'hR'] as const) REST.set([0.087, -0.265, 0.96], AT[l] + 6);
[18, 22, 24, 24, 22, 20].forEach((e, i) => (REST[AT.tail + i * 2] = e * DEG));
REST.set([0, 1, 1, 0], AT.soft);

export const mix = (a: Pose, b: Pose, k: number, out: Pose = new Float64Array(SIZE)): Pose => {
  for (let i = 0; i < SIZE; i++) out[i] = a[i] + (b[i] - a[i]) * k;
  return out;
};
/** Adds `k` times a list of numbers to one channel. */
export const add = (p: Pose, c: Channel, v: number[], k = 1): Pose => {
  for (let i = 0; i < v.length; i++) p[AT[c] + i] += v[i] * k;
  return p;
};
const EU = new THREE.Euler(0, 0, 0, 'YXZ');
const turnOf = (p: Pose, c: Channel, q: THREE.Quaternion): THREE.Quaternion => q.setFromEuler(EU.set(p[AT[c]], p[AT[c] + 1], p[AT[c] + 2]));
/**
 * Turns the face to an absolute direction in model space, whatever the trunk under it does. The neck takes `share` of the way,
 * or keeps its own angle when `share` is not given.
 */
export function face(p: Pose, pitch: number, yaw = 0, roll = 0, share?: number): Pose {
  const chain = new THREE.Quaternion(),
    q = new THREE.Quaternion();
  for (const c of ['pelvis', 'spine1', 'spine2', 'chest'] as const) chain.multiply(turnOf(p, c, q));
  const way = chain.invert().multiply(new THREE.Quaternion().setFromEuler(EU.set(pitch, yaw, roll)));
  const neck = share === undefined ? turnOf(p, 'neck', new THREE.Quaternion()) : new THREE.Quaternion().slerp(way, share);
  EU.setFromQuaternion(neck);
  p.set([EU.x, EU.y, EU.z], AT.neck);
  EU.setFromQuaternion(neck.invert().multiply(way));
  p.set([EU.x, EU.y, EU.z], AT.head);
  return p;
}
/** The same pose seen in a mirror. */
export function mirror(p: Pose): Pose {
  const o = Float64Array.from(p),
    swap = (a: Channel, b: Channel): void => {
      for (let i = 0; i < span(a); i++) [o[AT[a] + i], o[AT[b] + i]] = [p[AT[b] + i], p[AT[a] + i]];
    };
  o[AT.root] *= -1;
  for (const c of ['pelvis', 'spine1', 'spine2', 'chest', 'neck', 'head'] as const) {
    o[AT[c] + 1] *= -1;
    o[AT[c] + 2] *= -1;
  }
  o[AT.reach] *= -1;
  [o[AT.ears], o[AT.ears + 1]] = [p[AT.ears + 1], p[AT.ears]];
  swap('fL', 'fR');
  swap('hL', 'hR');
  swap('scapL', 'scapR');
  for (let i = 0; i < 6; i++) o[AT.tail + i * 2 + 1] *= -1;
  return o;
}

/* ---- time */
/** Starts and stops without a jerk. */
export const ease = (x: number): number => {
  const u = clamp(x);
  return u * u * u * (u * (6 * u - 15) + 10);
};
/** When each paw takes its turn within the time between two keys, so a cat never moves all four at once. */
const TURN: Record<Leg, [number, number]> = { hL: [0, 0.55], fR: [0.12, 0.66], hR: [0.36, 0.9], fL: [0.48, 1] };
export interface Key {
  t: number;
  p: Pose;
  /** Paws are pushed along the ground to this key instead of being lifted. */
  slide?: boolean;
  /** Another order for the paws on the way to this key. */
  turn?: Partial<Record<Leg, [number, number]>>;
}
/** Height of a paw over the course of its step, 0..1. Rounding may carry k past 1, where the sine turns negative and a power is no number. */
export const arc = (k: number): number => Math.max(0, Math.sin(Math.PI * k)) ** 1.4;
/** Monotone cubics through rows of numbers, one row per moment: no overshoot, and rest only where two rows are the same. */
export function through(ts: number[], v: ArrayLike<number>[]): (c: number, t: number) => number {
  const n = ts.length,
    M = v.map((r) => new Float64Array(r.length));
  for (let c = 0; c < M[0].length; c++)
    for (let i = 1; i < n - 1; i++) {
      const a = (v[i][c] - v[i - 1][c]) / (ts[i] - ts[i - 1]),
        b = (v[i + 1][c] - v[i][c]) / (ts[i + 1] - ts[i]);
      M[i][c] = a * b <= 0 ? 0 : (2 * a * b) / (a + b);
    }
  return (c, t) => {
    if (t <= ts[0]) return v[0][c];
    if (t >= ts[n - 1]) return v[n - 1][c];
    const i = before(ts, t),
      h = ts[i + 1] - ts[i],
      s = (t - ts[i]) / h,
      s2 = s * s,
      s3 = s2 * s;
    return (
      (2 * s3 - 3 * s2 + 1) * v[i][c] + (s3 - 2 * s2 + s) * h * M[i][c] + (3 * s2 - 2 * s3) * v[i + 1][c] + (s3 - s2) * h * M[i + 1][c]
    );
  };
}
/** The last moment before t, never the very last one. */
export const before = (ts: number[], t: number): number => {
  let i = 0;
  while (i < ts.length - 2 && t > ts[i + 1]) i++;
  return i;
};
/**
 * Flows through keyed poses. Every number follows a monotone cubic, so nothing overshoots and the cat only stands still where
 * two keys say so. A paw whose print moves is picked up, carried and put down. `lag` delays single channels: a late tail and an
 * early head are most of what makes a move look alive.
 */
export function timeline(keys: Key[], lag: Partial<Record<Channel, number>> = {}): (t: number) => Pose {
  const n = keys.length,
    ts = keys.map((k) => k.t),
    at = through(
      ts,
      keys.map((k) => k.p),
    );
  return (t) => {
    const o = new Float64Array(SIZE);
    for (const c of CHANNELS) {
      const from = AT[c],
        late = lag[c] ?? 0;
      if (c === 'tail') {
        for (let i = 0; i < 12; i++) o[from + i] = at(from + i, t - (late || 0.045) * (1 + (i >> 1)));
        continue;
      }
      if (!LEGS.includes(c as Leg)) {
        for (let i = 0; i < span(c); i++) o[from + i] = at(from + i, t - late);
        continue;
      }
      const u = clamp(t - late, keys[0].t, keys[n - 1].t),
        i = before(ts, u),
        a = keys[i].p,
        b = keys[Math.min(n - 1, i + 1)],
        w = b.slide ? ([0, 1] as const) : (b.turn?.[c as Leg] ?? TURN[c as Leg]),
        s = n > 1 ? (u - keys[i].t) / (b.t - keys[i].t) : 1,
        d = Math.hypot(b.p[from] - a[from], b.p[from + 2] - a[from + 2]),
        k = ease((s - w[0]) / (w[1] - w[0]));
      for (let q = 0; q < 9; q++) o[from + q] = a[from + q] + (b.p[from + q] - a[from + q]) * k;
      if (!b.slide && d > 0.008) o[from + 1] += Math.min(0.055, 0.014 + d * 0.24) * arc(k);
    }
    return o;
  };
}

/* ---- space */
/** Contact points of the paws at rest: heel and ball of the sole. The wrist or hock rolls over them. */
export const SOLE = { f: { x: 0.078, heel: 0.174, ball: 0.28 }, h: { x: 0.094, heel: -0.266, ball: -0.167 } } as const;
const E = new THREE.Euler(0, 0, 0, 'YXZ'),
  Q = new THREE.Quaternion();
/** Where wrist or hock ends up, and how the paw is turned, for a leg channel. */
export function paw(rig: Rig, p: Pose, l: Leg, at: Vec, q: THREE.Quaternion): void {
  const o = AT[l],
    s = l[1] === 'L' ? 1 : -1,
    f = SOLE[l[0] as 'f' | 'h'],
    j = rig.rest(`${l[0]}Paw${l[1]}`),
    pitch = p[o + 3];
  q.setFromEuler(E.set(pitch, p[o + 4] * s, p[o + 5] * s));
  const z = pitch >= 0 ? f.ball : f.heel;
  at.set(j.x - f.x * s, j.y, j.z - z)
    .applyQuaternion(q)
    .add(v3((f.x + p[o]) * s, p[o + 1], z + p[o + 2]));
}
/** A foreleg on its way out takes the shoulder blade along, then borrows a little length that the fur hides. */
const BLADE = 0.055,
  STRETCH = 1.22,
  /** Joints never snap straight: from here on the leg grows longer instead of only opening its elbow. */
  SOFT = 0.92;
/** How far open the leg is for a paw at distance r, both as shares of the leg's length. */
const open = (r: number): number => (r < SOFT ? r : SOFT + (1 - SOFT) * (1 - Math.exp((SOFT - r) / (1 - SOFT))));

/** Puts the skeleton into a pose. */
export function apply(rig: Rig, p: Pose): void {
  const g = (c: Channel, i: number): number => p[AT[c] + i];
  const spin = new THREE.Quaternion().setFromEuler(new THREE.Euler(g('spin', 0), 0, g('spin', 1), 'YXZ')),
    mid = v3(0, g('spin', 2), 0),
    turned = g('spin', 0) !== 0 || g('spin', 1) !== 0,
    off = mid.clone().sub(mid.clone().applyQuaternion(spin));
  rig.move(g('root', 0) + off.x, g('root', 1) + off.y, g('root', 2) + off.z);
  if (turned) rig.setDelta('root', spin);
  for (const b of ['pelvis', 'spine1', 'spine2', 'chest'] as const) rig.turn(b, g(b, 0), g(b, 1), g(b, 2));
  rig.slide('neck', g('reach', 0) * 0.5, g('reach', 1) * 0.5, g('reach', 2) * 0.5);
  rig.turn('neck', g('neck', 0), g('neck', 1), g('neck', 2));
  // the head joint is pushed along the chest's axes, whatever the neck does in between
  const h = v3(g('reach', 0), g('reach', 1), g('reach', 2))
    .multiplyScalar(0.5)
    .applyQuaternion(rig.delta('chest'))
    .applyQuaternion(Q.copy(rig.delta('neck')).invert());
  rig.slide('head', h.x, h.y, h.z);
  rig.turn('head', g('head', 0), g('head', 1), g('head', 2));
  rig.turn('earL', g('ears', 0), g('ears', 2), 0);
  rig.turn('earR', g('ears', 1), -g('ears', 2), 0);
  const at = v3(),
    q = new THREE.Quaternion();
  for (const l of LEGS) {
    const [k, s] = l,
      o = AT[l],
      m = s === 'L' ? 1 : -1,
      up = `${k}Up${s}`,
      lo = `${k}Lo${s}`,
      end = `${k}Paw${s}`,
      full = rig.len(up, lo) + rig.len(lo, end);
    paw(rig, p, l, at, q);
    const pole = v3(p[o + 6] * m, p[o + 7], p[o + 8]);
    if (turned) {
      at.sub(mid).applyQuaternion(spin).add(mid);
      q.premultiply(spin);
      pole.applyQuaternion(spin);
    }
    if (k === 'f') {
      const c = s === 'L' ? 'scapL' : 'scapR',
        blade = v3(g(c, 0) * m, g(c, 1), g(c, 2));
      rig.slide(c, blade.x, blade.y, blade.z);
      const d = at.clone().sub(rig.pos(up)),
        give = BLADE * smooth(0.8, 1.35, d.length() / full);
      if (give > 0) {
        blade.add(d.setLength(give).applyQuaternion(Q.copy(rig.delta('chest')).invert()));
        rig.slide(c, blade.x, blade.y, blade.z);
      }
    }
    const r = rig.pos(up).distanceTo(at) / full,
      x = Math.min(r / open(r), STRETCH) - 1;
    for (const [a, b] of [
      [up, lo],
      [lo, end],
    ]) {
      const e = rig.rest(b).clone().sub(rig.rest(a)).multiplyScalar(x);
      rig.slide(b, e.x, e.y, e.z);
    }
    rig.ik(up, lo, end, at, pole, 1 + x);
    // wrist and hock fold only so far before the skin would crumple
    const fold = Q.copy(rig.delta(lo)).invert().multiply(q),
      a = 2 * Math.acos(Math.min(1, Math.abs(fold.w))),
      most = k === 'f' ? 1.9 : 1.1;
    rig.setDelta(
      end,
      a > most
        ? rig
            .delta(lo)
            .clone()
            .multiply(new THREE.Quaternion().slerp(fold, most / a))
        : q,
    );
  }
  const long = g('soft', 3);
  for (let i = 0; i < 6; i++) {
    const n = `tail${i + 1}`,
      e = g('tail', i * 2),
      a = g('tail', i * 2 + 1);
    if (i && long) {
      const d = rig
        .rest(n)
        .clone()
        .sub(rig.rest(`tail${i}`))
        .multiplyScalar(long);
      rig.slide(n, d.x, d.y, d.z);
    }
    rig.aim(n, v3(Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)).applyQuaternion(spin), false);
  }
  rig.slide('belly', 0, g('soft', 0), 0);
  rig.swell('belly', g('soft', 1), 1, g('soft', 2));
}
