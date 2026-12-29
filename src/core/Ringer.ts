/** The Audio Session API; TypeScript does not know it yet. */
interface Session {
  type: string;
}
export type Phone = Pick<Navigator, 'userAgent' | 'maxTouchPoints'> & { audioSession?: Session };

/** An iPhone or iPad; the latter likes to call itself a Mac. */
export const apple = (n: Phone): boolean => /iP(hone|ad|od)/.test(n.userAgent) || (n.maxTouchPoints > 1 && /Mac/.test(n.userAgent));

/** A quarter of a second of nothing. In the quality of the phone itself, for older systems play everything else in that of this file. */
export function silence(rate = 48000, seconds = 0.25): string {
  const size = Math.round(rate * seconds) * 4,
    n = (v: number, bytes: number): string => String.fromCharCode(...Array.from({ length: bytes }, (_, i) => (v >>> (8 * i)) & 255)),
    head = `RIFF${n(36 + size, 4)}WAVEfmt ${n(16, 4)}${n(1, 2)}${n(2, 2)}${n(rate, 4)}${n(rate * 4, 4)}${n(4, 2)}${n(16, 2)}data${n(size, 4)}`;
  return `data:audio/wav;base64,${btoa(head + '\0'.repeat(size))}`;
}

/**
 * With its ring switch on silent an iPhone also hushes web pages, because it takes Web Audio for mere background noise.
 * Since iOS 17 a page can say that it plays music, which is heard all the same. Older ones only believe it
 * while an ordinary audio element is playing, so there a silent one runs along.
 */
export class Ringer {
  private loop?: HTMLAudioElement;
  private wanted = false;
  private session?: Session;
  private old = false;

  constructor(
    phone: Phone | undefined = typeof navigator === 'undefined' ? undefined : (navigator as Phone),
    private make = (): HTMLAudioElement => new window.Audio(silence()),
  ) {
    if (!phone || !apple(phone)) return;
    this.session = phone.audioSession;
    // "iPhone OS 16_5", or "Version/16.5" where an iPad calls itself a Mac
    this.old = !this.session || Number(/(?:OS |Version\/)(\d+)/.exec(phone.userAgent)?.[1]) < 17;
  }
  /** False while the next touch has to help once more. */
  get ready(): boolean {
    return !this.old || !this.wanted || (!!this.loop && !this.loop.paused);
  }
  /** Call it inside of a touch and before the sound engine starts. */
  async claim(): Promise<void> {
    this.wanted = true;
    this.say('playback');
    if (!this.old) return;
    if (!this.loop) {
      this.loop = this.make();
      this.loop.loop = true;
      this.loop.setAttribute('playsinline', '');
      this.loop.setAttribute('x-webkit-airplay', 'deny');
    }
    if (this.loop.paused) await this.loop.play().catch(() => {});
  }
  /** Out of sight: nothing runs on in the background. */
  pause(): void {
    this.wanted = false;
    this.loop?.pause();
  }
  /** The visitor wants silence: the music of other apps may go on. */
  release(): void {
    this.pause();
    this.say('auto');
  }
  private say(type: string): void {
    try {
      if (this.session && this.session.type !== type) this.session.type = type;
    } catch {
      // a browser that knows the word but not this value
    }
  }
}
