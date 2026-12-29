import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { describe, expect, it } from 'vitest';
import { partsOf } from '../src/core/parts';
import { uprights } from '../src/museum/Wires';
import { without } from '../src/world/cut';
import { Footprints, pawField } from '../src/world/Effects';
import { lots } from '../src/world/Materials';
import { crate, mailbox, mound, nudge } from '../src/world/Props';
import { Terrain } from '../src/world/Terrain';
import { LOAD_Y, rails, rollEngine, ROUND, wagon, WHEEL } from '../src/world/Wagon';

const UP = new THREE.Vector3(0, 1, 0),
  box = (g: THREE.BufferGeometry): THREE.Box3 => {
    g.computeBoundingBox();
    return g.boundingBox!;
  },
  triangles = (g: THREE.BufferGeometry): number => (g.index?.count ?? g.getAttribute('position').count) / 3;

describe('a paw print', () => {
  const N = 64,
    f = pawField(N),
    at = (x: number, y: number): number[] => {
      const o = (Math.round((y + 1) * 0.5 * (N - 1)) * N + Math.round((x + 1) * 0.5 * (N - 1))) * 4;
      return [...f.slice(o, o + 3)];
    };
  it('ends in untouched snow before the square it is drawn on does', () => {
    for (let i = 0; i < N; i++)
      for (const o of [i, i * N, i * N + N - 1, (N - 1) * N + i]) {
        expect(f[o * 4]).toBe(0);
        expect(Math.abs(f[o * 4 + 1] - 127.5)).toBeLessThan(2);
        expect(Math.abs(f[o * 4 + 2] - 127.5)).toBeLessThan(2);
      }
  });
  it('is deepest under the pad and the toes, and its walls lean outwards', () => {
    const between = at(0, 0.08)[0];
    for (const [x, y] of [
      [0, -0.17],
      [-0.14, 0.31],
      [0.34, 0.1],
    ])
      expect(at(x, y)[0]).toBeGreaterThan(between + 20);
    expect(at(0.5, 0)[1]).toBeGreaterThan(150); // rises to the right on the right side
    expect(at(-0.5, 0)[1]).toBeLessThan(105);
    expect(at(0, 0.56)[2]).toBeGreaterThan(150);
  });
});

describe('the track in the snow', () => {
  const count = (p: Footprints): number => {
    const b = p.mesh.geometry.getAttribute('b');
    let n = 0;
    for (let i = 0; i < b.count; i++) if (b.getX(i) > -1) n++;
    return n;
  };
  it('treads the print of a forepaw deeper where the hind paw follows into it', () => {
    const p = new Footprints(16);
    p.add(1, 0, 2, 0, UP, 0.17, 1, 10);
    p.add(1.02, 0, 2.03, 0, UP, 0.17, 1, 10.3);
    expect(count(p)).toBe(1);
    expect(p.mesh.geometry.getAttribute('b').getY(0)).toBeGreaterThan(1);
  });
  it('keeps the four prints of a gallop apart, and those of another day', () => {
    const p = new Footprints(16);
    for (const [x, z] of [
      [0, 0],
      [0.13, 0.12],
      [0.01, 0.5],
      [0.12, 0.62],
    ])
      p.add(x, 0, z, 0, UP, 0.17, 1, 5);
    p.add(0, 0, 0, 0, UP, 0.17, 1, 20);
    expect(count(p)).toBe(5);
  });
});

describe('the ground under it', () => {
  it('knows the slope of the very triangle that is drawn', () => {
    const nx = 40,
      nz = 40,
      h = Float32Array.from({ length: nx * nz }, (_, i) => Math.sin(i * 1.7) * 0.4 + Math.cos(i * 0.31) * 0.3),
      t = Object.assign(Object.create(Terrain.prototype), { nx, nz, step: 0.8, h }) as Terrain;
    for (let i = 0; i < 60; i++) {
      const x = -84 + 1 + i * 0.47,
        z = -108 + 2.03 + ((i * 7) % 29) * 0.9,
        n = t.facet(x, z),
        e = 1e-3,
        dx = new THREE.Vector3(e, t.height(x + e, z) - t.height(x, z), 0).normalize(),
        dz = new THREE.Vector3(0, t.height(x, z + e) - t.height(x, z), e).normalize();
      expect(n.length()).toBeCloseTo(1, 5);
      expect(Math.abs(n.dot(dx))).toBeLessThan(0.02);
      expect(Math.abs(n.dot(dz))).toBeLessThan(0.02);
    }
  });
});

describe('the toy train', () => {
  it('keeps the size its collision boxes were measured for', () => {
    for (const fine of [true, false]) {
      const b = box(wagon('red', fine));
      expect(Math.max(b.max.x, -b.min.x)).toBeLessThan(0.465);
      expect(b.max.y).toBeLessThan(0.91);
      expect(Math.max(b.max.z, -b.min.z)).toBeLessThan(0.875); // buffers and half a chain
      expect(LOAD_Y).toBeLessThan(b.max.y);
    }
  });
  it('stands with its wheels on the rails', () => {
    const top = 0.13 - 0.12 + box(rails(5.6)).max.y; // rails lie at 0.13, the cars at 0.12 above the square
    expect(Math.abs(WHEEL.y - WHEEL.r - top)).toBeLessThan(0.005);
    expect(Math.abs(WHEEL.x - 0.32)).toBeLessThan(0.02);
  });
  it('is one mesh per car, light on phones, and only its wheels roll', () => {
    expect(triangles(wagon('green', true))).toBeLessThan(11000);
    expect(triangles(wagon('green', false))).toBeLessThan(3400);
    const g = wagon('green', false),
      axle = g.getAttribute('axle'),
      p = g.getAttribute('position');
    let still = 0;
    for (let i = 0; i < p.count; i++)
      if (!axle.getZ(i)) still++;
      else expect(Math.hypot(p.getY(i) - axle.getX(i), p.getZ(i) - axle.getY(i))).toBeLessThan(0.2);
    expect(still).toBeGreaterThan(p.count * 0.2);
  });
});

describe('the engine', () => {
  it('finds its wheelsets by their shape and rolls each at the pace of its size', () => {
    // two wheels and the shaft between them, turned from one piece like those of the model
    const axle = (r: number, x: number): THREE.BufferGeometry =>
        new THREE.LatheGeometry(
          [[0, -0.31], [r, -0.31], [r, -0.26], [0.02, -0.26], [0.02, 0.26], [r, 0.26], [r, 0.31], [0, 0.31]].map(([a, b]) => new THREE.Vector2(a, b)), // prettier-ignore
          40,
        )
          .rotateX(Math.PI / 2)
          .translate(x, r, 0),
      g = mergeGeometries([new THREE.BoxGeometry(2, 0.5, 0.5).translate(0, 0.8, 0), axle(0.2, 0.6), axle(0.135, -0.8)]),
      m = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
    m.updateMatrixWorld(true);
    expect(rollEngine(m, m.material, { value: 0 })).toBe(2);
    const a = g.getAttribute('axle'),
      speeds = new Set<number>();
    for (let i = 0; i < a.count; i++) if (a.getZ(i)) speeds.add(+a.getZ(i).toFixed(3));
    expect([...speeds].sort()).toEqual([0.925, 1.375]);
    for (const s of speeds) expect(Math.abs(s * ROUND - Math.round(s * ROUND))).toBeLessThan(1e-3); // no jerk when the angle starts anew
    for (let i = 0; i < 24; i++) expect(a.getZ(i)).toBe(0); // the body stays as it is
  });
});

describe('the lit windows', () => {
  it('draw one lot for the whole pane, and none for the round ones', () => {
    const pane = (w: number, h: number, x: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, 0.02).translate(x, 0, 0),
      g = mergeGeometries([pane(0.72, 1, -1), pane(0.6, 0.6, 0), pane(0.72, 1, 1), pane(0.88, 1.18, 3)]);
    lots(g);
    const c = g.getAttribute('color'),
      of = (i: number): number[] => [...new Set(Array.from({ length: 24 }, (_, k) => c.getZ(i * 24 + k)))];
    for (let i = 0; i < 4; i++) expect(of(i)).toHaveLength(1);
    expect(of(1)[0]).toBe(0);
    expect(new Set([0, 2, 3].map((i) => of(i)[0])).size).toBe(3);
    for (const i of [0, 2, 3]) expect(of(i)[0]).toBeGreaterThan(0.01);
  });
});

describe('cutting and mending models', () => {
  it('takes a mesh apart where nothing holds it together', () => {
    const g = mergeGeometries([
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.BoxGeometry(1, 1, 1).translate(3, 0, 0),
        new THREE.SphereGeometry(0.3, 8, 6),
      ]),
      parts = partsOf(g, new THREE.Matrix4());
    expect(parts).toHaveLength(3);
    expect(parts.reduce((s, p) => s + p.tris.length, 0)).toBe(triangles(g));
  });
  it('finds upright wires among other things', () => {
    const g = mergeGeometries([
        new THREE.BoxGeometry(4, 0.03, 0.03).translate(0, 3, 0),
        new THREE.CylinderGeometry(0.0022, 0.0022, 2, 5).translate(1, 2, -3),
        new THREE.CylinderGeometry(0.05, 0.05, 0.4, 8).translate(-1, 2, 0),
      ]),
      found = uprights(g, new THREE.Matrix4());
    expect(found).toHaveLength(1);
    expect(found[0].box.min.y).toBeCloseTo(1, 4);
    expect(found[0].box.max.y).toBeCloseTo(3, 4);
    expect(found[0].tris).toHaveLength(20);
  });
  it('drops every triangle that touches the region and nothing else', () => {
    const g = new THREE.PlaneGeometry(4, 1, 4, 1),
      left = without(g, (p) => p.x < -1.5);
    expect(triangles(left)).toBe(6);
    expect(triangles(g)).toBe(8);
  });
  it('moves corners beyond the range of packed numbers', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Int16Array([0, 0, 0, 32767, 0, 0, 0, 32767, 0]), 3, true));
    const m = new THREE.Mesh(g);
    m.scale.setScalar(2);
    m.updateMatrixWorld(true);
    nudge(m, (p) => {
      if (p.y > 1.9) p.y = 2.1;
    });
    expect(g.getAttribute('position').getY(2) * 2).toBeCloseTo(2.1, 4);
    expect(g.getAttribute('position').getX(1) * 2).toBeCloseTo(2, 4);
  });
  it('puts the small things on the ground', () => {
    const c = crate(0.36, 0.25, 0.27);
    expect(box(c.plank).min.y).toBeGreaterThan(-0.002);
    expect(box(c.plank).max.y).toBeLessThan(0.29);
    const m = box(mound(0.36, 0.11, 4));
    expect(m.max.y).toBeCloseTo(0.11, 2);
    expect(m.min.y).toBeLessThan(0); // it runs into the snow, not onto it
    expect(m.max.x).toBeLessThan(0.45);
  });
  it('builds a letter box no heavier than the model it stands in for', () => {
    const b = mailbox();
    let n = 0;
    b.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) n += triangles(m.geometry);
    });
    expect(n).toBeLessThan(1100);
    const size = new THREE.Box3().setFromObject(b);
    expect(size.max.y).toBeLessThan(1.5);
    expect(size.min.y).toBeLessThan(0);
    expect(Math.max(size.max.x, -size.min.x)).toBeLessThan(0.2);
  });
});
