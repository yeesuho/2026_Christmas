import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { CameraRig, eyeFov } from '../src/core/CameraRig';
import { Save } from '../src/core/Save';
import { Notice } from '../src/ui/UI';
import type { World } from '../src/world/World';

describe('notices', () => {
  const stage = (): { n: Notice; seen: string[]; run: (s: number) => void } => {
    const seen: string[] = [],
      n = new Notice((l) => seen.push(l?.text ?? ''));
    return {
      n,
      seen,
      run: (s) => {
        for (let i = 0; i < Math.round(s * 60); i++) n.tick(1 / 60);
      },
    };
  };
  const line = (text: string, sec = 4): { text: string; sec: number; blink: boolean } => ({ text, sec, blink: false });
  it('fades by itself after its time', () => {
    const { n, seen, run } = stage();
    n.say(line('a', 2));
    run(1.9);
    expect(n.text).toBe('a');
    run(0.2);
    expect(n.text).toBe('');
    expect(seen).toEqual(['a', '']);
  });
  it('lets the old line leave before the new one appears', () => {
    const { n, seen, run } = stage();
    n.say(line('a'));
    n.say(line('b'));
    expect(seen).toEqual(['a', '']);
    expect(n.text).toBe('b');
    run(1);
    expect(seen).toEqual(['a', '', 'b']);
  });
  it('shows only the last of several lines that come at once', () => {
    const { n, seen, run } = stage();
    for (const t of ['a', 'b', 'c']) n.say(line(t));
    run(1);
    expect(seen).toEqual(['a', '', 'c']);
  });
  it('keeps an endless line until it is taken away, and only by its name', () => {
    const { n, run } = stage();
    n.say(line('a', Infinity));
    run(60);
    n.clear('other');
    expect(n.text).toBe('a');
    n.clear('a');
    expect(n.text).toBe('');
  });
  it('starts the time again when the same line is said twice', () => {
    const { n, run } = stage();
    n.say(line('a', 2));
    run(1.5);
    n.say(line('a', 2));
    run(1.5);
    expect(n.text).toBe('a');
  });
});

describe("the cat's eyes", () => {
  const across = (a: number): number => (2 * Math.atan(Math.tan((eyeFov(a) * Math.PI) / 360) * a) * 180) / Math.PI;
  it('sees wide enough on every screen without bending the edges', () => {
    for (const a of [390 / 844, 0.75, 4 / 3, 1.6, 16 / 9, 844 / 390, 21 / 9]) {
      expect(eyeFov(a)).toBeGreaterThanOrEqual(60);
      expect(eyeFov(a)).toBeLessThanOrEqual(92);
      expect(across(a)).toBeGreaterThan(50);
      expect(across(a)).toBeLessThan(113);
    }
    expect(eyeFov(16 / 9)).toBe(76);
  });
  /** An open field: nothing to hit, flat ground at y = 0. */
  const field = {
    physics: { sweep: (_o: unknown, _d: unknown, max: number) => max },
    terrain: { height: () => 0 },
    solids: { distance: () => 1e9 },
    pines: [],
  } as unknown as World;
  /** Returns by how much the camera went up and down in the last second; `bob` is the same for the head, at the rhythm of a gallop. */
  const ride = (rig: CameraRig, sec: number, speed = 0, yaw = 0, bob = 0): number => {
    const pos = new THREE.Vector3(),
      head = new THREE.Vector3(0, 0.41, 0.33);
    const n = Math.round(sec * 60);
    let lo = Infinity,
      hi = -Infinity;
    for (let i = 0; i < n; i++) {
      head.y = 0.41 + (bob / 2) * Math.sin((i / 60) * 17.5);
      rig.update(1 / 60, 16 / 9, pos, yaw, speed, speed > 0.4, false, head);
      if (i < n - 60) continue;
      lo = Math.min(lo, rig.cam.position.y);
      hi = Math.max(hi, rig.cam.position.y);
    }
    return hi - lo;
  };
  it('glides into the head in half a second and out again', () => {
    const rig = new CameraRig(field);
    rig.yaw = 0;
    rig.face(0);
    ride(rig, 1);
    expect(rig.cam.position.z).toBeLessThan(-2);
    rig.setFirst(true);
    ride(rig, 0.25);
    expect(rig.k).toBeGreaterThan(0.3);
    expect(rig.k).toBeLessThan(0.7);
    ride(rig, 0.3);
    expect(rig.k).toBe(1);
    ride(rig, 1);
    expect(rig.cam.position.y).toBeGreaterThan(0.42);
    expect(rig.cam.position.y).toBeLessThan(0.6);
    expect(rig.cam.position.z).toBeGreaterThan(0.2);
    // no roll, whatever happens
    expect(Math.abs(new THREE.Vector3(1, 0, 0).applyQuaternion(rig.cam.quaternion).y)).toBeLessThan(1e-6);
    rig.out = true;
    ride(rig, 0.6);
    expect(rig.k).toBe(0);
    expect(rig.cam.position.z).toBeLessThan(-2);
  });
  it('cuts in the dark instead when movements are to be kept calm', () => {
    const rig = new CameraRig(field);
    rig.reduce = true;
    ride(rig, 0.5);
    rig.setFirst(true);
    let mid = false,
      dark = 0;
    for (let i = 0; i < 60; i++) {
      ride(rig, 1 / 60);
      if (rig.k > 0 && rig.k < 1) mid = true;
      if (rig.k === 1) dark = Math.max(dark, rig.blink);
    }
    expect(mid).toBe(false);
    expect(dark).toBeGreaterThan(0.9);
    expect(rig.blink).toBe(0);
  });
  it('keeps the gallop out of the eyes', () => {
    const rig = new CameraRig(field);
    rig.setFirst(true);
    expect(ride(rig, 4, 5.6, 0, 0.18)).toBeLessThan(0.02);
    rig.reduce = true;
    expect(ride(rig, 4, 5.6, 0, 0.18)).toBeLessThan(0.012);
  });
  it("comes to rest on the cat's nose after a walk, unless the player looks elsewhere", () => {
    const walk = (look: number): number => {
      const rig = new CameraRig(field);
      rig.setFirst(true);
      rig.yaw = 0;
      rig.face(0);
      ride(rig, 1);
      rig.follow = true;
      ride(rig, 0.2, 2.9, 0.8);
      rig.follow = false; // the goal is reached in the middle of the last turn
      rig.drag(look, 0, 720);
      ride(rig, 3, 0, 0.8);
      return rig.yaw;
    };
    expect(walk(0)).toBeCloseTo(0.8, 1);
    expect(walk(240)).toBeLessThan(0);
  });
  it('looks up at the sky longer than the camera behind the cat may', () => {
    const rig = new CameraRig(field);
    rig.setFirst(true);
    ride(rig, 1);
    rig.drag(0, -4000, 720);
    ride(rig, 1);
    expect(rig.pitch).toBeCloseTo(CONFIG.camera.eyes.minPitch, 2);
    expect(rig.skyTime).toBeGreaterThan(0.5);
    rig.setFirst(false);
    ride(rig, 1);
    expect(rig.pitch).toBeGreaterThanOrEqual(CONFIG.camera.minPitch - 1e-3);
  });
});

describe('the camera behind the cat', () => {
  type V3 = { x: number; y: number; z: number };
  /** Upright walls, each a line on the ground that solid ground lies behind: [distance from the middle, direction it faces]. */
  const room = (...walls: [number, number][]): World =>
    ({
      physics: {
        sweep: (o: V3, d: V3, max: number, r: number) => {
          let hit = max;
          for (const [off, a] of walls) {
            const n = [Math.sin(a), Math.cos(a)],
              into = d.x * n[0] + d.z * n[1],
              gap = off - r - (o.x * n[0] + o.z * n[1]);
            if (into > 1e-6) hit = Math.min(hit, Math.max(0, gap / into));
          }
          return hit;
        },
      },
      terrain: { height: () => 0 },
      solids: { distance: () => 1e9 },
      pines: [],
    }) as unknown as World;
  /** Lets it run for `sec` seconds; the cat walks along z at `speed`. Returns the fastest move of the lens against the cat. */
  const run = (rig: CameraRig, sec: number, o: { pos?: THREE.Vector3; yaw?: number; speed?: number } = {}): number => {
    const { pos = new THREE.Vector3(), yaw = 0, speed = 0 } = o,
      last = rig.cam.position.clone();
    let peak = 0;
    for (let i = 0; i < sec * 60; i++) {
      pos.z += (speed / 60) * Math.cos(yaw);
      last.z += (speed / 60) * Math.cos(yaw);
      rig.update(1 / 60, 16 / 9, pos, yaw, speed, speed > 0.4, false);
      if (i > 2) peak = Math.max(peak, rig.cam.position.distanceTo(last) * 60);
      last.copy(rig.cam.position);
    }
    return peak;
  };
  it('keeps the whole cat in the picture when it stands with its back to a wall or in a corner', () => {
    for (const walls of [
      [[0.3, Math.PI]],
      [
        [0.3, Math.PI],
        [0.35, Math.PI / 2],
      ],
      [
        [0.35, Math.PI + 0.8],
        [0.35, Math.PI - 0.8],
      ],
    ] as [number, number][][]) {
      const rig = new CameraRig(room(...walls));
      rig.turnTo(0);
      run(rig, 3);
      const c = rig.cam.position;
      expect(Math.hypot(c.x, c.y - 0.4, c.z), JSON.stringify(walls)).toBeGreaterThan(1.5);
      // and not from inside the wall
      for (const [off, a] of walls) expect(c.x * Math.sin(a) + c.z * Math.cos(a)).toBeLessThan(off);
      const look = rig.cam.getWorldDirection(new THREE.Vector3()),
        to = new THREE.Vector3(0, 0.35, 0).sub(c).normalize();
      expect(look.angleTo(to)).toBeLessThan(0.2);
    }
  });
  it('goes straight behind the cat again as soon as there is room', () => {
    const rig = new CameraRig(room());
    rig.turnTo(0);
    run(rig, 3);
    expect(rig.cam.position.z).toBeLessThan(-2.5);
    expect(Math.abs(rig.cam.position.x)).toBeLessThan(0.05);
  });
  it('meets a wall quickly, but never from one picture to the next', () => {
    // running away from a wall and turning round before the next one: the wall comes between the lens and the cat
    const walls: [number, number][] = [],
      rig = new CameraRig(room(...walls)),
      late = room([0.6, Math.PI]);
    rig.turnTo(0);
    run(rig, 2);
    (rig as unknown as { world: World }).world = late;
    expect(run(rig, 2)).toBeLessThan(20);
  });
  it('hands the view over to a composed picture and takes it back in one glide', () => {
    const rig = new CameraRig(room()),
      at = new THREE.Vector3(0, 0.5, 2),
      p = new THREE.Vector3(0.4, 1.2, 4.5);
    rig.turnTo(0);
    run(rig, 1);
    rig.show({ p, at, fov: 36 });
    expect(run(rig, 2.2)).toBeLessThan(12);
    expect(rig.cam.position.distanceTo(p)).toBeLessThan(0.01);
    expect(rig.cam.fov).toBeCloseTo(36, 1);
    rig.show();
    expect(run(rig, 2.2)).toBeLessThan(12);
    expect(rig.cam.position.z).toBeLessThan(-2.5);
  });
});

describe('preferences', () => {
  it('remembers the view and the music, also when the discoveries are erased', () => {
    const m = new Map<string, string>(),
      store = {
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, v: string) => void m.set(k, v),
        removeItem: (k: string) => void m.delete(k),
      },
      a = new Save(store);
    expect([a.data.view, a.data.music]).toEqual(['third', true]);
    a.set('view', 'first');
    a.set('music', false);
    a.addStar('lake');
    a.resetProgress();
    const b = new Save(store);
    expect([b.data.view, b.data.music, b.data.stars.length]).toEqual(['first', false, 0]);
  });
});

describe('lettering', () => {
  const files = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)])),
    texts = ['index.html', ...files('src').filter((f) => f.endsWith('.ts') && !f.includes('dev'))];
  it('has every syllable that is shown (else run tools/fonts/subset.py again)', () => {
    const have = new Set(readFileSync('tools/fonts/glyphs.txt', 'utf8').trim()),
      missing = new Set(texts.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/[\u3131-\u318e\uac00-\ud7a3]/g)].map((m) => m[0])));
    for (const c of have) missing.delete(c);
    expect([...missing].join('')).toBe('');
  });
  it('is small, licensed and loaded from the start', () => {
    expect(statSync('public/fonts/gowun-batang.woff2').size).toBeLessThan(70_000);
    expect(readFileSync('public/fonts/OFL.txt', 'utf8')).toContain('SIL OPEN FONT LICENSE');
    expect(readFileSync('index.html', 'utf8')).toMatch(
      /<link rel="preload" as="font" href="\.\/fonts\/gowun-batang\.woff2"[^>]*crossorigin/,
    );
    expect(readFileSync('src/ui/style.css', 'utf8')).toContain("url('/fonts/gowun-batang.woff2')");
  });
});
