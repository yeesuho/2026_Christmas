import * as THREE from 'three';
import { meshesOf } from '../core/Assets';
import type { Rig } from '../core/Rig';
import { clamp, wrapAngle } from '../core/util';
import { POSE } from './Crowd';

type V3 = THREE.Vector3;
type Q = THREE.Quaternion;
const v = (): V3 => new THREE.Vector3(),
  q = (): Q => new THREE.Quaternion(),
  Y = new THREE.Vector3(0, 1, 0),
  X = new THREE.Vector3(1, 0, 0);

/** One leg of a model at rest: joints, segment axes and the points of the sole it rolls over. All in the model's own space. */
interface Leg {
  names: [string, string, string, string];
  rest: [Q, Q, Q, Q];
  hip: V3;
  ankle: V3;
  /** Lengths of thigh and shin, and the inverse of the frame (axis, front) each of them has at rest. */
  l1: number;
  l2: number;
  f1: Q;
  f2: Q;
  ball: V3;
  heel: V3;
}
/** Frame of a limb segment: its axis, and the side the knee points to. */
const mat = new THREE.Matrix4(),
  c0 = v(),
  c1 = v(),
  c2 = v();
function frame(axis: V3, front: V3, out: Q): Q {
  c1.copy(axis).normalize();
  c2.copy(front).addScaledVector(c1, -front.dot(c1)).normalize();
  c0.crossVectors(c1, c2);
  return out.setFromRotationMatrix(mat.makeBasis(c0, c1, c2));
}

/** What the legs of a model need to be moved: measured once per model, shared by everybody who uses it. */
export class LegPlan {
  readonly legs: [Leg, Leg];
  readonly hips: V3;
  readonly hipsRest: Q;
  /** From the space of the hip bone's parent to the model's space. */
  readonly base = { p: v(), q: q(), s: 1 };
  constructor(rig: Rig) {
    const root = rig.root,
      bone = rig.info.get('Hips')!.bone,
      s = v();
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    new THREE.Matrix4().multiplyMatrices(inv, bone.parent!.matrixWorld).decompose(this.base.p, this.base.q, s);
    this.base.s = s.x;
    this.hips = rig.rest('Hips').clone();
    this.hipsRest = rig.info.get('Hips')!.restQ.clone();
    const sole = soles(root, inv);
    this.legs = (['Left', 'Right'] as const).map((n, i) => {
      const names = [`${n}UpLeg`, `${n}Leg`, `${n}Foot`, `${n}ToeBase`] as Leg['names'],
        [hip, knee, ankle] = names.map((b) => rig.rest(b).clone()),
        [z0, z1] = sole[i],
        fwd = new THREE.Vector3(0, 0, 1);
      return {
        names,
        rest: names.map((b) => rig.info.get(b)!.restQ.clone()) as Leg['rest'],
        hip,
        ankle,
        l1: hip.distanceTo(knee),
        l2: knee.distanceTo(ankle),
        f1: frame(knee.clone().sub(hip), fwd, q()).invert(),
        f2: frame(ankle.clone().sub(knee), fwd, q()).invert(),
        ball: new THREE.Vector3(ankle.x, 0, z0 + (z1 - z0) * 0.72),
        heel: new THREE.Vector3(ankle.x, 0, z0 + (z1 - z0) * 0.1),
      };
    }) as [Leg, Leg];
  }
}
/** Front and back end of the two soles: everything of the mesh that touches the floor. */
function soles(root: THREE.Object3D, inv: THREE.Matrix4): [[number, number], [number, number]] {
  const out: [[number, number], [number, number]] = [
      [9, -9],
      [9, -9],
    ],
    p = v(),
    m = new THREE.Matrix4();
  for (const o of meshesOf(root)) {
    const a = o.geometry.getAttribute('position');
    m.multiplyMatrices(inv, o.matrixWorld);
    for (let i = 0; i < a.count; i++) {
      p.fromBufferAttribute(a, i).applyMatrix4(m);
      if (p.y > 0.025) continue;
      const s = out[p.x > 0 ? 0 : 1];
      s[0] = Math.min(s[0], p.z);
      s[1] = Math.max(s[1], p.z);
    }
  }
  return out;
}

const hipsQ = q(),
  d = q(),
  a1 = q(),
  a2 = q(),
  parent = q(),
  footQ = q(),
  roll = q(),
  t = v(),
  k = v(),
  at = v(),
  A = [v(), v()],
  C = [v(), v()],
  F = [q(), q()],
  G = [q(), q()],
  /** The roll each foot really has, once the leg has had its say. */
  rolled = [0, 0],
  P = v();

/** Puts both legs of one person where the feet stand. Two joints per leg, exact, nothing allocated. */
export class Legs {
  private bones: THREE.Object3D[][];
  private hips: THREE.Object3D;
  constructor(
    private plan: LegPlan,
    model: THREE.Object3D,
    private scale: number,
  ) {
    this.hips = model.getObjectByName('Hips')!;
    this.bones = plan.legs.map((l) => l.names.map((n) => model.getObjectByName(n)!));
  }
  /** Rotation of the pelvis in the model's space, as the last solve() left it. */
  pelvis(out: Q): Q {
    return out.copy(this.plan.base.q).multiply(this.hips.quaternion);
  }
  solve(pose: Float64Array): void {
    const { plan, scale } = this,
      { base } = plan,
      yaw = pose[POSE.yaw],
      sy = Math.sin(yaw),
      cy = Math.cos(yaw);
    this.pelvis(hipsQ);
    d.copy(hipsQ).multiply(roll.copy(plan.hipsRest).invert());
    P.copy(this.hips.position).multiplyScalar(base.s).applyQuaternion(base.q).add(base.p);
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const l = plan.legs[i],
        o = POSE.foot[i],
        dx = pose[o] - pose[POSE.x],
        dz = pose[o + 1] - pose[POSE.z],
        reach = (l.l1 + l.l2) * 0.997;
      let r = pose[o + 4];
      G[i].setFromAxisAngle(Y, wrapAngle(pose[o + 2] - yaw));
      at.set((cy * dx - sy * dz) / scale, pose[o + 3] / scale, (sy * dx + cy * dz) / scale);
      A[i].copy(l.hip).sub(plan.hips).applyQuaternion(d).add(P);
      this.ankle(i, r);
      // a foot that is left behind first lifts its heel as far as the leg needs
      if (r >= 0 && pose[o + 3] < 1e-4 && C[i].distanceTo(A[i]) > reach) {
        let hi = Math.max(r, 0.95);
        for (let k = 0; k < 7; k++) {
          const mid = (r + hi) / 2;
          this.ankle(i, mid);
          if (C[i].distanceTo(A[i]) > reach) r = mid;
          else hi = mid;
        }
        this.ankle(i, hi);
      }
      // a foot on the floor is never dragged: if it is still too far, the pelvis sinks until the leg reaches it
      const flat = Math.hypot(C[i].x - A[i].x, C[i].z - A[i].z);
      if (flat < reach) drop = Math.max(drop, A[i].y - C[i].y - Math.sqrt(reach * reach - flat * flat));
    }
    if (drop > 0) {
      A[0].y -= drop;
      A[1].y -= drop;
      t.set(0, -drop / base.s, 0).applyQuaternion(roll.copy(base.q).invert());
      this.hips.position.add(t);
    }
    for (let i = 0; i < 2; i++) this.leg(i, pose);
  }
  /** Where the ankle of the foot at `at` is when it rolls by r: over its ball (heel up), flat, or on its heel (toes up). */
  private ankle(i: number, r: number): void {
    const l = this.plan.legs[i],
      pivot = r > 0 ? l.ball : l.heel;
    rolled[i] = r;
    F[i].copy(G[i]).multiply(roll.setFromAxisAngle(X, r));
    C[i].copy(l.ankle).sub(pivot).applyQuaternion(F[i]);
    C[i].add(t.copy(pivot).sub(l.ball).applyQuaternion(G[i])).add(at);
  }
  private leg(i: number, pose: Float64Array): void {
    const l = this.plan.legs[i],
      b = this.bones[i],
      o = POSE.foot[i],
      side = i ? -1 : 1,
      turn = wrapAngle(pose[o + 2] - pose[POSE.yaw]);
    t.subVectors(C[i], A[i]);
    const D = Math.min(Math.max(t.length(), Math.abs(l.l1 - l.l2) * 1.05), (l.l1 + l.l2) * 0.9995),
      ca = clamp((l.l1 * l.l1 + D * D - l.l2 * l.l2) / (2 * l.l1 * D), -1, 1),
      sa = Math.sqrt(1 - ca * ca);
    t.normalize();
    // the knee points between the body and the foot, slightly outwards
    k.set(Math.sin(turn * 0.6) + side * 0.06, 0, Math.cos(turn * 0.6));
    k.addScaledVector(t, -k.dot(t)).normalize();
    // thigh: a1, shin: a2, both as rotations relative to rest
    frame(s0.copy(t).multiplyScalar(ca).addScaledVector(k, sa), k, a1).multiply(l.f1);
    t.multiplyScalar(D).addScaledVector(shaft(l, a1), -1);
    frame(t, k, a2).multiply(l.f2);
    parent.copy(hipsQ).invert();
    b[0].quaternion.copy(parent).multiply(a1).multiply(l.rest[0]);
    parent.copy(a1).multiply(l.rest[0]).invert();
    b[1].quaternion.copy(parent).multiply(a2).multiply(l.rest[1]);
    parent.copy(a2).multiply(l.rest[1]).invert();
    b[2].quaternion.copy(parent).multiply(F[i]).multiply(l.rest[2]);
    // the toes stay on the floor while the heel comes up, and follow the foot through the air
    footQ.copy(G[i]).slerp(F[i], rolled[i] > 0 ? clamp(pose[o + 3] / 0.03) : 1);
    parent.copy(F[i]).multiply(l.rest[2]).invert();
    b[3].quaternion.copy(parent).multiply(footQ).multiply(l.rest[3]);
  }
}
const s0 = v();
/** The thigh as a vector, turned by `rot` from its rest position. */
function shaft(l: Leg, rot: Q): V3 {
  // f1 holds the inverse of the rest frame: its second axis is the thigh
  return s0.set(0, l.l1, 0).applyQuaternion(roll.copy(l.f1).invert()).applyQuaternion(rot);
}
