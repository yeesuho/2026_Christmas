import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { DoorWatch, EdgeWatch, TurnBack } from '../src/gameplay/Notices';
import { landHeight } from '../src/world/Outland';
import { edgeDist, PATHS, polyDist, rawHeight, TRAIL, waterD } from '../src/world/Terrain';
import type { ClosedDoor } from '../src/world/World';

const B = CONFIG.world.bounds;
/** Points every couple of metres along the end of the walkable ground, with the direction that leads out. */
const around = (step = 2): [number, number, number, number][] => {
  const p: [number, number, number, number][] = [];
  for (let x = B.x0; x <= B.x1; x += step) p.push([x, B.z0, 0, -1], [x, B.z1, 0, 1]);
  for (let z = B.z0; z <= B.z1; z += step) p.push([B.x0, z, -1, 0], [B.x1, z, 1, 0]);
  return p;
};

describe('being led back from the edge', () => {
  for (const dt of [1 / 144, 1 / 60, 1 / 30, 0.1])
    it(`moves the cat once, in full darkness (dt ${dt.toFixed(3)})`, () => {
      const t = new TurnBack();
      let moves = 0,
        darkAt = 0,
        time = 0,
        last = 0;
      t.start();
      while (t.running && time < 5) {
        const moved = t.step(dt);
        time += dt;
        if (moved) {
          moves++;
          darkAt = time;
          expect(t.veil).toBeGreaterThan(0.99);
          expect(last).toBeGreaterThan(dt > 0.05 ? 0.8 : 0.95);
        }
        if (!moves) expect(t.veil).toBeGreaterThanOrEqual(last);
        last = t.veil;
      }
      expect(moves).toBe(1);
      expect(darkAt).toBeGreaterThan(0.45);
      expect(darkAt).toBeLessThan(0.62);
      expect(time - darkAt).toBeGreaterThan(0.85);
      expect(time - darkAt).toBeLessThan(1.3);
      expect(t.veil).toBe(0);
    });
  it('ignores the player while it is dark and listens again before the picture is fully back', () => {
    const t = new TurnBack();
    expect(t.holds).toBe(false);
    t.start();
    for (let i = 0; i < 40; i++) {
      t.step(1 / 60);
      expect(t.holds).toBe(true);
    }
    while (t.holds) t.step(1 / 60);
    expect(t.veil).toBeGreaterThan(0.3);
    expect(t.veil).toBeLessThan(0.8);
  });
  it('does not restart while it runs', () => {
    const t = new TurnBack();
    t.start();
    t.step(0.3);
    const v = t.veil;
    t.start();
    expect(t.veil).toBe(v);
  });
});

describe('where wandering off ends', () => {
  const walk = (from: number, v: number, sec: number, w = new EdgeWatch()): number | undefined => {
    let e = from;
    for (let t = 0; t < sec; t += 1 / 60) {
      e -= v / 60;
      if (w.feel(e, 1 / 60)) return e;
    }
    return undefined;
  };
  it('stops a cat that keeps going outwards, at any pace, before the ground ends', () => {
    for (const v of [0.5, 1.35, 2.9, 5.6]) {
      const e = walk(8, v, 20);
      expect(e, `at ${v} m/s`).toBeDefined();
      expect(e!).toBeGreaterThan(0.3);
      expect(e!).toBeLessThan(2);
    }
  });
  it('lets the cat stand, stroll along and turn back just past the line', () => {
    expect(walk(1.9, 0, 10)).toBeUndefined();
    expect(walk(1.6, -1.35, 5)).toBeUndefined();
    const w = new EdgeWatch();
    for (let i = 0; i < 600; i++) expect(w.feel(1.7 + Math.sin(i / 25) * 0.05, 1 / 60)).toBe(false);
  });
  it('is far from everything worth visiting', () => {
    for (const p of [...PATHS.flatMap((q) => q.pts), ...TRAIL]) expect(edgeDist(p[0], p[1])).toBeGreaterThan(8);
    const W = CONFIG.world;
    for (const q of [W.plaza, W.church, W.cabin, W.clearing, W.lookout, W.icehole, W.bridge, W.snowman, W.bigGift])
      expect(edgeDist(q.x, q.z)).toBeGreaterThan(20);
  });
});

describe('closed doors', () => {
  const door: ClosedDoor = { id: 'x', p: new THREE.Vector3(10, 1, -5), ry: Math.PI / 2, reach: 2.2, side: [0.4, 0.95] }, // faces +x
    west = -Math.PI / 2,
    east = Math.PI / 2;
  it('comments on a visit once and again only after leaving', () => {
    const w = new DoorWatch();
    expect(w.feel([door], 14, -5, west)).toBeUndefined();
    expect(w.feel([door], 11.5, -5, west)).toBe(door);
    for (let i = 0; i < 10; i++) expect(w.feel([door], 11 + (i % 3), -5, west)).toBeUndefined();
    expect(w.feel([door], 16, -5, east)).toBeUndefined();
    expect(w.feel([door], 11.5, -5.4, west)).toBe(door);
  });
  it('leaves passers-by alone, and everybody behind the house', () => {
    const w = new DoorWatch();
    expect(w.feel([door], 11.5, -5, east)).toBeUndefined();
    expect(w.feel([door], 11.5, -5, 0)).toBeUndefined();
    expect(w.feel([door], 11.5, -7, west)).toBeUndefined();
    expect(w.feel([door], 8.5, -5, east)).toBeUndefined();
    expect(w.at).toBeUndefined();
  });
});

describe('the land beyond', () => {
  it('joins the walkable ground without a step', () => {
    for (const [x, z, dx, dz] of around()) {
      const a = landHeight(x - dx * 0.02, z - dz * 0.02),
        b = landHeight(x + dx * 0.02, z + dz * 0.02);
      expect(Math.abs(a - b), `${x},${z}`).toBeLessThan(0.08);
    }
  });
  it('falls away behind the rim on every side', () => {
    for (const [x, z, dx, dz] of around(6)) expect(landHeight(x + dx * 45, z + dz * 45)).toBeLessThan(rawHeight(x, z) - 8);
  });
  it('leaves the rim climbable everywhere', () => {
    for (const [x, z, dx, dz] of around(3))
      for (let e = 0.5; e < 20; e += 0.5) {
        const px = x - dx * e,
          pz = z - dz * e;
        if (waterD(px, pz) < 4 || polyDist(px, pz, TRAIL) < 12 || edgeDist(px, pz) < e - 0.01) continue; // steep banks; corners seen from the side
        const s = Math.hypot(rawHeight(px + 0.4, pz) - rawHeight(px - 0.4, pz), rawHeight(px, pz + 0.4) - rawHeight(px, pz - 0.4)) / 0.8;
        expect(s, `slope at ${px.toFixed(0)},${pz.toFixed(0)}`).toBeLessThan(1.28); // the cat climbs 52 degrees
      }
  });
  it('stays inside the reach of the lens', () => {
    // the far plane is 420 m away, seen from the opposite corner of the ground
    const cx = (B.x0 + B.x1) / 2,
      cz = (B.z0 + B.z1) / 2;
    for (let a = 0; a < 6.28; a += 0.05) {
      const peak = Math.max(
        ...Array.from({ length: 30 }, (_, i) => landHeight(cx + Math.cos(a) * (286 + i), cz + Math.sin(a) * (286 + i))),
      );
      expect(peak).toBeGreaterThan(14);
      expect(peak).toBeLessThan(110);
    }
  });
});
