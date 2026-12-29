"""Turns the raw recordings (assets/audio/raw) into the four sprite files the piece plays.

uv run --no-project --with numpy --with scipy --with soundfile python tools/audio/build.py

Every function below is one sound: it returns its takes, or one seamless loop, at 48 kHz. The decorator says which sprite
it travels in and how loud it is meant to be when the game plays it with gain 1. The files are cut by the moment they are
needed: hall (first touch), cat (inside the painting), village, rare. Writes public/audio/{hall,cat,village,rare}.mp3 and
index.json, and prints peak, loudness, length and the state of every loop seam as heard after decoding.
"""
import json, os, sys
import numpy as np
import soundfile as sf
from scipy import signal as sg

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dsp
import instruments as I

SR, RATE = 48000, 32000  # working rate, rate of the files
MARK = 0.05  # a click at this time in every file: decoders disagree about how much silence they prepend
MARGIN = 0.14  # a loop is stored with this much of itself again on both sides
GAP = 0.07
SPRITES = {'hall': 0.3, 'cat': 0.25, 'village': 0.3, 'rare': 0.3}  # how small, 0..1 (dsp.save_mp3)
SOUNDS = []
_raw = {}


def sound(sprite, target, loop=False):
    """target: loudest 50 ms of one take (dB, K-weighted), or the integrated loudness of a loop."""
    def deco(f):
        SOUNDS.append((f.__name__, sprite, target, loop, f))
        return f
    return deco


# ---------------------------------------------------------------- tools
def raw(name):
    if name not in _raw:
        x, sr = sf.read(os.path.join(dsp.RAW, name + '.flac'), always_2d=True)
        # nothing above what the files can hold, or a take would measure louder than it will sound
        _raw[name] = sg.sosfiltfilt(sg.butter(8, 14500, fs=SR, output='sos'), dsp.resample(x.mean(1), sr, SR))
    return _raw[name]


def cut(x, a, b, i=0.003, o=0.03):
    return dsp.fade(x[int(a * SR) : int(b * SR)], SR, i, o)


def hp(x, f, n=1):
    for _ in range(n):
        x = dsp.eq(x, SR, 'hp', f)
    return x


def lp(x, f, n=1):
    for _ in range(n):
        x = dsp.eq(x, SR, 'lp', f)
    return x


def bell(x, f, g, q=1.0):
    return dsp.eq(x, SR, 'peak', f, g, q)


def shelf(x, f, g, kind='high'):
    return dsp.eq(x, SR, kind, f, g)


def speed(x, r):
    """Faster and higher (r > 1) or slower and lower, like a tape."""
    n = int(len(x) / r)
    y = lp(x, min(SR * 0.45, SR * 0.45 / r), 2) if r > 1 else x
    y = sg.resample_poly(y, 4, 1)  # four times finer, then straight lines are good enough
    return np.interp(np.arange(n) * r * 4, np.arange(len(y)), y)


def mix(*parts):
    """(signal, dB, start second) ..."""
    n = max(int(p[2] * SR) + len(p[0]) for p in parts)
    y = np.zeros(n)
    for x, g, t in parts:
        i = int(t * SR)
        y[i : i + len(x)] += x * dsp.gain(g)
    return y


def even(takes, to=-20.0):
    """The same loudness for every take."""
    return [t * dsp.gain(to - dsp.loud(t, SR)) for t in takes]


def norm(x, to=0.5):
    return x / max(1e-9, np.abs(x).max()) * to


def denoise(x, quiet, amount=0.85, floor=0.12):
    """Subtracts the steady background measured in `quiet` (seconds) from every frequency band."""
    n = 1024
    f, t, z = sg.stft(x, SR, nperseg=n, noverlap=n * 3 // 4)
    q = (t >= quiet[0]) & (t < quiet[1])
    p = np.abs(z) ** 2
    bed = p[:, q].mean(1, keepdims=True) * 2.2
    g = np.clip(1 - amount * bed / np.maximum(p, 1e-14), 0, 1)
    g = np.maximum(sg.convolve2d(g, np.outer([0.25, 0.5, 0.25], [0.2, 0.6, 0.2]), 'same', 'symm'), floor)
    return sg.istft(z * g, SR, nperseg=n, noverlap=n * 3 // 4)[1][: len(x)]


def follow(x, ms):
    """Loudness over time; ms is the width of the window."""
    k = max(3, int(ms * SR / 1000))
    w = np.hanning(k + 2)[1:-1]
    p = np.pad(x * x, k, mode='reflect')
    return np.sqrt(np.maximum(sg.oaconvolve(p, w / w.sum(), 'same')[k:-k], 1e-14))


def tame(x, over=9.0, ms=2.0, slow=400):
    """Brings single sharp peaks to at most `over` dB above the sound around them."""
    e, bed = follow(x, ms), follow(x, slow)
    lim = np.median(bed) * dsp.gain(over)
    g = np.minimum(1, lim / np.maximum(sg.convolve(np.maximum(e, np.roll(e, -int(0.001 * SR))), np.ones(3) / 3, 'same'), 1e-9))
    return x * np.convolve(g, np.hanning(97) / np.hanning(97).sum(), 'same')


def seamless(x, length, over=1.5):
    """One turn of a loop: the overlap at the end is faded into the beginning with constant power."""
    n, k = int(length * SR), int(over * SR)
    assert len(x) >= n + k, f'{len(x) / SR:.1f} s is too short for {length} + {over}'
    y = x[:n].copy()
    w = np.linspace(0, np.pi / 2, k)
    y[:k] = x[:k] * np.sin(w) + x[n : n + k] * np.cos(w)
    return y


def sway(n, seed, cycles, lo=0.0, hi=1.0):
    """Slow irregular movement that ends where it began."""
    r = np.random.default_rng(seed)
    t = np.arange(n) / n
    y = sum(r.uniform(0.5, 1) / (c ** 0.35) * np.sin(2 * np.pi * (c * t + r.uniform())) for c in cycles)
    y = (y - y.min()) / (y.max() - y.min())
    return lo + (hi - lo) * y


def noise(n, seed, lo, hi):
    """Band of noise that joins up with itself."""
    r = np.random.default_rng(seed)
    f = np.fft.rfftfreq(n, 1 / SR)
    a = 1 / np.sqrt(1 + (lo / np.maximum(f, 1)) ** 4) / np.sqrt(1 + (f / hi) ** 4) / np.sqrt(np.maximum(f, 20))
    y = np.fft.irfft(a * np.exp(2j * np.pi * r.uniform(size=len(f))), n)
    return y / y.std() * 0.1


def gust(n, seed, at, width):
    """Moving air: noise whose pitch follows `at` (Hz for every sample), about `width` octaves wide. Nothing in it can click."""
    x = np.random.default_rng(seed).normal(size=n)
    f, t, z = sg.stft(x, SR, nperseg=2048, noverlap=1792)
    c = np.interp(t, np.arange(n) / SR, at)
    z = z * np.exp(-0.5 * (np.log2(np.maximum(f, 20)[:, None] / c) / (width / 2)) ** 2)
    y = sg.istft(z, SR, nperseg=2048, noverlap=1792)[1][:n]
    return y / y.std() * 0.1


def hall(x, wet=-9.0, seconds=1.8, seed=4):
    """The reverberant hall of the museum or the church, for sounds that were recorded too close."""
    ir = I.room(np.random.default_rng(seed), 1.3, 0.8, 0.012, seconds).mean(1)
    y = sg.fftconvolve(x, ir) * dsp.gain(wet)
    y[: len(x)] += x
    return dsp.fade(y, SR, 0, 0.3)


# ---------------------------------------------------------------- steps
def grains(name, n, dur, seed, low=300, crest=5.5):
    """The n densest crunches of a recording, without the thumps of the boot that made them."""
    x = hp(raw(name), low, 2)
    w, h = int(dur * SR), int(0.01 * SR)
    c = np.concatenate([[0], np.cumsum(x * x)])
    i = np.arange(0, len(x) - w, h)
    rms = np.sqrt((c[i + w] - c[i]) / w)
    first = np.sqrt((c[i + w // 3] - c[i]) / (w // 3)) / np.maximum(rms, 1e-9)
    top = np.array([np.abs(x[k : k + w]).max() for k in i]) / np.maximum(rms, 1e-9)
    score = np.where(top < crest, rms, 0) * np.clip(first, 0.1, 1) ** 2
    out = []
    while len(out) < n:
        k = int(score.argmax())
        out.append(int(i[k]))
        score[np.abs(i - i[k]) < w * 0.62] = 0
    np.random.default_rng(seed).shuffle(out)
    return [x[k : k + w].copy() for k in out]


def press(x, rise, fall):
    """Snow gives way under a paw: the sound swells for a moment, then settles."""
    t = np.arange(len(x)) / SR
    return dsp.fade(x * (1 - np.exp(-t / rise)) * np.exp(-np.maximum(0, t - rise * 2) / fall), SR, 0.002, 0.03)


@sound('cat', -38.0)
def snow_walk():
    return even([lp(shelf(press(speed(g, 1.12), 0.016, 0.042), 5200, -3), 8500) for g in grains('snow_walk', 9, 0.17, 1, 300, 5.6)])


@sound('cat', -38.0)
def snow_run():
    """Lighter and quicker than a walk, with a puff of powder thrown back."""
    puff = [hp(lp(raw(n), 6500), 900, 2) for n in ('jump_snow', 'jump_snow_b', 'snowball_burst')]
    out = []
    for k, g in enumerate(grains('snow_walk', 8, 0.13, 2, 260, 6.5)):
        s = puff[k % 3][int((0.10 + 0.03 * (k // 3)) * SR) :][: int(0.26 * SR)]
        t = np.arange(len(s)) / len(s)
        s = s / follow(s, 60) * 0.1 * np.sin(np.pi * t ** 0.55) ** 2
        c = even([press(speed(g, 1.2), 0.005, 0.038)])[0]
        out.append(mix((lp(c, 9000), 0, 0), (even([s])[0], -8.5, 0.012)))
    return even(out)


@sound('cat', -41.0)
def stone_paws():
    """Soft pads on flagstones and the grit of a little snow under them."""
    x, grit = hp(raw('stone_paws'), 240, 2), grains('stone_paws_b', 8, 0.10, 3, 700, 6)
    at = [0.255, 0.37, 1.765, 1.88, 3.355, 3.465, 4.705, 4.81]
    out = []
    for k, a in enumerate(at):
        p = cut(x, a - 0.012, a + 0.085, 0.011, 0.05)
        out.append(mix((lp(bell(even([p])[0], 260, -3), 2100), 0, 0), (lp(even([press(grit[k], 0.004, 0.03)])[0], 6000), -11, 0.004)))
    return even(out)


@sound('cat', -40.5)
def wood_paws():
    """A cat weighs four kilos: the drum of the floorboards is taken out, the pad stays."""
    x = hp(denoise(raw('wood_paws'), (0.1, 0.8)), 280, 3)
    return even([lp(cut(speed(x, 1.1), a / 1.1 - 0.012, a / 1.1 + 0.13, 0.014, 0.08), 2600) for a in (2.92, 3.545, 4.19, 5.045, 5.72, 6.575, 7.375)])


@sound('cat', -39.0)
def ice_paws():
    """Claws ticking on ice: the snap taken off the front, a small glassy ring left behind."""
    x = hp(denoise(raw('ice_paws'), (0.7, 1.1)), 500, 2)
    e = follow(x, 1.5)
    out = []
    for a in (0.38, 1.20, 1.78, 2.50, 3.42, 4.40, 5.15, 5.75, 6.33):
        k = int((a - 0.06) * SR)
        p = k + int(e[k : k + int(0.14 * SR)].argmax())
        c = x[p - int(0.004 * SR) : p + int(0.085 * SR)].copy()
        ring = I.ring(I.strike(0.0004), [(2350 * (1 + 0.05 * (a % 0.7)), 0.05, 1), (3720, 0.035, 0.5)], len(c)) * 0.12
        out.append(mix((lp(dsp.fade(c, SR, 0.0045, 0.05), 4600, 2), 0, 0), (dsp.fade(ring, SR, 0.002, 0.03) * np.abs(c).max() * 3, -6, 0.003)))
    return even(out)


@sound('cat', -36.5)
def leaves_paws():
    x = hp(raw('leaves_paws'), 350, 2)
    return even([lp(shelf(press(x[int(a * SR) : int((a + 0.24) * SR)], 0.006, 0.075), 6500, -3), 10000) for a in (0.19, 1.31, 1.40, 2.15, 2.32, 4.05, 6.62, 6.74, 6.90)])


@sound('hall', -32.0)
def hall_shoes():
    x = denoise(raw('hall_shoes'), (1.5, 2.0), 0.9)
    return even([lp(cut(hp(x, 140, 2), a - 0.02, a + 0.50, 0.006, 0.30), 3400) for a in (0.92, 3.13, 4.21, 5.20, 6.17, 7.12, 8.10, 9.17)])


@sound('hall', -35.5)
def hall_heels():
    """Heel, then sole."""
    x = hp(raw('hall_heels'), 160)
    return even([shelf(lp(cut(x, a - 0.02, a + 0.52, 0.004, 0.32), 3600), 1800, -4) for a in (0.79, 1.48, 2.21, 2.96, 3.80, 4.50, 5.20, 5.93, 6.56, 7.26)])


# ---------------------------------------------------------------- the museum
@sound('hall', -47.0, loop=True)
def hall_bed():
    """The steady take: a hall full of people too far away to understand, with the breath of the room under it."""
    x = lp(hp(raw('hall_murmur_b'), 170, 2), 4200)
    x = x / follow(x, 2500) * 0.1
    return seamless(x[int(6.5 * SR) :], 15.0, 2.2)


@sound('hall', -45.5, loop=True)
def hall_near():
    """The livelier take, for one group of visitors."""
    x = lp(hp(raw('hall_murmur'), 170, 2), 4500)
    x = x / follow(x, 1600) ** 0.65
    a, b, k = x[int(2.9 * SR) : int(10.0 * SR)].copy(), x[int(10.7 * SR) : int(16.2 * SR)].copy(), int(1.3 * SR)
    b *= a.std() / b.std()  # two good stretches; the recording jumps between them
    w = np.linspace(0, np.pi / 2, k)
    y = np.concatenate([a[:-k], a[-k:] * np.cos(w) + b[:k] * np.sin(w), b[k:]])
    return seamless(y, len(y) / SR - 1.35, 1.3)


@sound('hall', -44.0, loop=True)
def hall_whisper():
    x = shelf(hp(raw('hall_whisper'), 190, 2), 900, 5)
    x = lp(x / follow(x, 900) ** 0.75, 5000)
    return seamless(x[int(0.8 * SR) :], 11.0, 1.8)


@sound('hall', -39.0)
def coat_rustle():
    x = lp(hp(raw('coat_rustle'), 380, 2), 7500)
    return even([cut(x, 0.06, 0.52, 0.05, 0.2), cut(x, 0.44, 1.05, 0.08, 0.3), speed(cut(x, 0.10, 0.70, 0.06, 0.25), 0.88)])


@sound('hall', -39.0)
def phone_shutter():
    return [lp(hp(cut(raw('phone_shutter'), 0.0, 0.24, 0.001, 0.09), 500), 9000)]


@sound('hall', -30.0)
def chime():
    """Raised a little so that it agrees with the carols outside (D and B)."""
    return [cut(speed(raw('chime'), 1.0478), 0.0, 2.2, 0.002, 0.7)]


# ---------------------------------------------------------------- the cat
@sound('cat', -32.5)
def jump_snow():
    return even([lp(shelf(hp(cut(raw('jump_snow'), 0.0, 0.42, 0.006, 0.28), 240, 2), 6000, -4), 9500), lp(shelf(hp(cut(raw('jump_snow_b'), 0.005, 0.46, 0.010, 0.3), 240, 2), 6000, -4), 9500)])


@sound('cat', -31.5)
def land_snow():
    a, b = (hp(raw(n), 130, 2) for n in ('land_snow', 'land_snow_b'))
    soft = grains('snow_walk', 4, 0.17, 5)
    return even([
        mix((even([cut(a, 0.0, 0.40, 0.004, 0.25)])[0], 0, 0), (even([press(soft[0], 0.006, 0.06)])[0], -4, 0.015)),
        lp(cut(b, 0.0, 0.42, 0.004, 0.26), 9000),
        mix((even([speed(cut(a, 0.0, 0.40, 0.004, 0.25), 1.12)])[0], -1, 0), (even([press(soft[1], 0.008, 0.07)])[0], -3, 0.02)),
    ])


@sound('cat', -36.0)
def jump_wood():
    x = hp(raw('jump_wood'), 240, 2)
    a = lp(cut(x, 0.908, 1.12, 0.008, 0.12), 6000)
    return even([a, speed(a, 1.13)])


@sound('cat', -35.0)
def land_wood():
    """Two thumps close together, front paws and hind paws, with some of the floorboard in them."""
    x, w = hp(raw('land_wood'), 190, 2), hp(raw('wood_paws'), 260, 2)
    a, b, p = cut(x, 0.0, 0.24, 0.003, 0.15), cut(x, 1.125, 1.36, 0.003, 0.15), cut(w, 5.708, 5.90, 0.003, 0.12)
    e = lambda q: even([q])[0]
    return even([lp(mix((e(a), 0, 0), (e(p), -4, 0.004), (e(speed(b, 1.1)), -6, 0.075)), 5000), lp(mix((e(b), 0, 0), (e(speed(p, 1.08)), -4, 0.004), (e(speed(a, 1.15)), -7, 0.085)), 5000)])


@sound('cat', -35.0)
def land_soft():
    """Onto the upholstery of the armchair."""
    a, c = cut(hp(raw('land_wood'), 90), 0.0, 0.26, 0.012, 0.18), lp(hp(raw('coat_rustle'), 300, 2), 5000)
    return [mix((lp(even([a])[0], 420, 2), 0, 0), (even([cut(c, 0.10, 0.55, 0.02, 0.3)])[0], -7, 0.01))]


@sound('cat', -32.0)
def shake_fur():
    return [lp(shelf(hp(cut(raw('shake_fur'), 0.03, 1.22, 0.05, 0.35), 260, 2), 7000, -5), 11000)]


def purr_pulses():
    """Single beats of the recorded purr."""
    out = []
    for name, spans in (('purr_b', ((1.10, 1.56), (3.17, 3.42), (4.72, 4.95))), ('purr', ((1.40, 1.88), (3.66, 4.02)))):
        x = hp(raw(name), 125 if name == 'purr' else 110, 2)
        e = follow(x, 5)
        for a, b in spans:
            pk, _ = sg.find_peaks(e[int(a * SR) : int(b * SR)], distance=int(0.028 * SR), height=0.02)
            for k in pk + int(a * SR):
                out.append(dsp.fade(x[k - int(0.013 * SR) : k + int(0.024 * SR)], SR, 0.006, 0.014) / e[k] * 0.1)
    return out


@sound('cat', -43.5, loop=True)
def purr():
    """The recorded beats laid out as a contented cat does it: without a pause, in and out, on a bed of warm breath."""
    r, pulses = np.random.default_rng(6), purr_pulses()
    n = int(7.2 * SR)  # three breaths
    y, t, k = np.zeros(n + SR), 0.0, 0
    while t < 7.2 - 0.012:
        u = (t % 2.4) / 2.4
        out_ = u > 0.44  # the longer, deeper half
        v = np.sin(np.pi * np.clip((u - 0.44) / 0.56, 0, 1)) ** 0.5 if out_ else 0.72 * np.sin(np.pi * np.clip(u / 0.44, 0, 1)) ** 0.5
        p = pulses[r.integers(len(pulses))]
        p = speed(p, (0.86 if out_ else 1.0) * r.normal(1, 0.03))
        i = int(t * SR)
        y[i : i + len(p)] += p * (0.30 + 0.70 * v) * r.normal(1, 0.10)
        t += 1 / ((24.6 if out_ else 27.2) * r.normal(1, 0.015))
        k += 1
    y[: SR] += y[n : n + SR]
    y = y[:n]
    # the same movement again as air
    b = noise(n, 12, 180, 900) * np.interp(np.arange(n) / SR % 2.4 / 2.4, [0, 0.2, 0.44, 0.7, 1], [0.3, 1, 0.35, 1.1, 0.3])
    w = np.concatenate([y, y, y])
    w = lp(bell(bell(w, 330, 3, 0.9), 120, -3, 1.0), 1500, 2)[n : 2 * n]
    return w / w.std() * 0.1 + b * 0.32 * (0.7 + 0.6 * np.roll(np.clip(follow(w, 8) / w.std(), 0, 2.5), 200) / 2)


@sound('cat', -52.0, loop=True)
def cat_breath():
    """Asleep: a breath every three seconds through a small nose."""
    n = int(6.4 * SR)
    t = np.arange(n) / SR % 3.2
    a = np.interp(t, [0, 0.45, 0.95, 1.15, 1.6, 2.5, 3.2], [0, 0.8, 0.12, 0.05, 1, 0.12, 0])
    x = noise(n, 21, 500, 1500) * 0.5 + noise(n, 22, 1100, 2600) * np.interp(t, [0, 0.95, 1.15, 3.2], [1.0, 1.0, 0.45, 0.45])
    return x * a ** 1.5


@sound('cat', -28.5)
def meow():
    a = speed(cut(raw('meow'), 0.085, 1.06, 0.02, 0.18), 0.80)
    b = speed(cut(raw('meow_b'), 0.02, 1.19, 0.02, 0.30), 0.92)
    c = speed(cut(raw('meow_c'), 0.0, 0.66, 0.012, 0.16), 0.88)
    return even([lp(shelf(q, 3000, -5), 8500) for q in (a, b, c)])


@sound('cat', -30.0)
def meow_ask():
    x = cut(raw('meow_ask'), 0.16, 0.86, 0.09, 0.06)
    return even([lp(shelf(x, 3200, -4), 8500), lp(shelf(speed(x, 1.10), 3200, -5), 8500)])


@sound('cat', -28.5)
def meow_short():
    x = cut(raw('meow_ask'), 0.44, 0.84, 0.03, 0.07)
    return even([lp(shelf(speed(x, 1.16), 3000, -5), 8500), lp(shelf(speed(x, 1.05), 3000, -5), 8500)])


@sound('cat', -33.0)
def trill():
    """Prrrt? A short roll that rises at the end; and a roll that turns into a small meow."""
    x = raw('trill_b')
    n = int(0.50 * SR)
    pos = np.cumsum(np.interp(np.arange(n) / n, [0, 0.5, 1], [0.98, 1.06, 1.42]))
    a = np.interp(pos + 0.008 * SR, np.arange(len(x)), x) * np.interp(np.arange(n) / n, [0, 0.12, 0.7, 1], [0.35, 0.9, 1, 0.5])
    a = dsp.fade(a, SR, 0.012, 0.06)
    y = hp(denoise(raw('trill'), (0.62, 0.86)), 230, 2)
    roll, call = cut(y, 0.282, 0.40, 0.004, 0.02), cut(y, 0.885, 1.44, 0.03, 0.09)
    b = mix((even([roll])[0], -5, 0), (even([call])[0], 0, 0.125))
    return even([lp(shelf(hp(q, 200), 3000, -5), 8000) for q in (a, b, speed(a, 1.12))])


@sound('cat', -37.0)
def cat_yawn():
    """Drawn out, lower and softer than recorded, mostly breath at the end."""
    x = speed(cut(hp(raw('cat_yawn'), 300), 0.30, 1.56, 0.12, 0.5), 0.92)
    x = lp(shelf(x / follow(x, 220) ** 0.5, 2600, -6), 6500)
    n = len(x)
    u = np.arange(n) / n
    air = noise(n, 31, 500, 2200) * np.sin(np.pi * u ** 0.8) ** 1.5
    return [dsp.fade(norm(x) * np.interp(u, [0, 0.25, 0.6, 1], [0.4, 1, 0.8, 0.1]) + norm(air, 0.16), SR, 0.05, 0.25)]


@sound('cat', -28.0)
def startle():
    return [lp(shelf(cut(raw('startle'), 0.0, 0.40, 0.006, 0.20), 2600, -7), 7000)]


# ---------------------------------------------------------------- the cat's home
@sound('cat', -41.5, loop=True)
def fire():
    """Crackling logs. The few loud bangs come down, the small ticks come up, and the hiss between them steps back."""
    x = shelf(shelf(hp(raw('fire'), 90, 2), 280, -8, 'low'), 1400, 2)
    x = tame(x, 13, 1.5, 700)
    e = follow(x, 40)
    bed = np.median(e)
    g = np.clip(e / bed, 0.5, 1.0) ** 2 * np.clip(bed * 4 / np.maximum(follow(x, 12), bed), 1, 1.5)
    w = np.hanning(int(0.06 * SR) | 1)
    g = sg.oaconvolve(np.pad(g, len(w), mode='edge'), w / w.sum(), 'same')[len(w) : -len(w)]
    return seamless(shelf(tame(x * g, 15, 1.5, 700), 7000, -7)[int(0.7 * SR) :], 16.0, 2.0)


@sound('cat', -25.0)
def door_home():
    """The latch, then the door swinging on oiled hinges."""
    x = hp(denoise(raw('door_home'), (1.4, 1.7), 0.8), 90, 2)
    return [lp(shelf(cut(x, 0.27, 1.40, 0.01, 0.35), 5000, -4), 9500)]


@sound('cat', -27.0)
def door_home_close():
    x = hp(denoise(raw('door_home_b'), (0.2, 0.7), 0.8), 80, 2)
    return [lp(shelf(cut(x, 1.24, 1.92, 0.03, 0.28), 4500, -4), 9000)]


@sound('cat', -35.0)
def radio_click():
    """The bakelite switch of the wireless."""
    k = cut(hp(raw('knock'), 500, 2), 0.905, 0.96, 0.001, 0.03)
    c = cut(hp(raw('phone_shutter'), 900, 2), 0.075, 0.11, 0.001, 0.015)
    return [mix((even([k])[0], 0, 0), (even([lp(c, 5000)])[0], -5, 0.0), (even([speed(k, 1.3)])[0], -9, 0.045))]


@sound('cat', -53.0, loop=True)
def radio_hiss():
    from carols import make_hiss
    return make_hiss()


# ---------------------------------------------------------------- the painting opens
@sound('cat', -33.5)
def sparkle():
    """Fine glitter with a few soft bells in it, low enough to be heard by everyone."""
    r = np.random.default_rng(8)
    x = tame(lp(shelf(hp(raw('sparkle'), 1500), 7500, -9), 11000), 6, 1.5, 200)[int(0.62 * SR) : int(2.75 * SR)]
    y = [(norm(dsp.fade(x, SR, 0.18, 0.7)), 0, 0)]
    for t in np.sort(r.beta(1.3, 2.0, 18)) * 1.5 + 0.02:
        m = int(r.choice([86, 88, 91, 93, 96, 98, 100, 103]))
        y.append((norm(I.glockenspiel(m, 0.4, r, 0.9), 0.055) * r.uniform(0.5, 1), 0, float(t)))
    return [dsp.fade(mix(*y), SR, 0.004, 0.6)]


@sound('cat', -35.0)
def portal_low():
    """A swell of deep air that opens while the picture draws near and is strongest after 1.65 s, when the lens passes on the way in.
    What makes it audible on small speakers is moving air of its own and a hint of low D. It used to be bent out of the deep recording,
    in bursts, which sounded as if the loudspeaker were broken."""
    r = np.random.default_rng(14)
    n = int(3.6 * SR)
    t = np.arange(n) / SR
    y = gust(n, 54, np.exp(np.interp(t, [0, 1.65, 3.6], np.log([90, 150, 100]))), 1.3)
    for m, g in ((50, 0.030), (57, 0.022), (62, 0.011)):
        drift = np.cumsum(r.normal(size=n)) * 0.004  # never quite in tune: exact tones hum like a machine
        drift = lp(drift - np.linspace(drift[0], drift[-1], n), 1.5)
        y += g * np.sin(2 * np.pi * np.cumsum(440 * 2 ** ((m - 69 + drift) / 12)) / SR + r.uniform(0, 6))
    deep = lp(raw('portal_low')[:n], 120, 2)
    y += deep / follow(deep, 350) ** 0.8 * 0.1 ** 0.8 * dsp.gain(-3)
    k = int(0.4 * SR) | 1
    e = np.interp(t, [0, 0.5, 1.2, 1.65, 2.4, 3.4], [0, 0.28, 0.72, 1, 0.45, 0])
    e = np.convolve(np.pad(e, k // 2, mode='edge'), np.hanning(k) / np.hanning(k).sum(), 'valid')
    return [dsp.fade(y * e, SR, 0.3, 0.5)]


@sound('cat', -33.0)
def portal_whoosh():
    """Two recorded breaths, the single hard gusts in them held down. Soft and dark: louder or brighter it is an aeroplane."""
    a = lp(shelf(hp(raw('portal_whoosh'), 350), 3000, -11), 6000)[int(0.35 * SR) : int(2.7 * SR)]
    b = tame(hp(raw('portal_whoosh_b'), 110), 5, 4, 260)[: int(2.3 * SR)] * sg.windows.tukey(int(2.3 * SR), 0.7)
    return [dsp.fade(mix((norm(a), -5, 0), (norm(b), -2, 0.25)), SR, 0.5, 0.8)]


@sound('cat', -40.0)
def frost_melt():
    """Ice flowers growing on glass. Each tick of the recording is blown into a pinch of glass dust: bare, they sounded like a bad cable."""
    x = tame(hp(raw('frost_melt'), 700, 2), 7, 3, 300)
    t = np.arange(int(0.22 * SR)) / SR
    dust = np.random.default_rng(53).normal(size=len(t)) * (1 - np.exp(-t / 0.006)) * np.exp(-t / 0.035)
    y = sg.fftconvolve(x / follow(x, 60) ** 0.45, dust)[: len(x)]
    return [cut(lp(shelf(hp(y, 900), 5000, -8), 8000), 0.1, 2.3, 0.45, 1.0)]


# ---------------------------------------------------------------- the village
@sound('village', -47.5, loop=True)
def wind():
    """The recording is one long steady breath; gusts move its loudness and its brightness together."""
    n = int(18.0 * SR)
    x = seamless(raw('wind')[int(1.0 * SR) :], 18.0, 2.0)
    g = sway(n, 14, (1, 2, 3, 5, 7), 0.0, 1.0)
    w = np.concatenate([x, x, x])
    lo, mid, hi = lp(hp(w, 130, 2), 420), lp(hp(w, 420), 1300), lp(hp(w, 1300, 2), 5200)
    whistle = dsp.eq(dsp.eq(w, SR, 'bp', 560, q=7), SR, 'bp', 600, q=5)
    lo, mid, hi, whistle = (q[n : 2 * n] / q.std() * 0.1 for q in (lo, mid, hi, whistle))
    return lo * (0.32 + 0.38 * g) + mid * (0.12 + 0.88 * g ** 1.6) * 0.85 + hi * (0.05 + 0.6 * g ** 2.4) * 0.42 + whistle * np.roll(g, int(0.6 * SR)) ** 3 * 0.30


@sound('village', -45.0, loop=True)
def pines():
    """Needles hush, boughs sigh."""
    n = int(13.0 * SR)
    x = raw('pines')[: int(15.8 * SR)]
    x = seamless(hp(x / follow(x, 1500) * 0.1, 260, 2), 13.0, 2.2)
    g = sway(n, 23, (1, 2, 4, 5), 0.0, 1.0)
    return x * (0.35 + 0.65 * g) + noise(n, 24, 1500, 4800) * (0.10 + 0.9 * np.roll(g, -int(0.25 * SR)) ** 1.7) * 0.55


@sound('village', -41.0, loop=True)
def train():
    """A garden railway: steam in fours, and the rattle of small wheels."""
    r = np.random.default_rng(17)
    beat = 0.425
    n = int(16 * beat * SR)
    y = np.zeros(2 * n)
    for k in range(16):
        L = int(0.36 * SR)
        t = np.arange(L) / SR
        e = (1 - np.exp(-t / 0.010)) * np.exp(-t / (0.075 if k % 4 else 0.10))
        c = noise(L, 100 + k, 220, 1500) * e * (1.0, 0.62, 0.8, 0.58)[k % 4] * r.uniform(0.9, 1.1)
        i = int((k * beat + r.normal(0, 0.004)) * SR) + int(0.02 * SR)
        y[i : i + L] += c
    y = y[:n] + y[n:]
    x = lp(hp(raw('train'), 300, 2), 5200)
    x = tame(seamless(x[int(0.4 * SR) :], n / SR, 0.6), 9)
    return y / y.std() * 0.1 + x / x.std() * 0.1 * dsp.gain(-9)


@sound('village', -32.0)
def train_whistle():
    """Two short friendly toots."""
    x = hp(raw('train_whistle'), 220)

    def toot(a, d):
        q = x[int(a * SR) : int((a + d) * SR)].copy()
        t = np.arange(len(q)) / SR
        q = np.interp(np.arange(len(q)) + np.cumsum(-0.03 * np.exp(-t / 0.03) - 0.045 * np.clip((t - d + 0.09) / 0.09, 0, 1)), np.arange(len(q)), q)
        chiff = noise(len(q), 41, 900, 3500) * np.exp(-t / 0.05)
        return dsp.fade(q / q.std() * 0.1 + chiff * 0.35, SR, 0.028, 0.10)

    y = mix((toot(0.45, 0.24), -1.5, 0), (toot(0.70, 0.62), 0, 0.36))
    return [hall(lp(y, 4200), -14, 0.9)]


@sound('village', -22.5)
def church_bell():
    return [cut(raw('church_bell'), 0.0, 6.3, 0.002, 2.4)]


@sound('village', -27.0)
def door_church():
    """Iron latch, the bar, then a heavy leaf dragged open: the hinges of the small door, slowed down."""
    x = hp(raw('door_church'), 90, 2)
    h = speed(hp(denoise(raw('door_home'), (1.4, 1.7), 0.9), 120, 2)[int(0.50 * SR) : int(1.35 * SR)], 0.52)
    e = lambda q: even([q])[0]
    y = mix((e(cut(x, 0.0, 0.60, 0.003, 0.3)), -4, 0), (e(cut(x, 1.84, 2.55, 0.02, 0.35)), -2, 0.34), (lp(e(dsp.fade(h, SR, 0.12, 0.5)), 1800), -3, 0.62))
    return [hall(lp(y, 7000), -13, 2.0)]


@sound('village', -27.0)
def door_church_close():
    x = hp(raw('door_church'), 75, 2)
    return [lp(shelf(cut(x, 2.622, 4.1, 0.004, 0.9), 160, -5, 'low'), 4000)]


@sound('village', -29.0)
def knock():
    """Three times, never quite the same."""
    k = cut(hp(raw('knock'), 110, 2), 0.90, 1.12, 0.003, 0.10)
    return [mix((k, -1.5, 0), (speed(k, 1.03), 0, 0.205), (speed(k, 0.98), -3, 0.425))]


@sound('village', -28.0)
def gift_open():
    x = hp(raw('gift_open'), 150, 2)
    x = tame(x[int(0.06 * SR) : int(1.95 * SR)], 16, 2, 900)
    return [dsp.fade(lp(shelf(x, 6500, -4), 10500), SR, 0.004, 0.5)]


@sound('village', -27.0)
def star():
    """A little run upwards on soft bells inside the recorded shimmer; fits every key of the carols."""
    r = np.random.default_rng(3)
    y = [(norm(lp(shelf(cut(raw('star_b'), 0.0, 2.6, 0.004, 1.1), 6500, -5), 11000)), -7, 0.0)]
    for i, m in enumerate((79, 84, 86, 91, 96)):
        y.append((norm(I.glockenspiel(m, 0.55, r, 2.6), 0.34) * (0.8 + 0.05 * i), 0, 0.02 + 0.085 * i))
        y.append((norm(I.celesta(m, 0.6, r, 1.6), 0.30), -2, 0.024 + 0.085 * i))
    return [hall(dsp.fade(mix(*y), SR, 0, 0.8), -13, 1.4)]


@sound('village', -28.0)
def orange_pop():
    a = cut(hp(raw('orange_pop'), 110), 0.0, 0.33, 0.002, 0.08)
    return even([a, speed(a, 1.14)])


# ---------------------------------------------------------------- things that happen rarely
@sound('rare', -38.0, loop=True)
def snow_roll():
    """A growing snowball: the same crunches, dozens at once."""
    r = np.random.default_rng(9)
    g = [press(speed(q, 0.92), 0.02, 0.09) for q in even(grains('snow_walk', 14, 0.20, 7, 220))]
    n = int(4.0 * SR)
    y = np.zeros(2 * n)
    for t in np.arange(0, 4.0, 0.034):
        q = g[r.integers(len(g))]
        i = int((t + r.uniform(0, 0.03)) * SR)
        y[i : i + len(q)] += q * (0.45 + 0.55 * np.sin(np.pi * (t * 2.0 % 1)) ** 2) * r.uniform(0.6, 1)
    y = y[:n] + y[n:]
    return lp(np.tile(y, 3), 7000)[n : 2 * n]


@sound('rare', -27.0)
def snowball_burst():
    x = hp(raw('snowball_burst'), 110, 2)
    return [lp(shelf(cut(x, 0.0, 0.84, 0.003, 0.4), 6000, -3), 10000)]


@sound('rare', -31.0)
def snowman_hop():
    x = cut(hp(raw('snowman_hop'), 95, 2), 0.0, 0.40, 0.003, 0.22)
    return even([lp(shelf(q, 6000, -4), 9000) for q in (x, speed(x, 0.9))])


@sound('rare', -30.0)
def tumble():
    x = hp(raw('tumble'), 110, 2)
    return [lp(cut(x, 0.0, 1.0, 0.004, 0.3), 8000)]


@sound('rare', -35.0)
def ice_slip():
    x = hp(lp(raw('ice_slip'), 3800, 2), 350)
    n = int(1.25 * SR)
    u = np.arange(n) / n
    return [dsp.fade(x[int(0.2 * SR) :][:n] * np.interp(u, [0, 0.12, 0.45, 1], [0.3, 1, 0.6, 0.05]), SR, 0.03, 0.4)]


@sound('rare', -31.0)
def ice_crack():
    """Lake ice sings when it cracks: high notes run ahead of the low ones."""
    out = []
    for seed, far in ((1, 0.050), (2, 0.034)):
        r = np.random.default_rng(seed)
        n = int(1.1 * SR)
        y = np.zeros(n)
        for d, g in ((far, 1.0), (far * 1.75, 0.45), (far * 2.6, 0.22)):  # the crack itself, then its way round the lake
            t = d + np.arange(n) / SR
            f = 4200 * (d / t) ** 2 + 95  # bending waves: speed grows with the root of the frequency
            i = int((d - far) * SR)
            e = (1 - np.exp(-(t - d) / 0.0015)) * np.exp(-(t - d) / (d * 3.2))
            y[i:] += (g * e * np.sin(2 * np.pi * np.cumsum(f) / SR))[: n - i]
        snap = noise(n, seed + 50, 900, 4000) * np.exp(-np.arange(n) / SR / 0.008)
        out.append(hall(lp(hp(norm(y) + norm(snap, 0.22), 140), 5000), -10, 1.5))
    return even(out)


@sound('rare', -28.0)
def fish_splash():
    """The recorded splash and the round bubbles that make water sound wet."""
    r = np.random.default_rng(12)
    y = [(norm(hp(lp(cut(raw('fish_splash'), 0.43, 1.30, 0.004, 0.35), 8500), 250)), 0, 0)]
    for t in np.sort(r.uniform(0.04, 0.62, 11)):
        f, L = r.uniform(480, 1500), int(0.09 * SR)
        u = np.arange(L) / SR
        y.append((np.sin(2 * np.pi * np.cumsum(f * (1 + r.uniform(0.1, 0.35) * u / 0.03)) / SR) * np.exp(-u / (11 / f)) * (1 - np.exp(-u / 0.001)) * 0.17 * r.uniform(0.3, 1), 0, float(t)))
    return [dsp.fade(mix(*y), SR, 0, 0.2)]


@sound('rare', -29.0)
def sleigh_bells():
    a, b = hp(raw('sleigh_bells'), 900, 2), hp(raw('sleigh_bells_b'), 900, 2)
    return even([lp(shelf(q, 7000, -5), 12000) for q in (cut(a, 0.20, 2.62, 0.02, 0.6), cut(b, 0.78, 2.60, 0.01, 0.6))])


@sound('rare', -35.0)
def meteor():
    x = lp(hp(raw('meteor'), 250), 4500)
    return even([cut(x, 0.35, 2.15, 0.35, 0.7), speed(cut(x, 0.45, 2.0, 0.25, 0.7), 1.18)])


@sound('rare', -31.0)
def owl():
    x = lp(hp(raw('owl'), 160, 2), 2200)
    return [hall(mix((cut(x, 1.40, 2.10, 0.02, 0.15), 0, 0), (cut(x, 2.67, 3.38, 0.02, 0.18), -1.5, 0.95)), -17, 1.2)]


@sound('rare', -32.0)
def bird():
    x = lp(shelf(hp(raw('bird'), 1500, 2), 6000, -4), 11000)
    return even([hall(cut(x, 0.88, 2.28, 0.01, 0.05), -15, 0.9), hall(cut(x, 2.30, 3.46, 0.008, 0.12), -15, 0.9)])


@sound('rare', -31.0)
def deer_snort():
    x = denoise(raw('deer_snort'), (0.8, 1.4), 0.9)
    x = lp(bell(hp(x, 220, 2), 850, 4, 0.8), 3200, 2)
    c = cut(x, 0.17, 0.62, 0.04, 0.16)
    return [mix((c, 0, 0), (speed(c, 1.2), -8, 0.40))]


# ---------------------------------------------------------------- files
def assemble():
    index = {'mark': MARK, 'files': {}, 'sounds': {}}
    rows, only = [], {}
    for name, sprite, target, loop, f in SOUNDS:
        q = f()
        q = [q] if loop else q
        only.setdefault(sprite, []).append((name, target, loop, q))
    os.makedirs(dsp.PUB, exist_ok=True)
    for sprite, small in SPRITES.items():
        rate = RATE
        t = int(0.25 * SR)
        chunks = [np.zeros(t)]
        k = np.arange(-24, 25)
        chunks[0][int(MARK * SR) - 24 : int(MARK * SR) + 25] = 0.9 * np.exp(-((k / 7.0) ** 2))
        for name, target, loop, takes in only[sprite]:
            top = max(dsp.peak(x) for x in takes)
            scale = dsp.gain(-3.0) / top
            if loop:
                scale = min(scale, dsp.gain(-17.0 - dsp.lufs(takes[0], SR)))
            now = np.mean([dsp.lufs(x * scale, SR) if loop else dsp.loud(x * scale, SR) for x in takes])
            entry = {'f': sprite, 'g': round(dsp.gain(target - now), 4)}
            spans = []
            for x in takes:
                x = x * scale
                if loop:
                    m = int(MARGIN * SR)
                    y = dsp.fade(np.concatenate([x[-m:], x, x[:m]]), SR, 0.02, 0.02)
                    spans = [round((t + m) / SR, 5), round((t + m + len(x)) / SR, 5)]
                else:
                    y = x
                    spans.append([round(t / SR, 4), round(len(x) / SR, 4)])
                chunks += [y, np.zeros(int(GAP * SR))]
                t += len(y) + int(GAP * SR)
            entry['loop' if loop else 't'] = spans
            index['sounds'][name] = entry
            rows.append((sprite, name, takes, scale, target, loop))
        x = np.concatenate(chunks)
        path = os.path.join(dsp.PUB, sprite + '.mp3')
        dsp.save_mp3(path, dsp.resample(x, SR, rate), rate, small)
        index['files'][sprite] = {'seconds': round(len(x) / SR, 2), 'bytes': os.path.getsize(path)}
        y, sr, off = decoded(sprite, index)
        for name, *_ in only[sprite]:
            e = index['sounds'][name]
            if 'loop' in e:
                n = e['loop'][1] - e['loop'][0]
                a = (settle(y, sr, e['loop'][0] * sr + off, e['loop'][1] * sr + off) - off) / sr
                e['loop'] = [round(a, 6), round(a + n, 6)]
    with open(os.path.join(dsp.PUB, 'index.json'), 'w', encoding='utf8') as f:
        json.dump(index, f, separators=(',', ':'))
    return index, rows


def decoded(sprite, index):
    """The file as a player gets it, shifted so that times in the index are right."""
    x, sr = sf.read(os.path.join(dsp.PUB, sprite + '.mp3'))
    off = int(np.abs(x[: int(0.2 * sr)]).argmax()) - index['mark'] * sr
    return x, sr, off


def settle(x, sr, a, b):
    """Encoding leaves a different trace of noise in the two copies: joins them where they happen to meet, value and slope."""
    a, n = int(round(a)), int(round(b - a))
    k = np.arange(a - int(0.03 * sr), a + int(0.03 * sr))
    d = x[k + n] - x[k]
    return int(k[(np.abs(d) + np.abs(d - np.roll(d, 1)) + np.abs(np.roll(d, -1) - d)).argmin()])


def seam(x, sr, a, b):
    """Size of the step at the loop point against the sound itself (dB), change of the audible spectrum there (deviations from normal), likeness of the copies."""
    a, b = int(round(a)), int(round(b))
    n = b - a
    turn = np.concatenate([x[a:b], x[a:b], x[a:b]])
    step = abs(x[b] - x[a]) + abs((x[b] - x[b - 1]) - (x[a] - x[a - 1]))
    w = 512
    f = np.abs(sg.stft(turn, sr, nperseg=w, noverlap=w // 2)[2])
    f = 20 * np.log10(np.maximum(f, f.max() * 10 ** (-65 / 20)))
    flux = np.abs(np.diff(f, axis=1)).mean(0)
    k = 2 * n // w
    z = (flux[k - 2 : k + 2].max() - np.median(flux)) / (flux.std() + 1e-9)
    return dsp.db(step / (turn.std() + 1e-9)), z, np.corrcoef(x[a : a + 1600], x[b : b + 1600])[0, 1]


def table(index, rows):
    print(f"{'file':8s} {'sound':18s} {'takes':>5s} {'sec':>6s} {'peak':>6s} {'loud':>6s} {'played':>7s} {'spread':>6s} {'codec':>6s}  loop seam (step / change / copy)")
    data = {s: decoded(s, index) for s in SPRITES}
    for sprite, name, takes, scale, target, loop in rows:
        x, sr, off = data[sprite]
        e = index['sounds'][name]
        if loop:
            a, b = (v * sr + off for v in e['loop'])
            y = [x[int(a) : int(b)]]
            j, z, g = seam(x, sr, a, b)
            note = f'{j:5.0f} dB / {z:+.1f} / {g:.3f}'
            L = [dsp.lufs(y[0], sr)]
        else:
            y = [x[int(s * sr + off) : int((s + d) * sr + off)] for s, d in e['t']]
            L = [dsp.loud(q, sr) for q in y]
            note = ''
        worst = 0.0 if loop else min(dsp.lost(dsp.resample(t * scale, SR, sr), q, sr) for t, q in zip(takes, y))
        print(f"{sprite:8s} {name:18s} {len(y):5d} {sum(len(q) for q in y) / sr:6.2f} {dsp.db(max(dsp.peak(q) for q in y)):6.1f} {np.mean(L):6.1f} {np.mean(L) + dsp.db(e['g']):7.1f} {max(L) - min(L):6.1f} {worst:6.1f}  {note}")
    for s, f in index['files'].items():
        print(f"{s}.mp3: {f['seconds']} s, {f['bytes'] / 1024:.0f} KB, decoder offset {data[s][2]:+.0f} samples")
    print(f"all effects: {sum(f['bytes'] for f in index['files'].values()) / 1024:.0f} KB, {sum(f['seconds'] for f in index['files'].values()):.0f} s")


if __name__ == '__main__':
    index, rows = assemble()
    table(index, rows)
