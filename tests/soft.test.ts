import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { below, Soft } from '../src/core/soft';

describe('soft shapes', () => {
  const alpha = (s: Soft, x: number, y: number): number => s.data[(y * s.w + x) * 4 + 3] / 255;
  it('knows the Gauss curve', () => {
    for (const [x, p] of [
      [0, 0.5],
      [1, 0.8413],
      [-1, 0.1587],
      [2, 0.9772],
      [-3, 0.0013],
    ])
      expect(below(x)).toBeCloseTo(p, 2.5);
  });
  it('blurs a rectangle like a Gauss filter: half as strong on the edge, a quarter in the corner', () => {
    const s = new Soft(200, 120).rect(40, 30, 120, 60, 8, [28, 4, 4, 0.5]);
    expect(alpha(s, 100, 60)).toBeCloseTo(0.5, 1.7);
    expect((alpha(s, 39, 60) + alpha(s, 40, 60)) / 2).toBeCloseTo(0.25, 1.7);
    expect(alpha(s, 40, 30)).toBeGreaterThan(0.11);
    expect(alpha(s, 40, 30)).toBeLessThan(0.15);
    expect(alpha(s, 2, 2)).toBe(0);
    expect([...s.data.slice((60 * 200 + 100) * 4, (60 * 200 + 100) * 4 + 3)]).toEqual([28, 4, 4]);
  });
  it('lays one shape over the other', () => {
    const s = new Soft(60, 60).rect(5, 5, 50, 50, 2, [28, 4, 4, 0.5]).rect(10, 10, 40, 40, 2, [24, 3, 3, 0.55]);
    expect(alpha(s, 30, 30)).toBeCloseTo(1 - 0.5 * 0.45, 1.7);
  });
  it('draws the pads of a paw round and soft', () => {
    const s = new Soft(64, 64).oval(32, 40, 12, 10, 1.2, [246, 250, 255, 0.95]);
    expect(alpha(s, 32, 40)).toBeGreaterThan(0.93);
    expect((alpha(s, 43, 40) + alpha(s, 44, 40)) / 2).toBeCloseTo(0.475, 1);
    expect((alpha(s, 32, 49) + alpha(s, 32, 50)) / 2).toBeCloseTo(0.475, 1);
    expect(alpha(s, 32, 56)).toBeLessThan(0.01);
  });
  it('is used wherever a canvas filter would be: Safari has none', () => {
    const files = (d: string): string[] =>
        readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)])),
      // the terrain looks first whether there are filters and has a way without them
      bad = files('src').filter((f) => f.endsWith('.ts') && !/Terrain|dev/.test(f) && /\.filter = ['"`]/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
