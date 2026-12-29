"""Derives every card texture from references/original.png. The originals are never modified.
Run: uv run --no-project --with opencv-python-headless --with numpy --with pillow python tools/images/card.py
"""
import json, os
import cv2
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
REF, OUT = os.path.join(ROOT, 'references'), os.path.join(ROOT, 'public')
TEX = os.path.join(OUT, 'textures')
os.makedirs(TEX, exist_ok=True); os.makedirs(os.path.join(OUT, 'og'), exist_ok=True)

orig = np.array(Image.open(os.path.join(REF, 'original.png')).convert('RGB'))
clean = np.array(Image.open(os.path.join(REF, 'original-clean.png')).convert('RGB'))
H, W = orig.shape[:2]
report = {'size': [W, H]}

# ---------------------------------------------------------------- text mask
def cream(img):
    f = img.astype(np.float32)
    return np.clip((np.minimum(f[..., 0], f[..., 1]) - 95) / 90, 0, 1)

mask = np.zeros((H, W), np.float32)
TITLE, LINES = (490, 150, 1200, 268), (580, 280, 1092, 418)
for x0, y0, x1, y1 in (TITLE, LINES):
    mask[y0:y1, x0:x1] = cream(orig)[y0:y1, x0:x1]
hard = cv2.dilate((mask > 0.03).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))

# Difference between the two originals outside the lettering (documentation of the check).
d = np.abs(orig.astype(int) - clean.astype(int)).max(axis=2)
box = np.zeros((H, W), bool); box[LINES[1]:LINES[3], LINES[0]:LINES[2]] = True
report['clean_vs_original_outside_text'] = {
    'mean_abs': round(float(d[~box].mean()), 3), 'p99': float(np.percentile(d[~box], 99)), 'max': int(d[~box].max())}

# Sky behind the letters: a smooth vertical gradient, refit per row from the unmasked sky.
notext = orig.astype(np.float32).copy()
rows = np.arange(140, 430)
sky = np.zeros((len(rows), 3), np.float32)
for i, y in enumerate(rows):
    seg = np.concatenate([orig[y, 440:492], orig[y, 1196:1235]])
    sky[i] = np.median(seg, axis=0)
sky = cv2.GaussianBlur(sky.reshape(-1, 1, 3), (1, 21), 0).reshape(-1, 3)
fill = notext.copy(); fill[rows[0]:rows[-1] + 1] = sky[:, None, :]
grain = np.random.default_rng(7).normal(0, 1.1, (H, W, 1))
a = cv2.GaussianBlur(hard.astype(np.float32), (5, 5), 0)[..., None]
a = np.maximum(a, hard[..., None].astype(np.float32))
notext = notext * (1 - a) + (fill + grain) * a
notext = np.clip(notext, 0, 255).astype(np.uint8)
changed = np.abs(notext.astype(int) - orig.astype(int)).max(axis=2) > 0
report['notext_pixels_changed_outside_mask'] = int((changed & (hard == 0) & (a[..., 0] == 0)).sum())

# ---------------------------------------------------------------- card without the cat
S = 4
def draw_poly(img, pts, col, feather=0):
    big = Image.new('L', (W * 2, H * 2), 0)
    ImageDraw.Draw(big).polygon([(x * 2, y * 2) for x, y in pts], fill=255)
    m = np.array(big.resize((W, H), Image.LANCZOS)).astype(np.float32)[..., None] / 255
    return img * (1 - m) + np.asarray(col, np.float32) * m

nocat = orig.astype(np.float32).copy()
X0, X1 = 326, 760
# 1) snow field behind the cat, taken from the clean snow columns to the right (x 762..840)
for y in range(622, 723):
    ref = np.median(orig[max(y, 648), 765:830], axis=0)
    nocat[y, 366:726] = ref
# restore everything above the original snow line (houses, hills): the line runs y~628 at x=366 to ~624 at x=726
for x in range(366, 726):
    y0 = int(round(626 - 3.5 * np.sin((x - 330) / 420 * np.pi)))
    nocat[:y0, x] = orig[:y0, x]
# hill just above the snow line where the ears poke out (x 388..532, y 596..632)
def patch_hill(x0, x1, y0, y1, srcx):
    for y in range(y0, y1):
        nocat[y, x0:x1] = np.median(orig[y, srcx[0]:srcx[1]], axis=0)
# 2) sill: rows are horizontally uniform between x 770..900
for y in range(722, 860):
    nocat[y, X0:X1] = np.median(orig[y, 775:905], axis=0)
nocat += np.random.default_rng(3).normal(0, 0.8, nocat.shape) * (np.abs(nocat - orig).max(axis=2, keepdims=True) > 2)

# 3) the empty cushion, redrawn from its visible outline
cv = Image.new('RGBA', (W * S, H * S), (0, 0, 0, 0)); dr = ImageDraw.Draw(cv)
def s(v): return [int(round(k * S)) for k in v]
dr.ellipse(s((352, 800, 740, 826)), fill=(120, 72, 40, 90))
dr.rounded_rectangle(s((338, 779, 750, 818)), radius=19 * S, fill=(186, 28, 33, 255))
dr.ellipse(s((372, 776, 716, 806)), fill=(196, 34, 38, 255))
dr.ellipse(s((455, 780, 640, 797)), fill=(168, 24, 30, 255))
for i in range(17):
    t = i / 16
    x = 358 + t * 366
    y = 798 + 7.5 * np.sin(t * np.pi)
    dy = 7.5 * np.cos(t * np.pi) * np.pi / 366 * 13
    dr.line(s((x, y, x + 13, y + dy)), fill=(255, 238, 214, 255), width=5 * S)
cv = np.array(cv.resize((W, H), Image.LANCZOS)).astype(np.float32)
al = cv[..., 3:4] / 255
nocat = np.clip(nocat * (1 - al) + cv[..., :3] * al, 0, 255).astype(np.uint8)

def save(name, arr, q=95):
    Image.fromarray(arr).save(os.path.join(TEX, name), 'WEBP', quality=q, method=6)

save('card.webp', orig, 98)
save('card-notext.webp', notext, 96)
save('card-nocat.webp', nocat, 96)
Image.fromarray((mask * 255).astype(np.uint8)).save(os.path.join(TEX, 'card-textmask.webp'), 'WEBP', quality=95)

# Points for the gold letter particles (normalised card coordinates, origin top-left)
ys, xs = np.where(mask > 0.55)
rng = np.random.default_rng(11)
pick = rng.permutation(len(xs))[:5200]
pts = np.stack([(xs[pick] + rng.random(len(pick))) / W, (ys[pick] + rng.random(len(pick))) / H], 1)
(np.round(pts * 65535).astype('<u2')).tofile(os.path.join(TEX, 'card-textpoints.bin'))
report['text_points'] = len(pick)

# ---------------------------------------------------------------- OG image: whole card, nothing cropped
OW, OH = 1200, 630
bg = Image.new('RGB', (OW, OH), (110, 22, 26))
h = OH - 24; w = round(h * W / H)
card = Image.fromarray(orig).resize((w, h), Image.LANCZOS)
g = ImageDraw.Draw(bg); x = (OW - w) // 2
g.rectangle((x - 5, 7, x + w + 4, 7 + h + 9), fill=(201, 156, 78))
bg.paste(card, (x, 12))
bg.save(os.path.join(OUT, 'og', '2026-christmas.png'), optimize=True)
report['og'] = [OW, OH, os.path.getsize(os.path.join(OUT, 'og', '2026-christmas.png'))]

# ---------------------------------------------------------------- favicon: the cat face, redrawn cleanly from the card
def icon(n, rounded=False):
    K = 1024; im = Image.new('RGBA', (K, K), (0, 0, 0, 0)); q = ImageDraw.Draw(im)
    if rounded: q.rectangle((0, 0, K, K), fill=(134, 27, 32, 255))
    e = (232, 141, 58, 255); st = (187, 92, 24, 255)
    q.polygon([(96, 470), (120, 66), (430, 250)], fill=e); q.polygon([(928, 470), (904, 66), (594, 250)], fill=e)
    q.polygon([(168, 330), (180, 168), (318, 256)], fill=(246, 178, 160, 255)); q.polygon([(856, 330), (844, 168), (706, 256)], fill=(246, 178, 160, 255))
    q.ellipse((52, 190, 972, 968), fill=e)
    for cx, l in ((380, 150), (512, 190), (644, 150)): q.rounded_rectangle((cx - 28, 205, cx + 28, 205 + l), radius=28, fill=st)
    q.ellipse((250, 580, 774, 945), fill=(255, 245, 226, 255))
    q.ellipse((120, 610, 270, 740), fill=(240, 120, 90, 255)); q.ellipse((754, 610, 904, 740), fill=(240, 120, 90, 255))
    q.arc((205, 440, 415, 600), 10, 170, fill=(74, 38, 20, 255), width=38); q.arc((609, 440, 819, 600), 10, 170, fill=(74, 38, 20, 255), width=38)
    q.polygon([(440, 640), (584, 640), (512, 716)], fill=(226, 96, 96, 255))
    q.arc((400, 690, 516, 800), 0, 170, fill=(74, 38, 20, 255), width=26); q.arc((508, 690, 624, 800), 10, 180, fill=(74, 38, 20, 255), width=26)
    return im.resize((n, n), Image.LANCZOS)
icon(48).save(os.path.join(OUT, 'favicon.ico'), sizes=[(16, 16), (32, 32), (48, 48)])
icon(192).save(os.path.join(OUT, 'favicon-192.png')); icon(512).save(os.path.join(OUT, 'favicon-512.png'))
icon(180, True).convert('RGB').save(os.path.join(OUT, 'apple-touch-icon.png'))

print(json.dumps(report, indent=1))
# proof sheet for visual review (not shipped)
sheet = Image.new('RGB', (W, H * 2 // 2 + H // 2 + 200))
for i, a_ in enumerate((notext, nocat)): sheet.paste(Image.fromarray(a_).resize((W // 2, H // 2)), (i * W // 2, 0))
sheet.paste(Image.fromarray(nocat[560:880, 280:840]).resize((1120, 640)), (0, H // 2))
for i, n in enumerate((16, 32, 64, 180)): t = icon(n); sheet.paste(t, (1150 + sum((16, 32, 64, 180)[:i]) + i * 12, H // 2 + 20), t)
sheet.save(os.path.join(os.environ.get('PROOF_DIR', ROOT), 'card-proof.png'))
