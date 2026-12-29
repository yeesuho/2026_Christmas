"""The band of the two carols.

Xylophone, vibraphone, glockenspiel, harp, double bass, string sections and sleigh bells are real instruments, played from single
recorded notes (samples.py). Only the celesta and the music box, which no free library offers, are modelled from their physics: banks
of decaying modes driven by the force of a hammer or a pin. Every note differs a little.
"""
import numpy as np
from scipy import signal as sg

import samples

SR = 48000
TAU = 2 * np.pi


def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def strike(tc):
    """Force of a mallet while it touches the bar (unit impulse)."""
    n = max(4, int(round(tc * SR)))
    t = (np.arange(n) + 0.5) / n
    p = np.sin(np.pi * t) ** 1.25 * (1.12 - 0.25 * t)
    return p / p.sum()


def ring(force, modes, n):
    """Decaying modes (hz, t60, gain) driven by a force signal."""
    x = np.zeros(n)
    k = min(n, len(force))
    x[:k] = force[:k]
    y = np.zeros(n)
    for f, t60, g in modes:
        if f > 17500 or abs(g) < 1e-6:
            continue
        r, w = 10 ** (-3 / (t60 * SR)), TAU * f / SR
        y += g * sg.lfilter([np.sin(w)], [1, -2 * r * np.cos(w), r * r], x)
    return y


BETA = (4.7300407, 7.8532046, 10.9956078, 14.1371655)


def shape(k, x):
    """Deflection of mode k of a free bar at position x (0..1), 1 at the ends."""
    b = BETA[k]
    s = (np.cosh(b) - np.cos(b)) / (np.sinh(b) - np.sin(b))
    return abs(np.cosh(b * x) + np.cos(b * x) - s * (np.sinh(b * x) + np.sin(b * x))) / 2


def noise_burst(r, n, lo, hi, t60, rise=0.0004):
    """Band-limited noise with a fast rise and an exponential fall: contact, wood, felt."""
    x = r.standard_normal(n)
    b, a = sg.butter(2, [lo / (SR / 2), min(hi, SR * 0.48) / (SR / 2)], 'band')
    t = np.arange(n) / SR
    return sg.lfilter(b, a, x) * 10 ** (-3 * t / t60) * (1 - np.exp(-t / rise))


def twin(r, f, t60, g, spread=0.0006):
    """Two nearly equal modes: real bars are never perfectly symmetrical, so a tone breathes while it fades."""
    d = f * abs(r.normal(spread, spread * 0.4))
    return [(f - d / 2, t60 * 1.12, g * 0.62), (f + d / 2, t60 * 0.84, g * 0.38)]


def damp_at(y, dur, release):
    """The damper pedal comes down after `dur` seconds."""
    n, a = len(y), int(dur * SR)
    if a < n:
        t = np.arange(n - a) / SR
        y[a:] *= np.exp(-t / (release / 4.6))
        z = min(n - a, int(0.02 * SR))
        y[-z:] *= np.linspace(1, 0, z)
    return y


def mallet(kind, m, v, r, sec, split=0.62, other=0.3):
    """One recorded stroke, soft or firm; now and then from the neighbouring bar, and never quite in the middle of the note."""
    layer = int(v + r.normal(0, 0.05) > split)
    return samples.note(kind, m + r.normal(0, 0.02), layer, int(sec * SR), r, other).mean(1)


def xylophone(m, v, r, let=1.0, dur=None):
    """Rosewood bars. Medium mallets give the wooden knock that says "xylophone", soft ones add body. `let` below 1 shortens the ring,
    for rolls; after `dur` seconds the bar is damped, so that the next note of the tune stands alone."""
    y, z = mallet('xylo', m, v, r, 2.0, 0.7), mallet('xylo_soft', m, v, r, 2.0)
    k = min(len(y), len(z))
    y = y[:k] / np.abs(y).max() + z[:k] / np.abs(z).max() * 0.25
    t = np.arange(k) / SR
    y = y * (0.36 + 0.64 * np.exp(-t / 0.055)) * np.exp(-t / 0.75)  # close to the bar the knock stands out and the ring is short
    if let < 1:
        y = y * np.exp(-np.arange(len(y)) / SR / (0.42 * let))
    return tail(y if dur is None else damp_at(y, dur, 0.42), 0.25)


def vibraphone(m, v, r, dur=4.0, release=0.5, motor=4.1, phase=0.0):
    """Yarn mallets, pedal down for `dur` seconds; slow fans over the tubes make the tone swell and ebb."""
    y = mallet('vibes', m, v, r, dur + release, 0.6, 0.2)
    t = np.arange(len(y)) / SR
    fan = 1 - 0.22 * (0.5 + 0.5 * np.sin(TAU * motor * t + phase)) * (1 - np.exp(-t / 0.25))
    return damp_at(y * fan, dur, release)


def glockenspiel(m, v, r, dur=4.0):
    return damp_at(mallet('glock', m, v, r, dur, 0.7, 0.2), dur - 0.5, 0.5)


def harp(m, v, r, dur=3.0):
    return damp_at(samples.note('harp', m + r.normal(0, 0.02), 0, int(dur * SR), r, 0.2).mean(1), dur - 0.5, 0.5)


def bass(m, v, r, dur=1.4):
    """Double bass, plucked; the fingerboard noise of the recording stays below the other instruments."""
    y = samples.note('bass', m + r.normal(0, 0.02), int(r.random() < 0.5), int(dur * SR), r, 0.2).mean(1)
    return damp_at(sg.sosfilt(sg.butter(2, 2200 / (SR / 2), output='sos'), y), dur - 0.18, 0.18)


def strings(notes, v, r, dur, attack=0.55, release=0.9):
    """Muted sections, every note with the section that would play it. Returns stereo."""
    n = int((dur + release) * SR)
    t = np.arange(n) / SR
    out = np.zeros((n, 2))
    for m in notes:
        kind, pan = ('violins', -0.35) if m >= 62 else ('violas', 0.05) if m >= 52 else ('cellos', 0.35)
        y = samples.note(kind, m, 0, n)
        a = attack * r.uniform(0.85, 1.2)
        env = np.clip(t / a, 0, 1)
        env = env * env * (3 - 2 * env) * np.where(t > dur, np.exp(-(t - dur) / (release / 4.2)), 1)
        y = y / (np.sqrt((y[: int(2 * SR)] ** 2).mean()) + 1e-9) * env[: len(y), None]
        g = (pan + 1) * np.pi / 4
        out[: len(y)] += y * np.array([np.cos(g), np.sin(g)])
    z = int(0.05 * SR)
    out[-z:] *= np.linspace(1, 0, z)[:, None]
    return out * (0.3 + 0.7 * v) * 0.1


def string_body(x):
    """Mutes on: the bow hair disappears, the wood stays."""
    for f, g, q in ((300, 1.5, 1.2), (2600, -3.0, 0.8)):
        x = sg.lfilter(*peaking(f, g, q), x, axis=0)
    x = sg.lfilter(*sg.butter(2, 4800 / (SR / 2)), x, axis=0)
    return sg.lfilter(*sg.butter(2, 120 / (SR / 2), 'high'), x, axis=0)


def sleigh(v, r):
    """One soft shake of a strap of bells. Returns stereo."""
    kind = samples.bank('sleigh')[0]
    x = kind[int(r.integers(len(kind)))][1]
    y = samples.shifted(x, r.normal(0, 0.35), int(1.1 * SR))
    y = sg.sosfilt(sg.butter(1, 7000 / (SR / 2), output='sos'), y, axis=0)  # a soft wrist: less of the metal's edge
    return y * np.exp(-np.arange(len(y)) / SR / 0.35)[:, None]


def tail(y, sec):
    """Lets a recording end in silence."""
    z = min(len(y), int(sec * SR))
    y = y.copy()
    y[-z:] *= np.linspace(1, 0, z) ** 1.5
    return y


def celesta(m, v, r, dur=2.2, release=0.35):
    """Steel plate, felt hammer, wooden box under every plate: almost pure, with a soft wooden 'tock' in front. A recorded
    glockenspiel bar, struck softly, rings along and gives the plates the irregularities of real metal."""
    f = hz(m)
    n = int((dur + release) * SR)
    x = 0.5 + r.normal(0.09, 0.02)
    F = strike((0.44 - 0.16 * v) / f)
    t1 = 3.1 * (523 / f) ** 0.55
    y = ring(
        F,
        twin(r, f, t1, 1.1 * shape(0, x), 0.0005)
        + twin(r, f * 2.752, t1 / 3.0, 1.25 * shape(1, x), 0.0012)
        + [(f * 5.39, t1 / 7, 1.5 * shape(2, x)), (f * 8.9, t1 / 15, 0.9), (f * 2.0, t1 / 2.2, 0.035)],
        n,
    )
    box = ring(y, [(f * (1 + r.normal(0, 0.004)), 6.9 * 9 / (np.pi * f), 1.0)], n) * (np.pi * f / 9 / SR) * 1.6
    k = int(0.08 * SR)
    tock = np.zeros(n)
    tock[:k] = ring(strike(0.0022), [(168, 0.05, 0.5), (290, 0.04, 0.4), (610, 0.022, 0.22)], k) + noise_burst(r, k, 300, 2600, 0.02, 0.001) * 0.035
    y = (y * 0.55 + box * 0.6) * (0.3 + 0.7 * v) + tock * (0.05 + 0.13 * v)
    if m >= 74:
        g = sg.sosfilt(sg.butter(1, 5200 / (SR / 2), output='sos'), mallet('glock', m, v, r, dur + release, 0.9, 0.3))[:n]
        y[: len(g)] += g / (np.abs(g).max() + 1e-9) * np.abs(y).max() * 0.55
    return damp_at(y, dur, release)


def musicbox(m, v, r, dur=3.2):
    """Steel tooth of a comb (a clamped bar, 1 : 6.27 : 17.5) released by a pin, on a small wooden case."""
    f = hz(m)
    n = int(dur * SR)
    t1 = 2.7 * (880 / f) ** 0.5
    F = strike(0.065 / f)
    y = ring(
        F,
        twin(r, f, t1, 1.0, 0.0005)
        + twin(r, f * 6.27 * (1 + r.normal(0, 0.006)), t1 / 6, 0.26, 0.0015)
        + [(f * 17.5, 0.05, 0.12), (f * 2.003, t1 / 3, 0.045), (f * 3.01, t1 / 5, 0.02)],
        n,
    )
    k = int(0.05 * SR)
    tick = np.zeros(n)
    tick[:k] = noise_burst(r, k, 1800, 9000, 0.006, 0.0002) * 0.03 + ring(strike(0.0006), [(410, 0.03, 0.10), (1180, 0.015, 0.08)], k)
    case = sg.lfilter(*peaking(560, 5, 1.2), y)
    return damp_at((case + tick * (0.5 + 0.5 * v)) * (0.35 + 0.65 * v), dur - 0.4, 0.4)


def peaking(f, g_db, q):
    w = TAU * f / SR
    al, A = np.sin(w) / (2 * q), 10 ** (g_db / 40)
    b, a = np.array([1 + al * A, -2 * np.cos(w), 1 - al * A]), np.array([1 + al / A, -2 * np.cos(w), 1 - al / A])
    return b / a[0], a / a[0]


def room(r, size=1.0, bright=1.0, predelay=0.014, tail=2.0):
    """Stereo impulse response of unit energy: a handful of early reflections, then a tail whose highs die first."""
    n = int((tail * 1.25 + predelay) * SR)
    t = np.arange(n) / SR
    out = np.zeros((n, 2))
    edges = [60, 180, 360, 720, 1440, 2880, 5760, 11500]
    rt = np.array([1.05, 1.1, 1.0, 0.92, 0.78, 0.58, 0.38 * bright]) * tail
    lv = np.array([0.8, 1.0, 1.0, 0.95, 0.85, 0.6, 0.35 * bright])
    mid = r.standard_normal(n)
    for lo, hi, t60, g in zip(edges[:-1], edges[1:], rt, lv):
        sos = sg.butter(3, [lo / (SR / 2), hi / (SR / 2)], 'band', output='sos')
        co = np.clip(1.2 - hi / 900, 0, 0.8)  # low notes stay centred, the rest opens up
        for ch in (0, 1):
            x = r.standard_normal(n) * np.sqrt(1 - co * co) + mid * co
            y = sg.sosfilt(sos, x) / np.sqrt((hi - lo) / SR * 2)
            out[:, ch] += y * 10 ** (-3 * t / t60) * g
    grow = np.clip((t - predelay) / 0.03, 0, 1)
    out *= grow[:, None] * 0.05
    for k in range(9):
        d = int((predelay * 0.6 + 0.007 + 0.0052 * k * size * r.uniform(0.8, 1.3)) * SR)
        a = r.uniform(0.1, 0.9) * np.pi / 2
        g = 0.30 * 0.8 ** k * r.choice([-1, 1])
        p = strike(0.00012 + 0.00003 * k) * g
        out[d : d + len(p), 0] += p * np.cos(a)
        out[d : d + len(p), 1] += p * np.sin(a)
    return out / np.sqrt((out**2).sum(0).mean())


def convolve(x, ir):
    return np.stack([sg.fftconvolve(x[:, c], ir[:, c]) for c in (0, 1)], 1)
