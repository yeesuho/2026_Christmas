"""A listening aid: what every final sound looks and measures like, taken from the files as a player decodes them.

uv run --no-project --with numpy --with scipy --with soundfile --with matplotlib python tools/audio/report.py [sounds] [carols]
Writes docs/.tmp/audio-report.md and docs/.tmp/tmp-audio-*.png
"""
import json, os, sys
import numpy as np
import soundfile as sf
from scipy import signal as sg

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dsp
from build import SPRITES, seam

INDEX = json.load(open(os.path.join(dsp.PUB, 'index.json'), encoding='utf8'))
OUT = dsp.TMP


def takes(name):
    """All takes of a sound (or two turns of a loop) and the rate."""
    e = INDEX['sounds'][name]
    x, sr = sf.read(os.path.join(dsp.PUB, e['f'] + '.mp3'))
    off = int(np.abs(x[: int(0.2 * sr)]).argmax()) - INDEX['mark'] * sr
    if 'loop' in e:
        a, b = (int(round(v * sr + off)) for v in e['loop'])
        return [x[a:b]], sr, (x, a, b)
    return [x[int(s * sr + off) : int((s + d) * sr + off)] for s, d in e['t']], sr, None


def bands(x, sr):
    """Share of the energy below 300 Hz, up to 2 kHz, up to 6 kHz and above, in dB."""
    p = np.abs(np.fft.rfft(x)) ** 2
    f = np.fft.rfftfreq(len(x), 1 / sr)
    t = p.sum() + 1e-12
    return [10 * np.log10(p[(f >= a) & (f < b)].sum() / t + 1e-9) for a, b in ((0, 300), (300, 2000), (2000, 6000), (6000, sr))]


def sheet(names, path):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(len(names), 2, figsize=(15, 1.7 * len(names)), squeeze=False, gridspec_kw={'width_ratios': [1, 1.5]})
    for (a, b), n in zip(ax, names):
        q, sr, lp = takes(n)
        gap = np.zeros(int(0.08 * sr))
        x = np.concatenate([q[0], q[0]]) if lp else np.concatenate([np.concatenate([t, gap]) for t in q])
        t = np.arange(len(x)) / sr
        a.plot(t, x, lw=0.35)
        a.set_xlim(0, t[-1]); a.set_ylim(-0.8, 0.8); a.set_ylabel(n, fontsize=8); a.tick_params(labelsize=6)
        N = 512 if t[-1] < 4 else 1024
        f, tt, z = sg.stft(x, sr, nperseg=N, noverlap=N - max(32, len(x) // 1500))
        p = 20 * np.log10(np.abs(z) + 1e-7)
        b.pcolormesh(tt, f, p, shading='auto', cmap='magma', vmin=p.max() - 70, vmax=p.max(), rasterized=True)
        b.set_yscale('log'); b.set_ylim(60, sr / 2); b.tick_params(labelsize=6)
        if lp:
            for c in (a, b):
                c.axvline(len(q[0]) / sr, color='c', lw=0.6, ls=':')
    fig.tight_layout(pad=0.4)
    fig.savefig(path, dpi=80)
    plt.close(fig)


def track(name):
    """A carol put back together from its pieces, as the player does it. Returns the signal, its rate and the pieces' starts."""
    d = json.load(open(os.path.join(dsp.PUB, 'music.json'), encoding='utf8'))[name]
    out = None
    for f, at in d['parts']:
        x, sr = sf.read(os.path.join(dsp.PUB, f), always_2d=True)
        if out is None:
            out = np.zeros((int(d['length'] * sr), x.shape[1]))
        i = int(round(at * sr))
        k = np.arange(i, i + len(x)) % len(out)
        np.add.at(out, k, x)
    return out, sr, [p[1] for p in d['parts']], d


def main():
    what = sys.argv[1:] or ['sounds', 'carols']
    os.makedirs(OUT, exist_ok=True)
    md = ['# Audio report', '', 'Measured from the finished files after decoding. `played` is the loudness at gain 1 in the game (loudest 50 ms for single sounds, integrated for loops).', '']
    if 'sounds' in what:
        md += ['| file | sound | takes | seconds | peak dB | loudness | played | <300 Hz | 0.3-2k | 2-6k | >6k | loop seam (step, change, copy) |', '|---|---|---|---|---|---|---|---|---|---|---|---|']
        for s in SPRITES:
            names = [n for n, e in INDEX['sounds'].items() if e['f'] == s]
            for n in names:
                q, sr, lp = takes(n)
                e = INDEX['sounds'][n]
                L = dsp.lufs(q[0], sr) if lp else float(np.mean([dsp.loud(t, sr) for t in q]))
                b = bands(np.concatenate(q), sr)
                note = '{:.0f} dB, {:+.1f}, {:.3f}'.format(*seam(lp[0], sr, lp[1], lp[2])) if lp else ''
                md.append(f"| {s} | {n} | {len(q)} | {sum(map(len, q)) / sr:.2f} | {dsp.db(max(dsp.peak(t) for t in q)):.1f} | {L:.1f} | {L + dsp.db(e['g']):.1f} | " + ' | '.join(f'{v:.0f}' for v in b) + f' | {note} |')
            for i in range(0, len(names), 10):
                sheet(names[i : i + 10], os.path.join(OUT, f'tmp-audio-{s}-{i // 10 + 1}.png'))
        md += ['', *[f"- {s}.mp3: {f['seconds']} s, {f['bytes'] / 1024:.0f} KB" for s, f in INDEX['files'].items()], '']
    if 'carols' in what:
        md += ['## Carols', '', '| track | seconds | pieces | KB | peak dB | loudness | quietest / loudest 3 s |', '|---|---|---|---|---|---|---|']
        for n in ('radio', 'village'):
            x, sr, at, d = track(n)
            kb = sum(os.path.getsize(os.path.join(dsp.PUB, p[0])) for p in d['parts']) / 1024
            w = 3 * sr
            st = [dsp.lufs(x[i : i + w], sr) for i in range(0, len(x) - w, w)]
            st = [v for v in st if v > -45]
            md.append(f"| {n} | {d['length']:.1f} | {len(at)} | {kb:.0f} | {dsp.db(dsp.peak(x)):.1f} | {dsp.lufs(x, sr):.1f} | {min(st):.1f} / {max(st):.1f} |")
            h = int(30 * sr)
            dsp.spectrum_picture(os.path.join(OUT, f'tmp-audio-{n}.png'), [(f'{i * 30}-{i * 30 + 30} s', x[i * h : (i + 1) * h]) for i in range(int(np.ceil(len(x) / h))) if len(x[i * h : (i + 1) * h]) > sr], sr, title=f'{n}, as reassembled from its pieces', height=2.2, width=15)
        md.append('')
    with open(os.path.join(OUT, 'audio-report.md'), 'w', encoding='utf8') as f:
        f.write('\n'.join(md))
    print('\n'.join(md))


if __name__ == '__main__':
    main()
