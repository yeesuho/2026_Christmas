import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Audio, pawSounds, type Ground } from '../src/core/Audio';
import { carolFor, pieceAt, type Score } from '../src/core/Music';
import { findOffset, Shuffle, type Index } from '../src/core/Sprites';
import { rng } from '../src/core/util';
import { Crowd } from '../src/museum/Crowd';
import { castOf } from '../src/museum/cast';
import { Footfalls } from '../src/museum/HallSound';

const DIR = 'public/audio',
  index = JSON.parse(readFileSync(`${DIR}/index.json`, 'utf8')) as Index,
  music = JSON.parse(readFileSync(`${DIR}/music.json`, 'utf8')) as Record<string, Score>;
const files = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));
const size = (f: string): number => statSync(`${DIR}/${f}`).size;

describe('sound files', () => {
  it('stay small: the hall below 600 KB, all effects below 2.5 MB', () => {
    expect(size('hall.mp3')).toBeLessThan(600 * 1024);
    expect(Object.keys(index.files).reduce((s, f) => s + size(`${f}.mp3`), 0)).toBeLessThan(2.5 * 1024 * 1024);
  });
  it('hold every sound the piece asks for', () => {
    const src = files('src')
        .filter((f) => f.endsWith('.ts') && !/[\\/]dev[\\/]/.test(f))
        .map((f) => readFileSync(f, 'utf8'))
        .join('\n'),
      played = [...src.matchAll(/\.play\(\s*'([a-z_]+)'/g)].map((m) => m[1]),
      looped = [...src.matchAll(/\.loop\(\s*'([a-z_]+)(?:#\w+)?'/g)].map((m) => m[1]);
    expect(played.length).toBeGreaterThan(30);
    for (const n of played) expect(index.sounds[n]?.t, n).toBeTruthy();
    for (const n of looped) expect(index.sounds[n]?.loop, n).toBeTruthy();
    for (const n of ['door_home_close', 'door_church_close', 'hall_shoes', 'hall_heels']) expect(index.sounds[n]?.t, n).toBeTruthy();
  });
  it('keep a silent gap around single sounds and spare signal around loops', () => {
    const spans = new Map<string, [number, number, string][]>();
    for (const [n, e] of Object.entries(index.sounds)) {
      const l = spans.get(e.f) ?? spans.set(e.f, []).get(e.f)!;
      expect(e.g).toBeGreaterThan(0);
      if (e.loop) l.push([e.loop[0] - 0.1, e.loop[1] + 0.1, n]);
      else for (const [a, d] of e.t!) l.push([a, a + d, n]);
    }
    for (const [f, l] of spans) {
      l.sort((a, b) => a[0] - b[0]);
      expect(l[0][0], f).toBeGreaterThan(index.mark + 0.1);
      for (let i = 1; i < l.length; i++) expect(l[i][0] - l[i - 1][1], `${l[i - 1][2]} / ${l[i][2]}`).toBeGreaterThan(0.05);
      expect(l[l.length - 1][1], f).toBeLessThan(index.files[f].seconds);
    }
  });
  it('have enough different steps', () => {
    for (const n of ['snow_walk', 'snow_run', 'stone_paws', 'wood_paws', 'ice_paws', 'leaves_paws', 'hall_shoes', 'hall_heels'])
      expect(index.sounds[n].t!.length, n).toBeGreaterThanOrEqual(6);
  });
});

describe('carols', () => {
  it('come in pieces that exist and are of the agreed length', () => {
    for (const [n, s] of Object.entries(music)) {
      for (const [f] of s.parts) expect(existsSync(`${DIR}/${f}`), f).toBe(true);
      for (let i = 1; i < s.parts.length; i++) expect(s.parts[i][1]).toBeGreaterThan(s.parts[i - 1][1]);
      expect(s.parts[s.parts.length - 1][1], n).toBeLessThan(s.length);
    }
    expect(music.radio.length).toBeGreaterThan(60);
    expect(music.radio.length).toBeLessThan(100);
    expect(music.village.length).toBeGreaterThan(90);
    expect(music.village.length).toBeLessThan(150);
  });
  it('resume in the right piece', () => {
    const s = music.village;
    expect(pieceAt(s, 0)).toBe(0);
    s.parts.forEach(([, at], i) => expect(pieceAt(s, at + 1)).toBe(i));
    expect(pieceAt(s, s.length - 0.01)).toBe(s.parts.length - 1);
  });
  it('hand over at the door without sounding together', () => {
    expect(carolFor(true, 0, 0, true)).toBe('radio');
    expect(carolFor(true, 0, 0, false)).toBe('none');
    // a few steps outside the radio is still there, through the wall
    expect(carolFor(false, 1, 1, true)).toBe('radio');
    expect(carolFor(false, 1, 7, true)).toBe('village');
    expect(carolFor(false, 6, 1, true)).toBe('village');
    expect(carolFor(false, 0.1, 0.5, false)).toBe('village');
  });
});

describe('the first touch', () => {
  afterEach(() => vi.unstubAllGlobals());
  const audio = (muted: boolean, state?: string, engine = true): Audio => {
    vi.stubGlobal('window', engine ? { AudioContext: class {} } : {});
    const a = new Audio(muted);
    if (state) a.ctx = { state } as BaseAudioContext;
    return a;
  };
  it('is asked for only where the browser keeps the page silent', () => {
    expect(audio(false).awake).toBe(false);
    expect(audio(false, 'suspended').awake).toBe(false);
    expect(audio(false, 'interrupted').awake).toBe(false);
    expect(audio(false, 'running').awake).toBe(true);
  });
  it('is not asked for by somebody who wants silence, nor where there is nothing to hear', () => {
    expect(audio(true).awake).toBe(true);
    expect(audio(true, 'suspended').awake).toBe(true);
    expect(audio(false, undefined, false).awake).toBe(true);
  });
});

describe('playing', () => {
  it('deals every take before one comes back, never twice in a row', () => {
    for (const n of [2, 3, 8]) {
      const s = new Shuffle(n, rng(n)),
        got = Array.from({ length: n * 200 }, () => s.next());
      for (let i = 1; i < got.length; i++) expect(got[i]).not.toBe(got[i - 1]);
      for (let k = 0; k < 200; k++) expect(new Set(got.slice(k * n, k * n + n)).size).toBe(n);
    }
    expect(new Shuffle(1).next()).toBe(0);
  });
  it('finds the mark whatever the decoder put in front of it', () => {
    const rate = 32000;
    for (const late of [0, 529, 1105, 1681]) {
      const d = new Float32Array(rate);
      d[Math.round(index.mark * rate) + late] = 0.9;
      expect(findOffset(d, rate, index.mark) * rate).toBeCloseTo(late, 3);
    }
    expect(findOffset(new Float32Array(rate), rate, index.mark)).toBe(0);
  });
  it('lets the paws tell surface and gait', () => {
    const loud = (g: Ground, k: number, leg: number): number => pawSounds(g, k, leg).reduce((s, q) => s + q[1], 0);
    for (const g of ['snow', 'stone', 'wood', 'ice', 'earth'] as const) {
      for (const k of [0, 0.24, 0.52, 1]) for (const [n] of pawSounds(g, k, 0)) expect(index.sounds[n]?.t, n).toBeTruthy();
      expect(loud(g, 0, 0)).toBeLessThan(0.3 * loud(g, 0.52, 0)); // shifting a paw
      expect(loud(g, 0.24, 0)).toBeLessThan(loud(g, 0.52, 0)); // walk, trot
      expect(loud(g, 0.24, 2)).toBeLessThan(loud(g, 0.24, 0)); // hind paws are lighter
      expect(loud(g, 1, 1)).toBeLessThan(loud(g, 1, 0)); // the second of a pair at a run
    }
    expect(pawSounds('snow', 0.24, 0)[0][0]).toBe('snow_walk');
    expect(pawSounds('snow', 1, 0)[0][0]).toBe('snow_run');
  });
  it('hears a visitor exactly when a foot lands', () => {
    const crowd = new Crowd(castOf(13)),
      f = new Footfalls(),
      up = crowd.people.map((p) => p.gait.feet.map((q) => q.u >= 0));
    let heard = 0,
      landed = 0,
      walking = 0;
    f.update(crowd.people, () => heard++);
    expect(heard).toBe(0);
    for (let i = 0; i < 60 * 90; i++) {
      crowd.update(1 / 60);
      let now = 0;
      crowd.people.forEach((p, j) =>
        p.gait.feet.forEach((q, k) => {
          if (up[j][k] && q.u < 0) now++;
          up[j][k] = q.u >= 0;
        }),
      );
      const before = heard;
      f.update(crowd.people, (p) => {
        heard++;
        if (crowd.people[p].speed > 0.25) walking++;
      });
      expect(heard - before).toBe(now);
      landed += now;
    }
    expect(landed).toBeGreaterThan(50);
    expect(walking).toBeGreaterThan(landed * 0.6);
  });
});
