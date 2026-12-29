/**
 * What tools/pack.mjs (full size) and tools/lite.mjs (phones) have in common: open an original from assets/raw, and write the
 * result as small as it goes. The files in public/ are gzipped glb: few hosts compress .glb by themselves, and it saves another
 * third. src/core/Assets.ts unpacks them and also takes a plain .glb that somebody puts there by hand.
 */
import { Logger, NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, quantize, reorder, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { readdir, stat, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { squeeze } from './squeeze.mjs';

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const RAW = 'assets/raw',
  /** Share of triangles to keep of the hand-built models, which are finer than anybody ever sees them. */
  KEEP = { frame: 0.8, home: 0.8, houses: 0.62, church: 0.75, props: 0.5 },
  /** Shiny or soft surfaces show the steps of a coarse normal; everything else is rough. */
  SMOOTH = new Set(['frame', 'cat', 'cat_lo', 'loco', 'museum_front', 'museum_room']),
  io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

export const kb = async (f) => Math.round((await stat(f)).size / 1024);
export const names = async (only) =>
  (await readdir(RAW))
    .filter((f) => f.endsWith('.glb'))
    .map((f) => f.slice(0, -4))
    .filter((n) => !only.length || only.includes(n));
/** The cat's shaders and its lids work on the numbers of its rest pose: they must arrive as they are, not as shares of a box. */
const isCat = (n) => n === 'cat' || n === 'cat_lo';

export const thin = (ratio, error) => [weld(), simplify({ simplifier: MeshoptSimplifier, ratio, error, lockBorder: true })];
export async function open(name) {
  const doc = await io.read(`${RAW}/${name}.glb`);
  doc.setLogger(new Logger(Logger.Verbosity.ERROR));
  await doc.transform(
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE] }),
    prune({ keepAttributes: true, keepLeaves: true }),
    weld(),
    ...(KEEP[name] ? thin(KEEP[name], 0.0006) : []),
  );
  return doc;
}
/** `uv`: bits of a coordinate in a repeated picture. Returns what the reports print. */
export async function save(doc, name, file, { uv = 15 } = {}) {
  const cat = isCat(name),
    skinned = doc.getRoot().listSkins().length > 0;
  await doc.transform(
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }),
    prune({ keepAttributes: true, keepLeaves: true }),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    ...(cat
      ? []
      : [
          quantize({
            pattern: /^(POSITION|TEXCOORD|JOINTS|WEIGHTS|COLOR)(_\d+)?$/,
            quantizePosition: 14,
            quantizeTexcoord: 14,
            quantizeColor: 8,
            quantizationVolume: skinned ? 'scene' : 'mesh',
          }),
        ]),
  );
  const glb = squeeze(await io.writeBinary(doc), { normal: SMOOTH.has(name) ? 10 : 8, uv: cat ? 13 : uv });
  await writeFile(file, gzipSync(glb, { level: 9 }));
  const root = doc.getRoot();
  let triangles = 0;
  for (const m of root.listMeshes())
    for (const p of m.listPrimitives()) triangles += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  return {
    name,
    rawKB: await kb(`${RAW}/${name}.glb`),
    packedKB: await kb(file),
    triangles: Math.round(triangles),
    textures: root
      .listTextures()
      .map((t) => (t.getSize() ?? []).join('x'))
      .join(' '),
  };
}
