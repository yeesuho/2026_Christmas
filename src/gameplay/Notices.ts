import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Audio } from '../core/Audio';
import type { CameraRig } from '../core/CameraRig';
import { clamp, smooth } from '../core/util';
import type { CatController, Intent } from '../cat/CatController';
import type { UI } from '../ui/UI';
import { edgeDist } from '../world/Terrain';
import type { ClosedDoor, World } from '../world/World';

/** What the cat is told where the village ends and in front of other people's doors. */
export const LINES = { edge: '이 밖으로 나가는 건 위험하다...', door: '남의 집에는 들어갈 수 없다.' };

/** Seconds: into the dark, moment of the move plus a breath for the new place to settle, back to the light. */
const DARK = 0.5,
  STILL = 0.16,
  LIGHT = 0.9;
/** The clock of being led back. */
export class TurnBack {
  private t = -1;
  /** 0..1 darkness over the picture. */
  get veil(): number {
    return this.t < 0 ? 0 : this.t < DARK ? smooth(0, DARK, this.t) : 1 - smooth(DARK + STILL, DARK + STILL + LIGHT, this.t);
  }
  get running(): boolean {
    return this.t >= 0;
  }
  /** Still on the way out; afterwards the cat stands inside again. */
  get leaving(): boolean {
    return this.t >= 0 && this.t < DARK;
  }
  /** The player's wishes wait until the picture is half way back. */
  get holds(): boolean {
    return this.t >= 0 && this.t < DARK + STILL + LIGHT * 0.45;
  }
  start(): void {
    if (this.t < 0) this.t = 0;
  }
  stop(): void {
    this.t = -1;
  }
  /** True exactly once per turn, when the picture is black: everything may be moved now. */
  step(dt: number): boolean {
    if (this.t < 0) return false;
    const before = this.t;
    this.t += dt;
    if (this.t > DARK + STILL + LIGHT) this.t = -1;
    return before < DARK && (this.t >= DARK || this.t < 0);
  }
}

/** Where the wandering ends, in metres before the end of the ground: a step or two past LINE is fine, walking on is not. */
const LINE = 2,
  LAST = 0.4;
export class EdgeWatch {
  private last?: number;
  private push = 0;
  /** `e` is the distance to the end of the ground (see edgeDist). True when the cat has to be led back. */
  feel(e: number, dt: number): boolean {
    const out = this.last === undefined ? 0 : (this.last - e) / Math.max(dt, 1e-3);
    this.last = e;
    this.push = e > LINE ? 0 : out > 0.25 ? this.push + dt : this.push;
    return e < LAST || this.push > 0.14;
  }
  reset(): void {
    this.last = undefined;
    this.push = 0;
  }
}

/** Remembers which door is being visited, so every visit is commented on once. */
export class DoorWatch {
  private seen?: ClosedDoor;
  at?: ClosedDoor;
  /** Returns the door the cat has just walked up to. `yaw` is the way it looks. */
  feel(doors: readonly ClosedDoor[], x: number, z: number, yaw: number): ClosedDoor | undefined {
    if (this.seen && Math.hypot(x - this.seen.p.x, z - this.seen.p.z) > 5) this.seen = undefined;
    this.at = undefined;
    for (const d of doors) {
      const dx = x - d.p.x,
        dz = z - d.p.z;
      if (Math.abs(dx) > 4 || Math.abs(dz) > 4) continue;
      const s = Math.sin(d.ry),
        c = Math.cos(d.ry),
        off = dx * s + dz * c,
        side = dx * c - dz * s;
      if (off < -0.3 || off > d.reach || Math.abs(side) > 1.05) continue;
      this.at = d;
      // only somebody who turns to the door wants to come in
      if (d === this.seen || Math.sin(yaw) * s + Math.cos(yaw) * c > -0.3) return undefined;
      this.seen = d;
      return d;
    }
    return undefined;
  }
  mark(d: ClosedDoor): void {
    this.seen = d;
  }
}

export class Notices {
  private turn = new TurnBack();
  private edge = new EdgeWatch();
  private door = new DoorWatch();
  /** The way the cat was going when the dark fell. */
  private going: Intent = { x: 0, z: 0, run: false, jump: false };
  /** What the cat does instead of the player's wish; one object for good, nothing is made per frame. */
  private stead: Intent = { x: 0, z: 0, run: false, jump: false };
  /** A direction held since then counts again once it was let go or leads back in. */
  private held = false;
  constructor(
    private world: World,
    private cat: CatController,
    private rig: CameraRig,
    private audio: Audio,
    private ui: UI,
  ) {}
  /** 0..1 darkness over the picture. */
  get veil(): number {
    return this.turn.veil;
  }
  /** Taps, jumps and keys mean nothing while this is true. */
  get holds(): boolean {
    return this.turn.holds;
  }
  reset(): void {
    this.turn.stop();
    this.edge.reset();
    this.held = false;
  }

  /** Lets the wish of the player through, or replaces it while the picture is dark. */
  steer(want: Intent): Intent {
    const T = this.turn,
      g = this.going,
      s = this.stead;
    // once somebody wants to go anywhere but out again, the ban is over
    if (!T.leaving && (Math.hypot(want.x, want.z) < 0.05 || (!T.holds && !this.outwards(want.x, want.z)))) this.held = false;
    if (T.leaving || T.holds || (this.held && this.outwards(want.x, want.z))) {
      // into the dark it walks on for a moment, then it stands still
      const k = T.leaving ? 0.8 : 0;
      s.x = g.x * k;
      s.z = g.z * k;
      s.walk = T.leaving;
      s.back = T.leaving && g.back;
      return s;
    }
    g.x = want.x;
    g.z = want.z;
    g.back = want.back;
    return want;
  }
  private outwards(x: number, z: number): boolean {
    const p = this.cat.pos;
    return edgeDist(p.x + x, p.z + z) < edgeDist(p.x, p.z);
  }

  /** Call after the cat has moved and before the camera follows. */
  update(dt: number, free: boolean): void {
    const c = this.cat,
      p = c.pos;
    if (this.turn.step(dt)) this.bringBack();
    if (this.turn.running || !free || c.frozen) return;
    if (c.lost || this.edge.feel(edgeDist(p.x, p.z), dt)) {
      this.turn.start();
      this.held = true;
      return;
    }
    if (this.door.feel(this.world.closedDoors, p.x, p.z, c.yaw)) this.ui.caption(LINES.door, { sec: 4 });
  }
  /** Sent out of the world by a tap: the cat has gone as far as it can. */
  end(): void {
    const p = this.cat.pos;
    if (this.turn.running || edgeDist(p.x, p.z) > 8) return;
    this.turn.start();
    this.held = true;
  }
  /** Somebody's paw on somebody else's door. */
  knock(d: ClosedDoor): void {
    this.door.mark(d);
    this.cat.stop();
    this.audio.play('knock', { at: d.p, ref: 3 });
    this.ui.caption(LINES.door, { sec: 4 });
  }

  private bringBack(): void {
    const c = this.cat,
      q = this.refuge(),
      r = this.rig,
      cam = r.cam.clone(),
      k = r.k;
    c.stop();
    c.wake();
    c.rolling = false;
    c.vel.set(0, 0, 0);
    c.place(q.x, q.y, q.z, q.yaw);
    // the camera settles behind the cat at once, clear of the slope; from inside the head it stays there
    const behind = this.world.floorAt(q.x - Math.sin(q.yaw) * 3, q.z - Math.cos(q.yaw) * 3) - q.y,
      up = r.eyes ? 0.12 : clamp(Math.atan2(behind, 3) + 0.08, 0.24, 0.8);
    cam.position
      .set(-Math.sin(q.yaw) * Math.cos(up), Math.sin(up), -Math.cos(q.yaw) * Math.cos(up))
      .multiplyScalar(CONFIG.camera.outdoor.dist)
      .add(r.target(c.pos, false));
    r.adopt(cam, r.target(c.pos, false));
    r.k = k;
    this.edge.reset();
    this.ui.caption(LINES.edge, { sec: 4.5 });
  }
  /** A clear spot a few steps back on the crest, with room for the camera behind the cat and an open view down to the village. */
  private refuge(): { x: number; y: number; z: number; yaw: number } {
    const w = this.world,
      B = CONFIG.world.bounds,
      P = CONFIG.world.plaza,
      x0 = clamp(this.cat.pos.x, B.x0, B.x1),
      z0 = clamp(this.cat.pos.z, B.z0, B.z1),
      home = Math.atan2(P.x - x0, P.z - z0),
      spot = new THREE.Vector3(),
      ray = new THREE.Vector3();
    let best = { x: x0 + Math.sin(home) * 9, z: z0 + Math.cos(home) * 9 },
      top = -Infinity;
    for (let a = -1.35; a <= 1.36; a += 0.15)
      for (let d = 5; d <= 18; d += 1) {
        const x = x0 + Math.sin(home + a) * d,
          z = z0 + Math.cos(home + a) * d;
        if (edgeDist(x, z) < 5 || !w.nav.isFree(x, z) || w.inside(spot.set(x, w.floorAt(x, z), z))) continue;
        const yaw = Math.atan2(P.x - x, P.z - z),
          s = Math.sin(yaw),
          c = Math.cos(yaw),
          room = (k: number, most: number): number => Math.min(most, w.roomAt(x + s * k, z + c * k)),
          y = w.floorAt(x, z),
          // level from above the cat: a gable that rises behind it fills the picture, even if the lens sees over the roof
          sight = (a: number): number => w.physics.ray(spot.set(x, y + 0.8, z), ray.set(Math.sin(a), 0, Math.cos(a)), 20),
          steep = (w.floorAt(x - s * 3, z - c * 3) - y) / 3,
          score =
            1.2 * room(0, 1.5) +
            1.2 * room(-1.6, 1.2) +
            1.4 * room(-3.2, 1.5) +
            // the lens stands there: no branches before it, and no house between it and the village
            1.2 * room(-3.2, 2.5) +
            0.05 * (sight(yaw - 0.35) + sight(yaw) + sight(yaw + 0.35)) +
            1.6 * room(2.8, 1.6) +
            1.5 * room(5.5, 2) +
            0.9 * room(9, 3) +
            0.6 * room(14, 3) -
            9 * Math.max(0, steep - 0.12) +
            0.25 * y -
            0.1 * d;
        if (score > top) {
          top = score;
          best = { x, z };
        }
      }
    return { ...best, y: w.floorAt(best.x, best.z) + 0.03, yaw: Math.atan2(P.x - best.x, P.z - best.z) };
  }
}
