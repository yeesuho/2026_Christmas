import type * as THREE from 'three';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
/** Uniforms of every patched material that was compiled: the pictures its layers brought along are found here, see Warm.ts. */
export const live = new WeakMap<THREE.Material, Shader['uniforms']>();
/** Stacks shader edits on a material. Each layer has a key so different stacks never share a compiled program. */
export function patch(mat: THREE.Material, key: string, fn: (s: Shader) => void): void {
  const d = mat.userData as { layers?: { key: string; fn: (s: Shader) => void }[] };
  if (!d.layers) {
    d.layers = [];
    mat.onBeforeCompile = (s) => {
      for (const l of d.layers!) l.fn(s);
      live.set(mat, s.uniforms);
    };
    mat.customProgramCacheKey = () => d.layers!.map((l) => l.key).join('|');
  }
  if (!d.layers.some((l) => l.key === key)) d.layers.push({ key, fn });
  mat.needsUpdate = true;
}
/** Material.clone() copies userData by JSON, which would drop the layers: re-apply them here. */
export function clonePatched<T extends THREE.Material>(m: T): T {
  const layers = (m.userData as { layers?: { key: string; fn: (s: Shader) => void }[] }).layers ?? [];
  const keep = m.userData;
  m.userData = {};
  const c = m.clone() as T;
  m.userData = keep;
  c.userData = {};
  for (const l of layers) patch(c, l.key, l.fn);
  return c;
}
/**
 * Things drawn in different ways (many at once, or with see-through colours in their vertices) need programs of their own, and where
 * they share a material three.js looks for the right one anew at every change from one kind to the other, several times per frame.
 * Here every further kind gets a twin: an empty object that knows everything from the material itself, so whatever changes there
 * changes here too.
 */
export function twins(root: THREE.Object3D, blank: () => THREE.Material): void {
  const kinds = new Map<THREE.Material, Map<string, THREE.Material>>(),
    all: { o: THREE.Mesh; kind: string }[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material)) return;
    const many = (o as THREE.InstancedMesh).isInstancedMesh,
      kind = [
        many ? 1 : 0,
        many && (o as THREE.InstancedMesh).instanceColor ? 1 : 0,
        (o as THREE.SkinnedMesh).isSkinnedMesh ? 1 : 0,
        m.material.vertexColors && m.geometry.getAttribute('color')?.itemSize === 4 ? 1 : 0,
      ].join('');
    all.push({ o: m, kind });
  });
  // single things keep the original: somebody may still ask what they are made of
  all.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
  for (const { o, kind } of all) {
    const m = o.material as THREE.Material;
    let of = kinds.get(m);
    if (!of) kinds.set(m, (of = new Map([[kind, m]])));
    let t = of.get(kind);
    if (!t) of.set(kind, (t = Object.create(m, { id: { value: blank().id } }) as THREE.Material));
    o.material = t;
  }
}
export const inject = (src: string, at: string, code: string): string => {
  if (!src.includes(at)) throw new Error(`shader anchor missing: ${at}`);
  return src.replace(at, code);
};
