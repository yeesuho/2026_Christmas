/**
 * Dev-only: what one frame costs, all over the village. Open /?test, wait until T.app.ready, T.play(), then in the console
 *   const B = await import('/src/dev/budget.ts'); await B.survey(T)            12 places x 8 directions x 4 quality levels
 *   B.costs(T)                                                                 the dearest objects of the present view
 *   await B.pictures(T, 'medium', 'before')                                    the same views as pictures in docs/.tmp
 * Calls and triangles are counted by three.js and include the shadow pass and the passes of the picture (bloom, composite).
 */
import type * as THREE from 'three';
import type { QualityName } from '../config';
import type { App } from '../core/App';

interface Driver {
  app: App;
  put(x: number, z: number, yaw?: number, y?: number): string;
  fast(on: boolean): void;
}
/** Name, x, z and, where a floor lies above the ground, its height. */
export const PLACES: [string, number, number, number?][] = [
  ['home', 0.4, 3.4],
  ['door', 7, 2.3],
  ['lane', 12.8, -7],
  ['plaza', 7.5, -30],
  ['west', -13, -41.6],
  ['clearing', -33, -55],
  ['cabin', -44, -78],
  ['trail', -66, -58.2],
  ['hill', 1.5, -65],
  ['church', 1.5, -74],
  ['overlook', 17, -85.4, 0.6],
  ['lake', 45, -66],
];
/** Allowed in any direction: triangles, calls. */
export const BUDGET: Partial<Record<QualityName, [number, number]>> = { low: [350e3, 200], medium: [600e3, 250] };
type Row = { place: string; calls: number; tris: number; meanCalls: number; meanTris: number };

const breath = (): Promise<void> => new Promise((r) => setTimeout(r, 0)),
  level = (T: Driver, q: QualityName): void => (T.app as unknown as { setQuality(q: QualityName): void }).setQuality(q);
/** The dearer of two frames in a row: the shadows of the moon are drawn in every other one. */
function cost(T: Driver, dt = 1 / 60): { calls: number; tris: number } {
  let calls = 0,
    tris = 0;
  for (let i = 0; i < 2; i++) {
    T.app.frame(dt);
    const r = T.app.renderer.gl.info.render;
    calls = Math.max(calls, r.calls);
    tris = Math.max(tris, r.triangles);
  }
  return { calls, tris };
}
function look(T: Driver, [, x, z, y]: (typeof PLACES)[number], yaw: number): void {
  T.fast(true);
  T.put(x, z, yaw, y);
  T.fast(false);
}
export async function survey(T: Driver, levels: QualityName[] = ['low', 'medium', 'high', 'ultra']): Promise<Record<string, Row[]>> {
  const out: Record<string, Row[]> = {},
    was = (T.app as unknown as { quality: QualityName }).quality;
  for (const q of levels) {
    level(T, q);
    out[q] = [];
    for (const p of PLACES) {
      const all: { calls: number; tris: number }[] = [];
      for (let i = 0; i < 8; i++) {
        look(T, p, (i * Math.PI) / 4);
        all.push(cost(T));
        await breath();
      }
      const sum = (f: 'calls' | 'tris'): number => Math.round(all.reduce((s, a) => s + a[f], 0) / all.length),
        top = (f: 'calls' | 'tris'): number => Math.max(...all.map((a) => a[f]));
      out[q].push({ place: p[0], calls: top('calls'), tris: top('tris'), meanCalls: sum('calls'), meanTris: sum('tris') });
    }
  }
  level(T, was);
  return out;
}
/** One line per place and level: the dearest direction (and the mean of all), with a mark where the budget is broken. */
export function table(s: Record<string, Row[]>): string {
  return Object.entries(s)
    .flatMap(([q, rows]) => {
      const b = BUDGET[q as QualityName];
      return rows.map(
        (r) =>
          `${q.padEnd(7)}${r.place.padEnd(10)}${String(r.calls).padStart(5)} (${r.meanCalls})  ${(r.tris / 1000).toFixed(0).padStart(5)}k (${(r.meanTris / 1000).toFixed(0)}k)${b && (r.tris > b[0] || r.calls > b[1]) ? '  OVER' : ''}`,
      );
    })
    .join('\n');
}

const nameOf = (o: THREE.Object3D): string => {
  const parts: string[] = [];
  for (let p: THREE.Object3D | null = o; p && parts.length < 4; p = p.parent) if (p.name) parts.push(p.name);
  const m = (o as THREE.Mesh).material as THREE.Material | undefined;
  return `${parts.reverse().join('/') || o.type}${(o as THREE.InstancedMesh).isInstancedMesh ? ` x${(o as THREE.InstancedMesh).count}` : ''}${m?.name ? ` [${m.name}]` : ''}`;
};
/** What each object of the present view costs, dearest first: [name, pass, calls, triangles]. */
export function costs(T: Driver, n = 40): [string, string, number, number][] {
  type Draw = (cam: unknown, scene: unknown, geo: unknown, mat: { type?: string }, o: THREE.Object3D, group: unknown) => void;
  const gl = T.app.renderer.gl as unknown as { renderBufferDirect: Draw; info: THREE.WebGLInfo },
    real = gl.renderBufferDirect,
    sum = new Map<string, [string, string, number, number]>();
  gl.renderBufferDirect = (cam, scene, geo, mat, o, group) => {
    const r = gl.info.render,
      t = r.triangles,
      c = r.calls;
    real.call(gl, cam, scene, geo, mat, o, group);
    const pass = /Depth|Distance/.test(mat.type ?? '') ? 'shadow' : 'main',
      key = `${pass}${nameOf(o)}`,
      e = sum.get(key) ?? [nameOf(o), pass, 0, 0];
    e[2] += r.calls - c;
    e[3] += r.triangles - t;
    sum.set(key, e);
  };
  try {
    // the frame in which the moon draws its shadows
    let best = 0;
    for (let i = 0; i < 2; i++) {
      const kept = new Map(sum);
      sum.clear();
      T.app.frame(1 / 60);
      if (gl.info.render.triangles >= best) best = gl.info.render.triangles;
      else {
        sum.clear();
        for (const [k, v] of kept) sum.set(k, v);
      }
    }
  } finally {
    gl.renderBufferDirect = real;
  }
  return [...sum.values()].sort((a, b) => b[3] - a[3]).slice(0, n);
}
/** The first direction of every place (or the given ones) as pictures: docs/.tmp/tmp-phone-<tag>-<place><direction>.jpg */
export async function pictures(
  T: Driver,
  q: QualityName,
  tag: string,
  which: [string, number][] = PLACES.map((p) => [p[0], 4]),
): Promise<string[]> {
  const out: string[] = [];
  level(T, q);
  for (const [name, dir] of which) {
    look(
      T,
      PLACES.find((p) => p[0] === name)!,
      (dir * Math.PI) / 4,
    );
    T.app.frame(1 / 60);
    T.app.frame(1 / 60);
    const c = document.getElementById('view') as HTMLCanvasElement,
      b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92)),
      file = `tmp-phone-${tag}-${name}${dir}`;
    await fetch(`/__capture/${file}.jpg`, { method: 'POST', body: b });
    out.push(file);
  }
  return out;
}

/**
 * The same instant twice: once with everything drawn in full, once as the visitor gets it. Returns the share of pixels that differ
 * visibly and the largest difference of any 32 x 32 patch; `save` keeps both pictures and what differs in docs/.tmp.
 */
export async function compare(
  T: Driver,
  q: QualityName,
  views: [place: string, direction: number][] = PLACES.flatMap((p): [string, number][] => [0, 3, 6].map((d) => [p[0], d])),
  save = false,
): Promise<{ view: string; pixels: number; patch: number; tris: string }[]> {
  type Inner = {
    tolerance: number;
    near: number;
    far: number;
    was: THREE.Vector3;
    view: { sees: unknown; spans: unknown; ajar: unknown };
  };
  const S = T.app.world.scenery as unknown as Inner,
    V = S.view,
    c = document.getElementById('view') as HTMLCanvasElement,
    pen = Object.assign(document.createElement('canvas'), { width: c.width, height: c.height }).getContext('2d', {
      willReadFrequently: true,
    })!,
    grab = (): ImageData => {
      // twice, so that the shadows are drawn as well; hardly any time passes
      T.app.frame(1e-4);
      T.app.frame(1e-4);
      pen.drawImage(c, 0, 0);
      return pen.getImageData(0, 0, c.width, c.height);
    },
    keep = async (d: ImageData, name: string): Promise<void> => {
      pen.putImageData(d, 0, 0);
      const b = await new Promise<Blob | null>((r) => pen.canvas.toBlob(r, 'image/jpeg', 0.92));
      await fetch(`/__capture/tmp-phone-${name}.jpg`, { method: 'POST', body: b });
    },
    out: { view: string; pixels: number; patch: number; tris: string }[] = [];
  level(T, q);
  for (const [name, dir] of views) {
    look(
      T,
      PLACES.find((p) => p[0] === name)!,
      (dir * Math.PI) / 4,
    );
    T.app.frame(1e-4);
    if (pen.canvas.width !== c.width) Object.assign(pen.canvas, { width: c.width, height: c.height });
    const now = grab(),
      cheap = cost(T, 1e-4).tris,
      was = [S.tolerance, S.near, S.far] as const;
    S.tolerance = 0;
    S.near = 900;
    S.far = 901;
    S.was.set(1e9, 0, 0);
    V.sees = V.spans = V.ajar = (): boolean => true;
    const full = grab(),
      dear = cost(T, 1e-4).tris;
    for (const k of ['sees', 'spans', 'ajar'] as const) delete (V as Partial<Inner['view']>)[k];
    S.tolerance = was[0];
    S.near = was[1];
    S.far = was[2];
    S.was.set(1e9, 0, 0);
    let bad = 0,
      patch = 0;
    const w = now.width,
      sum = new Float32Array(Math.ceil(w / 32) * Math.ceil(now.height / 32)),
      diff = new ImageData(w, now.height);
    for (let i = 0, p = 0; i < now.data.length; i += 4, p++) {
      const e = [0, 1, 2].map((k) => now.data[i + k] - full.data[i + k]),
        m = Math.max(...e.map(Math.abs));
      if (m > 24) bad++;
      const x = p % w,
        cell = (Math.floor(Math.floor(p / w) / 32) * Math.ceil(w / 32) + Math.floor(x / 32)) | 0;
      sum[cell] += (e[0] + e[1] + e[2]) / 3;
      for (let k = 0; k < 3; k++) diff.data[i + k] = 128 + e[k] * 2;
      diff.data[i + 3] = 255;
    }
    for (const s of sum) patch = Math.max(patch, Math.abs(s) / 1024);
    out.push({
      view: name + dir,
      pixels: +((bad / (now.data.length / 4)) * 100).toFixed(2),
      patch: +patch.toFixed(1),
      tris: `${Math.round(cheap / 1000)}k of ${Math.round(dear / 1000)}k`,
    });
    if (save) {
      await keep(full, `${q}-${name}${dir}-full`);
      await keep(now, `${q}-${name}${dir}-now`);
      await keep(diff, `${q}-${name}${dir}-diff`);
    }
    await breath();
  }
  return out;
}
