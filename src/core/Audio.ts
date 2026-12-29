import type * as THREE from 'three';
import { carolFor, glide, Music, type Track } from './Music';
import { NEED } from './Net';
import { Ringer } from './Ringer';
import { decode, fetchBytes, fetchJson, findOffset, RATE, Shuffle, type Index, type Sheet } from './Sprites';
import { lerp, rng, smooth } from './util';

export { carolFor, type Track };
export type Bus = 'museum' | 'world' | 'fx';
/** What the cat walks on; the same words as World.surface(). */
export type Ground = 'snow' | 'stone' | 'wood' | 'ice' | 'earth';
type Point = { x: number; y: number; z: number };
interface PlayOptions {
  at?: Point;
  /** 1 = as loud as this sound naturally is (tools/audio/build.py). */
  gain?: number;
  rate?: number;
  bus?: Bus;
  delay?: number;
  /** Distance in metres at which a sound with a place has its full loudness. */
  ref?: number;
}
interface Loop {
  name: string;
  gain: number;
  at?: { x: number; y: number; z: number };
  bus: Bus;
  ref: number;
  rate: number;
  node?: { src: AudioBufferSourceNode; gain: GainNode; pan?: PannerNode; set: number; gone: number };
}
interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  pan?: PannerNode;
  level: number;
}
/** In the order in which they are needed; the way into the painting already takes sounds from the second one. */
const FILES = ['hall', 'cat', 'village', 'rare'],
  WHEN = [NEED.people, NEED.sound, NEED.later, NEED.later],
  /** Tuned or unmistakable sounds that must not change from one time to the next. */
  STEADY = new Set([
    'chime',
    'star',
    'sparkle',
    'church_bell',
    'train_whistle',
    'portal_low',
    'portal_whoosh',
    'radio_click',
    'phone_shutter',
  ]),
  /** Events that count as a touch in one browser or another. */
  TOUCHES = ['pointerdown', 'pointerup', 'touchend', 'mousedown', 'keydown', 'click'],
  /** Overall gain in front of the limiter. */
  MASTER = 2.3,
  /** Reverberation, how fast its highs die (small = fast) and the delay of the first wall, in seconds. */
  ROOMS = {
    hall: { seconds: 1.9, dark: 0.1, pre: 0.018 },
    home: { seconds: 0.42, dark: 0.16, pre: 0.004 },
    church: { seconds: 2.6, dark: 0.08, pre: 0.022 },
  };
/** Pocket devices get plain panning, shorter echoes and fewer voices. */
const POCKET =
  typeof navigator !== 'undefined' &&
  (/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent)));

const offline = (c: BaseAudioContext): boolean => 'startRendering' in c,
  engine = (): typeof AudioContext | undefined => {
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    return w.AudioContext ?? w.webkitAudioContext;
  };

/**
 * One paw on the ground: which recordings, how loud, how fast. `k` = speed as a share of a full run; legs 0, 1 are the forelegs.
 * A walking cat is all but silent, a trot is crisper, at a run snow flies and the second paw of each pair is lighter.
 */
export function pawSounds(ground: Ground, k: number, leg: number): [name: string, gain: number, rate: number][] {
  const hind = leg > 1,
    run = smooth(0.55, 0.85, k),
    // a cat that stands and only shifts a paw makes hardly any sound
    still = lerp(0.3, 1, smooth(0.01, 0.13, k)),
    soft = still * lerp(lerp(0.5, 0.95, smooth(0.15, 0.55, k)) * (hind ? 0.78 : 1), leg % 2 ? 0.62 : 1.05, run),
    quick = 0.97 + 0.12 * k;
  // small paws in powder: lighter and a little higher than the recordings
  if (ground === 'snow') return run > 0.5 ? [['snow_run', soft * 0.9, quick + 0.04]] : [['snow_walk', soft * 0.85, quick + 0.06]];
  if (ground === 'stone')
    return run > 0.5
      ? [
          ['stone_paws', soft * 1.15, quick],
          ['snow_run', soft * 0.3, 1.1],
        ]
      : [['stone_paws', soft, quick]];
  if (ground === 'wood') return [['wood_paws', soft * 0.8, quick - 0.05]];
  return [[ground === 'ice' ? 'ice_paws' : 'leaves_paws', soft, quick]];
}

export class Audio {
  ctx?: BaseAudioContext;
  private master!: GainNode;
  private bus!: Record<Bus | 'music', GainNode>;
  private muffle!: BiquadFilterNode;
  private rooms!: Record<keyof typeof ROOMS, GainNode>;
  private index?: Index;
  private sheets = new Map<string, Sheet>();
  private decks = new Map<string, Shuffle>();
  private loops = new Map<string, Loop>();
  private voices: Voice[] = [];
  private most = POCKET ? 14 : 26;
  private hrtf = !POCKET;
  private ear: Point = { x: 0, y: 0, z: 0 };
  private hidden = false;
  private armed = false;
  private ringer = new Ringer();
  private tune = new Music(() => {
    const e = this.index?.sounds.radio_hiss,
      sheet = e && this.sheets.get(e.f);
    return sheet && e.loop ? { sheet, loop: e.loop, gain: e.g } : undefined;
  });
  /** What the loudspeakers were last told; most frames change nothing. */
  private told = { hall: 1, clear: 1, world: 1 };
  private room?: 'home' | 'church';

  constructor(public muted: boolean) {
    this.arm(true);
    if (typeof window !== 'undefined') window.addEventListener?.('online', () => void this.load());
  }

  /* ---------------------------------------------------------------- loading */
  private loading = false;
  /** Everything in the order of need. Call once the first picture is on the screen; called again, it fetches what is still missing. */
  async load(): Promise<void> {
    if (this.loading || this.sheets.size === FILES.length) return;
    this.loading = true;
    for (const n of Object.keys(ROOMS) as (keyof typeof ROOMS)[]) {
      this.tail(n);
      await new Promise((r) => setTimeout(r));
    }
    const files = FILES.map((f, i) => {
      const b = this.sheets.has(f) ? undefined : fetchBytes(`${f}.mp3`, WHEN[i]);
      b?.catch(() => {}); // answered for below
      return b;
    });
    for (const [i, f] of FILES.entries())
      try {
        this.index ??= await fetchJson<Index>('index.json');
        const b = await files[i];
        if (!b) continue;
        const buf = await decode(b, RATE);
        this.sheets.set(f, { buf, off: findOffset(buf.getChannelData(0), buf.sampleRate, this.index.mark) });
      } catch (e) {
        console.warn(`sound: ${f}`, e); // the piece works in silence, too
      }
    this.loading = false;
  }

  /* ---------------------------------------------------------------- the browser's permission */
  /** Nothing may sound before the first touch, and a phone call or another app can take the sound away again: every touch asks anew. */
  private arm(on: boolean): void {
    if (on === this.armed || typeof window === 'undefined' || !window.addEventListener) return;
    this.armed = on;
    for (const n of TOUCHES)
      if (on) window.addEventListener(n, this.touch, { capture: true, passive: true });
      else window.removeEventListener(n, this.touch, { capture: true });
  }
  private touch = (): void => void this.unlock();
  async unlock(): Promise<void> {
    // for somebody who wants silence no engine is started; switching the sound on comes by here again
    if (this.hidden || (this.muted && !this.ctx)) return;
    let c = this.ctx as AudioContext | undefined;
    if (!this.muted) void this.ringer.claim().then(() => this.ctx && this.check());
    if (!c) {
      const Live = engine();
      if (!Live) {
        this.arm(false);
        return;
      }
      c = new Live({ latencyHint: POCKET ? 'balanced' : 'interactive' });
      this.mount(c);
      c.onstatechange = () => this.check();
    }
    if (c.state !== 'running' && !this.muted) await c.resume().catch(() => {});
    this.check();
  }
  private check(): void {
    // 'suspended', or 'interrupted' on iOS
    this.arm(!this.muted && ((this.ctx as AudioContext).state !== 'running' || !this.ringer.ready));
  }
  /** Nothing keeps the piece silent any more. True as well where nobody wants to hear it, or no sound can be made. */
  get awake(): boolean {
    return this.muted || !engine() || (this.live && this.ringer.ready);
  }
  private get live(): boolean {
    const c = this.ctx;
    return !!c && (c.state === 'running' || offline(c));
  }
  /** Out of sight, out of hearing. */
  suspend(hidden: boolean): void {
    this.hidden = hidden;
    const c = this.ctx as AudioContext | undefined;
    if (!c) return;
    if (hidden) {
      this.ringer.pause();
      void c.suspend().catch(() => {});
    } else void this.unlock();
    if (!hidden) void this.load();
  }
  private rest = 0;
  setMuted(m: boolean): void {
    this.muted = m;
    const c = this.ctx as AudioContext | undefined;
    if (!c) return;
    glide(this.master.gain, m ? 0 : MASTER, c.currentTime, 0.05);
    clearTimeout(this.rest);
    // silence needs no processor
    if (m)
      this.rest = window.setTimeout(() => {
        this.ringer.release();
        void c.suspend().catch(() => {});
      }, 600);
    else void this.unlock();
  }

  /* ---------------------------------------------------------------- the desk */
  /** Builds the desk on a context; the recorder in dev/listen.ts hands in an offline one. */
  mount(c: BaseAudioContext): void {
    this.ctx = c;
    this.voices = [];
    for (const l of this.loops.values()) l.node = undefined;
    this.tune.unmount();
    const g = (v: number): GainNode => {
      const n = c.createGain();
      n.gain.value = v;
      return n;
    };
    this.master = g(this.muted ? 0 : MASTER);
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -9;
    lim.knee.value = 8;
    lim.ratio.value = 14;
    lim.attack.value = 0.002;
    lim.release.value = 0.2;
    this.master.connect(lim).connect(c.destination);
    this.muffle = c.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.Q.value = 0.5;
    this.muffle.frequency.value = lerp(210, 16000, this.told.clear ** 2.2);
    this.bus = { museum: g(this.told.hall), world: g(this.told.world), fx: g(1), music: g(1) };
    this.bus.museum.connect(this.muffle).connect(this.master);
    for (const b of ['world', 'fx', 'music'] as const) this.bus[b].connect(this.master);
    // the hall answers its visitors; indoors the cat's own sounds have walls around them
    this.rooms = { hall: g(0.42), home: g(0), church: g(0) };
    this.muffle.connect(this.rooms.hall);
    for (const r of [this.rooms.home, this.rooms.church]) for (const b of ['world', 'fx'] as const) this.bus[b].connect(r);
    this.bus.music.connect(this.rooms.home); // the wireless stands in the room
    // one at a time: each takes the processor a few milliseconds, and somebody is dragging the picture right now
    (['hall', 'home', 'church'] as const).forEach((n, i) => {
      const hang = (): void => {
        if (this.ctx === c) this.echo(this.rooms[n], n);
      };
      if (offline(c)) hang();
      else setTimeout(hang, 40 + i * 180);
    });
    const l = c.listener;
    if (l.upX) [l.upX.value, l.upY.value, l.upZ.value] = [0, 1, 0];
    this.setRoom();
  }
  /** Hangs a room behind `send`. */
  private echo(send: GainNode, name: keyof typeof ROOMS): void {
    const c = this.ctx!,
      d = this.tail(name),
      ir = c.createBuffer(d.length, d[0].length, c.sampleRate),
      v = c.createConvolver();
    d.forEach((q, ch) => ir.copyToChannel(q, ch));
    v.normalize = false;
    v.buffer = ir;
    send.connect(v).connect(this.master);
  }
  private tails = new Map<string, Float32Array<ArrayBuffer>[]>();
  /** Impulse response of a room, made while the piece loads: a few walls first, then a tail that loses its highs. */
  private tail(name: keyof typeof ROOMS): Float32Array<ArrayBuffer>[] {
    let t = this.tails.get(name);
    if (t) return t;
    const { seconds, dark, pre } = ROOMS[name],
      sr = 48000,
      n = Math.floor(seconds * (POCKET ? 0.65 : 1) * sr),
      from = Math.floor(pre * sr),
      fall = 10 ** (-3 / n);
    t = [];
    for (let ch = 0; ch < (POCKET ? 1 : 2); ch++) {
      const d = new Float32Array(n),
        r = rng(31 + ch);
      let y = 0,
        sum = 0,
        amp = 10 ** ((-3 * from) / n),
        open = 0;
      for (let i = from; i < n; i++) {
        if (!((i - from) & 63)) open = lerp(0.75, dark, Math.sqrt(i / n));
        y += (r() * 2 - 1 - y) * open;
        amp *= fall;
        d[i] = y * amp * Math.min(1, (i - from) / (0.02 * sr));
      }
      for (let k = 0; k < 6; k++)
        d[Math.floor((pre + 0.003 + k * (0.004 + seconds * 0.004) * (0.8 + 0.4 * r())) * sr)] += (k % 2 ? -0.36 : 0.36) * 0.72 ** k;
      for (let i = 0; i < n; i++) sum += d[i] * d[i];
      const k = 1 / Math.sqrt(sum);
      for (let i = 0; i < n; i++) d[i] *= k;
      t.push(d);
    }
    this.tails.set(name, t);
    return t;
  }
  /** Where the cat is: at home, in the church or under the open sky. */
  place(room: 'home' | 'church' | undefined): void {
    if (room === this.room) return;
    this.room = room;
    this.setRoom();
  }
  private setRoom(): void {
    this.tune.indoors(this.room === 'home', this.ctx);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    glide(this.rooms.home.gain, this.room === 'home' ? 0.34 : 0, t, 0.15);
    glide(this.rooms.church.gain, this.room === 'church' ? 0.6 : 0, t, 0.25);
  }
  private panner(p: Point, ref: number, roll: number): PannerNode {
    const n = this.ctx!.createPanner();
    n.panningModel = this.hrtf ? 'HRTF' : 'equalpower';
    n.distanceModel = 'inverse';
    n.refDistance = ref;
    n.rolloffFactor = roll;
    n.positionX.value = p.x;
    n.positionY.value = p.y;
    n.positionZ.value = p.z;
    return n;
  }

  /* ---------------------------------------------------------------- single sounds */
  play(name: string, o: PlayOptions = {}): void {
    const c = this.ctx,
      e = this.index?.sounds[name],
      sheet = e && this.sheets.get(e.f);
    if (import.meta.env.DEV && this.index && !e) console.warn(`no sound "${name}"`);
    if (!c || !e?.t || !sheet || !this.live || this.muted) return;
    const ref = o.ref ?? 2.4,
      steady = STEADY.has(name),
      own = e.g * (o.gain ?? 1) * (steady ? 1 : 0.88 + Math.random() * 0.24);
    let level = own;
    if (o.at) {
      const d = Math.hypot(o.at.x - this.ear.x, o.at.y - this.ear.y, o.at.z - this.ear.z);
      level *= ref / Math.max(ref, d);
    }
    // also false for a place that is not a number: a sound may be lost, but never a frame
    if (!(level >= 0.0012) || !this.makeRoom(level)) return;
    let bag = this.decks.get(name);
    if (!bag) this.decks.set(name, (bag = new Shuffle(e.t.length)));
    const [at, len] = e.t[bag.next()],
      src = c.createBufferSource(),
      gain = c.createGain(),
      out = this.bus[o.bus ?? 'fx'],
      v: Voice = { src, gain, level };
    src.buffer = sheet.buf;
    src.playbackRate.value = (o.rate ?? 1) * (steady ? 1 : 0.96 + Math.random() * 0.08);
    gain.gain.value = own;
    src.connect(gain);
    if (o.at) {
      v.pan = this.panner(o.at, ref, 1);
      gain.connect(v.pan).connect(out);
    } else gain.connect(out);
    src.onended = () => this.drop(v);
    src.start(c.currentTime + (o.delay ?? 0), at + sheet.off, len);
    this.voices.push(v);
  }
  /** True if there is room for one more; a louder newcomer takes the place of the faintest voice. */
  private makeRoom(level: number): boolean {
    if (this.voices.length < this.most) return true;
    let weak = this.voices[0];
    for (const v of this.voices) if (v.level < weak.level) weak = v;
    if (weak.level >= level) return false;
    const t = this.ctx!.currentTime;
    weak.gain.gain.setTargetAtTime(0, t, 0.012);
    weak.src.stop(t + 0.08);
    this.voices.splice(this.voices.indexOf(weak), 1);
    return true;
  }
  private drop(v: Voice): void {
    v.src.disconnect();
    v.gain.disconnect();
    v.pan?.disconnect();
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }
  /** A paw of the cat, or of somebody else's cat with a place of its own; see pawSounds. */
  paw(ground: Ground, k: number, leg: number, at?: Point): void {
    // at a run the second paw of a pair is often lost in the first; no two steps weigh the same
    if (k > 0.6 && Math.random() < (leg % 2 ? 0.5 : 0.12)) return;
    const weight = 0.72 + Math.random() * 0.5,
      size = 0.95 + Math.random() * 0.1;
    for (const [n, gain, rate] of pawSounds(ground, k, leg))
      this.play(n, { gain: (at ? gain * 0.7 : gain) * weight, rate: rate * size, at, ref: 1.8 });
  }

  /* ---------------------------------------------------------------- sounds that go on */
  /** Cheap enough for every frame. `id` may carry a suffix (`purr#museum`) to run one recording at several places. */
  loop(id: string, gain: number, at?: Point, bus: Bus = 'world', ref = 2.4, rate = 1): void {
    let l = this.loops.get(id);
    if (!l) {
      if (gain <= 0) return;
      this.loops.set(id, (l = { name: id.split('#')[0], gain, bus, ref, rate }));
    }
    l.gain = gain;
    l.rate = rate;
    if (at) {
      l.at ??= { x: 0, y: 0, z: 0 };
      l.at.x = at.x;
      l.at.y = at.y;
      l.at.z = at.z;
    }
  }
  private drive(l: Loop, now: number): void {
    const n = l.node;
    // what is too far away to be heard does not run
    let heard = l.gain;
    if (l.at) {
      const d = Math.hypot(l.at.x - this.ear.x, l.at.y - this.ear.y, l.at.z - this.ear.z);
      heard *= l.ref / (l.ref + 1.1 * Math.max(0, d - l.ref));
    }
    if (!n) {
      if (heard > 0.04) this.begin(l, now);
      return;
    }
    if (!(heard >= 0.03)) {
      if (!n.gone) {
        glide(n.gain.gain, 0, now, 0.3);
        n.set = 0;
        n.gone = now + 3;
      } else if (now > n.gone) {
        n.src.stop();
        n.src.disconnect();
        n.gain.disconnect();
        n.pan?.disconnect();
        l.node = undefined;
      }
      return;
    }
    const g = l.gain * this.index!.sounds[l.name].g;
    if (n.gone || Math.abs(g - n.set) > 0.02 * Math.max(g, n.set)) {
      glide(n.gain.gain, g, now, 0.3);
      n.set = g;
      n.gone = 0;
    }
    if (Math.abs(n.src.playbackRate.value - l.rate) > 0.01) n.src.playbackRate.value = l.rate;
    if (l.at && n.pan) {
      n.pan.positionX.value = l.at.x;
      n.pan.positionY.value = l.at.y;
      n.pan.positionZ.value = l.at.z;
    }
  }
  private begin(l: Loop, now: number): void {
    const c = this.ctx!,
      e = this.index?.sounds[l.name],
      sheet = e && this.sheets.get(e.f);
    if (!sheet || !e.loop) return;
    const src = c.createBufferSource(),
      gain = c.createGain(),
      [a, b] = e.loop,
      set = l.gain * e.g;
    src.buffer = sheet.buf;
    src.loop = true;
    src.loopStart = a + sheet.off;
    src.loopEnd = b + sheet.off;
    src.playbackRate.value = l.rate;
    gain.gain.value = 0;
    src.connect(gain);
    let pan: PannerNode | undefined;
    if (l.at) {
      pan = this.panner(l.at, l.ref, 1.1);
      gain.connect(pan).connect(this.bus[l.bus]);
    } else gain.connect(this.bus[l.bus]);
    glide(gain.gain, set, now, l.name === 'purr' ? 1.1 : 0.35); // a purr wells up
    src.start(0, src.loopStart + Math.random() * (b - a));
    l.node = { src, gain, pan, set, gone: 0 };
  }

  /* ---------------------------------------------------------------- the carols */
  /** The visitor's music switch in the settings. */
  setMusic(on: boolean): void {
    this.tune.on = on;
  }
  get musicOn(): boolean {
    return this.tune.on;
  }
  get track(): Track {
    return this.tune.want;
  }
  /** Which carol belongs to this moment and how much of it (0..1); safe to call every frame. */
  music(track: Track, level = 1): void {
    this.tune.want = track;
    this.tune.level = level;
  }
  /** Fetches a carol before it is needed, unless nobody is going to hear it. */
  prepare(track: Track): void {
    if (this.tune.on && !this.muted) this.tune.prepare(track);
  }
  /** Where the wireless stands. */
  wireless(p: Point): void {
    this.tune.place(p.x, p.y, p.z);
  }
  /** A new visit: the carols begin at the beginning. */
  rewind(): void {
    this.tune.rewind();
  }

  /* ---------------------------------------------------------------- the frame */
  /** The hall: `level` 0..1, `clarity` 1 = here, 0 = far away and under water. */
  museum(level: number, clarity: number, t = 0.25): void {
    const T = this.told;
    if (Math.abs(level - T.hall) < 0.004 && Math.abs(clarity - T.clear) < 0.004 && (level > 0 || !T.hall)) return;
    T.hall = level;
    T.clear = clarity;
    if (!this.ctx) return;
    glide(this.bus.museum.gain, level, this.ctx.currentTime, t);
    glide(this.muffle.frequency, lerp(210, 16000, clarity ** 2.2), this.ctx.currentTime, t);
  }
  worldLevel(v: number, t = 0.4): void {
    if (Math.abs(v - this.told.world) < 0.004 && (v > 0 || !this.told.world)) return;
    this.told.world = v;
    if (this.ctx) glide(this.bus.world.gain, v, this.ctx.currentTime, t);
  }
  /** Once per frame: where the ears are. Everything that goes on is brought up to date here. */
  listener(p: THREE.Vector3, f: THREE.Vector3): void {
    if (!Number.isFinite(p.x + p.y + p.z + f.x + f.y + f.z)) return;
    this.ear.x = p.x;
    this.ear.y = p.y;
    this.ear.z = p.z;
    const c = this.ctx;
    if (!c || !this.live) return;
    const l = c.listener;
    if (l.positionX) {
      l.positionX.value = p.x;
      l.positionY.value = p.y;
      l.positionZ.value = p.z;
      l.forwardX.value = f.x;
      l.forwardY.value = f.y;
      l.forwardZ.value = f.z;
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(f.x, f.y, f.z, 0, 1, 0);
    }
    for (const q of this.loops.values()) this.drive(q, c.currentTime);
    this.tune.update(c, this.bus.music, this.hrtf);
  }
  /** For tests and the console. */
  get stats(): Record<string, unknown> {
    return {
      state: this.ctx?.state,
      files: [...this.sheets.keys()],
      voices: this.voices.length,
      loops: [...this.loops].filter(([, l]) => l.node).map(([id, l]) => `${id} ${l.gain.toFixed(2)}`),
      music: this.tune.state,
      room: this.room,
      told: { ...this.told },
    };
  }
}
