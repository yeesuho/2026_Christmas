import versions from './versions';

const BASE = import.meta.env.BASE_URL;
/** Address of a file in public/. The version of its content goes along (tools/vite-versions.ts), so browsers may keep it for a year. */
export const address = (path: string): string => `${BASE}${path}${versions[path] ? `?v=${versions[path]}` : ''}`;

/** When something is needed; what is needed first is fetched first. */
export const NEED = { picture: 0, hall: 1, people: 2, home: 3, village: 4, far: 5, sound: 6, later: 7 } as const;
export type Need = (typeof NEED)[keyof typeof NEED];

interface Job {
  url: string;
  need: number;
  tries: number;
  ok: (b: ArrayBuffer) => void;
  no: (e: unknown) => void;
}
/** Enough to keep a line with long delays busy, few enough that what comes first really comes first. */
const LINES = 6,
  /** Seconds without a single byte after which a connection counts as dead. */
  SILENCE = 12,
  /** Pauses between the attempts in seconds: a train tunnel or a lift may last half a minute. */
  PAUSES = [0.4, 1, 2, 4, 8, 12];

/** Fetches in the order of need, a few files at a time, and does not lose heart when the connection does. */
export class Line {
  private waiting: Job[] = [];
  private busy = new Set<Job>();
  private asleep = new Set<() => void>();
  constructor(
    private get: (url: string, need: number) => Promise<ArrayBuffer> = download,
    private pauses = PAUSES,
  ) {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    const wake = (): void => this.wake();
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', () => document.hidden || wake());
  }
  private asked = 0;
  private settled = 0;
  /** Share of the files written down so far that are here, or were given up. */
  get share(): number {
    return this.asked ? this.settled / this.asked : 0;
  }
  load(url: string, need: number): Promise<ArrayBuffer> {
    this.asked++;
    return new Promise((ok, no) => {
      const then =
        <T>(f: (v: T) => void) =>
        (v: T): void => {
          this.settled++;
          f(v);
        };
      this.waiting.push({ url, need, tries: 0, ok: then(ok), no: then(no) });
      // the whole list of a stage is written down before the first one goes
      queueMicrotask(() => this.pump());
    });
  }
  /** Somebody waits for it now: it overtakes what is only fetched ahead. */
  hurry(url: string, need: number): void {
    for (const j of this.waiting) if (j.url === url) j.need = Math.min(j.need, need);
  }
  /** The connection may be back: no need to sit out the pauses. */
  wake(): void {
    for (const f of [...this.asleep]) f();
  }
  private pump(): void {
    for (;;) {
      let k = 0;
      this.waiting.forEach((j, i) => {
        if (j.need < this.waiting[k].need) k = i;
      });
      const j = this.waiting[k];
      if (!j) return;
      // nothing takes the line away from the first picture
      const first = [...this.busy].filter((b) => b.need === NEED.picture).length;
      if (this.busy.size >= (first > 1 && j.need > NEED.picture ? first : LINES)) return;
      this.waiting.splice(k, 1);
      this.busy.add(j);
      this.get(j.url, j.need).then(
        (b) => this.done(j, () => j.ok(b)),
        (e) => this.done(j, () => this.again(j, e)),
      );
    }
  }
  private done(j: Job, then: () => void): void {
    this.busy.delete(j);
    then();
    this.pump();
  }
  private again(j: Job, e: unknown): void {
    // a file that is not there will not be there in a minute either
    const last = e instanceof Missing ? 2 : this.pauses.length;
    if (j.tries >= last) return j.no(e);
    const go = (): void => {
        clearTimeout(t);
        this.asleep.delete(go);
        this.waiting.push(j);
        this.pump();
      },
      t = setTimeout(go, this.pauses[j.tries++] * 1000);
    this.asleep.add(go);
  }
}
class Missing extends Error {}

/** Requests that index.html sent out before this script was there. */
const early = (globalThis as { early?: Record<string, Promise<Response>> }).early ?? {};
async function download(url: string, need: number): Promise<ArrayBuffer> {
  const stop = new AbortController();
  let watch = 0;
  const alive = (): void => {
    clearTimeout(watch);
    watch = window.setTimeout(() => stop.abort(), SILENCE * 1000);
  };
  alive();
  try {
    const sent = early[url];
    delete early[url];
    // what index.html has sent out knows nothing of this watch, so its silence has to be noticed here
    const dead = new Promise<never>((_, no) => stop.signal.addEventListener('abort', () => no(new Error(`silence: ${url}`))));
    dead.catch(() => {});
    const r = await (sent
      ? Promise.race([sent, dead])
      : fetch(url, { signal: stop.signal, priority: need < NEED.sound ? 'auto' : 'low' } as RequestInit));
    if (!r.ok)
      throw r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429
        ? new Missing(`${r.status} ${url}`)
        : new Error(`${r.status} ${url}`);
    if (!r.body?.getReader) return await r.arrayBuffer();
    const parts: Uint8Array[] = [],
      from = r.body.getReader();
    stop.signal.addEventListener('abort', () => void from.cancel().catch(() => {}));
    let size = 0;
    for (;;) {
      const { done, value } = await from.read();
      if (stop.signal.aborted) throw new Error(`silence: ${url}`);
      if (done) break;
      alive();
      parts.push(value);
      size += value.length;
    }
    if (parts.length === 1 && parts[0].byteLength === parts[0].buffer.byteLength) return parts[0].buffer as ArrayBuffer;
    const all = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    return all.buffer;
  } finally {
    clearTimeout(watch);
  }
}
export const line = new Line();
/** The physics engine takes its place in the line, too (tools/vite-rapier.ts). */
export const engine = (url: string): Promise<ArrayBuffer> => line.load(url, NEED.hall);

/** What was fetched, or is on its way, for whoever asks next. Emptied when the piece is ready. */
const store = new Map<string, Promise<ArrayBuffer>>();
export function bytes(path: string, need: number): Promise<ArrayBuffer> {
  const url = address(path);
  let p = store.get(url);
  if (p) line.hurry(url, need);
  else {
    p = line.load(url, need);
    p.catch(() => store.delete(url));
    store.set(url, p);
  }
  return p;
}
export const forget = (): void => store.clear();

/** Unpacks what tools/models.mjs has gzipped; anything else passes through. */
export async function unpack(b: ArrayBuffer): Promise<ArrayBuffer> {
  const d = new Uint8Array(b);
  if (d[0] !== 0x1f || d[1] !== 0x8b) return b;
  if (typeof DecompressionStream !== 'undefined')
    return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  // Safari before 16.4
  const { gunzipSync } = await import('three/examples/jsm/libs/fflate.module.js'),
    out = gunzipSync(d);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
