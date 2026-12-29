/**
 * What takes a phone too long to work out by itself:
 *   public/textures/ground.webp   paths, square and golden trail as a picture (groundMask in src/world/Terrain.ts)
 *   public/textures/land.bin      the hills of the village and the places of the distant trees (Terrain.ts, Outland.ts)
 * Run it after moving a path, a hill or a hamlet; tests/loading.test.ts tells:  node tools/ground.mjs
 */
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { Texture, Vector3 } from 'three';
import { runnerImport } from 'vite';
import { kb } from './models.mjs';

const load = async (f) => (await runnerImport(resolve(f))).module,
  T = await load('src/world/Terrain.ts'),
  O = await load('src/world/Outland.ts'),
  L = await load('src/world/baked.ts'),
  { CONFIG } = await load('src/config.ts'),
  { x0, x1, z0, z1 } = CONFIG.world.bounds,
  { w, h } = T.MASK,
  px = Buffer.alloc(w * h * 3),
  MASK = 'public/textures/ground.webp',
  LAND = 'public/textures/land.bin';
for (let j = 0; j < h; j++)
  for (let i = 0; i < w; i++)
    T.groundMask(x0 + ((i + 0.5) / w) * (x1 - x0), z0 + ((j + 0.5) / h) * (z1 - z0)).forEach(
      (v, k) => (px[(j * w + i) * 3 + k] = Math.round(v * 255)),
    );
await sharp(px, { raw: { width: w, height: h, channels: 3 } })
  .webp({ lossless: true, effort: 6 })
  .toFile(MASK);
console.log(`${MASK} ${w}x${h}, ${await kb(MASK)} KB`);

const land = {
  heights: T.heightsOf(),
  trees: await new O.Outland(undefined, new Vector3(0, 1, 0), new Texture(), CONFIG.quality.high).sow(),
};
await writeFile(LAND, gzipSync(L.writeLand(land), { level: 9 }));
console.log(`${LAND} ${land.heights.length} heights, ${land.trees.length} trees, ${await kb(LAND)} KB`);
