"""Generates every tiling surface texture (colour / normal / roughness) procedurally. No third-party images.
Run (parts are independent, run them in parallel): ... python tools/images/textures.py surfaces | p1 | p2 p3 | p4 p5 p6 | p7 p8
"""
import os, sys
import cv2
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'public', 'textures'); os.makedirs(OUT, exist_ok=True)

PART = sys.argv[1:] or ['surfaces'] + ['p%d' % i for i in range(1, 9)]

def spectral(h, w, beta, seed, sx=1.0, sy=1.0, lo=0.0, hi=1e9):
    """Tileable noise: random phases with a power-law spectrum, optionally stretched and band-limited."""
    r = np.random.default_rng(seed)
    fy = np.fft.fftfreq(h)[:, None] * h; fx = np.fft.fftfreq(w)[None, :] * w
    f = np.sqrt((fx * sx) ** 2 + (fy * sy) ** 2); f[0, 0] = 1
    amp = f ** (-beta); amp[(f < lo) | (f > hi)] = 0; amp[0, 0] = 0
    n = np.fft.ifft2(np.fft.fft2(r.normal(size=(h, w))) * amp).real
    return (n / (n.std() + 1e-9)).astype(np.float32)

def normal(h, s):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * s; dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * s
    n = np.stack([-dx, dy, np.ones_like(h)], 2); n /= np.linalg.norm(n, axis=2, keepdims=True)
    return ((n * 0.5 + 0.5) * 255).astype(np.uint8)

def mix(a, b, t): return np.asarray(a, np.float32) * (1 - t[..., None]) + np.asarray(b, np.float32) * t[..., None]
def c8(x): return np.clip(x, 0, 255).astype(np.uint8)
def save(n, a, q=88):
    if not (n.startswith('art_') or 'surfaces' in PART): return
    im = Image.fromarray(a)
    if not n.endswith('_n'): return im.save(os.path.join(OUT, n + '.webp'), 'WEBP', quality=q, method=6)
    # A normal map loses its truth to the coarse colour channels of WebP, hardly to the quality setting: with sharp conversion 65 is
    # as true to the original as 85 was without, at three quarters of the size. The copy for phones is made from the original too.
    sharp = {} if n == 'bark_n' else dict(quality=65, use_sharp_yuv=True)
    im.save(os.path.join(OUT, n + '.webp'), 'WEBP', **{'quality': q, 'method': 6, **sharp})
    im.resize((im.width // 2, im.height // 2), Image.LANCZOS).save(os.path.join(ROOT, 'public', 'm', 'textures', n + '.webp'), 'WEBP', quality=65, method=6, use_sharp_yuv=True)
def smooth(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

def wood(name, w, h, planks, along, base, dark, light, seed, gap=2.0, stagger=False, contrast=1.0, rough=(0.42, 0.7)):
    """Planks run along +x. `along` = boards per tile length when staggered."""
    r = np.random.default_rng(seed)
    col = np.zeros((h, w, 3), np.float32); hgt = np.zeros((h, w), np.float32); rg = np.zeros((h, w), np.float32)
    ph = h // planks
    grain = spectral(h, w, 1.15, seed + 1, sx=26, sy=1)
    fine = spectral(h, w, 0.6, seed + 2, sx=40, sy=1)
    warp = spectral(h, w, 2.0, seed + 3, sx=5, sy=2)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    for p in range(planks):
        y0 = p * ph; ys = slice(y0, y0 + ph)
        cuts = [0]
        if stagger:
            L = w // along; off = r.integers(0, L)
            cuts = sorted(((off + k * L + r.integers(-L // 8, L // 8)) % w) for k in range(along))
        ids = np.zeros(w, int)
        for k, c in enumerate(cuts): ids[c:] = k
        ids[:cuts[0]] = len(cuts) - 1
        for k in range(len(cuts)):
            m = ids == k
            tone = r.uniform(-1, 1); sh = r.integers(0, w); sv = r.integers(0, h)
            g = np.roll(np.roll(grain, sh, 1), sv, 0)[ys][:, m]; f = np.roll(np.roll(fine, sh, 1), sv, 0)[ys][:, m]; wv = np.roll(np.roll(warp, sh, 1), sv, 0)[ys][:, m]
            v = (yy[ys][:, m] - y0) / ph
            rings = np.sin((v * r.uniform(5, 11) + wv * 0.55 + r.uniform(0, 6)) * 6.283)
            t = np.clip(0.5 + (0.17 * g + 0.10 * rings + 0.07 * f) * contrast, 0, 1)
            c = mix(dark, light, t) * 0.62 + np.asarray(base, np.float32) * 0.38
            col[ys][:, m] = c * (1 + 0.085 * tone * contrast) + np.array([4, 0, -4]) * r.uniform(-1, 1)
            hgt[ys][:, m] = 0.10 * g + 0.06 * f
            rg[ys][:, m] = 0.5 + 0.12 * g + 0.1 * tone
        d = np.minimum(np.arange(ph), ph - 1 - np.arange(ph)).astype(np.float32)
        e = 1 - smooth(0, gap * 1.8, d)
        hgt[ys] -= (e * 3.2)[:, None]; col[ys] *= (1 - 0.62 * e)[:, None, None]
        if stagger:
            for c in cuts:
                dx = np.abs((np.arange(w) - c + w // 2) % w - w // 2).astype(np.float32); ee = 1 - smooth(0, gap * 1.6, dx)
                hgt[ys] -= ee[None] * 2.6; col[ys] *= (1 - 0.55 * ee)[None, :, None]
    save(name + '_c', c8(col)); save(name + '_n', normal(hgt, 1.0), 85)
    lo, hi = rough; save(name + '_r', c8(np.clip(lo + (hi - lo) * np.clip(rg, 0, 1), 0, 1) * 255), 80)

def voronoi(w, h, n, seed, jitter=0.85, aspect=1.0):
    r = np.random.default_rng(seed); g = int(round(np.sqrt(n)))
    px, py = np.meshgrid(np.arange(g), np.arange(g)); px = (px + 0.5 * (py % 2) + r.uniform(-.5, .5, px.shape) * jitter) / g * w; py = (py + 0.5 + r.uniform(-.5, .5, py.shape) * jitter) / g * h
    P = np.stack([px.ravel() % w, py.ravel()], 1); T = np.concatenate([P + [i * w, j * h] for i in (-1, 0, 1) for j in (-1, 0, 1)]); ids = np.tile(np.arange(len(P)), 9)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); wx = spectral(h, w, 1.7, seed + 5, lo=3) * 5; wy = spectral(h, w, 1.7, seed + 6, lo=3) * 5
    f1 = np.full((h, w), 1e9, np.float32); f2 = f1.copy(); idx = np.zeros((h, w), int)
    for k, (x, y) in enumerate(T):
        d = np.sqrt((xx + wx - x) ** 2 + ((yy + wy - y) * aspect) ** 2); m = d < f1
        f2 = np.where(m, f1, np.minimum(f2, d)); idx = np.where(m, ids[k], idx); f1 = np.where(m, d, f1)
    return f1, f2, idx, len(P)

if 'surfaces' not in PART: wood = voronoi_skip = lambda *a, **k: None
# --- museum -------------------------------------------------------------------------------------------
N = 1024
# matte burgundy wall paint: roller stipple, faint trowel sweeps
a = spectral(N, N, 0.9, 1, lo=18); b = spectral(N, N, 1.6, 2, lo=2, hi=40); s = spectral(N, N, 1.0, 3, sx=1, sy=5, lo=4)
save('wall_c', c8(mix((146, 42, 40), (164, 52, 48), np.clip(0.5 + 0.10 * a + 0.16 * b + 0.08 * s, 0, 1))))
save('wall_n', normal(a * 0.30 + spectral(N, N, 0.35, 4, lo=60) * 0.22 + s * 0.12, 0.8), 85)
wood('oakfloor', 2048, 1024, 8, 3, (178, 128, 82), (136, 90, 52), (204, 156, 106), 21, gap=1.4, stagger=True, contrast=0.9, rough=(0.30, 0.52))
wood('oak', 1024, 512, 1, 1, (150, 96, 50), (112, 66, 30), (178, 120, 68), 31, gap=0.01, contrast=1.0, rough=(0.36, 0.58))
# --- cabin and village ---------------------------------------------------------------------------------
wood('plank', 1024, 1024, 6, 2, (134, 84, 48), (88, 50, 26), (172, 112, 66), 41, gap=3.4, contrast=1.25, rough=(0.55, 0.82))
wood('redplank', 1024, 1024, 5, 1, (110, 26, 26), (70, 12, 14), (142, 40, 38), 51, gap=3.2, contrast=0.9, rough=(0.5, 0.78))
wood('beam', 1024, 512, 1, 1, (112, 66, 36), (66, 34, 17), (146, 90, 52), 61, gap=0.01, contrast=1.35, rough=(0.5, 0.8))
# bark: vertical furrows (v axis)
k = spectral(N, 512, 1.0, 71, sx=1, sy=7, lo=6); k2 = spectral(N, 512, 0.7, 72, sx=1, sy=4, lo=20); fur = np.abs(k);
save('bark_c', c8(mix((52, 34, 26), (122, 86, 64), np.clip(fur * 0.55 + 0.12 * k2 + 0.15, 0, 1)))); save('bark_n', normal(np.clip(fur, 0, 1.4) * 2.4 + k2 * 0.3, 1.0), 85)
# flagstone path: irregular slabs with snow in the joints
f1, f2, idx, cnt = voronoi(N, N, 49, 81); r = np.random.default_rng(82); tone = r.uniform(-1, 1, cnt)[idx].astype(np.float32); hue = r.uniform(-1, 1, cnt)[idx].astype(np.float32)
edge = f2 - f1; stone = smooth(5, 15, edge); n1 = spectral(N, N, 1.2, 83, lo=6); n2 = spectral(N, N, 0.5, 84, lo=40)
sc = mix((92, 88, 96), (142, 132, 132), np.clip(0.5 + 0.18 * n1 + 0.22 * tone, 0, 1)) + hue[..., None] * np.array([7, 1, -6]); snow = np.array([206, 214, 236], np.float32)
cv = np.clip(1 - stone + np.clip(n1 - 1.5, 0, 1) * 0.5 * (1 - smooth(18, 40, edge)), 0, 1); save('flag_c', c8(sc * (1 - cv[..., None]) + snow * cv[..., None]))
save('flag_n', normal(stone * 5 + n1 * 0.35 * stone + n2 * 0.22 + tone * 0.8 * stone, 0.7), 85); save('flag_r', c8((0.62 + 0.10 * n2 * 0.4 - 0.10 * stone) * 255), 80)
# masonry
f1, f2, idx, cnt = voronoi(N, N, 81, 91, 0.6, 1.5); tone = np.random.default_rng(92).uniform(-1, 1, cnt)[idx].astype(np.float32); st = smooth(3, 13, f2 - f1)
sc = mix((104, 96, 92), (160, 148, 138), np.clip(0.5 + 0.16 * n1 + 0.28 * tone, 0, 1)); save('stone_c', c8(mix((74, 68, 68), (0, 0, 0), np.zeros((N, N))) * (1 - st[..., None]) + sc * st[..., None])); save('stone_n', normal(st * 6 + n1 * 0.5 + n2 * 0.25, 0.8), 85)
# warm plaster for the church
p1 = spectral(N, N, 1.4, 101, lo=3); p2 = spectral(N, N, 0.6, 102, lo=30); save('plaster_c', c8(mix((188, 164, 132), (226, 204, 170), np.clip(0.5 + 0.2 * p1 + 0.08 * p2, 0, 1)))); save('plaster_n', normal(p1 * 0.5 + p2 * 0.35, 0.8), 85)
# snow: soft drifts, fine crystals; alpha-free height in the blue-independent roughness map (sparkle seeds)
s1 = spectral(N, N, 1.9, 111, lo=2, hi=60); s2 = spectral(N, N, 0.4, 112, lo=80); save('snow_n', normal(s1 * 1.5 + s2 * 0.32, 0.75), 88)
# knitted cushion
yy, xx = np.mgrid[0:512, 0:512].astype(np.float32); u = xx / 512 * 24; v = yy / 512 * 24; col_ = u % 1; vv = (v + np.abs(col_ - 0.5) * 0.9) % 1
kn = np.clip(np.sin(vv * np.pi), 0, 1) ** 0.7 * (0.35 + 0.65 * np.clip(np.sin(np.clip(np.abs(col_ - 0.5) * 2, 0, 1) * np.pi), 0, 1) ** 0.6); ff = spectral(512, 512, 0.5, 121, lo=40)
save('knit_c', c8(mix((92, 8, 14), (190, 30, 36), np.clip(kn + 0.07 * ff, 0, 1)))); save('knit_n', normal((kn * 6 + ff * 0.25).astype(np.float32), 0.8), 85)
# ice: cracks and frost
i1 = spectral(N, N, 1.5, 131, lo=2); cr = np.zeros((N, N), np.float32); r = np.random.default_rng(132)
for _ in range(46):
    x, y = r.uniform(0, N, 2); a_ = r.uniform(0, 6.28); th = r.choice([1, 1, 2])
    for _ in range(r.integers(6, 22)):
        a_ += r.normal(0, 0.35); nx, ny = x + np.cos(a_) * 34, y + np.sin(a_) * 34
        for ox in (-N, 0, N):
            for oy in (-N, 0, N): cv2.line(cr, (int(x + ox), int(y + oy)), (int(nx + ox), int(ny + oy)), 1.0, int(th), cv2.LINE_AA)
        x, y = nx % N, ny % N
soft = cv2.GaussianBlur(np.tile(cr, (3, 3)), (0, 0), 6)[N:2 * N, N:2 * N]; fr = np.clip(0.18 * i1 + 0.1, 0, 1)
save('ice_c', c8(np.stack([cr * 0.75 * 255, np.clip(soft * 2.2, 0, 1) * 255, fr * 255], 2)))  # r cracks, g halo, b frost
save('ice_n', normal(i1 * 0.5 - cr * 1.2, 0.8), 85)

# ---------------------------------------------------------------- original oil paintings for the other frames
def fbm1(w, seed, oct_=6, base=3):
    r = np.random.default_rng(seed); x = np.linspace(0, 1, w); y = np.zeros(w)
    for o in range(oct_): f = base * 2 ** o; k = r.uniform(-1, 1, int(f) + 3); y += np.interp(x * f, np.arange(len(k)), k) / 2 ** o
    return y / 1.6

def paint(img, seed, sizes=(26, 13, 7, 4), dens=1.0):
    """Stroke-based rendering: coarse-to-fine bristled strokes following the image gradient."""
    h, w = img.shape[:2]; r = np.random.default_rng(seed); src = img.astype(np.float32); cv_ = np.full_like(src, (92, 66, 44)); hg = np.zeros((h, w), np.float32)
    for s in sizes:
        ref = cv2.GaussianBlur(src, (0, 0), s * 0.55); g = cv2.cvtColor(ref.astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32); g = cv2.GaussianBlur(g, (0, 0), s * 0.8)
        gx = cv2.Sobel(g, cv2.CV_32F, 1, 0); gy = cv2.Sobel(g, cv2.CV_32F, 0, 1); n = int(w * h / (s * s) * 1.6 * dens)
        xs = r.integers(0, w, n); ys = r.integers(0, h, n)
        if s != sizes[0]:
            err = np.abs(cv_[ys, xs] - ref[ys, xs]).sum(1); keep = err > r.uniform(6, 34, n); xs, ys = xs[keep], ys[keep]
        for x, y in zip(xs, ys):
            m = np.hypot(gx[y, x], gy[y, x]); a_ = np.arctan2(gx[y, x], -gy[y, x]) if m > 4 else r.normal(0, 0.5)
            L = s * r.uniform(1.6, 3.6); dx, dy = np.cos(a_) * L / 2, np.sin(a_) * L / 2; c = ref[y, x] + r.normal(0, 5) + r.normal(0, 2.4, 3)
            p, q = (int(x - dx), int(y - dy)), (int(x + dx), int(y + dy)); t = max(1, int(s * r.uniform(0.5, 1.0)))
            cv2.line(cv_, p, q, tuple(float(v) for v in c), t, cv2.LINE_AA)
            nx, ny = -np.sin(a_) * t * 0.33, np.cos(a_) * t * 0.33
            cv2.line(hg, (int(p[0] + nx), int(p[1] + ny)), (int(q[0] + nx), int(q[1] + ny)), float(r.uniform(.3, 1)), max(1, t // 3), cv2.LINE_AA); cv2.line(hg, (int(p[0] - nx), int(p[1] - ny)), (int(q[0] - nx), int(q[1] - ny)), 0.0, max(1, t // 3), cv2.LINE_AA)
    hg = cv2.GaussianBlur(hg, (0, 0), 0.7); lit = (hg - np.roll(np.roll(hg, 1, 0), 1, 1))
    out = cv_ + lit[..., None] * 26; yy, xx = np.mgrid[0:h, 0:w]; vig = 1 - 0.30 * (((xx / w - .5) * 2) ** 2 + ((yy / h - .5) * 2) ** 2) / 2
    out = out * vig[..., None] * np.array([1.02, 0.97, 0.86]); return c8(out)

def tree(im, x, y, s, r, cols, shade):
    cv2.line(im, (int(x), int(y)), (int(x + r.normal(0, s * .06)), int(y - s * .75)), shade, max(2, int(s * .07)), cv2.LINE_AA)
    for k in range(3): cv2.line(im, (int(x), int(y - s * .45)), (int(x + r.uniform(-.4, .4) * s), int(y - s * r.uniform(.7, 1))), shade, max(1, int(s * .03)), cv2.LINE_AA)
    for k in range(int(170)):
        a_ = r.uniform(0, 6.28); d = np.sqrt(r.uniform(0, 1)); cx = x + np.cos(a_) * d * s * .52; cy = y - s * .92 + np.sin(a_) * d * s * .40; l = np.clip((-np.sin(a_) * d + np.cos(a_) * d * -.5) * .5 + .5 + r.normal(0, .16), 0, 1)
        c = np.array(cols[0]) * (1 - l) + np.array(cols[1]) * l; cv2.circle(im, (int(cx), int(cy)), max(2, int(s * r.uniform(.03, .085))), tuple(float(v) for v in c), -1, cv2.LINE_AA)

def landscape(w, h, seed, sky, hills, ground, kind, foliage=((28, 34, 20), (120, 124, 58)), sun=None, hor=0.52):
    r = np.random.default_rng(seed); yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); v = yy / h; H = int(h * hor)
    t = np.clip(v / hor, 0, 1); im = mix(sky[0], sky[1], smooth(0, .75, t)); im = im * (1 - smooth(.6, 1, t)[..., None]) + np.array(sky[2], np.float32) * smooth(.6, 1, t)[..., None]
    c1 = cv2.resize(spectral(512, 512, 1.65, seed + 1, sx=1, sy=2.6, lo=1.5), (w, h), interpolation=cv2.INTER_CUBIC); cl = smooth(.15, 1.5, c1) * (1 - smooth(.8, 1.0, t)); lit = smooth(-.6, .8, c1 - np.roll(c1, -int(h * .03), 0))
    im = im * (1 - .85 * cl[..., None]) + mix(sky[3], sky[4], lit) * .85 * cl[..., None]
    if sun: d = np.hypot(xx - sun[0] * w, (yy - sun[1] * h) * 1.1) / h; im += np.exp(-d * d * 26)[..., None] * np.array(sun[2]) + np.exp(-d * 5)[..., None] * np.array(sun[2]) * .35; im[d < sun[3]] = sun[4]
    for k, c in enumerate(hills):
        q = (k + 1) / len(hills); ln = H - h * (.17 - .13 * q) - fbm1(w, seed + 20 + k, 7, 2 + k) * h * (.10 - .05 * q); m = (yy > ln[None]) & (yy < H + 2); im[m] = (np.array(c) + 9 * c1[..., None] * np.array([1, 1, .8]))[m]
    if kind in ('lake', 'sea', 'river'):
        ref = im[:H][::-1]; ref = cv2.resize(ref, (w, h - H)); rip = (np.sin(np.arange(h - H) ** .82 * 1.9)[:, None] * np.linspace(1, 9, h - H)[:, None] + c1[H:] * 3).astype(np.float32); mx = np.clip(xx[:h - H] + rip, 0, w - 1); my = yy[:h - H]
        ref = cv2.remap(ref.astype(np.float32), mx, my, cv2.INTER_LINEAR); im[H:] = ref * .72 + np.array(ground[0], np.float32) * .28
        if kind != 'sea':
            bank = H + (h - H) * (.58 + .30 * fbm1(w, seed + 40, 5, 2)) - (np.linspace(-1, 1, w) ** 2) * h * .13; m = yy > bank[None]; g = mix(ground[1], ground[2], np.clip(.5 + .25 * cv2.resize(spectral(512, 512, .9, seed + 3, lo=4), (w, h)) - (v - .8) * .8, 0, 1)); im[m] = g[m]
        else:
            for k in range(26):
                y = H + (h - H) * r.uniform(.12, 1) ; L = w * r.uniform(.05, .3) * (y - H) / (h - H); x = r.uniform(0, w); cv2.line(im, (int(x), int(y)), (int(x + L), int(y + r.normal(0, 3))), (226, 222, 208), int(1 + 4 * (y - H) / (h - H)), cv2.LINE_AA)
    else:
        g = mix(ground[0], ground[1], smooth(0, 1, (v - hor) / (1 - hor))); nn = cv2.resize(spectral(512, 512, .9, seed + 3, sx=1, sy=2.2, lo=4), (w, h)); g = g + nn[..., None] * np.array([13, 12, 7]); im[H:] = g[H:]
        x = np.linspace(0, 1, h - H); pc = w * (.52 + .12 * np.sin(x * 5 + seed)); pw = w * (.012 + .13 * x ** 1.4)
        for i in range(h - H): im[H + i, int(max(0, pc[i] - pw[i])):int(min(w, pc[i] + pw[i]))] = np.array(ground[2]) + r.normal(0, 4)
    n = {'lake': 7, 'river': 8, 'sea': 0, 'field': 9, 'forest': 26}[kind]; im = im.copy(order='C').astype(np.float32)
    for q in np.sort(r.uniform(0, 1, n)):
        side = r.choice([-1, 1]); x = w * (.5 + side * r.uniform(.16 + .1 * q, .52)); y = H + (h - H) * (.02 + .62 * q); s = h * (.10 + .55 * q); f = 1 - .5 * (1 - q); tree(im, x, y, s, r, (np.array(foliage[0]) * f + np.array(sky[2]) * (1 - f) * .6, np.array(foliage[1]) * f + np.array(sky[2]) * (1 - f) * .6), (44, 30, 20))
    if kind == 'sea':
        for (sx, sy, ss) in ((.62, .0, .30), (.24, -.0, .13)):
            bx, by, q = sx * w, H + h * .03 + ss * h * .12, ss * h; cv2.fillPoly(im, [np.int32([[bx - q * .55, by - q * .12], [bx + q * .6, by - q * .16], [bx + q * .42, by + q * .08], [bx - q * .42, by + q * .08]])], (54, 34, 24), cv2.LINE_AA)
            for mx_, mh in ((-.22, .95), (.16, 1.12)):
                cv2.line(im, (int(bx + mx_ * q), int(by)), (int(bx + mx_ * q), int(by - mh * q)), (44, 30, 22), max(1, int(q * .02)));
                for lv in range(3): yb = by - mh * q * (.22 + lv * .25); ww = q * (.23 - lv * .05); cv2.fillPoly(im, [np.int32([[bx + mx_ * q - ww, yb], [bx + mx_ * q + ww, yb], [bx + mx_ * q + ww * .72, yb - mh * q * .22], [bx + mx_ * q - ww * .72, yb - mh * q * .22]])], (214 - lv * 8, 196 - lv * 6, 160), cv2.LINE_AA)
    return np.clip(im, 0, 255)

def stilllife(w, h, seed):
    r = np.random.default_rng(seed); yy, xx = np.mgrid[0:h, 0:w].astype(np.float32); im = mix((30, 24, 20), (92, 68, 46), np.clip(1.1 - np.hypot(xx / w - .3, yy / h - .3) * 1.4, 0, 1)); T = int(h * .68); im[T:] = mix((112, 72, 42), (56, 34, 20), np.clip((yy[T:] - T) / (h - T) + xx[T:] / w * .3, 0, 1))
    def ball(x, y, q, c, hl=1.0):
        d = np.hypot(xx - x, yy - y) / q; m = d < 1; nz = np.sqrt(np.clip(1 - d * d, 0, 1)); l = np.clip(-(xx - x) / q * .55 - (yy - y) / q * .55 + nz * .6, 0.04, 1.2); sh = np.exp(-(((xx - x - q * .7) / (q * 1.5)) ** 2 + ((yy - y - q * .9) / (q * .35)) ** 2));
        if True: im[:] = im * (1 - .55 * (sh * (~m))[..., None])
        im[m] = (np.array(c) * l[..., None] + 120 * hl * np.clip(l - .98, 0, 1)[..., None] * 3)[m]
    jug = np.array([[.60, .72], [.565, .55], [.60, .40], [.635, .34], [.625, .25], [.735, .25], [.725, .34], [.76, .40], [.80, .55], [.76, .72]]) * [w, h]; M = np.zeros((h, w), np.uint8); cv2.fillPoly(M, [np.int32(jug)], 255); M = cv2.GaussianBlur(M, (0, 0), 3)[..., None] / 255.; u = (xx / w - .565) / .235; jl = np.clip(1.05 - np.abs(u - .28) * 1.35, .10, 1.1); im[:] = im * (1 - M) + (np.array([120, 142, 150]) * jl[..., None]) * M
    for x, y, q, c in ((.20, .66, .085, (208, 120, 34)), (.33, .68, .09, (214, 128, 40)), (.265, .58, .08, (222, 138, 46)), (.46, .72, .07, (150, 40, 30)), (.86, .72, .075, (164, 48, 32)), (.40, .74, .05, (118, 130, 50))): ball(x * w, y * h, q * h * 1.25, c)
    return np.clip(im, 0, 255)

D = ((74, 104, 140), (150, 170, 178), (226, 206, 160), (164, 160, 158), (246, 232, 206))      # clear day
G = ((60, 74, 104), (170, 140, 120), (246, 194, 116), (150, 104, 92), (252, 214, 158))        # golden evening
M = ((22, 32, 54), (52, 72, 96), (118, 130, 136), (44, 54, 74), (166, 172, 170))              # moonlight
R = ((104, 114, 126), (160, 164, 164), (204, 198, 184), (120, 124, 130), (214, 210, 200))     # overcast
W_ = [('p1', lambda: landscape(1536, 960, 5, G, ((128, 122, 140), (104, 100, 104), (76, 78, 62)), ((90, 84, 76), (48, 50, 26), (120, 108, 58)), 'lake', sun=(.40, .36, (120, 84, 36), .022, (255, 240, 200)))),
      ('p2', lambda: landscape(1024, 700, 14, D, ((132, 146, 158), (96, 110, 92)), ((132, 128, 66), (74, 78, 34), (190, 164, 118)), 'field')),
      ('p3', lambda: landscape(1024, 680, 23, M, ((58, 70, 88),), ((26, 40, 54), (0, 0, 0), (0, 0, 0)), 'sea', sun=(.66, .22, (90, 96, 90), .034, (246, 242, 220)), hor=.6)),
      ('p4', lambda: landscape(700, 920, 32, D, ((116, 128, 118),), ((94, 96, 44), (46, 46, 22), (164, 136, 92)), 'forest', hor=.44)),
      ('p5', lambda: landscape(1024, 760, 41, R, ((146, 152, 160), (112, 116, 118)), ((120, 128, 132), (150, 148, 146), (226, 226, 222)), 'river', foliage=((62, 52, 44), (158, 140, 116)))),
      ('p6', lambda: stilllife(900, 760, 50)),
      ('p7', lambda: landscape(900, 700, 63, G, ((140, 116, 116), (98, 82, 70)), ((178, 140, 62), (112, 80, 34), (206, 168, 108)), 'field', foliage=((52, 38, 20), (180, 120, 44)))),
      ('p8', lambda: landscape(760, 760, 77, D, ((126, 142, 162),), ((74, 98, 104), (0, 0, 0), (0, 0, 0)), 'sea', hor=.56))]
for n, f in W_:
    if n in PART: save('art_' + n, paint(f(), 200 + ord(n[1])), 86)

print({f: os.path.getsize(os.path.join(OUT, f)) for f in sorted(os.listdir(OUT))})
imgs = [Image.open(os.path.join(OUT, f)).convert('RGB') for f in sorted(os.listdir(OUT)) if f.endswith('.webp') and not f.startswith('card')]
S = Image.new('RGB', (8 * 300, ((len(imgs) + 7) // 8) * 230))
for i, m in enumerate(imgs): m.thumbnail((296, 226)); S.paste(m, ((i % 8) * 300, (i // 8) * 230))
S.save(os.path.join(os.environ.get('PROOF_DIR', ROOT), 'tex-proof.png'))
