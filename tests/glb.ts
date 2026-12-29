import { readFileSync } from 'node:fs';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { unpack } from '../src/core/Net';

/** A model exactly as the visitor gets it. */
export async function glb(file: string): Promise<GLTF> {
  const b = readFileSync(file);
  await MeshoptDecoder.ready;
  return new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(await unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer), '');
}
