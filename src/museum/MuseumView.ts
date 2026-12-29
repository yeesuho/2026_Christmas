import * as THREE from 'three';
import { CONFIG } from '../config';
import { clamp, damp, smooth, wrapAngle } from '../core/util';
import { CARD, FRAME_OUTER } from './Museum';

const M = CONFIG.museum,
  D2R = Math.PI / 180;
export interface Framing {
  vfov: number;
  pitch: number;
}
/** Opening composition for any aspect ratio: frame share, a strip of floor below, never a wall corner at the sides. */
export function framing(aspect: number): Framing {
  const dist = Math.abs(M.card.z),
    W = FRAME_OUTER.w,
    fromShare = (s: number): number => (2 * Math.atan(W / s / 2 / (dist * 1.02) / aspect)) / D2R;
  const vfov =
    aspect < 0.8
      ? fromShare(M.frameShare.portrait)
      : aspect < 1.25
        ? Math.max(44, fromShare(0.8 + (0.62 - 0.8) * ((aspect - 0.8) / 0.45)))
        : 44;
  const centre = Math.atan((CARD.y - M.eye) / dist),
    ndc = aspect < 0.8 ? 0.1 : aspect < 1.25 ? 0.22 : 0.36,
    v = clamp(vfov, 30, 84);
  void centre;
  return { vfov: v, pitch: Math.atan((CARD.y - M.eye) / dist - ndc * Math.tan((v * D2R) / 2)) };
}
/** Horizontal half angle at which the front wall would end; used by tests to prove no corner is visible at the start. */
export const wallHalfAngle = (): number => Math.atan(M.room.x / Math.abs(M.room.front));

/** Turning your head on the spot: the position never changes. */
export class MuseumView {
  yaw = 0;
  pitch = 0;
  tYaw = 0;
  tPitch = 0;
  readonly cam = new THREE.PerspectiveCamera(42, 1, 0.05, 60);
  private f: Framing = framing(1.6);
  readonly eye = new THREE.Vector3(0, M.eye, 0);
  resize(aspect: number): void {
    this.cam.aspect = aspect;
    const old = this.f;
    this.f = framing(aspect);
    if (Math.abs(this.tPitch - old.pitch) < 0.02 && Math.abs(wrapAngle(this.tYaw)) < 0.02) {
      this.tPitch = this.f.pitch;
      this.pitch = this.f.pitch;
    }
    this.apply();
  }
  home(): void {
    this.yaw = this.tYaw = 0;
    this.pitch = this.tPitch = this.f.pitch;
    this.apply();
  }
  /** Turns back to the painting the short way round, without a cut. */
  face(): void {
    this.yaw = wrapAngle(this.yaw);
    this.tYaw = 0;
    this.tPitch = this.f.pitch;
  }
  get framing(): Framing {
    return this.f;
  }
  /** Resting on the card: nothing in the picture moves. */
  get settled(): boolean {
    return Math.abs(wrapAngle(this.yaw)) < 0.3 && Math.abs(this.yaw - this.tYaw) + Math.abs(this.pitch - this.tPitch) < 1e-3;
  }
  drag(dx: number, dy: number, h: number): void {
    const k = ((this.cam.fov * D2R) / h) * M.dragSpeed * 1.25;
    this.tYaw += dx * k;
    this.tPitch = clamp(this.tPitch + dy * k, -M.maxPitch, M.maxPitch);
  }
  fovAt(yaw: number): number {
    const a = Math.abs(wrapAngle(yaw));
    return Math.min(84, this.f.vfov + (this.cam.aspect < 0.8 ? 5 : M.lookAroundFov) * smooth(0.3, 1.25, a));
  }
  update(dt: number): void {
    this.yaw = damp(this.yaw, this.tYaw, M.damping, dt);
    this.pitch = damp(this.pitch, this.tPitch, M.damping, dt);
    if (Math.abs(this.yaw - this.tYaw) < 1e-5) this.yaw = this.tYaw;
    if (Math.abs(this.pitch - this.tPitch) < 1e-5) this.pitch = this.tPitch;
    this.apply();
  }
  /** At the start the wall is seen square-on: the downward look is a lens shift, which melts into a real head tilt as you turn. */
  shiftAmount(): number {
    return 1 - smooth(0.04, 0.8, Math.hypot(wrapAngle(this.yaw), this.pitch - this.f.pitch));
  }
  apply(): void {
    const c = this.cam,
      s = this.shiftAmount();
    c.position.copy(this.eye);
    c.rotation.set(this.pitch - this.f.pitch * s, this.yaw, 0, 'YXZ');
    c.fov = this.fovAt(this.yaw);
    c.updateProjectionMatrix();
    c.projectionMatrix.elements[9] += Math.tan(this.f.pitch * s) / Math.tan((c.fov * D2R) / 2);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.updateMatrixWorld();
  }
}
