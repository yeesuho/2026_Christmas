import * as THREE from 'three';
import { clamp, damp, lerp, smooth } from '../core/util';
import type { CatModel } from './CatModel';

/**
 * How the forelegs come into the view of the cat itself, in metres: carried ahead by `ahead` (the whole step moves along, so the paws
 * still go back as fast as the ground does), a little apart, and never further or higher than `far` and `high`, which keeps them in the
 * lower part of the picture. Close to the lens a cat's leg would look like a finger: `paw` and `arm` make mitten and sleeve larger.
 */
const R = { ahead: 0.33, air: 0.42, down: 0.3, apart: 0.5, far: 0.72, high: 0.24, paw: [1.85, 1.65, 1.42], arm: 1.3 };
/** Beyond the limit only a little of the excess is left. */
const soft = (v: number, limit: number): number => (v > limit ? limit + (v - limit) * 0.25 : v);
const V = (): THREE.Vector3 => new THREE.Vector3(),
  Q = (): THREE.Quaternion => new THREE.Quaternion(),
  M = (): THREE.Matrix4 => new THREE.Matrix4(),
  shoulder = V(),
  elbow = V(),
  paw = V(),
  bend = V(),
  way = V(),
  size = V(),
  /** Which way the elbow points: back and a little down. */
  pole = new THREE.Vector3(0, -0.4, -1),
  X = new THREE.Vector3(1, 0, 0),
  ONE = new THREE.Vector3(1, 1, 1),
  bx = V(),
  by = V(),
  inverse = M(),
  basis = M(),
  up = M(),
  low = M(),
  end = M(),
  m = M(),
  root = Q(),
  upperQ = Q(),
  lowerQ = Q(),
  pawQ = Q(),
  turn = Q(),
  q = Q();
interface Leg {
  upper: THREE.Object3D;
  lower: THREE.Object3D;
  paw: THREE.Object3D;
  /** Lengths of both bones; they point along their own +Y. */
  l1: number;
  l2: number;
  /** Orientation of both bones relative to the direction they point in, and of the paw standing flat, in the axes of the model. */
  upperFrom: THREE.Quaternion;
  lowerFrom: THREE.Quaternion;
  stand: THREE.Quaternion;
}
/**
 * A frame along `d` that keeps the cat's side-to-side axis. Bones turned with it swing like on a hinge and never twist, however
 * far they are taken from the pose of the clip; the shortest rotation would wring the skin like a towel.
 */
function along(d: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  bx.copy(X).addScaledVector(d, -d.x).normalize();
  return out.setFromRotationMatrix(basis.makeBasis(bx, by.crossVectors(d, bx), d));
}

/**
 * Moves the forelegs on top of whatever the clips do: into the view while the cat is seen through its own eyes, as one's own hands are
 * while running, or onto the rim of a box. Everything else leaves the pose untouched.
 */
export class Reach {
  private legs: Leg[];
  private step = 0;
  private air = 0;
  private walked = 0;
  private held = false;
  constructor(private model: CatModel) {
    const B = model.bones,
      sk = model.body.skeleton,
      bound = (o: THREE.Object3D): THREE.Quaternion =>
        Q().setFromRotationMatrix(sk.boneInverses[sk.bones.indexOf(o as THREE.Bone)].clone().invert()),
      from = (o: THREE.Object3D, tip: THREE.Vector3): THREE.Quaternion => {
        const own = bound(o);
        return along(tip.clone().normalize().applyQuaternion(own), Q()).invert().multiply(own);
      };
    this.legs = (['L', 'R'] as const).map((s) => {
      const [u, l, p] = [B[`fUp${s}`], B[`fLo${s}`], B[`fPaw${s}`]];
      return {
        upper: u,
        lower: l,
        paw: p,
        l1: l.position.length(),
        l2: p.position.length(),
        upperFrom: from(u, l.position),
        lowerFrom: from(l, p.position),
        stand: bound(p),
      };
    });
  }
  /** Before the clips pose the cat: the bones belong to them again. */
  relax(): void {
    if (!this.held) return;
    this.held = false;
    for (const l of this.legs) l.upper.matrixAutoUpdate = l.lower.matrixAutoUpdate = l.paw.matrixAutoUpdate = true;
  }
  /** Reads the pose of the clips; everything below happens in the axes of the model: +X its left, +Y up, +Z ahead. */
  private take(): void {
    this.held = true;
    // the clips have set the bones, but the matrices still hold the legs of the last picture
    for (const l of this.legs) l.paw.updateWorldMatrix(true, false);
    inverse.copy(this.model.root.matrixWorld).invert();
    root.setFromRotationMatrix(inverse);
  }
  /** After the pose. `amount` 0..1 of first person, `speed` in m/s, `pitch` of the gaze (down is positive), `aspect` of the picture. */
  apply(dt: number, amount: number, speed: number, grounded: boolean, pitch: number, aspect: number): void {
    this.step = damp(this.step, grounded ? smooth(0.3, 1.3, speed) : 1, 9, dt);
    // the paws that felt for the ground stay out until the landing has been taken up
    this.air = damp(this.air, grounded ? 0 : 1, grounded ? 4.5 : 12, dt);
    this.walked += speed * dt;
    if (amount <= 0) return;
    this.take();
    // walking, they only peep in now and then
    const peep = lerp(smooth(-0.1, 0.75, Math.sin(this.walked * 1.25)), 1, Math.max(this.air, smooth(1.5, 2.5, speed))),
      ahead = lerp(R.ahead * this.step * peep, R.air, this.air),
      down = smooth(0.28, 0.6, pitch),
      // an upright screen sees less to the sides: smaller paws, closer together
      wide = smooth(0.5, 1.3, aspect),
      big = amount * lerp(0.72, 1, wide);
    for (const l of this.legs) {
      shoulder.setFromMatrixPosition(l.upper.matrixWorld).applyMatrix4(inverse);
      paw.setFromMatrixPosition(l.paw.matrixWorld).applyMatrix4(inverse);
      const out = smooth(0.1, 0.45, paw.z);
      paw.z = soft(paw.z + Math.max(ahead, R.down * down) * amount, lerp(R.far, 0.78, this.air));
      paw.y = lerp(paw.y, soft(paw.y + 0.07 * this.air * out, lerp(R.high, 0.3, this.air)), amount);
      paw.x *= 1 + R.apart * amount * lerp(0.55, 1, wide) * smooth(0.3, 0.6, paw.z);
      // toes hang while the paw is carried forward and come up to meet the ground: enough of it to see a wrist at work
      pawQ.setFromRotationMatrix(l.paw.matrixWorld).premultiply(root);
      q.copy(l.stand).invert().premultiply(pawQ);
      const roll = 2 * Math.atan2(q.x * Math.sign(q.w || 1), Math.abs(q.w));
      turn.setFromAxisAngle(X, clamp(roll, -0.3, 0.85));
      this.put(l, lerp(1, R.arm, big), size.set(R.paw[0], R.paw[1], R.paw[2]).lerp(ONE, 1 - big));
    }
  }
  /** Both forepaws lie on the edge of something: `at` holds the two wrists in the world, `k` 0..1 how far they have got there. */
  grip(at: readonly THREE.Vector3[], k: number, pitch: number): void {
    if (k <= 0) return;
    this.take();
    this.legs.forEach((l, i) => {
      shoulder.setFromMatrixPosition(l.upper.matrixWorld).applyMatrix4(inverse);
      paw.setFromMatrixPosition(l.paw.matrixWorld).applyMatrix4(inverse);
      way.copy(at[i]).applyMatrix4(inverse);
      paw.lerp(way, k);
      pawQ.setFromRotationMatrix(l.paw.matrixWorld).premultiply(root);
      turn.copy(l.stand).invert().premultiply(pawQ).slerp(q.setFromAxisAngle(X, pitch), k);
      this.put(l, 1, ONE);
    });
  }
  /**
   * Bends one leg from `shoulder` so that its wrist is at `paw`, turned by `turn`. A leg that is too short grows, as elastic as the
   * clips have it; `thick` and `mitten` enlarge sleeve and paw.
   */
  private put(l: Leg, thick: number, mitten: THREE.Vector3): void {
    way.subVectors(paw, shoulder);
    const d = Math.max(1e-4, way.length()),
      long = Math.max(1, (d * 1.05) / (l.l1 + l.l2)),
      a = l.l1 * long,
      b = l.l2 * long,
      c = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    way.divideScalar(d);
    bend.copy(pole).addScaledVector(way, -pole.dot(way)).normalize();
    elbow
      .copy(bend)
      .multiplyScalar(a * Math.sqrt(1 - c * c))
      .addScaledVector(way, a * c)
      .add(shoulder);
    along(way.subVectors(elbow, shoulder).normalize(), upperQ).multiply(l.upperFrom);
    along(way.subVectors(paw, elbow).normalize(), lowerQ).multiply(l.lowerFrom);
    up.compose(shoulder, upperQ, way.set(lerp(1, thick, 0.5), long, lerp(1, thick, 0.5)));
    low.compose(elbow, lowerQ, way.set(thick, long, thick));
    // the mitten grows along the axes of the standing paw: broad and round, not long
    end.compose(paw, turn, mitten).multiply(m.makeRotationFromQuaternion(l.stand));
    // a bone hands its size on to the next one, so each gets a matrix of its own instead of position, turn and scale
    l.upper.matrix.copy(l.upper.parent!.matrixWorld).invert().multiply(this.model.root.matrixWorld).multiply(up);
    l.lower.matrix.copy(up).invert().multiply(low);
    l.paw.matrix.copy(low).invert().multiply(end);
    l.upper.matrixAutoUpdate = l.lower.matrixAutoUpdate = l.paw.matrixAutoUpdate = false;
    l.upper.updateMatrixWorld(true);
  }
}
