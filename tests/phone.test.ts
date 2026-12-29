import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { autoQuality, handheld, spanOf } from '../src/core/App';
import { nearSide } from '../src/core/Input';
import { advice } from '../src/ui/advice';

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)',
  KAKAO = `${IOS} Mobile/15E148 KAKAOTALK/25.10.1 (INAPP)`,
  GALAXY = 'Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15',
  URL = 'https://2026christmas.yeesuho.com/?a=1#x';

describe('a start that failed', () => {
  it('offers the way out of KakaoTalk only inside KakaoTalk', () => {
    for (const kind of ['webgl', 'asset', 'lost'] as const) {
      expect(advice(kind, KAKAO, URL).out).toBe('kakaotalk://web/openExternal?url=https%3A%2F%2F2026christmas.yeesuho.com%2F%3Fa%3D1');
      for (const ua of [IOS, GALAXY, MAC, `${IOS} Instagram 300.0`]) expect(advice(kind, ua, URL).out).toBeUndefined();
    }
  });
  it('says what to do in every place', () => {
    expect(advice('webgl', KAKAO, URL).text).toContain('카카오톡');
    expect(advice('webgl', `${IOS} Instagram 300.0`, URL).text).toContain('다른 브라우저로 열기');
    expect(advice('webgl', MAC, URL).text).toContain('Safari');
    expect(advice('lost', GALAXY, URL).text).toContain('다시 시도');
  });
});

describe('the choice for a device', () => {
  it('knows phones and tablets, also an iPad that calls itself a Mac', () => {
    expect([handheld(IOS, true), handheld(KAKAO, true), handheld(GALAXY, true), handheld(MAC, true), handheld(MAC, false)]).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
  });
  it('gives old graphics and little memory the simple picture', () => {
    const q = (gpu: string, memory = 8): string => autoQuality(GALAXY, true, 8, memory, gpu);
    for (const gpu of [
      'ANGLE (Qualcomm, Adreno (TM) 750, OpenGL ES 3.2)',
      'ANGLE (Samsung, Xclipse 940)',
      'Mali-G78',
      'Adreno (TM) 619',
      '',
    ])
      expect(q(gpu)).toBe('medium');
    for (const gpu of ['Adreno (TM) 506', 'Adreno (TM) 610', 'Mali-G52', 'Mali-T830', 'PowerVR Rogue GE8320']) expect(q(gpu)).toBe('low');
    expect(q('Mali-G78', 3)).toBe('low');
    expect(autoQuality(IOS, true, 6, 0, 'Apple GPU')).toBe('medium');
  });
  it('draws the small print of the card at full sharpness and never less than looks clean', () => {
    const Q = CONFIG.quality.medium;
    // 390 x 712 at three pixels per CSS pixel
    const top = Math.min(3, Q.px, Math.sqrt((Q.mega * 1e6) / (390 * 712)));
    expect(top).toBe(2);
    expect(spanOf(Q.hall, top).first).toBe(2);
    // however busy the phone is: at 1.125 the small lines could not be read
    expect(spanOf(Q.hall, top).least).toBeCloseTo(1.7);
    expect(spanOf(CONFIG.quality.low.hall, 1.5).least).toBeCloseTo(1.35);
    expect(spanOf(Q.open, top).least).toBeGreaterThanOrEqual(0.9);
    // a screen with large pixels: all of them to begin with, and room to give way
    expect(spanOf(Q.open, 1)).toEqual({ least: 0.62, first: 1, most: 1 });
    for (const q of Object.values(CONFIG.quality))
      for (const p of [q.hall, q.room, q.open])
        for (const t of [1, 1.5, 2, 3]) {
          const s = spanOf(p, Math.min(t, q.px));
          expect(s.least).toBeLessThanOrEqual(s.first);
          expect(s.first).toBeLessThanOrEqual(s.most);
        }
  });
  it('keeps what a phone draws within bounds', () => {
    const { low, medium, high } = CONFIG.quality;
    for (const k of ['shells', 'shadows', 'near', 'far', 'snow', 'px'] as const) {
      expect(low[k]).toBeLessThanOrEqual(medium[k]);
      expect(medium[k]).toBeLessThanOrEqual(high[k] * (k === 'px' ? 2 : 1));
    }
    expect(low.stray).toBeGreaterThan(medium.stray);
    expect(medium.stray).toBeGreaterThan(high.stray);
  });
});

describe('the edge of the screen', () => {
  it('belongs to the thumb, not to the browser', () => {
    expect([0, 12, 31, 60, 330, 359, 390].map((x) => nearSide(x, 390))).toEqual([true, true, true, false, false, true, true]);
  });
});
