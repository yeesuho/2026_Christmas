import * as THREE from 'three';
import { CONFIG } from '../config';
import { smooth } from '../core/util';
import type { Terrain } from '../world/Terrain';
import type { CatClip } from './CatClips';
import type { CatModel } from './CatModel';

/** What the hero and the cats that follow it have in common: how they carry, settle and raise themselves. */

/** The four ways a cat rests its body, and the clip that leads from one to the next (straight, or by way of another). */
export type Posture = 'stand' | 'sit' | 'loaf' | 'curl';
const OF: Partial<Record<CatClip, Posture>> = { Sit: 'sit', Loaf: 'loaf', Sleep: 'curl' },
  BASE: Record<Posture, CatClip> = { stand: 'Idle', sit: 'Sit', loaf: 'Loaf', curl: 'Sleep' },
  WAY: Record<Posture, Partial<Record<Posture, [CatClip, Posture]>>> = {
    stand: { sit: ['SitDown', 'sit'], loaf: ['SitDown', 'sit'], curl: ['LieDown', 'curl'] },
    sit: { stand: ['StandUp', 'stand'], loaf: ['Settle', 'loaf'], curl: ['Settle', 'loaf'] },
    loaf: { stand: ['RiseUp', 'stand'], sit: ['RiseUp', 'stand'], curl: ['CurlUp', 'curl'] },
    curl: { stand: ['WakeUp', 'stand'], sit: ['WakeUp', 'stand'], loaf: ['Uncurl', 'loaf'] },
  },
  /** Seconds after which a rising cat may already walk on. */
  UP: Partial<Record<CatClip, number>> = { StandUp: 0.34, RiseUp: 0.45, WakeUp: 1.0, SitDown: 0, Settle: 0.2 },
  DOWN = new Set<CatClip>(['LieDown', 'CurlUp', 'SitDown', 'Settle']),
  FIRM = new Set<CatClip>(['Startle', 'NoseTouch', 'Pounce', 'LieDown', 'CurlUp', 'Uncurl']);
export const postureOf = (base: CatClip): Posture => OF[base] ?? 'stand';

/** Goes one step towards a posture, always by way of the movement in between. */
export function settle(m: CatModel, want: Posture): void {
  const now = postureOf(m.base),
    p = m.playing;
  if (p && DOWN.has(p)) {
    // called up again half way down: turn back at once
    if (want === 'stand') {
      m.stopShot();
      m.setBase('Idle');
    }
    return;
  }
  if (p || want === now) return;
  const [clip, next] = WAY[now][want]!;
  m.setBase(BASE[next]);
  m.play(clip, { fade: 0.22 });
}
/** In the middle of something it has to finish before it can walk. */
export function busy(m: CatModel): boolean {
  const p = m.playing;
  if (!p) return false;
  const up = UP[p];
  return up === undefined ? FIRM.has(p) : m.actions.get(p)!.time < up;
}
/** Getting up, and far enough to go on walking out of it. */
export const risen = (p: CatClip): boolean => UP[p] !== undefined && p !== 'SitDown'; // that one turns back by itself, see settle()

const C = CONFIG.cat;
export type Gaits = Record<'Walk' | 'Trot' | 'Run' | 'WalkNear' | 'TrotNear' | 'RunNear' | 'Idle', number>;
export const gaits = (): Gaits => ({ Walk: 0, Trot: 0, Run: 0, WalkNear: 0, TrotNear: 0, RunNear: 0, Idle: 0 });
/** Which gait goes with a speed. `near` = 1 swings the forelegs further out, for a cat seen through its own eyes. */
export function stride(g: Gaits, s: number, near = 0): Gaits {
  const a = smooth(C.walkSpeed * 1.05, C.trotSpeed * 0.82, s),
    b = smooth(C.trotSpeed * 1.1, C.runSpeed * 0.78, s),
    on = smooth(0.08, 0.45, s),
    far = 1 - near;
  g.Walk = (1 - a) * on * far;
  g.Trot = a * (1 - b) * on * far;
  g.Run = b * far;
  g.WalkNear = (1 - a) * on * near;
  g.TrotNear = a * (1 - b) * on * near;
  g.RunNear = b * near;
  g.Idle = 1 - on;
  return g;
}

const Y = new THREE.Vector3(0, 1, 0),
  up = new THREE.Vector3(),
  q = new THREE.Quaternion(),
  r = new THREE.Quaternion();
/**
 * Puts the root on the ground: the body follows the slope for the most part, and all of it when it rests there. `terrain` is left
 * out where the cat stands on something flat.
 */
export function stand(m: CatModel, pos: THREE.Vector3, yaw: number, tilt: THREE.Quaternion, dt: number, terrain?: Terrain): void {
  r.setFromUnitVectors(Y, terrain ? terrain.normal(pos.x, pos.z, up) : up.copy(Y));
  if (postureOf(m.base) === 'stand') r.slerp(q.identity(), 0.25);
  tilt.slerp(r, 1 - Math.exp(-9 * dt));
  m.root.position.copy(pos);
  m.root.quaternion.copy(tilt).multiply(q.setFromAxisAngle(Y, yaw));
  m.root.updateMatrixWorld(true);
}
