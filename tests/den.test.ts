import * as THREE from 'three';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Friend } from '../src/cat/Friend';
import type { Pack } from '../src/cat/Pack';
import { Ending } from '../src/cinematics/Scenes';
import { CONFIG } from '../src/config';
import { village, type Village } from './village';

/** The friends come along into the house and the church, and out again. */
let V: Village;
beforeAll(async () => {
  V = await village();
}, 30000);
const C = CONFIG.world.church,
  chance = Math.random;
beforeEach(() => {
  // the same dice every time
  let a = 7;
  Math.random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
});
afterAll(() => {
  Math.random = chance;
});
interface House {
  id: 'home' | 'church';
  /** Where they set off, and where they go afterwards. */
  from: [number, number];
  /** Metres in front of the door; negative inside. */
  before: (p: { x: number; z: number }) => number;
  /** The middle of the doorway, `e` metres in front of it. */
  at: (e: number) => [number, number];
}
const HOME: House = { id: 'home', from: [11, 1], before: (p) => p.x - 4.6, at: (e) => [4.6 + e, 2.3] },
  CHURCH: House = { id: 'church', from: [C.x, C.z + 12.5], before: (p) => p.z - C.z - 4.6, at: (e) => [C.x, C.z + 4.6 + e] },
  up = new THREE.Vector3();

/** Four friends at most behind a hero in front of a house, and everything that must never happen, looked at in every frame. */
function visit(H: House, n: number, o: { tall?: boolean; first?: boolean; dt?: number } = {}) {
  const { play, cat, world } = V,
    dt = o.dt ?? 1 / 60,
    pack = (play as unknown as { pack: Pack }).pack,
    P = world.physics,
    [x, z] = H.from,
    door = H.at(0),
    all = pack.friends.slice(0, n);
  play.disband();
  play.setView('third');
  play.aspect = o.tall ? 390 / 844 : 16 / 9;
  V.put(x, z, Math.atan2(door[0] - x, door[1] - z));
  if (o.first) play.setView('first');
  all.forEach((f, i) => {
    f.greet();
    const a = cat.yaw + Math.PI + (i - 1.5) * 0.7;
    f.put(x + Math.sin(a) * 1.2, z + Math.cos(a) * 1.2, cat.yaw);
    pack.join(f);
  });
  const S = all.map((f) => ({ wall: 0, cat: 0, last: f.pos.clone() })),
    ends = (c: { pos: THREE.Vector3; yaw: number }): [number, number][] =>
      [0.36, -0.14].map((k) => [c.pos.x + Math.sin(c.yaw) * k, c.pos.z + Math.cos(c.yaw) * k]),
    seen = { hidden: 0, time: 0, stopped: 0, went: 2, last: cat.pos.clone() },
    ray = new THREE.Vector3();
  const each = (): void => {
    const open = H.id === 'home' ? world.doorOpen : world.churchOpen;
    all.forEach((f, i) => {
      const s = S[i],
        why = `friend ${f.i} at ${f.pos.x.toFixed(2)}, ${f.pos.z.toFixed(2)}`,
        far = Math.hypot(f.pos.x - s.last.x, f.pos.z - s.last.z);
      // nobody appears in the room, and there is no other way in or out than an open door
      if (world.inside(f.pos)) expect(far, why).toBeLessThan(0.1 + 10 * dt);
      if (far < 1 && world.inside(f.pos) !== world.inside(s.last)) {
        const aside = H.id === 'home' ? f.pos.z - door[1] : f.pos.x - door[0];
        expect(Math.abs(aside), why).toBeLessThan(0.85);
        expect(open, why).toBeGreaterThan(0.4);
      }
      s.last.copy(f.pos);
      const deep = Math.max(...ends(f).map(([a, b]) => P.press(a, f.pos.y + 0.45, b, 0.17, P.walls)));
      s.wall = deep > 0.05 ? s.wall + dt : 0;
      expect(s.wall, `${why} in a wall`).toBeLessThan(0.35);
      let gap = 9;
      for (const c of [cat, ...all])
        if (c !== f && Math.abs(c.pos.y - f.pos.y) < 0.5)
          for (const [a, b] of ends(c)) for (const [u, v] of ends(f)) gap = Math.min(gap, Math.hypot(a - u, b - v));
      s.cat = gap < 0.29 ? s.cat + dt : 0;
      expect(s.cat, `${why} in another cat`).toBeLessThan(0.45);
      // on the boards there is no snow under the paws, and nothing of the hillside below them
      if (H.before(f.pos) < -0.5 && world.inside(f.pos)) {
        expect(f.m.motion.ground, why).toBeUndefined();
        if (H.before(f.pos) < -2) expect(up.set(0, 1, 0).applyQuaternion(f.m.root.quaternion).y, why).toBeGreaterThan(0.9995);
      }
    });
    // told to walk and not getting on because somebody is in the way
    const v = cat.pos.distanceTo(seen.last) / dt;
    seen.last.copy(cat.pos);
    seen.went = seen.went * 0.85 + Math.min(9, v) * 0.15;
    const held = cat.path.length > 0 && !cat.busy && all.some((f) => f.pos.distanceTo(cat.pos) < 0.8);
    seen.stopped = held && seen.went < 0.25 ? seen.stopped + dt : 0;
    expect(seen.stopped, 'the hero is held up').toBeLessThan(0.5);
    if (!world.inside(cat.pos) || o.first) return;
    // from the lens to his chest and head past the others
    const eye = play.rig.cam.position;
    seen.time += dt;
    const cut = [0.32, 0.5].filter((h) => {
      ray.copy(cat.pos).sub(eye).y += h;
      const l = Math.hypot(ray.x, ray.z);
      return all.some((f) => {
        const a = f.pos.x - eye.x,
          b = f.pos.z - eye.z,
          t = (a * ray.x + b * ray.z) / (l * l);
        return t > 0 && t < 0.95 && Math.abs(a * ray.z - b * ray.x) / l < 0.16 && eye.y + ray.y * t < f.pos.y + 0.5;
      });
    });
    if (cut.length > 1) seen.hidden += dt;
  };
  const run = (sec: number): void => V.run(sec, each, dt),
    /** Walks there; ends early once `until` says so. */
    go = (to: [number, number], fast = false, until?: () => boolean): void => {
      expect(cat.goTo(to[0], to[1], fast)).toBe(true);
      for (let t = 0; t < 15 && cat.path.length && !until?.(); t += dt) run(dt);
    },
    within = (): Friend[] => all.filter((f) => H.before(f.pos) < -0.35);
  run(1.7);
  return {
    all,
    seen,
    /** Set down somewhere else by the test: that is no leap of theirs. */
    set(f: Friend, x: number, z: number): void {
      f.put(x, z, 0);
      S[all.indexOf(f)].last.copy(f.pos);
    },
    run,
    go,
    /** At rest inside: all of them are there in time, lie or sit, and leave him in view. */
    rest(sec: number): void {
      run(5);
      expect(within(), 'inside').toHaveLength(n);
      run(sec - 5);
      // and the warmth stays in as well
      const [u, v] = H.at(0);
      if (Math.hypot(cat.pos.x - u, cat.pos.z - v) > 3)
        expect(H.id === 'home' ? world.doorOpen : world.churchOpen, 'door').toBeLessThan(0.05);
      const d = all.map((f) => Math.hypot(f.pos.x - cat.pos.x, f.pos.z - cat.pos.z));
      for (const k of d) expect(k).toBeLessThan(4.8);
      // one of them may just have moved up a little
      if (sec > 8) expect(all.filter((f) => f.m.base !== 'Idle').length).toBeGreaterThanOrEqual(Math.max(1, n - 1));
      expect(seen.hidden / Math.max(seen.time, 1)).toBeLessThan(0.03);
    },
    /** He goes away: all of them are out in time and with him, and the door shuts behind them. */
    leave(fast: boolean): void {
      cat.wake();
      cat.goTo(H.from[0], H.from[1], fast);
      for (let t = 0; t < 12 && H.before(cat.pos) < 0.3; t += dt) run(dt);
      run(7.5);
      expect(within(), 'left behind').toHaveLength(0);
      for (const f of all) expect(f.pos.distanceTo(cat.pos)).toBeLessThan(4.5);
      expect(H.id === 'home' ? world.doorOpen : world.churchOpen).toBeLessThan(0.05);
      play.setView('third');
    },
  };
}

describe('friends under a roof', () => {
  for (const [name, H, to, n, fast, o] of [
    ['the fire, walking', HOME, [-3, 4], 4, false, {}],
    ['the window, running', HOME, [0.2, 1.6], 4, true, { tall: true }],
    ['the star, on a slow phone', HOME, [3.6, 6.6], 3, true, { tall: true, dt: 1 / 25 }],
    ['the radio, seen through his eyes', HOME, [-2, 7.2], 2, false, { first: true }],
    ['the crib', CHURCH, [C.x, C.z - 1.9], 4, true, {}],
    ['between the pews', CHURCH, [C.x, C.z + 0.4], 3, false, { tall: true }],
  ] as [string, House, [number, number], number, boolean, object][])
    it(`come in after him, settle down and come out again: ${name}`, () => {
      const v = visit(H, n, o);
      v.go(to, fast);
      v.rest(H === CHURCH ? 12 : 9); // there is less room between the pews
      v.leave(fast);
    }, 20000);
  it('leave the armchair to him, and sleep when he sleeps', () => {
    const v = visit(HOME, 3),
      { spots } = V.play as unknown as { spots: { id: string; act: () => void }[] };
    v.go([-2.45, 4.9]);
    spots.find((s) => s.id === 'chair')!.act();
    v.rest(9);
    expect(V.cat.pos.y).toBeGreaterThan(0.5);
    for (const f of v.all) expect(f.pos.y).toBeLessThan(0.05);
    V.cat.sleep();
    v.run(6);
    for (const f of v.all) expect(f.m.base).toBe('Sleep');
    v.leave(false);
  }, 20000);
  for (const H of [HOME, CHURCH])
    it(`wait while he stands in the doorway, and turn round with him: ${H.id}`, () => {
      const v = visit(H, 4);
      v.go(H.at(-3), false, () => H.before(V.cat.pos) < 0);
      V.cat.stop();
      v.run(2.5);
      v.go(H.at(3.5), true);
      v.go(H.at(-2.5), true);
      v.rest(6);
      v.leave(true);
    }, 20000);
  it('are not shut in or out when he goes to and fro, or leaves at once', () => {
    const v = visit(HOME, 4);
    for (let k = 0; k < 3; k++) {
      v.go(HOME.at(-2.2), true);
      v.go(HOME.at(3), true);
    }
    v.go(HOME.at(-2.5));
    v.leave(true);
    const w = visit(CHURCH, 4);
    w.go([C.x, C.z - 1.9], true);
    w.leave(true);
  }, 20000);
  it('make way in the aisle', () => {
    const v = visit(CHURCH, 4);
    v.go([C.x, C.z - 1.5], true);
    v.run(2);
    v.all.forEach((f, i) => v.set(f, C.x + (i % 2 ? 0.5 : -0.5), C.z - 0.5 + (i >> 1) * 0.9));
    v.leave(false);
  }, 20000);
  it('come in through the door when they were left far behind, and never out of the air', () => {
    const v = visit(HOME, 2);
    v.set(v.all[1], 24, -12);
    v.go([-1.6, 3.6], true);
    v.run(9);
    expect(HOME.before(v.all[1].pos)).toBeLessThan(-0.35);
  }, 20000);
  for (const H of [HOME, CHURCH])
    it(`come to rest while he goes on standing in the doorway: ${H.id}`, () => {
      const v = visit(H, 4);
      v.go(H.at(-3), false, () => H.before(V.cat.pos) < -0.25);
      V.cat.stop();
      v.run(7);
      const last = v.all.map((f) => f.pos.clone()),
        way = v.all.map(() => 0);
      for (let t = 0; t < 8; t += 0.1) {
        v.run(0.1);
        v.all.forEach((f, i) => {
          way[i] += Math.hypot(f.pos.x - last[i].x, f.pos.z - last[i].z);
          last[i].copy(f.pos);
        });
      }
      for (const w of way) expect(w).toBeLessThan(1.2);
      // before the door, or beside it along the wall
      for (const f of v.all) expect(H.before(f.pos)).toBeGreaterThan(0.4);
    }, 20000);
  it('find their way round the house when they were left behind it', () => {
    for (const [x, z] of [
      [-7, 4],
      [-12, 11],
      [-6.8, 2.2],
    ]) {
      const v = visit(HOME, 1);
      v.set(v.all[0], x, z);
      v.go([-2.1, 4.7], true);
      v.run(12);
      expect(V.world.inside(v.all[0].pos), `from ${x}, ${z}`).toBe('home');
    }
  }, 20000);
  it('do not stay behind where he has to pass, however long they have come along', () => {
    const v = visit(HOME, 1),
      [f] = v.all;
    v.go([-2, 7.1]);
    v.run(9);
    (f as unknown as { t: number }).t = 301;
    v.run(1);
    expect(f.tired).toBe(false);
    v.leave(false);
    // out in the open he stays, and gets up once more when he is in the way
    V.cat.goTo(11, 6);
    v.run(5);
    expect(f.tired).toBe(true);
    const { pack } = V.play as unknown as { pack: Pack };
    v.set(f, V.cat.pos.x + Math.sin(V.cat.yaw) * 0.75, V.cat.pos.z + Math.cos(V.cat.yaw) * 0.75);
    pack.held = 0.5;
    v.run(1 / 60);
    expect(f.tired).toBe(false);
    expect(pack.line).toContain(f);
  }, 20000);
  it('or without them, no corner behind the furniture holds him', () => {
    const { play, cat, world } = V,
      P = world.physics,
      y = C.y + 0.05;
    play.disband();
    // behind the presents, the potted firs and the crib
    for (const [x, h, z] of [
      [-2.12, 0, 0.43],
      [-4.15, 0, 0.95],
      [1.75, 0, 0.45],
      [C.x - 1.34, y, C.z - 3.1],
      [C.x + 0.55, y, C.z - 4.15],
      [C.x + 1.55, y, C.z - 3.9],
    ])
      expect(P.blockedAt(x, h + 0.25, z, 0.17, 0.5, true)).toBe(true);
    // the lens is not held off by what nobody sees
    expect(P.ray({ x: -3, y: 1.4, z: 2 }, { x: 0, y: 0, z: -1 }, 3)).toBeGreaterThan(1.85);
    let n = 0,
      tried = 0;
    for (const [H, x0, x1, z0, z1, h] of [
      [HOME, -4.4, 4.4, 0.2, 7.8, 0],
      [CHURCH, C.x - 3.2, C.x + 3.2, C.z - 4.4, C.z + 4.3, y],
    ] as const)
      for (let x = x0; x <= x1; x += 0.25)
        for (let z = z0; z <= z1; z += 0.25) {
          if (n++ % 29) continue;
          const f = P.floor(x, h + 0.5, z, 1.2);
          if (f === undefined || Math.abs(f - h) > 0.3 || P.blockedAt(x, f + 0.05, z, 0.17, 0.5, true)) continue;
          tried++;
          world.setHomeDoor(0);
          world.setChurchDoor(0);
          cat.stop();
          cat.place(x, f + 0.02, z, n);
          V.run(0.3);
          V.go(...H.at(3), true, 14);
          expect(H.before(cat.pos), `from ${x.toFixed(2)}, ${z.toFixed(2)}`).toBeGreaterThan(1);
        }
    expect(tried).toBeGreaterThan(35);
  }, 40000);
  it('keep the church door from closing at the start of the ending, and it never jumps', () => {
    const { play, cat, world, audio } = V,
      v = visit(CHURCH, 4);
    v.go([C.x, C.z + 1], true);
    v.run(1.5);
    cat.goTo(C.x, C.z + 8.6, true);
    for (let i = 0; i < 900 && cat.pos.z < C.z + 5.6; i++) V.run(1 / 60);
    let was = world.churchOpen;
    expect(was).toBeGreaterThan(0.5);
    const e = new Ending(world, cat, play, audio, { width: 1280, height: 720, look: {} } as never);
    play.active = false;
    e.start(play.rig.cam);
    while (e.t < 9) {
      e.update(1 / 60);
      world.update(1 / 60, e.cam, cat.pos, 720);
      expect(Math.abs(world.churchOpen - was)).toBeLessThan(0.08);
      was = world.churchOpen;
    }
    play.settle();
    play.active = true;
  }, 20000);
  it('are around him in the ending as well when it begins while they are still inside', () => {
    const { play, cat, world, audio } = V,
      v = visit(CHURCH, 4),
      { pack } = play as unknown as { pack: Pack };
    v.go([C.x, C.z - 1.9], true);
    v.run(5);
    cat.goTo(C.x, C.z + 8.6, true);
    for (let i = 0; i < 900 && cat.pos.z < C.z + 5.6; i++) V.run(1 / 60);
    const late = v.all.filter((f) => world.inside(f.pos)).length;
    expect(late).toBeGreaterThan(0);
    const e = new Ending(world, cat, play, audio, { width: 1280, height: 720, look: {} } as never);
    play.active = false;
    e.start(play.rig.cam);
    while (e.t < 9) {
      e.update(1 / 60);
      world.update(1 / 60, e.cam, cat.pos, 720);
    }
    expect(pack.line).toHaveLength(4);
    for (const f of v.all) {
      expect(f.m.base).toBe('Sit');
      expect(f.pos.distanceTo(cat.pos)).toBeLessThan(1.7);
    }
    play.settle();
    play.active = true;
    expect(world.churchOpen).toBe(0);
  }, 20000);
  it('get clear of the raised bed beside the church when the ending begins', () => {
    const { play, cat, world, audio } = V,
      { pack } = play as unknown as { pack: Pack },
      f = pack.friends[1];
    for (const [x, z] of [
      [-3.14, -65.93],
      [-2.96, -66.02],
      [-3.05, -65.66],
    ]) {
      play.disband();
      V.put(C.x - 3.5, C.z + 8.3, Math.PI / 2);
      f.greet();
      f.put(C.x - 6, C.z + 7.5, 1.73);
      pack.join(f);
      V.run(1.7);
      f.put(x, z, 1.73);
      const e = new Ending(world, cat, play, audio, { width: 1280, height: 720, look: {} } as never);
      play.active = false;
      e.start(play.rig.cam);
      while (e.t < 8) {
        e.update(1 / 60);
        world.update(1 / 60, e.cam, cat.pos, 720);
      }
      expect(Math.hypot(f.pos.x - pack.seats[0].x, f.pos.z - pack.seats[0].z), `from ${x}, ${z}`).toBeLessThan(0.75);
      play.settle();
      play.active = true;
    }
  }, 20000);
});
