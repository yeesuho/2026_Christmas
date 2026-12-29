// Contact sheet of captures for review: node tools/images/sheet.mjs out.jpg cols width file...
import sharp from 'sharp';
const [out, cols, width, ...files] = process.argv.slice(2),
  C = +cols,
  W = +width;
const tiles = await Promise.all(files.map((f) => sharp(f).resize({ width: W }).toBuffer({ resolveWithObject: true })));
const H = Math.max(...tiles.map((t) => t.info.height)),
  rows = Math.ceil(tiles.length / C);
await sharp({ create: { width: C * W, height: rows * H, channels: 3, background: '#111' } })
  .composite(tiles.map((t, i) => ({ input: t.data, left: (i % C) * W, top: Math.floor(i / C) * H })))
  .jpeg({ quality: 88 })
  .toFile(out);
