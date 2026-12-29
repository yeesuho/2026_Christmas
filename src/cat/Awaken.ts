import { CONFIG } from '../config';
import { clamp, lerp, smooth, TAU } from '../core/util';
import { add, arc, AT, before, DEG, ease, face, LEGS, pose, SIZE, SOLE, through, timeline, type Leg, type Pose, type Spec } from './pose';
import { CROUCH, CURL, FORE, LOAF, STAND } from './poses';

/**
 * The cat wakes on its cushion, stretches, looks over the sill and hops down into the room: one unbroken performance,
 * authored in the room's own coordinates so that every paw stays exactly where it was put while the body moves on.
 * CatClips bakes `awakenPose`, the cinematic carries the cat along `stage`; both are functions of the same clock.
 */
const N = CONFIG.nook,
  FLOOR = 0.02;
export const CUSHION = { x: N.catX + 0.02, y: N.sillY + 0.15, z: N.catZ - 0.015, yaw: -1.75 };
/** Where the cat stands when it is yours. */
export const HOME = { x: 0.4, y: FLOOR, z: 2.12, yaw: 1.5 };
/** Seconds at which the big moments begin or are reached; eyes, sounds and camera go by the same clock. */
export const BEAT = {
  eyes: 0.5,
  lift: 1.6,
  yawn: 2.1,
  reach: 3.6,
  bow: 4.4,
  round: 4.82,
  edge: 5.94,
  push: 6.18,
  leap: 6.3,
  touch: 6.88,
  back: 7.5,
  end: 8.7,
};
const B = BEAT;

/* ---- the way through the room */
/** On the cushion: seconds, x and z from its middle, heading. */
const SILL = [
  [0, 0, 0, CUSHION.yaw],
  [B.yawn, 0, 0, CUSHION.yaw],
  [B.yawn + 0.75, 0, 0.01, -1.42],
  [B.reach, 0.01, 0.02, -1.2],
  [B.bow, 0.01, 0.03, -1.12],
  [B.round, 0.01, 0.03, -1.1],
  [B.round + 0.65, 0.03, 0.05, -0.36],
  [B.edge, 0.07, 0.12, 0.45],
  [B.push, 0.075, 0.12, 0.48],
];
const sill = through(
    SILL.map((k) => k[0]),
    SILL,
  ),
  edge = { x: CUSHION.x + 0.075, z: CUSHION.z + 0.12, yaw: 0.48 },
  down = { x: 0.24, z: 1.84 },
  /** Gravity is a little kinder than in play, and the forelegs touch the floor while the hips are still this high. */
  G = 11,
  HIGH = 0.2,
  T = B.touch - B.leap,
  P = B.leap - B.push,
  leap = {
    x: (down.x - edge.x) / (T + P / 2),
    y: (FLOOR + HIGH - CUSHION.y + (G * T * T) / 2) / (T + P / 2),
    z: (down.z - edge.z) / (T + P / 2),
  },
  /** Seconds the cat rolls on after landing. */
  ROLL = 0.2,
  GIVE = 9;
export interface At {
  x: number;
  y: number;
  z: number;
  yaw: number;
}
/** The cat's origin in the room at time t. */
export function stage(t: number, out: At = { x: 0, y: 0, z: 0, yaw: 0 }): At {
  if (t <= B.push) {
    out.x = CUSHION.x + sill(1, t);
    out.y = CUSHION.y;
    out.z = CUSHION.z + sill(2, t);
    out.yaw = sill(3, t);
    return out;
  }
  // hind legs push while the paws still stand on the cushion, then nothing but gravity
  const s = Math.min(t, B.leap) - B.push,
    u = clamp(t - B.leap, 0, T),
    way = (s * s) / (2 * P) + u;
  out.x = edge.x + leap.x * way;
  out.y = CUSHION.y + leap.y * way - (G * u * u) / 2;
  out.z = edge.z + leap.z * way;
  out.yaw = edge.yaw;
  if (t > B.touch) {
    const a = t - B.touch,
      r = Math.min(a, ROLL),
      on = r - (r * r) / (2 * ROLL),
      v = leap.y - G * T,
      // the last turn: away from the window, towards the door
      e = ease((t - B.back - 0.38) / (B.end - 0.2 - B.back - 0.38));
    // legs are springs that do not swing back
    out.y = FLOOR + (HIGH + (v + GIVE * HIGH) * a) * Math.exp(-GIVE * a);
    out.x = lerp(down.x + leap.x * on, HOME.x, e);
    out.z = lerp(down.z + leap.z * on, HOME.z, e);
    out.yaw = lerp(edge.yaw, HOME.yaw, e);
  }
  return out;
}

/* ---- the performance */
interface Beat {
  t: number;
  p: Pose;
  /** Direction of the face in the room: pitch (down is positive), yaw, roll. */
  look: number[];
  /** Paws that keep the print of the beat before. */
  keep?: Leg[];
  /** Off the ground: the legs belong to the body, not to the room. */
  air?: boolean;
  /** Paws are pushed along instead of stepping. */
  slide?: boolean;
  /** When each paw takes its step, as a share of the time since the last beat. */
  turn?: Partial<Record<Leg, [number, number]>>;
}
const beat = (t: number, look: number[], from: Pose, spec: Spec = {}, more: Partial<Beat> = {}): Beat => {
  const p = pose(spec, from);
  // the neck takes its share of the way to where the face looks; the head is solved again for every frame
  if (!spec.neck) face(p, look[0], look[1] - stage(t).yaw, look[2], 0.45);
  return { t, look, p, ...more };
};
const up = (...e: number[]): number[] => e.flatMap((v) => [v * DEG, 0]);
/** Turns the trunk ahead of the hips, for a cat that comes round. */
const round = (hips: number, spine: number): Spec => ({
  pelvis: [0.02, -hips, 0],
  spine1: [0, spine, 0],
  spine2: [0, spine, 0],
  chest: [0, spine, 0],
});
const LIFT = pose({ neck: [0.02, 0.42, 0], reach: [0.01, 0.02, 0.03], chest: [0.06, 0.34, -0.03], ears: [0.1, 0.1, 0] }, CURL);
const SPHINX = pose(
  {
    root: [0, -0.146, 0],
    pelvis: [-0.16, -0.16, 0.05],
    spine1: [0.07, 0.12, 0],
    spine2: [0.05, 0.12, 0],
    chest: [0.0, 0.1, 0],
    reach: [0, 0.015, 0.02],
    ears: [-0.3, -0.3, 0.12],
    fL: [0.02, 0, 0.12, 0, 0.1, 0, 0.7, 0.1, -1],
    fR: [0.0, 0, 0.1, 0, 0, 0, 0.7, 0.1, -1],
    h: [0.08, 0, 0.12, 0, 0.2, 0, 0.7, 0.6, 1],
    tail: [-42, 24, -48, 56, -32, 92, -8, 126, 0, 152, 2, 168].map((v) => v * DEG),
    soft: [0.024, 1.07, 1.03, 0.2],
  },
  LOAF,
);
/** Chest down between the outstretched forelegs, rump and tail up. */
const STRETCH = pose({
  root: [0, 0.014, -0.05],
  pelvis: [0.215],
  spine1: [0.06],
  spine2: [0.02],
  chest: [-0.09],
  reach: [0, 0, 0.03],
  ears: [-0.26, -0.26, 0.12],
  f: [0.012, 0, 0.215, 0, 0.08, 0, 0.7, -0.1, -1],
  h: [0.004, 0, -0.01],
  tail: up(60, 76, 84, 76, 52, 20),
});
const DIVE = pose({
  root: [0, 0.02, 0.02],
  pelvis: [0.14],
  spine1: [0.06],
  spine2: [0.05],
  chest: [0.02],
  ears: [-0.22, -0.22, 0.1],
  f: [0.004, 0.06, 0.13, 0.35],
  h: [0.006, 0.05, -0.09, 0.8],
  tail: up(22, 28, 30, 26, 18, 10),
});
const ASLEEP = [0.07, CUSHION.yaw + 1.72, 0.1],
  FEET: Leg[] = ['fL', 'fR', 'hL', 'hR'],
  // to the visitor, who looks in over the sill
  YOU = 0.21;
const beats: Beat[] = [
  { t: 0, p: CURL, look: ASLEEP },
  { t: B.lift - 0.8, p: CURL, look: ASLEEP },
  // the head comes up from the paws and finds you
  beat(B.lift, [-0.14, YOU, 0.04], LIFT, { neck: [0.02, 0.42, 0] }),
  beat(B.yawn, [-0.17, YOU, -0.12], LIFT, { neck: [0.0, 0.42, 0], root: [-0.02, -0.15, 0.02] }),
  // uncurls while the yawn builds up
  beat(B.yawn + 0.75, [-0.42, 0.04, 0.05], SPHINX, {}, { turn: { fR: [0, 0.4], fL: [0.35, 0.8], hR: [0.2, 0.6], hL: [0.55, 1] } }),
  // forepaws are pushed out over the cushion, toes spread, still lying
  beat(
    B.reach,
    [-0.36, -0.42, 0],
    SPHINX,
    {
      root: [0, -0.142, -0.035],
      pelvis: [-0.06, -0.06, 0],
      spine1: [0.07, 0.05, 0],
      spine2: [0.05, 0.05, 0],
      chest: [0.02, 0.04, 0],
      reach: [0, 0.005, 0.035],
      ears: [-0.34, -0.34, 0.14],
      f: [0.012, 0, 0.215, 0, 0.08, 0, 0.7, 0, -1],
    },
    { slide: true, keep: ['hL', 'hR'] },
  ),
  // hind first
  beat(B.bow, [-0.3, -0.5, 0], STRETCH, {}, { keep: ['fL', 'fR'] }),
  beat(
    B.round,
    [-0.2, -0.16, 0.03],
    STRETCH,
    { root: [0, 0.018, -0.068], pelvis: [0.232], chest: [-0.12], reach: [0, 0, 0.035], tail: up(64, 82, 92, 86, 62, 28) },
    { keep: FEET },
  ),
  // turns about to the room, one paw after the other
  beat(
    B.round + 0.65,
    [0.04, 0.16, 0.02],
    STAND,
    { root: [0, -0.014, 0], ...round(0.14, 0.14), tail: up(52, 66, 72, 62, 40, 14) },
    { turn: { fL: [0, 0.5], hR: [0.08, 0.55], fR: [0.42, 0.94], hL: [0.5, 1] } },
  ),
  // and looks how far down it is
  beat(
    B.edge,
    [0.62, 0.53, 0.03],
    STAND,
    {
      root: [0, -0.03, 0.03],
      pelvis: [0.1],
      spine1: [0.04],
      chest: [0.05],
      reach: [0, -0.02, 0.05],
      ears: [0.16, 0.16, 0],
      f: [0, 0, 0.02],
      tail: up(48, 58, 60, 50, 32, 12),
    },
    { turn: { fL: [0, 0.45], hR: [0.08, 0.52], fR: [0.42, 0.9], hL: [0.5, 1] } },
  ),
  // weight back on the haunches
  beat(B.push, [0.38, 0.5, 0], CROUCH, { root: [0, -0.078, -0.035], ears: [0.05, 0.05, 0] }, { keep: FEET }),
  // stretched out over the edge, then nose down with the forelegs feeling for the floor
  beat(
    B.leap,
    [0.25, 0.5, 0],
    DIVE,
    { root: [0, 0, 0.02], pelvis: [-0.16], f: [0, 0.1, 0.16, 0.5], h: [0.002, -0.02, -0.1, 0.85] },
    { air: true },
  ),
  beat(B.leap + 0.28, [0.3, 0.5, 0], DIVE, {}, { air: true }),
  beat(
    B.touch,
    [0.14, 0.52, 0],
    FORE,
    {
      root: [0, 0, 0],
      pelvis: [0.5],
      spine1: [0.06],
      chest: [-0.12],
      f: [0.012, -HIGH, 0.14, 0.05],
      h: [0.01, 0.0, 0.06, 0.55],
      tail: up(50, 62, 66, 58, 42, 24),
    },
    { air: true },
  ),
  beat(
    B.touch + 0.12,
    [0.12, 0.52, 0],
    FORE,
    { root: [0, 0, 0], pelvis: [0.2], chest: [-0.1], h: [0.014, 0, 0.12] },
    { keep: ['fL', 'fR'] },
  ),
  beat(B.touch + 0.3, [0.02, 0.36, 0], STAND, { pelvis: [-0.02], tail: up(20, 24, 28, 30, 26, 18) }, { keep: FEET }),
  // a look back at you
  beat(B.back, [-0.42, -1.0, 0.06], STAND, { ...round(-0.1, -0.15), tail: up(38, 50, 58, 52, 36, 14) }),
  beat(B.back + 0.42, [-0.4, -0.97, 0.08], STAND, { ...round(-0.09, -0.14), tail: up(40, 52, 58, 50, 34, 12) }, { keep: FEET }),
  // and on into the room
  beat(B.back + 0.72, [0.03, 1.02, 0], STAND, { ...round(0.1, 0.11), tail: up(34, 44, 50, 44, 30, 11) }),
  beat(B.end - 0.16, [0.02, HOME.yaw, 0], STAND),
  beat(B.end, [0, HOME.yaw, 0], STAND, {}, { keep: FEET }),
];

/* ---- evaluation */
const TS = beats.map((b) => b.t),
  flow = timeline(beats, { ears: 0.05, tail: 0.05 }),
  looks = through(
    TS,
    beats.map((b) => b.look),
  );
/** Paws in the room: x, height, z, pitch, heading, roll. */
type Print = number[];
const signed = (l: Leg): number => (l[1] === 'L' ? 1 : -1);
function toRoom(p: Pose, l: Leg, g: At, y = g.y): Print {
  const o = AT[l],
    f = SOLE[l[0] as 'f' | 'h'],
    x = (f.x + p[o]) * signed(l),
    z = f.ball + p[o + 2],
    c = Math.cos(g.yaw),
    n = Math.sin(g.yaw);
  return [g.x + x * c + z * n, y + p[o + 1], g.z - x * n + z * c, p[o + 3], g.yaw + p[o + 4] * signed(l), p[o + 5]];
}
function toBody(p: Pose, l: Leg, r: Print, g: At): void {
  const f = SOLE[l[0] as 'f' | 'h'],
    dx = r[0] - g.x,
    dz = r[2] - g.z,
    c = Math.cos(g.yaw),
    n = Math.sin(g.yaw);
  p.set([(dx * c - dz * n) * signed(l) - f.x, r[1] - g.y, dx * n + dz * c - f.ball, r[3], (r[4] - g.yaw) * signed(l), r[5]], AT[l]);
}
const prints: Record<Leg, Print>[] = [];
for (const [i, b] of beats.entries()) {
  const g = stage(b.t),
    ground = b.t < B.leap ? CUSHION.y : FLOOR;
  prints.push(
    Object.fromEntries(LEGS.map((l) => [l, b.keep?.includes(l) ? prints[i - 1][l] : toRoom(b.p, l, g, b.air ? g.y : ground)])) as never,
  );
}
const STEP: Record<Leg, [number, number]> = { fR: [0, 0.5], hL: [0.1, 0.6], fL: [0.4, 0.9], hR: [0.5, 1] },
  a6 = new Float64Array(SIZE),
  b6 = new Float64Array(SIZE);

export function awakenPose(t: number): Pose {
  const p = flow(t),
    g = stage(t),
    i = before(TS, t),
    a = beats[i],
    b = beats[i + 1],
    s = clamp((t - a.t) / (b.t - a.t));
  for (const l of LEGS) {
    const was = prints[i][l],
      to = prints[i + 1][l],
      o = AT[l];
    if (was === to) toBody(p, l, was, g);
    else if (a.air || b.air) {
      // in the air the legs go with the body; the first and the last moment still know the ground
      const k = ease(s);
      if (a.air) a6.set(a.p);
      else toBody(a6, l, was, g);
      if (b.air) b6.set(b.p);
      else toBody(b6, l, to, g);
      for (let q = o; q < o + 6; q++) p[q] = a6[q] + (b6[q] - a6[q]) * k;
    } else {
      const w = b.slide ? [0, 1] : (b.turn?.[l] ?? STEP[l]),
        k = ease((s - w[0]) / (w[1] - w[0])),
        d = Math.hypot(to[0] - was[0], to[2] - was[2]),
        r = was.map((v, q) => v + (to[q] - v) * k);
      if (!b.slide && d > 0.008) r[1] += Math.min(0.05, 0.016 + d * 0.2) * arc(k);
      toBody(p, l, r, g);
    }
  }
  // breath of the sleeper, carried on until it is up
  const deep = smooth(B.yawn + 0.1, 0.4, t),
    w = Math.sin((t / 4.4) * TAU + 1.2);
  p[AT.soft + 1] += 0.03 * w * deep;
  p[AT.root + 1] += 0.003 * w * deep;
  // the stretch trembles a little at its longest
  const q = Math.sin(t * 50) * smooth(B.bow - 0.2, B.bow + 0.05, t) * smooth(B.round + 0.1, B.round - 0.15, t);
  add(p, 'pelvis', [0.005 * q]);
  // weight goes from paw to paw before the leap
  const r = Math.sin((t - B.edge + 0.05) * 19) * smooth(B.edge - 0.07, B.edge + 0.03, t) * smooth(B.push + 0.02, B.push - 0.08, t);
  add(p, 'pelvis', [0, 0.03 * r, 0.03 * r]);
  return face(p, looks(0, t), looks(1, t) - g.yaw, looks(2, t));
}
