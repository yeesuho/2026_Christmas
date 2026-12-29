/**
 * The hills of the village and the places of the distant trees, worked out beforehand by tools/ground.mjs: all that noise takes a
 * phone the better part of a second. tests/loading.test.ts compares the file with the formulas in Terrain.ts and Outland.ts.
 */
export interface FarTree {
  x: number;
  y: number;
  z: number;
  /** Kind, size, which of the two pictures, mirrored or not, brightness. */
  k: number;
  s: number;
  side: number;
  flip: number;
  tone: number;
}
export interface Land {
  heights: Float32Array;
  trees: FarTree[];
}
/** Steps per metre, for the hills and for the trees. */
const FINE = 1000,
  COARSE = 100;

/** Numbers as differences from the one before, low and high bytes apart: that is what gzip likes. */
function pack(v: number[]): Uint8Array {
  const out = new Uint8Array(v.length * 2);
  let was = 0;
  v.forEach((n, i) => {
    const d = (n - was) & 0xffff;
    was = n;
    out[i] = d & 255;
    out[v.length + i] = d >> 8;
  });
  return out;
}
function unpack(b: Uint8Array, n: number): Int16Array {
  const out = new Int16Array(n);
  let was = 0;
  for (let i = 0; i < n; i++) out[i] = was = (was + (b[i] | (b[n + i] << 8))) & 0xffff;
  return out;
}
export function writeLand({ heights, trees }: Land): Uint8Array {
  const near = (k: 'x' | 'y' | 'z'): number[] => trees.map((t) => Math.round(t[k] * COARSE)),
    byte = (f: (t: FarTree) => number): Uint8Array => Uint8Array.from(trees, f),
    parts = [
      new Uint8Array(Uint32Array.of(heights.length, trees.length).buffer),
      pack([...heights].map((h) => Math.round(h * FINE))),
      pack(near('x')),
      pack(near('y')),
      pack(near('z')),
      byte((t) => Math.round((t.s - 0.5) * 255)),
      byte((t) => Math.round((t.tone - 0.5) * 255)),
      byte((t) => t.k | (t.side << 2) | (t.flip > 0 ? 8 : 0)),
    ],
    out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
export function readLand(data: ArrayBuffer): Land {
  const [n, m] = new Uint32Array(data, 0, 2),
    b = new Uint8Array(data);
  let at = 8;
  const take = (k: number): Uint8Array => b.subarray(at, (at += k)),
    heights = Float32Array.from(unpack(take(n * 2), n), (v) => v / FINE),
    [x, y, z] = [0, 1, 2].map(() => unpack(take(m * 2), m)),
    [s, tone, bits] = [0, 1, 2].map(() => take(m)),
    trees = Array.from({ length: m }, (_, i): FarTree => ({
      x: x[i] / COARSE,
      y: y[i] / COARSE,
      z: z[i] / COARSE,
      k: bits[i] & 3,
      s: s[i] / 255 + 0.5,
      side: (bits[i] >> 2) & 1,
      flip: bits[i] & 8 ? 1 : -1,
      tone: tone[i] / 255 + 0.5,
    }));
  return { heights, trees };
}
