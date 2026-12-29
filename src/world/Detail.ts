import * as THREE from 'three';
import { line, NEED } from '../core/Net';
import { inject, patch } from '../core/patch';
import { worldPatch, type Power } from './Materials';
import SCRIPT from './thin.worker.ts?worker&url';
import { levels, type Ask, type Level, type Simplify } from './thin';

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

/** One mesh in several densities over the same vertices, finest first; `err`: by how much each of them strays from the model. */
export interface Shape {
  geo: THREE.BufferGeometry[];
  err: number[];
}
/** A mesh on its way into a larger one: where it goes, and which of its triangles (all when left out). */
export interface Part {
  mesh: THREE.Mesh;
  to: THREE.Matrix4;
  idx?: ArrayLike<number>;
}
/** Colour, roughness, metalness and own light of a vertex. */
export type Paint = [r: number, g: number, b: number, rough: number, metal: number, lit: number];
/** Own light is stored in a byte. */
const LIT = 8;

const FULL = new Map<unknown, number>([
  [Int8Array, 127],
  [Uint8Array, 255],
  [Int16Array, 32767],
  [Uint16Array, 65535],
]);
/** The first `n` numbers of every vertex; the same as asking for them one by one, only quicker. */
const read = (a: Attribute, n: number): Float32Array => {
  const out = new Float32Array(a.count * n),
    from = a.array,
    mixed = a as THREE.InterleavedBufferAttribute,
    [step, o] = mixed.isInterleavedBufferAttribute ? [mixed.data.stride, mixed.offset] : [a.itemSize, 0],
    k = a.normalized ? 1 / (FULL.get(from.constructor) ?? 1) : 1;
  if (from instanceof Float32Array) floats(out, from, n, step, o, k);
  else if (from instanceof Int16Array) shorts(out, from, n, step, o, k);
  else if (from instanceof Uint16Array) wholes(out, from, n, step, o, k);
  else if (from instanceof Int8Array) chars(out, from, n, step, o, k);
  else bytes(out, from, n, step, o, k);
  return out;
};
// one loop for every kind of number: a loop that has met several kinds runs many times slower
function floats(out: Float32Array, a: Float32Array, n: number, step: number, o: number, k: number): void {
  for (let q = 0, s = o; q < out.length; s += step) for (let i = 0; i < n; i++) out[q++] = a[s + i] * k;
}
function shorts(out: Float32Array, a: Int16Array, n: number, step: number, o: number, k: number): void {
  for (let q = 0, s = o; q < out.length; s += step) for (let i = 0; i < n; i++) out[q++] = a[s + i] * k;
}
function wholes(out: Float32Array, a: Uint16Array, n: number, step: number, o: number, k: number): void {
  for (let q = 0, s = o; q < out.length; s += step) for (let i = 0; i < n; i++) out[q++] = a[s + i] * k;
}
function chars(out: Float32Array, a: Int8Array, n: number, step: number, o: number, k: number): void {
  for (let q = 0, s = o; q < out.length; s += step) for (let i = 0; i < n; i++) out[q++] = a[s + i] * k;
}
function bytes(out: Float32Array, a: ArrayLike<number>, n: number, step: number, o: number, k: number): void {
  for (let q = 0, s = o; q < out.length; s += step) for (let i = 0; i < n; i++) out[q++] = a[s + i] * k;
}
export const indexOf = (g: THREE.BufferGeometry): Uint32Array =>
  g.index ? new Uint32Array(g.index.array) : Uint32Array.from({ length: g.getAttribute('position').count }, (_, i) => i);
/** The same vertices under another list of triangles; costs only the list. */
export function relist(g: THREE.BufferGeometry, idx: Uint32Array): THREE.BufferGeometry {
  const o = new THREE.BufferGeometry();
  for (const k of Object.keys(g.attributes)) o.setAttribute(k, g.getAttribute(k));
  o.setIndex(new THREE.BufferAttribute(g.getAttribute('position').count < 65536 ? new Uint16Array(idx) : idx, 1));
  if (!g.boundingSphere) g.computeBoundingSphere();
  o.boundingSphere = g.boundingSphere;
  o.boundingBox = g.boundingBox;
  return o;
}

interface Helper {
  w: Worker;
  /** Triangles it still has on its table. */
  busy: number;
}
/**
 * Thins out meshes with the simplifier of meshoptimizer: 40 thousand triangles of a house take about 20 ms on a computer, the whole
 * village a phone two seconds. So helper threads do it, as long as they are asked in time (`ahead`, `aheadHull`).
 */
export class Thinner {
  private shapes = new Map<string, Shape>();
  private hulls = new Map<string, { pos: Float32Array; idx: Uint32Array }>();
  private helpers: Helper[] = [];
  private asked = new Map<string, Promise<void>>();
  private open = new Map<number, { q: Ask; h: Helper; ok: (l: Level[]) => void }>();
  private n = 0;
  private s?: Simplify;
  static async create(): Promise<Thinner> {
    const t = new Thinner();
    try {
      await t.hire();
    } catch {
      // no threads, or their script did not come
    }
    if (!t.helpers.length) await t.alone();
    return t;
  }
  private static script?: Promise<string>;
  /** Sends for the script of the helpers, by the way that does not lose heart when the connection does. */
  static expect(): Promise<string> {
    return (this.script ??= import.meta.env.DEV
      ? Promise.resolve(SCRIPT)
      : line.load(SCRIPT, NEED.home).then((b) => URL.createObjectURL(new Blob([b], { type: 'text/javascript' }))));
  }
  private async hire(): Promise<void> {
    if (typeof Worker === 'undefined') return;
    const script = await Thinner.expect();
    for (let i = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 2) >> 1)); i > 0; i--) {
      const h: Helper = { w: new Worker(script, { type: 'module' }), busy: 0 };
      h.w.onmessage = ({ data: [id, l] }: MessageEvent<[number, Level[] | null]>) => (l ? this.answer(id, l) : void this.alone());
      h.w.onerror = () => void this.alone();
      this.helpers.push(h);
    }
  }
  private strike?: Promise<void>;
  /** No helpers here, or they went on strike: the page does the work itself, also what they have left undone. */
  private alone(): Promise<void> {
    return (this.strike ??= (async () => {
      this.close();
      try {
        const { MeshoptSimplifier } = await import('meshoptimizer/simplifier');
        await MeshoptSimplifier.ready;
        this.s = MeshoptSimplifier;
      } catch {
        // then everything stays as fine as it is
      }
      for (const [id, o] of [...this.open]) this.answer(id, this.s ? levels(this.s, o.q) : []);
    })());
  }
  private answer(id: number, l: Level[]): void {
    const o = this.open.get(id);
    if (!o) return;
    this.open.delete(id);
    o.h.busy -= o.q.idx.length;
    o.ok(l);
  }
  private ask(q: Ask): Promise<Level[]> {
    if (this.s) return Promise.resolve(levels(this.s, q));
    if (!this.helpers.length) return this.alone().then(() => (this.s ? levels(this.s, q) : []));
    const h = this.helpers.reduce((a, b) => (b.busy < a.busy ? b : a));
    return new Promise((ok) => {
      h.busy += q.idx.length;
      this.open.set(this.n, { q, h, ok });
      h.w.postMessage([this.n++, q]);
    });
  }
  /** The helpers may go. */
  close(): void {
    for (const h of this.helpers) h.w.terminate();
    this.helpers = [];
  }
  private once(key: string, make: () => Promise<void>): Promise<void> {
    let p = this.asked.get(key);
    if (!p) this.asked.set(key, (p = make()));
    return p;
  }
  private keyOf(g: THREE.BufferGeometry, metres: number, errors: number[]): string {
    return `${g.uuid}|${metres.toFixed(3)}|${errors.join()}`;
  }
  private question(g: THREE.BufferGeometry, metres: number, errors: number[], keep: boolean): Ask {
    const pos = read(g.getAttribute('position'), 3),
      n = g.getAttribute('normal');
    for (let i = 0; i < pos.length; i++) pos[i] *= metres;
    return { idx: indexOf(g), pos, nor: n && read(n, 3), errors, keep };
  }
  private store(key: string, g: THREE.BufferGeometry, l: Level[]): Shape {
    const out: Shape = { geo: [g, ...l.map((q) => relist(g, q.idx))], err: [0, ...l.map((q) => q.err)] };
    this.shapes.set(key, out);
    return out;
  }
  /** Lets the helpers work out what `shape` will be asked for next. */
  async ahead(g: THREE.BufferGeometry, metres: number, errors: number[], keep = false): Promise<void> {
    const key = this.keyOf(g, metres, errors);
    if (errors.length && !this.shapes.has(key))
      await this.once(key, async () => void this.store(key, g, await this.ask(this.question(g, metres, errors, keep))));
  }
  /** The same for `hull`. */
  async aheadHull(shape: Shape, metres: number, error: number): Promise<void> {
    const { key, g, P } = this.outline(shape, metres, error);
    if (this.hulls.has(key)) return;
    await this.once(key, async () => {
      const [l] = await this.ask({ idx: indexOf(g), pos: P.map((v) => v * metres), errors: [error], bare: true });
      this.hulls.set(key, compact(P, l ? l.idx : indexOf(g)));
    });
  }
  private outline(shape: Shape, metres: number, error: number): { key: string; g: THREE.BufferGeometry; P: Float32Array } {
    const key = `${shape.geo[0].uuid}|${metres.toFixed(3)}|${error}`;
    let l = 0;
    while (l + 1 < shape.err.length && shape.err[l + 1] <= error * 0.6) l++;
    const g = shape.geo[l];
    return { key, g, P: this.hulls.has(key) || this.asked.has(key) ? NOTHING : read(g.getAttribute('position'), 3) };
  }
  /**
   * `metres`: how large one unit of the mesh is in the world; `errors`: what each level may stray, in metres. Small loose pieces
   * vanish once they are smaller than that, unless they give light (`keep`): a lamp is seen from much further away than its size.
   */
  shape(g: THREE.BufferGeometry, metres: number, errors: number[], keep = false): Shape {
    const key = this.keyOf(g, metres, errors);
    return (
      this.shapes.get(key) ?? this.store(key, g, this.s && errors.length ? levels(this.s, this.question(g, metres, errors, keep)) : [])
    );
  }
  /** Levels of a part of a large mesh, given by its triangles; they all share its vertices and keep the border of the part. */
  async patch(g: THREE.BufferGeometry, idx: Uint32Array, errors: number[]): Promise<Shape> {
    const { pos, idx: own, from } = compact(read(g.getAttribute('position'), 3), idx),
      l = await this.ask({ idx: own.slice(), pos, errors, edge: true }),
      ball = new THREE.Sphere().setFromPoints(Array.from({ length: pos.length / 3 }, (_, i) => new THREE.Vector3().fromArray(pos, i * 3)));
    return {
      geo: [idx, ...l.map((q) => q.idx.map((v) => from[v]))].map((i) => Object.assign(relist(g, i), { boundingSphere: ball })),
      err: [0, ...l.map((q) => q.err)],
    };
  }
  /** Bare triangles for the shadow pass: only the outline counts, so far fewer will do. Points in the space of the mesh. */
  hull(shape: Shape, metres: number, error: number): { pos: Float32Array; idx: Uint32Array } {
    const { key, g, P } = this.outline(shape, metres, error),
      old = this.hulls.get(key);
    if (old) return old;
    const idx = this.s
        ? levels(this.s, { idx: indexOf(g), pos: P.map((v) => v * metres), errors: [error], bare: true })[0].idx
        : indexOf(g),
      out = compact(P, idx);
    this.hulls.set(key, out);
    return out;
  }
}
const NOTHING = new Float32Array(0);
/** Drops the vertices no triangle uses; `from` tells which ones are left. */
function compact(P: Float32Array, idx: Uint32Array): { pos: Float32Array; idx: Uint32Array; from: Uint32Array } {
  const map = new Int32Array(P.length / 3).fill(-1),
    pos = new Float32Array(Math.min(idx.length * 3, P.length)),
    from = new Uint32Array(pos.length / 3),
    out = new Uint32Array(idx.length);
  let n = 0;
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i];
    if (map[v] < 0) {
      map[v] = n / 3;
      from[n / 3] = v;
      pos[n++] = P[v * 3];
      pos[n++] = P[v * 3 + 1];
      pos[n++] = P[v * 3 + 2];
    }
    out[i] = map[v];
  }
  return { pos: pos.slice(0, n), idx: out, from };
}

const turn = new THREE.Matrix3();
/** Several meshes as one, moved into a common space. With `paint` the finish of each travels in its vertices (see surfMaterial). */
export function merge(parts: Part[], paint?: (m: THREE.Mesh) => Paint): THREE.BufferGeometry {
  const lists = parts.map((q) => q.idx ?? indexOf(q.mesh.geometry)),
    // no more vertices than corners, no more than there were
    room = parts.reduce((s, q, i) => s + Math.min(lists[i].length, q.mesh.geometry.getAttribute('position').count), 0),
    pos = new Float32Array(room * 3),
    nor = new Int16Array(room * 4),
    col = new Uint16Array(room * 4),
    uv = parts.some((q) => q.mesh.geometry.getAttribute('uv')) && !paint ? new Float32Array(room * 2) : undefined,
    surf = paint && new Uint8Array(room * 4),
    idx = new Uint32Array(lists.reduce((s, l) => s + l.length, 0));
  let n = 0,
    k = 0;
  // plain numbers all the way: this runs over every vertex of the village while somebody waits
  parts.forEach((q, j) => {
    const g = q.mesh.geometry,
      take = (a: string, size: number): Float32Array | undefined => {
        const v = g.getAttribute(a) as Attribute | undefined;
        return v && read(v, size);
      },
      P = take('position', 3)!,
      N = take('normal', 3),
      U = uv && take('uv', 2),
      // what was joined before brings its colours and its finish along
      S = surf && take('aSurf', 3),
      f = S ? undefined : paint?.(q.mesh),
      // panes keep the lot of their curtains where others keep their shade; as plain light they need neither
      C = f && f[5] > 0 ? undefined : take('color', 3),
      list = lists[j],
      map = new Int32Array(P.length / 3).fill(-1),
      e = q.to.elements,
      t = turn.getNormalMatrix(q.to).elements;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (map[v] < 0) {
        map[v] = n;
        const a = v * 3,
          o = n * 4,
          x = P[a],
          y = P[a + 1],
          z = P[a + 2];
        pos[n * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
        pos[n * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        pos[n * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (N) {
          const nx = t[0] * N[a] + t[3] * N[a + 1] + t[6] * N[a + 2],
            ny = t[1] * N[a] + t[4] * N[a + 1] + t[7] * N[a + 2],
            nz = t[2] * N[a] + t[5] * N[a + 1] + t[8] * N[a + 2],
            l = 32767 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
          nor[o] = nx * l;
          nor[o + 1] = ny * l;
          nor[o + 2] = nz * l;
        } else nor[o + 1] = 32767;
        for (let c = 0; c < 3; c++) col[o + c] = Math.min(1, (C ? C[a + c] : 1) * (f ? f[c] : 1)) * 65535;
        col[o + 3] = 65535;
        if (uv && U) {
          uv[n * 2] = U[v * 2];
          uv[n * 2 + 1] = U[v * 2 + 1];
        }
        if (surf && S) for (let c = 0; c < 3; c++) surf[o + c] = S[a + c] * 255;
        else if (surf && f) {
          surf[o] = f[3] * 255;
          surf[o + 1] = f[4] * 255;
          surf[o + 2] = Math.min(255, (f[5] / LIT) * 255);
        }
        n++;
      }
      idx[k++] = map[v];
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos.slice(0, n * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor.slice(0, n * 4), 4, true));
  g.setAttribute('color', new THREE.BufferAttribute(col.slice(0, n * 4), 4, true));
  if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv.slice(0, n * 2), 2));
  if (surf) g.setAttribute('aSurf', new THREE.BufferAttribute(surf.slice(0, n * 4), 4, true));
  g.setIndex(new THREE.BufferAttribute(n < 65536 ? new Uint16Array(idx) : idx, 1));
  g.computeBoundingSphere();
  return g;
}

/* ------------------------------------------------------------------ one material for everything that has no picture on it */
const layersOf = (m: THREE.Material): string[] => ((m.userData as { layers?: { key: string }[] }).layers ?? []).map((l) => l.key);
/** Painted in one plain colour, so that its finish can travel in the vertices and it can share a draw call with others. */
export function isPlain(m: THREE.Material): boolean {
  const s = m as THREE.MeshStandardMaterial;
  return (
    !!s.isMeshStandardMaterial &&
    !s.map &&
    !s.normalMap &&
    !s.roughnessMap &&
    !s.transparent &&
    !s.alphaTest &&
    s.emissive.getHex() === 0 &&
    layersOf(m).join() === 'world'
  );
}
/** Its shader measures from the foot of the plant (wind, branches that draw back), so it cannot be moved into another space. */
export const isRooted = (m: THREE.Material): boolean => layersOf(m).some((k) => k === 'part' || k.startsWith('wind'));
const ON: Power = { value: 1 };
/** Colour, roughness, metalness and light come with the vertices (merge). `power` dims what gives light. */
export function surfMaterial(side: THREE.Side, power: Power = ON): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, vertexColors: true, side });
  patch(m, 'surf', (s) => {
    s.uniforms.uPow = power;
    s.vertexShader = inject(s.vertexShader, '#include <common>', '#include <common>\nattribute vec4 aSurf; varying vec4 vSurf;');
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvSurf = aSurf;');
    s.fragmentShader = inject(s.fragmentShader, '#include <common>', '#include <common>\nvarying vec4 vSurf; uniform float uPow;');
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <color_fragment>',
      `#include <color_fragment>\nvec3 own = diffuseColor.rgb * vSurf.z * ${LIT.toFixed(1)} * uPow; diffuseColor.rgb *= 1.0 - step(.002, vSurf.z);`,
    );
    s.fragmentShader = inject(s.fragmentShader, '#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;');
    s.fragmentShader = inject(s.fragmentShader, '#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;');
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance += own;',
    );
  });
  worldPatch(m);
  return m;
}

const averages = new WeakMap<object, [number, number, number]>();
/** Mean colour of a picture, in linear light when it is meant as a colour. */
function average(t: THREE.Texture | null): [number, number, number] {
  const img = t?.image as CanvasImageSource | undefined;
  if (!img) return [1, 1, 1];
  let a = averages.get(img);
  if (!a) {
    const S = 24,
      c = document.createElement('canvas');
    c.width = c.height = S;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(img, 0, 0, S, S);
    const d = x.getImageData(0, 0, S, S).data,
      sum = [0, 0, 0],
      col = new THREE.Color();
    for (let i = 0; i < d.length; i += 4) {
      col.setRGB(
        d[i] / 255,
        d[i + 1] / 255,
        d[i + 2] / 255,
        t!.colorSpace === THREE.SRGBColorSpace ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace,
      );
      sum[0] += col.r;
      sum[1] += col.g;
      sum[2] += col.b;
    }
    a = sum.map((v) => v / (S * S)) as [number, number, number];
    averages.set(img, a);
  }
  return a;
}
/** The coloured windows of the church are a landmark: they keep their own picture however far away they are. */
export const isLandmark = (m: THREE.Material): boolean => layersOf(m).includes('stained');
/** What is left of a material when the thing is so far away that no picture on it can be made out. Undefined: not to be painted. */
export function paintOf(m: THREE.Material): Paint | undefined {
  const s = m as THREE.MeshStandardMaterial,
    L = layersOf(m);
  // mean light of the window shaders in Materials.ts
  if (L.includes('window')) return [1, 0.49, 0.147, 0.35, 0, 1.08];
  if (L.includes('stained')) return [1, 0.54, 0.37, 0.35, 0, 0.65];
  if ((s as unknown as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
    const k = L.includes('bulbbulb') ? 4.5 : L.includes('bulbember') ? 3 : L.includes('bulbbulbglow') ? 2.9 : 0;
    return k ? [s.color.r, s.color.g, s.color.b, 1, 0, k] : undefined;
  }
  if (!s.isMeshStandardMaterial || s.transparent || s.alphaTest) return undefined;
  const a = average(s.map),
    r = average(s.roughnessMap);
  return [s.color.r * a[0], s.color.g * a[1], s.color.b * a[2], s.roughness * r[1], s.metalness, 0];
}

/** Even noise over the picture: two things that share the pixels by it, one below and one above a limit, melt into each other. */
export const NOISE = 'fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))))';
/** Instances leave between z and w metres from the lens. */
export function bandPatch(m: THREE.Material, band: { value: THREE.Vector4 }): void {
  patch(m, 'band', (s) => {
    s.uniforms.uBand = band;
    s.vertexShader = inject(s.vertexShader, '#include <common>', '#include <common>\nuniform vec4 uBand; varying float vBand;');
    s.vertexShader = inject(
      s.vertexShader,
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvBand = smoothstep(uBand.z, uBand.w, distance((modelMatrix * instanceMatrix[3]).xz, cameraPosition.xz));',
    );
    s.fragmentShader = inject(s.fragmentShader, '#include <common>', '#include <common>\nvarying float vBand;');
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>\nif (${NOISE} < vBand) discard;`,
    );
  });
}
/**
 * Every instance carries how much of it is there (`aFade`): 0..1 for one that is leaving, 3..2 for the one that takes its place. The
 * two share the pixels between them, so together they are always whole.
 */
export const fadeOut = (share: number): number => share;
export const fadeIn = (share: number): number => 3 - share;
export function fadePatch(m: THREE.Material): void {
  patch(m, 'fade', (s) => {
    s.vertexShader = inject(s.vertexShader, '#include <common>', '#include <common>\nattribute float aFade; varying float vFade;');
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
    s.fragmentShader = inject(s.fragmentShader, '#include <common>', '#include <common>\nvarying float vFade;');
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>\nif (vFade < .999 || vFade > 2.001) { float n = ${NOISE}; if (vFade < 1.5 ? n >= vFade : n < vFade - 2.0) discard; }`,
    );
  });
}
