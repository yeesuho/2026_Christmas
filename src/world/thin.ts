/** Thinning out a mesh, without three.js: it runs in a helper thread (thin.worker.ts) or, where there is none, on the page itself. */
export type Simplify = typeof import('meshoptimizer/simplifier').MeshoptSimplifier;
export interface Ask {
  idx: Uint32Array;
  /** Corners in metres. */
  pos: Float32Array;
  nor?: Float32Array;
  /** What each level may stray, in metres. */
  errors: number[];
  /** Small loose pieces stay: a lamp is seen from much further away than its size. */
  keep?: boolean;
  /** Only the outline counts, whatever it saves. */
  bare?: boolean;
  /** The border stays as it is, because neighbours of another level meet it there. */
  edge?: boolean;
}
export interface Level {
  idx: Uint32Array;
  err: number;
}

export function levels(s: Simplify, q: Ask): Level[] {
  if (q.bare) {
    const [idx, err] = s.simplify(q.idx, q.pos, 3, 0, q.errors[0], ['ErrorAbsolute', 'Prune']);
    return [{ idx, err }];
  }
  const out: Level[] = [],
    least = q.idx.length < 900 ? 0.55 : 0.75;
  let idx = q.idx;
  for (const e of q.errors) {
    const [less, err] = q.nor
      ? s.simplifyWithAttributes(
          idx,
          q.pos,
          3,
          q.nor,
          3,
          [0.02, 0.02, 0.02],
          null,
          0,
          e,
          q.keep ? ['ErrorAbsolute'] : ['ErrorAbsolute', 'Prune'],
        )
      : s.simplify(idx, q.pos, 3, 0, e, q.edge ? ['ErrorAbsolute', 'LockBorder'] : ['ErrorAbsolute']);
    // a level that saves next to nothing is not worth its memory
    if (less.length > idx.length * least) continue;
    idx = less;
    out.push({ idx, err: Math.max(err, e * 0.6) });
  }
  return out;
}
