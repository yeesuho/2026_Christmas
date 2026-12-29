import * as THREE from 'three';
import { clamp, damp, wrapAngle } from '../core/util';
import type { CatClip, ClipInfo } from './CatClips';
import { SOLE } from './pose';

/**
 * Turns baked clips into a living body, in this order: cross-fades and gait phase, then leaning and looking on top of the clip,
 * then the four legs, whose paws stay where they were put down, then tail and ears, which only follow.
 * Everything runs per frame for every cat, so nothing in here allocates.
 */
const LEGS = [
  ['f', 'L'],
  ['f', 'R'],
  ['h', 'L'],
  ['h', 'R'],
] as const;
/** The paw that shares a girdle; only one of the two may leave the ground for a correcting step. */
const PARTNER = [1, 0, 3, 2];
const TAIL = 6,
  /** How far a print may lie from where the clip wants the paw before the cat takes a step (metres, radians). */
  SLACK = 0.05,
  TWIST = 0.42,
  BLADE = 0.05;
const GAITS: CatClip[] = ['Walk', 'Trot', 'Run', 'WalkNear', 'TrotNear', 'RunNear'];

interface Joint {
  bone: THREE.Object3D;
  up: number;
  /** Rest: local position, orientation in model space. */
  home: THREE.Vector3;
  rest: THREE.Quaternion;
  /** What the mixer wrote last; it only writes changes, so its values must be put back before every update. */
  mq: THREE.Quaternion;
  mp: THREE.Vector3;
  /** Current pose in model space. */
  p: THREE.Vector3;
  q: THREE.Quaternion;
}
interface Paw {
  up: Joint;
  lo: Joint;
  end: Joint;
  blade?: Joint;
  /** From the joint to the ball of the foot, at rest: prints are kept under the ball, which stays down while the heel already rises. */
  ball: THREE.Vector3;
  /** What the clips ask for in model space, and how much weight they put on the paw. */
  at: THREE.Vector3;
  turn: THREE.Quaternion;
  load: number;
  /** World offset that keeps the print in place while the body moves on; `yaw` does the same for its direction. */
  off: THREE.Vector3;
  yaw: number;
  /** Print and heading in the world while the paw is down. */
  print: THREE.Vector3;
  face: number;
  state: 'air' | 'down' | 'step';
  t: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  fromYaw: number;
  high: number;
  ground: number;
  last: THREE.Vector3;
}
export interface Drive {
  time: number;
  /** True ground speed for the gaits, negative when walking backwards. */
  speed?: number;
  blend?: Partial<Record<CatClip, number>>;
}
/** A value that follows its target like a mass on a spring. */
class Spring {
  v = 0;
  constructor(
    public x = 0,
    readonly k = 90,
    readonly c = 2 * Math.sqrt(k),
  ) {}
  step(to: number, dt: number): number {
    // two half steps keep it stable on a phone at 20 frames a second
    const h = dt / 2;
    for (let i = 0; i < 2; i++) {
      this.v += ((to - this.x) * this.k - this.v * this.c) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  set(x: number): void {
    this.x = x;
    this.v = 0;
  }
}

const v1 = new THREE.Vector3(),
  v2 = new THREE.Vector3(),
  v3 = new THREE.Vector3(),
  v4 = new THREE.Vector3(),
  v5 = new THREE.Vector3(),
  q1 = new THREE.Quaternion(),
  q2 = new THREE.Quaternion(),
  q3 = new THREE.Quaternion(),
  inv = new THREE.Quaternion(),
  dev = new THREE.Quaternion(),
  eu = new THREE.Euler(0, 0, 0, 'YXZ'),
  UP = new THREE.Vector3(0, 1, 0);
const ease = (u: number): number => u * u * (3 - 2 * u);

export class CatMotion {
  readonly mixer: THREE.AnimationMixer;
  readonly actions = new Map<CatClip, THREE.AnimationAction>();
  base: CatClip = 'Idle';
  /** Gait phase: 0..1 is one full cycle of all four legs. */
  phase = 0;
  /** The clips this cat has moved by so far; a new one joins when it is first asked for (`take`). */
  private names: CatClip[] = [];
  private index = new Map<CatClip, number>();
  private w: number[] = [];
  private wv: number[] = [];
  private goal: number[] = [];
  private shot?: { name: CatClip; fade: number; done?: () => void; hold: boolean };

  /** Wishes of whoever moves the cat; the body eases towards them. Radians and metres; lean and bend > 0 go to the cat's left. */
  readonly want = { lean: 0, bend: 0, pitch: 0, dip: 0, shift: 0, lookYaw: 0, lookPitch: 0, lookRoll: 0 };
  private s = {
    lean: new Spring(0, 60, 13),
    bend: new Spring(0, 70, 15),
    pitch: new Spring(0, 80, 12),
    dip: new Spring(0, 190, 17),
    shift: new Spring(0, 80, 13),
    yaw: new Spring(0, 46, 13.5),
    nod: new Spring(0, 46, 13.5),
    roll: new Spring(0, 40, 12.5),
  };
  /** Height of the ground under a point, where it is not the plane the cat stands on. */
  ground?: (x: number, z: number) => number;
  /** No ground under the cat: prints are let go. */
  airborne = false;
  /** Called when a paw takes weight; 0..3 = fore left, fore right, hind left, hind right. */
  onStep?: (leg: number, at: THREE.Vector3) => void;
  /** Correcting steps can be switched off where a cinematic owns the ground contact. */
  planted = true;

  private joints: Joint[] = [];
  private j = new Map<string, Joint>();
  private paws: Paw[] = [];
  private fresh = true;
  private gait = 0;

  private tail: { j: Joint; dir: THREE.Vector3; vel: THREE.Vector3; len: number; tip: THREE.Vector3; anim: THREE.Vector3 }[] = [];
  private base0 = new THREE.Vector3();
  private baseV = new THREE.Vector3();
  private pull = new THREE.Vector3();
  private head0 = new THREE.Vector3();
  private headV = new THREE.Vector3();
  private ear = new Spring(0, 620, 20);
  private earSide = new Spring(0, 520, 18);

  constructor(
    hi: THREE.Object3D,
    readonly root: THREE.Object3D,
    readonly clips: Record<CatClip, ClipInfo>,
  ) {
    this.mixer = new THREE.AnimationMixer(hi);
    this.bind(hi);
    this.w[this.take('Idle')] = 1;
    this.actions.get('Idle')!.setEffectiveWeight(1);
  }
  /** Number of a clip; the first time it is made ready to play. */
  private take(n: CatClip): number {
    let i = this.index.get(n);
    if (i !== undefined) return i;
    // the mixer remembers how it finds a bone, and falls back to that: it must not see what was laid over the clip
    this.putBack();
    const c = this.clips[n],
      a = this.mixer.clipAction(c.clip);
    a.setLoop(c.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    a.clampWhenFinished = true;
    a.setEffectiveWeight(0);
    a.play();
    this.actions.set(n, a);
    this.index.set(n, (i = this.names.push(n) - 1));
    this.w.push(0);
    this.wv.push(0);
    this.goal.push(0);
    return i;
  }
  private bind(hi: THREE.Object3D): void {
    hi.updateMatrixWorld(true);
    const back = new THREE.Matrix4().copy(hi.matrixWorld).invert(),
      m = new THREE.Matrix4();
    hi.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      const q = new THREE.Quaternion(),
        p = new THREE.Vector3();
      m.multiplyMatrices(back, o.matrixWorld).decompose(p, q, v1);
      const joint: Joint = {
        bone: o,
        up: this.joints.findIndex((x) => x.bone === o.parent),
        home: o.position.clone(),
        rest: q,
        mq: o.quaternion.clone(),
        mp: o.position.clone(),
        p,
        q: q.clone(),
      };
      this.joints.push(joint);
      this.j.set(o.name, joint);
    });
    for (const [k, s] of LEGS) {
      this.paws.push({
        up: this.j.get(`${k}Up${s}`)!,
        lo: this.j.get(`${k}Lo${s}`)!,
        end: this.j.get(`${k}Paw${s}`)!,
        blade: k === 'f' ? this.j.get(`scap${s}`) : undefined,
        ball: new THREE.Vector3(SOLE[k].x * (s === 'L' ? 1 : -1), 0, SOLE[k].ball).sub(this.j.get(`${k}Paw${s}`)!.p),
        at: new THREE.Vector3(),
        turn: new THREE.Quaternion(),
        load: 1,
        off: new THREE.Vector3(),
        yaw: 0,
        print: new THREE.Vector3(),
        face: 0,
        state: 'air',
        t: 0,
        from: new THREE.Vector3(),
        to: new THREE.Vector3(),
        fromYaw: 0,
        high: 0,
        ground: 0,
        last: new THREE.Vector3(),
      });
    }
    for (let i = 1; i <= TAIL; i++) {
      const j = this.j.get(`tail${i}`)!,
        next = this.j.get(`tail${i + 1}`),
        dir = next ? next.p.clone().sub(j.p) : new THREE.Vector3(0, 0.025, -0.07);
      this.tail.push({
        j,
        len: dir.length(),
        // the segment's direction in the bone's own axes
        tip: dir.clone().normalize().applyQuaternion(j.rest.clone().invert()),
        dir: dir.clone().normalize(),
        vel: new THREE.Vector3(),
        anim: new THREE.Vector3(),
      });
    }
  }

  /* ---------------------------------------------------------------- clips */
  setBase(n: CatClip): void {
    if (this.base === n) return;
    const i = this.take(n);
    if (!this.clips[n].loop || this.w[i] < 0.05) this.actions.get(n)!.time = 0;
    this.base = n;
  }
  /** Plays a one-shot over the base pose and returns when it ends (or is replaced). */
  play(name: CatClip, o: { fade?: number; hold?: boolean; done?: () => void; at?: number; rate?: number } = {}): void {
    this.take(name);
    const a = this.actions.get(name)!;
    a.reset();
    a.timeScale = o.rate ?? 1;
    a.time = o.at ?? 0;
    a.setLoop(this.clips[name].loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    a.clampWhenFinished = true;
    a.play();
    const old = this.shot;
    this.shot = { name, fade: o.fade ?? 0.16, done: o.done, hold: o.hold ?? false };
    if (old?.name !== name) this.halt(old?.name);
    old?.done?.();
  }
  stopShot(): void {
    const s = this.shot;
    this.shot = undefined;
    this.halt(s?.name);
    s?.done?.();
  }
  /** A roll that is cut short stands still while it fades: going on, it would pass the point where the short way back changes sides. */
  private halt(name?: CatClip): void {
    if (name === 'Roll') this.actions.get(name)!.timeScale = 0;
  }
  get playing(): CatClip | undefined {
    return this.shot?.name;
  }
  weight(n: CatClip): number {
    return this.w[this.index.get(n) ?? -1] ?? 0;
  }
  /** Immediately adopts a pose with no cross-fade (used when a cinematic starts). */
  snap(n: CatClip, time = 0): void {
    this.shot = undefined;
    this.base = n;
    const i = this.take(n);
    this.w.fill(0);
    this.wv.fill(0);
    this.w[i] = 1;
    for (const k of this.names) this.actions.get(k)!.setEffectiveWeight(k === n ? 1 : 0);
    const a = this.actions.get(n)!;
    if (a.paused || !a.isRunning()) a.reset().play();
    a.time = time;
    this.putBack();
    this.mixer.update(0);
    this.keep();
    this.reset();
  }
  /** The ground hits back: the trunk sinks between the legs and comes up again by itself. `v` in m/s. */
  bump(v: number): void {
    this.s.dip.v += v;
    this.s.pitch.v += v * 0.8;
  }
  /** Forgets all momentum and prints: call it after a jump cut. */
  reset(): void {
    this.fresh = true;
    for (const s of Object.values(this.s)) s.set(0);
    this.relax();
  }
  /** Nobody wishes anything of the body any more; what it leaned into and looked at last fades. */
  relax(): void {
    const w = this.want;
    w.lean = w.bend = w.pitch = w.dip = w.shift = w.lookYaw = w.lookPitch = w.lookRoll = 0;
  }

  /** `seen` = false only lets the clocks run on: a cat behind your back needs no bones. */
  update(dt: number, o: Drive, seen = true): void {
    const s = this.shot;
    if (s && !this.clips[s.name].loop && !s.hold) {
      const a = this.actions.get(s.name)!;
      if (a.time >= a.getClip().duration - Math.max(0.05, s.fade)) {
        this.shot = undefined;
        s.done?.();
      }
    }
    this.fade(dt, o);
    this.stride(dt, o);
    if (seen) this.animate(dt, dt);
    else {
      const n = this.shot?.name ?? this.base,
        a = this.actions.get(n)!,
        d = a.getClip().duration,
        x = a.time + dt * a.timeScale;
      if (!GAITS.includes(n)) a.time = this.clips[n].loop ? x % d : Math.min(d, x);
      this.fresh = true;
    }
  }
  /** Brings the bones up to date after the cat was out of sight. */
  refresh(): void {
    this.fresh = true;
    this.animate(0, 1 / 60);
  }
  private animate(run: number, dt: number): void {
    const h = Math.max(dt, 1e-4);
    this.putBack();
    this.mixer.update(run);
    this.keep();
    this.pose();
    this.carry(h);
    this.pose();
    this.wishes();
    this.tread(h);
    this.swish(h);
    this.fresh = false;
  }
  /** Weights move like damped masses: a new clip neither starts nor ends with a jerk. */
  private fade(dt: number, o: Drive): void {
    const g = this.goal,
      s = this.shot;
    g.fill(0);
    if (s) g[this.index.get(s.name)!] = 1;
    else if (o.blend) {
      for (const n in o.blend) {
        const v = o.blend[n as CatClip]!;
        // a gait it has never used is only taken up once it has a share
        if (v > 0 || this.index.has(n as CatClip)) g[this.take(n as CatClip)] = v;
      }
    } else g[this.index.get(this.base)!] = 1;
    const k = s ? 4.2 / Math.max(0.05, s.fade) : 14,
      e = Math.exp(-k * dt);
    let sum = 0;
    for (let i = 0; i < g.length; i++) {
      const x = this.w[i] - g[i],
        t = (this.wv[i] + k * x) * dt;
      this.wv[i] = (this.wv[i] - k * t) * e;
      let w = g[i] + (x + t) * e;
      if (w < 0.001 && g[i] === 0) w = this.wv[i] = 0;
      this.w[i] = Math.max(0, w);
      sum += this.w[i];
    }
    for (let i = 0; i < g.length; i++) this.actions.get(this.names[i])!.setEffectiveWeight(sum > 0 ? this.w[i] / sum : 0);
  }
  /** One phase for all gaits, advanced by true ground speed so that a loaded paw moves back exactly as fast as the cat moves on. */
  private stride(dt: number, o: Drive): void {
    let len = 0,
      w = 0;
    if (o.speed !== undefined && o.blend)
      for (const n of GAITS) {
        const x = o.blend[n] ?? 0;
        if (x <= 0) continue;
        len += x * this.clips[n].speed! * this.clips[n].clip.duration;
        w += x;
      }
    if (w > 0.01) {
      // from a stand the cat sets off with the foreleg on the side it is turning to
      if (this.gait < 0.02) this.phase = this.want.bend >= 0 ? 0.86 : 0.36;
      this.phase += (o.speed! / (this.root.scale.x * (len / w))) * dt;
    }
    this.gait = damp(this.gait, w, 10, dt);
    const p = ((this.phase % 1) + 1) % 1;
    for (const n of GAITS) {
      const a = this.actions.get(n);
      if (!a) continue;
      a.timeScale = 0;
      a.time = p * this.clips[n].clip.duration;
    }
  }
  private putBack(): void {
    for (const j of this.joints) {
      j.bone.quaternion.copy(j.mq);
      j.bone.position.copy(j.mp);
    }
  }
  private keep(): void {
    for (const j of this.joints) {
      j.mq.copy(j.bone.quaternion);
      j.mp.copy(j.bone.position);
    }
  }
  /** Joint positions and orientations in model space, from the bones as they are. */
  private pose(): void {
    for (const j of this.joints) this.chain(j);
  }
  private chain(j: Joint): void {
    if (j.up < 0) {
      j.p.copy(j.bone.position);
      j.q.copy(j.bone.quaternion);
      return;
    }
    const u = this.joints[j.up];
    j.p.copy(j.bone.position).applyQuaternion(u.q).add(u.p);
    j.q.multiplyQuaternions(u.q, j.bone.quaternion);
  }

  /* ---------------------------------------------------------------- the body on top of the clip */
  /** Turns a bone about the model's axes; `j.up` must hold its pose in model space. */
  private twist(name: string, x: number, y: number, z: number): void {
    const j = this.j.get(name)!,
      u = this.joints[j.up];
    q1.setFromEuler(eu.set(x, y, z));
    inv.copy(u.q).invert();
    j.bone.quaternion.premultiply(q1.multiply(u.q).premultiply(inv));
  }
  private carry(dt: number): void {
    const w = this.want,
      s = this.s,
      lean = s.lean.step(w.lean, dt),
      bend = s.bend.step(w.bend, dt),
      pitch = s.pitch.step(w.pitch, dt),
      dip = s.dip.step(w.dip, dt),
      shift = s.shift.step(w.shift, dt),
      yaw = s.yaw.step(w.lookYaw, dt),
      nod = s.nod.step(w.lookPitch, dt),
      roll = s.roll.step(w.lookRoll, dt);
    if (
      Math.abs(lean) + Math.abs(bend) + Math.abs(pitch) + Math.abs(dip) + Math.abs(shift) + Math.abs(yaw) + Math.abs(nod) + Math.abs(roll) <
      1e-4
    )
      return;
    // a lean tips the trunk over the paws, so the hips move sideways as well
    const pelvis = this.j.get('pelvis')!;
    pelvis.bone.position.x += Math.sin(lean) * 0.3;
    pelvis.bone.position.y -= Math.max(-0.03, dip) + (1 - Math.cos(lean)) * 0.3;
    pelvis.bone.position.z += shift;
    // the spine curves into a turn: hips swing out, shoulders and head go ahead
    this.twist('pelvis', pitch, -bend * 0.3, -lean);
    this.twist('spine1', -pitch * 0.25, bend * 0.4, lean * 0.1);
    this.twist('spine2', -pitch * 0.25, bend * 0.4, lean * 0.1);
    this.twist('chest', 0, bend * 0.3, lean * 0.1);
    this.twist('neck', -pitch * 0.25 + nod * 0.4, yaw * 0.42 + bend * 0.1, lean * 0.35 + roll * 0.3);
    this.twist('head', -pitch * 0.25 + nod * 0.6, yaw * 0.58 + bend * 0.1, lean * 0.35 + roll * 0.7);
  }

  /* ---------------------------------------------------------------- legs */
  /** What the running clips want of every paw. */
  private wishes(): void {
    for (const p of this.paws) {
      p.at.set(0, 0, 0);
      p.turn.set(0, 0, 0, 0);
      p.load = 0;
    }
    for (let n = 0; n < this.names.length; n++) {
      const a = this.actions.get(this.names[n])!,
        w = a.getEffectiveWeight();
      if (w <= 0) continue;
      const c = this.clips[this.names[n]],
        k = clamp(a.time / c.clip.duration) * (c.keys - 1),
        i = Math.min(c.keys - 2, Math.floor(k)),
        f = k - i,
        d = c.paws;
      for (let l = 0; l < 4; l++) {
        const p = this.paws[l],
          x = (i * 4 + l) * 8,
          y = x + 32,
          g = 1 - f;
        p.at.x += w * (d[x] * g + d[y] * f);
        p.at.y += w * (d[x + 1] * g + d[y + 1] * f);
        p.at.z += w * (d[x + 2] * g + d[y + 2] * f);
        q1.set(d[x + 3] * g + d[y + 3] * f, d[x + 4] * g + d[y + 4] * f, d[x + 5] * g + d[y + 5] * f, d[x + 6] * g + d[y + 6] * f);
        const s = p.turn.dot(q1) < 0 ? -w : w;
        p.turn.set(p.turn.x + q1.x * s, p.turn.y + q1.y * s, p.turn.z + q1.z * s, p.turn.w + q1.w * s);
        p.load += w * (d[x + 7] * g + d[y + 7] * f);
      }
    }
    for (const p of this.paws) p.turn.normalize();
  }
  /** Keeps loaded paws on their prints, takes a small step when the body has moved too far away from them, and bends the legs to fit. */
  private tread(dt: number): void {
    const R = this.root,
      s = R.scale.x,
      n = v5.copy(UP).applyQuaternion(R.quaternion),
      heading = Math.atan2(
        2 * (R.quaternion.x * R.quaternion.z + R.quaternion.w * R.quaternion.y),
        1 - 2 * (R.quaternion.x ** 2 + R.quaternion.y ** 2),
      );
    // a curve pulls the prints of a moving cat sideways; the next stride puts that right by itself
    const slack = SLACK + 0.09 * this.gait,
      twist = TWIST + 0.4 * this.gait;
    for (let l = 0; l < 4; l++) {
      const p = this.paws[l],
        w = v1.copy(p.ball).applyQuaternion(p.turn).add(p.at).multiplyScalar(s).applyQuaternion(R.quaternion).add(R.position);
      if (this.fresh || p.last.distanceToSquared(w) > 0.25) {
        p.state = 'air';
        p.off.set(0, 0, 0);
        p.yaw = p.ground = 0;
        p.last.copy(w);
      }
      // taken up only once the paw really stands, let go as soon as it lifts
      const down = p.load > (p.state === 'air' ? 0.93 : 0.5) && !this.airborne && this.planted;
      if (p.state === 'step') {
        p.t += dt / (0.13 + 0.05 * p.high);
        const u = Math.min(1, p.t),
          e = ease(u);
        p.off.lerpVectors(p.from, p.to, e);
        p.off.y = Math.sin(Math.PI * u) * 0.034 * s * (0.6 + 0.4 * p.high);
        p.yaw = p.fromYaw * (1 - e);
        if (!down) p.state = 'air';
        else if (u >= 1) this.plant(l, w, heading);
      } else if (!down) {
        // in the air the correction melts away, so the paw lands where the gait wants it
        const k = Math.exp(-13 * dt);
        p.off.multiplyScalar(k);
        p.yaw *= k;
        p.state = 'air';
      } else if (p.state === 'air') this.plant(l, w, heading);
      else {
        p.off.subVectors(p.print, w);
        p.yaw = wrapAngle(p.face - heading);
        // along the ground only: how high it lies is settled below
        p.off.addScaledVector(n, -p.off.dot(n));
        const far = Math.hypot(p.off.x, p.off.z) / s;
        if ((far > slack || Math.abs(p.yaw) > twist) && (this.paws[PARTNER[l]].state !== 'step' || far > slack * 2.6)) {
          p.state = 'step';
          p.t = 0;
          p.high = clamp(far / 0.12);
          p.from.copy(p.off);
          p.fromYaw = p.yaw;
          // aim ahead of where the body is taking the paw, or it would be late again on landing
          p.to.subVectors(w, p.last).multiplyScalar(dt > 0 ? 0.06 / dt : 0);
          p.to.y = 0;
          p.to.clampLength(0, 0.045 * s);
        }
        if (far > 0.17) p.off.multiplyScalar(0.17 / far);
      }
      p.last.copy(w);
      w.add(p.off);
      let up = 0;
      if (this.ground && !this.airborne) {
        const plane = R.position.y - ((w.x - R.position.x) * n.x + (w.z - R.position.z) * n.z) / Math.max(0.3, n.y);
        up = clamp(this.ground(w.x, w.z) - plane, -0.09, 0.09);
      }
      p.ground = this.fresh ? up : damp(p.ground, up, 16, dt);
      w.y += p.ground;
      w.sub(R.position).applyQuaternion(inv.copy(R.quaternion).invert()).divideScalar(s);
      q3.setFromAxisAngle(UP, p.yaw).multiply(p.turn);
      w.sub(v2.copy(p.ball).applyQuaternion(q3));
      this.reach(p, w);
    }
  }
  private plant(l: number, w: THREE.Vector3, heading: number): void {
    const p = this.paws[l],
      was = p.state;
    p.state = 'down';
    if (was === 'step') p.off.y = 0;
    p.print.copy(w).add(p.off);
    p.face = heading + p.yaw;
    if (was !== 'down' && !this.fresh) this.onStep?.(l, p.print);
  }
  /** Bends one leg so that wrist or hock reaches `to` (model space); `q3` holds how the paw is turned. */
  private reach(p: Paw, to: THREE.Vector3): void {
    q3.multiply(p.end.rest);
    if (p.end.p.distanceToSquared(to) > 1e-7) {
      const a = p.up.p.distanceTo(p.lo.p),
        b = p.lo.p.distanceTo(p.end.p);
      let d = v2.subVectors(to, p.up.p).length();
      if (p.blade && d > (a + b) * 0.985) {
        // the shoulder blade slides after the paw before the leg locks straight
        const give = Math.min(BLADE, d - (a + b) * 0.985),
          chest = this.joints[p.blade.up];
        v2.multiplyScalar(give / d);
        p.blade.p.add(v2);
        p.up.p.add(v2);
        p.lo.p.add(v2);
        p.end.p.add(v2);
        p.blade.bone.position.add(v2.applyQuaternion(inv.copy(chest.q).invert()));
        d -= give;
      }
      v2.subVectors(to, p.up.p).divideScalar(Math.max(1e-6, d));
      d = clamp(d, Math.abs(a - b) * 1.02 + 1e-4, (a + b) * 0.9995);
      // keep the elbow on the side where it already is
      v3.subVectors(p.end.p, p.up.p).normalize();
      v4.subVectors(p.lo.p, p.up.p);
      q1.setFromUnitVectors(v3, v2);
      v4.applyQuaternion(q1);
      v4.addScaledVector(v2, -v4.dot(v2)).normalize();
      const c = (a * a + d * d - b * b) / (2 * a * d),
        side = Math.sqrt(Math.max(0, 1 - c * c));
      v4.multiplyScalar(side * a).addScaledVector(v2, c * a); // new upper segment
      v3.subVectors(p.lo.p, p.up.p).divideScalar(a);
      q1.setFromUnitVectors(v3, v2.copy(v4).divideScalar(a));
      p.up.q.premultiply(q1);
      v3.subVectors(p.end.p, p.lo.p).applyQuaternion(q1).divideScalar(b);
      p.lo.p.copy(p.up.p).add(v4);
      v2.subVectors(to, p.lo.p).normalize();
      q2.setFromUnitVectors(v3, v2);
      p.lo.q.premultiply(q1).premultiply(q2);
      p.end.p.copy(p.lo.p).addScaledVector(v2, b);
      p.up.bone.quaternion.copy(p.up.q).premultiply(inv.copy(this.joints[p.up.up].q).invert());
      p.lo.bone.quaternion.copy(p.lo.q).premultiply(inv.copy(p.up.q).invert());
    }
    p.end.q.copy(q3);
    p.end.bone.quaternion.copy(q3).premultiply(inv.copy(p.lo.q).invert());
  }

  /* ---------------------------------------------------------------- tail and ears follow */
  private swish(dt: number): void {
    const R = this.root,
      s = R.scale.x,
      t = this.tail,
      h = Math.min(dt, 0.05);
    // the pull of the tail's own mass: against every push and turn of the rump
    v1.copy(t[0].j.p).multiplyScalar(s).applyQuaternion(R.quaternion).add(R.position);
    if (this.fresh) {
      this.base0.copy(v1);
      this.baseV.set(0, 0, 0);
      this.pull.set(0, 0, 0);
    }
    v2.subVectors(v1, this.base0);
    if (v2.lengthSq() > 0.36) v2.set(0, 0, 0); // carried somewhere else, not thrown there
    v2.divideScalar(dt);
    this.base0.copy(v1);
    v3.subVectors(v2, this.baseV).divideScalar(dt).clampLength(0, 60);
    this.baseV.copy(v2);
    this.pull.lerp(v3, 1 - Math.exp(-22 * dt));
    const at = v1,
      floor = R.position.y;
    for (let i = 0; i < TAIL; i++) {
      const g = t[i],
        k = 430 - i * 46,
        c = 2 * Math.sqrt(k) * 0.42;
      // where the clip has the segment, carried along by what the segments before it are doing
      this.chain(g.j);
      at.copy(g.j.p).multiplyScalar(s).applyQuaternion(R.quaternion).add(R.position);
      g.anim.copy(g.tip).applyQuaternion(g.j.q).applyQuaternion(R.quaternion);
      if (this.fresh) {
        g.dir.copy(g.anim);
        g.vel.set(0, 0, 0);
      } else
        for (let n = 0; n < 2; n++) {
          v3.subVectors(g.anim, g.dir).multiplyScalar(k);
          v3.addScaledVector(g.vel, -c).addScaledVector(this.pull, -(1.1 + i * 0.35));
          g.vel.addScaledVector(v3, h / 2);
          g.dir.addScaledVector(g.vel, h / 2).normalize();
        }
      // never through the ground
      const low = (this.ground && !this.airborne ? this.ground(at.x, at.z) : floor) + (0.047 - i * 0.002) * s,
        y = at.y + g.dir.y * g.len * s;
      if (y < low && !this.airborne) {
        const e = clamp((low - at.y) / (g.len * s), -0.95, 0.6),
          f = Math.sqrt((1 - e * e) / Math.max(1e-6, g.dir.x ** 2 + g.dir.z ** 2));
        g.dir.set(g.dir.x * f, e, g.dir.z * f);
        g.vel.y = Math.max(0, g.vel.y);
      }
      dev.setFromUnitVectors(g.anim, g.dir);
      // back into the skeleton
      q1.copy(R.quaternion).multiply(g.j.q).premultiply(dev).premultiply(inv.copy(R.quaternion).invert());
      g.j.q.copy(q1);
      g.j.bone.quaternion.copy(q1).premultiply(inv.copy(this.joints[g.j.up].q).invert());
    }
    this.flop(dt);
  }
  /** Ears are light and stiff: they lag behind a hop and lie back in the wind of a run. */
  private flop(dt: number): void {
    const R = this.root,
      head = this.j.get('head')!;
    v1.copy(head.p).applyQuaternion(R.quaternion).multiplyScalar(R.scale.x).add(R.position);
    if (this.fresh) {
      this.head0.copy(v1);
      this.headV.set(0, 0, 0);
      this.ear.set(0);
      this.earSide.set(0);
      return;
    }
    v2.subVectors(v1, this.head0).divideScalar(dt);
    this.head0.copy(v1);
    v3.subVectors(v2, this.headV).divideScalar(dt).clampLength(0, 40);
    this.headV.lerp(v2, 1 - Math.exp(-30 * dt));
    inv.copy(R.quaternion).invert();
    v3.applyQuaternion(inv);
    v2.applyQuaternion(inv);
    const back = this.ear.step(clamp(-0.004 * v3.y - 0.006 * v3.z - 0.018 * Math.max(0, v2.z), -0.32, 0.26), dt),
      side = this.earSide.step(clamp(-0.005 * v3.x, -0.2, 0.2), dt);
    for (const n of ['earL', 'earR']) {
      const j = this.j.get(n)!;
      q1.setFromEuler(eu.set(back, 0, side));
      // the ears turn about the head's own axes
      q2.copy(head.rest).invert();
      j.bone.quaternion.premultiply(q1.multiply(head.rest).premultiply(q2));
    }
  }
}
