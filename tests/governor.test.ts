import { describe, expect, it } from 'vitest';
import { Beat, Governor, type Span } from '../src/core/Governor';

interface Run {
  ratios: number[];
  /** Moments (s) at which a lower quality was asked for. */
  asked: number[];
}
const PC: Span = { least: 0.9, first: 1.5, most: 1.5 },
  PHONE: Span = { least: 0.9, first: 1.25, most: 1.6 };
/** Plays `sec` seconds on a device whose frames take `ms(ratio)`; `work` is the processor's part in milliseconds. */
function run(g: Governor, sec: number, ms: (ratio: number) => number, work = 3): Run {
  const out: Run = { ratios: [], asked: [] };
  for (let t = 0; t < sec;) {
    // a display shows a frame only at its next refresh
    const dt = (Math.ceil((ms(g.ratio) - 0.01) / (1000 / 60)) * (1000 / 60)) / 1000;
    if (g.tick(dt, work / 1000)) out.asked.push(t);
    out.ratios.push(g.ratio);
    t += dt;
  }
  return out;
}
const changes = (s: number[]): number => s.filter((v, i) => i && v !== s[i - 1]).length;

describe('Governor', () => {
  it('leaves a fluid picture alone', () => {
    const r = run(new Governor(60, PC), 120, () => 9);
    expect(changes(r.ratios)).toBe(0);
    expect(r.ratios[0]).toBe(1.5);
    expect(r.asked).toEqual([]);
  });

  it('draws fewer pixels until the picture is fluid, in small steps, and then stays calm', () => {
    const g = new Governor(60, PC),
      r = run(g, 180, (s) => 4 + 8.4 * s * s);
    expect(g.fps).toBeGreaterThan(51);
    expect(g.ratio).toBeLessThan(1.35);
    expect(g.ratio).toBeGreaterThanOrEqual(0.9);
    for (let i = 1; i < r.ratios.length; i++) expect(Math.abs(r.ratios[i] - r.ratios[i - 1])).toBeLessThanOrEqual(0.15 + 1e-9);
    expect(r.asked).toEqual([]);
  });

  it('finds out how much a phone can afford, and does not go on trying what made it stutter', () => {
    const g = new Governor(60, PHONE),
      // fluid up to a ratio of about 1.4
      r = run(g, 900, (s) => 3 + 6.9 * s * s),
      late = r.ratios.slice(Math.floor(r.ratios.length / 2));
    expect(Math.max(...r.ratios)).toBeGreaterThan(1.32);
    expect(g.ratio).toBeGreaterThan(1.25);
    // the first half may probe; later it hardly ever does
    expect(changes(late)).toBeLessThanOrEqual(6);
    expect(late.filter((v) => 3 + 6.9 * v * v > 16.7).length / late.length).toBeLessThan(0.02);
  });

  it('uses the finest picture on a fast phone', () => {
    const g = new Governor(60, PHONE);
    run(g, 120, () => 8);
    expect(g.ratio).toBeCloseTo(1.6);
  });

  it('asks for a lower quality when the fewest pixels are not enough', () => {
    const g = new Governor(60, PC),
      r = run(g, 60, (s) => 10 + 27 * s * s);
    expect(g.ratio).toBeCloseTo(0.9);
    expect(r.asked.length).toBeGreaterThan(0);
    expect(r.asked[0]).toBeLessThan(30);
  });

  it('never goes below what looks clean', () => {
    const g = new Governor(60, PHONE);
    run(g, 60, (s) => 10 + 60 * s * s);
    expect(g.ratio).toBeGreaterThanOrEqual(0.9 - 1e-9);
  });

  it('gives the resolution back on a display that is capped at 30 Hz', () => {
    const g = new Governor(60, PHONE),
      r = run(g, 600, () => 1000 / 30, 6);
    expect(g.ratio).toBe(1.25);
    expect(r.asked).toEqual([]);
    // tried now and then for a few seconds, ever more rarely
    expect(r.ratios.filter((s) => s < 1.25).length / r.ratios.length).toBeLessThan(0.06);
    expect(changes(r.ratios)).toBeLessThanOrEqual(15);
  });

  it('asks for a lower quality when the processor is the bottleneck, at full resolution', () => {
    const g = new Governor(60, PHONE),
      r = run(g, 60, () => 42, 38);
    expect(r.asked.length).toBeGreaterThan(0);
    expect(g.ratio).toBe(1.25);
  });

  it('ignores single hitches and a tab that slept', () => {
    const g = new Governor(60, PC);
    for (let i = 0; i < 6000; i++) {
      expect(g.tick(i % 200 === 0 ? 0.09 : i % 777 === 0 ? 4 : 1 / 60)).toBe(false);
      expect(g.ratio).toBe(1.5);
    }
  });

  it('knows every place by itself', () => {
    const g = new Governor(60, { least: 1.3, first: 2, most: 2 }, 'hall');
    run(g, 10, () => 9);
    g.enter('open', PHONE);
    expect(g.ratio).toBe(1.25);
    run(g, 40, (s) => 3 + 14 * s * s);
    const open = g.ratio;
    expect(open).toBeLessThan(1.1);
    g.enter('hall', { least: 1.3, first: 2, most: 2 });
    expect(g.ratio).toBe(2);
    g.enter('open', PHONE);
    expect(g.ratio).toBe(open);
    // another quality: what was learned is forgotten, the picture itself does not jump
    g.reset(60);
    expect(g.ratio).toBe(open);
    g.enter('hall', { least: 1, first: 1.5, most: 1.5 });
    expect(g.ratio).toBe(1.5);
  });
});

it('starts a level that somebody has chosen with the resolution of that level', () => {
  const best: Span = { least: 1.2, first: 2, most: 2 };
  for (const [fresh, ratio] of [
    [false, 1.25],
    [true, 2],
  ] as const) {
    const g = new Governor(60, PHONE, 'open');
    g.reset(60, fresh);
    g.enter('open', best);
    expect(g.ratio).toBe(ratio);
  }
});

describe('Beat', () => {
  /** Pictures per second on a display of `hz`, after it has been measured. */
  const drawn = (hz: number, jitter = 0): { fps: number; even: boolean } => {
    const b = new Beat(60);
    let t = 5,
      n = 0;
    const at: number[] = [];
    for (let i = 0; i < hz * 4; i++) {
      t += 1000 / hz;
      if (b.due(t + Math.sin(i * 7.1) * jitter) && i > hz) (at.push(i), n++);
    }
    const gaps = at.slice(1).map((v, i) => v - at[i]);
    return { fps: n / 3, even: gaps.every((g) => g === gaps[0]) };
  };
  it('draws every picture a normal display can show', () => {
    for (const hz of [30, 60, 75, 90]) expect(drawn(hz, 0.4)).toEqual({ fps: expect.closeTo(hz, -0.5), even: true });
  });
  it('counts a refresh that got lost behind a long picture as left out', () => {
    for (const ms of [6, 9, 13, 16]) {
      const b = new Beat(60),
        r = 1000 / 120;
      let t = 5,
        n = 0;
      while (t < 5000) {
        const due = b.due(t);
        if (due && t > 2000) n++;
        // the first second is light, then every picture takes `ms`, and refreshes that fall into it never come
        t += due && t > 1000 ? Math.ceil(ms / r) * r : r;
      }
      expect(n / 3, `${ms} ms`).toBeCloseTo(60, -0.5);
    }
  });
  it('takes every second one at 120 and 144 Hz', () => {
    expect(drawn(120, 0.4)).toEqual({ fps: expect.closeTo(60, -0.5), even: true });
    expect(drawn(144, 0.4)).toEqual({ fps: expect.closeTo(72, -0.5), even: true });
  });
});
