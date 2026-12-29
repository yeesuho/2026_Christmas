import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import LITE from './lite.json';
import { gpuName } from './gpu';
import { address, bytes, forget, line, NEED, unpack, type Need } from './Net';

export { NEED };
type Kind = 'models' | 'textures' | 'binary';
interface Options {
  srgb?: boolean;
  repeat?: boolean;
  flipY?: boolean;
}
/**
 * Pictures unpacked by a background thread; an ordinary image is unpacked on its way to the graphics card and holds up the page.
 * Safari before 17 (also inside other apps on iOS) ignores the options, so it keeps the ordinary way.
 */
const bitmaps = ((): boolean => {
  if (typeof createImageBitmap === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent,
    ios = /iP(?:hone|ad|od).* OS (\d+)_/.exec(ua),
    safari = /Version\/(\d+).* Safari/.exec(ua);
  return Number((ios ?? (/Chrome|Android/.test(ua) ? null : safari))?.[1] ?? 99) >= 17;
})();
async function picture(data: ArrayBuffer, flip: boolean): Promise<THREE.Texture> {
  const blob = new Blob([data], { type: 'image/webp' });
  if (bitmaps) {
    const t = new THREE.Texture(
      await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: flip ? 'flipY' : 'none' }),
    );
    // the bitmap is upright already; the switch has no effect on it
    t.flipY = false;
    return t;
  }
  const url = URL.createObjectURL(blob);
  try {
    const t = await new THREE.TextureLoader().loadAsync(url);
    t.flipY = flip;
    return t;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Windows translates a shader in threads of its own, for whatever it expects the vertices to be: fractions. Our models count their
 * bones in whole numbers, so it had to translate every furry, feathered or walking thing once more on its very first draw, with the
 * picture standing still for a fifth of a second each time. With fractions the first translation is the right one.
 */
function plainBones(g: THREE.BufferGeometry): void {
  const a = g.getAttribute('skinIndex') as THREE.BufferAttribute | undefined;
  if (!a || a.array instanceof Float32Array) return;
  const out = new Float32Array(a.count * 4);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < 4; k++) out[i * 4 + k] = a.getComponent(i, k);
  g.setAttribute('skinIndex', new THREE.BufferAttribute(out, 4));
}

/** Sixteen numbers in the wrapping of our models. */
const PROOF = Uint8Array.from([161, 255, ...[0, 0, 0, 0].flatMap((k) => [k, ...Array(16).fill(56)]), ...Array(16).fill(0), 7, 14, 21, 0]);

/** Loads and caches models and textures. Files are fetched ahead in the order of need (`expect`) and unpacked when they are asked for. */
export class Assets {
  private gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private helpers?: Promise<void>;
  /** From now on meshes are unpacked beside the page, if the helper threads can prove that they answer; everything else waits for that. */
  hire(): void {
    if (typeof Worker === 'undefined') return;
    this.helpers = (async () => {
      try {
        MeshoptDecoder.useWorkers(2);
        const late = new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 1500)),
          tries = [0, 1].map(() => MeshoptDecoder.decodeGltfBufferAsync(16, 4, PROOF.slice(), 'ATTRIBUTES'));
        await Promise.race([Promise.all(tries), late]);
      } catch {
        MeshoptDecoder.useWorkers(0);
      }
    })();
  }
  private models = new Map<string, Promise<GLTF>>();
  private textures = new Map<string, Promise<THREE.Texture>>();
  readonly missing: string[] = [];
  anisotropy = 4;
  /** Phones take the half-size copies made by tools/lite.mjs. Decide before the first load. */
  lite = false;
  private path(kind: Kind, name: string): string {
    if (kind === 'binary') return `textures/${name}`;
    return `${this.lite && LITE[kind].includes(name) ? 'm/' : ''}${kind}/${name}.${kind === 'models' ? 'glb' : 'webp'}`;
  }
  private async fetch(kind: Kind, name: string, need: number): Promise<ArrayBuffer> {
    try {
      return await bytes(this.path(kind, name), need);
    } catch (e) {
      if (!this.missing.includes(name)) this.missing.push(name);
      throw new Error(`asset failed: ${name}`, { cause: e });
    }
  }
  /** Fetches files before anybody asks for them. */
  expect(kind: Kind, names: readonly string[], need: Need): void {
    for (const n of names) bytes(this.path(kind, n), need).catch(() => {});
  }
  model(name: string, need: number = NEED.hall): Promise<GLTF> {
    let p = this.models.get(name);
    if (!p) {
      p = this.fetch('models', name, need)
        .then(unpack)
        .then(async (b) => {
          await this.helpers;
          return this.gltf.parseAsync(b, '');
        })
        .then((g) => {
          // the parser would keep the packed file in memory for good
          delete (g as Partial<GLTF>).parser;
          if (/Direct3D/.test(gpuName())) for (const m of meshesOf(g.scene)) plainBones(m.geometry);
          return g;
        });
      p.catch(() => this.models.delete(name));
      this.models.set(name, p);
    }
    return p;
  }
  texture(name: string, o: Options = {}, need: number = NEED.hall): Promise<THREE.Texture> {
    const flip = o.flipY ?? true,
      key = [name, !!o.srgb, !!o.repeat, flip].join();
    let p = this.textures.get(key);
    if (!p) {
      p = this.fetch('textures', name, need)
        .then((b) => picture(b, flip))
        .then((t) => {
          t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          if (o.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = this.anisotropy;
          t.needsUpdate = true;
          return t;
        });
      p.catch(() => this.textures.delete(key));
      this.textures.set(key, p);
    }
    return p;
  }
  binary(name: string, need: number = NEED.hall): Promise<ArrayBuffer> {
    return this.fetch('binary', name, need).then(unpack);
  }
  /** Everything is unpacked: the files themselves may go, and the helpers too. */
  async settle(gl: THREE.WebGLRenderer, rest: () => Promise<void>): Promise<void> {
    forget();
    // what the graphics card has a copy of need not stay unpacked in the page as well: 55 MB on phones, 200 on computers
    const sent = (t: THREE.Texture): boolean => (gl.properties.get(t) as { __version?: number }).__version === t.version;
    for (const p of this.textures.values()) {
      const t = await p.catch(() => undefined);
      if (t && sent(t)) (t.image as Partial<ImageBitmap> | null)?.close?.();
      await rest(); // all at once they take longer than a frame
    }
    if (typeof Worker !== 'undefined') MeshoptDecoder.useWorkers(0);
  }
}
export const findMesh = (root: THREE.Object3D, name: string): THREE.Object3D => {
  const o = root.getObjectByName(name);
  if (!o) throw new Error(`node ${name} missing`);
  return o;
};
export const meshesOf = (o: THREE.Object3D): THREE.Mesh[] => {
  const r: THREE.Mesh[] = [];
  o.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) r.push(c as THREE.Mesh);
  });
  return r;
};

export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry?.dispose();
    (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x?.dispose());
  });
}
