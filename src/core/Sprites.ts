import { address, line, NEED } from './Net';

/** Written by tools/audio/build.py: where each sound lies in its file and how loud it has to be played. */
export interface Entry {
  /** File. */
  f: string;
  /** Gain that brings it to its natural loudness. */
  g: number;
  /** Takes: start and length in seconds. */
  t?: [number, number][];
  /** A seamless loop: first and last moment. */
  loop?: [number, number];
}
export interface Index {
  /** Every file has a click here; decoders disagree about the silence in front of it. */
  mark: number;
  files: Record<string, { seconds: number; bytes: number }>;
  sounds: Record<string, Entry>;
}
export interface Sheet {
  buf: AudioBuffer;
  /** Seconds to add to every time in the index. */
  off: number;
}
/** Half the memory of the usual 48 kHz stereo and nothing lost that a phone could play. */
export const RATE = 32000;

/** In one line with the pictures and models: what is needed now goes first, the rest waits until those are through. */
export const fetchBytes = (file: string, need: number = NEED.hall): Promise<ArrayBuffer> => line.load(address(`audio/${file}`), need);
export const fetchJson = async <T>(file: string): Promise<T> => JSON.parse(new TextDecoder().decode(await fetchBytes(file))) as T;

/** Unpacks an MP3 at `rate`. Needs no permission to play, so everything is ready before the first touch. */
export function decode(data: ArrayBuffer, rate: number): Promise<AudioBuffer> {
  const w = window as unknown as {
      OfflineAudioContext?: typeof OfflineAudioContext;
      webkitOfflineAudioContext?: typeof OfflineAudioContext;
    },
    Offline = w.OfflineAudioContext ?? w.webkitOfflineAudioContext;
  if (!Offline) return Promise.reject(new Error('no web audio'));
  let c: OfflineAudioContext;
  try {
    c = new Offline(1, 1, rate);
  } catch {
    c = new Offline(1, 1, 44100); // Safari before 14.1 knows no lower rate
  }
  // old Safari answers through the callbacks only
  return new Promise((ok, no) => {
    (c.decodeAudioData(data, ok, no) as Promise<AudioBuffer> | undefined)?.catch(() => {});
  });
}

/** How much later (or earlier) than planned this decoder begins. */
export function findOffset(d: Float32Array, rate: number, mark: number): number {
  let top = 0,
    at = 0;
  for (let i = 0; i < Math.min(d.length, rate * 0.2); i++) {
    const v = Math.abs(d[i]);
    if (v > top) {
      top = v;
      at = i;
    }
  }
  return top > 0.3 ? at / rate - mark : 0;
}

/** Deals the takes of a sound like cards: every one comes up, none twice in a row. */
export class Shuffle {
  private bag: number[] = [];
  private last = -1;
  constructor(
    private n: number,
    private rnd: () => number = Math.random,
  ) {}
  next(): number {
    if (this.n < 2) return 0;
    if (!this.bag.length) {
      this.bag = Array.from({ length: this.n }, (_, i) => i);
      for (let i = this.n - 1; i > 0; i--) {
        const j = Math.floor(this.rnd() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
      if (this.bag[this.n - 1] === this.last) this.bag.reverse();
    }
    return (this.last = this.bag.pop()!);
  }
}
