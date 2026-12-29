import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Thinner } from '../src/world/Detail';

const ball = (): THREE.BufferGeometry => new THREE.SphereGeometry(1, 48, 32);
class Fake {
  onmessage?: (e: unknown) => void;
  onerror?: () => void;
  terminate(): void {}
}
type Answer = (w: Fake, id: number) => void;
/** Loads the thinner anew with a page around it; `answer` is what the helpers do with a question, without one there are none. */
async function thinner(answer: Answer | undefined, simplifier = true): Promise<Thinner> {
  vi.resetModules();
  vi.doMock('meshoptimizer/simplifier', async (real) => {
    if (!simplifier) throw new Error('lost on the way');
    return await real();
  });
  vi.stubGlobal(
    'Worker',
    class extends Fake {
      constructor() {
        super();
        if (!answer) throw new Error('no threads');
      }
      postMessage([id]: [number]): void {
        setTimeout(() => answer!(this, id));
      }
    },
  );
  return (await import('../src/world/Detail')).Thinner.create();
}

describe('helpers that fail', () => {
  afterEach(() => {
    vi.doUnmock('meshoptimizer/simplifier');
    vi.unstubAllGlobals();
  });
  const cases: [string, Answer | undefined][] = [
    ['cannot be hired', undefined],
    ['go on strike', (w) => w.onerror?.()],
    ['have no memory', (w, id) => w.onmessage?.({ data: [id, null] })],
  ];
  for (const [name, answer] of cases) {
    it(`${name}: the page thins out by itself`, async () => {
      const t = await thinner(answer),
        g = ball();
      await Promise.all([t.ahead(g, 1, [0.05]), t.ahead(ball(), 1, [0.05])]);
      expect(t.shape(g, 1, [0.05]).geo.length).toBe(2);
      await t.ahead(ball(), 1, [0.05]);
    });
    it(`${name}, and the stand-in is lost as well: everything stays as fine as it is`, async () => {
      const t = await thinner(answer, false),
        g = ball();
      await t.ahead(g, 1, [0.05]);
      const s = t.shape(g, 1, [0.05]);
      await t.aheadHull(s, 1, 0.05);
      expect(s.geo.length).toBe(1);
      expect(t.hull(s, 1, 0.05).idx.length).toBe(g.index!.count);
    });
  }
});
