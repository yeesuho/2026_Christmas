// assets/raw/*.glb -> public/models/*.glb : dedupe, optional simplify, quantise, meshopt, WebP textures, gzip (see models.mjs).
// node tools/pack.mjs [name ...]      then  node tools/lite.mjs [name ...]  for the copies that phones load
import { textureCompress } from '@gltf-transform/functions';
import sharp from 'sharp';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { names, open, save } from './models.mjs';

const OUT = 'public/models';
await mkdir(OUT, { recursive: true });
const rows = await Promise.all(
  (await names(process.argv.slice(2))).map(async (name) => {
    const doc = await open(name);
    if (doc.getRoot().listTextures().length)
      await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 86 }));
    return save(doc, name, `${OUT}/${name}.glb`);
  }),
);
let all = {};
try {
  all = JSON.parse(await readFile('assets/pack-report.json', 'utf8'));
} catch {}
for (const r of rows) all[r.name] = r;
await writeFile('assets/pack-report.json', JSON.stringify(all, null, 1));
console.table(rows);
console.log(
  'total KB',
  rows.reduce((s, r) => s + r.packedKB, 0),
);
