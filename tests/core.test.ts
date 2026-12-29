import { describe, expect, it } from 'vitest';
import { CONFIG, type StateName } from '../src/config';
import { EGG_IDS, STAR_IDS, Save } from '../src/core/Save';
import { autoQuality, FLOW } from '../src/core/App';
import { damp, dampAngle, rng, wrapAngle } from '../src/core/util';
import { framing, MuseumView, wallHalfAngle } from '../src/museum/MuseumView';
import { FRAME_OUTER } from '../src/museum/Museum';
import { approach } from '../src/cinematics/Portal';

const memory = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};
const ASPECTS = {
  'pc 16:9': 16 / 9,
  'pc 16:10': 1.6,
  'ultrawide 21:9': 21 / 9,
  'tablet 3:4': 0.75,
  'tablet 4:3': 4 / 3,
  'phone portrait': 390 / 844,
  'phone landscape': 844 / 390,
};

describe('state flow', () => {
  it('runs the whole story in order', () => {
    const story: StateName[] = [
      'BOOT',
      'LOADING',
      'MUSEUM',
      'PORTAL_TRANSITION',
      'INTERIOR_REVEAL',
      'CAT_AWAKENING',
      'FREE_EXPLORATION',
      'SECRET_ENDING',
      'MUSEUM_RETURN',
    ];
    for (let i = 1; i < story.length; i++) expect(FLOW[story[i - 1]]).toContain(story[i]);
  });
  it('re-enters through the painting after the ending and never restarts the ending by itself', () => {
    expect(FLOW.MUSEUM_RETURN).toContain('PORTAL_TRANSITION');
    expect(FLOW.MUSEUM_RETURN).not.toContain('SECRET_ENDING');
    for (const s of Object.keys(FLOW) as StateName[]) if (s !== 'FREE_EXPLORATION') expect(FLOW[s]).not.toContain('SECRET_ENDING');
  });
  it('ignores a second click during the transition', () => {
    expect(FLOW.PORTAL_TRANSITION).not.toContain('PORTAL_TRANSITION');
    expect(FLOW.INTERIOR_REVEAL).not.toContain('PORTAL_TRANSITION');
  });
});

describe('opening composition', () => {
  const D = Math.abs(CONFIG.museum.card.z);
  for (const [name, a] of Object.entries(ASPECTS)) {
    it(`${name}: no wall corner in view`, () => {
      const f = framing(a),
        half = Math.atan(Math.tan((f.vfov * Math.PI) / 360) * a);
      expect(half).toBeLessThan(wallHalfAngle());
    });
    it(`${name}: the whole frame fits`, () => {
      const f = framing(a),
        t = Math.tan((f.vfov * Math.PI) / 360) * D;
      expect(FRAME_OUTER.w).toBeLessThan(2 * t * a);
      expect(FRAME_OUTER.h).toBeLessThan(2 * t);
    });
  }
  it('gives the frame 40–50% of the width on a PC and 85–90% on a portrait phone', () => {
    const share = (a: number): number => FRAME_OUTER.w / (2 * Math.tan((framing(a).vfov * Math.PI) / 360) * D * a);
    expect(share(16 / 9)).toBeGreaterThan(0.395);
    expect(share(16 / 9)).toBeLessThan(0.5);
    expect(share(390 / 844)).toBeGreaterThan(0.85);
    expect(share(390 / 844)).toBeLessThan(0.905);
  });
  it('turns a full circle, stops at ±80° and never moves the viewer', () => {
    const v = new MuseumView();
    v.resize(1.6);
    v.home();
    const p = v.cam.position.clone();
    v.drag(40000, 90000, 800);
    for (let i = 0; i < 600; i++) v.update(1 / 60);
    expect(Math.abs(v.yaw)).toBeGreaterThan(Math.PI * 2);
    expect(v.pitch).toBeCloseTo((80 * Math.PI) / 180, 3);
    expect(v.cam.position.distanceTo(p)).toBe(0);
  });
});

describe('portal', () => {
  it('only ever moves forwards', () => {
    let last = approach(0);
    for (let t = 0.02; t <= 10; t += 0.02) {
      const v = approach(t);
      expect(v).toBeLessThanOrEqual(last + 1e-6);
      last = v;
    }
  });
  it('passes the picture plane between 6 and 7 seconds', () => {
    expect(approach(6)).toBeGreaterThan(0);
    expect(approach(7)).toBeLessThan(0);
  });
  it('lasts ten seconds', () => expect(CONFIG.portal.duration).toBe(10));
});

describe('save data', () => {
  it('has seven stars and fifteen discoveries', () => {
    expect(STAR_IDS).toHaveLength(7);
    expect(EGG_IDS).toHaveLength(15);
  });
  it('survives a reload', () => {
    const s = memory(),
      a = new Save(s);
    a.addStar('lake');
    a.addEgg('07');
    a.set('muted', true);
    const b = new Save(s);
    expect(b.data.stars).toEqual(['lake']);
    expect(b.data.eggs).toEqual(['07']);
    expect(b.data.muted).toBe(true);
  });
  it('counts a star once and refuses unknown ones', () => {
    const a = new Save(memory());
    expect(a.addStar('tree')).toBe(true);
    expect(a.addStar('tree')).toBe(false);
    expect(a.addStar('nope')).toBe(false);
    expect(a.data.stars).toHaveLength(1);
  });
  it('starts clean from damaged or foreign data', () => {
    for (const raw of ['{oops', '[]', '{"v":9}', '{"v":1,"stars":["x","lake","lake"],"quality":"max","muted":"yes"}']) {
      const d = new Save(memory({ [CONFIG.storageKey]: raw })).data;
      expect(d.quality).toBe('auto');
      expect(d.muted).toBe(false);
      expect(d.stars.length).toBeLessThanOrEqual(1);
    }
  });
  it('keeps working when storage is blocked', () => {
    const bad = {
      getItem: () => {
        throw new Error('x');
      },
      setItem: () => {
        throw new Error('x');
      },
      removeItem: () => {},
    };
    const a = new Save(bad);
    expect(() => a.addStar('home')).not.toThrow();
    expect(a.data.stars).toEqual(['home']);
  });
  it('reset clears discoveries but not preferences', () => {
    const a = new Save(memory());
    STAR_IDS.forEach((s) => a.addStar(s));
    expect(a.allStars).toBe(true);
    a.set('quality', 'low');
    a.set('endingSeen', true);
    a.resetProgress();
    expect(a.data.stars).toEqual([]);
    expect(a.data.endingSeen).toBe(false);
    expect(a.data.quality).toBe('low');
  });
});

describe('quality', () => {
  it('chooses sensible defaults', () => {
    expect(autoQuality('Mozilla iPhone Mobile', true, 6, 0, 'Apple GPU')).toBe('medium');
    expect(autoQuality('Android Mobile', true, 8, 2, 'Adreno')).toBe('low');
    expect(autoQuality('Windows', false, 8, 8, 'NVIDIA GeForce GTX 1650')).toBe('high');
    expect(autoQuality('Windows', false, 8, 8, 'Intel(R) UHD Graphics 630')).toBe('medium');
    expect(autoQuality('Windows', false, 8, 8, 'SwiftShader')).toBe('low');
  });
  it('never turns the optional extras on in the low setting', () => {
    const l = CONFIG.quality.low;
    expect(l.dof).toBe(false);
    expect(l.reflect).toBe(0);
    expect(l.msaa).toBe(0);
  });
});

describe('maths', () => {
  it('wraps angles into (-π, π]', () => {
    for (let a = -20; a < 20; a += 0.37) {
      const w = wrapAngle(a);
      expect(Math.abs(w)).toBeLessThanOrEqual(Math.PI + 1e-9);
      expect(Math.sin(w)).toBeCloseTo(Math.sin(a), 6);
      expect(Math.cos(w)).toBeCloseTo(Math.cos(a), 6);
    }
  });
  it('damps independently of frame rate', () => {
    let a = 0,
      b = 0;
    for (let i = 0; i < 30; i++) a = damp(a, 1, 4, 1 / 30);
    for (let i = 0; i < 144; i++) b = damp(b, 1, 4, 1 / 144);
    expect(a).toBeCloseTo(b, 6);
  });
  it('turns the short way round', () => expect(dampAngle(3, -3, 5, 0.1)).toBeGreaterThan(3));
  it('builds the same world every visit', () => {
    const a = rng(7),
      b = rng(7);
    for (let i = 0; i < 50; i++) expect(a()).toBe(b());
  });
});
