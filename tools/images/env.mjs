// Packs what src/dev/bakeenv.ts photographed (docs/.tmp/tmp-env-<place>.jpg, really a WebP) into public/textures/env_<place>.webp.
// node tools/images/env.mjs
import { existsSync } from 'node:fs';
import sharp from 'sharp';

for (const place of ['hall', 'village']) {
  const from = `docs/.tmp/tmp-env-${place}.jpg`;
  if (!existsSync(from)) continue;
  const { data, info } = await sharp(from).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = await sharp(data, { raw: info })
    .webp({ nearLossless: true, quality: 60, effort: 6 })
    .toFile(`public/textures/env_${place}.webp`);
  console.log(`env_${place}.webp ${info.width}x${info.height} ${out.size} bytes`);
}
