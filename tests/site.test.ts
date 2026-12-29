import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';

const html = readFileSync('index.html', 'utf8'),
  URL_ = 'https://2026christmas.yeesuho.com/';
const files = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));
const meta = (k: string): string | undefined => new RegExp(`<meta (?:property|name)="${k}" content="([^"]*)"`).exec(html)?.[1];

describe('page identity (static HTML, no script needed)', () => {
  it('is titled 2026 Christmas everywhere', () => {
    expect(html).toContain('<title>2026 Christmas</title>');
    for (const k of ['og:title', 'og:site_name', 'twitter:title']) expect(meta(k)).toBe('2026 Christmas');
    expect(JSON.parse(readFileSync('package.json', 'utf8')).name).toBe('2026-christmas');
  });
  it('points to the agreed address', () => {
    expect(html).toContain(`<link rel="canonical" href="${URL_}"`);
    expect(meta('og:url')).toBe(URL_);
    expect(CONFIG.url).toBe(URL_);
    expect(meta('og:image')).toBe(`${URL_}og/2026-christmas.png`);
  });
  it('ships a 1200×630 PNG share picture', () => {
    const b = readFileSync('public/og/2026-christmas.png');
    expect(b.subarray(1, 4).toString()).toBe('PNG');
    expect([b.readUInt32BE(16), b.readUInt32BE(20)]).toEqual([1200, 630]);
    expect([meta('og:image:width'), meta('og:image:height')]).toEqual(['1200', '630']);
  });
  it('says in the middle of the curtain that it is loading', () => {
    const veil = /<div id="veil">([\s\S]*?)<\/div>/.exec(html)![1];
    expect(veil).toContain('<p role="status">로딩 중입니다</p>');
    // counts from the first moment, before any script is there, and in silence for whoever has the page read aloud
    expect(veil).toContain('<span id="percent" aria-hidden="true">0%</span>');
  });
  it('links icons that exist', () => {
    for (const m of html.matchAll(/(?:href|src)="\.\/([^"]+)"/g)) expect(existsSync(join('public', m[1])), m[1]).toBe(true);
  });
});

describe('assets', () => {
  const src = files('src')
    .filter((f) => f.endsWith('.ts') && !f.includes('dev'))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  it('has a file for every named model and texture', () => {
    for (const m of src.matchAll(/\.model\('([a-z0-9_]+)'\)/g)) expect(existsSync(`public/models/${m[1]}.glb`), m[1]).toBe(true);
    for (const m of src.matchAll(/\.texture\('([a-z0-9_-]+)'/g)) expect(existsSync(`public/textures/${m[1]}.webp`), m[1]).toBe(true);
  });
  it('contains no empty files', () => {
    for (const f of files('public')) expect(statSync(f).size, f).toBeGreaterThan(64);
  });
  it('contains no keys, generator hosts or reference paths', () => {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    expect(code).not.toMatch(/api[_-]?key|secret[_-]?key|client_secret|bearer |higgsfield|references\//i);
  });
  it('fetches nothing from other hosts', () => {
    const hosts = [...src.matchAll(/https?:\/\/[^'"`\s)]+/g)]
      .map((m) => m[0])
      .filter((u) => !u.startsWith(URL_) && !u.includes('www.w3.org'));
    expect(hosts).toEqual([]);
  });
});
