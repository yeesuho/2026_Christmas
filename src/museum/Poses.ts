import * as THREE from 'three';
import { keys, v3, type Rig } from '../core/Rig';
import { TAU } from '../core/util';
import type { ClipName } from './Crowd';

/**
 * Gestures of the people in the hall, baked for one skeleton (model axes: +X = their left, +Z forward). Apart from the seated
 * figure they leave out the legs: those are placed on the floor while the piece runs, see Legs.ts.
 */
export type Clips = Map<ClipName, THREE.AnimationClip>;
type Dir = [number, number, number];
/** How somebody carries the arms when strolling. */
export type Stroll = 'swing' | 'behind';

export async function bake(rig: Rig, names: Iterable<ClipName>, stroll: Stroll, rest: () => Promise<void>): Promise<Clips> {
  const make = poses(rig, stroll),
    out: Clips = new Map();
  for (const n of names) {
    const [d, f, fps] = make[n];
    out.set(
      n,
      trim(
        rig.clip(n, d, (_r, ph, t) => f(ph, t), fps),
        n === 'sit',
        rig,
      ),
    );
    await rest();
  }
  return out;
}
const LEG = /^(Left|Right)(UpLeg|Leg|Foot|ToeBase)\./;
/** Drops the legs and every bone that never leaves its rest pose: what is not in a clip costs nothing at run time. */
function trim(c: THREE.AnimationClip, legs: boolean, rig: Rig): THREE.AnimationClip {
  c.tracks = c.tracks.filter((t) => {
    if (!legs && LEG.test(t.name)) return false;
    if (!t.name.endsWith('.quaternion')) return true;
    const r = rig.info.get(t.name.split('.')[0])!.localQ;
    for (let i = 0; i < t.values.length; i += 4)
      if (Math.abs(t.values[i] * r.x + t.values[i + 1] * r.y + t.values[i + 2] * r.z + t.values[i + 3] * r.w) < 0.999999) return true;
    return false;
  });
  return c;
}

function poses(rig: Rig, stroll: Stroll): Record<ClipName, [number, (ph: number, t: number) => void, number]> {
  const H = rig.rest('Head').y / 1.5,
    side = (s: 1 | -1): string => (s > 0 ? 'Left' : 'Right');
  const spine = (x: number, y = 0, z = 0): void => {
    rig.turn('Spine02', x * 0.35, y * 0.3, z * 0.3);
    rig.turn('Spine01', x * 0.35, y * 0.35, z * 0.35);
    rig.turn('Spine', x * 0.3, y * 0.35, z * 0.35);
  };
  const head = (x: number, y = 0, z = 0): void => {
    rig.turn('neck', x * 0.45, y * 0.45, z * 0.4);
    rig.turn('Head', x * 0.55, y * 0.55, z * 0.6);
  };
  const arm = (s: 1 | -1, up: Dir, fore: Dir, hand?: Dir): void => {
    const n = side(s);
    rig.aim(`${n}Arm`, v3(up[0] * s, up[1], up[2]), true, `${n}ForeArm`);
    rig.aim(`${n}ForeArm`, v3(fore[0] * s, fore[1], fore[2]).applyQuaternion(rig.delta('Spine')), false, `${n}Hand`);
    if (hand) rig.aim(`${n}Hand`, v3(hand[0] * s, hand[1], hand[2]).applyQuaternion(rig.delta('Spine')), false);
  };
  /** An arm that hangs from the shoulder, swung by `a` and bent by `b` (radians, positive = forwards). */
  const hang = (s: 1 | -1, a: number, b: number): void => {
    arm(s, [0.12, -Math.cos(a), Math.sin(a)], [0.05, -Math.cos(a + b), Math.sin(a + b)]);
  };
  /** Quiet standing: breath, slow weight transfer. */
  const base = (ph: number, amp = 1, turnY = 0): void => {
    const b = Math.sin(ph * TAU * 2),
      w = Math.sin(ph * TAU) * amp;
    rig.move(w * 0.02 * H, -0.007 * H - Math.abs(w) * 0.004, 0);
    rig.turn('Hips', 0, turnY, w * 0.022);
    spine(0.015 + b * 0.008, 0, -w * 0.03);
  };
  const clasped = (): void => {
    arm(1, [0.2, -1, -0.32], [-0.75, -0.75, -0.35]);
    arm(-1, [0.2, -1, -0.32], [-0.75, -0.72, -0.35]);
  };

  return {
    // one full cycle, left heel first; its time follows the feet
    walk: [
      1,
      (ph) => {
        const c = Math.cos(ph * TAU),
          s = Math.sin(ph * TAU),
          dip = Math.cos(ph * TAU * 2);
        rig.move(s * 0.016 * H, (-0.026 - dip * 0.011) * H, 0);
        rig.turn('Hips', 0.012, -c * 0.08, s * 0.03);
        spine(0.012 + dip * 0.008, c * 0.17, -s * 0.045);
        head(-0.02 - dip * 0.012, -c * 0.085, s * 0.015);
        if (stroll === 'behind') clasped();
        else {
          // the arms trail the legs a little; the one that comes forward bends more
          const a = Math.cos((ph - 0.035) * TAU) * 0.33;
          hang(1, 0.01 - a, 0.2 + Math.max(0, -a) * 0.6);
          hang(-1, 0.01 + a, 0.2 + Math.max(0, a) * 0.6);
        }
      },
      24,
    ],
    stand: [
      7,
      (ph) => {
        base(ph);
        if (stroll === 'behind') clasped();
        else {
          hang(1, 0.02 + 0.015 * Math.sin(ph * TAU), 0.17);
          hang(-1, 0.02 - 0.015 * Math.sin(ph * TAU + 0.6), 0.2);
        }
        head(0.02, 0.1 * Math.sin(ph * TAU + 1));
      },
      12,
    ],
    admire: [
      9,
      (ph, t) => {
        base(ph);
        const lean = keys(t, [0, 0], [2.6, 0], [3.6, 0.07], [6.0, 0.07], [7.2, 0], [9, 0]);
        spine(0.02 + lean, 0, 0);
        head(-0.05 + 0.03 * Math.sin(ph * TAU * 2), 0.22 * Math.sin(ph * TAU), 0.05 * Math.sin(ph * TAU + 0.6));
        arm(1, [0.18, -1, 0.06], [-0.62, -0.42, 0.72]);
        arm(-1, [0.2, -1, 0.04], [-0.75, -0.28, 0.62]);
      },
      15,
    ],
    talk: [
      8,
      (ph, t) => {
        base(ph, 1, 0.3);
        head(0, keys(t, [0, 0.45], [2.2, 0.45], [3, -0.25], [5, -0.25], [5.8, 0.45], [8, 0.45]));
        const g = keys(t, [0, 0], [0.8, 1], [1.6, 0.55], [2.4, 1], [3.6, 0.15], [4.4, 0.9], [5.4, 1], [6.6, 0], [8, 0]),
          o = Math.sin(t * 3.1) * 0.12 * g;
        arm(1, [0.13, -1, 0.02], [0.03, -1, 0.16]);
        arm(-1, [0.16 + 0.16 * g, -1, 0.05 + 0.4 * g], [0.1 + o, -1 + 1.25 * g, 0.18 + 0.85 * g], [0.15 + o, -0.6 + 0.9 * g, 0.4]);
      },
      15,
    ],
    listen: [
      8,
      (ph, t) => {
        base(ph, 1, -0.26);
        head(
          0.03 + 0.06 * Math.max(0, Math.sin(t * 5)) * keys(t, [0, 0], [2.6, 0], [3, 1], [4, 1], [4.4, 0], [8, 0]),
          keys(t, [0, -0.42], [3.2, -0.42], [4.2, 0.18], [6.4, 0.18], [7.2, -0.42], [8, -0.42]),
        );
        arm(1, [0.2, -1, 0.1], [-0.85, -0.1, 0.55]);
        arm(-1, [0.2, -1, 0.12], [-0.8, -0.22, 0.6]);
      },
      15,
    ],
    point: [
      10,
      (ph, t) => {
        base(ph, 1.3);
        const g = keys(t, [0, 0], [2, 0], [2.9, 1], [6.0, 1], [7.0, 0], [10, 0]);
        spine(-0.04 * g, 0.16 * g);
        head(-0.2 - 0.08 * g, keys(t, [0, 0.1], [2, -0.1], [3, -0.26], [5, -0.26], [5.6, 0.55], [6.8, 0.55], [8, 0], [10, 0.1]));
        arm(1, [0.13, -1, 0.03], [0.03, -1, 0.15]);
        arm(
          -1,
          [0.13 + 0.12 * g, -1 + 1.32 * g, 0.02 + 0.95 * g],
          [0.03 + 0.05 * g, -1 + 1.45 * g, 0.16 + 0.95 * g],
          [0.03, -1 + 1.45 * g, 0.16 + 0.95 * g],
        );
      },
      15,
    ],
    follow: [
      10,
      (ph, t) => {
        base(ph);
        const g = keys(t, [0, 0], [3.1, 0], [4.0, 1], [7.4, 1], [8.6, 0], [10, 0]),
          n = keys(t, [0, 0], [5.4, 0], [6.0, 1], [6.9, 1], [7.5, 0], [10, 0]);
        spine(0.02 + 0.05 * g, 0.1 * g);
        head(-0.05 - 0.05 * g + 0.3 * n, 0.1 + 0.24 * g - 0.62 * n);
        arm(1, [0.13, -1, 0.02], [0.04, -1, 0.16]);
        arm(-1, [0.17, -1, 0.05], [-0.55, -0.55, 0.62]);
      },
      15,
    ],
    read: [
      10,
      (ph, t) => {
        const st = keys(t, [0, 0], [5.6, 0], [6.8, 1], [8.8, 1], [10, 0]);
        base(ph, 0.6);
        spine(0.17 * (1 - st) + 0.01, 0);
        head(0.12 * (1 - st) - 0.04, 0.1 * Math.sin(t * 1.4) * (1 - st) + 0.42 * st);
        clasped();
      },
      15,
    ],
    photo: [
      12,
      (ph, t) => {
        const g = keys(t, [0, 0], [1.4, 1], [6.4, 1], [7.8, 0.32], [10.6, 0.32], [12, 0]);
        base(ph, 0.5);
        spine(-0.02);
        head(0.05 + 0.24 * keys(t, [0, 0], [7.2, 0], [8, 1], [10.6, 1], [11.6, 0]), 0);
        for (const s of [1, -1] as const)
          arm(
            s,
            [0.16 + 0.05 * g, -1 + 0.62 * g, 0.03 + 0.75 * g],
            [0.03 - 0.8 * g, -1 + 1.34 * g, 0.16 + 0.42 * g],
            [-0.25 * g, -1 + 1.75 * g, 0.2 + 0.3 * g],
          );
      },
      15,
    ],
    guard: [
      11,
      (ph, t) => {
        base(ph, 0.8);
        head(0, keys(t, [0, 0], [2, 0.62], [4.4, 0.62], [6, -0.66], [9, -0.66], [11, 0]));
        spine(-0.02, keys(t, [0, 0], [2.2, 0.12], [4.4, 0.12], [6.2, -0.14], [9, -0.14], [11, 0]));
        arm(1, [0.22, -1, -0.3], [-0.8, -0.62, -0.42]);
        arm(-1, [0.22, -1, -0.3], [-0.8, -0.55, -0.42]);
      },
      15,
    ],
    sit: [
      12,
      (ph, t) => {
        const hip = rig.rest('Hips').y,
          seat = 0.5,
          th = rig.len('LeftUpLeg', 'LeftLeg'),
          across = Math.abs(rig.rest('LeftUpLeg').x);
        rig.move(0, seat + 0.07 - hip, 0);
        rig.turn('Hips', -0.1);
        spine(0.12 + 0.012 * Math.sin(ph * TAU * 3));
        head(0.04, keys(t, [0, 0.05], [2, 0.48], [5, 0.48], [6.6, -0.22], [10, -0.22], [12, 0.05]));
        for (const s of [1, -1] as const) {
          const n = side(s);
          rig.ik(
            `${n}UpLeg`,
            `${n}Leg`,
            `${n}Foot`,
            v3(s * (across + 0.03), rig.rest('LeftFoot').y, th * 0.93 + (s > 0 ? 0.05 : -0.02)),
            v3(s * 0.12, 1, 0.5),
          );
          rig.setDelta(`${n}Foot`, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, s * 0.1, 0)));
        }
        arm(1, [0.16, -1, 0.3], [-0.35, -0.42, 0.95]);
        arm(-1, [0.16, -1, 0.3], [-0.35, -0.42, 0.95]);
      },
      15,
    ],
  };
}
