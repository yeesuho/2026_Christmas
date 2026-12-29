import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const PUBLIC = 'public',
  KEY = '2026-christmas/v1',
  json = <T>(f: string): T => JSON.parse(readFileSync(f, 'utf8')) as T,
  files = (d = ''): string[] =>
    readdirSync(join(PUBLIC, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}${e.name}/`) : [`${d}${e.name}`])),
  hash = (f: string): string =>
    createHash('sha256')
      .update(readFileSync(join(PUBLIC, f)))
      .digest('hex')
      .slice(0, 8);

/** Pictures, models, sounds and fonts by path, each with a short fingerprint of its content. */
export const versionsOf = (): Record<string, string> =>
  Object.fromEntries(
    files()
      .filter((f) => /^(m|models|textures|audio|fonts)\/.*\.(webp|glb|bin|mp3|json|woff2)$/.test(f))
      .sort()
      .map((f) => [f, hash(f)]),
  );
type Lists = Record<'textures' | 'models', string[]>;
/**
 * Asks for the first picture while the scripts are still on their way. Phones always hang the small copies; a computer decides once
 * it knows its graphics card, unless somebody has chosen a quality before. src/core/Net.ts picks up what is sent for here.
 */
export function early(url: (f: string) => string): string {
  const first = json<Lists>('src/core/first.json'),
    lite = json<Lists>('src/core/lite.json'),
    list = (small: boolean): string[] => [
      ...first.models.map((n) => url(`${small && lite.models.includes(n) ? 'm/' : ''}models/${n}.glb`)),
      ...first.textures.map((n) => url(`${small && lite.textures.includes(n) ? 'm/' : ''}textures/${n}.webp`)),
    ];
  return `(function(){var q="auto",u=navigator.userAgent,s;try{q=JSON.parse(localStorage.getItem("${KEY}")).quality}catch(e){}
s=q=="low"||q=="medium"||q!="high"&&q!="ultra"&&(/Mobi|Android|iPhone|iPad/i.test(u)||navigator.maxTouchPoints>1&&/Mac/.test(u));
if(!s&&q!="high"&&q!="ultra")return;var o=window.early={};
(s?${JSON.stringify(list(true))}:${JSON.stringify(list(false))}).forEach(function(f){(o[f]=fetch(f)).catch(function(){})})})()`;
}

/**
 * Gives every file of public/ the version of its content in its address, so that a host may let browsers keep all of them for a year
 * (public/_headers) and an update still arrives at once.
 */
export const versions: Plugin = {
  name: 'versions',
  apply: 'build',
  enforce: 'pre',
  load(id) {
    if (!id.split('?')[0].replaceAll('\\', '/').endsWith('src/core/versions.ts')) return undefined;
    return `export default ${JSON.stringify(versionsOf())}`;
  },
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      const V = versionsOf(),
        url = (f: string): string => `./${f}${V[f] ? `?v=${V[f]}` : ''}`;
      // behind the scripts, which go first, and in front of the style sheet, which would hold it up
      return html
        .replace(/"\.\/((?:textures|fonts|models|audio)\/[^"?]+)"/g, (_, f: string) => `"${url(f)}"`)
        .replace('<link rel="stylesheet"', () => `<script>${early(url)}</script>\n    <link rel="stylesheet"`);
    },
  },
  generateBundle(_, bundle) {
    const V = versionsOf();
    for (const f of Object.values(bundle))
      if (f.type === 'asset' && f.fileName.endsWith('.css'))
        f.source = String(f.source).replace(/((?:fonts|textures)\/[\w.-]+\.(?:woff2|webp))(?=["')])/g, (m) =>
          V[m] ? `${m}?v=${V[m]}` : m,
        );
  },
};
