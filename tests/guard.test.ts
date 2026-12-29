import { describe, expect, it } from 'vitest';
import { Guard } from '../src/core/Guard';

const store = (): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

describe('Guard', () => {
  let t = 1e12;
  const now = (): number => t;
  it('is not worried by an orderly visit', () => {
    const s = store(),
      l = store();
    for (let i = 0; i < 4; i++) {
      const g = new Guard(s, l, now);
      expect(g.careful).toBe(false);
      g.beat();
      t += 30e3;
      g.beat();
      g.rest();
      t += 5e3;
    }
  });
  it('starts low after a page that crashed and was loaded again by the phone', () => {
    const s = store(),
      l = store();
    new Guard(s, l, now).beat();
    t += 3e3;
    expect(new Guard(s, l, now).careful).toBe(true);
    // and stays careful for a while, even in a new window
    t += 86400e3;
    expect(new Guard(store(), l, now).careful).toBe(true);
    t += 20 * 86400e3;
    expect(new Guard(store(), l, now).careful).toBe(false);
  });
  it('does not take a duplicated tab for a crash', () => {
    const s = store(),
      copy = store(),
      l = store(),
      g = new Guard(s, l, now);
    g.beat();
    copy.setItem('2026-christmas/run', s.getItem('2026-christmas/run')!);
    g.rest();
    t += 3e3;
    expect(new Guard(copy, l, now).careful).toBe(false);
  });
  it('gives a closed window the benefit of the doubt once', () => {
    const l = store();
    new Guard(store(), l, now).beat();
    t += 20e3;
    const second = new Guard(store(), l, now);
    expect(second.careful).toBe(false);
    second.beat();
    t += 20e3;
    expect(new Guard(store(), l, now).careful).toBe(true);
  });
  it('forgets a window that was closed long ago', () => {
    const l = store();
    for (let i = 0; i < 5; i++) {
      const g = new Guard(store(), l, now);
      expect(g.careful).toBe(false);
      g.beat();
      t += 3600e3;
    }
  });
  it('remembers a lost graphics card, and a visitor who chooses for himself', () => {
    const l = store();
    const g = new Guard(store(), l, now);
    expect(g.lost()).toBe(false);
    g.rest();
    t += 20e3;
    const next = new Guard(store(), l, now);
    expect(next.careful).toBe(true);
    expect(next.lost()).toBe(true); // loading once more would not help
    new Guard(store(), l, now).forgive();
    expect(new Guard(store(), l, now).careful).toBe(false);
  });
  it('lives without any storage', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } }; // prettier-ignore
    const g = new Guard(broken, broken, now);
    expect(g.careful).toBe(false);
    g.beat();
    g.rest();
    g.lost();
  });
});
