import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CONFIG } from '../src/config';
import FIRST from '../src/core/first.json';
import LITE from '../src/core/lite.json';
import { Line, NEED, unpack } from '../src/core/Net';
import { ORDER } from '../src/core/order';
import { castOf } from '../src/museum/cast';
import { readLand } from '../src/world/baked';
import { Outland } from '../src/world/Outland';
import { groundMask, heightsOf, MASK } from '../src/world/Terrain';
import { early, versionsOf } from '../tools/vite-versions';

const files = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)])),
  code = files('src')
    .filter((f) => f.endsWith('.ts') && !/dev|order\.ts/.test(f))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n'),
  listed = (kind: string): string[] => ORDER.flatMap(([, k, names]) => (k === kind ? names : []));

describe('list of downloads', () => {
  it('names everything the piece asks for, or it would only be fetched when it is needed', () => {
    const people = castOf(CONFIG.museum.visitors.ultra).map((c) => c.model as string),
      models = [...code.matchAll(/(?:\.model|this\.node)\('([a-z0-9_]+)'/g)].map((m) => m[1]),
      textures = [...code.matchAll(/\.texture\('([a-z0-9_-]+)', *(?:\{|\)|NEED)|A\.texture\('([a-z0-9_-]+)'/g)].map((m) => m[1] ?? m[2]),
      surfaces = [...readFileSync('src/world/Materials.ts', 'utf8').matchAll(/^ {6}'([a-z_]+)(?::s)?',$/gm)].map((m) => m[1]);
    expect(surfaces.length).toBeGreaterThan(20);
    expect([...new Set(models)].filter((m) => !listed('models').includes(m) && !people.includes(m))).toEqual([]);
    expect([...new Set([...textures, ...surfaces])].filter((t) => !listed('textures').includes(t))).toEqual([]);
  });
  it('fetches nothing twice and nothing that nobody uses', () => {
    for (const kind of ['models', 'textures', 'binary']) {
      const l = listed(kind);
      expect(new Set(l).size).toBe(l.length);
      for (const n of l) if (!n.startsWith('art_')) expect(code + JSON.stringify(FIRST), n).toContain(n);
    }
  });
  it('asks for the first picture before the scripts are there, small copies for phones', () => {
    const js = early((f) => `./${f}?v=1`);
    for (const n of FIRST.textures) expect(js).toContain(`${LITE.textures.includes(n) ? './m/' : './'}textures/${n}.webp?v=1`);
    for (const n of FIRST.models) expect(js).toContain(`${LITE.models.includes(n) ? './m/' : './'}models/${n}.glb?v=1`);
  });
  it('opens the canvas the way the renderer asks for it, or that would silently get something else', () => {
    const asked = /WebGLRenderer\(\{ canvas, (.*?) \}\)/.exec(readFileSync('src/core/Renderer.ts', 'utf8'))![1].split(', '),
      open = readFileSync('src/core/gpu.ts', 'utf8');
    // three always wants an alpha channel and clears it itself
    for (const a of asked) if (!a.startsWith('alpha')) expect(open).toContain(`  ${a},`);
    expect(asked).toHaveLength(4);
  });
  it('gives every file a version', () => {
    const v = versionsOf();
    for (const n of listed('models')) expect(v[`models/${n}.glb`]).toMatch(/^[0-9a-f]{8}$/);
    for (const n of listed('textures')) expect(v[`textures/${n}.webp`]).toMatch(/^[0-9a-f]{8}$/);
    expect(v['audio/hall.mp3']).toBeDefined();
  });
});

describe('line of downloads', () => {
  const some = new ArrayBuffer(4),
    turn = (): Promise<void> => new Promise((r) => setTimeout(r));
  it('fetches the most needed first and lets nothing slow down the first picture', async () => {
    const begun: string[] = [],
      go = new Map<string, () => void>(),
      l = new Line((url) => (begun.push(url), new Promise((ok) => go.set(url, () => ok(some)))));
    void l.load('later', NEED.later);
    for (const n of [1, 2, 3]) void l.load(`picture${n}`, NEED.picture);
    void l.load('hall', NEED.hall);
    await turn();
    expect(begun).toEqual(['picture1', 'picture2', 'picture3']);
    go.get('picture1')!();
    await turn();
    expect(begun).toHaveLength(3);
    go.get('picture2')!();
    await turn();
    expect(begun.slice(3)).toEqual(['hall', 'later']);
  });
  it('comes through a file that fails twice and gives up in the end', async () => {
    let n = 0;
    const l = new Line(async () => {
      if (n++ < 2) throw new Error('lost');
      return some;
    }, [0, 0, 0]);
    expect(await l.load('a', NEED.home)).toBe(some);
    expect(n).toBe(3);
    const never = new Line(() => Promise.reject(new Error('gone')), [0, 0]);
    await expect(never.load('b', NEED.home)).rejects.toThrow('gone');
  });
  it('tries again at once when the connection is back', async () => {
    vi.useFakeTimers();
    let up = false;
    const l = new Line(() => (up ? Promise.resolve(some) : Promise.reject(new Error('offline'))), [30]),
      p = l.load('a', NEED.home);
    await vi.advanceTimersByTimeAsync(1);
    up = true;
    l.wake();
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    expect(await p).toBe(some);
  });
});

describe('worked out beforehand', () => {
  it('the picture of the paths is up to date (node tools/ground.mjs)', async () => {
    const { data, info } = await sharp('public/textures/ground.webp').removeAlpha().raw().toBuffer({ resolveWithObject: true }),
      { x0, x1, z0, z1 } = CONFIG.world.bounds;
    expect([info.width, info.height]).toEqual([MASK.w, MASK.h]);
    let worst = 0;
    for (let k = 0; k < 6000; k++) {
      const i = (k * 7919) % MASK.w,
        j = (k * 104729) % MASK.h,
        m = groundMask(x0 + ((i + 0.5) / MASK.w) * (x1 - x0), z0 + ((j + 0.5) / MASK.h) * (z1 - z0));
      m.forEach((v, c) => (worst = Math.max(worst, Math.abs(v * 255 - data[(j * MASK.w + i) * 3 + c]))));
    }
    expect(worst).toBeLessThan(0.51);
  });
  it('so are the hills and the distant trees', async () => {
    const b = readFileSync('public/textures/land.bin'),
      land = readLand(await unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)),
      h = heightsOf();
    expect(land.heights).toHaveLength(h.length);
    expect(Math.max(...h.map((v, i) => Math.abs(v - land.heights[i])))).toBeLessThan(0.0006);
    const out = new Outland(undefined as never, new THREE.Vector3(0, 1, 0), new THREE.Texture(), CONFIG.quality.high),
      trees = await out.sow();
    expect(land.trees).toHaveLength(trees.length);
    trees.forEach((t, i) => {
      const q = land.trees[i];
      expect(Math.max(Math.abs(q.x - t.x), Math.abs(q.y - t.y), Math.abs(q.z - t.z))).toBeLessThan(0.0051);
      expect([q.k, q.side, q.flip]).toEqual([t.k, t.side, t.flip]);
      expect(Math.max(Math.abs(q.s - t.s), Math.abs(q.tone - t.tone))).toBeLessThan(0.003);
    });
  });
});
