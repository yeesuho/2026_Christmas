import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Line, NEED } from '../src/core/Net';
import { Progress } from '../src/core/Progress';

/** Runs the number at 60 pictures a second; `at` says what has happened by then. */
const watch = (ms: number, at: (t: number, p: Progress) => number): [number, number][] => {
  let files = 0;
  const p = new Progress(() => files),
    seen: [number, number][] = [];
  for (let t = 500; t <= ms; t += 1000 / 60) {
    files = at(t, p);
    seen.push([t, p.percent(t)]);
  }
  return seen;
};
/** The longest time without a new number, in milliseconds. */
const still = (seen: [number, number][]): number => {
  let from = seen[0][0],
    most = 0;
  seen.forEach(([t, n], i) => {
    if (i && n !== seen[i - 1][1]) from = t;
    most = Math.max(most, t - from);
  });
  return most;
};
/** Share of the time after which each part stood on a phone, as App.ts and World.ts have it. */
const PARTS = [0.06, 0.14, 0.22, 0.26, 0.38, 0.42, 0.48, 0.51, 0.53, 0.54, 0.55, 0.56, 0.59, 0.75, 0.78, 0.84, 0.88, 0.94, 0.985];

describe('the number on the curtain', () => {
  it('runs evenly on a phone, never back, and is not at 100 before everything is there', () => {
    const seen = watch(10000, (t, p) => {
      for (const s of PARTS) if (t >= s * 10000) p.at(s);
      return Math.min(1, t / 4000);
    });
    seen.forEach(([t, n], i) => {
      if (i) expect(n).toBeGreaterThanOrEqual(seen[i - 1][1]);
      expect(Math.abs(n - t / 100), `after ${Math.round(t)} ms`).toBeLessThan(13);
    });
    expect(still(seen)).toBeLessThan(400);
    expect(seen.at(-1)![1]).toBeGreaterThan(85);
    expect(seen.at(-1)![1]).toBeLessThan(100);
  });
  it('does not run far ahead when the files are there at once, as on a second visit', () => {
    const seen = watch(10000, (t, p) => {
      for (const s of PARTS) if (t >= s * 10000) p.at(s);
      return Math.min(1, t / 1000);
    });
    for (const [t, n] of seen) expect(n - t / 100, `after ${Math.round(t)} ms`).toBeLessThan(18);
    expect(still(seen)).toBeLessThan(700);
  });
  it('moves on a weak line, too, where the parts wait for their files', () => {
    // as measured with 3 Mbit/s: the people stand after 8 of 29 seconds, the next part only after 19
    const seen = watch(18600, (t, p) => {
      p.at(t < 3600 ? 0.06 : t < 7900 ? 0.14 : 0.22);
      const share = t < 8700 ? 0.06 * (t / 1000) : 0.52 + 0.033 * (t / 1000 - 8.7);
      return Math.floor(share * 82) / 82;
    });
    expect(still(seen)).toBeLessThan(1500);
    expect(seen.at(-1)![1]).toBeLessThan(55);
  });
  it('does not count on by itself when nothing arrives any more', () => {
    const seen = watch(120000, (_t, p) => (p.at(0.22), 0.4));
    // its part for the files, the rest for what is built, and the little it may run ahead
    expect(seen.at(-1)![1]).toBe(Math.floor(100 * (0.15 * 0.4 + 0.85 * 0.22 + 0.15)));
  });
  it('says 100 the moment everything is there, also after a while in the background', () => {
    const p = new Progress(() => 1);
    p.at(0.5);
    expect(p.percent(900)).toBeLessThan(100);
    // nobody asked for a minute
    expect(p.percent(60900)).toBeLessThan(100);
    p.at(1);
    expect(p.percent(60901)).toBe(100);
  });
  it('knows how many of the files have arrived, a given up one included', async () => {
    const l = new Line((url) => (url === 'gone' ? Promise.reject(new Error('gone')) : Promise.resolve(new ArrayBuffer(4))), []);
    expect(l.share).toBe(0);
    const all = ['a', 'b', 'gone', 'c'].map((u) => l.load(u, NEED.home).catch(() => 'given up'));
    expect(l.share).toBe(0);
    await all[0];
    expect(l.share).toBeGreaterThan(0);
    expect((await Promise.all(all))[2]).toBe('given up');
    expect(l.share).toBe(1);
  });
  it('hears of every part in the order in which they are built', () => {
    const app = readFileSync('src/core/App.ts', 'utf8'),
      world = readFileSync('src/world/World.ts', 'utf8'),
      of = (part: string): number => Number(new RegExp(`this\\.reach\\('${part}', ([\\d.]+)\\)`).exec(app)![1]),
      [, from, to] = /this\.progress\.at\(lerp\(([\d.]+), ([\d.]+), p\)\)/.exec(app)!.map(Number),
      steps = [...world.matchAll(/await step\(([\d.]+)\)/g)].map((m) => Number(m[1])),
      all = [
        of('hall'),
        of('people'),
        ...steps.map((s) => from + (to - from) * s),
        ...['built', 'warm', 'baked', 'ways', 'extras', 'ready'].map(of),
      ];
    expect(steps.at(-1)).toBe(1);
    expect(from).toBe(of('people'));
    all.forEach((s, i) => i && expect(s).toBeGreaterThan(all[i - 1]));
    expect(all.at(-1)).toBe(1);
  });
});
