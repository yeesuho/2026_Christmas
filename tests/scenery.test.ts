import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { twins } from '../src/core/patch';
import { cutGround } from '../src/world/Tiles';
import { View, type Gate } from '../src/world/View';

describe('ground tiles', () => {
  const nx = 50,
    nz = 37,
    pos: number[] = [],
    index: number[] = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) pos.push(i * 0.8 - 20, Math.sin(i * 0.3) * Math.cos(j * 0.2), j * 0.8 - 9);
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      index.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
    }
  pos.push(30, 0, 5);
  index.push(nx - 1, 2 * nx - 1, nx * nz);
  const tiles = cutGround(pos, index, nx, nz, 16),
    keys = (l: ArrayLike<number>): string[] =>
      Array.from({ length: l.length / 3 }, (_, k) => `${l[k * 3]} ${l[k * 3 + 1]} ${l[k * 3 + 2]}`);
  it('lose no triangle and double none', () => {
    expect(tiles.flatMap((t) => keys(t.idx)).sort()).toEqual(keys(index).sort());
  });
  it('are compact, without slivers', () => {
    expect(tiles.length).toBe(3 * 2); // 49 x 36 cells
    for (const t of tiles) {
      const own = [...t.idx].filter((v) => v < nx * nz),
        wide = Math.max(...own.map((v) => v % nx)) - Math.min(...own.map((v) => v % nx)),
        deep = Math.floor(Math.max(...own) / nx) - Math.floor(Math.min(...own) / nx);
      expect(wide).toBeGreaterThanOrEqual(16);
      expect(wide).toBeLessThanOrEqual(17);
      expect(deep).toBe(18);
    }
  });
  it('give what surrounds the grid to the nearest square and box everything in', () => {
    const t = tiles.filter((x) => x.idx.includes(nx * nz));
    expect(t.length).toBe(1);
    expect(Math.max(t[0].hull[0], t[0].hull[3])).toBe(30);
  });
});
describe('View', () => {
  let ajar = false;
  const gates: Gate[] = [
    {
      room: 'home',
      c: new THREE.Vector3(0, 1.8, 0),
      u: new THREE.Vector3(1.1, 0, 0),
      v: new THREE.Vector3(0, 0.8, 0),
      door: false,
      open: () => true,
    },
    {
      room: 'home',
      c: new THREE.Vector3(4.6, 1.1, 2.3),
      u: new THREE.Vector3(0, 0, 0.8),
      v: new THREE.Vector3(0, 1.1, 0),
      door: true,
      open: () => ajar,
    },
  ];
  const at = (x: number, y: number, z: number, tx: number, ty: number, tz: number, room?: 'home'): View => {
    const c = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 400),
      v = new View(gates);
    c.position.set(x, y, z);
    c.lookAt(tx, ty, tz);
    v.look(c, 720, room);
    return v;
  };
  it('sees through the window from inside, but not through the wall beside it', () => {
    const v = at(0, 1.7, 5, 0, 1.7, 0, 'home');
    expect(v.outdoors).toBe(true);
    expect(v.sees(0, 0, -30, 1, undefined)).toBe(true);
    expect(v.sees(20, 0, -30, 1, undefined)).toBe(false);
    expect(v.sees(2.5, 1, 1, 0.3, 'home')).toBe(true);
  });
  it('sees nothing of the village with its back to the window and the door shut', () => {
    ajar = false;
    const v = at(0, 1.7, 3, 4.6, 1.2, 2.6, 'home');
    expect(v.outdoors).toBe(false);
    expect(v.sees(30, 0, 3, 5, undefined)).toBe(false);
    ajar = true;
    const w = at(0, 1.7, 3, 4.6, 1.2, 2.6, 'home');
    expect(w.outdoors).toBe(true);
    expect(w.ajar('home')).toBe(true);
    expect(w.sees(30, 0, 2, 3, undefined)).toBe(true);
    ajar = false;
  });
  it('hides the room from everybody who cannot look in', () => {
    expect(at(0, 1.5, -20, 0, 1.5, 0).sees(0.3, 1.2, 0.8, 0.2, 'home')).toBe(true);
    expect(at(20, 1.5, 3, 0, 1.5, 3).sees(0.3, 1.2, 0.8, 0.2, 'home')).toBe(false);
    expect(at(20, 1.5, 3, 0, 1.5, 3).sees(0.3, 1.2, 3, 0.2, 'both')).toBe(true);
  });
  it('keeps everything while the lens is in the doorway', () => {
    ajar = true;
    const v = at(4.4, 1, 2.3, 12, 1, 2.3, 'home');
    expect(v.sees(12, 0, -1, 1, undefined)).toBe(true);
    ajar = false;
  });
  it('counts the mirror image while the ice shows one', () => {
    const c = new THREE.PerspectiveCamera(40, 1, 0.05, 400),
      v = new View([]);
    c.position.set(0, 2, 0);
    c.lookAt(0, 0, -10);
    v.look(c, 720, undefined, 0);
    expect(v.sees(0, 7, -20, 1, undefined)).toBe(true);
    v.look(c, 720);
    expect(v.sees(0, 7, -20, 1, undefined)).toBe(false);
  });
});

describe('twins of materials', () => {
  it('leave one way of drawing to every material and follow the original', () => {
    const m = new THREE.MeshStandardMaterial(),
      g = new THREE.BoxGeometry(),
      one = new THREE.Mesh(g, m),
      many = [2, 3].map((n) => new THREE.InstancedMesh(g, m, n)),
      root = new THREE.Group().add(many[0], one, many[1]);
    twins(root, () => new THREE.Material());
    expect(one.material).toBe(m);
    const t = many[0].material as THREE.MeshStandardMaterial;
    expect(t).not.toBe(m);
    expect(many[1].material).toBe(t);
    expect(t.id).not.toBe(m.id);
    expect(t.isMeshStandardMaterial).toBe(true);
    m.roughness = 0.3;
    m.needsUpdate = true;
    expect(t.roughness).toBe(0.3);
    expect(t.version).toBe(m.version);
  });
});
