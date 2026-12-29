import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Look } from '../core/Renderer';

const D2R = Math.PI / 180;
export const museumLook = (): Look => ({
  bloom: 0.045,
  exposure: CONFIG.museum.exposure,
  vignette: 0.28,
  warm: 0,
  saturation: 0.86,
  dof: 0,
  focus: 3,
  range: 20,
});
export const christmasLook = (): Look => ({
  bloom: 0.13,
  exposure: 1.12,
  vignette: 0.26,
  warm: 0.35,
  saturation: 1.02,
  dof: 0,
  focus: 3.2,
  range: 14,
});

/** Opening composition of the painted room for any aspect ratio (references/interior.png). */
export function nookFov(aspect: number): number {
  const N = CONFIG.nook,
    h = aspect >= 1.25 ? N.hfov : aspect <= 0.7 ? N.hfovPortrait : N.hfovPortrait + ((aspect - 0.7) / 0.55) * (N.hfov - 4 - N.hfovPortrait);
  return Math.min(66, Math.max(26, (2 * Math.atan(Math.tan((h * D2R) / 2) / aspect)) / D2R));
}
export function nookCamera(cam: THREE.PerspectiveCamera, aspect: number): void {
  const N = CONFIG.nook;
  cam.aspect = aspect;
  cam.fov = nookFov(aspect);
  cam.near = 0.05;
  cam.far = 420;
  cam.position.set(...N.eye);
  cam.rotation.set(N.pitch, 0, 0, 'YXZ');
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}
