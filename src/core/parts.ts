import * as THREE from 'three';

/** A piece of a mesh that hangs together: its box and where its triangles begin in the index. */
export interface Loose {
  box: THREE.Box3;
  tris: number[];
}
/** Takes a mesh apart into its loose pieces, seen through `at`. Corners closer than half a millimetre are one, also where shading splits them. */
export function partsOf(g: THREE.BufferGeometry, at: THREE.Matrix4): Loose[] {
  const pos = g.getAttribute('position'),
    ix = g.index!,
    p = new THREE.Vector3(),
    xyz = new Float32Array(pos.count * 3),
    up = Int32Array.from({ length: pos.count }, (_, i) => i),
    root = (i: number): number => {
      while (up[i] !== i) i = up[i] = up[up[i]];
      return i;
    },
    // 17 bits for every direction: 32 metres either way
    cell = (v: number): number => Math.round(v * 2000) + 65536,
    seen = new Map<number, number>();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i)
      .applyMatrix4(at)
      .toArray(xyz, i * 3);
    const k = cell(p.x) + (cell(p.y) + cell(p.z) * 131072) * 131072,
      o = seen.get(k);
    if (o === undefined) seen.set(k, i);
    else up[root(i)] = root(o);
  }
  for (let i = 0; i < ix.count; i += 3) {
    const a = root(ix.getX(i));
    up[root(ix.getX(i + 1))] = a;
    up[root(ix.getX(i + 2))] = a;
  }
  const out = new Map<number, Loose>();
  for (let i = 0; i < ix.count; i += 3) {
    const k = root(ix.getX(i));
    let part = out.get(k);
    if (!part) out.set(k, (part = { box: new THREE.Box3(), tris: [] }));
    part.tris.push(i);
    for (let j = 0; j < 3; j++) part.box.expandByPoint(p.fromArray(xyz, ix.getX(i + j) * 3));
  }
  return [...out.values()];
}
