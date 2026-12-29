import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { BEAT, CUSHION, HOME, stage } from '../src/cat/Awaken';
import { gaits, stride } from '../src/cat/Bearing';
import { buildCatClips, type CatClip, type ClipInfo } from '../src/cat/CatClips';
import type { CatController } from '../src/cat/CatController';
import type { CatModel } from '../src/cat/CatModel';
import { CatMotion } from '../src/cat/CatMotion';
import { Friend } from '../src/cat/Friend';
import { Pack, Wake } from '../src/cat/Pack';
import { CONFIG } from '../src/config';
import { Rig } from '../src/core/Rig';
import { Probe } from '../src/dev/catprobe';
import type { World } from '../src/world/World';
import { glb } from './glb';

/** How the cat moves, measured on its real mesh: poses that hold up, paws that do not slide, an awakening without a jerk. */
let pattern: THREE.Object3D, clips: Record<CatClip, ClipInfo>;
beforeAll(async () => {
  pattern = (await glb('public/models/cat_lo.glb')).scene;
  clips = buildCatClips(new Rig(clone(pattern)));
}, 30000);
const body = (): { hi: THREE.Object3D; root: THREE.Group; m: CatMotion } => {
  const hi = clone(pattern),
    root = new THREE.Group();
  root.add(hi);
  return { hi, root, m: new CatMotion(hi, root, clips) };
};
const angle = (a: THREE.Quaternion, b: THREE.Quaternion): number => (2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * 180) / Math.PI;
const LYING: CatClip[] = ['Sleep', 'Loaf', 'CurlUp', 'Uncurl', 'LieDown', 'WakeUp', 'Settle', 'RiseUp'];
const TUMBLE: CatClip[] = ['Roll'];

describe('poses', () => {
  it('keep the volume of the body, turn no skin inside out and put no paw into the floor or into another leg', () => {
    const hi = clone(pattern),
      mixer = new THREE.AnimationMixer(hi);
    let mesh!: THREE.SkinnedMesh;
    hi.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh;
    });
    hi.updateMatrixWorld(true);
    const probe = new Probe(mesh, hi);
    for (const n of Object.keys(clips) as CatClip[]) {
      if (n === 'Awaken') continue; // plays on a stage of its own, see below
      const a = mixer.clipAction(clips[n].clip),
        d = clips[n].clip.duration,
        frames = LYING.includes(n) ? 5 : 2;
      a.play();
      for (let i = 0; i < frames; i++) {
        a.time = ((i + 0.5) / frames) * d;
        mixer.update(0);
        probe.skin();
        const r = probe.measure(),
          at = `${n} at ${a.time.toFixed(2)} s`;
        expect(r.volume, `${at}: volume`).toBeGreaterThan(0.86);
        expect(r.flipped, `${at}: skin inside out`).toBeLessThan(0.0025);
        expect(r.floor, `${at}: under the floor`).toBeGreaterThan(-0.03);
        expect(r.crossed, `${at}: legs through each other`).toBeLessThan(0.05);
        expect(r.buried.head, `${at}: head in the body`).toBeLessThan(0.1);
        if (!TUMBLE.includes(n)) for (const s of Object.values(r.sole)) expect(s, `${at}: sole`).toBeGreaterThan(-0.012);
      }
      a.stop();
    }
  }, 60000);
  it('are made of numbers, and loops end where they begin', () => {
    for (const [n, c] of Object.entries(clips))
      for (const v of [c.paws, ...c.clip.tracks.map((x) => x.values)]) expect(v.every(Number.isFinite), n).toBe(true);
    for (const [n, c] of Object.entries(clips))
      if (c.loop)
        for (const t of c.clip.tracks) {
          const s = t.getValueSize(),
            v = t.values,
            last = v.length - s;
          let e = 0;
          if (s === 4) e = angle(new THREE.Quaternion(...v.slice(0, 4)), new THREE.Quaternion(...v.slice(last)));
          else for (let i = 0; i < s; i++) e = Math.max(e, Math.abs(v[i] - v[last + i]) * 100);
          expect(e, `${n} ${t.name}`).toBeLessThan(0.05);
        }
  });
});

describe('paws', () => {
  /** Walks a cat along and returns how far its loaded paws slid, as a share of the way all paws made. */
  const slide = (speed: (t: number) => number, yaw: (t: number) => number, sec = 5, scale = 1): number => {
    const { hi, root, m } = body(),
      g = gaits(),
      dt = 1 / 60,
      paws = (m as unknown as { paws: { state: string; end: { bone: THREE.Object3D; rest: THREE.Quaternion } }[] }).paws,
      last = paws.map(() => ({ p: new THREE.Vector3(), s: '' }));
    root.scale.setScalar(scale);
    let slid = 0,
      way = 0;
    for (let t = 0; t < sec; t += dt) {
      const s = speed(t),
        y = yaw(t);
      root.position.x += Math.sin(y) * s * dt;
      root.position.z += Math.cos(y) * s * dt;
      root.rotation.y = y;
      m.update(dt, { time: t, speed: s > 0.12 ? s : undefined, blend: s > 0.12 ? stride(g, s / scale) : undefined });
      hi.updateWorldMatrix(true, true);
      paws.forEach((p, i) => {
        // the ball of the foot, on which the paw rolls
        const f = i < 2,
          at = new THREE.Vector3(0, f ? -0.062 : -0.087, f ? 0.075 : 0.097).multiplyScalar(scale);
        at.applyQuaternion(p.end.bone.getWorldQuaternion(new THREE.Quaternion()).multiply(p.end.rest.clone().invert()));
        at.add(p.end.bone.getWorldPosition(new THREE.Vector3()));
        const d = Math.hypot(at.x - last[i].p.x, at.z - last[i].p.z);
        if (t > 0.5) {
          way += d;
          if (p.state === 'down' && last[i].s === 'down') slid += d;
        }
        last[i] = { p: at, s: p.state };
      });
    }
    return slid / Math.max(way, 0.01);
  };
  it.each([
    ['walking', CONFIG.cat.walkSpeed],
    ['trotting', CONFIG.cat.trotSpeed],
    ['running', CONFIG.cat.runSpeed],
    ['between two gaits', 2.1],
  ])('do not slide while %s', (_n, v) =>
    expect(
      slide(
        () => v,
        () => 0,
      ),
    ).toBeLessThan(0.005),
  );
  it('do not slide in curves, on the spot, or under a smaller cat', () => {
    expect(
      slide(
        () => 2.9,
        (t) => t * 2,
      ),
    ).toBeLessThan(0.012);
    expect(
      slide(
        () => 0,
        (t) => t * 3,
      ),
    ).toBeLessThan(0.01);
    expect(
      slide(
        () => 2.9,
        () => 0,
        5,
        0.62,
      ),
    ).toBeLessThan(0.005);
  });
});

describe('awakening', () => {
  it('begins in the sleeping pose and ends standing where play takes over', () => {
    const { hi, root, m } = body(),
      pose = (): THREE.Quaternion[] => {
        hi.updateWorldMatrix(true, true);
        const o: THREE.Quaternion[] = [];
        hi.traverse((b) => {
          if ((b as THREE.Bone).isBone && !/^(tail|ear)/.test(b.name)) o.push(b.getWorldQuaternion(new THREE.Quaternion()));
        });
        return o;
      },
      off = (a: THREE.Quaternion[], b: THREE.Quaternion[]): number => Math.max(...a.map((q, i) => angle(q, b[i])));
    m.snap('Sleep');
    const asleep = pose();
    m.snap('Awaken', 0);
    expect(off(asleep, pose())).toBeLessThan(3);
    m.snap('Idle');
    const idle = pose();
    m.snap('Awaken', BEAT.end - 1e-3);
    expect(off(idle, pose())).toBeLessThan(4);
    expect(stage(0)).toEqual(expect.objectContaining({ x: CUSHION.x, y: CUSHION.y, z: CUSHION.z, yaw: CUSHION.yaw }));
    const g = stage(BEAT.end);
    for (const k of ['x', 'y', 'z', 'yaw'] as const) expect(g[k]).toBeCloseTo(HOME[k], 4);
    expect(root).toBeDefined();
  });
  it('is one movement: no bone and no point of the way changes its speed abruptly', () => {
    const { hi, root, m } = body(),
      bones: THREE.Object3D[] = [],
      dt = 1 / 60;
    hi.traverse((b) => {
      if ((b as THREE.Bone).isBone) bones.push(b);
    });
    let q0: THREE.Quaternion[] | undefined, w0: number[] | undefined, p0: THREE.Vector3 | undefined, v0: number | undefined;
    m.snap('Sleep');
    m.play('Awaken', { fade: 0.4, hold: true, rate: 0 });
    m.setBase('Idle');
    for (let t = 0; t <= BEAT.end; t += dt) {
      const g = stage(t);
      root.position.set(g.x, g.y, g.z);
      root.rotation.y = g.yaw;
      m.airborne = t > BEAT.leap - 0.05 && t < BEAT.touch;
      m.actions.get('Awaken')!.time = Math.min(t, BEAT.end - 1e-3);
      m.update(dt, { time: t });
      hi.updateWorldMatrix(true, true);
      const q = bones.map((b) => b.getWorldQuaternion(new THREE.Quaternion())),
        w = q0 && q.map((x, i) => angle(x, q0![i])),
        v = p0 && root.position.distanceTo(p0) / dt,
        at = `at ${t.toFixed(2)} s`;
      if (w) for (const [i, x] of w.entries()) expect(x, `${bones[i].name} ${at}`).toBeLessThan(24);
      if (w && w0) for (const [i, x] of w.entries()) expect(Math.abs(x - w0[i]), `${bones[i].name}, change ${at}`).toBeLessThan(17);
      // only the floor stops the cat faster than its own legs could
      if (v !== undefined && v0 !== undefined && Math.abs(t - BEAT.touch) > 0.12) expect(Math.abs(v - v0), `way ${at}`).toBeLessThan(0.45);
      q0 = q;
      w0 = w;
      p0 = root.position.clone();
      v0 = v;
    }
  });
});

describe('friends', () => {
  /** Flat ground; `wall` says where nobody can stand. */
  const land = (wall: (x: number, z: number) => boolean = () => false): World => {
    const up = (_x: number, _z: number, o: THREE.Vector3): THREE.Vector3 => o.set(0, 1, 0);
    return {
      terrain: { height: () => 0, normal: up, facet: up, maskAt: () => [0, 0, 0] },
      nav: { isFree: (x: number, z: number) => !wall(x, z), clear: () => true, path: () => undefined },
      physics: { floor: () => 0, blockedAt: (x: number, _y: number, z: number) => wall(x, z) },
      solids: { distance: () => 1e9 },
      trainHead: new THREE.Vector3(),
      prints: { add: () => undefined },
      inside: () => undefined,
      floorAt: () => 0,
      time: 0,
    } as unknown as World;
  };
  const friend = (i: number, x: number, z: number, field: World): Friend => {
    const { hi, root, m } = body(),
      model = {
        root,
        motion: m,
        bones: { head: hi.getObjectByName('head')! },
        eyesClosed: 0,
        get base() {
          return m.base;
        },
        get playing() {
          return m.playing;
        },
        get actions() {
          return m.actions;
        },
        setBase: m.setBase.bind(m),
        play: m.play.bind(m),
        stopShot: m.stopShot.bind(m),
        snap: m.snap.bind(m),
        twitchNow: () => undefined,
        update: m.update.bind(m),
      } as unknown as CatModel;
    return new Friend(i, model, new THREE.Vector3(x, 0, z), 0, field);
  };
  const ends = (o: { pos: THREE.Vector3; yaw: number }): THREE.Vector3[] =>
    [0.36, -0.14].map((k) => new THREE.Vector3(Math.sin(o.yaw) * k, 0, Math.cos(o.yaw) * k).add(o.pos));
  const gap = (a: { pos: THREE.Vector3; yaw: number }, b: { pos: THREE.Vector3; yaw: number }): number =>
    Math.min(...ends(a).flatMap((p) => ends(b).map((q) => p.distanceTo(q))));

  const dt = 1 / 60;
  /** A hero, the lens three metres behind him, and friends who have just met him. */
  const party = (field: World, at: [number, number][]) => {
    const all = at.map(([x, z], i) => friend(i, x, z, field)),
      pack = new Pack(field, all),
      cam = new THREE.PerspectiveCamera(46, 16 / 9),
      hero = {
        pos: new THREE.Vector3(),
        yaw: 0,
        speed: 0,
        grounded: true,
        idle: 0,
        asleep: false,
        resting: undefined as CatClip | undefined,
        model: { bones: { head: new THREE.Object3D() } },
      } as unknown as CatController;
    for (const f of all) {
      expect(f.meets(hero)).toBe(true);
      f.greet();
      pack.join(f);
    }
    /** One frame; `turn` is the way the lens looks when it is not behind him. */
    const go = (turn = hero.yaw): void => {
      const p = hero.pos;
      p.x += Math.sin(hero.yaw) * hero.speed * dt;
      p.z += Math.cos(hero.yaw) * hero.speed * dt;
      hero.model.bones.head.position.copy(p).y = 0.42;
      cam.position.set(p.x - Math.sin(turn) * 3, 1.4, p.z - Math.cos(turn) * 3);
      cam.lookAt(p.x, 0.5, p.z);
      cam.updateMatrixWorld();
      pack.update(dt, hero, false, cam, false);
    };
    return { all, pack, hero, go };
  };
  const FOUR: [number, number][] = [
    [-0.7, -0.6],
    [0.7, -0.95],
    [-0.7, -1.3],
    [0.5, -1.45],
  ];

  it('come along nose first, keep clear of each other and of you, and sit down when you rest', () => {
    const { all, hero, go } = party(land(), [
        [0.2, -1.4],
        [-0.9, -0.9],
        [0.9, -1.0],
      ]),
      was = all.map((f) => f.pos.clone());
    let apart = 9,
      drift = 0,
      turned = 0;
    for (let t = 0; t < 26; t += dt) {
      // stand, run in a wide curve, stop and rest
      hero.speed = t > 4 && t < 12 ? 4.4 : 0;
      hero.idle = t > 12 ? t - 12 : 0;
      hero.resting = t > 13 ? 'Sit' : undefined;
      if (hero.speed) hero.yaw += 0.55 * dt;
      const yaws = all.map((f) => f.yaw);
      go();
      all.forEach((f, i) => {
        turned = Math.max(turned, Math.abs(f.yaw - yaws[i]) / dt);
        const d = f.pos.clone().sub(was[i]),
          l = Math.hypot(d.x, d.z);
        if (f.speed > 1.5) drift = Math.max(drift, Math.abs(d.x * Math.cos(f.yaw) - d.z * Math.sin(f.yaw)) / l);
        was[i].copy(f.pos);
      });
      if (t > 5) {
        for (const f of all) apart = Math.min(apart, gap(f, hero));
        for (let i = 0; i < 3; i++) for (let j = 0; j < i; j++) apart = Math.min(apart, gap(all[i], all[j]));
      }
    }
    expect(apart).toBeGreaterThan(0.3);
    expect(drift).toBeLessThan(0.4);
    expect(turned).toBeLessThan(8);
    for (const f of all) {
      expect(f.pos.distanceTo(hero.pos)).toBeLessThan(4.5);
      expect(['Sit', 'Loaf']).toContain(f.m.base);
    }
  }, 30000);

  it('fan out to both sides in the open, and go one after the other between two walls', () => {
    const { all, hero, go } = party(
      land((x, z) => z > 20 && z < 40 && Math.abs(x) > 0.7),
      FOUR,
    );
    let left = 0,
      right = 0,
      ahead = -9,
      wide = 0;
    for (let t = 0; t < 24; t += dt) {
      hero.speed = t > 3 ? 2.9 : 0;
      go();
      if (Math.abs(hero.pos.z - 14) < 0.03) {
        left = all.filter((f) => f.pos.x > 0.45).length;
        right = all.filter((f) => f.pos.x < -0.45).length;
        ahead = Math.max(...all.map((f) => f.pos.z - hero.pos.z));
      }
      for (const f of all) if (f.pos.z > 20.5 && f.pos.z < 39.5) wide = Math.max(wide, Math.abs(f.pos.x));
    }
    expect([left, right]).toEqual([2, 2]);
    expect(ahead).toBeLessThan(0);
    expect(wide).toBeGreaterThan(0);
    expect(wide).toBeLessThan(0.75);
    for (const f of all) expect(f.pos.z).toBeGreaterThan(40);
  }, 30000);

  it('leave the view of you free, also when it is turned while everybody rests', () => {
    const { all, pack, hero, go } = party(land(), FOUR);
    for (let t = 0; t < 9; t += dt) {
      hero.speed = t > 2 && t < 4 ? 2.9 : 0;
      go();
    }
    hero.resting = 'Sit';
    for (const turn of [0, 1.2, 2.4, 3.6, 4.8]) {
      for (let t = 0; t < 6; t += dt) go(turn);
      for (const f of all) expect(Math.abs(pack.hides(f.pos.x, f.pos.z, hero)), `friend ${f.i}, view at ${turn}`).toBeLessThan(0.3);
    }
  }, 30000);

  it('remember the way: how far behind you somebody is, and on which side of it', () => {
    const k = new Wake(),
      hero = { pos: new THREE.Vector3(), yaw: 0, speed: 3, grounded: true },
      at = { s: 0, side: 0 };
    // six metres straight on, then six to the left
    for (let t = 0; t < 4; t += dt) {
      if (t > 2) hero.yaw = Math.PI / 2;
      hero.pos.x += Math.sin(hero.yaw) * 3 * dt;
      hero.pos.z += Math.cos(hero.yaw) * 3 * dt;
      k.add(hero, dt);
    }
    k.find(hero, new THREE.Vector3(1, 0, 3), at);
    expect(at.s).toBeCloseTo(9, 0);
    expect(at.side).toBeCloseTo(1, 1);
    const p = k.at(hero, 2, { x: 0, y: 0, z: 0, dx: 0, dz: 0 });
    expect(p.x).toBeCloseTo(hero.pos.x - 2, 1);
    expect(p.dx).toBeCloseTo(1, 2);
  });
});
