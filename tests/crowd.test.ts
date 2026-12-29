import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { castOf } from '../src/museum/cast';
import { Crowd, POSE, STEP, type Person } from '../src/museum/Crowd';
import { clearance, quiet, route, solid } from '../src/museum/Floor';
import { wrapAngle } from '../src/core/util';

/** How far one foot is in front of the other, along the way the person faces. */
const spread = (p: Person): number => {
  const [a, b] = p.gait.feet;
  return Math.abs((a.x - b.x) * Math.sin(p.yaw) + (a.z - b.z) * Math.cos(p.yaw));
};

function watch(n: number, minutes: number) {
  const c = new Crowd(castOf(n)),
    P = c.people,
    worst = { held: 0, near: 9, nearPair: '', stuck: 0, quiet: 9, wall: 9, slide: 0, twist: 0, spin: 0, jerk: 0 },
    held = P.map(() => 0),
    idle = P.map(() => 0),
    metres = P.map(() => 0),
    stops = P.map(() => 0),
    seen = P.map((p) => p.gait.feet.map((f) => ({ x: f.x, z: f.z, down: true }))),
    vel = P.map(() => [0, 0]);
  for (let t = 0; t < minutes * 60; t += STEP) {
    c.step();
    P.forEach((p, i) => {
      if (p.seated) return;
      const v = Math.hypot(p.vx, p.vz),
        striding = v < 0.08 && (p.walk > 0.3 || spread(p) > 0.22 * p.gait.leg);
      held[i] = striding ? held[i] + STEP : 0;
      worst.held = Math.max(worst.held, held[i]);
      idle[i] = p.path && v < 0.08 ? idle[i] + STEP : 0;
      worst.stuck = Math.max(worst.stuck, idle[i]);
      metres[i] += v * STEP;
      if (!p.path && p.clock < STEP * 1.5) stops[i]++;
      worst.quiet = Math.min(worst.quiet, quiet(p.x, p.z));
      worst.wall = Math.min(worst.wall, solid(p.x, p.z));
      worst.spin = Math.max(worst.spin, Math.abs(p.turn));
      worst.jerk = Math.max(worst.jerk, Math.hypot(p.vx - vel[i][0], p.vz - vel[i][1]) / STEP);
      vel[i][0] = p.vx;
      vel[i][1] = p.vz;
      p.gait.feet.forEach((f, k) => {
        const s = seen[i][k];
        if (f.u < 0 && s.down) worst.slide = Math.max(worst.slide, Math.hypot(f.x - s.x, f.z - s.z));
        if (f.u < 0) worst.twist = Math.max(worst.twist, Math.abs(wrapAngle(f.yaw - p.yaw)));
        s.down = f.u < 0;
        s.x = f.x;
        s.z = f.z;
      });
      for (let j = 0; j < P.length; j++) {
        if (j === i) continue;
        const d = Math.hypot(P[j].x - p.x, P[j].z - p.z);
        if (d < worst.near) {
          worst.near = d;
          worst.nearPair = `${i}-${j} at ${t.toFixed(1)}s`;
        }
      }
    });
  }
  return { worst, metres, stops, P };
}

describe('people in the hall, half an hour', () => {
  for (const n of [CONFIG.museum.visitors.high, CONFIG.museum.visitors.medium, CONFIG.museum.visitors.low])
    it(`${n} people`, () => {
      const { worst, metres, stops, P } = watch(n, 30);
      // never frozen in a stride
      expect(worst.held).toBeLessThanOrEqual(0.2);
      // never two people in one place
      expect(worst.near, worst.nearPair).toBeGreaterThan(0.55);
      expect(worst.stuck).toBeLessThan(12);
      // the view of the card and the visitor's own place stay empty, and nobody walks through walls or the bench
      expect(worst.quiet).toBeGreaterThan(0);
      expect(worst.wall).toBeGreaterThan(0.28);
      // a foot on the floor does not slide, and the knee is never wrung
      expect(worst.slide).toBeLessThan(1e-9);
      expect(worst.twist).toBeLessThan(1.25);
      // whoever has more than one place to be really tours the hall
      P.forEach((p, i) => {
        if (p.cast.stops.length < 2) return;
        expect(stops[i], `${i} ${p.cast.model}`).toBeGreaterThan(12);
        expect(metres[i], `${i} ${p.cast.model}`).toBeGreaterThan(40);
      });
    }, 60000);
});

describe('hall', () => {
  it('starts with everybody apart and nobody in front of the card', () => {
    for (let n = 1; n <= 13; n++) {
      const P = new Crowd(castOf(n)).people;
      for (const p of P) {
        if (!p.seated) expect(quiet(p.x, p.z)).toBeGreaterThan(0);
        for (const o of P) if (o !== p) expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeGreaterThan(0.75);
      }
    }
  });
  it('has a free place in front of every stop', () => {
    for (const c of castOf(99))
      for (const s of c.stops) if (s.clip !== 'sit') expect(clearance(...s.at), String(s.at)).toBeGreaterThan(0.45);
  });
  it('finds a way round the bench and through the door', () => {
    const p = route([-3, 4], [11, 5], [])!;
    expect(p.length).toBeGreaterThan(20);
    for (const q of p) expect(solid(...q)).toBeGreaterThan(0.34);
  });
  it('holds every pose exactly while time stands still', () => {
    const c = new Crowd(castOf(13));
    for (let i = 0; i < 700; i++) c.update(1 / 75);
    const a = c.people.map((p) => [...p.pose]);
    for (let i = 0; i < 200; i++) c.update(0);
    expect(c.people.map((p) => [...p.pose])).toEqual(a);
    c.update(1 / 75);
    c.people.forEach((p, i) => expect(Math.hypot(p.pose[POSE.x] - a[i][POSE.x], p.pose[POSE.z] - a[i][POSE.z])).toBeLessThan(0.04));
  });
});
