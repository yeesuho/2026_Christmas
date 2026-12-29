"""Real instruments for the carols: single notes recorded by Versilian Studios and released into the public domain (CC0 1.0).

VCSL        https://github.com/sgossner/VCSL        xylophone, vibraphone, glockenspiel, sleigh bells
VSCO 2 CE   https://github.com/sgossner/VSCO-2-CE   harp, double bass, violins, violas, cellos

The notes needed here (about 200 MB) are fetched once into assets/audio/samples, which git ignores. Both repositories are pinned to
one commit, so the carols come out the same every time.
"""
import os, re, sys
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from urllib.parse import quote
from urllib.request import Request, urlopen

import numpy as np
import soundfile as sf
from scipy import signal as sg

SR = 48000
HERE = os.path.dirname(os.path.abspath(__file__))
STORE = os.path.join(HERE, '..', '..', 'assets', 'audio', 'samples')
RAW = 'https://raw.githubusercontent.com/sgossner/%s/%s/%s'
PIN = {'VCSL': '2a79b53be5a3b8d273bdc9491a6dc3e129cf3dd1', 'VSCO-2-CE': '440300901dfe9275fd84e0b7763af1f8443ae62e'}

NAMES = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
S = 'Idiophones/Struck Idiophones/'


def notes(text):
    return text.split()


# instrument -> (repository, folder, file name with {n} note and {v} layer, layers from soft to loud, notes, octave the names are off by)
SETS = {
    'xylo_soft': ('VCSL', S + 'Xylophone/Soft Mallets', 'Xylo_Soft_{n}_{v}_01_far.wav', ['pp', 'ff'], notes('G3 C4 G4 C5 G5 C6 G6 C7')),
    'xylo': ('VCSL', S + 'Xylophone/Medium Mallets', 'Xylo_Medium_{n}_{v}_01_far.wav', ['pp', 'ff'], notes('G3 C4 G4 C5 G5 C6 G6 C7')),
    'vibes': ('VCSL', S + 'Vibraphone/Soft Mallets', 'Vibes_soft_{n}_{v}_Main.wav', ['v1_rr1', 'v2_rr1'], notes('F2 A2 C3 E3 G3 B3 D4 F4 A4 C5 E5')),
    'glock': ('VCSL', S + 'Glockenspiel', 'glock_{v}_{n}_01.wav', ['soft', 'medium'], notes('G4 C5 G5 C6 G6 C7')),
    'harp': ('VSCO-2-CE', 'Strings/Harp', 'KSHarp_{n}_{v}.wav', ['mf'], notes('B1 D2 F2 A2 C3 E3 G3 B3 D4 F4 A4 C5 E5 G5 B5 D6 F6 A6 B6')),
    'bass': ('VSCO-2-CE', 'Strings/Solo Contrabass/Pizz', 'BKCtbss_Pizz_{n}_v1_{v}.wav', ['rr1', 'rr2'], notes('E0 F#0 G0 A#0 C1 D1 E1 F#1 G#1 A1 C#2 E2 G#2 B2')),
    'violins': ('VSCO-2-CE', 'Strings/Violin Section/susVib', 'VlnEns_susVib_{n}_{v}.wav', ['v1'], notes('G2 A2 B2 D3 F#3 A3 C4 E4 G4 B4 D5')),
    'violas': ('VSCO-2-CE', 'Strings/Viola Section/susvib', 'ViolaEns_susvib_{n}_{v}_1.wav', ['v1'], notes('C2 D2 E2 G2 B2 D3 F3 A3 C4 E4 G4')),
    'cellos': ('VSCO-2-CE', 'Strings/Cello Section/susvib', 'susvib_{n}_{v}_1.wav', ['v1'], notes('C1 E1 G1 B1 D2 F2 A2 C3 E3 G3 B3')),
    'sleigh': ('VCSL', S + 'Sleigh Bells', '{n}.wav', [''], notes('Sleighbells_Hit_rr1_Mid Sleighbells_Hit_rr2_Mid sleighbell2_hit_2')),
}
# the few files whose names do not follow the pattern
ODD = {
    'Vibes_soft_C3_v1_rr1_Main.wav': 'Vibes_soft_C3_v1_rr2_Main.wav',
    'Vibes_soft_E3_v1_rr1_Main.wav': 'Vibes_soft_E3_v1_rr2_Main.wav',
    'glock_soft_C5_01.wav': 'glock_soft_C5_02.wav',
    'glock_soft_C7_01.wav': 'glock_soft_C7_03.wav',
}


def files(kind):
    repo, folder, pattern, layers, ns = SETS[kind]
    for n in ns:
        for i, v in enumerate(layers):
            f = pattern.format(n=n, v=v)
            yield repo, folder, ODD.get(f, f), n, i


def fetch(kinds=None):
    os.makedirs(STORE, exist_ok=True)

    def one(job):
        repo, folder, f, _, _ = job
        to = os.path.join(STORE, f)
        if os.path.exists(to):
            return 0
        with urlopen(Request(RAW % (repo, PIN[repo], quote(f'{folder}/{f}')), headers={'User-Agent': 'python'}), timeout=120) as r:
            data = r.read()
        with open(to + '.part', 'wb') as h:
            h.write(data)
        os.replace(to + '.part', to)
        return len(data)

    jobs = [j for k in kinds or SETS for j in files(k)]
    with ThreadPoolExecutor(8) as p:
        got = sum(p.map(one, jobs))
    if got:
        print(f'fetched {got / 1e6:.0f} MB of recordings')


def midi(n):
    m = re.fullmatch(r'([A-G])(#?)(-?\d)', n)
    return NAMES[m[1]] + (m[2] == '#') + 12 * (int(m[3]) + 1)


def pitch(x, near):
    """Frequency of the partial closest to the expected note (the names are right within a semitone)."""
    i = int(np.argmax(np.abs(x)))
    y = x[i + int(0.03 * SR) :][: int(0.8 * SR)]
    y = y * np.hanning(len(y))
    n = 1 << 19
    p = np.abs(np.fft.rfft(y, n))
    fr = np.arange(len(p)) * SR / n
    j = int(np.argmax(np.where((fr > near * 2 ** (-0.8 / 12)) & (fr < near * 2 ** (0.8 / 12)), p, 0)))
    a, b, c = np.log(p[j - 1 : j + 2] + 1e-12)
    return (j + 0.5 * (a - c) / (a - 2 * b + c)) * SR / n

@lru_cache(None)
def bank(kind):
    """{layer: [(midi of the recording as it really sounds, samples)]}, cut to the attack and in tune."""
    fetch([kind])
    out = {}
    for _, _, f, n, layer in files(kind):
        x, sr = sf.read(os.path.join(STORE, f), always_2d=True)
        if sr != SR:
            x = sg.resample_poly(x, SR // np.gcd(SR, sr), sr // np.gcd(SR, sr), axis=0)
        if kind == 'sleigh':
            m = 0.0
        else:
            nominal = midi(n) + (0 if kind == 'harp' else 12)  # all names but the harp's are an octave below what is heard
            f0 = pitch(x.mean(1), 440 * 2 ** ((nominal - 69) / 12))
            m = 69 + 12 * np.log2(f0 / 440)
        e = np.abs(x).max(1)
        if kind in ('violins', 'violas', 'cellos'):
            a = int(np.argmax(e > e.max() * 0.05))
        else:
            a = max(0, int(np.argmax(e > e.max() * 0.06)) - int(0.0015 * SR))
            x[a : a + 48] *= np.linspace(0, 1, 48)[:, None]
        out.setdefault(layer, []).append((m, x[a:]))
    return out


def shifted(x, semis, n):
    """Plays the recording faster or slower, `n` samples long at most."""
    k = 2 ** (semis / 12)
    n = min(n, int((len(x) - 4) / k))
    p = np.arange(n) * k
    i = p.astype(int)
    f = (p - i)[:, None]
    # four-point interpolation keeps the highs clean for the small shifts used here
    a, b, c, d = x[np.maximum(i - 1, 0)], x[i], x[i + 1], x[i + 2]
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))


def note(kind, m, layer, n, r=None, other=0.0):
    """The nearest recording of a note; with `other` sometimes the second nearest, so repeated notes are not twins."""
    q = sorted(bank(kind)[layer], key=lambda t: abs(t[0] - m))
    root, x = q[1] if r is not None and other and abs(q[1][0] - m) < 5.2 and r.random() < other else q[0]
    return shifted(x, m - root, n)


if __name__ == '__main__':
    fetch(sys.argv[1:] or None)
    for k in sys.argv[1:] or SETS:
        for layer, l in bank(k).items():
            print(k, layer, ' '.join(f'{m:.2f}({len(x) / SR:.1f}s)' for m, x in l))
