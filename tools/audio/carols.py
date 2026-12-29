"""Plays, records and masters the two carol tracks from the scores in scores.py with the band in instruments.py.

uv run --no-project --with numpy --with scipy --with soundfile --with matplotlib python tools/audio/carols.py [check] [excerpt] [radio] [village]
    check      compares the notation with a second one, then tracks pitch and rhythm in the rendered sound and tests the harmony
    excerpt    the first half minute of each into docs/.tmp for a quick look
    radio      public/audio/radio-*.mp3    Joy to the World on a xylophone, heard through an old valve set
    village    public/audio/village-*.mp3  Jingle Bells, Silent Night, Deck the Halls on celesta, music box and strings
"""
import json, os, sys, time
import numpy as np
from scipy import signal as sg
from scipy.interpolate import CubicSpline

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dsp
import instruments as I
from scores import DECK, DECK_CH, JINGLE, JINGLE_CH, JOY, JOY_1, JOY_2, SILENT, SILENT_CH, bars, midi, reference, tones, voice

SR = I.SR


class Tempo:
    """Beats to seconds through a bendable tempo (beat, bpm), linear in between. `rubato` deepens every bend."""

    def __init__(self, points, end, start=0.0, rubato=2.0):
        points = sorted(points)
        b = np.linspace(0, end, int(end * 64) + 1)
        base = float(np.median([p[1] for p in points]))
        q = 60 / (base * (np.interp(b, [p[0] for p in points], [p[1] for p in points]) / base) ** rubato)
        self.b, self.s = b, start + np.concatenate([[0], np.cumsum((q[1:] + q[:-1]) / 2 * np.diff(b))])

    def __call__(self, beat):
        return float(np.interp(beat, self.b, self.s))


class Band:
    """Collects notes, then plays them into separate stems."""

    def __init__(self, seed, levels):
        self.r, self.levels, self.notes, self.lag = np.random.default_rng(seed), levels, [], 0.0

    def human(self, t, spread=0.007):
        """Hands hurry and wait a little, and stay that way for a few notes."""
        self.lag = 0.8 * self.lag + self.r.normal(0, 0.0055)
        return t + self.lag + self.r.normal(0, spread)

    def add(self, who, t, m, v, pan=0.0, **k):
        self.notes.append((who, t, m, float(np.clip(v + self.r.normal(0, 0.02), 0.12, 1.0)), pan, k))

    def play(self, length, only=None):
        n = int(length * SR)
        stems = {}
        for who, t, m, v, pan, k in self.notes:
            if only and who not in only:
                continue
            name = who.split(':')[0]
            if name in ('sleigh', 'strings'):
                y = getattr(I, name)(v, self.r, **k) if name == 'sleigh' else I.strings(m, v, self.r, **k)
                y = y * dsp.gain(self.levels[who] + 28 * np.log10(v / 0.6) - (dsp.loud(y, SR) if name == 'sleigh' else dsp.lufs(y, SR)))
            else:
                y = getattr(I, name)(m, v, self.r, **k)
                # every note is brought to the loudness its stroke asks for, so no pitch sticks out
                y = y * dsp.gain(self.levels[who] + 38 * np.log10(v / 0.6) - dsp.loud(y, SR))
                a = (np.clip(pan, -1, 1) + 1) * np.pi / 4
                far = int(abs(pan) * 0.00028 * SR)  # the far ear hears it a moment later
                l, near = np.zeros((len(y) + far, 2)), int(pan > 0)
                g = (np.cos(a) * 1.414, np.sin(a) * 1.414)
                l[: len(y), near] = y * g[near]
                l[far:, 1 - near] = y * g[1 - near]
                y = l
            i = max(0, int(t * SR))
            e = min(n, i + len(y))
            if e > i:
                stems.setdefault(who, np.zeros((n, 2)))[i:e] += y[: e - i]
        return stems


def arch(i, n):
    """A phrase leans into its middle and lets go at the end."""
    u = (i + 0.5) / n
    return 0.15 * np.sin(np.pi * min(1, u * 1.15)) - 0.09 * max(0, u - 0.75) / 0.25


def chart_at(chart, beats, t):
    """Chord symbol that sounds at beat t."""
    bar = chart[int(t // beats)]
    return [c[2] for c in bar if c[0] <= t % beats + 1e-6][-1]


def below(m, name, lo=3, hi=9):
    """The nearest chord tone a third to a sixth under a melody note."""
    q = [x for x in range(m - hi, m - lo + 1) if x % 12 in tones(name)]
    return max(q) if q else None


# ================================================================ the radio: Joy to the World
def radio_band():
    B = Band(7, {'xylophone': -15.0, 'xylophone:low': -17.0, 'vibraphone': -25.0, 'vibraphone:solo': -19.0, 'bass': -23.0, 'glockenspiel': -25.0})
    r, bpm = B.r, 72
    INTRO, V, LINK, CODA = 8, 38, 4, 8
    p1, p2 = INTRO, INTRO + V + LINK
    end = p2 + V + CODA
    pts = [(0, bpm * 0.94), (INTRO - 2, bpm * 0.92), (INTRO, bpm)]
    for p, last in ((p1, 0.86), (p2, 0.80)):
        for a, k in ((6, 1.0), (7.6, 0.90), (8.5, 1.0), (12.5, 1.01), (13.8, 0.92), (15, 1.0), (21.4, 0.95), (22.5, 1.0), (25.5, 1.02), (30, 1.0), (33, 0.98), (36, last), (38, last * 1.02)):
            pts.append((p + a, bpm * k))
    pts += [(p1 + V + 1, bpm * 0.97), (p2 + V + 3, bpm * 0.76), (end, bpm * 0.60)]
    T = Tempo(pts, end, 0.12)
    mel = bars(JOY, 2)
    phrases = [(0, 8), (8, 14), (14, 18.5), (18.5, 23.5), (23.5, 30.5), (30.5, 38)]

    def roll(beat, dur, m, v):
        """Two mallets keep a long note alive, barely louder than its echo."""
        t0, t1 = B.human(T(beat)), T(beat + dur) - 0.07
        t, i = t0, 0
        while t < t1:
            u = (t - t0) / max(0.1, t1 - t0)
            B.add('xylophone', t, m, v if i == 0 else v * (0.27 + 0.10 * np.sin(np.pi * u)) * (1 - 0.5 * u), let=0.8)
            t += r.normal(0.082, 0.005)
            i += 1

    def melody(at, chart, second):
        for ph, (a, b) in enumerate(phrases):
            ns = [n for n in mel if a <= n[0] < b]
            for i, (t, d, m, bar) in enumerate(ns):
                v = 0.57 + (0.05 if t % 2 == 0 else 0.02 if t % 1 == 0 else -0.035) + arch(i, len(ns)) + (m - 69) * 0.006
                v -= 0.12 if second and ph == 3 else 0  # the answer comes from further away
                v -= 0.05 if not second and t >= 34 else 0
                if second and d >= 1.5 and bar in (6, 12, 14):
                    roll(at + t, d, m + 12, v - 0.03)
                    continue
                on = B.human(T(at + t))
                long = T(at + t + d) - T(at + t)
                B.add('xylophone', on, m + 12, v, dur=long + 0.03)
                if second and ph in (0, 1, 4) and d >= 0.5:  # a toy glockenspiel joins the second verse, an octave up
                    B.add('glockenspiel', on + r.uniform(0.006, 0.018), m + 24, v - 0.12, dur=2.2)
                if second and t % 1 == 0 and d >= 0.75 and bar not in (3, 18) and ph != 3:
                    lo = below(m, chart_at(chart, 2, t))
                    if lo:
                        B.add('xylophone:low', on + 0.012, lo + 12, v - 0.16, dur=long + 0.03)

    def chords(at, chart, second):
        prev = None
        for i, bar in enumerate(chart):
            for j, (b, lo, name) in enumerate(bar):
                t = at + i * 2 + b
                long = bar[j + 1][0] - b if j + 1 < len(bar) else 2 - b
                hold = T(t + long) - T(t)
                prev = voice(name, 65, 3, prev)
                B.add('bass', B.human(T(t)) + 0.004, midi(lo), 0.50 + 0.08 * (b == 0), dur=max(0.8, hold * 0.96))
                if second and i < 17:  # broken chords in the second verse
                    seq = [prev[0], prev[1], prev[2], prev[1]] if long == 2 else [prev[0], prev[2]]
                    for k, m in enumerate(seq):
                        B.add('vibraphone', B.human(T(t + k * 0.5)), m, 0.50 + 0.05 * (k == 0), dur=max(0.7, T(t + long) - T(t + k * 0.5)), phase=r.uniform(0, 6))
                else:
                    on = B.human(T(t)) + 0.018
                    for k, m in enumerate(prev):
                        B.add('vibraphone', on + k * r.uniform(0.02, 0.034), m, 0.52 - 0.02 * k + 0.05 * (b == 0), dur=hold + 0.1, phase=r.uniform(0, 6))

    for t, d, m, _ in mel:  # the last line of the carol as a prelude, on the vibraphone
        if t >= 32:
            B.add('vibraphone:solo', B.human(T(t - 30)), m, 0.57, dur=T(t - 30 + d) - T(t - 30) + 0.12)
    for t, lo, name in ((0, 'D3', 'D'), (2, 'A2', 'D'), (3, 'E2', 'Em7'), (4, 'A2', 'D'), (5, 'A2', 'A7'), (6, 'D2', 'D')):
        B.add('bass', B.human(T(t)), midi(lo), 0.50, dur=1.0)
        for k, m in enumerate(voice(name, 59, 3)):
            B.add('vibraphone', T(t) + 0.02 + k * 0.03, m, 0.50, dur=T(t + (1 if 2 <= t <= 5 else 2)) - T(t))
    melody(p1, JOY_1, False)
    chords(p1, JOY_1, False)
    q = p1 + V
    for i, m in enumerate(('D4', 'F#4', 'A4', 'D5', 'C#5', 'A4', 'G4', 'E4')):
        B.add('vibraphone', B.human(T(q + i * 0.5)), midi(m), 0.60 - 0.012 * i, dur=T(q + (2 if i < 4 else 4)) - T(q + i * 0.5))
    B.add('bass', T(q), midi('D3'), 0.5, dur=1.4)
    B.add('bass', T(q + 2), midi('A2'), 0.5, dur=1.4)
    melody(p2, JOY_2, True)
    chords(p2, JOY_2, True)
    q = p2 + V  # amen: subdominant, home, and one last high note
    B.add('bass', T(q), midi('G2'), 0.46, dur=1.6)
    for k, m in enumerate(('B3', 'D4', 'G4')):
        B.add('vibraphone', T(q) + 0.03 * k, midi(m), 0.52, dur=T(q + 2) - T(q))
    for b, m, v in ((0, 'B5', 0.46), (1, 'G5', 0.40), (2, 'A5', 0.44), (4, 'F#5', 0.36), (5.05, 'D6', 0.33)):
        B.add('xylophone', B.human(T(q + b)), midi(m), v)
    B.add('bass', T(q + 2), midi('D2'), 0.48, dur=2.6)
    for k, m in enumerate(('A3', 'D4', 'F#4', 'A4', 'D5')):
        B.add('vibraphone', T(q + 2) + 0.05 + 0.085 * k * (1 + 0.12 * k), midi(m), 0.52 - 0.01 * k, dur=4.2, release=1.2)
    B.add('glockenspiel', T(q + 5.05) + 0.02, midi('D6'), 0.30, dur=3.0)
    score = [(T(p + t), T(p + t + d) - T(p + t), m + 12, t, d) for p in (p1, p2) for t, d, m, _ in mel]
    marks = [(T(p + i * 2 + c[0]), c[1], c[2]) for p, ch in ((p1, JOY_1), (p2, JOY_2)) for i, bar in enumerate(ch) for c in bar]
    return B, T(end), score, marks


def wow(x, r):
    """The turntable at the station: a slow sway of a few cents and a little flutter."""
    n = len(x)
    t = np.arange(n) / SR
    d = 0.00115 * np.sin(I.TAU * 0.52 * t + 1.0) + 0.0005 * np.sin(I.TAU * 0.83 * t) + 0.00003 * np.sin(I.TAU * 6.8 * t)
    k = np.linspace(0, n / SR, int(n / SR * 2) + 2)
    d += np.interp(t, k, sg.lfilter([0.2], [1, -0.8], r.normal(0, 0.00018, len(k))))
    return CubicSpline(np.arange(n), x)(np.clip((t + d) * SR, 0, n - 1))


def speaker(x):
    """Small paper cone in a wooden cabinet: 330 Hz to 3.4 kHz with the box ringing along."""
    x = sg.sosfilt(sg.butter(4, 330 / (SR / 2), 'high', output='sos'), x)
    for f, g, q in ((420, 4.0, 2.2), (640, -2.5, 1.4), (1100, 4.5, 1.3), (1700, -2.0, 1.6), (2500, 5.0, 1.8)):
        x = dsp.eq(x, SR, 'peak', f, g, q)
    return sg.sosfilt(sg.butter(7, 3400 / (SR / 2), 'low', output='sos'), x)


def tube(x, drive=3.4, bias=0.28):
    """One single-ended valve: even harmonics first, peaks rounded off."""
    return (np.tanh(drive * x + bias) - np.tanh(bias)) / (drive * (1 - np.tanh(bias) ** 2))


def level(x, thr=-22.0, ratio=1.4, att=0.012, rel=0.35):
    """Slow programme levelling, as the station did it."""
    e = np.abs(x)
    a, b = np.exp(-1 / (att * SR)), np.exp(-1 / (rel * SR))
    env = np.maximum(sg.lfilter([1 - a], [1, -a], e), sg.lfilter([1 - b], [1, -b], e))
    return x * 10 ** (-np.maximum(0, 20 * np.log10(env + 1e-6) - thr) * (1 - 1 / ratio) / 20)


def station(n):
    """The record at the station: a soft surface and now and then a crackle, under the music only."""
    r = np.random.default_rng(21)
    x = speaker(sg.lfilter([0.06, 0.02], [1, -0.9], r.standard_normal(n)))
    x *= dsp.gain(-42 - dsp.lufs(x, SR))
    for _ in range(int(n / SR * 3.2)):
        i, k = int(r.uniform(0, n - 400)), int(r.uniform(5, 60))
        x[i : i + k] += r.standard_normal(k) * np.exp(-np.arange(k) / (k / 3)) * 0.007 * r.lognormal(0.5, 0.7)
    k = int(6 * SR)  # it sinks with the last chord; the set's own hiss goes on in the player
    x[-k:] *= np.linspace(1, 0, k)[-min(k, n) :] ** 1.5 if n >= k else 1
    return x


def make_radio(cut=None):
    B, end, score, marks = radio_band()
    L = end + 2.6
    if cut:
        B.notes, L = [n for n in B.notes if n[1] < cut], cut + 2
    stems = B.play(L)
    dry = sum(stems.values())
    x = (dry + I.convolve(dry, I.room(np.random.default_rng(3), 0.6, 0.7, 0.006, 0.7))[: len(dry)] * dsp.gain(-11)).mean(1)
    x = wow(x, np.random.default_rng(11))
    x = speaker(tube(level(x * dsp.gain(-17.5 - dsp.lufs(x, SR)))))
    # the station comes and goes a little, as it does at night
    knots = np.arange(0, len(x) / SR + 3, 2.7)
    fade = dsp.gain(0.8 * np.interp(np.arange(len(x)) / SR, knots, np.random.default_rng(4).normal(0, 1, len(knots))))
    x = x * fade * dsp.gain(-19.5 - dsp.lufs(x, SR)) + station(len(x))
    x = dsp.fade(x * dsp.gain(-19.5 - dsp.lufs(x, SR)), SR, 0.01, 0.4)
    return x, {k: v.mean(1) for k, v in stems.items()}, score, marks


def make_hiss(sec=9.0, over=1.0, seed=5):
    """What the set does between the notes: soft hiss, a breath of hum and a few clicks. Loops without a seam."""
    r = np.random.default_rng(seed)
    n = int((sec + over) * SR)
    t = np.arange(n) / SR
    x = sg.lfilter([0.05, 0.02], [1, -0.93], r.standard_normal(n)) + r.standard_normal(n) * 0.22
    x *= 0.5 / np.std(x) * (1 + 0.12 * np.interp(t, np.linspace(0, sec + over, 14), r.normal(0, 1, 14)))
    for h, a in ((120, 0.10), (240, 0.07), (360, 0.03)):
        x += a * np.sin(I.TAU * round(h * sec) / sec * t + h)
    clicks = np.zeros(n)
    for _ in range(int(sec * 2.6)):
        i, k = int(r.uniform(0.02, sec + over - 0.05) * SR), int(r.uniform(6, 40))
        clicks[i : i + k] += r.standard_normal(k) * np.exp(-np.arange(k) / (k / 3)) * r.lognormal(0.7, 0.6)
    x = speaker(x + clicks * 1.4)
    k, m = int(over * SR), int(sec * SR)
    w = np.linspace(0, np.pi / 2, k)
    y = x[:m].copy()
    y[:k] = x[:k] * np.sin(w) + x[m : m + k] * np.cos(w)
    return y / np.std(y) * 0.05


# ================================================================ the village: a medley
def village_band():
    B = Band(24, {
        'celesta': -19.0, 'celesta:second': -26.0, 'glockenspiel': -27.0, 'glockenspiel:lead': -21.5, 'musicbox': -19.5, 'musicbox:echo': -26.0,
        'harp': -23.5, 'harp:lead': -22.5, 'bass': -24.5, 'strings': -29.0, 'sleigh': -32.5,
    })
    r = B.r
    score, marks, spans = [], [], []

    def tune(text, beats, chart, T, at, lead, octave, a=0, b=None, v0=0.56, pan=0.0, second=None, second_v=-0.12, sparkle=0.0, phrase=None):
        ns = [n for n in bars(text, beats) if a <= n[0] / beats < (b or 99)]
        phrase = phrase or beats * 4
        for i, (t, d, m, bar) in enumerate(ns):
            k = [n for n in ns if n[0] // phrase == t // phrase]
            v = v0 + (0.05 if t % beats == 0 else 0.0 if t % 1 == 0 else -0.035) + arch(k.index((t, d, m, bar)), len(k)) + (m - 71) * 0.005
            on = B.human(T(at + t))
            long = T(at + t + d) - T(at + t)
            for q, who in enumerate(lead if isinstance(lead, tuple) else (lead,)):
                kw = {'celesta': {'dur': max(1.1, long + 0.45)}, 'glockenspiel': {'dur': max(1.0, long + 0.55)}, 'musicbox': {}}[who.split(':')[0]]
                B.add(who, on + q * r.uniform(0.004, 0.014), m + (octave if q == 0 else 12 if who.startswith('glock') else 0), v, pan + 0.24 * q, **kw)
            if d >= 1 or t % 1 == 0:  # a harp shadows the tune an octave below: strings under the bells
                B.add('harp:lead', on + r.uniform(0.004, 0.012), m + octave - 12, v - 0.08, pan - 0.1, dur=max(1.2, long + 0.5))
            score.append((T(at + t), long, m + octave, t, d))
            if second and t % 1 == 0 and d >= 1:
                lo = below(m, chart_at(chart, beats, t))
                if lo:
                    B.add(second, on + r.uniform(0.008, 0.02), lo + octave, v + second_v, pan - 0.18, dur=max(1.1, long + 0.4))
            if sparkle and t % beats == 0 and d >= 1.5:
                B.add('glockenspiel', on + 0.01, m + octave + 12, sparkle, 0.45, dur=3.4)

    def bed(beats, chart, T, at, harp, strings_v, bass_beats, harp_v=0.5, a=0, b=None, centre=60, swell=None):
        prev = low = None
        for i, bar in enumerate(chart):
            if not a <= i < (b or 99):
                continue
            for j, (beat, lo, name) in enumerate(bar):
                t = at + i * beats + beat
                long = (bar[j + 1][0] if j + 1 < len(bar) else beats) - beat
                sec = T(t + long) - T(t)
                marks.append((T(t), lo, name))
                prev = voice(name, centre, 3, prev)
                sv = strings_v * (swell(i) if swell else 1)
                if sv > 0:
                    B.add('strings', T(t) - 0.12, [midi(lo) + (12 if midi(lo) < 45 else 0)] + [m + 0 for m in prev], sv, dur=sec + 0.10, attack=0.42, release=0.8)
                for k in range(int(long)):
                    if (beat + k) in bass_beats:
                        m = midi(lo)
                        B.add('bass', B.human(T(t + k)), m, 0.52 - 0.06 * (k > 0), -0.05, dur=1.3)
                low = voice(name, centre + 3, 4, low)
                pat = harp(beat, long)
                for o, idx in pat:
                    m = low[idx % 4] + 12 * (idx // 4)
                    B.add('harp', B.human(T(t + o)), m, harp_v - 0.05 * (o % 1 > 0) + 0.02 * (o == 0), -0.38 + 0.12 * (idx % 4), dur=2.4)

    def shakes(T, a, b, beats, v, on=None):
        for k in range(int(a), int(b)):
            if on is None or k % beats in on:
                B.add('sleigh', T(k) - 0.012 + r.normal(0, 0.006), 0, v * (1.0 if k % 2 == 0 else 0.82), 0.0)

    rise = lambda beat, long: [(k * 0.5, (0, 1, 2, 3, 2, 1, 2, 1)[int(beat * 2 + k) % 8]) for k in range(int(long * 2))]
    waltz = lambda beat, long: [(0, 0), (0.5, 1), (1, 2), (1.5, 3), (2, 2), (2.5, 1)]
    pah = lambda beat, long: [(o, i) for o in range(int(long)) if (beat + o) % 2 == 1 for i in (1, 2, 3)]

    # ---- Jingle Bells
    J, t0 = 8, 0.0
    T = Tempo([(0, 94), (J, 98), (J + 14, 97), (J + 16, 94), (J + 17, 99), (J + 31, 95), (J + 33, 99), (J + 60, 97), (J + 64, 88), (J + 68, 84)], J + 68, t0)
    B.add('strings', T(0) - 0.0, [55, 62, 67, 71], 0.42, dur=T(8) - T(0) - 0.1, attack=1.4)
    for i, (m, v) in enumerate(((67, .44), (71, .44), (74, .46), (79, .48), (83, .46), (79, .42), (74, .42), (71, .40), (67, .44), (71, .44), (74, .46), (78, .48), (81, .46), (78, .44), (74, .42), (72, .40))):
        B.add('harp', B.human(T(i * 0.5)), m, v + 0.06, -0.3 + 0.04 * (i % 8), dur=2.6)
    for b, m in ((0, 'D6'), (3, 'B5'), (4, 'A5'), (7, 'D6')):
        B.add('musicbox:echo', B.human(T(b)), midi(m), 0.46, 0.35)
    shakes(T, 0, J + 64, 4, 0.52)
    tune(JINGLE, 4, JINGLE_CH, T, J, 'celesta', 12, 0, 8, pan=-0.08, sparkle=0.0)
    bed(4, JINGLE_CH, T, J, rise, 0.42, (0, 2), a=0, b=8)
    tune(JINGLE, 4, JINGLE_CH, T, J, ('celesta', 'glockenspiel'), 12, 8, 16, v0=0.57, pan=-0.08, second='celesta:second')
    bed(4, JINGLE_CH, T, J, rise, 0.50, (0, 2), a=8, b=16)
    # one bar turns the light: G becomes the dominant of C
    for i, m in enumerate((55, 59, 62, 65, 67, 71, 74, 77)):
        B.add('harp', B.human(T(J + 64 + i * 0.45)), m, 0.50 - 0.012 * i, -0.4 + 0.1 * i, dur=3.0)
    B.add('strings', T(J + 64), [55, 62, 65, 71], 0.40, dur=T(J + 68) - T(J + 64), attack=0.5)
    marks.append((T(J + 64), 'G2', 'G7'))
    t0 = T(J + 68)
    spans.append(('Jingle Bells', 0.0, t0))

    # ---- Silent Night
    T = Tempo([(0, 98), (3, 103), (21, 102), (24, 94), (25, 103), (45, 102), (48, 95), (49, 103), (56, 98), (60, 92), (61, 100), (66, 92), (69, 84), (72, 88), (75, 92)], 75, t0)
    tune(SILENT, 3, SILENT_CH, T, 0, 'musicbox', 12, 0, 8, v0=0.55, pan=0.05, phrase=12)
    tune(SILENT, 3, SILENT_CH, T, 0, ('musicbox', 'celesta:second'), 12, 8, 16, v0=0.56, pan=0.05, phrase=12)
    tune(SILENT, 3, SILENT_CH, T, 0, ('celesta', 'musicbox:echo'), 12, 16, 24, v0=0.58, pan=-0.05, phrase=12, second='celesta:second')
    bed(3, SILENT_CH, T, 0, waltz, 0.55, (0,), harp_v=0.46, swell=lambda i: 0.78 if i < 8 else 0.95 if i < 16 else (1.05, 1.15, 1.2, 1.15, 1.0, 0.95, 0.85, 0.8)[i - 16])
    for i, m in enumerate((60, 64, 67, 70, 72, 76)):  # C turns into the dominant of F
        B.add('harp', B.human(T(72 + i * 0.5)), m, 0.48, -0.4 + 0.12 * i, dur=2.6)
    B.add('strings', T(72), [60, 64, 67, 70], 0.42, dur=T(75) - T(72), attack=0.5)
    marks.append((T(72), 'C3', 'C7'))
    spans.append(('Silent Night', t0, T(75)))
    t0 = T(75)

    # ---- Deck the Halls
    T = Tempo([(0, 98), (2, 101), (14, 100), (16, 96), (17, 101), (31, 97), (33, 101), (46, 98), (48, 94), (49, 101), (60, 98), (64, 86), (68, 90), (72, 92)], 72, t0)
    tune(DECK, 4, DECK_CH, T, 0, ('glockenspiel:lead', 'celesta:second'), 12, 0, 4, v0=0.52, pan=0.10)
    tune(DECK, 4, DECK_CH, T, 0, ('celesta', 'musicbox:echo'), 12, 4, 8, v0=0.55, pan=-0.05)
    tune(DECK, 4, DECK_CH, T, 0, 'musicbox', 12, 8, 12, v0=0.55, pan=0.08, second='celesta:second')
    tune(DECK, 4, DECK_CH, T, 0, ('celesta', 'glockenspiel'), 12, 12, 16, v0=0.56, pan=-0.05, second='celesta:second')
    bed(4, DECK_CH, T, 0, pah, 0.42, (0, 2), harp_v=0.42, swell=lambda i: 0.85 if i < 8 else 1.1 if i < 12 else 0.95)
    shakes(T, 0, 62, 4, 0.40, (0, 2))
    # home again: F, D minor, and the dominant of G, where the first bells wait
    for b, name, lo, ns in ((64, 'Dm7', 'D3', (57, 60, 65)), (68, 'D7sus', 'D3', (57, 60, 67)), (70, 'D7', 'D2', (57, 60, 66))):
        B.add('strings', T(b) - 0.05, [midi(lo) if midi(lo) > 44 else midi(lo) + 12] + list(ns), 0.42, dur=T(min(72, b + (4 if b == 64 else 2))) - T(b), attack=0.45)
        B.add('bass', T(b), midi(lo), 0.46, dur=1.6)
        marks.append((T(b), lo, name))
    for i, m in enumerate((62, 65, 69, 72, 77, 72, 69, 65, 62, 67, 69, 72, 66, 69, 72, 74)):
        B.add('harp', B.human(T(64 + i * 0.5)), m, 0.46, -0.4 + 0.05 * i, dur=2.4)
    for b, m in ((65, 'F6'), (66, 'D6'), (69, 'C6'), (71, 'A5')):
        B.add('musicbox:echo', B.human(T(b)), midi(m), 0.44, 0.3)
    spans.append(('Deck the Halls', t0, T(72)))
    return B, T(72), score, marks, spans


SEND = {'celesta': -7, 'celesta:second': -6, 'glockenspiel': -5, 'glockenspiel:lead': -6, 'musicbox': -6, 'musicbox:echo': -2, 'harp': -8, 'harp:lead': -6, 'bass': -18, 'strings': -7, 'sleigh': -8}


def ride(x, amount=0.3, sec=5.0):
    """A hand on the fader: loud bars come down, quiet ones up, a little and slowly. Runs round the loop."""
    h = int(0.05 * SR)
    p = (dsp.k_weight(x, SR) ** 2).sum(1)
    p = p[: len(p) // h * h].reshape(-1, h).mean(1)
    k = int(sec / 0.05) | 1
    w = np.hanning(k) / np.hanning(k).sum()
    p = np.convolve(np.concatenate([p[-k:], p, p[:k]]), w, 'same')[k:-k]
    g = (np.median(p) / np.maximum(p, np.median(p) * 0.05)) ** (amount / 2)
    t = np.arange(len(g)) * h + h / 2
    return np.interp(np.arange(len(x)), np.concatenate([[t[-1] - len(x)], t, [t[0] + len(x)]]), np.concatenate([[g[-1]], g, [g[0]]]))


def make_village(cut=None):
    """Returns exactly one turn of the loop: what rings on after the end is folded back onto the beginning."""
    B, L, score, marks, spans = village_band()
    if cut:
        B.notes, L = [n for n in B.notes if n[1] < cut], cut
    n, stems = int(round(L * SR)), B.play(L + 6)
    stems['strings'] = I.string_body(stems['strings'])
    dry = sum(stems.values())
    ir = I.room(np.random.default_rng(9), 1.35, 1.35, 0.016, 2.2)
    wet = I.convolve(sum(v * dsp.gain(SEND[k]) for k, v in stems.items()), ir)
    wet = dsp.eq(wet, SR, 'hp', 170)
    x = np.zeros((max(len(wet), len(dry)), 2))
    x[: len(dry)] += dry
    x[: len(wet)] += wet
    x = dsp.eq(dsp.eq(x, SR, 'hp', 48), SR, 'high', 4200, -2.0)
    y = x[:n].copy()
    y[: len(x) - n] += x[n:]
    y *= ride(y)[:, None]
    y *= dsp.gain(-20.0 - dsp.lufs(y, SR))
    return y, {k: v[:n] for k, v in stems.items()}, score, marks, spans


# ================================================================ files
def write(name, x, loop, rate, small, piece, gap=0.0, ramp=0.06):
    """Cuts a track into pieces with short overlapping ramps that add up to the original again, so a player only ever holds two."""
    n, L = len(x), len(x) / SR
    k = max(1, round(L / piece))
    cut = [int(round(i * n / k)) for i in range(k + 1)]
    h = int(ramp * SR / 2)
    up = (np.arange(2 * h) + 0.5) / (2 * h)
    parts, size = [], 0
    for i in range(k):
        a, b = cut[i], cut[i + 1]
        lo, hi = a - h if (i or loop) else a, b + h if (i < k - 1 or loop) else b
        y = x[np.arange(lo, hi) % n].copy()
        w = np.ones(len(y))
        if i or loop:
            w[: 2 * h] = up
        if i < k - 1 or loop:
            w[-2 * h :] = up[::-1]
        y *= w if y.ndim == 1 else w[:, None]
        f = f'{name}-{i}.mp3'
        dsp.save_mp3(os.path.join(dsp.PUB, f), dsp.resample(y, SR, rate), rate, small)
        size += os.path.getsize(os.path.join(dsp.PUB, f))
        parts.append([f, round(lo / SR, 5)])
    for f in os.listdir(dsp.PUB):  # pieces of an earlier, longer version
        if f.startswith(name + '-') and f.endswith('.mp3') and f not in [p[0] for p in parts]:
            os.remove(os.path.join(dsp.PUB, f))
    p = os.path.join(dsp.PUB, 'music.json')
    d = json.load(open(p, encoding='utf8')) if os.path.exists(p) else {}
    d[name] = {'length': round(L + gap, 5), 'rate': rate, 'parts': parts}
    json.dump(d, open(p, 'w', encoding='utf8'), indent=1)
    print(f'{name}: {L:.1f} s + {gap} s pause, {k} pieces, {size / 1024:.0f} KB, peak {dsp.db(dsp.peak(x)):.1f} dB, {dsp.lufs(x, SR):.1f} LUFS')


# ================================================================ checks
def notation():
    """The score against the independent second notation."""
    ok = True
    for name, text, beats in (('JOY', JOY, 2), ('JINGLE', JINGLE, 4), ('SILENT', SILENT, 3), ('DECK', DECK, 4)):
        a, b = [(m, d) for _, d, m, _ in bars(text, beats)], reference(name)
        bad = [i for i, (p, q) in enumerate(zip(a, b)) if p[0] != q[0] or abs(p[1] - q[1]) > 1e-6]
        ok &= not bad and len(a) == len(b)
        print(f'  notation {name:7s} {len(a)} notes, second notation {len(b)} notes, differences: {bad or "none"}')
    return ok


def harmony():
    """Every melody note must belong to its chord or move on by step to a note that does."""
    for name, text, beats, chart in (('JOY 1', JOY, 2, JOY_1), ('JOY 2', JOY, 2, JOY_2), ('JINGLE', JINGLE, 4, JINGLE_CH), ('SILENT', SILENT, 3, SILENT_CH), ('DECK', DECK, 4, DECK_CH)):
        ns, odd, free = bars(text, beats), 0, []
        assert len(chart) == ns[-1][3] + 1, name
        for i, (t, d, m, bar) in enumerate(ns):
            here = [chart_at(chart, beats, u) for u in np.arange(t, t + d, 0.25)]
            if m % 12 in tones(here[0]):
                continue
            odd += 1
            nxt = ns[i + 1][2] if i + 1 < len(ns) else m
            resolved = any(m % 12 in tones(c) for c in here)
            if not resolved and not (abs(nxt - m) <= 2):
                free.append((bar + 1, t % beats, here[0]))
        bass = [(i + 1, c) for i, b in enumerate(chart) for c in b if midi(c[1]) % 12 not in tones(c[2])]
        print(f'  harmony {name:7s} {len(ns)} notes, {odd} passing or leaning, unresolved: {free or "none"}; bass outside its chord: {bass or "none"}')


def track(x, score, label, span=0.5):
    """Finds each written note in the finished sound: nearest spectral peak, its error in cents and when it starts."""
    cents, late, miss = [], [], []
    hop = int(0.004 * SR)
    for t, long, m, _, _ in score:
        f = I.hz(m)
        a = int((t + 0.045) * SR)
        n = int(min(0.30, max(0.10, long * 0.85)) * SR)
        seg = x[a : a + n]
        if len(seg) < n // 2:
            continue
        S = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), 1 << 18))
        fr = np.fft.rfftfreq(1 << 18, 1 / SR)
        w = (fr > f * 2 ** (-1.6 / 12)) & (fr < f * 2 ** (1.6 / 12))
        p = fr[w][S[w].argmax()]
        cents.append(1200 * np.log2(p / f))
        wide = (fr > f * 0.55) & (fr < f * 1.8)
        if abs(cents[-1]) > 40 or S[w].max() < 0.10 * S[wide].max():
            miss.append((round(t, 2), m, round(cents[-1])))
        # onset: steepest rise of the energy around the pitch
        i0, i1 = int((t - 0.09) * SR), int((t + 0.12) * SR)
        if i0 < 0:
            continue
        sos = sg.butter(2, [f * 0.94, min(f * 1.06, SR * 0.49)], 'band', fs=SR, output='sos')
        e = sg.sosfilt(sos, x[max(0, i0 - 4800) : i1])[-(i1 - i0) :]
        e = np.sqrt(np.convolve(e * e, np.ones(int(0.012 * SR)) / (0.012 * SR), 'same'))[::hop]
        late.append((i0 + (np.diff(np.log(e + 1e-4)).argmax()) * hop) / SR - t)
    c, l = np.array(cents), np.array(late) * 1000
    print(f'  {label}: {len(c)} notes found, tuning {c.mean():+.1f} cents mean, {np.abs(c).max():.1f} worst; start {np.median(l):+.0f} ms median, {np.percentile(np.abs(l - np.median(l)), 90):.0f} ms spread (90 %); doubtful: {miss or "none"}')
    return miss


def blind(x, score, label):
    """Transcribes a bare melody without knowing the score, then compares."""
    e = np.abs(sg.sosfilt(sg.butter(2, 250, 'high', fs=SR, output='sos'), x))
    hop = int(0.005 * SR)
    env = np.sqrt(np.convolve(e * e, np.ones(hop * 2) / (hop * 2), 'same'))[::hop]
    d = np.maximum(0, np.diff(20 * np.log10(env + 1e-4)))
    pk, _ = sg.find_peaks(np.convolve(d, np.ones(3), 'same'), height=7, distance=int(0.13 / 0.005))
    on = pk * hop / SR
    got = []
    for i, t in enumerate(on):
        a = int((t + 0.03) * SR)
        n = int(min(0.25, (on[i + 1] - t if i + 1 < len(on) else 0.5) * 0.85) * SR)
        S = np.abs(np.fft.rfft(x[a : a + n] * np.hanning(len(x[a : a + n])), 1 << 17))
        fr = np.fft.rfftfreq(1 << 17, 1 / SR)
        S[fr < 180] = 0
        got.append(round(69 + 12 * np.log2(fr[S.argmax()] / 440)))
    want = [q[2] for q in score]
    from difflib import SequenceMatcher
    same = sum(b.size for b in SequenceMatcher(None, want, got, autojunk=False).get_matching_blocks())
    ioi = np.diff(on) if len(on) == len(want) else None
    err = f', rhythm error {100 * np.mean(np.abs(ioi / np.diff([q[0] for q in score]) - 1)):.1f} %' if ioi is not None else ''
    print(f'  {label}: transcribed {len(got)} notes, {same} of {len(want)} equal the score{err}')


def chroma(x, marks, end, label):
    """Pitch classes that really sound in the accompaniment, chord by chord."""
    bad, worst = 0, -99
    for i, (t, lo, name) in enumerate(marks):
        t1 = marks[i + 1][0] if i + 1 < len(marks) and marks[i + 1][0] > t else t + 0.7
        seg = x[int((t + 0.12) * SR) : int(min(t1 + 0.02, end) * SR)]
        if len(seg) < 0.25 * SR:
            continue
        S = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), 1 << 17)) ** 2
        fr = np.fft.rfftfreq(1 << 17, 1 / SR)
        w = (fr > 120) & (fr < 480)
        pc = np.zeros(12)
        np.add.at(pc, np.round(69 + 12 * np.log2(fr[w] / 440)).astype(int) % 12, S[w])
        ok = set(tones(name)) | {midi(lo) % 12}
        q = 10 * np.log10(sum(pc[k] for k in range(12) if k not in ok) / pc.sum() + 1e-9)
        worst = max(worst, q)
        bad += q > -8
    print(f'  {label}: {len(marks)} chords, strongest foreign pitch {worst:.1f} dB, {bad} chords above -8 dB')


def check():
    print('scores'); notation(); harmony()
    x, stems, score, marks = make_radio()
    n = len(score) // 2
    print('radio')
    half = int((score[n][0] - 1.5) * SR)
    blind(stems['xylophone'][:half], score[:n], 'first verse, bare xylophone')
    track(x, score, 'whole mix through the set')
    chroma(stems['vibraphone'] + stems['bass'], marks, len(x) / SR, 'vibraphone and bass')
    x, stems, score, marks, spans = make_village()
    print('village')
    for name, a, b in spans:
        track(x.mean(1), [s for s in score if a <= s[0] < b], name)
    j = [s for s in score if s[0] < spans[0][2]][:26]
    blind(stems['celesta'].mean(1)[: int((j[-1][0] + 1.5) * SR)], j, 'Jingle Bells, first half, bare celesta')
    chroma((stems['strings'] + stems['bass']).mean(1), marks, len(x) / SR, 'strings and bass')


def excerpt():
    import soundfile as sf
    x, stems, score, _ = make_radio(24)
    dsp.spectrum_picture(os.path.join(dsp.TMP, 'tmp-audio-excerpt-radio.png'), [(k, v) for k, v in stems.items()] + [('radio', x)], SR, title='radio, first 24 s', height=1.9)
    sf.write(os.path.join(dsp.TMP, 'tmp-audio-excerpt-radio.wav'), x, SR)
    x, stems, score, _, _ = make_village(30)
    dsp.spectrum_picture(os.path.join(dsp.TMP, 'tmp-audio-excerpt-village.png'), [(k, v) for k, v in stems.items()] + [('village', x)], SR, title='village, first 30 s', height=1.7)
    sf.write(os.path.join(dsp.TMP, 'tmp-audio-excerpt-village.wav'), x, SR)


if __name__ == '__main__':
    what = sys.argv[1:] or ['check', 'radio', 'village']
    t0 = time.time()
    if 'check' in what:
        check()
    if 'excerpt' in what:
        excerpt()
    if 'radio' in what:
        write('radio', make_radio()[0], False, 24000, 0.35, 30, gap=2.8)
    if 'village' in what:
        write('village', make_village()[0], True, 32000, 0.55, 27)
    print(f'{time.time() - t0:.0f} s')
