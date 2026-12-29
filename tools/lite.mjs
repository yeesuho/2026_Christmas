/**
 * Phone-sized copies of the heavy assets: public/textures -> public/m/textures at half the size, and lighter meshes with half-size
 * paintings from assets/raw -> public/m/models. A phone draws the scene at roughly 500-1000 pixels across, so nothing visible is
 * lost; download and graphics memory drop to a fraction.
 *   node tools/lite.mjs [name ...]      (run it after tools/pack.mjs or after changing a texture)
 * The list of copies goes to src/core/lite.json; the loader (src/core/Assets.ts) uses it on low and medium quality.
 */
import { textureCompress } from '@gltf-transform/functions';
import sharp from 'sharp';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { kb, names, open, save, thin } from './models.mjs';

const IN = 'public',
  OUT = 'public/m',
  LIST = 'src/core/lite.json',
  only = process.argv.slice(2),
  /** Share of triangles to keep; what is not listed keeps its mesh. The cat keeps every vertex: its face is measured on them. */
  KEEP = {
    houses: 0.5,
    home: 0.6,
    frame: 0.55,
    church: 0.55,
    props: 0.6,
    nook: 0.7,
    museum_room: 0.8,
    nativity: 0.6,
    elder: 0.75,
    man: 0.75,
    woman1: 0.75,
    woman2: 0.75,
    staff: 0.75,
    child: 0.75,
  },
  SKIP = new Set(['cat', 'cat_lo', 'museum_front', 'trees']);
await Promise.all([mkdir(`${OUT}/textures`, { recursive: true }), mkdir(`${OUT}/models`, { recursive: true })]);

const pictures = (await readdir(`${IN}/textures`)).filter((f) => f.endsWith('.webp') && (!only.length || only.includes(f.slice(0, -5))));
const textures = Promise.all(
  pictures.map(async (f) => {
    if (f.startsWith('env_') || f === 'ground.webp') return undefined; // small already, and every texel counts
    const src = `${IN}/textures/${f}`,
      out = `${OUT}/textures/${f}`,
      name = f.slice(0, -5);
    // tools/images/textures.py makes both sizes of a normal map from the original; a copy of the compressed one would only be worse
    if (/_n$/.test(name) && existsSync(out) && !only.includes(name))
      return { name, kind: 'texture', from: await kb(src), to: await kb(out) };
    const { width, height } = await sharp(src).metadata(),
      k = Math.min(width, height) <= 256 ? 1 : 0.5;
    await sharp(src)
      .resize(Math.round(width * k), Math.round(height * k), { kernel: 'lanczos3' })
      .webp({ quality: /_n$/.test(name) ? 84 : 86, effort: 6, smartSubsample: true })
      .toFile(out);
    return { name, kind: 'texture', from: await kb(src), to: await kb(out) };
  }),
);
const models = Promise.all(
  (await names(only)).map(async (name) => {
    if (SKIP.has(name)) return undefined;
    const doc = await open(name),
      steps = [];
    if (KEEP[name]) steps.push(...thin(KEEP[name], 0.0016));
    if (doc.getRoot().listTextures().length)
      steps.push(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 84 }));
    if (!steps.length) return undefined;
    await doc.transform(...steps);
    const r = await save(doc, name, `${OUT}/models/${name}.glb`, { uv: 13 });
    return { name, kind: 'model', from: await kb(`${IN}/models/${name}.glb`), to: r.packedKB, triangles: r.triangles };
  }),
);
const rows = (await Promise.all([textures, models])).flat().filter(Boolean),
  of = (kind) => rows.filter((r) => r.kind === kind).map((r) => r.name),
  old = only.length ? JSON.parse(await readFile(LIST, 'utf8')) : { textures: [], models: [] },
  list = {
    textures: [...new Set([...old.textures, ...of('texture')])].sort(),
    models: [...new Set([...old.models, ...of('model')])].sort(),
  };
await writeFile(LIST, JSON.stringify(list, null, 2) + '\n');
// copies nobody asks for any more
if (!only.length)
  for (const [kind, ext] of [
    ['textures', '.webp'],
    ['models', '.glb'],
  ])
    for (const f of await readdir(`${OUT}/${kind}`)) if (!list[kind].includes(f.slice(0, -ext.length))) await rm(`${OUT}/${kind}/${f}`);
console.table(rows.filter((r) => r.kind === 'model'));
const sum = (k, a) => rows.filter((r) => r.kind === k).reduce((s, r) => s + r[a], 0);
console.log(`textures ${sum('texture', 'from')} -> ${sum('texture', 'to')} KB, models ${sum('model', 'from')} -> ${sum('model', 'to')} KB`);
