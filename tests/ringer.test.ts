import { describe, expect, it } from 'vitest';
import { apple, Ringer, silence, type Phone } from '../src/core/Ringer';

const IPHONE = (v: string): string =>
    `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 25.1.0`,
  IPAD = (v: string): string =>
    `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Safari/605.1.15`,
  GALAXY = 'Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

/** An audio element that plays only when it is allowed to. */
class Element {
  paused = true;
  loop = false;
  allowed = true;
  plays = 0;
  setAttribute(): void {}
  play(): Promise<void> {
    this.plays++;
    if (!this.allowed) return Promise.reject(new Error('NotAllowedError'));
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
}
const rig = (userAgent: string, session: boolean, maxTouchPoints = 5): { r: Ringer; phone: Phone; made: Element[] } => {
  const phone: Phone = { userAgent, maxTouchPoints, ...(session && { audioSession: { type: 'auto' } }) },
    made: Element[] = [];
  const r = new Ringer(phone, () => {
    made.push(new Element());
    return made[made.length - 1] as unknown as HTMLAudioElement;
  });
  return { r, phone, made };
};

describe('an iPhone on silent', () => {
  it('is told that music is playing, before anything is awaited', () => {
    for (const ua of [IPHONE('17_0'), IPHONE('18_6'), IPHONE('26_1'), IPAD('17.4')]) {
      const { r, phone, made } = rig(ua, true);
      void r.claim();
      expect(phone.audioSession!.type, ua).toBe('playback');
      expect(made.length, ua).toBe(0);
      expect(r.ready).toBe(true);
    }
  });
  it('of an older kind gets a silent companion as well, started inside of the touch', () => {
    for (const [ua, session] of [
      [IPHONE('15_8'), false],
      [IPHONE('16_6'), true],
      [IPAD('16.5'), true],
    ] as const) {
      const { r, made } = rig(ua, session);
      void r.claim();
      expect(made.length, ua).toBe(1);
      expect(made[0].plays).toBe(1);
      expect(made[0].loop).toBe(true);
      expect(r.ready).toBe(true);
    }
  });
  it('asks again at the next touch when the first one was not good enough', async () => {
    const { r, made } = rig(IPHONE('15_8'), false);
    await r.claim();
    made[0].pause();
    made[0].allowed = false;
    await r.claim();
    expect(r.ready).toBe(false);
    made[0].allowed = true;
    await r.claim();
    expect(r.ready).toBe(true);
    expect(made.length).toBe(1);
  });
  it('goes quiet out of sight and leaves the loudspeaker to others when the visitor wants silence', async () => {
    const { r, phone, made } = rig(IPHONE('16_6'), true);
    await r.claim();
    r.pause();
    expect(made[0].paused).toBe(true);
    expect(r.ready).toBe(true); // nothing is wanted, so no touch is waited for
    expect(phone.audioSession!.type).toBe('playback');
    await r.claim();
    expect(made[0].paused).toBe(false);
    r.release();
    expect(made[0].paused).toBe(true);
    expect(phone.audioSession!.type).toBe('auto');
  });
});

describe('every other device', () => {
  it('is left alone', async () => {
    for (const [ua, touch] of [
      [GALAXY, 5],
      [IPAD('17.4'), 0], // a real Mac
    ] as const) {
      const { r, phone, made } = rig(ua, true, touch);
      expect(apple(phone)).toBe(false);
      await r.claim();
      expect(phone.audioSession!.type).toBe('auto');
      expect(made.length).toBe(0);
      expect(r.ready).toBe(true);
    }
  });
});

describe('the silent file', () => {
  it('is a proper wave file without a sound in it', () => {
    const b = Buffer.from(silence().split(',')[1], 'base64');
    expect(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 16)).toBe('RIFFWAVEfmt ');
    expect(b.readUInt32LE(4)).toBe(b.length - 8);
    expect([
      b.readUInt16LE(20),
      b.readUInt16LE(22),
      b.readUInt32LE(24),
      b.readUInt32LE(28),
      b.readUInt16LE(32),
      b.readUInt16LE(34),
    ]).toEqual([1, 2, 48000, 192000, 4, 16]);
    expect(b.readUInt32LE(40)).toBe(b.length - 44);
    expect(b.subarray(44).every((v) => v === 0)).toBe(true);
  });
});
