"""Measures recordings of the running piece (src/dev/listen.ts): loudness second by second, peaks, clicks, left and right.

uv run --no-project --with numpy --with scipy --with soundfile --with matplotlib python tools/audio/heard.py <name> [...]
Reads docs/.tmp/tmp-audio-<name>.jpg (a WAV in disguise) and draws docs/.tmp/tmp-audio-<name>.png
"""
import io, os, sys
import numpy as np
import soundfile as sf
from scipy import signal as sg

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dsp


def clicks(x, sr):
    """Sudden steps: samples whose second difference stands far out of everything within 20 ms around them, on a quiet ground."""
    d = np.abs(np.diff(x, 2))
    w = int(0.02 * sr)
    bed = np.sqrt(np.maximum(sg.oaconvolve(d * d, np.ones(w) / w, 'same'), 0)) + 1e-5
    k = np.where((d > 14 * bed) & (d > 0.004))[0]
    return [round(i / sr, 3) for i in k[np.insert(np.diff(k) > w, 0, True)]] if len(k) else []


for name in sys.argv[1:]:
    raw = open(os.path.join(dsp.TMP, f'tmp-audio-{name}.jpg'), 'rb').read()
    x, sr = sf.read(io.BytesIO(raw), always_2d=True)
    w = sr
    per = [dsp.lufs(x[i : i + w], sr) for i in range(0, len(x) - w + 1, w)]
    print(f'{name}: {len(x) / sr:.1f} s, peak {dsp.db(dsp.peak(x)):.1f} dB, integrated {dsp.lufs(x, sr):.1f} LUFS')
    print('  each second:', ' '.join(f'{v:.0f}' for v in per))
    print(f'  left minus right: {dsp.lufs(x[:, 0], sr) - dsp.lufs(x[:, 1], sr):+.1f} dB; clicks: {clicks(x.mean(1), sr) or "none"}')
    h = 12
    n = int(np.ceil(len(x) / sr / h))
    dsp.spectrum_picture(os.path.join(dsp.TMP, f'tmp-audio-{name}.png'), [(f'{i * h}-{i * h + h} s', x[i * h * sr : (i + 1) * h * sr]) for i in range(n)], sr, title=name, height=2.2, width=15, dyn=80)
