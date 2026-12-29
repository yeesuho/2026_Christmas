/** One square of the ground: its triangles and the corners of its box. */
export interface Tile {
  idx: Uint32Array;
  hull: Float32Array;
}
/** Borders of parts of about `size` cells. */
const cuts = (cells: number, size: number): number[] => {
  const n = Math.max(1, Math.round(cells / size));
  return Array.from({ length: n + 1 }, (_, i) => Math.round((i * cells) / n));
};

/**
 * Cuts the ground into squares of about `size` cells, so that what lies behind the lens can be left out. `index` is the list of the
 * whole mesh: first a grid of `nx` by `nz` vertices, then whatever surrounds it; the latter goes with the nearest square.
 */
export function cutGround(pos: ArrayLike<number>, index: ArrayLike<number>, nx: number, nz: number, size = 32): Tile[] {
  const cx = cuts(nx - 1, size),
    cz = cuts(nz - 1, size),
    lists: number[][] = Array.from({ length: (cx.length - 1) * (cz.length - 1) }, () => []),
    grid = (nx - 1) * (nz - 1) * 6,
    cell = pos[3] - pos[0],
    part = (u: number, c: number[]): number => {
      let n = 0;
      while (n < c.length - 2 && u >= c[n + 1]) n++;
      return n;
    };
  for (let k = 0; k < index.length; k += 3) {
    const a = index[k],
      b = index[k + 1],
      c = index[k + 2];
    let i: number, j: number;
    if (k < grid) {
      i = Math.min(a % nx, b % nx, c % nx);
      j = Math.floor(Math.min(a, b, c) / nx);
    } else {
      i = (pos[a * 3] - pos[0]) / cell;
      j = (pos[a * 3 + 2] - pos[2]) / cell;
    }
    lists[part(j, cz) * (cx.length - 1) + part(i, cx)].push(a, b, c);
  }
  return lists.map((l) => {
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity],
      hull = new Float32Array(24);
    for (const v of l)
      for (let o = 0; o < 3; o++) {
        lo[o] = Math.min(lo[o], pos[v * 3 + o]);
        hi[o] = Math.max(hi[o], pos[v * 3 + o]);
      }
    for (let q = 0; q < 8; q++) hull.set([q & 1 ? hi[0] : lo[0], q & 2 ? hi[1] : lo[1], q & 4 ? hi[2] : lo[2]], q * 3);
    return { idx: Uint32Array.from(l), hull };
  });
}
