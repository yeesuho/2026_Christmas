import * as THREE from 'three';

/**
 * The same geometry without every triangle that touches a region (`hit` gets the corners, moved by `m`). The corners themselves
 * are shared, only the list of triangles is new.
 */
export function without(g: THREE.BufferGeometry, hit: (p: THREE.Vector3) => boolean, m?: THREE.Matrix4): THREE.BufferGeometry {
  const pos = g.getAttribute('position'),
    ix = g.index,
    n = ix ? ix.count : pos.count,
    bad = new Uint8Array(pos.count),
    p = new THREE.Vector3(),
    keep: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    if (m) p.applyMatrix4(m);
    if (hit(p)) bad[i] = 1;
  }
  for (let i = 0; i < n; i += 3) {
    const a = ix ? ix.getX(i) : i,
      b = ix ? ix.getX(i + 1) : i + 1,
      c = ix ? ix.getX(i + 2) : i + 2;
    if (!(bad[a] || bad[b] || bad[c])) keep.push(a, b, c);
  }
  const out = new THREE.BufferGeometry();
  for (const [k, v] of Object.entries(g.attributes)) out.setAttribute(k, v);
  out.setIndex(keep);
  return out;
}

/**
 * The same without every loose piece that touches the region, and without crumbs of fewer than 60 corners. Corners at the same
 * place (to two millimetres) hold a piece together.
 */
export function withoutPiece(g: THREE.BufferGeometry, hit: (p: THREE.Vector3) => boolean, m: THREE.Matrix4): THREE.BufferGeometry {
  const pos = g.getAttribute('position'),
    up = Uint32Array.from({ length: pos.count }, (_, i) => i),
    top = (i: number): number => {
      while (up[i] !== i) i = up[i] = up[up[i]];
      return i;
    },
    at = new Map<string, number>(),
    p = new THREE.Vector3(),
    bad = new Set<number>(),
    ix = g.index!;
  for (let i = 0; i < pos.count; i++) {
    const k = p
        .fromBufferAttribute(pos, i)
        .applyMatrix4(m)
        .toArray()
        .map((v) => Math.round(v * 500))
        .join(),
      j = at.get(k);
    if (j === undefined) at.set(k, i);
    else up[top(i)] = top(j);
  }
  for (let i = 0; i < ix.count; i += 3) for (const k of [1, 2]) up[top(ix.getX(i + k))] = top(ix.getX(i));
  const size = new Uint32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    size[top(i)]++;
    if (hit(p.fromBufferAttribute(pos, i).applyMatrix4(m))) bad.add(top(i));
  }
  size.forEach((k, i) => k > 0 && k < 60 && bad.add(i));
  let n = 0;
  return without(g, () => bad.has(top(n++)));
}
