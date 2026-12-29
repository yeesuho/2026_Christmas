import * as THREE from 'three';
import type { Mover, Physics } from './Physics';

export interface Part {
  o: THREE.Object3D;
  m: Mover;
  /** Centre of the box in the object's own space; may be moved while the thing lives (the deer lowers its head). */
  c: THREE.Vector3;
  half: THREE.Vector3;
  on: () => boolean;
  tag: string;
  /** Where it was when it was last put in place, if somebody can stand on it. */
  was?: THREE.Matrix4;
  /** Where its box is. */
  p: THREE.Vector3;
  q: THREE.Quaternion;
}
export interface SolidOptions {
  /** Half sizes and centre in the object's own space; measured from the meshes when left out. */
  half?: [number, number, number];
  centre?: [number, number, number];
  /** The camera and taps look through small things. */
  small?: boolean;
  on?: () => boolean;
  tag?: string;
  /** Whoever stands on top of it rides along, see carry(). */
  ride?: boolean;
}
/**
 * Things further away than this follow every few frames, all of them together: nobody can touch them before the next time, but taps
 * and the camera still find them. Less than 4 mm is breathing, not moving.
 */
const NEAR = 3.5,
  SELDOM = 6,
  STILL = 0.004 ** 2;

/** Things that move by themselves and should still feel solid: the train, doors, the deer, the snowman, rabbits, the other cats. */
export class Solids {
  private parts: Part[] = [];
  private p = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private inv = new THREE.Matrix4();
  private tick = 0;
  constructor(private ph: Physics) {}

  add(o: THREE.Object3D, a: SolidOptions = {}): Part {
    let half = a.half && new THREE.Vector3(...a.half),
      c = a.centre && new THREE.Vector3(...a.centre);
    if (!half || !c) {
      const b = measure(o);
      half ??= b.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      c ??= b.getCenter(new THREE.Vector3());
    }
    o.updateWorldMatrix(true, false);
    const k = o.getWorldScale(this.s).x;
    half.multiplyScalar(k);
    const part: Part = {
      o,
      m: this.ph.mover(half.x, half.y, half.z, a.small),
      c,
      half,
      on: a.on ?? (() => true),
      tag: a.tag ?? '',
      p: new THREE.Vector3(0, -60, 0),
      q: new THREE.Quaternion(),
    };
    if (a.ride) part.was = o.matrixWorld.clone();
    this.parts.push(part);
    if (part.tag !== 'door' && part.tag !== 'gift') this.ph.passing.add(part.m.collider.handle);
    return part;
  }
  /**
   * Takes somebody whose feet are at `p` along with the thing they stand on, by as much as it has moved since the last sync().
   * Returns how far it has turned on the way, or undefined if they stand on nothing that moves. Whoever stands too close to the
   * edge for all four paws comes in by `settle` metres.
   */
  carry(p: THREE.Vector3, settle = 0): number | undefined {
    for (const t of this.parts) {
      if (!t.was || !t.on()) continue;
      const l = this.p.copy(p).applyMatrix4(this.inv.copy(t.was).invert()),
        up = l.y - t.c.y - t.half.y;
      if (up < -0.1 || up > 0.15 || Math.abs(l.x - t.c.x) > t.half.x + 0.24 || Math.abs(l.z - t.c.z) > t.half.z + 0.18) continue;
      t.o.updateWorldMatrix(true, false);
      const a = t.was.elements,
        b = t.o.matrixWorld.elements,
        rx = Math.abs(l.x - t.c.x) - Math.max(0, t.half.x - 0.36),
        rz = Math.abs(l.z - t.c.z) - Math.max(0, t.half.z - 0.36);
      if (settle && rx > 0) l.x -= Math.sign(l.x - t.c.x) * Math.min(rx, settle);
      if (settle && rz > 0) l.z -= Math.sign(l.z - t.c.z) * Math.min(rz, settle);
      p.copy(l.applyMatrix4(t.o.matrixWorld));
      return Math.atan2(b[8], b[10]) - Math.atan2(a[8], a[10]);
    }
    return undefined;
  }
  /**
   * Carries the boxes along; call once per frame after the things have moved and before the cat does. What rests or is far away
   * costs nothing: the world only steps when something close by has moved.
   */
  sync(near?: { x: number; z: number }): void {
    const all = !near || this.tick++ % SELDOM === 0;
    for (const t of this.parts) {
      const on = t.on(),
        e = t.o.matrixWorld.elements;
      if (!all && Math.max(Math.abs(e[12] - near.x), Math.abs(e[14] - near.z)) > NEAR) continue;
      t.m.on = on;
      if (!on) continue;
      t.o.updateWorldMatrix(true, false);
      t.was?.copy(t.o.matrixWorld);
      t.o.matrixWorld.decompose(this.p, this.q, this.s);
      this.p.copy(t.c).applyMatrix4(t.o.matrixWorld);
      if (this.p.distanceToSquared(t.p) < STILL && Math.abs(this.q.dot(t.q)) > 1 - 2e-6) continue;
      t.p.copy(this.p);
      t.q.copy(this.q);
      t.m.place(this.p.x, this.p.y, this.p.z, this.q);
    }
    this.ph.commit();
  }
  /** Distance from a point on the ground to the nearest of them (negative inside); lets the other animals keep clear. */
  distance(x: number, z: number, skip?: THREE.Object3D, tag?: string): number {
    let best = 1e9;
    for (const t of this.parts) {
      if (t.o === skip || (tag !== undefined && t.tag !== tag) || !t.on()) continue;
      const e = t.o.matrixWorld.elements;
      if (Math.max(Math.abs(e[12] - x), Math.abs(e[14] - z)) - 3 > best) continue;
      this.p.copy(t.c).applyMatrix4(t.o.matrixWorld);
      const n = Math.hypot(e[0], e[2]) || 1,
        dx = x - this.p.x,
        dz = z - this.p.z,
        u = Math.abs((dx * e[0] + dz * e[2]) / n) - t.half.x,
        v = Math.abs((-dx * e[2] + dz * e[0]) / n) - t.half.z;
      best = Math.min(best, u > 0 && v > 0 ? Math.hypot(u, v) : Math.max(u, v));
    }
    return best;
  }
  /** Circles [x, z, radius] that cover them on the ground, for finding a way round; `tags` names the ones that count. */
  spots(tags: string): [number, number, number][] {
    const out: [number, number, number][] = [];
    for (const t of this.parts) {
      if (!t.tag || !tags.includes(t.tag) || !t.on()) continue;
      const e = t.o.matrixWorld.elements,
        k = Math.hypot(e[0], e[2]) || 1,
        long = t.half.z > t.half.x,
        r = Math.min(t.half.x, t.half.z),
        way = Math.max(t.half.x, t.half.z) - r,
        n = Math.ceil(way / 0.45),
        // the long axis of the box on the ground
        ax = long ? -e[2] / k : e[0] / k,
        az = long ? e[0] / k : e[2] / k;
      this.p.copy(t.c).applyMatrix4(t.o.matrixWorld);
      for (let i = -n; i <= n; i++) {
        const d = n ? (way * i) / n : 0;
        out.push([this.p.x + ax * d, this.p.z + az * d, r]);
      }
    }
    return out;
  }
}

/** Box around all meshes of `o`, in the space of `o`. */
export function measure(o: THREE.Object3D): THREE.Box3 {
  o.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(o.matrixWorld).invert(),
    m = new THREE.Matrix4(),
    out = new THREE.Box3(),
    b = new THREE.Box3();
  o.traverse((c) => {
    const g = (c as THREE.Mesh).isMesh ? (c as THREE.Mesh).geometry : undefined;
    if (!g) return;
    if (!g.boundingBox) g.computeBoundingBox();
    out.union(b.copy(g.boundingBox!).applyMatrix4(m.multiplyMatrices(inv, c.matrixWorld)));
  });
  return out;
}
