import * as THREE from 'three';
import { keys, type Rig } from '../core/Rig';
import { TAU, smooth } from '../core/util';
import { awakenPose, BEAT } from './Awaken';
import { add, apply, AT, DEG, face, LEGS, mix, pose, timeline, type Key, type Pose } from './pose';
import { BOW, CROUCH, CURL, FORE, LEAN, LOAF, REACH, SIT, STAND, tail, TUCK } from './poses';

export type CatClip =
  | 'Idle'
  | 'Breathing'
  | 'Walk'
  | 'Trot'
  | 'Run'
  | 'Jump'
  | 'Fall'
  | 'Land'
  | 'Sit'
  | 'Sleep'
  | 'WakeUp'
  | 'Stretch'
  | 'Yawn'
  | 'EarTwitch'
  | 'TailWag'
  | 'ShakeSnow'
  | 'Roll'
  | 'LookAround'
  | 'PetReaction'
  | 'Slide'
  | 'Pounce'
  | 'LieDown'
  | 'Startle'
  | 'NoseTouch'
  | 'Loaf'
  | 'SitDown'
  | 'StandUp'
  | 'Settle'
  | 'RiseUp'
  | 'CurlUp'
  | 'Uncurl'
  | 'Groom'
  | 'PawShake'
  | 'WalkNear'
  | 'TrotNear'
  | 'RunNear'
  | 'Awaken';
export interface ClipInfo {
  clip: THREE.AnimationClip;
  loop: boolean;
  /** ground speed at timeScale 1 */ speed?: number;
  /** Per key and leg (fL fR hL hR): wrist or hock position, turn of the paw against rest, load on it. Keeps prints still at run time. */
  paws: Float32Array;
  keys: number;
  /** Gaits: phase at which each paw lands. */
  land?: number[];
}

/**
 * All cat motion, authored as poses in model axes (+X = cat's left, +Z = nose) and baked with foot IK. With `later` the work is
 * not done at once but handed back in small portions, because all of it together takes a phone almost a second. A clip that is
 * asked for before somebody has worked through its portions is finished on the spot.
 */
export function buildCatClips(rig: Rig, later?: Map<CatClip, Generator<void>>): Record<CatClip, ClipInfo> {
  const out = {} as Record<CatClip, ClipInfo>;
  const bake = function* (
    n: CatClip,
    d: number,
    loop: boolean,
    f: (ph: number, t: number) => Pose,
    more: Partial<ClipInfo> & { fps?: number } = {},
  ): Generator<void> {
    const paws: number[] = [],
      { fps = 30, ...info } = more;
    const clip = yield* rig.clipping(
      n,
      d,
      (_r, ph, t) => {
        const p = f(loop && ph === 1 ? 0 : ph, t);
        apply(rig, p);
        for (const l of LEGS) {
          const b = `${l[0]}Paw${l[1]}`,
            at = rig.pos(b),
            q = rig.delta(b);
          paws.push(at.x, at.y, at.z, q.x, q.y, q.z, q.w, p[AT.spin] || p[AT.spin + 1] ? 0 : 1 - smooth(0.003, 0.014, p[AT[l] + 1]));
        }
      },
      fps,
    );
    const value: ClipInfo = { clip, loop, paws: Float32Array.from(paws), keys: paws.length / 32, ...info };
    Object.defineProperty(out, n, { value, enumerable: true, configurable: true });
  };
  const make = (...a: Parameters<typeof bake>): void => {
    const [n] = a,
      work = bake(...a),
      all = (): void => {
        while (!work.next().done);
      };
    if (!later) return all();
    later.set(n, work);
    const get = (): ClipInfo => {
      all();
      return out[n];
    };
    Object.defineProperty(out, n, { get, enumerable: true, configurable: true });
  };
  const gaze = (p: Pose, pitch: number, yaw = 0, roll = 0, share = 0.45): Pose => face(p, pitch, yaw, roll, share);
  const nod = (p: Pose, x: number, y = 0, z = 0): Pose => {
    add(p, 'neck', [x * 0.4, y * 0.45, z * 0.3]);
    return add(p, 'head', [x * 0.6, y * 0.55, z * 0.7]);
  };
  /** Spreads a bend over the trunk. */
  const bend = (p: Pose, x: number, y = 0, z = 0): Pose => {
    add(p, 'spine1', [x * 0.38, y * 0.35, z * 0.35]);
    add(p, 'spine2', [x * 0.34, y * 0.35, z * 0.35]);
    return add(p, 'chest', [x * 0.28, y * 0.3, z * 0.3]);
  };
  /** Elevation (and swing) of the tail from root to tip, in degrees. */
  const tails = (p: Pose, up: (i: number) => number, side: (i: number) => number = () => 0): Pose => {
    for (let i = 0; i < 6; i++) {
      p[AT.tail + i * 2] = up(i) * DEG;
      p[AT.tail + i * 2 + 1] = side(i) * DEG;
    }
    return p;
  };
  const lift = (p: Pose, up: (i: number) => number, side: (i: number) => number = () => 0): Pose => {
    for (let i = 0; i < 6; i++) {
      p[AT.tail + i * 2] += up(i) * DEG;
      p[AT.tail + i * 2 + 1] += side(i) * DEG;
    }
    return p;
  };

  /* ---- gaits: during stance a paw travels backwards at exactly ground speed; the body passes over it */
  interface Gait {
    S: number;
    duty: [number, number];
    lift: [number, number];
    /** touchdown phases fL fR hL hR */ land: number[];
    /** mean paw position ahead of its rest print, and how far the prints close in under the body */ z: [number, number];
    x: [number, number];
    /** heel angle at push-off and in the air, fore and hind */ roll: [number, number, number, number];
    /** how much of the ground speed the paw still has right after push-off and right before landing */ carry: [number, number];
    blade: [number, number];
  }
  const herm = (a: number, m0: number, b: number, m1: number, s: number): number => {
    const s2 = s * s,
      s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * a + (s3 - 2 * s2 + s) * m0 + (3 * s2 - 2 * s3) * b + (s3 - s2) * m1;
  };
  const tread = (p: Pose, g: Gait, ph: number): Pose => {
    LEGS.forEach((l, i) => {
      const k = i < 2 ? 0 : 1,
        o = AT[l],
        duty = g.duty[k],
        L = g.S * duty,
        c = (ph - g.land[i] + 2) % 1;
      p[o] += g.x[k];
      if (c < duty) {
        const u = c / duty;
        p[o + 2] += g.z[k] + L * (0.5 - u);
        p[o + 3] += g.roll[k * 2] * smooth(0.55, 1, u) ** 1.3;
        if (!k) add(p, l === 'fL' ? 'scapL' : 'scapR', [0, g.blade[0] * Math.sin(Math.PI * u), g.blade[1] * Math.cos(Math.PI * u)]);
        return;
      }
      const u = (c - duty) / (1 - duty),
        v = -g.S * (1 - duty);
      p[o + 2] += g.z[k] + herm(-L / 2, v * g.carry[0], L / 2, v * g.carry[1], u);
      p[o + 1] += g.lift[k] * Math.sin(Math.PI * u ** 0.9) ** 1.25;
      p[o + 3] += keys(u, [0, g.roll[k * 2]], [0.3, g.roll[k * 2 + 1]], [0.82, -0.2], [1, 0]);
      if (!k) add(p, l === 'fL' ? 'scapL' : 'scapR', [0, -0.5 * g.blade[0] * Math.sin(Math.PI * u), -g.blade[1] * Math.cos(Math.PI * u)]);
    });
    return p;
  };
  const wave = (ph: number, peak: number, k = 1): number => Math.cos(TAU * k * (ph - peak));
  /** Seen through the cat's eyes the forelegs swing far out and high, or they would never come into view. */
  const near = (p: Pose, g: Gait, ph: number, z: number, y: number): Pose => {
    for (const [i, l] of [
      [0, 'fL'],
      [1, 'fR'],
    ] as const) {
      const u = (((ph - g.land[i] + 2) % 1) - g.duty[0]) / (1 - g.duty[0]);
      if (u <= 0) continue;
      const b = Math.sin(Math.PI * u ** 1.25) ** 1.6;
      add(p, l, [0.012 * b, y * b, z * b, -0.35 * b]);
      add(p, i ? 'scapR' : 'scapL', [0.01 * b, 0.05 * b, 0.13 * b]);
    }
    return p;
  };
  const gait = (n: 'Walk' | 'Trot' | 'Run', d: number, g: Gait, reach: [number, number], f: (ph: number) => Pose): void => {
    const more = { speed: g.S / d, land: g.land, fps: 60 };
    make(n, d, true, (ph) => tread(f(ph), g, ph), more);
    make(`${n}Near`, d, true, (ph) => near(tread(f(ph), g, ph), g, ph, ...reach), more);
  };
  gait(
    'Walk',
    0.42,
    {
      S: 0.56,
      duty: [0.62, 0.64],
      lift: [0.04, 0.028],
      land: [0.25, 0.75, 0, 0.5],
      z: [0, 0],
      x: [-0.014, -0.012],
      roll: [0.5, 0.95, 0.36, 0.5],
      carry: [0.7, 0.5],
      blade: [0.022, 0.026],
    },
    [0.2, 0.17],
    (ph) => {
      // hips are highest over a loaded hind leg, shoulders a quarter of a cycle later; weight sways to the loaded side
      const p = pose({
        root: [0.011 * wave(ph, 0.32), -0.012 + 0.006 * wave(ph, 0.32, 2), 0],
        pelvis: [0.012 * wave(ph, 0.57, 2), -0.085 * wave(ph, 0), 0.055 * wave(ph, 0.32)],
      });
      tails(
        p,
        (i) => [34, 44, 52, 50, 40, 24][i],
        (i) => 7 * Math.sin(TAU * ph - i * 0.6) * (0.5 + i * 0.16),
      );
      bend(p, 0, 0.085 * wave(ph, 0) - 0.07 * wave(ph, 0.25), -0.055 * wave(ph, 0.32) + 0.045 * wave(ph, 0.57));
      return gaze(p, 0.03 + 0.012 * wave(ph, 0.1, 2));
    },
  );
  gait(
    'Trot',
    0.34,
    {
      S: 0.96,
      duty: [0.38, 0.4],
      lift: [0.062, 0.042],
      land: [0.52, 0.02, 0, 0.5],
      z: [0.01, 0],
      x: [-0.02, -0.018],
      roll: [0.55, 1.2, 0.46, 0.7],
      carry: [0.42, 0.35],
      blade: [0.02, 0.03],
    },
    [0.2, 0.18],
    (ph) => {
      const p = pose({
        root: [0, 0.002 - 0.02 * wave(ph, 0.21, 2), 0],
        pelvis: [0.02 + 0.03 * wave(ph, 0.3, 2), -0.07 * wave(ph, 0), 0.035 * wave(ph, 0.2)],
        ears: [0.06, 0.06],
        reach: [0, 0.012 * wave(ph, 0.21, 2), 0.006],
      });
      tails(
        p,
        (i) => [44, 58, 66, 62, 48, 28][i] + 5 * Math.sin(2 * TAU * ph - i * 0.7),
        (i) => 4.5 * Math.sin(TAU * ph - i * 0.6),
      );
      bend(p, -0.03 * wave(ph, 0.3, 2), 0.07 * wave(ph, 0) + 0.06 * wave(ph, 0.02), -0.065 * wave(ph, 0.2));
      return gaze(p, 0);
    },
  );
  gait(
    'Run',
    0.36,
    {
      S: 1.95,
      duty: [0.185, 0.215],
      lift: [0.085, 0.058],
      land: [0.54, 0.47, 0, 0.055],
      z: [0.02, 0.02],
      x: [-0.012, -0.008],
      roll: [0.6, 1.4, 0.62, 0.95],
      carry: [0.2, 0.16],
      blade: [0.012, 0.045],
    },
    [0.2, 0.18],
    (ph) => {
      // two suspensions: stretched out after the hind legs push, gathered after the forelegs do
      const F = 0.36 * wave(ph, 0.93) - 0.03,
        P = -0.16 * wave(ph, 0.16);
      const p = pose({
        root: [0, 0.018 - 0.042 * wave(ph, 0.12), 0.012 * wave(ph, 0.3)],
        pelvis: [P - F],
        spine1: [F],
        spine2: [F],
        chest: [F * 0.25],
        ears: [-0.32, -0.32, 0.1],
        reach: [0, -0.012, 0.014 - 0.01 * wave(ph, 0.93)],
      });
      tails(p, (i) => [20, 20, 18, 14, 10, 6][i] - (18 + i * 6) * wave(ph, 0.14 + i * 0.045));
      return gaze(p, 0.02 + P * 0.35, 0, 0, 0.5);
    },
  );

  /* ---- standing */
  const breathe = (p: Pose, ph: number, k = 1): Pose => {
    p[AT.soft + 1] += 0.02 * k * Math.sin(ph * TAU);
    p[AT.root + 1] += 0.0025 * k * Math.sin(ph * TAU);
    return p;
  };
  const drift = (p: Pose, ph: number, k = 1): Pose =>
    lift(
      p,
      () => 0,
      (i) => 28 * k * Math.sin(ph * TAU - i * 0.55) * (0.25 + i * 0.15),
    );
  const stand = (ph: number, k = 1, tailK = 1): Pose => drift(breathe(pose({}, STAND), ph, k), ph, tailK);
  make('Idle', 6, true, (ph, t) => {
    // the weight wanders from one side to the other
    const p = drift(breathe(pose({}, STAND), ph * 2), ph),
      w = Math.sin(ph * TAU);
    add(p, 'root', [0.012 * w, -0.003 * w * w, 0]);
    add(p, 'pelvis', [0, 0, -0.03 * w]);
    bend(p, 0, 0, 0.035 * w);
    return gaze(p, 0.02 + 0.02 * Math.sin(ph * TAU + 1), keys(t, [0, 0], [1.4, 0.2], [2.8, 0.2], [4, -0.14], [5, -0.14], [6, 0]));
  });
  make('Breathing', 3.2, true, (ph) => gaze(stand(ph, 1.5, 0.4), 0));
  make('LookAround', 4.6, false, (ph, t) => {
    // the head leads, the shoulders follow
    const y = (d: number): number => keys(t - d, [0, 0], [0.55, 0.95], [1.6, 0.95], [2.3, -0.9], [3.5, -0.9], [4.3, 0]);
    const p = drift(breathe(pose({}, STAND), ph * 2), ph, 0.6);
    bend(p, -0.02, y(0.12) * 0.3);
    p[AT.ears] = p[AT.ears + 1] = 0.08;
    return gaze(p, -0.06 - 0.06 * Math.sin(ph * TAU), y(0), y(0) * 0.05);
  });
  make('EarTwitch', 0.7, false, () => pose({}, STAND));
  make('TailWag', 1.6, true, (ph) => {
    // the tail flicks, the cat looks as if it had nothing to do with it
    const p = breathe(pose({}, STAND), ph);
    lift(
      p,
      (i) => 6 + i,
      (i) => 34 * Math.sin(ph * 2 * TAU - i * 0.6) * (0.15 + i * 0.17),
    );
    return gaze(p, 0.02);
  });
  make(
    'ShakeSnow',
    1.25,
    false,
    (_p, t) => {
      // a wave that starts at the nose and runs out at the tip of the tail
      const a = (d: number): number => keys(t - d, [0, 0], [0.14, 1], [0.62, 1], [0.98, 0]),
        s = (d: number): number => Math.sin((t - d) * 44) * a(d);
      const p = pose({ root: [0, -0.02 * a(0), 0] }, STAND);
      add(p, 'pelvis', [0, 0, 0.13 * s(0.14)]);
      bend(p, 0.05 * a(0.05), 0, 0.3 * s(0.07) - 0.13 * s(0.14));
      nod(p, 0.16 * a(0), 0, 0.62 * s(0) - 0.3 * s(0.07));
      p[AT.ears] = 0.5 * s(0.02) - 0.2 * a(0);
      p[AT.ears + 1] = -0.5 * s(0.02) - 0.2 * a(0);
      for (const l of LEGS) p[AT[l]] += 0.022 * a(0);
      return lift(
        p,
        () => 14 * a(0.1),
        (i) => 26 * s(0.2 + i * 0.012) * (0.4 + i * 0.16),
      );
    },
    { fps: 60 },
  );
  make('PetReaction', 4, true, (ph) => {
    // leans into the hand, eyes shut, and kneads the ground in turns
    const w = Math.sin(ph * TAU),
      k = (d: number): number => Math.max(0, Math.sin(ph * TAU * 4 + d)) ** 1.5;
    const p = pose({ root: [0.012 * w, 0.004, 0.012], pelvis: [0.05, 0, -0.02 * w], reach: [0, 0.012, 0.012] }, STAND);
    bend(p, -0.09, 0.06 * w, 0.05 * w);
    p[AT.fL + 1] += 0.02 * k(0);
    p[AT.fR + 1] += 0.02 * k(Math.PI);
    p[AT.fL + 3] += 0.35 * k(0);
    p[AT.fR + 3] += 0.35 * k(Math.PI);
    add(p, 'scapL', [0, 0.014 * k(0)]);
    add(p, 'scapR', [0, 0.014 * k(Math.PI)]);
    p.set([-0.22, -0.22, 0.16], AT.ears);
    tails(
      p,
      (i) => [64, 80, 88, 84, 70, 44][i] + 3 * Math.sin(ph * TAU * 6 - i),
      (i) => 8 * w * (i / 5),
    );
    return gaze(p, -0.26 + 0.05 * Math.sin(ph * TAU * 2), 0.2 * w, 0.2 * Math.sin(ph * TAU + 0.7));
  });
  make('NoseTouch', 3.2, false, (ph, t) => {
    const g = keys(t, [0, 0], [0.9, 1], [2.3, 1], [3.1, 0]),
      sniff = Math.sin(t * 17) * g * smooth(0.8, 1.1, t);
    const p = drift(breathe(pose({}, STAND), ph * 2), ph, 0.4);
    add(p, 'root', [0, 0.004 * g, 0.045 * g]);
    add(p, 'reach', [0, 0.02 * g, 0.045 * g + 0.004 * sniff]);
    bend(p, -0.16 * g);
    p[AT.hL + 3] = p[AT.hR + 3] = 0.16 * g;
    p[AT.ears] = p[AT.ears + 1] = 0.16 * g;
    lift(p, (i) => 10 * g * (1 - i / 8));
    return gaze(p, -0.24 * g + 0.012 * sniff);
  });
  make(
    'Startle',
    1.5,
    false,
    (_p, t) => {
      // drop, hop back with a round back and a bottle-brush tail, frozen for a moment, then it lets go
      const h = keys(t, [0, 0], [0.07, 0], [0.23, 0.2], [0.42, 0]),
        c = keys(t, [0, 0], [0.07, 1], [0.16, 0], [0.4, 0], [0.48, 1], [0.66, 0.35], [1.5, 0]),
        a = keys(t, [0, 0], [0.18, 1], [0.95, 0.9], [1.5, 0]),
        z = -0.1 * keys(t, [0, 0], [0.07, 0], [0.42, 1], [1.5, 1]) + 0.1 * smooth(1.0, 1.5, t);
      const p = pose({ root: [0, h - 0.055 * c + 0.02 * a, z], pelvis: [-0.34 * a] }, STAND);
      add(p, 'spine1', [0.42 * a]);
      add(p, 'spine2', [0.34 * a]);
      add(p, 'chest', [0.02 * a]);
      for (const l of LEGS) {
        const f = l[0] === 'f';
        p[AT[l]] += 0.03 * a;
        p[AT[l] + 1] += h * 0.94;
        p[AT[l] + 2] += z + (f ? -0.05 : 0.05) * a;
        p[AT[l] + 3] += (f ? 0.5 : 0.7) * smooth(0.02, 0.12, h);
      }
      p.set([-0.6 * a, -0.6 * a, 0.25 * a], AT.ears);
      tails(p, (i) => [26, 34, 40, 36, 24, 8][i] * (1 - a) + a * ([62, 84, 98, 96, 78, 52][i] + 2.5 * Math.sin(t * 40 + i)));
      return gaze(p, 0.05 * a, 0.12 * a);
    },
    { fps: 60 },
  );
  const quiver = (t: number, a: number, b: number): number => Math.sin(t * 52) * smooth(a, a + 0.15, t) * smooth(b, b - 0.2, t);
  const stretch = timeline(
    [
      { t: 0, p: STAND },
      { t: 0.95, p: BOW },
      { t: 1.6, p: pose({ root: [0, 0.018, -0.07], neck: [-0.28], head: [-0.24], chest: [-0.11] }, BOW), slide: true },
      { t: 2.45, p: LEAN },
      { t: 2.8, p: pose({ root: [0, 0.004, 0.085], neck: [-0.2], head: [-0.08] }, LEAN), slide: true },
      { t: 3.5, p: STAND },
    ],
    { head: 0.08, neck: 0.04 },
  );
  make('Stretch', 3.7, false, (_p, t) => {
    const p = stretch(t),
      q = quiver(t, 0.9, 1.7);
    add(p, 'pelvis', [0.006 * q]);
    return add(p, 'root', [0, 0.0012 * q, 0]);
  });
  make('Yawn', 2.4, false, (_p, t) => {
    const a = keys(t, [0, 0], [0.7, 1], [1.5, 1], [2.1, 0]),
      g = keys(t, [0, 0], [1.75, 0], [2.02, 1], [2.4, 0]);
    const p = breathe(pose({ root: [0, -0.006 - 0.004 * a, -0.012 * a], reach: [0, 0.006 * a, 0.012 * a] }, STAND), t / 2.4, 2.2);
    bend(p, -0.04 * a);
    p.set([-0.4 * a, -0.4 * a, 0.12 * a], AT.ears);
    return gaze(p, -0.36 * a + 0.1 * g, 0, 0.06 * a);
  });
  make(
    'PawShake',
    1.7,
    false,
    (_p, t) => {
      // cold snow between the toes: the paw comes up, is shaken dry and put down again with some mistrust
      const u = keys(t, [0, 0], [0.32, 1], [1.05, 1], [1.45, 0]),
        s = Math.sin(t * 50) * smooth(0.3, 0.42, t) * smooth(1.02, 0.86, t);
      const p = pose({ root: [0.026 * u, -0.004, -0.018 * u] }, STAND);
      add(p, 'pelvis', [0, 0, 0.03 * u]);
      bend(p, 0, -0.05 * u, 0.03 * u);
      p[AT.fR + 1] += 0.085 * u;
      p[AT.fR + 2] += 0.075 * u;
      p[AT.fR + 3] += 0.7 * u + 0.38 * s;
      p[AT.fR + 5] += 0.3 * s;
      p[AT.ears] = p[AT.ears + 1] = -0.16 * u;
      return gaze(p, 0.26 * u, -0.16 * u, -0.06 * u);
    },
    { fps: 60 },
  );

  /* ---- sitting, lying, sleeping */
  make('Sit', 6, true, (ph, t) => {
    const p = breathe(pose({}, SIT), ph * 2, 1.2);
    // now and then the tip of the tail taps the ground
    const tap = t > 3 && t < 4.4 ? Math.sin((t - 3) * 4.488) ** 2 : 0;
    p[AT.tail + 8] += 0.3 * tap;
    p[AT.tail + 10] += 0.75 * tap;
    return nod(p, 0.025 * Math.sin(ph * TAU), keys(t, [0, 0], [2, 0.12], [3.4, 0.12], [4.6, -0.14], [6, 0]));
  });
  make('Loaf', 6, true, (ph, t) => {
    const p = breathe(pose({}, LOAF), ph * 2, 1.4);
    return nod(p, 0.02 * Math.sin(ph * TAU), keys(t, [0, 0], [2, 0.12], [3.4, 0.12], [4.6, -0.14], [6, 0]));
  });
  make('Sleep', 4.4, true, (ph) => {
    // the breath travels: flanks first, the shoulders and the chin follow
    const p = breathe(pose({}, CURL), ph, 2);
    bend(p, -0.012 * Math.sin(ph * TAU - 0.5));
    return nod(p, 0.012 * Math.sin(ph * TAU - 0.9));
  });
  const play = (n: CatClip, k: Key[], lag: Parameters<typeof timeline>[1] = {}, more?: (p: Pose, t: number) => Pose): void => {
    const f = timeline(k, lag);
    make(n, k[k.length - 1].t + 0.3, false, (_p, t) => (more ? more(f(t), t) : f(t)));
  };
  play('SitDown', [
    { t: 0, p: STAND },
    { t: 0.75, p: SIT },
  ]);
  play('StandUp', [
    { t: 0, p: SIT },
    { t: 0.6, p: STAND },
  ]);
  play('Settle', [
    { t: 0, p: SIT },
    { t: 1.1, p: LOAF },
  ]);
  play('RiseUp', [
    { t: 0, p: LOAF },
    { t: 0.75, p: STAND },
  ]);
  // the left paw has to be out of the way before the right one can cross under the chin, and the other way round
  const cross: Key['turn'] = { fL: [0, 0.42], fR: [0.42, 0.9], hL: [0.1, 0.6], hR: [0.5, 1] },
    uncross: Key['turn'] = { fR: [0, 0.45], fL: [0.4, 0.92], hR: [0.1, 0.55], hL: [0.5, 1] };
  play('CurlUp', [
    { t: 0, p: LOAF },
    { t: 1.7, p: CURL, turn: cross },
  ]);
  play('Uncurl', [
    { t: 0, p: CURL },
    { t: 1.1, p: LOAF, turn: uncross },
  ]);
  play('LieDown', [
    { t: 0, p: STAND },
    { t: 1.0, p: LOAF },
    { t: 2.6, p: CURL, turn: cross },
  ]);
  play('WakeUp', [
    { t: 0, p: CURL },
    { t: 0.75, p: LOAF, turn: uncross },
    { t: 1.45, p: STAND },
  ]);
  make('Groom', 5.2, false, (_p, t) => {
    // sitting, the left paw comes up to be licked, then once over the ear
    const u = keys(t, [0, 0], [0.55, 1], [4.5, 1], [5.1, 0]),
      wipe = keys(t, [0, 0], [2.9, 0], [3.3, 1], [3.75, 0], [4.1, 1], [4.5, 0]),
      lick = Math.max(0, Math.sin((t - 0.7) * 9.5)) * smooth(0.65, 0.9, t) * smooth(2.95, 2.7, t);
    const p = breathe(pose({}, SIT), t / 3);
    add(p, 'root', [-0.014 * u, 0, 0]);
    add(p, 'pelvis', [0, 0, -0.03 * u]);
    const o = AT.fL;
    p[o] += -0.045 * u + 0.05 * wipe;
    p[o + 1] += 0.235 * u + 0.06 * wipe;
    p[o + 2] += 0.12 * u - 0.05 * wipe;
    p[o + 3] += -0.5 * u - 0.5 * wipe;
    p[o + 5] += -0.35 * u;
    p.set([0.9, -0.3, -0.5], o + 6);
    return nod(p, 0.5 * u + 0.09 * lick + 0.12 * wipe, 0.16 * u + 0.2 * wipe, -0.1 * u + 0.24 * wipe);
  });

  /* ---- air */
  const jump = timeline([
    { t: 0, p: CROUCH },
    { t: 0.1, p: CROUCH },
    { t: 0.27, p: REACH, slide: true },
    { t: 0.55, p: TUCK, slide: true },
  ]);
  make('Jump', 0.6, false, (_p, t) => jump(t), { fps: 60 });
  make('Fall', 0.8, true, (ph) => {
    // forelegs feel for the ground, hind legs still gathered, the tail steers
    const w = Math.sin(ph * TAU);
    const p = pose({
      pelvis: [0.2 + 0.01 * w],
      spine1: [0.04],
      chest: [-0.02],
      neck: [-0.1],
      head: [-0.08],
      ears: [-0.24, -0.24, 0.1],
      fL: [0.012, 0.012, 0.085, 0.15],
      fR: [0.012, 0.03, 0.06, 0.15],
      hL: [0.012, 0.055, 0.035, 0.45],
      hR: [0.012, 0.045, 0.01, 0.45],
    });
    return tails(
      p,
      (i) => [46, 58, 62, 56, 44, 30][i],
      (i) => 14 * Math.sin(ph * TAU - i * 0.6) * (0.4 + i * 0.12),
    );
  });
  const land = timeline(
    [
      { t: 0, p: mix(STAND, FORE, 0.45) },
      { t: 0.09, p: FORE, slide: true },
      {
        t: 0.2,
        p: pose(
          { root: [0, -0.085, 0], pelvis: [0.02], neck: [0.03], head: [0.03], tail: tail(8, 0, 12, 0, 20, 0, 26, 0, 26, 0, 20, 0) },
          CROUCH,
        ),
        slide: true,
      },
      { t: 0.55, p: STAND },
    ],
    { head: 0.03, tail: 0.02 },
  );
  make('Land', 0.75, false, (_p, t) => land(t), { fps: 60 });
  const pounce = timeline([
    { t: 0, p: STAND },
    { t: 0.28, p: CROUCH },
    { t: 0.6, p: pose({ root: [0, -0.078, -0.03] }, CROUCH), slide: true },
    { t: 0.76, p: pose({ root: [0, 0.03, 0.03], f: [0, 0.12, 0.14, 0.4], h: [0, 0.03, -0.1, 0.8] }, REACH), slide: true },
    { t: 0.94, p: pose({ root: [0, 0.05, 0.02], f: [0.004, 0.09, 0.12, 0.3], h: [0.01, 0.1, 0.05, 0.7] }, TUCK), slide: true },
    { t: 1.06, p: pose({ root: [0, -0.02, 0.02] }, FORE), slide: true },
    { t: 1.14, p: FORE, slide: true },
    { t: 1.5, p: STAND },
  ]);
  make(
    'Pounce',
    1.7,
    false,
    (_p, t) => {
      // the famous wiggle before the leap
      const p = pounce(t),
        w = Math.sin(t * 27) * smooth(0.2, 0.32, t) * smooth(0.63, 0.55, t);
      add(p, 'root', [0.012 * w, 0, 0]);
      add(p, 'pelvis', [0, 0.05 * w, 0.05 * w]);
      bend(p, 0, -0.05 * w, -0.05 * w);
      return lift(
        p,
        () => 0,
        (i) => 16 * w * (0.4 + i * 0.12),
      );
    },
    { fps: 60 },
  );
  make('Slide', 1.1, true, (ph) => {
    // four legs in four directions, the tail does the balancing
    const w = Math.sin(ph * TAU),
      v = Math.sin(ph * TAU + 1.3);
    const p = pose({
      root: [0.016 * w, -0.06, -0.01],
      pelvis: [-0.05, 0.1 * w, 0.06 * v],
      ears: [-0.35, -0.35, 0.2],
      fL: [0.055 + 0.01 * w, 0, 0.1, 0, 0.3],
      fR: [0.055 - 0.01 * w, 0, 0.085, 0, 0.3],
      hL: [0.06 + 0.01 * v, 0, -0.03, 0, 0.35],
      hR: [0.06 - 0.01 * v, 0, -0.02, 0, 0.35],
    });
    bend(p, 0.02, -0.14 * w, -0.08 * v);
    tails(
      p,
      (i) => [40, 46, 46, 40, 30, 20][i],
      (i) => 46 * Math.sin(ph * 2 * TAU - i * 0.5) * (0.3 + i * 0.12),
    );
    return gaze(p, -0.05, 0.12 * w, 0.06 * v);
  });
  {
    // head over heels as one furry ball; the height that keeps it on the snow was measured on the mesh
    const BALL = pose({
      pelvis: [-0.7],
      spine1: [0.55],
      spine2: [0.58],
      chest: [0.5],
      neck: [0.62],
      head: [0.5],
      reach: [0, 0, -0.02],
      ears: [-0.5, -0.5, 0.1],
      f: [0.01, 0.13, -0.02, 0.9],
      h: [0.02, 0.11, 0.13, 0.3],
      soft: [0, 1, 1, 0.1],
    });
    const H = [0, 5, 11, 16, 17, 16, 12, 8, 4, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 10, 9, 7, 5, 1];
    make(
      'Roll',
      1,
      true,
      (ph) => {
        const k = ph * 24,
          i = Math.floor(k) % 24,
          h = (H[i] + (H[(i + 1) % 24] - H[i]) * (k % 1)) / 100;
        const p = pose({ root: [0, h, 0], spin: [ph * TAU, 0, 0.3] }, BALL);
        return tails(p, (i) => [-66, -104, -140, -168, -190, -206][i]);
      },
      { fps: 40 },
    );
  }
  make('Awaken', BEAT.end, false, (_p, t) => awakenPose(t), { fps: 60 });
  return out;
}
