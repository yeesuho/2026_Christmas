import * as THREE from 'three';
import { clamp } from '../core/util';

/** Rooms with walls around them. Everything else lies in the open. */
export type Room = 'home' | 'church';
/** Where a thing is: in a room, in the open (undefined), or in a wall, where it is seen from both sides. */
export type Place = Room | 'both' | undefined;
/** A window or door: its middle, half its width and half its height as vectors. */
export interface Gate {
  room: Room;
  c: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  /** Leads to the outer walls; a window shows only what lies in front of it. */
  door: boolean;
  open: () => boolean;
}
/** Out of sight or shut, seen from some distance, or so near that it hides nothing. */
const SHUT = 0,
  SEEN = 1,
  WIDE = 2;
interface Hole {
  g: Gate;
  state: number;
  planes: Float32Array;
}

/** `n` planes of four numbers each; true unless the ball lies completely behind one of them. */
const within = (p: Float32Array, n: number, x: number, y: number, z: number, r: number): boolean => {
  for (let i = 0; i < n * 4; i += 4) if (p[i] * x + p[i + 1] * y + p[i + 2] * z + p[i + 3] < -r) return false;
  return true;
};
const corner = new THREE.Vector3(),
  next = new THREE.Vector3(),
  side = new THREE.Vector3();

/**
 * What the lens can see: the pyramid of the picture and, through a wall, only what shows in an open door or window. From inside
 * the cat's home that leaves the narrow slice of the village behind the big window; from outside it hides whole rooms.
 */
export class View {
  readonly eye = new THREE.Vector3();
  /** Pixels one metre covers when it is one metre away. */
  scale = 1;
  /** The room the lens is in. */
  room?: Room;
  /** Height of the ice while it mirrors the village: then the picture upside down counts as well. */
  mirror?: number;
  private main = new Float32Array(20);
  private holes: Hole[];
  private m = new THREE.Matrix4();
  private f = new THREE.Frustum();
  constructor(gates: Gate[]) {
    this.holes = gates.map((g) => ({ g, state: SHUT, planes: new Float32Array(16) }));
  }

  /** `height`: of the picture in pixels as it is drawn. */
  look(cam: THREE.PerspectiveCamera, height: number, room?: Room, mirror?: number): void {
    cam.updateMatrixWorld();
    this.eye.setFromMatrixPosition(cam.matrixWorld);
    this.scale = (cam.projectionMatrix.elements[5] * height) / 2;
    this.room = room;
    this.mirror = mirror;
    this.f.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    let o = 0;
    for (let i = 0; i < 6; i++) {
      if (i === 4) continue; // the far end of the world is never reached
      const { normal, constant } = this.f.planes[i];
      this.main[o++] = normal.x;
      this.main[o++] = normal.y;
      this.main[o++] = normal.z;
      this.main[o++] = constant;
    }
    for (const h of this.holes) this.peer(h);
  }
  private peer(h: Hole): void {
    const { c, u, v, open } = h.g,
      e = this.eye;
    h.state = SHUT;
    if (!open()) return;
    side.copy(e).sub(c);
    const a = clamp(side.dot(u) / u.lengthSq(), -1, 1),
      b = clamp(side.dot(v) / v.lengthSq(), -1, 1);
    if (side.addScaledVector(u, -a).addScaledVector(v, -b).length() < 0.9) {
      h.state = WIDE;
      return;
    }
    for (let i = 0; i < 20; i += 4) {
      const p = this.main,
        far = p[i] * c.x + p[i + 1] * c.y + p[i + 2] * c.z + p[i + 3],
        reach = Math.abs(p[i] * u.x + p[i + 1] * u.y + p[i + 2] * u.z) + Math.abs(p[i] * v.x + p[i + 1] * v.y + p[i + 2] * v.z);
      if (far < -reach) return;
    }
    h.state = SEEN;
    for (let i = 0; i < 4; i++) {
      this.edge(h.g, i, corner);
      this.edge(h.g, i + 1, next);
      side.crossVectors(corner.sub(e), next.sub(e)).normalize();
      let d = -side.dot(e);
      if (side.dot(c) + d < 0) {
        side.negate();
        d = -d;
      }
      h.planes[i * 4] = side.x;
      h.planes[i * 4 + 1] = side.y;
      h.planes[i * 4 + 2] = side.z;
      h.planes[i * 4 + 3] = d;
    }
  }
  private edge(g: Gate, i: number, out: THREE.Vector3): void {
    out
      .copy(g.c)
      .addScaledVector(g.u, i % 4 === 0 || i % 4 === 3 ? -1 : 1)
      .addScaledVector(g.v, i % 4 < 2 ? -1 : 1);
  }
  /** Something of the open air is in the picture. */
  get outdoors(): boolean {
    if (!this.room) return true;
    for (const h of this.holes) if (h.g.room === this.room && h.state !== SHUT) return true;
    return false;
  }
  /** A door of this room stands open somewhere in the picture. */
  ajar(room: Room): boolean {
    for (const h of this.holes) if (h.g.door && h.g.room === room && h.state !== SHUT) return true;
    return false;
  }
  private through(room: Room, x: number, y: number, z: number, r: number): boolean {
    for (const h of this.holes)
      if (h.g.room === room && (h.state === WIDE || (h.state === SEEN && within(h.planes, 4, x, y, z, r)))) return true;
    return false;
  }
  private ball = new Float64Array(4);
  sees(x: number, y: number, z: number, r: number, at: Place): boolean {
    const b = this.ball;
    b[0] = x;
    b[1] = y;
    b[2] = z;
    b[3] = r;
    return this.seesAt(b, 0, at);
  }
  /**
   * The ball that begins at `o` in a list (x, y, z, radius, ...). Asked thousands of times per frame: numbers handed over one by one
   * would be wrapped each time, and the wrappings make the page stop for a moment to sweep them up.
   */
  seesAt(B: Float32Array | Float64Array, o: number, at: Place): boolean {
    const p = this.main,
      x = B[o],
      y = B[o + 1],
      z = B[o + 2],
      r = B[o + 3];
    let inside = true;
    for (let i = 0; i < 20 && inside; i += 4) inside = !(p[i] * x + p[i + 1] * y + p[i + 2] * z + p[i + 3] < -r);
    if (!inside && this.mirror !== undefined) {
      const m = 2 * this.mirror - y;
      inside = true;
      for (let i = 0; i < 20 && inside; i += 4) inside = !(p[i] * x + p[i + 1] * m + p[i + 2] * z + p[i + 3] < -r);
    }
    if (!inside) return false;
    if (at === this.room || at === 'both') return true;
    return (!this.room || this.through(this.room, x, y, z, r)) && (!at || this.through(at, x, y, z, r));
  }
  /** The same for a large thing in the open, given by the corners of its hull (x, y, z, ...). */
  spans(hull: Float32Array): boolean {
    if (!this.outdoors) return false;
    for (let i = 0; i < 20; i += 4) {
      const p = this.main;
      let out = true;
      for (let k = 0; k < hull.length && out; k += 3)
        out =
          p[i] * hull[k] + p[i + 1] * hull[k + 1] + p[i + 2] * hull[k + 2] + p[i + 3] < 0 &&
          (this.mirror === undefined ||
            p[i] * hull[k] + p[i + 1] * (2 * this.mirror - hull[k + 1]) + p[i + 2] * hull[k + 2] + p[i + 3] < 0);
      if (out) return false;
    }
    return true;
  }
}
