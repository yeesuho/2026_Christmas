import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Save, STAR_IDS } from '../src/core/Save';
import { wrapAngle } from '../src/core/util';
import { CHURCH, FOLLOW, PLACES, type Arrow } from '../src/gameplay/Guide';
import type { Field, Way } from '../src/world/Field';
import { SPAN } from '../src/world/Lead';
import { village, type Village } from './village';

let V: Village;
beforeAll(async () => {
  V = await village();
  // in the piece this goes on in the background while the cat wakes up
  await V.world.finish(async () => undefined);
}, 30000);
const v = new THREE.Vector3(),
  lit = (least = 0.4): Arrow[] => V.play.guide.arrows.filter((a) => a.a > least),
  shaft = (): boolean => V.world.lead.shaft.visible,
  /** A point of the ground on the screen, or nothing if it is not in the picture. */
  spot = (x: number, y: number, z: number): THREE.Vector2 | undefined => {
    v.set(x, y, z).project(V.play.rig.cam);
    return v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 ? new THREE.Vector2(v.x, v.y) : undefined;
  },
  /** Seen from behind, the cat itself stands before it. */
  covered = (a: Arrow): boolean => {
    const e = V.play.rig.cam.position,
      c = V.cat.pos,
      l = Math.hypot(c.x - e.x, c.z - e.z),
      ux = (c.x - e.x) / l,
      uz = (c.z - e.z) / l,
      d = (a.x - e.x) * ux + (a.z - e.z) * uz;
    // its back is about 0.5 m high and 0.3 m wide
    return d > l && a.y + ((e.y - a.y) * (d - l)) / d < c.y + 0.5 && Math.abs((a.x - e.x) * uz - (a.z - e.z) * ux) < (0.15 * d) / l;
  },
  ray = new THREE.Raycaster(),
  floor = new THREE.Plane(new THREE.Vector3(0, 1, 0)),
  /** What somebody takes for the ground below a point of the screen. */
  ground = (p: THREE.Vector2): THREE.Vector3 | null => {
    ray.setFromCamera(p, V.play.rig.cam);
    floor.constant = -V.cat.pos.y;
    return ray.ray.intersectPlane(floor, new THREE.Vector3());
  };
/** The visitor begins anew: nothing found, nothing told. */
const fresh = (stars: readonly string[] = []): void => {
  const D = V.play.save.data;
  D.stars = [];
  D.endingArmed = true;
  D.endingSeen = D.led = false;
  D.guide = true;
  V.lines.length = 0;
  V.play.resetStars();
  for (const s of stars) {
    D.stars.push(s);
    V.world.starMeshes.get(s)!.visible = false;
  }
  const P = V.play as unknown as { missing: unknown; unfound(): unknown };
  P.missing = P.unfound();
};

describe('the way to the next star', () => {
  /** How high above the ground the arrows were, and whether one of them was in a wall. */
  const laid: { off: number; wall: boolean; at: string }[] = [],
    lie = (): void => {
      for (const a of lit(0.05)) {
        const { physics } = V.world,
          tie = Math.abs(Math.hypot(a.x - CONFIG.world.plaza.x, a.z - CONFIG.world.plaza.z) - CONFIG.world.rail) < 0.5 ? 0.1 : 0,
          y = (physics.bed(a.x, a.y + 0.4, a.z, 3) ?? NaN) + tie;
        laid.push({
          off: Number.isNaN(y) ? 99 : a.y - y,
          wall: physics.blockedAt(a.x, a.y + 0.26, a.z, 0.08, 0.3, true),
          at: `${V.play.guide.goal} ${a.x.toFixed(1)} ${a.y.toFixed(1)} ${a.z.toFixed(1)}`,
        });
      }
    };
  /**
   * Knows nothing but the picture: walks where the arrows on the screen point to, and to the star itself once it stands close before
   * him. Sees he neither, he goes on for a moment and then waits.
   */
  const follow = (
    first: boolean,
    most: number,
    stars = 99,
    fast = true,
  ): { order: string[]; ended: boolean; sec: number; metres: number; seen: number } => {
    const { play, cat, keys, run, world } = V,
      { rig } = play,
      order: string[] = [],
      last = cat.pos.clone();
    let ended = false,
      had = play.save.data.stars.length,
      sec = 0,
      blind = 0,
      metres = 0,
      seen = 0,
      way: number | undefined;
    play.onEnding = () => (ended = true);
    play.setView(first ? 'first' : 'third');
    const dt = 1 / 30;
    for (; sec < most && !ended && play.save.data.stars.length < stars; sec += dt) {
      let x = 0,
        z = 0,
        n = 0;
      for (const a of lit(0.35)) {
        if (!first && covered(a)) continue;
        const l = SPAN.z * a.size * 0.6,
          p = spot(a.x - a.dx * l, a.y, a.z - a.dz * l),
          q = spot(a.x + a.dx * l, a.y, a.z + a.dz * l),
          g = p && q && ground(p),
          h = g && ground(q);
        if (!g || !h) continue;
        h.sub(g).normalize();
        x += h.x;
        z += h.z;
        n++;
      }
      const star = world.stars.find(
        (s) => world.starMeshes.get(s.id)!.visible && s.p.distanceTo(cat.pos) < 3.9 && spot(s.p.x, s.p.y, s.p.z),
      );
      if (n) {
        way = Math.atan2(x, z);
        blind = 0;
        seen++;
      } else if (star) {
        way = Math.atan2(star.p.x - cat.pos.x, star.p.z - cat.pos.z);
        blind = 0;
      } else if ((blind += dt) > 0.6) way = undefined;
      keys.x = keys.y = 0;
      keys.run = fast;
      // through his own eyes he sees nothing but the wall before him: he looks round
      if (first && blind > 2.5) keys.x = 0.7;
      if (way !== undefined) {
        const d = wrapAngle(way - rig.heading);
        if (first) {
          keys.x = Math.abs(d) > 0.1 ? -Math.sign(d) * Math.min(1, Math.abs(d) * 1.6) : 0;
          keys.y = Math.abs(d) < 0.7 ? 1 : 0;
        } else {
          keys.x = -Math.sin(d);
          keys.y = Math.cos(d);
        }
      }
      run(dt, undefined, dt);
      if (Math.round(sec / dt) % 9 === 0) lie();
      metres += cat.pos.distanceTo(last);
      last.copy(cat.pos);
      const D = play.save.data.stars;
      if (D.length > had) order.push(D[(had = D.length) - 1]);
    }
    keys.x = keys.y = 0;
    keys.run = false;
    play.setView('third');
    play.onEnding = () => {};
    return { order, ended, sec, metres, seen };
  };
  for (const first of [false, true])
    it(`leads somebody who sees nothing but the arrows to all seven stars and to the ending: ${first ? 'first' : 'third'} person`, () => {
      V.put(CONFIG.nook.catX, 1.4, 0);
      fresh();
      laid.length = 0;
      const r = follow(first, 260),
        told = JSON.stringify(r);
      expect([...r.order].sort(), told).toEqual([...STAR_IDS].sort());
      expect(r.order[0]).toBe('home');
      expect(r.ended, told).toBe(true);
      // no wandering to and fro either
      expect(r.metres, told).toBeLessThan(560);
      // and all the time they lay on something, and not in anything
      expect(laid.length).toBeGreaterThan(1000);
      expect(laid.flatMap((q) => (q.wall ? q.at : [])).join('; ')).toBe('');
      const off = laid.filter((q) => Math.abs(q.off) > 0.03);
      expect(off.flatMap((q) => (Math.abs(q.off) > 0.12 ? `${q.at}: ${q.off}` : [])).join('; ')).toBe('');
      expect(off.length / laid.length).toBeLessThan(0.02);
    }, 40000);
  const only = (id: string): void => fresh(STAR_IDS.filter((s) => s !== id));
  it.each([
    ['past the church, whose doors open towards him', -20, -90, 'belfry', false, false],
    ['past them from the other side', 12, -72, 'cabin', false, false],
    ['out from between the posts of the bridge', 22.6, -51.5, 'trail', true, true],
    ['out from there at a walk', 22.6, -51.5, 'home', true, false],
    ['along the wall of the house', -48, 12, 'home', false, false],
  ] as const)('leads %s', (_, x, z, id, first, fast) => {
    V.put(x, z);
    only(id);
    Object.assign(V.play.guide, { roam: 9 });
    const r = follow(first, 75, STAR_IDS.length, fast);
    expect(r.order, JSON.stringify(r)).toEqual([id]);
  });
  it.each([
    [-72, 0, 'trail'],
    [-72, -36, 'trail'],
    [24, 12, 'home'],
    [36, 12, 'home'],
    [5.46, 0.29, 'home'],
    [0, -63, 'belfry'],
  ] as const)('lies still at (%d, %d) before somebody who stands there, on a slope and beside a wall as well', (x, z, id) => {
    const { put, run, play, cat } = V,
      G = play.guide,
      way = (G as unknown as { way: Way }).way,
      p = { x: 0, z: 0, dx: 0, dz: 1 };
    put(x, z);
    only(id);
    run(3); // the search
    way.at(1.6, p);
    put(x, z, Math.atan2(p.x - x, p.z - z));
    G.reset();
    Object.assign(G, { roam: 9.5 });
    cat.wake();
    run(4);
    expect(lit().filter((a) => spot(a.x, a.y, a.z)).length).toBeGreaterThanOrEqual(2);
    const were = G.arrows.map((a) => a.on);
    let turns = 0;
    run(3, () =>
      G.arrows.forEach((a, i) => {
        if (a.on !== were[i]) turns++;
        were[i] = a.on;
      }),
    );
    expect(turns).toBe(0);
  });
});

describe('which star', () => {
  it('is the one at home first, then the nearest on foot, and no other because of a few steps to and fro', () => {
    const { play, put, run, cat, world } = V,
      G = play.guide,
      at = (x: number, z: number): void => cat.place(x, world.floorAt(x, z) + 0.02, z, 0);
    put(1, 4);
    fresh();
    run(3);
    expect(G.goal).toBe('home');
    fresh(['home']);
    put(-8, -45);
    run(6); // all of them measured
    const fields = (G as unknown as { fields: Map<string, Field> }).fields,
      far = (id: string, x: number, z: number): number => {
        const F = fields.get(id)!;
        return F.far[F.cellAt(x, z)];
      };
    // half way between two of them, a few steps to one side and to the other, for half a minute
    let mid: [number, number] = [0, 0],
      least = Infinity;
    for (let k = 0; k < 40; k++) {
      const x = -4 - k * 0.7,
        z = -41 - k * 0.24,
        d = Math.abs(far('tree', x, z) - far('forest', x, z));
      if (d >= least) continue;
      least = d;
      mid = [x, z];
    }
    expect(least).toBeLessThan(4);
    put(...mid);
    G.reset();
    const goals: (string | undefined)[] = [];
    for (let k = 0; k < 40; k++) {
      cat.wake(); // or it falls asleep over it
      at(mid[0] + (k % 2 ? 3 : -3), mid[1]);
      run(0.75);
      if (G.goal !== goals[goals.length - 1]) goals.push(G.goal);
    }
    expect(goals).toHaveLength(1);
    // but whoever walks all the way to the other one is led there
    const other = goals[0] === 'tree' ? 'forest' : 'tree',
      p = world.stars.find((s) => s.id === other)!.p;
    at(p.x + 3, p.z + 4);
    run(3);
    expect(G.goal).toBe(other);
  });
  it('is the place in front of the church after the last one, and nowhere once the ending has been told', () => {
    const { play, put, run } = V,
      D = play.save.data;
    put(1.5, -45, Math.PI);
    fresh(STAR_IDS);
    run(14);
    expect(play.guide.goal).toBe(CHURCH);
    expect(lit().length).toBeGreaterThan(2);
    expect(shaft()).toBe(false);
    D.endingArmed = false;
    D.endingSeen = true;
    run(2);
    expect(play.guide.goal).toBeUndefined();
    expect(lit(0.01)).toHaveLength(0);
  });
});

describe('when', () => {
  const start = (): void => {
    V.put(9.2, 1.4, Math.PI);
    fresh(['home']);
  };
  it('lets him look round first, comes and stays while he follows', () => {
    const { run, go, cat } = V;
    start();
    run(9.5);
    expect(lit(0.01)).toHaveLength(0);
    run(2.5);
    expect(lit().length).toBeGreaterThanOrEqual(3);
    expect(lit().length).toBeLessThanOrEqual(5);
    expect(shaft()).toBe(true);
    go(12, -20);
    expect(cat.pos.z).toBeLessThan(-15);
    expect(lit().length).toBeGreaterThanOrEqual(3);
  });
  it('fades when he goes elsewhere on purpose, and comes back when he stands about', () => {
    const { run, keys, play } = V;
    start();
    run(12);
    // away from the village, uphill round the house
    play.rig.turnTo(0);
    keys.y = 1;
    run(7);
    expect(lit(0.01)).toHaveLength(0);
    expect(shaft()).toBe(false);
    run(1);
    expect(lit(0.01)).toHaveLength(0);
    keys.y = 0;
    run(8);
    expect(lit().length).toBeGreaterThanOrEqual(2); // a pine stands where the others would be
  });
  it('comes back for whoever wanders about without coming closer to any star', () => {
    const { run, keys, play } = V;
    start();
    run(12);
    play.rig.turnTo(0);
    keys.y = 1;
    run(7);
    expect(lit(0.01)).toHaveLength(0);
    // round and round, never at rest
    let t = 0;
    for (; t < 40 && !lit().length; t += 0.5) {
      keys.x = Math.sin(t * 1.3);
      keys.y = Math.cos(t * 1.3);
      run(0.5);
    }
    expect(t).toBeGreaterThan(8);
    expect(t).toBeLessThan(30);
  });
  it('takes the line that explains the arrows away together with them', () => {
    const { run, keys, play } = V,
      ui = play.ui as unknown as { line: string; clearCaption?(t: string): void },
      gone: [string, number][] = [];
    start();
    run(12);
    ui.line = FOLLOW;
    ui.clearCaption = (t) => {
      gone.push([t, play.guide.k]);
      ui.line = '';
    };
    run(2);
    expect(gone).toHaveLength(0);
    play.rig.turnTo(0);
    keys.y = 1;
    run(7);
    expect(gone).toEqual([[FOLLOW, 0]]);
    delete ui.clearCaption;
  });
  it('stays while he slips on the ice', () => {
    const { run, put, cat, world, play } = V,
      p = world.stars.find((s) => s.id === 'lake')!.p;
    put(p.x - 9, p.z, Math.PI / 2);
    fresh(['home']);
    Object.assign(play.guide, { roam: 9 });
    run(3);
    expect(lit().length).toBeGreaterThan(1);
    cat.startSlip();
    let least = 1;
    run(2, () => (least = Math.min(least, play.guide.k)));
    expect(cat.slipping).toBeGreaterThan(0);
    expect([least, shaft()]).toEqual([1, true]);
    run(2);
  });
  it('turns before the lens when the open door stands between the lens and the way', () => {
    const { run, put, cat, world, play } = V,
      { cam } = play.rig,
      d = new THREE.Vector3();
    put(4.32, 2.48, 3.12);
    cat.place(4.32, 0.02, 2.48, 3.12);
    fresh(['home']);
    Object.assign(play.guide, { roam: 9 });
    run(4);
    const free = lit().filter((a) => {
      d.set(a.x, a.y + 0.04, a.z).sub(cam.position);
      const l = d.length();
      return spot(a.x, a.y, a.z) && world.physics.ray(cam.position, d.divideScalar(l), l) > l - 0.2;
    });
    expect(free.length).toBeGreaterThan(1);
  });
  it('leaves the last steps to the star itself', () => {
    const { run, world, put } = V,
      p = world.stars.find((s) => s.id === 'lake')!.p;
    put(p.x - 9, p.z, Math.PI / 2);
    fresh(['home']);
    run(12);
    expect(V.play.guide.goal).toBe('lake');
    expect(lit().length).toBeGreaterThanOrEqual(3);
    V.cat.place(p.x - 2.4, world.floorAt(p.x - 2.4, p.z) + 0.02, p.z, Math.PI / 2);
    run(1.5);
    expect(lit(0.01)).toHaveLength(0);
  });
  /** What he may be busy with; each begins with arrows on the ground and lasts at least two seconds. */
  const inner = (): {
      bellT: number;
      notices: { turn: { start(): void } };
      gift: { open(): void };
      fish(): void;
      hopTo(x: number, y: number, z: number, yaw: number): void;
    } => V.play as never,
    busy: [string, () => void, (() => void)?][] = [
      ['rests', () => V.cat.sit()],
      ['sleeps', () => V.cat.sleep()],
      ['is petted', () => V.play.pet()],
      ['rolls', () => (V.play.rollHeld = true), () => (V.play.rollHeld = false)],
      ['strolls by itself', () => V.play.setStroll(true), () => V.play.setStroll(false)],
      ['is led back at the edge', () => inner().notices.turn.start()],
      ['is on its way to something it was sent to', () => V.cat.goTo(13, -8, false, () => undefined), () => V.cat.stop()],
      ['has rung the bell three times', () => (inner().bellT = 0)],
      ['hides in the present', () => inner().gift.open()],
      ['looks into the hole in the ice', () => inner().fish()],
    ];
  for (const [what, begin, end] of busy)
    it(`keeps silent while the cat ${what}`, () => {
      const { run } = V;
      start();
      Object.assign(V.play.guide, { roam: 9 });
      run(3);
      expect(lit().length).toBeGreaterThan(0);
      begin();
      let worst = 0;
      run(0.5);
      run(1, () => (worst = Math.max(worst, ...V.play.guide.arrows.map((a) => a.a), shaft() ? 1 : 0)));
      expect(worst).toBe(0);
      end?.();
      V.play.settle();
      V.play.active = true;
    });
  it('leaves nothing behind for the ending, the hall and the next visit', () => {
    const { run, play } = V;
    start();
    run(12);
    expect([V.world.lead.arrows.visible, shaft()]).toEqual([true, true]);
    play.settle(true);
    expect(lit(0.001)).toHaveLength(0);
    expect([V.world.lead.arrows.visible, shaft()]).toEqual([false, false]);
    play.disband();
    play.active = true;
    run(8);
    expect(lit(0.01)).toHaveLength(0);
  });
});

describe('what goes with it', () => {
  it('says once what the arrows are, and names the next place with every star but the first and the last', () => {
    const { run, put, lines, world, cat, play } = V;
    put(9.2, 1.4, Math.PI);
    fresh();
    lines.length = 0;
    run(20);
    expect(lines).toEqual([FOLLOW]);
    play.guide.reset();
    run(15);
    expect(lines).toEqual([FOLLOW]);
    lines.length = 0;
    for (const id of ['home', 'tree', 'belfry']) {
      const { p } = world.stars.find((s) => s.id === id)!;
      cat.place(p.x, p.y - 0.3, p.z, 0);
      run(0.1);
    }
    expect(lines).toEqual([
      '별 하나를 찾았어요. 일곱\u00a0개를\u00a0모으면 좋은 일이 생겨요.',
      `별 2개를 찾았어요. 다음 별은 ${PLACES.belfry} 반짝여요.`,
      expect.stringMatching(/^별 3개를 찾았어요\. 다음 별은 .+ 반짝여요\.$/),
    ]);
    expect(Object.keys(PLACES).sort()).toEqual([...STAR_IDS].sort());
  });
  it('is gone altogether when it is switched off, words included', () => {
    const { run, put, lines, world, cat, play } = V;
    put(9.2, 1.4, Math.PI);
    fresh(['home']);
    run(12);
    play.save.data.guide = false;
    run(1);
    expect([lit(0.001).length, shaft()]).toEqual([0, false]);
    run(20);
    expect(lit(0.001)).toHaveLength(0);
    lines.length = 0;
    const { p } = world.stars.find((s) => s.id === 'tree')!;
    cat.place(p.x, p.y - 0.3, p.z, 0);
    run(0.1);
    expect(lines).toEqual(['별 2개를 찾았어요.']);
    put(9.2, 1.4, Math.PI);
    play.save.data.guide = true;
    run(3);
    expect(lit().length).toBeGreaterThanOrEqual(3);
  });
  it('is on for whoever comes back with data from before there was a switch, and stays as it was chosen', () => {
    const old = { v: 1, stars: ['tree'], eggs: ['09'], muted: true, music: false, view: 'first', visited: true },
      m = new Map([[CONFIG.storageKey as string, JSON.stringify(old)]]),
      store = {
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, s: string) => void m.set(k, s),
        removeItem: (k: string) => void m.delete(k),
      },
      a = new Save(store);
    expect([a.data.guide, a.data.led, a.data.stars, a.data.muted]).toEqual([true, false, ['tree'], true]);
    a.set('guide', false);
    a.resetProgress();
    const b = new Save(store);
    expect([b.data.guide, b.data.stars]).toEqual([false, []]);
  });
  it('does not stream when movements are to be kept calm', () => {
    const { run, put, play, world } = V,
      light = (world.lead as unknown as { way: { getZ(i: number): number } }).way,
      swing = (): number => {
        let lo = Infinity,
          hi = 0;
        const i = play.guide.arrows.findIndex((a) => a.a > 0.99);
        run(2, () => {
          lo = Math.min(lo, light.getZ(i));
          hi = Math.max(hi, light.getZ(i));
        });
        return hi - lo;
      };
    put(9.2, 1.4, Math.PI);
    fresh(['home']);
    run(13);
    expect(swing()).toBeGreaterThan(0.5);
    play.calm = true;
    run(0.1);
    expect(swing()).toBeLessThan(0.01);
    play.calm = false;
  });
  it('searches in small portions, and never again when he strays', () => {
    const { run, put, play, go } = V,
      G = play.guide as unknown as { portion: number; fields: Map<string, Field> };
    put(9.2, 1.4, Math.PI);
    fresh();
    G.fields.clear();
    const took: number[] = [],
      seen = new Set<Field>();
    let frames = 0,
      most = 0;
    run(12, () => {
      if (G.portion) frames++;
      most = Math.max(most, G.portion);
      for (const f of G.fields.values()) {
        if (seen.has(f)) continue;
        seen.add(f);
        const w = f.work.bind(f);
        f.work = (n, ms) => {
          const t = performance.now(),
            r = w(n, ms);
          took.push(performance.now() - t);
          return r;
        };
      }
    });
    expect(G.fields.size).toBe(7);
    expect([...G.fields.values()].every((f) => f.ready)).toBe(true);
    expect(most).toBeLessThanOrEqual(1500);
    expect(frames).toBeGreaterThan(100);
    took.sort((a, b) => a - b);
    expect(took[Math.floor(took.length * 0.95)]).toBeLessThan(1);
    go(20, 5, true, 6);
    expect([G.portion, G.fields.size]).toEqual([0, 7]);
  });
});
