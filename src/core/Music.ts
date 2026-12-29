import { decode, fetchBytes, fetchJson, type Sheet as Sprite } from './Sprites';

/** The old radio in the cat's home, the carols drifting over the village, or silence. */
export type Track = 'none' | 'radio' | 'village';
/** A carol in pieces that overlap by a breath; pieces and times come from tools/audio/carols.py. */
export interface Score {
  length: number;
  rate: number;
  /** File and the second at which it begins. */
  parts: [string, number][];
}
/** Loudness of each track under everything else, and how gently it comes and goes (seconds). */
const LEVEL = { radio: 0.135, village: 0.1 },
  RISE = { radio: 0.9, village: 1.5 },
  FALL = 0.32,
  /** After this long a falling track is silent and the next one may begin. */
  GONE = 2,
  /** Pieces are lined up this many seconds ahead. */
  AHEAD = 6,
  /** What a log wall lets through (Hz). */
  WALL = 800;

/** Glides to a value and, on the way to silence, really arrives there: a branch at zero costs nothing. */
export function glide(p: AudioParam, v: number, now: number, tau: number): void {
  p.cancelScheduledValues(now);
  p.setTargetAtTime(v, now, tau);
  if (v === 0) p.setValueAtTime(0, now + tau * 9);
}

/** Which piece plays at second `pos` of a track. */
export const pieceAt = (s: Score, pos: number): number => {
  let i = s.parts.length - 1;
  while (i > 0 && s.parts[i][1] > pos) i--;
  return i;
};

/**
 * Which carol belongs to a place. The radio is heard at home and, through the wall, for a few steps outside; only when it is out
 * of earshot do the carols of the village begin. `away` = seconds since the cat left the house, `far` = metres from its walls.
 */
export const carolFor = (home: boolean, away: number, far: number, radio: boolean): Track =>
  home ? (radio ? 'radio' : 'none') : radio && away < 5 && far < 6 ? 'radio' : 'village';

interface Deck {
  track: 'radio' | 'village';
  score: Score;
  gain: GainNode;
  /** Context time at which the track (its first turn) began. */
  from: number;
  /** Number of the next piece, counted on through all turns. */
  next: number;
  /** Silent at this time, 0 while it plays. */
  gone: number;
  set: number;
  playing: AudioBufferSourceNode[];
}

/** One tune at a time: the old one has faded before the next begins, each goes on where it stopped. Holds two pieces in memory. */
export class Music {
  on = true;
  want: Track = 'none';
  /** 0..1, how much of the music fits this moment. */
  level = 1;
  private scores?: Record<string, Score>;
  private asked = false;
  private store = new Map<string, { bytes?: Promise<ArrayBuffer>; buf?: AudioBuffer; busy?: boolean; wait?: number }>();
  private deck?: Deck;
  private stopped: Record<string, number> = { radio: 0, village: 0 };
  // the wireless: loudspeaker, wall, place in the room
  private set?: { in: GainNode; wall: BiquadFilterNode; pan: PannerNode; hiss?: AudioBufferSourceNode };
  private seat: [number, number, number] = [0, 1, 0];
  private clear = true;
  constructor(private hissing: () => { sheet: Sprite; loop: [number, number]; gain: number } | undefined) {}

  /** Fetches what a track needs to begin. */
  prepare(t: Track): void {
    if (!this.asked) {
      this.asked = true;
      fetchJson<Record<string, Score>>('music.json').then(
        (s) => {
          this.scores = s;
          this.prepare(t);
        },
        () => (this.asked = false),
      );
    }
    const s = t === 'none' ? undefined : this.scores?.[t];
    if (s) this.piece(s.parts[pieceAt(s, this.stopped[t])][0], s.rate);
  }
  private piece(file: string, rate: number): AudioBuffer | undefined {
    let s = this.store.get(file);
    if (!s) this.store.set(file, (s = {}));
    const e = s;
    if (!e.buf && !e.busy && !(performance.now() < (e.wait ?? 0))) {
      e.busy = true;
      e.bytes ??= fetchBytes(file);
      e.bytes
        .then((b) => decode(b.slice(0), rate))
        .then(
          (b) => (e.buf = b),
          () => {
            e.bytes = undefined;
            e.wait = performance.now() + 15000;
          },
        )
        .finally(() => (e.busy = false));
    }
    return e.buf;
  }

  place(x: number, y: number, z: number): void {
    this.seat = [x, y, z];
    if (this.set) this.put(this.set.pan);
  }
  private put(p: PannerNode): void {
    [p.positionX.value, p.positionY.value, p.positionZ.value] = this.seat;
  }
  /** Through the wall only the low part of the radio arrives. */
  indoors(clear: boolean, c?: BaseAudioContext): void {
    if (clear === this.clear) return;
    this.clear = clear;
    if (c && this.set) glide(this.set.wall.frequency, clear ? 9000 : WALL, c.currentTime, 0.22);
  }
  private wireless(c: BaseAudioContext, out: AudioNode, hrtf: boolean): GainNode {
    if (!this.set) {
      const g = c.createGain(),
        wall = c.createBiquadFilter(),
        pan = c.createPanner();
      wall.type = 'lowpass';
      wall.Q.value = 0.4;
      wall.frequency.value = this.clear ? 9000 : WALL;
      pan.panningModel = hrtf ? 'HRTF' : 'equalpower';
      pan.distanceModel = 'inverse';
      // a small room fills with its radio: beside it hardly louder than across the room
      pan.refDistance = 4;
      pan.rolloffFactor = 0.6;
      this.put(pan);
      g.connect(wall).connect(pan).connect(out);
      this.set = { in: g, wall, pan };
    }
    return this.set.in;
  }

  /** Once per frame. */
  update(c: BaseAudioContext, out: AudioNode, hrtf: boolean): void {
    const now = c.currentTime,
      want = this.on ? this.want : 'none',
      d = this.deck;
    if (d) {
      if (d.track !== want) {
        if (!d.gone) {
          d.gone = now + GONE;
          d.set = 0;
          glide(d.gain.gain, 0, now, FALL);
        } else if (now > d.gone) this.eject(d, now);
      } else {
        const v = LEVEL[d.track] * this.level;
        if (d.gone || Math.abs(v - d.set) > 0.01 * LEVEL[d.track]) {
          glide(d.gain.gain, v, now, d.gone ? 0.6 : RISE[d.track]);
          d.gone = 0;
          d.set = v;
        }
      }
      if (this.deck) this.feed(c, d, now);
      return;
    }
    if (want === 'none') return;
    this.prepare(want);
    const s = this.scores?.[want],
      pos = this.stopped[want];
    if (!s || !this.piece(s.parts[pieceAt(s, pos)][0], s.rate)) return;
    const gain = c.createGain(),
      v = LEVEL[want] * this.level;
    gain.gain.value = 0;
    gain.connect(want === 'radio' ? this.wireless(c, out, hrtf) : out);
    glide(gain.gain, v, now, RISE[want]);
    this.deck = { track: want, score: s, gain, from: now + 0.05 - pos, next: pieceAt(s, pos), gone: 0, set: v, playing: [] };
    if (want === 'radio') this.hiss(c, gain);
    this.feed(c, this.deck, now);
  }
  /** Lines up the pieces that begin soon. */
  private feed(c: BaseAudioContext, d: Deck, now: number): void {
    const { parts, length, rate } = d.score,
      n = parts.length;
    for (;;) {
      const i = d.next % n,
        when = d.from + Math.floor(d.next / n) * length + parts[i][1];
      if (when - now > AHEAD) break;
      const b = this.piece(parts[i][0], rate);
      if (!b) break;
      const late = Math.max(0, now + 0.02 - when);
      if (late < b.duration) {
        const s = c.createBufferSource();
        s.buffer = b;
        s.connect(d.gain);
        s.onended = () => {
          s.disconnect();
          d.playing = d.playing.filter((q) => q !== s);
        };
        s.start(when + late, late);
        d.playing.push(s);
      }
      d.next++;
      const soon = parts[d.next % n][0];
      for (const [f, q] of this.store) if (f !== soon && !q.busy) q.buf = undefined;
      this.piece(soon, rate);
    }
  }
  private hiss(c: BaseAudioContext, to: GainNode): void {
    const h = this.hissing();
    if (!h) return;
    const s = c.createBufferSource(),
      g = c.createGain();
    s.buffer = h.sheet.buf;
    s.loop = true;
    s.loopStart = h.loop[0] + h.sheet.off;
    s.loopEnd = h.loop[1] + h.sheet.off;
    // it finds its station: a rush of static that sinks under the music
    const v = (h.gain * 2.6) / LEVEL.radio,
      now = c.currentTime;
    g.gain.setValueAtTime(v * 4, now);
    g.gain.setTargetAtTime(v, now + 0.35, 0.7);
    s.connect(g).connect(to);
    s.start(0, s.loopStart);
    this.set!.hiss = s;
  }
  private eject(d: Deck, now: number): void {
    this.stopped[d.track] = (((now - d.from) % d.score.length) + d.score.length) % d.score.length;
    for (const s of d.playing) {
      s.onended = null;
      s.stop();
      s.disconnect();
    }
    if (d.track === 'radio') {
      this.set?.hiss?.stop();
      if (this.set) this.set.hiss = undefined;
    }
    d.gain.disconnect();
    this.deck = undefined;
  }
  /** Forgets everything that belonged to a former context. */
  unmount(): void {
    this.deck = this.set = undefined;
  }
  /** The next visit begins with the first bar again. */
  rewind(): void {
    this.stopped = { radio: 0, village: 0 };
  }
  get state(): Record<string, unknown> {
    const d = this.deck;
    return {
      want: this.want,
      on: this.on,
      level: this.level,
      playing: d?.track,
      fading: !!d?.gone,
      pieces: d?.playing.length ?? 0,
      at: { ...this.stopped },
    };
  }
}
