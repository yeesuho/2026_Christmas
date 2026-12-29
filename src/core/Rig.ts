import * as THREE from 'three';

/**
 * Bakes AnimationClips for any skeleton from model-space intent ("aim the thigh there", "lean the spine by x").
 * Works in the rest pose's model axes (X = character's left, Y up, Z forward), so the same pose code fits every rig.
 */
const V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
export type Vec = THREE.Vector3;

interface BoneInfo {
  bone: THREE.Bone;
  parent: string | null;
  /** The parent's entry. */
  up?: BoneInfo;
  restQ: THREE.Quaternion;
  restP: Vec;
  localP: Vec;
  localQ: THREE.Quaternion;
  tip: Vec;
  /** The current pose. A key of a clip touches all of this hundreds of times, so it is written over and never thrown away. */
  now: {
    /** Accumulated model-space rotation relative to rest, and whether it has been worked out. */
    d: THREE.Quaternion;
    turned: boolean;
    /** Position of the joint; valid while `at` is the rig's current count of changes. */
    p: Vec;
    at: number;
    /** Joints pulled out of their socket and scaled end bones: soft-body cheats a rigid skeleton cannot give. */
    slid: Vec;
    slides: boolean;
    scaled: Vec;
    swells: boolean;
  };
}
const IDENTITY = new THREE.Quaternion(),
  q1 = new THREE.Quaternion(),
  q2 = new THREE.Quaternion(),
  v1 = V(),
  v2 = V(),
  eu = new THREE.Euler(0, 0, 0, 'YXZ');
interface Track {
  q: number[];
  p: number[];
  s: number[];
}

export class Rig {
  readonly info = new Map<string, BoneInfo>();
  readonly order: string[] = [];
  private rootPos = V();
  /** Counts changes of the pose: a joint position from before the last one is out of date. */
  private count = 1;
  constructor(readonly root: THREE.Object3D) {
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(),
      m = new THREE.Matrix4(),
      s = V();
    root.traverse((o) => {
      const b = o as THREE.Bone;
      if (!b.isBone) return;
      const q = new THREE.Quaternion(),
        p = V();
      m.multiplyMatrices(inv, b.matrixWorld).decompose(p, q, s);
      const par = (b.parent as THREE.Bone)?.isBone ? b.parent!.name : null;
      this.info.set(b.name, {
        bone: b,
        parent: par,
        restQ: q,
        restP: p,
        localP: b.position.clone(),
        localQ: b.quaternion.clone(),
        tip: V(),
        now: {
          d: new THREE.Quaternion(),
          turned: false,
          p: V(),
          at: 0,
          slid: V(),
          slides: false,
          scaled: V(),
          swells: false,
        },
      });
      this.order.push(b.name);
    });
    for (const n of this.order) {
      const i = this.info.get(n)!;
      if (i.parent) i.up = this.info.get(i.parent)!;
      const kids = this.order.filter((k) => this.info.get(k)!.parent === n);
      if (kids.length) kids.forEach((k) => i.tip.addScaledVector(this.info.get(k)!.restP, 1 / kids.length));
      else i.tip.copy(i.restP).add(V(0, 1, 0).applyQuaternion(i.restQ).multiplyScalar(0.1));
    }
    this.reset();
  }
  rest(n: string): Vec {
    return this.info.get(n)!.restP;
  }
  len(a: string, b: string): number {
    return this.rest(a).distanceTo(this.rest(b));
  }
  reset(): void {
    this.rootPos.set(0, 0, 0);
    for (const i of this.info.values()) i.now.turned = i.now.slides = i.now.swells = false;
    this.count++;
  }
  move(x: number, y: number, z: number): void {
    this.rootPos.set(x, y, z);
    this.count++;
  }
  private turnOf(i: BoneInfo | undefined): THREE.Quaternion {
    if (!i) return IDENTITY;
    const n = i.now;
    if (!n.turned) {
      n.d.copy(this.turnOf(i.up));
      n.turned = true;
    }
    return n.d;
  }
  /** Read it, do not change it: it belongs to the pose. */
  delta(n: string): THREE.Quaternion {
    return this.turnOf(this.info.get(n));
  }
  private set(i: BoneInfo, q: THREE.Quaternion): void {
    i.now.d.copy(q);
    i.now.turned = true;
    this.count++;
  }
  /** Rotation about the model axes, carried along by the parent. Order: yaw, pitch, roll. */
  turn(n: string, x: number, y = 0, z = 0): void {
    const i = this.info.get(n)!;
    this.set(i, q1.copy(this.turnOf(i.up)).multiply(q2.setFromEuler(eu.set(x, y, z))));
  }
  /** Slides a joint away from where its parent holds it, in the parent's carried axes. */
  slide(n: string, x: number, y: number, z: number): void {
    const o = this.info.get(n)!.now;
    o.slid.set(x, y, z);
    o.slides = true;
    this.count++;
  }
  /** Scales what hangs on an end bone, in its own axes. Bones with children would pass the scale on, so leave those alone. */
  swell(n: string, x: number, y: number, z: number): void {
    const o = this.info.get(n)!.now;
    o.scaled.set(x, y, z);
    o.swells = true;
  }
  /** Points the segment joint->tip along `dir`; `carried` keeps the direction relative to the parent. */
  aim(n: string, dir: Vec, carried = true, tipOf?: string): void {
    const i = this.info.get(n)!,
      r0 = v1
        .copy(tipOf ? this.rest(tipOf) : i.tip)
        .sub(i.restP)
        .normalize(),
      t = v2.copy(dir).normalize(),
      pd = this.turnOf(i.up);
    if (carried) this.set(i, q1.copy(pd).multiply(q2.setFromUnitVectors(r0, t)));
    else this.set(i, q1.setFromUnitVectors(r0.applyQuaternion(pd), t).multiply(pd));
  }
  setDelta(n: string, q: THREE.Quaternion): void {
    this.set(this.info.get(n)!, q);
  }
  /** Read it, do not change it: the next change of the pose writes over it. */
  pos(n: string): Vec {
    return this.place(this.info.get(n)!);
  }
  private place(i: BoneInfo): Vec {
    const n = i.now;
    if (n.at === this.count) return n.p;
    n.at = this.count;
    if (!i.up) return n.p.copy(i.restP).add(this.rootPos);
    n.p.copy(i.restP).sub(i.up.restP);
    if (n.slides) n.p.add(n.slid);
    return n.p.applyQuaternion(this.turnOf(i.up)).add(this.place(i.up));
  }
  /** Where a point given in rest-pose model space has been carried by bone `n`. */
  carry(n: string, rest: Vec): Vec {
    return rest.clone().sub(this.rest(n)).applyQuaternion(this.delta(n)).add(this.pos(n));
  }
  /** Two-bone IK: a -> b -> c joint reaches `target`; `pole` is the direction the middle joint bends towards. `k` scales both segments. */
  ik(a: string, b: string, c: string, target: Vec, pole: Vec, k = 1): void {
    const A = this.pos(a),
      l1 = this.len(a, b) * k,
      l2 = this.len(b, c) * k,
      to = target.clone().sub(A),
      D = Math.min(Math.max(to.length(), Math.abs(l1 - l2) * 1.02 + 1e-4), (l1 + l2) * 0.9995);
    to.normalize();
    const side = pole.clone().addScaledVector(to, -pole.dot(to)).normalize(),
      ca = (l1 * l1 + D * D - l2 * l2) / (2 * l1 * D),
      sa = Math.sqrt(Math.max(0, 1 - ca * ca));
    const dir1 = to.clone().multiplyScalar(ca).addScaledVector(side, sa);
    this.aim(a, dir1, false, b);
    const B = this.pos(b);
    this.aim(b, A.clone().addScaledVector(to, D).sub(B), false, c);
  }
  /** Local transforms of the current pose. */
  sample(out: Map<string, Track>): void {
    for (const n of this.order) {
      const i = this.info.get(n)!,
        o = i.now,
        q = i.up ? q1.copy(this.turnOf(i.up)).multiply(i.up.restQ) : q1.copy(this.rootParentQ(i.bone));
      q.invert()
        .multiply(q2.copy(this.turnOf(i)).multiply(i.restQ))
        .normalize();
      let t = out.get(n);
      if (!t) out.set(n, (t = { q: [], p: [], s: [] }));
      const k = t.q.length;
      if (k >= 4 && t.q[k - 4] * q.x + t.q[k - 3] * q.y + t.q[k - 2] * q.z + t.q[k - 1] * q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      t.q.push(q.x, q.y, q.z, q.w);
      if (!i.up) {
        const lp = v1.copy(i.restP).add(this.rootPos).applyMatrix4(this.rootParentInv(i.bone));
        t.p.push(lp.x, lp.y, lp.z);
        continue;
      }
      const lp = v1.copy(i.localP);
      if (o.slides) lp.add(v2.copy(o.slid).applyQuaternion(q2.copy(i.up.restQ).invert()));
      t.p.push(lp.x, lp.y, lp.z);
      if (o.swells) t.s.push(o.scaled.x, o.scaled.y, o.scaled.z);
      else t.s.push(1, 1, 1);
    }
  }
  private pq?: THREE.Quaternion;
  private pm?: THREE.Matrix4;
  private rootParentQ(b: THREE.Bone): THREE.Quaternion {
    if (!this.pq) {
      const m = new THREE.Matrix4().copy(this.root.matrixWorld).invert().multiply(b.parent!.matrixWorld);
      this.pm = m.clone().invert();
      this.pq = new THREE.Quaternion();
      m.decompose(V(), this.pq, V());
    }
    return this.pq;
  }
  private rootParentInv(b: THREE.Bone): THREE.Matrix4 {
    this.rootParentQ(b);
    return this.pm!;
  }

  clip(name: string, duration: number, pose: (r: Rig, phase: number, t: number) => void, fps = 24): THREE.AnimationClip {
    const work = this.clipping(name, duration, pose, fps);
    for (;;) {
      const w = work.next();
      if (w.done) return w.value;
    }
  }
  /** The same in portions of a few keys, for whoever has to let a picture through in between. */
  *clipping(
    name: string,
    duration: number,
    pose: (r: Rig, phase: number, t: number) => void,
    fps = 24,
  ): Generator<void, THREE.AnimationClip> {
    const n = Math.max(2, Math.round(duration * fps)),
      times: number[] = [],
      data = new Map<string, Track>();
    for (let i = 0; i <= n; i++) {
      const ph = i / n;
      times.push(ph * duration);
      this.reset();
      pose(this, ph, ph * duration);
      this.sample(data);
      if (i % 8 === 7) yield;
    }
    const tracks: THREE.KeyframeTrack[] = [];
    data.forEach((d, b) => {
      const i = this.info.get(b)!;
      tracks.push(new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, times, d.q));
      // most joints never leave their socket; the mixer keeps the rest value where a clip has no track
      if (!i.parent || moves(d.p, i.localP)) tracks.push(new THREE.VectorKeyframeTrack(`${b}.position`, times, d.p));
      if (moves(d.s, ONE)) tracks.push(new THREE.VectorKeyframeTrack(`${b}.scale`, times, d.s));
    });
    return new THREE.AnimationClip(name, duration, tracks);
  }
}
const ONE = V(1, 1, 1);
const moves = (a: number[], r: Vec): boolean => {
  for (let i = 0; i < a.length; i += 3) if (Math.abs(a[i] - r.x) + Math.abs(a[i + 1] - r.y) + Math.abs(a[i + 2] - r.z) > 1e-5) return true;
  return false;
};
export const v3 = V;
/** Smooth keyframed scalar: keys([t0, v0], [t1, v1], ...) evaluated at t. */
export function keys(t: number, ...k: [number, number][]): number {
  if (t <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++)
    if (t <= k[i][0]) {
      const u = (t - k[i - 1][0]) / (k[i][0] - k[i - 1][0]);
      const s = u * u * (3 - 2 * u);
      return k[i - 1][1] + (k[i][1] - k[i - 1][1]) * s;
    }
  return k[k.length - 1][1];
}
