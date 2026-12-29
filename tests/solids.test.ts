import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Physics, type Probe } from '../src/world/Physics';
import { Solids } from '../src/world/Solids';

/** Head, chest and rump of a cat that looks along `yaw`. */
const cat = (yaw: number): Probe[] =>
  (
    [
      [0.4, 0.48, 0.2],
      [0.22, 0.43, 0.16],
      [-0.18, 0.47, 0.2],
    ] as const
  ).map(([z, y, r]) => ({ x: Math.sin(yaw) * z, y, z: Math.cos(yaw) * z, r }));

describe('nothing passes through anything', () => {
  let ph: Physics;
  beforeAll(async () => {
    ph = await Physics.create();
    ph.box(0, -0.5, 0, 40, 0.5, 40, 0, 0, 0, true); // floor
    ph.box(0, 1, 3, 4, 1, 0.1); // wall, its face at z = 2.9
    ph.box(-6, 0.1, 0, 0.5, 0.1, 0.5); // something low to step over
    ph.commit();
  });
  const walk = (x: number, z: number, yaw: number, dx: number, dz: number, n: number): { x: number; z: number } => {
    ph.teleport(x, 0.03, z);
    let p = { x, z };
    for (let i = 0; i < n; i++) {
      ph.slide(dx, -0.02, dz);
      p = ph.fit(cat(yaw));
    }
    return p;
  };
  it('stops with the nose at the wall, not in it', () => {
    const p = walk(0, 1, 0, 0, 0.05, 90);
    expect(p.z + 0.6).toBeLessThan(2.92);
    expect(p.z + 0.6).toBeGreaterThan(2.8);
  });
  it('never trips over flat ground, whatever the pace', () => {
    for (const v of [0.6, 1.35, 2.9, 5.6]) {
      ph.teleport(-15, 0.02, -20);
      for (let i = 0, a = 1.2; i < 300; i++, a += 0.03) {
        const r = ph.slide((Math.sin(a) * v) / 60, -0.03, (Math.cos(a) * v) / 60);
        expect(r.blocked).toBeLessThan(0.05);
        expect(r.grounded).toBe(true);
        expect(r.y).toBeGreaterThan(0.015);
        expect(r.y).toBeLessThan(0.03);
      }
    }
  });
  it('slides along a wall it meets at an angle', () => {
    const p = walk(-2, 1.6, 0.9, 0.04, 0.03, 80);
    expect(p.x).toBeGreaterThan(0.6);
    expect(p.z + Math.cos(0.9) * 0.4 + 0.2).toBeLessThan(2.92);
  });
  it('gives way when it turns on the spot next to a wall', () => {
    ph.teleport(0, 0.03, 2.6);
    let p = { x: 0, z: 2.6 };
    for (let a = Math.PI / 2; a > 0; a -= 0.08) {
      ph.slide(0, -0.02, 0);
      p = ph.fit(cat(a));
    }
    expect(p.z + 0.6).toBeLessThan(2.95);
  });
  it('is not pushed around by things below its chin', () => {
    const p = walk(-6, -1.6, 0, 0, 0.03, 40);
    expect(p.z).toBeGreaterThan(-0.8);
  });
  it('is stopped by something that moves, and lets it go again', () => {
    const o = new THREE.Object3D(),
      s = new Solids(ph);
    o.position.set(10, 0, 0);
    s.add(o, { half: [0.5, 0.7, 1.2], centre: [0, 0.7, 0] });
    s.sync();
    ph.commit();
    let p = walk(10, -4, 0, 0, 0.05, 120);
    expect(p.z + 0.6).toBeLessThan(-1.15);
    o.position.x = 20;
    s.sync();
    ph.commit();
    p = walk(10, -4, 0, 0, 0.05, 120);
    expect(p.z).toBeGreaterThan(1);
  });
  it('climbs two doorsteps up to a closed door, and stops there', () => {
    ph.box(-20, 0.09, 12.4, 0.9, 0.09, 0.4, 0, 0, 0, true);
    ph.box(-20, 0.18, 12.8, 0.8, 0.18, 0.41, 0, 0, 0, true);
    ph.box(-20, 1.2, 13.3, 1, 1.2, 0.1); // the door, its face at z = 13.2
    ph.commit();
    ph.teleport(-20, 0.03, 10);
    let p = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 140; i++) {
      ph.slide(0, -0.03, 0.03);
      p = ph.fit(cat(0));
    }
    expect(p.y).toBeGreaterThan(0.34);
    expect(p.y).toBeLessThan(0.42);
    expect(p.z + 0.6).toBeLessThan(13.22);
    expect(p.z + 0.6).toBeGreaterThan(13.1);
  });
  it('does not climb what is higher than a step, however it pushes', () => {
    ph.box(-20, 0.2, -12, 1, 0.2, 0.5);
    ph.commit();
    ph.teleport(-20, 0.03, -14);
    let top = 0;
    for (let i = 0; i < 160; i++) {
      ph.slide(0.002, -0.03, 0.05);
      top = Math.max(top, ph.fit(cat(0.04)).y);
    }
    expect(top).toBeLessThan(0.04);
  });
  it('sees a wall coming, and nothing where there is none', () => {
    expect(ph.ahead(0, 0.48, 1.5, 0.2, 0, 1, 3)).toBeCloseTo(1.2, 1);
    expect(ph.n.z).toBeCloseTo(-1, 3);
    expect(ph.ahead(0, 0.48, 1.5, 0.2, 0, -1, 1)).toBe(1);
  });
  it('keeps the chin off a railing it comes down on', () => {
    ph.box(20, 0.5, 0, 0.05, 0.5, 2);
    ph.commit();
    ph.teleport(19.5, 0.75, 0); // the head hangs over the rail, the feet beside it
    let p = { x: 0, y: 0 };
    for (let i = 0; i < 60; i++) {
      ph.slide(0, -0.05, 0);
      p = ph.fit(cat(Math.PI / 2));
    }
    expect(p.y).toBeLessThan(0.05);
    expect(p.x + 0.6).toBeLessThan(19.97);
  });
  it('finds a place in a corner without trembling', () => {
    ph.box(30, 1, 3, 3, 1, 0.1);
    ph.box(33, 1, 0, 0.1, 1, 3);
    ph.commit();
    ph.teleport(31, 0.03, 1);
    const seen: number[] = [];
    for (let i = 0; i < 90; i++) {
      ph.slide(0.05, -0.02, 0.05);
      const p = ph.fit(cat(Math.PI / 4));
      if (i > 60) seen.push(p.x, p.z);
    }
    const h = Math.SQRT1_2 * 0.4 + 0.2;
    for (let i = 0; i < seen.length; i += 2) {
      expect(seen[i] + h).toBeLessThan(32.92);
      expect(seen[i + 1] + h).toBeLessThan(2.92);
      expect(Math.abs(seen[i] - seen[0]) + Math.abs(seen[i + 1] - seen[1])).toBeLessThan(0.004);
    }
  });
  it('says so when there is no room to turn', () => {
    ph.box(40, 1, 0.38, 3, 1, 0.1);
    ph.box(40, 1, -0.38, 3, 1, 0.1);
    ph.commit();
    ph.teleport(40, 0.03, 0);
    expect(ph.fit(cat(Math.PI / 2)).left).toBeLessThan(0.001);
    expect(ph.fit(cat(0)).left).toBeGreaterThan(0.02);
  });
  it('takes a rider along, turning with it, paws planted', () => {
    const o = new THREE.Object3D(),
      s = new Solids(ph);
    s.add(o, { half: [0.45, 0.45, 0.8], centre: [0, 0.45, 0], ride: true });
    const put = (a: number): void => {
      o.position.set(50 + Math.cos(a) * 5.6, 0.1, Math.sin(a) * 5.6);
      o.rotation.y = -a;
    };
    put(0);
    s.sync();
    const p = new THREE.Vector3(55.7, 1.02, 0.2),
      l0 = p.clone().sub(o.position);
    let yaw = 0;
    ph.teleport(p.x, p.y, p.z);
    for (let i = 1; i <= 240; i++) {
      put(i * 0.0034);
      const t = s.carry(p);
      expect(t).toBeDefined();
      yaw += t!;
      ph.teleport(p.x, p.y, p.z);
      s.sync();
      const r = ph.slide(0, -0.02, 0);
      expect(r.grounded).toBe(true);
      p.set(r.x, r.y, r.z);
    }
    const l = p
      .clone()
      .sub(o.position)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), 240 * 0.0034);
    expect(Math.hypot(l.x - l0.x, l.z - l0.z)).toBeLessThan(0.01);
    expect(yaw).toBeCloseTo(-240 * 0.0034, 3);
    // somebody on the ground beside it is not taken along
    expect(s.carry(new THREE.Vector3(o.position.x + 0.3, 0, o.position.z))).toBeUndefined();
  });
  it('covers long things with circles from end to end', () => {
    const o = new THREE.Object3D(),
      s = new Solids(ph);
    o.position.set(3, 0, 4);
    o.rotation.y = 0.7;
    s.add(o, { half: [0.4, 0.7, 1.5], centre: [0, 0.7, 0], tag: 'train' });
    s.sync();
    const c = s.spots('train deer');
    expect(s.spots('deer')).toHaveLength(0);
    for (const k of [-1.1, 0, 1.1]) {
      const x = 3 + Math.sin(0.7) * k,
        z = 4 + Math.cos(0.7) * k;
      expect(Math.min(...c.map((q) => Math.hypot(q[0] - x, q[1] - z)))).toBeLessThan(0.3);
    }
  });
  it('knows how close something is', () => {
    const o = new THREE.Object3D(),
      s = new Solids(ph);
    o.rotation.y = Math.PI / 2;
    s.add(o, { half: [0.4, 0.5, 1], centre: [0, 0.5, 0] });
    s.sync();
    expect(s.distance(2, 0)).toBeCloseTo(1, 3);
    expect(s.distance(0, 1.4)).toBeCloseTo(1, 3);
    expect(s.distance(0, 0)).toBeLessThan(0);
    expect(s.distance(0, 0, o)).toBe(1e9);
  });
});
