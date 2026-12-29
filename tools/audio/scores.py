"""The carols as written: melodies, basses and chords. All tunes are in the public domain.

Joy to the World       tune ANTIOCH, Lowell Mason 1839 (after Handel)
Jingle Bells           James Lord Pierpont 1857
Silent Night           Franz Xaver Gruber 1818
Deck the Halls         Welsh, 16th century (Nos Galan)

A bar is written as `note:beats ...`; `~` is a rest. Bars are separated by `|` and checked against the metre.
"""
import re

NAMES = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def midi(n):
    m = re.fullmatch(r'([A-G])([#b]?)(-?\d)', n)
    return NAMES[m[1]] + {'#': 1, 'b': -1, '': 0}[m[2]] + 12 * (int(m[3]) + 1)


def bars(text, beats):
    """[(start beat, length, midi or None, bar number)]"""
    out, t = [], 0.0
    for i, bar in enumerate(b for b in text.split('|') if b.strip()):
        s = 0.0
        for tok in bar.split():
            n, d = tok.split(':')
            out.append((t + s, float(d), None if n == '~' else midi(n), i))
            s += float(d)
        assert abs(s - beats) < 1e-6, f'bar {i + 1} has {s} beats: {bar}'
        t += beats
    return out


# ---------------------------------------------------------------- Joy to the World, D major, 2/4
JOY = """
D5:1 C#5:.75 B4:.25 | A4:1.5 G4:.5 | F#4:1 E4:1 | D4:1.5 A4:.5 |
B4:1.5 B4:.5 | C#5:1.5 C#5:.5 | D5:1.5 D5:.5 |
D5:.5 C#5:.5 B4:.5 A4:.5 | A4:.75 G4:.25 F#4:.5 D5:.5 |
D5:.5 C#5:.5 B4:.5 A4:.5 | A4:.75 G4:.25 F#4:.5 F#4:.5 |
F#4:.5 F#4:.5 F#4:.5 F#4:.25 G4:.25 | A4:1.5 G4:.25 F#4:.25 |
E4:.5 E4:.5 E4:.5 E4:.25 F#4:.25 | G4:1.5 F#4:.25 E4:.25 |
D4:.5 D5:1 B4:.5 | A4:.75 G4:.25 F#4:.5 G4:.5 | F#4:1 E4:1 | D4:2 |
"""
# (beat in bar, bass, chord) for every bar; the chord is voiced around middle C
JOY_1 = [
    [(0, 'D3', 'D')], [(0, 'F#2', 'D'), (1, 'G2', 'G')], [(0, 'A2', 'D'), (1, 'A2', 'A7')], [(0, 'D2', 'D'), (1, 'F#2', 'D')],
    [(0, 'G2', 'G'), (1, 'B2', 'G')], [(0, 'A2', 'A7'), (1, 'C#3', 'A7')], [(0, 'D3', 'D'), (1, 'A2', 'D')],
    [(0, 'D3', 'D'), (1, 'F#2', 'D')], [(0, 'G2', 'G'), (1, 'D2', 'D')], [(0, 'B2', 'Bm'), (1, 'F#2', 'F#m')], [(0, 'A2', 'A7'), (1, 'D2', 'D')],
    [(0, 'D2', 'D'), (1, 'A2', 'D')], [(0, 'F#2', 'D'), (1, 'D2', 'D')], [(0, 'E2', 'Em7'), (1, 'A2', 'A7')], [(0, 'A2', 'A7'), (1, 'C#3', 'A7')],
    [(0, 'D3', 'D'), (1, 'G2', 'G')], [(0, 'A2', 'D'), (1, 'E2', 'Em7')], [(0, 'A2', 'D'), (1, 'A2', 'A7')], [(0, 'D2', 'D')],
]
JOY_2 = [
    [(0, 'D3', 'D'), (1, 'C#3', 'A7')], [(0, 'B2', 'Bm'), (1, 'G2', 'G')], [(0, 'F#2', 'D'), (1, 'A2', 'A7')], [(0, 'D2', 'D'), (1, 'F#2', 'D')],
    [(0, 'G2', 'G'), (1, 'E2', 'Em7')], [(0, 'A2', 'A7'), (1, 'C#3', 'A7')], [(0, 'B2', 'Bm'), (1, 'F#2', 'D')],
    [(0, 'D3', 'D'), (1, 'F#2', 'D')], [(0, 'G2', 'G'), (1, 'D2', 'D')], [(0, 'B2', 'Bm'), (1, 'F#2', 'F#m')], [(0, 'A2', 'A7'), (1, 'D2', 'D')],
    [(0, 'D2', 'D'), (1, 'A2', 'D')], [(0, 'F#2', 'D'), (1, 'D2', 'D')], [(0, 'E2', 'Em7'), (1, 'A2', 'A7')], [(0, 'C#3', 'A7'), (1, 'A2', 'A7')],
    [(0, 'D3', 'D'), (1, 'G2', 'G')], [(0, 'F#2', 'D'), (1, 'E2', 'Em7')], [(0, 'A2', 'D'), (1, 'A2', 'A7')], [(0, 'D2', 'D')],
]

# ---------------------------------------------------------------- Jingle Bells (chorus), G major, 4/4
JINGLE = """
B4:1 B4:1 B4:2 | B4:1 B4:1 B4:2 | B4:1 D5:1 G4:1.5 A4:.5 | B4:4 |
C5:1 C5:1 C5:1.5 C5:.5 | C5:1 B4:1 B4:1 B4:.5 B4:.5 | B4:1 A4:1 A4:1 B4:1 | A4:2 D5:2 |
B4:1 B4:1 B4:2 | B4:1 B4:1 B4:2 | B4:1 D5:1 G4:1.5 A4:.5 | B4:4 |
C5:1 C5:1 C5:1.5 C5:.5 | C5:1 B4:1 B4:1 B4:.5 B4:.5 | D5:1 D5:1 C5:1 A4:1 | G4:4 |
"""
JINGLE_CH = [
    [(0, 'G2', 'G')], [(0, 'G2', 'G'), (2, 'D3', 'G')], [(0, 'G2', 'G'), (2, 'E3', 'Em')], [(0, 'G2', 'G'), (2, 'F2', 'G7')],
    [(0, 'C3', 'C')], [(0, 'G2', 'G'), (2, 'E3', 'Em')], [(0, 'A2', 'A7')], [(0, 'D3', 'D7'), (2, 'F#2', 'D7')],
    [(0, 'G2', 'G')], [(0, 'G2', 'G'), (2, 'D3', 'G')], [(0, 'G2', 'G'), (2, 'E3', 'Em')], [(0, 'G2', 'G'), (2, 'F2', 'G7')],
    [(0, 'C3', 'C')], [(0, 'B2', 'G'), (2, 'E3', 'Em')], [(0, 'D3', 'D7'), (2, 'D2', 'D7')], [(0, 'G2', 'G'), (2, 'G2', 'G')],
]

# ---------------------------------------------------------------- Silent Night, C major, 3/4
SILENT = """
G4:1.5 A4:.5 G4:1 | E4:3 | G4:1.5 A4:.5 G4:1 | E4:3 | D5:2 D5:1 | B4:3 | C5:2 C5:1 | G4:3 |
A4:2 A4:1 | C5:1.5 B4:.5 A4:1 | G4:1.5 A4:.5 G4:1 | E4:3 | A4:2 A4:1 | C5:1.5 B4:.5 A4:1 | G4:1.5 A4:.5 G4:1 | E4:3 |
D5:2 D5:1 | F5:1.5 D5:.5 B4:1 | C5:3 | E5:3 | C5:1.5 G4:.5 E4:1 | G4:1.5 F4:.5 D4:1 | C4:3 | C4:3 |
"""
SILENT_CH = [[(0, b, c)] for b, c in [
    ('C3', 'C'), ('C3', 'C'), ('C3', 'C'), ('E3', 'C'), ('G2', 'G7'), ('G2', 'G7'), ('C3', 'C'), ('E3', 'C'),
    ('F2', 'F'), ('F2', 'F'), ('C3', 'C'), ('C3', 'C'), ('F2', 'F'), ('F2', 'F'), ('C3', 'C'), ('C3', 'C'),
    ('G2', 'G7'), ('B2', 'G7'), ('C3', 'C'), ('A2', 'Am'), ('G2', 'C'), ('G2', 'G7'), ('C3', 'C'), ('C3', 'C')]]

# ---------------------------------------------------------------- Deck the Halls, F major, 4/4
DECK = """
C5:1.5 Bb4:.5 A4:1 G4:1 | F4:1 G4:1 A4:1 F4:1 | G4:.5 A4:.5 Bb4:.5 G4:.5 A4:1.5 G4:.5 | F4:1 E4:1 F4:2 |
C5:1.5 Bb4:.5 A4:1 G4:1 | F4:1 G4:1 A4:1 F4:1 | G4:.5 A4:.5 Bb4:.5 G4:.5 A4:1.5 G4:.5 | F4:1 E4:1 F4:2 |
G4:1.5 A4:.5 Bb4:1 G4:1 | A4:1.5 Bb4:.5 C5:1 G4:1 | A4:.5 B4:.5 C5:1 D5:.5 E5:.5 F5:1 | E5:1 D5:1 C5:2 |
C5:1.5 Bb4:.5 A4:1 G4:1 | F4:1 G4:1 A4:1 F4:1 | D5:.5 D5:.5 D5:.5 D5:.5 C5:1.5 Bb4:.5 | A4:1 G4:1 F4:2 |
"""
_A = [[(0, 'F2', 'F')], [(0, 'F2', 'F'), (2, 'A2', 'F')], [(0, 'C3', 'C7'), (2, 'F2', 'F')], [(0, 'C3', 'C7'), (2, 'F2', 'F')]]
DECK_CH = _A + _A + [
    [(0, 'C3', 'C7')], [(0, 'F2', 'F'), (2, 'C3', 'C')], [(0, 'F2', 'F'), (1, 'E3', 'C'), (2, 'G2', 'G7')], [(0, 'G2', 'C'), (1, 'G2', 'G7'), (2, 'C3', 'C')],
    [(0, 'F2', 'F')], [(0, 'F2', 'F'), (2, 'A2', 'F')], [(0, 'Bb2', 'Bb'), (2, 'C3', 'F')], [(0, 'C3', 'C7'), (2, 'F2', 'F')],
]

CHORDS = {
    'C': 'CEG', 'C7': 'C E G Bb', 'D': 'D F# A', 'D7': 'D F# A C', 'Dm7': 'D F A C', 'D7sus': 'D G A C', 'Em': 'E G B', 'Em7': 'E G B D', 'F': 'FAC', 'F#m': 'F# A C#',
    'G': 'GBD', 'G7': 'G B D F', 'A7': 'A C# E G', 'Am': 'ACE', 'Am7': 'A C E G', 'Bm': 'B D F#', 'Bb': 'Bb D F', 'Gm7': 'G Bb D F',
}


def tones(c):
    """Pitch classes of a chord symbol."""
    s = CHORDS[c]
    return [(NAMES[p[0]] + (p[1:] == '#') - (p[1:] == 'b')) % 12 for p in (s.split() if ' ' in s else list(s))]


def voice(c, centre, n=3, prev=None, skip=None):
    """n chord tones around `centre`, moving as little as possible from the previous voicing."""
    from itertools import combinations
    pcs = tones(c)
    pool = [m for m in range(centre - 9, centre + 10) if m % 12 in pcs]
    best, cost = None, 1e9
    for q in combinations(pool, n):
        have = {m % 12 for m in q}
        need = {pcs[1]} | ({pcs[3]} if len(pcs) > 3 else set())
        s = 14 * len(need - have) + 6 * (n - len(have)) + sum(4 for a, b in zip(q, q[1:]) if b - a < 3) + 0.25 * sum(abs(m - centre) for m in q)
        s += 1.6 * sum(abs(a - b) for a, b in zip(q, prev)) if prev and len(prev) == n else 0
        s += 3 if q[-1] - q[0] > 14 else 0
        if skip is not None and any(m % 12 == skip for m in q):
            s += 1.0
        if s < cost:
            best, cost = list(q), s
    return best


# The same tunes noted down independently (degrees of the scale, rhythm in units of the shortest note):
# used by `carols.py check` to catch slips of the pen above.
REFERENCE = {
    'JOY': ('D', 4, "8:4 7:3 6:1 5:6 4:2 3:4 2:4 1:6 5:2 6:6 6:2 7:6 7:2 8:6 8:2 8:2 7:2 6:2 5:2 5:3 4:1 3:2 8:2 8:2 7:2 6:2 5:2 5:3 4:1 3:2 "
                    "3:2 3:2 3:2 3:2 3:1 4:1 5:6 4:1 3:1 2:2 2:2 2:2 2:1 3:1 4:6 3:1 2:1 1:2 8:4 6:2 5:3 4:1 3:2 4:2 3:4 2:4 1:8"),
    'JINGLE': ('G', 2, "3:2 3:2 3:4 3:2 3:2 3:4 3:2 5:2 1:3 2:1 3:8 4:2 4:2 4:3 4:1 4:2 3:2 3:2 3:1 3:1 3:2 2:2 2:2 3:2 2:4 5:4 "
                       "3:2 3:2 3:4 3:2 3:2 3:4 3:2 5:2 1:3 2:1 3:8 4:2 4:2 4:3 4:1 4:2 3:2 3:2 3:1 3:1 5:2 5:2 4:2 2:2 1:8"),
    'SILENT': ('C', 2, "5:3 6:1 5:2 3:6 5:3 6:1 5:2 3:6 9:4 9:2 7:6 8:4 8:2 5:6 6:4 6:2 8:3 7:1 6:2 5:3 6:1 5:2 3:6 6:4 6:2 8:3 7:1 6:2 5:3 6:1 5:2 3:6 "
                       "9:4 9:2 11:3 9:1 7:2 8:6 10:6 8:3 5:1 3:2 5:3 4:1 2:2 1:6 1:6"),
    'DECK': ('F', 2, "5:3 4:1 3:2 2:2 1:2 2:2 3:2 1:2 2:1 3:1 4:1 2:1 3:3 2:1 1:2 0:2 1:4 5:3 4:1 3:2 2:2 1:2 2:2 3:2 1:2 2:1 3:1 4:1 2:1 3:3 2:1 1:2 0:2 1:4 "
                     "2:3 3:1 4:2 2:2 3:3 4:1 5:2 2:2 3:1 4+:1 5:2 6:1 7:1 8:2 7:2 6:2 5:4 5:3 4:1 3:2 2:2 1:2 2:2 3:2 1:2 6:1 6:1 6:1 6:1 5:3 4:1 3:2 2:2 1:4"),
}


def reference(name):
    """[(midi, beats)] of the second notation."""
    key, unit, text = REFERENCE[name]
    root = 60 + {'C': 0, 'D': 2, 'F': 5, 'G': 7}[key]
    major = [0, 2, 4, 5, 7, 9, 11]
    out = []
    for tok in text.split():
        d, n = tok.split(':')
        up = d.endswith('+')
        k = int(d.rstrip('+')) - 1
        out.append((root + 12 * (k // 7) + major[k % 7] + up, int(n) / unit))
    return out
