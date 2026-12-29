"""Needle sprite for conifers, frost mask, and clean-up of the baked museum lightmaps.
... python tools/images/sprites.py [dir with lm_*.npy]"""
import os, sys, json, math
import cv2
import numpy as np
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); OUT = os.path.join(ROOT, 'public', 'textures'); r = np.random.default_rng(3)
# fir branch: u runs from trunk (left) to tip (right)
S = 2; W, H = 512 * S, 256 * S; c = np.zeros((H, W, 4), np.float32); mid = H / 2
def ln(p, q, col, t):
    m = np.zeros((H, W), np.uint8); cv2.line(m, tuple(int(v * 8) for v in p), tuple(int(v * 8) for v in q), 255, t, cv2.LINE_AA, 3); a = (m / 255.)[..., None]; c[..., :3] = c[..., :3] * (1 - a) + np.array(col) * a; c[..., 3:] = np.maximum(c[..., 3:], a)
def spray(x0, y0, ang, L, dens, wid):
    n = int(L / dens)
    layers = []
    for i in range(n):
        t = i / n; x = x0 + math.cos(ang) * L * t; y = y0 + math.sin(ang) * L * t
        for s in (-1, 1): a = ang + s * math.radians(r.uniform(36, 62)) * (1 - .45 * t); l = wid * (1 - .55 * t) * r.uniform(.75, 1.15); g = r.uniform(0, 1); layers.append(((x, y), (x + math.cos(a) * l, y + math.sin(a) * l), (28 + 40 * g, 72 + 58 * g, 46 + 34 * g)))
    r.shuffle(layers)
    for p, q, col in layers: ln(p, q, col, 4)
    ln((x0, y0), (x0 + math.cos(ang) * L * .97, y0 + math.sin(ang) * L * .97), (72, 50, 36), 5)
for i in range(9):
    t = i / 9; x = W * (.03 + .80 * t)
    for s in (-1, 1): spray(x, mid, s * math.radians(50 - 14 * t), H * .54 * (1 - .52 * t), 8, 62 * (1 - .3 * t))
spray(4, mid, 0, W * .965, 7, 74)
im = np.clip(c, 0, 255); im[..., 3] *= 255; rgb = im[..., :3].astype(np.uint8); hole = (im[..., 3] < 20).astype(np.uint8); rgb = cv2.inpaint(rgb, cv2.erode(hole, None), 3, cv2.INPAINT_TELEA) if False else np.where(im[..., 3:] < 20, np.array([44, 92, 60], np.uint8), rgb)
Image.fromarray(np.dstack([rgb, im[..., 3].astype(np.uint8)]).astype(np.uint8)).resize((512, 256), Image.LANCZOS).save(os.path.join(OUT, 'sprig.webp'), 'WEBP', quality=92, exact=True)
# window frost: feathered fern crystals growing in from the edge (alpha in luminance)
N = 512; f = np.zeros((N, N), np.float32)
def fern(x, y, a, L, k):
    if L < 5: return
    q = (x + math.cos(a) * L, y + math.sin(a) * L); cv2.line(f, (int(x), int(y)), (int(q[0]), int(q[1])), float(.45 + .18 * k), 1, cv2.LINE_AA)
    if k:
        n = int(L / 7)
        for i in range(1, n): t = i / n; [fern(x + math.cos(a) * L * t, y + math.sin(a) * L * t, a + s * 1.05 + r.normal(0, .08), L * .42 * (1 - t) * r.uniform(.6, 1.2), k - 1) for s in (-1, 1)]
for _ in range(120): fern(r.uniform(0, N), r.uniform(0, N), r.uniform(0, 6.28), r.uniform(30, 90), 2)
f = np.clip(f + cv2.GaussianBlur(f, (0, 0), 5) * .8 + r.random((N, N)) ** 6 * .25, 0, 1); Image.fromarray((f * 255).astype(np.uint8)).save(os.path.join(OUT, 'frost.webp'), 'WEBP', quality=88)
# lightmaps: mask-aware blur removes the remaining bake noise without bleeding across charts
if len(sys.argv) > 1:
    for n, s in (('lm_front', 2.6), ('lm_room', 1.1)):
        a = np.load(os.path.join(sys.argv[1], n + '.npy')).astype(np.float32); m = (a.sum(2) > 24).astype(np.float32); b = cv2.GaussianBlur(a * m[..., None], (0, 0), s) / np.maximum(cv2.GaussianBlur(m, (0, 0), s), 1e-3)[..., None]; e = cv2.erode(m, None, iterations=2)[..., None]; o = np.where(m[..., None] > 0, b * e + (b * .6 + a * .4) * (1 - e), 0)
        for _ in range(6): d = cv2.dilate(o, np.ones((3, 3))); o = np.where(o.sum(2, keepdims=True) > 0, o, d)
        Image.fromarray(np.clip(o + .5, 0, 255).astype(np.uint8)).save(os.path.join(OUT, n + '.webp'), 'WEBP', quality=94, method=6); print(n, json.load(open(os.path.join(sys.argv[1], n + '.json'))))
