/**
 * Dev-only recorder, for the console of a page opened with ?test: renders what a visitor would hear, faster than real time.
 * `const { listen } = await import('/src/dev/listen.ts'); await listen(T.app, 'walk', 8, (t) => { if (t === 0) T.keys('KeyW'); })`
 * The WAV lands in docs/.tmp/tmp-audio-<name>.jpg (the dev server only takes that ending); tools/audio/heard.py reads it.
 */
import type { App } from '../core/App';

export async function listen(
  app: App,
  name: string,
  seconds: number,
  script: (t: number) => void = () => {},
  dt = 1 / 60,
): Promise<string> {
  const rate = 48000,
    c = new OfflineAudioContext(2, Math.round(seconds * rate), rate),
    A = app.audio;
  A.mount(c);
  const step = (t: number): void => {
    script(t);
    app.frame(dt);
  };
  step(0);
  for (let i = 1; i * dt < seconds - 0.02; i++)
    void c.suspend(i * dt).then(async () => {
      step(i * dt);
      if (i % 20 === 0) await new Promise((r) => setTimeout(r)); // lets a piece of music arrive
      void c.resume();
    });
  const b = await c.startRendering(),
    n = b.length,
    out = new DataView(new ArrayBuffer(44 + n * 4)),
    text = (o: number, s: string): void => [...s].forEach((q, i) => out.setUint8(o + i, q.charCodeAt(0)));
  text(0, 'RIFF');
  out.setUint32(4, 36 + n * 4, true);
  text(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 2, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * 4, true);
  out.setUint16(32, 4, true);
  out.setUint16(34, 16, true);
  text(36, 'data');
  out.setUint32(40, n * 4, true);
  let top = 0;
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < n; i++) {
      top = Math.max(top, Math.abs(d[i]));
      out.setInt16(44 + i * 4 + ch * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true);
    }
  }
  const r = await fetch(`/__capture/tmp-audio-${name}.jpg`, { method: 'POST', body: out.buffer as ArrayBuffer });
  return `${name} ${r.status} ${seconds} s, peak ${(20 * Math.log10(top)).toFixed(1)} dB`;
}
