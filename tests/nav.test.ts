import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Nav, Physics } from '../src/world/Physics';
import { polyDist, type P2 } from '../src/world/Terrain';

describe('path grid', () => {
  const B = CONFIG.world.bounds,
    lanes: P2[][] = [
      [
        [-40, -60],
        [-10, -45],
        [20, -48],
      ],
      [
        [20, -48],
        [50, -10],
      ],
    ],
    height = (x: number, z: number): number => 0.3 * Math.sin(x * 0.05) * Math.cos(z * 0.04);
  let nav: Nav,
    pauses = 0;
  beforeAll(async () => {
    const ph = await Physics.create();
    ph.box(0, 1, -30, 6, 2, 0.4); // a wall to walk around
    for (const s of [-2, 2]) {
      // a house nobody can enter, hollow inside
      ph.box(30 + s, 1, -80, 0.3, 2, 2.3);
      ph.box(30, 1, -80 + s, 2.3, 2, 0.3);
    }
    ph.commit();
    nav = await Nav.create(ph, height, lanes, async () => void pauses++);
  });
  it('prefers the lanes exactly as before', () => {
    const cost = (nav as unknown as { cost: Float32Array }).cost;
    for (let k = 0; k < 400; k++) {
      const i = (k * 7919) % nav.nx,
        j = (k * 104729) % nav.nz,
        x = B.x0 + (i + 0.5) * nav.cell,
        z = B.z0 + (j + 0.5) * nav.cell,
        d = Math.min(9, ...lanes.map((l) => polyDist(x, z, l))),
        sl = Math.max(Math.abs(height(x + 0.5, z) - height(x, z)), Math.abs(height(x, z + 0.5) - height(x, z))) / 0.5;
      expect(cost[j * nav.nx + i]).toBeCloseTo(1 + Math.min(1.4, Math.max(0, d - 1) * 0.3) + sl * 0.8, 4);
    }
  });
  it('lets the page breathe while it is filled', () => expect(pauses).toBeGreaterThan(0));
  it('ends right in front of what was tapped, on the side you come from', () => {
    const n = nav.nearest(0, -30, 4, [0, -20])!;
    expect(n[1]).toBeGreaterThan(-30);
    expect(n[1]).toBeLessThan(-28.4);
    const m = nav.nearest(0, -30, 4, [0, -40])!;
    expect(m[1]).toBeLessThan(-30);
    expect(m[1]).toBeGreaterThan(-31.6);
  });
  it('goes around things that stand there for the moment, and forgets them again', () => {
    const from: P2 = [10, -10],
      to: P2 = [10, -20],
      straight = nav.path(from, to)!,
      around = nav.path(from, to, [[10.2, -15, 0.8]])!;
    expect(Math.max(...straight.map((q) => Math.abs(q[0] - 10)))).toBeLessThan(0.8);
    expect(Math.max(...around.map((q) => Math.abs(q[0] - 10.2)))).toBeGreaterThan(1);
    expect(nav.isFree(10.2, -15)).toBe(true);
  });
  it('leads to the outside of a house that is hollow but shut, instead of searching everywhere for a way in', () => {
    expect(nav.isFree(30, -80)).toBe(false);
    const p = nav.path([30, -70], [30, -80])!;
    expect(p).toBeDefined();
    expect(p[p.length - 1][1]).toBeGreaterThan(-78);
    expect(p[p.length - 1][1]).toBeLessThan(-76);
  });
  it('walks around a wall', () => {
    expect(nav.isFree(0, -30)).toBe(false);
    const p = nav.path([0, -27], [0, -33])!;
    expect(p).toBeDefined();
    expect(Math.max(...p.map((q) => Math.abs(q[0])))).toBeGreaterThan(6);
  });
});
