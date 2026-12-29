"""Shared helpers of the audio tools: files, loudness, filters, spectrogram pictures."""
import math, os
import numpy as np
import soundfile as sf
from scipy import signal as sg

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PUB = os.path.join(ROOT, 'public', 'audio')
RAW = os.path.join(ROOT, 'assets', 'audio', 'raw')
TMP = os.path.join(ROOT, 'docs', '.tmp')


def db(x):
    return 20 * math.log10(max(float(x), 1e-9))


def gain(d):
    return 10 ** (d / 20)


def two(x):
    """Any signal as (n, 2)."""
    x = np.asarray(x, float)
    return np.repeat(x[:, None], 2, 1) if x.ndim == 1 else (np.repeat(x, 2, 1) if x.shape[1] == 1 else x)


def resample(x, a, b):
    if a == b:
        return x
    g = math.gcd(int(a), int(b))
    return sg.resample_poly(x, int(b) // g, int(a) // g, axis=0)


def peak(x):
    return float(np.max(np.abs(x))) if len(x) else 0.0


def k_weight(x, sr):
    """ITU-R BS.1770 pre-filter, designed for any rate."""
    def shelf(f0, g_db, q):
        k = math.tan(math.pi * f0 / sr); vh = 10 ** (g_db / 20); vb = vh ** 0.4996667741545416
        a0 = 1 + k / q + k * k
        return [(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0], [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]

    def hp(f0, q):
        k = math.tan(math.pi * f0 / sr); a0 = 1 + k / q + k * k
        return [1, -2, 1], [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]

    b, a = shelf(1681.974450955533, 3.999843853973347, 0.7071752369554196)
    y = sg.lfilter(b, a, x, axis=0)
    b, a = hp(38.13547087602444, 0.5003270373238773)
    return sg.lfilter(b, a, y, axis=0)


def lufs(x, sr):
    """Gated integrated loudness. Short sounds are measured over the part that sounds."""
    x = np.asarray(x, float)
    if x.ndim == 1:
        x = x[:, None]
    y = k_weight(np.concatenate([x, np.zeros((int(0.05 * sr), x.shape[1]))]), sr)
    p = (y ** 2).sum(1)
    w = int(0.4 * sr); h = w // 4
    if len(p) <= w:
        return -0.691 + 10 * math.log10(max(p.mean(), 1e-12))
    c = np.concatenate([[0], np.cumsum(p)])
    b = (c[w::h] - c[:-w:h][:len(c[w::h])]) / w
    b = b[b > 10 ** ((-70 + 0.691) / 10)]
    if not len(b):
        return -70.0
    b = b[b > b.mean() * 0.1]
    return -0.691 + 10 * math.log10(b.mean())


def loud(x, sr, win=0.05):
    """Loudest 50 ms, K-weighted: how loud a single step or knock appears."""
    x = np.asarray(x, float)
    if x.ndim > 1:
        x = x.mean(1)
    y = k_weight(np.concatenate([x, np.zeros(int(win * sr))]), sr) ** 2
    n = int(win * sr)
    c = np.concatenate([[0], np.cumsum(y)])
    return -0.691 + 10 * math.log10(max(((c[n:] - c[:-n]) / n).max(), 1e-12))


def eq(x, sr, kind, f, g_db=0.0, q=0.707):
    """One RBJ biquad along the first axis: lp, hp, bp, peak, low, high."""
    w = 2 * math.pi * min(f, sr * 0.49) / sr; c, s = math.cos(w), math.sin(w); al = s / (2 * q); A = 10 ** (g_db / 40)
    if kind == 'lp':
        b, a = [(1 - c) / 2, 1 - c, (1 - c) / 2], [1 + al, -2 * c, 1 - al]
    elif kind == 'hp':
        b, a = [(1 + c) / 2, -(1 + c), (1 + c) / 2], [1 + al, -2 * c, 1 - al]
    elif kind == 'bp':
        b, a = [al, 0, -al], [1 + al, -2 * c, 1 - al]
    elif kind == 'peak':
        b, a = [1 + al * A, -2 * c, 1 - al * A], [1 + al / A, -2 * c, 1 - al / A]
    else:
        r = 2 * math.sqrt(A) * al; m = 1 if kind == 'low' else -1
        b = [A * ((A + 1) - m * (A - 1) * c + r), m * 2 * A * ((A - 1) - m * (A + 1) * c), A * ((A + 1) - m * (A - 1) * c - r)]
        a = [(A + 1) + m * (A - 1) * c + r, -m * 2 * ((A - 1) + m * (A + 1) * c), (A + 1) + m * (A - 1) * c - r]
    b, a = np.array(b) / a[0], np.array(a) / a[0]
    return sg.lfilter(b, a, x, axis=0)


def fade(x, sr, i=0.0, o=0.0):
    """Raised-cosine fades at both ends."""
    x = x.copy(); n = min(int(i * sr), len(x)); m = min(int(o * sr), len(x))
    sh = (-1,) + (1,) * (x.ndim - 1)
    if n:
        x[:n] *= (0.5 - 0.5 * np.cos(np.pi * (np.arange(n) + 0.5) / n)).reshape(sh)
    if m:
        x[-m:] *= (0.5 + 0.5 * np.cos(np.pi * (np.arange(m) + 0.5) / m)).reshape(sh)
    return x


def save_mp3(path, x, sr, small):
    """Variable bit rate through libsndfile (LAME); `small` from 0 (best) to 1. A constant rate runs dry in the middle of a crunch and drops its highs."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    sf.write(path, np.clip(x, -1, 1), sr, format='MP3', subtype='MPEG_LAYER_III', bitrate_mode='VARIABLE', compression_level=small)


def lost(a, b, sr):
    """The worst that encoding did to any clearly audible 10 ms above 1.5 kHz (dB)."""
    n, w = min(len(a), len(b)), int(0.01 * sr)
    p, q = (eq(eq(v[:n], sr, 'hp', 1500), sr, 'hp', 1500) for v in (a, b))
    p, q = (np.convolve(v * v, np.ones(w) / w, 'same')[:: w // 2] + 1e-9 for v in (p, q))
    k = p > max(p.max() * 10**-1.8, 1e-7)
    return float((10 * np.log10(q[k] / p[k])).min()) if k.any() else 0.0


def spectrum_picture(path, items, sr, fmin=40, width=11, title='', dyn=85, height=2.6):
    """Log-frequency spectrograms under each other: items = [(name, signal, optional [(time, hz)] marks)]."""
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(len(items), 1, figsize=(width, height * len(items)), squeeze=False)
    for a, it in zip(ax[:, 0], items):
        name, x = it[0], np.asarray(it[1], float)
        if x.ndim > 1:
            x = x.mean(1)
        n = 4096 if len(x) > sr else 1024
        if len(x) < n:
            x = np.pad(x, (0, n - len(x)))
        f, t, z = sg.stft(x, sr, nperseg=n, noverlap=n - max(64, min(n // 4, len(x) // 900 + 1)), window='blackmanharris')
        p = 20 * np.log10(np.abs(z) + 1e-7)
        a.pcolormesh(t, f, p, shading='auto', cmap='magma', vmin=max(p.max() - dyn, -130), vmax=p.max(), rasterized=True)
        a.set_yscale('log'); a.set_ylim(fmin, sr / 2); a.set_ylabel(name, fontsize=8)
        if len(it) > 2 and it[2]:
            a.plot([q[0] for q in it[2]], [q[1] for q in it[2]], 'c+', ms=5, mew=0.7)
        a.tick_params(labelsize=7)
    if title:
        fig.suptitle(title, fontsize=10)
    fig.tight_layout()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fig.savefig(path, dpi=100); plt.close(fig)
