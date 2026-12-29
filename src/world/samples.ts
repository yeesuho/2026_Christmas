import * as THREE from 'three';
import { clonePatched } from '../core/patch';
import { bandPatch, fadePatch, surfMaterial } from './Detail';
import type { WorldMaterials } from './Materials';

/**
 * Stand-ins for what only comes about while the village is tidied up (Scenery): things joined into one, things drawn many at a time,
 * trees that melt into their picture. The driver takes a second or two for these programs, so it hears of them at the very start.
 * A program that is missing here is no harm, it is only asked for later.
 */
export function samples(mats: WorldMaterials): THREE.Object3D {
  const all = new THREE.Group(),
    geo = new THREE.BufferGeometry(),
    painted = new THREE.BufferGeometry(),
    list = (g: THREE.BufferGeometry, name: string, size: number): void =>
      void g.setAttribute(name, new THREE.BufferAttribute(new Uint16Array(size * 3), size, true)),
    one = (g: THREE.BufferGeometry, m: THREE.Material): void => void all.add(Object.assign(new THREE.Mesh(g, m), { castShadow: true })),
    many = (g: THREE.BufferGeometry, m: THREE.Material): void =>
      void all.add(Object.assign(new THREE.InstancedMesh(g, m, 1), { castShadow: true }));
  for (const g of [geo, painted]) {
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    list(g, 'normal', 4);
    list(g, 'color', 4);
  }
  list(geo, 'uv', 2);
  list(painted, 'aSurf', 4);
  const surf = surfMaterial(THREE.FrontSide),
    band = clonePatched(surf);
  bandPatch(band, { value: new THREE.Vector4() });
  one(painted, surf);
  one(painted, surfMaterial(THREE.DoubleSide));
  many(painted, surf);
  many(painted, band);
  for (const n of ['snow', 'bark', 'beam', 'stone', 'giftR', 'iron', 'bulb', 'bulbglow', 'snowTree', 'sprig']) many(geo, mats.get(n));
  for (const n of ['sprig', 'bark', 'snowTree']) {
    const m = clonePatched(mats.get(n));
    fadePatch(m);
    many(geo, m);
  }
  return all;
}
