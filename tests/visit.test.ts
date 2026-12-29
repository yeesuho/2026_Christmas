import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Ending } from '../src/cinematics/Scenes';
import { CONFIG } from '../src/config';
import { STROLL } from '../src/gameplay/Play';
import { LINES } from '../src/gameplay/Notices';
import { WU } from '../src/world/Materials';
import { edgeDist, onBridge, toll } from '../src/world/Terrain';
import { village, type Village } from './village';

/** What only shows when everything comes together: the whole village, walked through. */
let V: Village;
beforeAll(async () => {
  V = await village();
}, 30000);
const W = CONFIG.world,
  C = W.church,
  dt = 1 / 60,
  angle = (a: THREE.Quaternion, b: THREE.Quaternion): number => (2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * 180) / Math.PI;

describe('the next visit', () => {
  it('begins as if nobody had been there before', () => {
    const { play, cat, model, world, run, put } = V;
    put(-66, -58, -1.5);
    run(5);
    expect(WU.uSun.value).toBeGreaterThan(0.9);
    cat.idle = 45;
    cat.lookAt = new THREE.Vector3(0, 0, 0);
    cat.yawn();
    run(0.8);
    expect(model.yawn).toBeGreaterThan(0.5);
    play.settle();
    expect([WU.uSun.value, world.snow.u.uAmt.value, world.shafts.group.visible]).toEqual([0, 1, false]);
    expect([cat.idle, cat.asleep, cat.resting, cat.lookAt, model.playing, model.yawn]).toEqual([
      0,
      false,
      undefined,
      undefined,
      undefined,
      0,
    ]);
    model.snap('Sleep', 0.5);
    expect(Object.values(model.motion.want).every((v) => v === 0)).toBe(true);
  });
});

interface Runner {
  i: number;
  pos: THREE.Vector3;
  m: { base: string };
  detour: [number, number][];
  put(x: number, z: number, yaw: number): void;
  greet(): void;
}
describe('the ending', () => {
  const lens = (): THREE.PerspectiveCamera => {
      const l = new THREE.PerspectiveCamera(46, 1);
      l.position.set(V.cat.pos.x + 0.3, V.cat.pos.y + 1.2, V.cat.pos.z + 3);
      l.lookAt(V.cat.pos.x, V.cat.pos.y + 0.5, V.cat.pos.z);
      l.updateMatrixWorld();
      return l;
    },
    begin = (w: number, h: number, calm = false): Ending => {
      const e = new Ending(V.world, V.cat, V.play, V.audio, { width: w, height: h, look: {} } as never),
        l = lens();
      l.aspect = w / h;
      e.calm = calm;
      V.play.active = false;
      e.start(l);
      return e;
    },
    tell = (e: Ending, until: number, each?: () => void): void => {
      while (e.t < until - 1e-6) {
        e.update(dt);
        V.world.update(dt, e.cam, V.cat.pos, 720);
        each?.();
      }
    };
  for (const [name, w, h] of [
    ['a wide screen', 1280, 720],
    ['a phone', 390, 844],
  ] as const)
    it(`gathers everybody who came along around the hero, and nobody hides him: ${name}`, () => {
      const { play, cat, world, run, put } = V,
        { pack } = play as unknown as { pack: { line: { pos: THREE.Vector3; m: { base: string } }[]; friends: never[] } },
        snow = (play as unknown as { snow: { alive: number; t: number } }).snow;
      put(C.x, C.z + 12.5, Math.PI);
      const all = (pack.friends as unknown as { put(x: number, z: number, yaw: number): void; greet(): void }[]).map((f, i) => {
        f.greet();
        f.put(C.x + [-0.8, 0.9, -1.3, 1.4][i], C.z + 13.4 + i * 0.3, Math.PI);
        pack.line.push(f as never);
        return f as unknown as { pos: THREE.Vector3; m: { base: string } };
      });
      snow.alive = 1;
      snow.t = 0;
      world.snowman.position.set(C.x + 2.6, 0, C.z + 13.6);
      run(1.6);
      const e = begin(w, h),
        v = new THREE.Vector3(),
        hero = new THREE.Vector3();
      let far = 0;
      tell(e, 3.9, () => {
        // from the moment he sits there: how close to the line of sight to his head and back does anybody come
        if (e.t < 2.4) return;
        for (const y of [0.25, 0.5]) {
          hero.copy(cat.pos).y += y;
          const d = hero.clone().sub(e.cam.position),
            l = d.length();
          d.divideScalar(l);
          for (const o of [...all.map((f) => f.pos), world.snowman.position]) {
            v.copy(o).sub(e.cam.position);
            const t = v.x * d.x + v.z * d.z,
              flat = Math.hypot(d.x, d.z);
            if (t > 0 && t < l * flat) far = Math.max(far, 0.3 - Math.abs(v.x * d.z - v.z * d.x) / flat);
          }
        }
      });
      expect(far).toBeLessThanOrEqual(0);
      const seen = [...all.map((f) => f.pos), world.snowman.position].filter((p) => {
        v.copy(p).y += 0.45;
        v.project(e.cam);
        return v.z < 1 && Math.abs(v.x) < 1.12 && Math.abs(v.y) < 1.05;
      });
      expect(seen.length).toBeGreaterThanOrEqual(w > h ? 5 : 4);
      tell(e, 7);
      for (const f of all) {
        expect(f.m.base).toBe('Sit');
        expect(f.pos.distanceTo(cat.pos)).toBeLessThan(1.6);
      }
      // they are still there when the picture is far away, and at home once it is gone
      tell(e, e.length - 0.1);
      for (const f of all) expect(f.pos.distanceTo(cat.pos)).toBeLessThan(1.6);
      expect(world.snowman.position.distanceTo(cat.pos)).toBeLessThan(4);
      play.disband();
      world.hiddenCats.forEach((c, i) => expect(all[i].pos.distanceTo(c.home)).toBe(0));
      expect(pack.line).toHaveLength(0);
    }, 20000);
  /** Where he runs up from, how many come along, and where the first of them was left behind, on its way round something back there. */
  for (const [name, x, z, n, tall, late] of [
    ['from the left', -15.5, 7, 4, false],
    ['from the right', 15.5, 7, 4, true],
    ['from the right with one friend', 15.5, 7, 1, false],
    ['up the hill, one of them still below', -11.5, 23, 4, false, [0.5, 19]],
    ['up the hill, one of them behind the snowman', 0, 27, 4, true, [-1.5, 17.5]],
  ] as [string, number, number, number, boolean, [number, number]?][])
    it(`has everybody sitting beside a hero who ran there: ${name}`, () => {
      const { play, cat, world, run, put } = V,
        { pack, snow } = play as unknown as {
          pack: { line: Runner[]; friends: Runner[]; seats: { x: number; z: number }[] };
          snow: { alive: number; t: number };
        },
        run0 = Math.atan2(-x, 8.6 - z);
      play.disband();
      put(C.x + x, C.z + z, run0);
      const all = pack.friends.slice(0, n);
      all.forEach((f, i) => {
        const a = run0 + Math.PI + (i - 1.5) * 0.7;
        f.greet();
        f.put(cat.pos.x + Math.sin(a) * 1.3, cat.pos.z + Math.cos(a) * 1.3, run0);
        pack.line.push(f);
      });
      run(1.6);
      cat.goTo(C.x, C.z + 8.6, true);
      for (let i = 0; i < 1200 && Math.hypot(cat.pos.x - C.x, cat.pos.z - C.z - 8.2) > 4.2; i++) run(dt);
      if (late) {
        all[0].put(C.x + late[0], C.z + late[1], 0);
        all[0].detour = [[C.x + late[0] - 2, C.z + late[1] + 2]];
      }
      if (name.includes('snowman')) {
        snow.alive = 1;
        snow.t = 0;
        world.snowman.position.set(C.x + 2, 0, C.z + 15);
      }
      const e = new Ending(world, cat, play, V.audio, { width: tall ? 390 : 1280, height: tall ? 844 : 720, look: {} } as never),
        from = play.rig.cam,
        last = all.map((f) => f.pos.clone()),
        v = new THREE.Vector3(),
        seen = (p: THREE.Vector3): boolean => {
          v.copy(p).y += 0.3;
          v.project(e.cam);
          return v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1;
        };
      play.active = false;
      from.aspect = tall ? 390 / 844 : 16 / 9;
      from.updateProjectionMatrix();
      e.start(from);
      last.forEach((p, i) => p.copy(all[i].pos)); // they start wherever nobody saw them
      tell(e, 7, () =>
        all.forEach((f, i) => {
          const far = f.pos.distanceTo(last[i]);
          if (far > 0.16) expect([seen(f.pos), seen(last[i])], `friend ${i} at ${e.t.toFixed(2)}`).toEqual([false, false]);
          last[i].copy(f.pos);
        }),
      );
      const sits = (): void =>
        pack.line.forEach((f, i) => {
          // out of the picture one may just be turning round on its place
          if (seen(f.pos)) expect(['Sit', 'Loaf'], `friend ${f.i}`).toContain(f.m.base);
          expect(Math.hypot(f.pos.x - pack.seats[i].x, f.pos.z - pack.seats[i].z), `friend ${f.i}`).toBeLessThan(0.65);
        });
      sits();
      tell(e, 12);
      sits();
      expect(pack.line).toHaveLength(n);
      play.settle();
      play.active = true;
    }, 20000);
  it('leaves the orange on the head of the hero until the window with both oranges comes into view', () => {
    const { play, world, model, run, put } = V,
      { orange } = play as unknown as { orange: (i: number) => void };
    put(C.x, C.z + 12, Math.PI);
    orange.call(play, 0);
    orange.call(play, 1);
    run(1.5);
    const g = (play as unknown as { crown?: THREE.Object3D }).crown;
    expect(g?.parent).toBe(model.bones.head);
    const e = begin(1280, 720);
    tell(e, 12);
    expect(g?.parent).toBe(model.bones.head);
    tell(e, e.length);
    expect(g?.parent).toBeNull();
    expect(world.oranges.map((o) => o.visible)).toEqual([true, true]);
    play.settle();
    play.active = true;
  });
  it('keeps the lens almost still for whoever asked for calm, and changes the place in the dark', () => {
    V.put(C.x + 0.4, C.z + 11, Math.PI);
    const e = begin(1280, 720, true),
      last = new THREE.Vector3(),
      q = new THREE.Quaternion();
    let fast = 0,
      turn = 0;
    tell(e, 0.1);
    last.copy(e.cam.position);
    q.copy(e.cam.quaternion);
    tell(e, e.length, () => {
      if (e.veil < 0.999) {
        fast = Math.max(fast, e.cam.position.distanceTo(last) / dt);
        turn = Math.max(turn, angle(e.cam.quaternion, q) / dt);
      }
      last.copy(e.cam.position);
      q.copy(e.cam.quaternion);
    });
    expect(fast).toBeLessThan(3.2);
    expect(turn).toBeLessThan(20);
    expect(e.cam.position.z).toBeCloseTo(CONFIG.nook.eye[2], 3);
    V.play.settle();
    V.play.active = true;
  });
});

describe('ways', () => {
  it('lead up the paved hill to the church evenly', () => {
    const { cat, world, model, run, put, keys, look } = V;
    for (const fast of [false, true])
      for (const up of [true, false]) {
        put(C.x, C.z + (up ? 18.2 : 7.6), up ? Math.PI : 0);
        run(0.4);
        keys.y = 1;
        keys.run = fast;
        run(0.9);
        let least = 9;
        for (let i = 0; i < 90 && (up ? cat.pos.z > C.z + 9.6 : cat.pos.z < C.z + 15.4); i++) {
          look(up ? Math.PI : 0);
          run(dt);
          least = Math.min(least, cat.speed);
        }
        expect(least, `${fast ? 'running' : 'trotting'} ${up ? 'up' : 'down'}`).toBeGreaterThan(fast ? 4.6 : 2.3);
      }
    put(C.x + 0.1, C.z + 12.6, 2.6);
    run(1.4);
    const root = model.root.position;
    expect(root.y).toBeCloseTo(world.terrain.height(root.x, root.z), 1);
    for (let z = C.z + 8.8; z < C.z + 16.4; z += 0.25)
      for (const x of [C.x - 0.9, C.x, C.x + 0.9]) expect(world.nav.isFree(x, z), `${x},${z}`).toBe(true);
  });
  it('leave the bench beside the lamp free to sit on: on its seat, not above it', () => {
    const { cat, world, run } = V,
      [x, z] = [1.55, -47.88],
      ground = world.terrain.height(x, z);
    expect(world.nav.isFree(x, z)).toBe(false);
    cat.place(x, ground + 0.8, z, 0.55);
    run(1.2);
    expect(cat.grounded).toBe(true);
    // boards at 45 cm, the snow on them up to 52
    expect(cat.pos.y - ground).toBeGreaterThan(0.44);
    expect(cat.pos.y - ground).toBeLessThan(0.54);
  });
  it('take the bridge over the frozen channel and lead to every stop of the stroll', () => {
    const { nav } = V.world,
      over = nav.path([17.6, -46], [32, -47])!,
      mid = over.findIndex((p, i) => i > 0 && onBridge(...over[i - 1])[0] < 0 && onBridge(...p)[0] >= 0),
      [a, b] = [onBridge(...over[mid - 1]), onBridge(...over[mid])],
      // where it crosses the middle of the channel it is between the railings
      across = a[1] + ((b[1] - a[1]) * -a[0]) / (b[0] - a[0]);
    expect(Math.abs(across)).toBeLessThan(0.8);
    STROLL.forEach(({ to }, i) => {
      const from = STROLL.at(i - 1)!.to,
        way = nav.path(from, to);
      expect(way, `stop ${i}`).toBeDefined();
      const end = way!.at(-1)!;
      expect(Math.hypot(end[0] - to[0], end[1] - to[1]), `stop ${i}`).toBeLessThan(0.6);
      // at most a corner of the frozen channel is cut on the way to the bridge
      let ice = 0;
      for (let k = 1; k < way!.length; k++) {
        const [x0, z0] = way![k - 1],
          [x1, z1] = way![k],
          n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.1);
        for (let u = 0; u < n; u++) if (toll(x0 + ((x1 - x0) * u) / n, z0 + ((z1 - z0) * u) / n)) ice += 0.1;
      }
      expect(ice, `stop ${i}`).toBeLessThan(1);
    });
  });
  it('end at the edge of the world once, however long the key is held', () => {
    const { cat, lines, run, put, keys, look } = V;
    put(-20, W.bounds.z0 + 9, Math.PI);
    lines.length = 0;
    // the view shows the village and the cat backs out of it towards the lens
    look(0);
    keys.y = -1;
    run(7);
    expect(lines.filter((l) => l === LINES.edge)).toHaveLength(1);
    // still held: standing inside, and off again as soon as it leads anywhere else
    const e = edgeDist(cat.pos.x, cat.pos.z);
    look(Math.PI);
    run(1.2);
    expect(edgeDist(cat.pos.x, cat.pos.z)).toBeGreaterThan(e + 1);
    keys.y = 0;
  });
});

describe('tumbling', () => {
  it('is seen after a slip on the ice, not only heard', () => {
    const { model, heard, run, put, keys, look } = V;
    put(W.lake.x - 10, W.lake.z + 3, 1.2);
    run(0.2);
    keys.y = 1;
    keys.run = true;
    heard.length = 0;
    let most = 0;
    for (let i = 0; i < 60 * 6 && !(most > 0.9); i++) {
      look(1.2);
      run(dt);
      if (heard.includes('ice_slip')) keys.y = 0;
      most = Math.max(most, model.motion.weight('Roll'));
    }
    expect(heard).toContain('tumble');
    expect(most).toBeGreaterThan(0.9);
    run(2);
  });
  for (const [when, cut] of [
    ['the key is let go', () => void (V.play.rollHeld = false)],
    ['the story goes on', () => V.play.settle(true)],
    ['somebody wants it to leap', () => V.play.key('Space')],
    ['somebody wants to pet it', () => V.play.key('KeyE')],
  ] as const)
    it(`never flips from one picture to the next when ${when}`, () => {
      const { cat, model, play, run, put } = V,
        now = new THREE.Quaternion(),
        last = new THREE.Quaternion();
      let most = 0;
      for (let k = 0; k < 14; k++) {
        put(-4, -14, 0.4);
        play.rollHeld = true;
        run(0.8 + k * 0.071);
        cut();
        const over = !play.rollHeld;
        model.bones.pelvis.getWorldQuaternion(last);
        run(0.75, () => {
          model.bones.pelvis.getWorldQuaternion(now);
          most = Math.max(most, angle(now, last));
          last.copy(now);
        });
        expect(cat.rolling).toBe(!over);
        expect(model.playing === 'Roll').toBe(!over);
      }
      expect(most).toBeLessThan(45);
    });
  it('and everything else survive a frame without time', () => {
    const { cat, model, play, put, run } = V;
    put(12, -10, Math.PI);
    run(0.3);
    cat.update(0, { x: 0, z: -1, run: true, jump: false }, false);
    run(0.3);
    const p = play.rig.cam.position;
    expect([cat.speed, cat.pos.x, cat.yaw, model.phase, p.x, p.y, model.bones.head.quaternion.x].every(Number.isFinite)).toBe(true);
  });
});

describe('sent somewhere by a tap', () => {
  type Spot = { id: string; r: number; p: () => THREE.Vector3; act: () => void };
  const tap = (id: string): void => {
    const s = (V.play as unknown as { spots: Spot[] }).spots.find((q) => q.id === id)!,
      p = s.p(),
      q = V.world.nav.nearest(p.x, p.z, 3, [V.cat.pos.x, V.cat.pos.z])!;
    V.cat.goTo(q[0], q[1], true, () => {
      if (V.cat.pos.distanceTo(p) < s.r + 0.9) s.act();
    });
  };
  it('the cat walks round the steps of the cabin and out of every corner of the room', () => {
    const { cat, world, heard, run, put } = V;
    for (const [x, z] of [
      [-41.2, -83.6],
      [-39.5, -83.5],
    ]) {
      put(x, z, 1);
      heard.length = 0;
      tap('door:cabin');
      for (let t = 0; t < 8 && cat.path.length; t += 0.1) run(0.1);
      expect(heard, `${x},${z}`).toContain('knock');
    }
    for (const [x, z] of [
      [0, 6.25],
      [3.4, 5.5],
    ]) {
      put(x, z);
      const on = world.radio.on;
      tap('radio');
      for (let t = 0; t < 8 && cat.path.length; t += 0.1) run(0.1);
      expect(world.radio.on, `${x},${z}`).toBe(!on);
    }
  });
  it('it leaves the train, and comes to rest on the ice', () => {
    const { cat, world, run, put } = V,
      { parts } = world.solids as unknown as { parts: { tag: string; o: THREE.Object3D; c: THREE.Vector3; half: THREE.Vector3 }[] },
      car = parts.filter((p) => p.tag === 'train').at(-1)!,
      p = car.c.clone();
    put(20, -30);
    car.o.updateWorldMatrix(true, false);
    p.x += 0.45;
    p.y += car.half.y + 0.05;
    p.applyMatrix4(car.o.matrixWorld);
    cat.place(p.x, p.y, p.z, 0);
    run(0.4);
    expect(cat.pos.y).toBeGreaterThan(world.floorAt(cat.pos.x, cat.pos.z) + 0.3);
    cat.goTo(8, -32);
    for (let t = 0; t < 15 && cat.path.length; t += 0.1) run(0.1);
    expect(Math.hypot(cat.pos.x - 8, cat.pos.z + 32)).toBeLessThan(0.6);
    put(30, -70);
    cat.goTo(40, -72, false);
    for (let t = 0; t < 7 && cat.path.length; t += 0.1) run(0.1);
    expect(cat.path).toHaveLength(0);
    expect(Math.hypot(cat.pos.x - 40, cat.pos.z + 72)).toBeLessThan(1);
  });
  it('and is led back from the end of the ground', () => {
    const { play, lines, run, put } = V;
    put(-79, -56, -Math.PI / 2);
    run(1);
    lines.length = 0;
    play.tap({ x: 640, y: 130, touch: false } as never);
    run(4);
    expect(lines).toContain(LINES.edge);
  });
});

describe('left alone', () => {
  it('the cat stays where it stopped on a slope, also on a slow phone', () => {
    const { cat, run, put, keys } = V,
      at = new THREE.Vector3();
    put(12.9, -7, Math.PI);
    keys.y = 0.5;
    run(1, undefined, 1 / 30);
    keys.y = 0;
    run(0.7, undefined, 1 / 30);
    at.copy(cat.pos);
    run(5, undefined, 1 / 30);
    expect(cat.pos.distanceTo(at)).toBeLessThan(0.05);
  });
  it('its body does not fight for room between the pews', () => {
    const { cat, play, run, put } = V,
      rig = play.rig as unknown as { tYaw: number; manual: number };
    play.setView('first');
    put(3.4, -73.93, 1.57);
    run(1.5);
    rig.tYaw = Math.PI;
    rig.manual = 99;
    run(1.5);
    let turns = 0,
      dir = 0,
      last = cat.yaw;
    run(1, () => {
      const d = cat.yaw - last;
      if (Math.abs(d) > 1e-3) {
        if (dir && Math.sign(d) !== dir) turns++;
        dir = Math.sign(d);
      }
      last = cat.yaw;
    });
    play.setView('third');
    rig.manual = 0;
    expect(turns).toBeLessThan(3);
  });
});

describe('the big present', () => {
  const B = W.bigGift,
    open = (first: boolean): { t: number; open: () => void } => {
      V.play.setView(first ? 'first' : 'third');
      V.put(B.x, B.z + 2.4, Math.PI);
      V.run(1.2);
      const { gift } = V.play as unknown as { gift: { t: number; open: () => void } };
      gift.open();
      return gift;
    };
  it('shows the cat over the rim at ten pictures a second, whatever is held', () => {
    const { cat, model, play, run } = V,
      g = open(false);
    play.rollHeld = true;
    let low = 9,
      high = -9;
    run(
      7.3,
      () => {
        expect(model.playing).not.toBe('Roll');
        if (g.t < 3) return;
        low = Math.min(low, cat.pos.y);
        high = Math.max(high, cat.pos.y);
      },
      0.1,
    );
    play.rollHeld = false;
    expect(high - low).toBeLessThan(0.15);
  });
  for (const how of ['rolls away', 'changes the view'])
    it(`gives the lens back when somebody ${how}`, () => {
      const { cat, play, run, look } = V;
      open(true);
      run(8.1);
      if (how === 'rolls away') play.rollHeld = true;
      else play.setView('third');
      run(3, () => look(0));
      play.rollHeld = false;
      run(2.5);
      expect(play.rig.cam.position.distanceTo(cat.pos)).toBeLessThan(4.5);
      play.setView('third');
    });
});

describe('a visit cut short', () => {
  it('leaves no door open, and the snowball falls apart when the cat gets up', () => {
    const { cat, play, world, heard, run, put, keys } = V,
      door = world as unknown as { doorOpen: number };
    put(3.6, 2.2, Math.PI / 2);
    run(2);
    expect(door.doorOpen).toBeGreaterThan(0.5);
    play.settle();
    play.active = true;
    expect(door.doorOpen).toBe(0);
    put(-4, -14, 0.4);
    play.rollHeld = true;
    run(4);
    expect(cat.bulk).toBeGreaterThan(0.3);
    heard.length = 0;
    play.rollHeld = false;
    keys.y = 1;
    run(0.2);
    expect(heard).toContain('snowball_burst');
    expect(cat.bulk).toBe(0);
    keys.y = 0;
  });
  it('brings the snowman home from the houses in the east', () => {
    const { play, cat, world, run, put } = V,
      snow = (play as unknown as { snow: { alive: number; t: number } }).snow;
    play.disband();
    put(12, -12);
    snow.alive = 1;
    snow.t = 91;
    world.snowman.position.set(26.7, 0, -25.6);
    for (let t = 0; t < 60 && snow.alive; t += 1) run(1, undefined, 1 / 30);
    expect(snow.alive).toBe(0);
    expect(cat.lost).toBe(false);
  }, 20000);
});
