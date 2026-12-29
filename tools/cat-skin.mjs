// Second half of the cat's rig: takes the rest meshes that tools/blender/cat_rig.py exports and gives them
// weights that hold up when the cat lies down, plus shoulder blades and a soft belly.
// Positions, normals, UVs and triangles are not touched, so silhouette and face landmarks stay as they are.
//   node tools/cat-skin.mjs [inDir=assets/raw] [outDir=assets/raw]   then   node tools/pack.mjs cat cat_lo
import { NodeIO } from '@gltf-transform/core';
import { pathToFileURL } from 'node:url';

const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Smooth step from 0 at a to 1 at b. */
const S = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const segDist = (p, a, b) => {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
    t = clamp(((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2));
  return Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t, p[2] - a[2] - d[2] * t);
};

/** Bones this step adds; they rest unrotated in model axes (+X = the cat's left, +Y up, +Z nose). */
export const EXTRA = [
  { name: 'scapL', parent: 'chest', at: [0.082, 0.44, 0.15], adopt: 'fUpL' },
  { name: 'scapR', parent: 'chest', at: [-0.082, 0.44, 0.15], adopt: 'fUpR' },
  { name: 'belly', parent: 'spine1', at: [0, 0.2, -0.02] },
];
const TAIL_Z = [-0.301, -0.366, -0.45, -0.533, -0.602, -0.665];

/** Raw influence of every bone on a rest position. The skull is rigid, legs own their stubs, the trunk belongs to the spine. */
function field(x, y, z) {
  const ax = Math.abs(x),
    s = x >= 0 ? 'L' : 'R',
    w = {};
  // tail: a chain of soft joints along its length, joined to the rump around the first one
  if (z < -0.27) {
    const r = Math.hypot(ax, y - (0.428 + (-0.301 - z) * 0.36)),
      inTail = z < -0.335 ? 1 : (1 - S(0.05, 0.085, r)) * S(-0.27, -0.325, z);
    if (inTail > 0) {
      let left = 1;
      for (let i = 5; i > 0; i--) {
        const k = S(TAIL_Z[i] + 0.036, TAIL_Z[i] - 0.036, z);
        w[`tail${i + 1}`] = left * k * inTail;
        left *= 1 - k;
      }
      w.tail1 = left * inTail;
      if (inTail >= 1) return w;
    }
  }
  const body = 1 - Object.values(w).reduce((a, b) => a + b, 0);
  // skull and ears
  const n = (y - 0.372) * 0.5 + (z - 0.26) * 0.866,
    toNeck = S(-0.085, 0.02, n),
    toHead = S(-0.03, 0.062, n);
  // spine: one joint hands over to the next around its pivot
  const a1 = S(-0.19, -0.02, z),
    a2 = S(-0.055, 0.105, z),
    a3 = S(0.075, 0.22, z);
  const trunk = { pelvis: 1 - a1, spine1: a1 * (1 - a2), spine2: a1 * a2 * (1 - a3), chest: a1 * a2 * a3 };
  // front leg: a stub of 11 cm under the belly, its upper arm buried in the shoulder
  const fx = 0.078 + 0.024 * S(0.06, 0.17, y),
    fz = 0.2 - 0.02 * S(0.1, 0.26, y),
    fd = Math.hypot((ax - fx) / 0.95, z - fz),
    fIn = z > 0.03 ? (y < 0.1 ? 1 : 1 - S(0.052, 0.052 + 0.075 * S(0.09, 0.15, y) + 0.004, fd)) : 0,
    front = fIn * (1 - S(0.17, 0.33, y));
  // hind leg: the haunch is a soft ball around the thigh
  const hx = 0.092 + 0.05 * S(0.08, 0.24, y),
    hz = -0.245 + 0.055 * S(0.08, 0.22, y),
    hd = Math.hypot(ax - hx, z - hz),
    hr = 0.058 + 0.05 * S(0.09, 0.2, y),
    hIn = z < -0.03 ? (y < 0.095 ? 1 : 1 - S(hr, hr + 0.075, hd)) : 0,
    hind = hIn * (1 - 0.2 * S(0.2, 0.3, y)) * (1 - S(0.27, 0.44, y)) * (1 - 0.45 * S(-0.26, -0.32, z) * S(0.12, 0.19, y));
  const limb = Math.max(front, hind);
  if (front > 0) {
    const p = 1 - S(0.034, 0.1, y),
      l = (1 - p) * (1 - S(0.11, 0.195, y));
    w[`fPaw${s}`] = front * p * body;
    w[`fLo${s}`] = front * l * body;
    w[`fUp${s}`] = front * (1 - p - l) * body;
  }
  if (hind > 0) {
    const p = 1 - S(0.046, 0.118, y),
      l = (1 - p) * (1 - S(0.09, 0.15, y));
    w[`hPaw${s}`] = hind * p * body;
    w[`hLo${s}`] = hind * l * body;
    w[`hUp${s}`] = hind * (1 - p - l) * body;
  }
  let rest = body * (1 - limb);
  // shoulder blade slides under the skin of the withers
  const sc = 0.78 * (1 - S(0.055, 0.15, segDist([ax, y, z], [0.07, 0.5, 0.125], [0.125, 0.33, 0.17]))) * (1 - toNeck);
  w[`scap${s}`] = rest * sc;
  rest *= 1 - sc;
  // the soft underside
  const be = 0.85 * (1 - S(0.115, 0.23, y)) * (1 - S(0.1, 0.19, ax)) * S(-0.19, -0.1, z) * (1 - S(0.07, 0.15, z));
  w.belly = rest * be;
  rest *= 1 - be;
  for (const k of Object.keys(trunk)) w[k] = (w[k] ?? 0) + rest * (1 - toNeck) * trunk[k];
  w.neck = rest * toNeck * (1 - toHead);
  const hw = rest * toNeck * toHead,
    e = [ax - 0.102, y - 0.57, z - 0.434],
    t = e[0] * 0.42 + e[1] * 0.89 + e[2] * 0.17,
    d = Math.sqrt(Math.max(0, e[0] ** 2 + e[1] ** 2 + e[2] ** 2 - t * t)),
    ear = S(0.014, 0.052, t) * (1 - S(0.07, 0.095, d));
  w[`ear${s}`] = hw * ear;
  w.head = hw * (1 - ear);
  return w;
}

/** Four influences per vertex for a rest mesh; identical positions (UV seams) always get identical weights. */
export function weigh(pos, index, names) {
  const n = pos.length / 3,
    id = new Map(),
    of = new Int32Array(n),
    P = [];
  for (let i = 0; i < n; i++) {
    const k = [0, 1, 2].map((c) => Math.round(pos[i * 3 + c] * 1e5)).join();
    if (!id.has(k)) {
      id.set(k, P.length);
      P.push([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
    }
    of[i] = id.get(k);
  }
  const ix = new Map(names.map((b, i) => [b, i])),
    B = names.length,
    N = P.length;
  let W = new Float32Array(N * B);
  P.forEach((p, i) => {
    for (const [b, v] of Object.entries(field(...p))) if (v > 0) W[i * B + ix.get(b)] = v;
  });
  const adj = Array.from({ length: N }, () => new Set());
  for (let i = 0; i < index.length; i += 3)
    for (const [a, b] of [
      [0, 1],
      [1, 2],
      [2, 0],
    ]) {
      const u = of[index[i + a]],
        v = of[index[i + b]];
      if (u !== v) {
        adj[u].add(v);
        adj[v].add(u);
      }
    }
  // a few rounds of relaxing hide the seams between the hand-made regions; the short legs fold so far that they need more of it
  for (let r = 0; r < 14; r++) {
    const X = r < 4 ? new Float32Array(W.length) : W.slice();
    for (let i = 0; i < N; i++) {
      if (r > 3 && (P[i][1] < 0.085 || P[i][1] > 0.24)) continue;
      const m = adj[i].size || 1;
      for (let b = 0; b < B; b++) {
        let q = 0;
        for (const j of adj[i]) q += W[j * B + b];
        X[i * B + b] = W[i * B + b] * 0.5 + (adj[i].size ? q / m : W[i * B + b]) * 0.5;
      }
    }
    W = X;
  }
  const J = new Uint8Array(n * 4),
    O = new Float32Array(n * 4),
    tj = new Uint8Array(N * 4),
    tw = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    const o = [...Array(B).keys()].sort((a, b) => W[i * B + b] - W[i * B + a]).slice(0, 4),
      sum = o.reduce((q, b) => q + W[i * B + b], 0);
    o.forEach((b, k) => {
      const v = W[i * B + b] / sum;
      tj[i * 4 + k] = v > 0.002 ? b : 0;
      tw[i * 4 + k] = v > 0.002 ? v : 0;
    });
    const q = tw[i * 4] + tw[i * 4 + 1] + tw[i * 4 + 2] + tw[i * 4 + 3];
    for (let k = 0; k < 4; k++) tw[i * 4 + k] /= q;
  }
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 4; k++) {
      J[i * 4 + k] = tj[of[i] * 4 + k];
      O[i * 4 + k] = tw[of[i] * 4 + k];
    }
  return { joints: J, weights: O };
}

/**
 * The light mesh carries the fur and has to bend exactly like the skin below it, or elbows and knees come out bald: its weights are
 * taken from the nearest points of the detailed mesh (`like`) instead of being relaxed over its own, much longer edges.
 */
export function borrow(pos, like) {
  const n = pos.length / 3,
    m = like.pos.length / 3,
    J = new Uint8Array(n * 4),
    O = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const near = [];
    for (let j = 0; j < m; j++) {
      const d =
        (like.pos[j * 3] - pos[i * 3]) ** 2 + (like.pos[j * 3 + 1] - pos[i * 3 + 1]) ** 2 + (like.pos[j * 3 + 2] - pos[i * 3 + 2]) ** 2;
      if (near.length < 4 || d < near[3][0]) {
        near.push([d, j]);
        near.sort((a, b) => a[0] - b[0]);
        near.length = Math.min(near.length, 4);
      }
    }
    const w = new Map();
    for (const [d, j] of near)
      for (let k = 0; k < 4; k++)
        w.set(like.joints[j * 4 + k], (w.get(like.joints[j * 4 + k]) ?? 0) + like.weights[j * 4 + k] / (d + 1e-8));
    const top = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4),
      sum = top.reduce((q, t) => q + t[1], 0);
    top.forEach(([b, v], k) => {
      J[i * 4 + k] = v > 0 ? b : 0;
      O[i * 4 + k] = v / sum;
    });
  }
  return { joints: J, weights: O };
}

/** Column-major helpers for rigid transforms. */
const inverse = (m) => {
  const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
  for (let i = 0; i < 3; i++) r[12 + i] = -(r[i] * m[12] + r[4 + i] * m[13] + r[8 + i] * m[14]);
  return r;
};
const mul = (a, b) => {
  const r = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) r[c * 4 + i] += a[k * 4 + i] * b[c * 4 + k];
  return r;
};

/** Returns the skinned surface, so that a lighter version of the same mesh can be made to bend like it. */
export async function reskin(from, to, like) {
  const io = new NodeIO(),
    doc = await io.read(from),
    root = doc.getRoot(),
    skin = root.listSkins()[0],
    node = (n) => root.listNodes().find((x) => x.getName() === n);
  for (const e of EXTRA) {
    let b = node(e.name);
    if (!b) {
      b = doc.createNode(e.name);
      node(e.parent).addChild(b);
      skin.addJoint(b);
    }
    b.setMatrix(mul(inverse(node(e.parent).getWorldMatrix()), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...e.at, 1]));
    const c = e.adopt && node(e.adopt);
    if (c && c.getParentNode() !== b) {
      const w = c.getWorldMatrix();
      b.addChild(c);
      c.setMatrix(mul(inverse(b.getWorldMatrix()), w));
    }
  }
  const joints = skin.listJoints(),
    ibm = new Float32Array(joints.length * 16);
  joints.forEach((j, i) => ibm.set(inverse(j.getWorldMatrix()), i * 16));
  const buffer = root.listBuffers()[0];
  skin.setInverseBindMatrices(doc.createAccessor('ibm').setType('MAT4').setArray(ibm).setBuffer(buffer));
  let surface;
  for (const p of root.listMeshes().flatMap((m) => m.listPrimitives())) {
    const pos = p.getAttribute('POSITION').getArray(),
      { joints: J, weights: W } = like
        ? borrow(pos, like)
        : weigh(
            pos,
            p.getIndices().getArray(),
            joints.map((j) => j.getName()),
          );
    p.getAttribute('JOINTS_0').setArray(J);
    p.getAttribute('WEIGHTS_0').setArray(W).setNormalized(false);
    surface ??= { pos: Float32Array.from(pos), joints: J, weights: W };
  }
  for (const a of root.listAccessors()) if (a.listParents().length < 2) a.dispose();
  await io.write(to, doc);
  return surface;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [from = 'assets/raw', to = from] = process.argv.slice(2);
  let detailed;
  for (const n of ['cat', 'cat_lo']) {
    detailed = await reskin(`${from}/${n}.glb`, `${to}/${n}.glb`, detailed);
    console.log('reskinned', n);
  }
}
