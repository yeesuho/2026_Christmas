import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { CatModel } from '../src/cat/CatModel';
import { applyCoat, coatFill, coatUniforms, type CoatName } from '../src/cat/Coats';
import { CONFIG } from '../src/config';
import { glb } from './glb';

const load = (name: string): Promise<GLTF> => glb(`public/models/${name}.glb`);
const skinned = (o: THREE.Object3D): THREE.SkinnedMesh => {
  let r!: THREE.SkinnedMesh;
  o.traverse((c) => {
    if ((c as THREE.SkinnedMesh).isSkinnedMesh) r ??= c as THREE.SkinnedMesh;
  });
  return r;
};
let hi: GLTF, lo: GLTF;
const make = (shells: number, coat: CoatName = 'ginger'): CatModel => {
  const m = new CatModel(clone(hi.scene), lo.scene, new THREE.Texture(), shells);
  m.setCoat(coat);
  return m;
};
const fur = (m: CatModel): THREE.SkinnedMesh<THREE.InstancedBufferGeometry> =>
  m.root.getObjectByName('fur') as THREE.SkinnedMesh<THREE.InstancedBufferGeometry>;
beforeAll(async () => {
  [hi, lo] = await Promise.all([load('cat'), load('cat_lo')]);
});

describe('cat meshes', () => {
  it('lets the fur hang on the skeleton of the body: both files list the same joints in the same rest pose', () => {
    const a = skinned(hi.scene).skeleton,
      b = skinned(lo.scene).skeleton;
    expect(b.bones.map((x) => x.name)).toEqual(a.bones.map((x) => x.name));
    a.boneInverses.forEach((m, i) => m.elements.forEach((v, k) => expect(b.boneInverses[i].elements[k]).toBeCloseTo(v, 4)));
  });
  it('shares buffers between cats instead of copying them', () => {
    const a = make(14),
      b = make(5, 'silver');
    expect(b.body.geometry).toBe(a.body.geometry);
    for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'aLid'])
      expect(fur(b).geometry.getAttribute(k)).toBe(fur(a).geometry.getAttribute(k));
    expect(fur(a).skeleton).toBe(a.body.skeleton);
    expect(b.clips).toBe(a.clips);
  });
  it('keeps the fur on the skin when the cat curls up: elbows and knees must not come out bald', () => {
    const m = make(5),
      f = fur(m),
      g = m.body.geometry,
      P = g.getAttribute('position'),
      Q = f.geometry.getAttribute('position'),
      v = new THREE.Vector3(),
      w = new THREE.Vector3();
    m.snap('Sleep', 0.5);
    m.root.updateMatrixWorld(true);
    m.body.skeleton.update();
    let off = 0;
    for (let i = 0; i < Q.count; i++) {
      let near = 0,
        best = Infinity;
      for (let j = 0; j < P.count; j++) {
        const d = (P.getX(j) - Q.getX(i)) ** 2 + (P.getY(j) - Q.getY(i)) ** 2 + (P.getZ(j) - Q.getZ(i)) ** 2;
        if (d < best) {
          best = d;
          near = j;
        }
      }
      f.applyBoneTransform(i, v.fromBufferAttribute(Q, i));
      m.body.applyBoneTransform(near, w.fromBufferAttribute(P, near));
      if (v.distanceTo(w) - Math.sqrt(best) > 0.006) off++;
    }
    expect(off / Q.count).toBeLessThan(0.04);
  });
  it('leaves the loaded model alone, so later copies start clean', () => {
    make(9);
    let n = 0;
    hi.scene.traverse((o) => (n += (o as THREE.Mesh).isMesh ? 1 : 0));
    expect(n).toBe(1);
  });
});

describe('closed eyes', () => {
  it('bridge the socket: the sheet lies before the ball, joins the face without a step and is the same for skin and fur', () => {
    make(5);
    const at = (g: THREE.BufferGeometry): { R: number; s: number; x: number; y: number; z: number; push: number; n: number }[] => {
      const p = g.getAttribute('position'),
        l = g.getAttribute('aLid');
      return Array.from({ length: p.count }, (_, i) => ({
        R: p.getZ(i) > 0.42 ? Math.hypot(Math.abs(p.getX(i) - 0.0078) - 0.0733, p.getY(i) - 0.4585) / 0.0385 : 9,
        s: Math.sign(p.getX(i)),
        x: p.getX(i),
        y: p.getY(i),
        z: p.getZ(i),
        push: l.getW(i),
        n: Math.hypot(l.getX(i), l.getY(i), l.getZ(i)),
      }));
    };
    const H = at(skinned(hi.scene).geometry),
      L = at(skinned(lo.scene).geometry);
    for (const v of [...H, ...L]) {
      expect(v.n).toBeCloseTo(1, 3);
      expect(v.push).toBeGreaterThanOrEqual(0);
      if (v.R > 1.45) expect(v.push).toBe(0);
      else expect(v.push).toBeLessThan(0.03);
    }
    expect(H.filter((v) => v.push > 0.005).length).toBeGreaterThan(100);
    const front = H.filter((v) => v.R < 2);
    for (const v of L.filter((q) => q.R < 0.8)) {
      const c = front.reduce((a, b) => (Math.hypot(b.x - v.x, b.y - v.y) < Math.hypot(a.x - v.x, a.y - v.y) ? b : a));
      // the nearest vertices are up to a centimetre apart on a slope, so this cannot be zero
      expect(Math.abs(c.z + c.push - v.z - v.push)).toBeLessThan(0.008);
    }
  });
  it('shut in a yawn and open again after it', () => {
    const m = make(5);
    m.yawn = 1;
    m.update(1 / 60, { time: 0 });
    expect(m.u.uBlink.value).toBe(1);
    m.yawn = 0;
    m.update(1 / 60, { time: 0 });
    expect(m.u.uBlink.value).toBeLessThan(0.2);
  });
});

describe('coats', () => {
  const friends: CoatName[] = ['silver', 'snow', 'blue', 'ivory'];
  const lum = (c: THREE.Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  it('give every village cat a colour of its own, none of them ginger or close to black', () => {
    const seen = friends.map((f) => {
      const u = coatUniforms();
      u.uTint = { value: new THREE.Color() };
      applyCoat(u, f);
      expect(u.uCoat.value).toBe(1);
      const b = u.uBase.value as THREE.Color;
      // ginger has five times as much red as blue
      expect(b.r / b.b, f).toBeLessThan(1.4);
      expect(lum(b), f).toBeGreaterThan(0.2);
      expect(lum(u.uPale.value), f).toBeGreaterThan(lum(b) * 0.99);
      expect(Math.min(...coatFill(f)), f).toBeGreaterThan(0.05);
      return b;
    });
    for (let i = 0; i < 4; i++)
      for (let k = 0; k < i; k++)
        expect(
          Math.hypot(seen[i].r - seen[k].r, seen[i].g - seen[k].g, seen[i].b - seen[k].b),
          `${friends[i]}/${friends[k]}`,
        ).toBeGreaterThan(0.12);
  });
  it('are all met in the village', () => {
    const src = readFileSync('src/world/World.ts', 'utf8');
    for (const f of friends) expect(src).toContain(`'${f}'`);
  });
  it('can be put on and taken off', () => {
    const m = make(5, 'blue');
    expect(m.u.uCoat.value).toBe(1);
    m.setCoat('ginger');
    expect(m.u.uCoat.value).toBe(0);
  });
});

describe('level of detail', () => {
  for (const [q, s] of Object.entries(CONFIG.quality))
    it(`${q}: layers thin out steadily and never exceed the budget`, () => {
      const m = make(s.shells, 'snow'),
        g = fur(m).geometry;
      let last = Infinity;
      for (let d = 0.4; d < 24; d *= 1.15) {
        m.lod(d);
        const k = m.u.uLayers.value as number;
        expect(k).toBeLessThanOrEqual(last);
        expect(g.instanceCount).toBe(Math.ceil(k));
        expect(g.instanceCount).toBeLessThanOrEqual(s.shells);
        expect(k).toBeGreaterThanOrEqual(3);
        last = k;
      }
      m.lod(1);
      expect(g.instanceCount).toBe(s.shells);
    });
  it('draws far cats with the light body and near ones with the detailed one', () => {
    const m = make(9, 'silver');
    m.lod(15);
    expect(m.body.geometry).toBe(skinned(lo.scene).geometry);
    m.lod(2);
    expect(m.body.geometry).toBe(skinned(hi.scene).geometry);
  });
});

describe('first person', () => {
  it('names the joints that disappear', () => {
    const m = make(5),
      b = m.body.skeleton.bones,
      h = m.u.uHead.value as THREE.Vector4;
    expect([h.x, h.y, h.z, h.w].map((i) => b[i].name)).toEqual(['head', 'earL', 'earR', 'neck']);
    m.setFirst(true);
    expect([m.u.uFirst.value, m.whiskers.visible]).toEqual([1, false]);
    m.setFirst(false);
    expect([m.u.uFirst.value, m.whiskers.visible]).toEqual([0, true]);
  });
});

describe('unseen cats', () => {
  it('keep their state without moving a bone, and are in pose again the moment they are looked at', () => {
    const m = make(5, 'ivory'),
      head = m.bones.head;
    m.snap('Sit');
    m.root.visible = false;
    m.setBase('Idle');
    const q = head.quaternion.clone();
    for (let i = 0; i < 90; i++) m.update(1 / 60, { time: i / 60 });
    expect(head.quaternion.equals(q)).toBe(true);
    m.root.visible = true;
    m.lod(5);
    expect(head.quaternion.angleTo(q)).toBeGreaterThan(0.05);
  });
});
