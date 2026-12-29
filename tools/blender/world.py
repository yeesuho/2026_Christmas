"""Hand-built Christmas world assets. blender -b --factory-startup -P world.py -- nook|home|houses|church|props|trees
All coordinates in the helper calls are three.js style (x right, y up, z towards the viewer)."""
import sys, os, math, random
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
PART = sys.argv[sys.argv.index('--') + 1]
reset()
M = {n: mat(n, *a) for n, a in {
    'plank': ((.25, .10, .035), .7), 'redplank': ((.16, .014, .014), .65), 'beam': ((.17, .06, .02), .7), 'oakfloor': ((.35, .17, .07), .5), 'stone': ((.30, .26, .24), .9), 'brick': ((.30, .10, .07), .85), 'plaster': ((.62, .48, .32), .9),
    'snow': ((.86, .9, 1), .9), 'window': ((1, .62, .18), .4, 0, 0), 'stained': ((1, .6, .3), .4), 'bulb': ((1, .7, .3), .4), 'bulbglow': ((1, .8, .5), .4), 'green': ((.03, .12, .05), .8), 'red': ((.42, .012, .018), .55), 'velvet': ((.36, .008, .014), .8), 'cream': ((.86, .78, .64), .6),
    'wax': ((.92, .84, .68), .5), 'brass': ((.72, .46, .16), .3, .9), 'gold': ((.8, .5, .15), .3, .9), 'iron': ((.03, .03, .035), .5, .6), 'orange': ((.9, .28, .02), .5), 'leaf': ((.05, .22, .04), .5), 'cocoa': ((.10, .035, .015), .4), 'marsh': ((.93, .88, .82), .7), 'knit': ((.40, .012, .02), .9),
    'berry': ((.55, .01, .015), .25), 'cone': ((.16, .07, .03), .8), 'wreath': ((.03, .12, .05), .8), 'giftR': ((.45, .015, .02), .5), 'giftG': ((.02, .18, .07), .5), 'giftC': ((.8, .68, .48), .5), 'giftB': ((.05, .12, .32), .5), 'ribbon': ((.85, .55, .16), .35), 'ribbonR': ((.5, .01, .02), .4), 'straw': ((.7, .5, .2), .9), 'rug': ((.36, .02, .03), .95), 'ember': ((1, .25, .04), .6), 'char': ((.03, .02, .018), .95),
    'book1': ((.35, .05, .04), .7), 'book2': ((.06, .16, .12), .7), 'book3': ((.10, .12, .28), .7), 'book4': ((.55, .38, .14), .7), 'bark': ((.13, .07, .045), .95), 'rock': ((.22, .21, .24), .95), 'frost': ((.9, .95, 1), .9), 'snowTree': ((.86, .9, 1), .9), 'sprig': ((.04, .16, .07), .8), 'glass': ((.8, .9, 1), .1), 'icewater': ((.02, .10, .16), .1)}.items()}
R = random.Random(5)

# ---------------------------------------------------------------- reusable parts
def puff(at, s, n=10): return ball(1, M['snow'], at, s, n=n)
def bow(at, s=1.0, rot=None, m='velvet'):
    """Ribbon bow with two loops, a knot and swallow-tailed streamers (faces +z)."""
    parts = []
    for sx in (-1, 1):
        V, F = [], []; N, K = 12, 6                       # puffed loop: a flaring front face that folds back into the knot
        for i in range(N + 1):
            s_ = i / N; hh = .045 + .135 * math.sin(min(1, s_ * 1.12) * math.pi * .56) ** 1.1; x = sx * (.03 + .43 * s_ ** .92)
            for j in range(K + 1): v = j / K * 2 - 1; V.append(P(x - sx * .030 * abs(v) ** 2.2 * s_, v * hh * (1 - .10 * max(0, s_ - .8) * 5) + .035 * s_, .055 + .115 * math.sin(s_ * math.pi * .93) * (1 - .35 * v * v) - .010 * math.cos(v * 5) * (1 - s_)))
        b0 = len(V)
        for i in range(N + 1):
            s_ = i / N; hh = .040 + .118 * math.sin(min(1, s_ * 1.12) * math.pi * .56) ** 1.1; x = sx * (.03 + .425 * s_ ** .92)
            for j in range(K + 1): v = j / K * 2 - 1; V.append(P(x, v * hh + .035 * s_, .03 + .035 * math.sin(s_ * math.pi * .93)))
        for q0 in (0, b0):
            for i in range(N):
                for j in range(K): a = q0 + i * (K + 1) + j; F.append((a, a + 1, a + K + 2, a + K + 1))
        for j in range(K): a, b = N * (K + 1) + j, b0 + N * (K + 1) + j; F.append((a, a + 1, b + 1, b))
        for i in range(0):
            a = i / N * math.tau; rr = .5 - .5 * math.cos(a); x = sx * (.04 + .40 * rr); y = .150 * math.sin(a) * (.6 + 1.0 * rr) + .05 * rr; w = .075 + .125 * rr
            for zz in (-1, 1): V.append(P(x, y, zz * w * .8 + .05))
        o = raw('loop', V, F, M[m]); clean(o, 1e-4); q = o.modifiers.new('s', 'SOLIDIFY'); q.thickness = .010; q = o.modifiers.new('b', 'SUBSURF'); q.levels = 1; apply(o); shade(o, 180); parts.append(o)
        V, F = [], []
        for i in range(8):
            t = i / 7; x = sx * (.03 + .16 * t + .02 * math.sin(t * 5)); y = -.05 - .52 * t; w = .05 + .055 * t; z = .055 + .025 * math.sin(t * 6 + sx)
            V += [P(x - w, y + (.0 if i < 7 else -.05), z), P(x, y + (.0 if i < 7 else .055), z + .012), P(x + w, y + (.0 if i < 7 else -.05), z)]
        for i in range(7): F += [(3 * i, 3 * i + 3, 3 * i + 4, 3 * i + 1), (3 * i + 1, 3 * i + 4, 3 * i + 5, 3 * i + 2)]
        o = raw('tail', V, F, M[m]); q = o.modifiers.new('s', 'SOLIDIFY'); q.thickness = .012; apply(o); shade(o, 60); parts.append(o)
    parts.append(box(.115, .125, .12, M[m], (0, .012, .065), bevel=.035, seg=3)); o = join(parts, 'bow'); o.scale = (s,) * 3; o.location = P(*at);
    if rot: o.rotation_euler = rot3(rot)
    return o
def sprig(L=.2, n=44, r=.0045, seed=1, m='sprig'):
    """Real needle geometry for close-ups: a stem with needles fanning out and forward."""
    q = random.Random(seed); V, F = [], []
    for i in range(n):
        t = i / n; b = Vector((L * t * .92, 0, 0)); a = q.uniform(0, math.tau); tilt = math.radians(q.uniform(34, 58)) * (1 - .55 * t); l = L * (.50 - .22 * t) * q.uniform(.8, 1.15); d = Vector((math.cos(tilt), math.sin(tilt) * math.cos(a), math.sin(tilt) * math.sin(a))); s = d.cross(Vector((0, .3, 1))).normalized() * r; u = d.cross(s).normalized() * r; k = len(V)
        V += [b + s, b - s * .5 + u, b - s * .5 - u, b + d * l * .72 + s * .8, b + d * l * .72 - s * .4 + u * .8, b + d * l * .72 - s * .4 - u * .8, b + d * l]
        F += [(k, k + 1, k + 4, k + 3), (k + 1, k + 2, k + 5, k + 4), (k + 2, k, k + 3, k + 5), (k + 3, k + 4, k + 6), (k + 4, k + 5, k + 6), (k + 5, k + 3, k + 6)]
    o = raw('sprig', V, F, M[m]); shade(o, 60); return o
def pinecone(at, s=.05):
    bm = bmesh.new(); q = 0
    for i in range(7):
        t = i / 6; rr = math.sin((t * .82 + .14) * math.pi) * s * .8; n = 7
        for k in range(n):
            a = (k + .5 * (i % 2)) / n * math.tau; mx = Matrix.Translation((math.cos(a) * rr, math.sin(a) * rr, (t - .5) * s * 2)) @ Matrix.Rotation(a, 4, 'Z') @ Matrix.Rotation(-.7, 4, 'Y') @ Matrix.Diagonal((s * .42, s * .34, s * .12, 1)); bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1, matrix=mx)
    return from_bm('cone', bm, M['cone'], P(*at), smooth=60)
def mullion_window(w, h, spring, at, rotY=0, depth=.10, snow=True, m='window', round_=False, fw=.075, cross=True):
    """Arched casement: glowing pane, timber surround, mullions, sill with snow."""
    parts = []; T = []
    if round_: o_ = [(w / 2 * math.cos(a), w / 2 * math.sin(a)) for a in np.linspace(0, math.tau, 33)[:-1]]; O = [((w / 2 + fw) * math.cos(a), (w / 2 + fw) * math.sin(a)) for a in np.linspace(0, math.tau, 33)[:-1]]; mid = 0
    else: o_ = arch(w, h, spring, 14); O = [(x * (1 + 2 * fw / w), y * (1 + fw / h) if y > 0 else -fw * .2) for x, y in arch(w, h, spring, 14)]; mid = h * .5
    pane = prism(o_, .02, M[m], (0, 0, .012)); [pane.data.uv_layers.remove(l) for l in list(pane.data.uv_layers)]; uv = pane.data.uv_layers.new(name='UVMap')
    for p in pane.data.polygons:
        for li in p.loop_indices: c = pane.data.vertices[pane.data.loops[li].vertex_index].co; uv.data[li].uv = (c.x / w + .5, (c.z + (w / 2 if round_ else 0)) / (w if round_ else h))
    pane['keepuv'] = 1; T.append(pane); T.append(prism(O, depth, M['beam'], (0, 0, depth / 2), bevel=.012, holes=(o_[::-1],)))
    H = w if round_ else h
    if cross: T.append(box(.035, H * .97, .045, M['beam'], (0, 0 if round_ else H * .49, .035), bevel=.008)); T.append(box(w * .98, .035, .045, M['beam'], (0, 0 if round_ else spring * .86, .035), bevel=.008))
    if not round_: T.append(box(w + fw * 3.4, .07, depth + .11, M['beam'], (0, -.045, depth / 2 + .03), bevel=.015))
    if snow and not round_: T.append(ball(1, M['snow'], (0, -.005, depth / 2 + .05), (w * .52, .045, .075), n=12))
    for o in T: bpy.context.view_layer.update(); o.matrix_world = Matrix.Translation(P(*at)) @ Matrix.Rotation(rotY, 4, 'Z') @ o.matrix_world
    return T
def door(w, h, at, rotY=0):
    out = arch(w, h, h * .62, 14); T = [prism([(x * 1.17, y * 1.07 if y > 0 else 0) for x, y in out], .16, M['beam'], (0, 0, .05), bevel=.014, holes=(out[::-1],)), prism(out, .07, M['plank'], (0, 0, .04), bevel=.01)]
    for s in (-.27, 0, .27): T.append(box(.012, h * .84, .012, M['char'], (s * w, h * .43, .08), bevel=0))
    for y in (.22, .62): T.append(box(w * .72, .06, .018, M['iron'], (-w * .10, h * y, .084), bevel=.004))
    T.append(ball(.038, M['brass'], (w * .33, h * .43, .115), n=10)); T += mullion_window(w * .30, w * .30, 0, (0, h * .76, .078), round_=True, fw=.03, snow=False)
    for o in T: bpy.context.view_layer.update(); o.matrix_world = Matrix.Translation(P(*at)) @ Matrix.Rotation(rotY, 4, 'Z') @ o.matrix_world
    return T
def wreath(at, r=.3, rotY=0):
    T = []; base = sprig(.16, 16, .008, 3, 'wreath')
    for i in range(18): a = i / 18 * math.tau; o = dup(base, (r * math.cos(a), r * math.sin(a), .05), (R.uniform(-.4, .4), 0, a + math.pi / 2 + R.uniform(-.3, .3)), 1.0); T.append(o)
    bpy.data.objects.remove(base)
    for i in range(7): a = i * 2.4; T.append(ball(.026, M['berry'], (r * math.cos(a), r * math.sin(a), .12), n=8))
    T.append(bow((0, -r * .95, .09), .38))
    for o in T: bpy.context.view_layer.update(); o.matrix_world = Matrix.Translation(P(*at)) @ Matrix.Rotation(rotY, 4, 'Z') @ o.matrix_world
    return T
def garland(pts, sag=.0, n=20, lights=True, scale=1.0, seed=2):
    """Pine garland between points with needles, berries and warm bulbs."""
    T = []; base = sprig(.17, 15, .008, seed, 'wreath')
    for (a, b) in zip(pts, pts[1:]):
        a, b = Vector(a), Vector(b); k = max(3, int((b - a).length / (.10 * scale)))
        for i in range(k): t = (i + .5) / k; p = a.lerp(b, t) + Vector((0, -sag * 4 * t * (1 - t), 0)); d = b - a; ang = math.atan2(d.y - sag * 4 * (1 - 2 * t), math.hypot(d.x, d.z) * (1 if d.x >= 0 else -1)); T.append(dup(base, p, (R.uniform(-1, 1), -math.atan2(d.z, abs(d.x) + 1e-6) if abs(d.z) > abs(d.x) else 0, ang + R.uniform(-.55, .55)), scale * R.uniform(.8, 1.15)));
        if lights:
            for i in range(max(2, k // 2)): t = (i + .5) / max(2, k // 2); p = a.lerp(b, t) + Vector((0, -sag * 4 * t * (1 - t) - .02, .05)); T.append(ball(.024, M['bulb'], p, n=6))
    bpy.data.objects.remove(base); return T
def bulbs(a, b, n, sag=.06, r=.028):
    a, b = Vector(a), Vector(b); T = [tube([a.lerp(b, i / 16) + Vector((0, -sag * abs(math.sin(i / 16 * n / 3 * math.pi)), 0)) for i in range(17)], .006, M['char'], n=4)]
    for i in range(n): t = (i + .5) / n; T.append(ball(r, M['bulb'], a.lerp(b, t) + Vector((0, -sag * abs(math.sin(t * n / 3 * math.pi)) - .02, 0)), n=6))
    return T
def snow_roof(w, d, rise, eave_y, over=.45, th=.24, ends=.5, dormers=(), name='snowroof', seedf=1.0, voxel=.11):
    """Thick drift that follows a gable roof and rolls over the eaves. Ridge runs along z."""
    B = []; L = math.hypot(w / 2 + over, rise * (w / 2 + over) / (w / 2)); ang = math.atan2(rise, w / 2); dd = d + 2 * ends
    for s in (-1, 1): cx = s * (w / 2 + over) / 2; cy = eave_y + rise - (rise * (w / 2 + over) / (w / 2)) / 2; B.append(box(L + .16, th, dd, M['snow'], (cx + s * math.sin(ang) * th * .5, cy + math.cos(ang) * th * .5, 0), (0, 0, -s * ang), bevel=th * .42, seg=2))
    B.append(cyl(th * .62, dd - .06, M['snow'], (0, eave_y + rise + th * .42, 0), (math.pi / 2, 0, 0), n=12)); q = random.Random(int(w * 100 + d * 10))
    for i in range(int(dd * 5)):
        s = q.choice((-1, 1)); t = q.uniform(.90, 1.04); x = s * (w / 2 + over) * t; y = eave_y + rise - rise * abs(x) / (w / 2); B.append(ball(1, M['snow'], (x, y + th * .42, q.uniform(-dd / 2 + .2, dd / 2 - .2)), (q.uniform(.16, .30), q.uniform(.13, .22), q.uniform(.25, .5)), n=8))
    for i in range(14): s = q.choice((-1, 1)); t = q.uniform(.05, .85); x = s * (w / 2 + over) * t; y = eave_y + rise - rise * abs(x) / (w / 2); B.append(ball(1, M['snow'], (x, y + th * .7, q.uniform(-dd / 2 + .3, dd / 2 - .3)), (q.uniform(.4, .8), .16, q.uniform(.5, .9)), n=8))
    B += list(dormers); return snow_shell(B, M['snow'], voxel, name=name, smooth_it=5, disp=.05, freq=1.1, dec=.35)
def finish(objs, name, uv=1.0, ao=.6, samples=24):
    keep = [o for o in objs if o.get('keepuv')]; rest = [o for o in objs if not o.get('keepuv')]
    a = join(rest, name + '_a'); box_uv(a, uv); objs = [a]
    if keep: b = join(keep, name + '_b'); objs.append(b)
    o = join(objs, name);
    if ao: bake_ao([o], ao, samples, .28)
    print('ASSET', name, tris(o)); return o

def gable_wall(w, h, rise, d, m, z, holes=()): return prism([(-w / 2, 0), (w / 2, 0), (w / 2, h), (0, h + rise), (-w / 2, h)], d, m, (0, 0, z), holes=holes)
def chimney(x, z, y0, y1, s=.62):
    T = [box(s, y1 - y0, s, M['stone'], (x, (y0 + y1) / 2, z), bevel=.04), box(s + .16, .16, s + .16, M['stone'], (x, y1, z), bevel=.04)]; T.append(ball(1, M['snow'], (x, y1 + .10, z), (s * .60, .10, s * .60), n=12)); T.append(box(s * .5, .12, s * .5, M['char'], (x, y1 + .12, z), bevel=.01)); return T
def lantern(at, s=1.0):
    x, y, z = at; return [cyl(.085 * s, .20 * s, M['bulbglow'], (x, y, z), n=6, r2=.105 * s), cyl(.13 * s, .07 * s, M['iron'], (x, y + .135 * s, z), n=6, r2=.03 * s), cyl(.10 * s, .03 * s, M['iron'], (x, y - .11 * s, z), n=6)] + [tube([(x + .085 * s * math.cos(a), y - .1 * s, z + .085 * s * math.sin(a)), (x + .105 * s * math.cos(a), y + .1 * s, z + .105 * s * math.sin(a))], .008 * s, M['iron'], n=4) for a in [k / 6 * math.tau for k in range(6)]]
def house(name, w, d, h, rise, style):
    """Front gable faces +z. Timber planks, exposed beams, stone base, arched lit windows, garlands, string lights."""
    T = [box(w + .16, .55, d + .16, M['stone'], (0, .10, 0), bevel=.05)]; t = .18; y0 = .36
    T += [gable_wall(w, h, rise, t, M['plank'], d / 2 - t / 2), gable_wall(w, h, rise, t, M['plank'], -d / 2 + t / 2)]
    for s in (-1, 1): T.append(box(t, h, d - .02, M['plank'], (s * (w / 2 - t / 2), h / 2, 0), bevel=0))
    for sx in (-1, 1):
        for sz in (-1, 1): T.append(box(.26, h + .1, .26, M['beam'], (sx * (w / 2 - .03), h / 2, sz * (d / 2 - .03)), bevel=.035))
    ang = math.atan2(rise, w / 2); L = math.hypot(w / 2 + .5, rise * (w / 2 + .5) / (w / 2)); zf = d / 2
    for sz in (-1, 1):
        T.append(box(w + .1, .22, .15, M['beam'], (0, h - .02, sz * (zf + .03)), bevel=.025))
        for s in (-1, 1): T.append(box(L, .24, .15, M['beam'], (s * (w / 2 + .5) / 2, h + rise - rise * (w / 2 + .5) / w - .03, sz * (zf + .42)), (0, 0, -s * ang), bevel=.03))
    for s in (-1, 1): T.append(box(L, .10, d + .82, M['beam'], (s * (w / 2 + .5) / 2, h + rise - rise * (w / 2 + .5) / w + .06, 0), (0, 0, -s * ang), bevel=.01))
    dorm = []
    if style.get('dormer') is not None:
        for sx, zc in style['dormer']:
            xw = sx * w * .30; yb = h + rise * (1 - .60) ; dw, dh = 1.05, .80; face = xw + sx * .42
            body = [box(1.2, dh + .3, dw, M['plank'], (xw - sx * .18, yb + .45, zc), bevel=.01)]; T += body; T += mullion_window(.52, .62, .36, (face, yb + .30, zc), math.pi / 2 * sx, fw=.05, snow=False)
            for s in (-1, 1): dorm.append(box(1.9, .20, .92, M['snow'], (xw - sx * .22, yb + 1.13, zc + s * .33), (s * .72, 0, 0), bevel=.08)); T.append(box(1.62, .07, .86, M['beam'], (xw - sx * .10, yb + 1.0, zc + s * .33), (s * .72, 0, 0), bevel=.01))
    T.append(snow_roof(w, d, rise, h + .10, dormers=dorm)); wy = y0 + .52
    if style.get('door', 'side') == 'front':
        T += door(1.05, 1.75, (0, .36, zf)); T += mullion_window(.72, 1.0, .62, (-w * .32, wy, zf)); T += mullion_window(.72, 1.0, .62, (w * .32, wy, zf)); T += [box(1.7, .18, .8, M['stone'], (0, .27, zf + .42), bevel=.04), box(1.9, .18, .8, M['stone'], (0, .09, zf + .80), bevel=.04)]
        for s in (-1, 1): T.append(box(1.05, .09, 1.05, M['beam'], (s * .40, 2.52, zf + .42), (0, 0, -s * .55), bevel=.01)); T.append(tube([(s * .82, 1.85, zf + .02), (s * .82, 2.25, zf + .62)], .05, M['beam'], n=6)); T.append(ball(1, M['snow'], (s * .38, 2.64, zf + .42), (.62, .15, .60), n=12, rot=(0, 0, -s * .55)))
    else:
        T += mullion_window(.88, 1.18, .72, (-w * .20, wy, zf)); T += mullion_window(.88, 1.18, .72, (w * .20, wy, zf)); s = style.get('doorside', 1); T += door(1.05, 1.75, (s * w / 2, .36, d * .12), s * math.pi / 2); T += [box(.8, .18, 1.6, M['stone'], (s * (w / 2 + .42), .27, d * .12), bevel=.04), box(.8, .18, 1.8, M['stone'], (s * (w / 2 + .80), .09, d * .12), bevel=.04)]; T += lantern((s * (w / 2 + .28), 1.9, d * .12 + .95), 1.1); T.append(tube([(s * w / 2, 2.1, d * .12 + .95), (s * (w / 2 + .28), 2.12, d * .12 + .95)], .018, M['iron'], n=5))
        T += garland([(-w * .44, h - .22, zf + .10), (0, h - .22, zf + .10), (w * .44, h - .22, zf + .10)], .22); T.append(bow((0, h - .18, zf + .16), .75))
    T += mullion_window(.60, .60, 0, (0, h + rise * .36, zf + .01), round_=True, fw=.08);
    if style.get('wreath', True): T += wreath((0, h + rise * .36, zf + .06), .42)
    for sx in (-1, 1):
        if not (style.get('door', 'side') != 'front' and sx == style.get('doorside', 1)): T += mullion_window(.72, .95, .58, (sx * w / 2, wy, 0), sx * math.pi / 2)
        a, b = (sx * (w / 2 + .46), h - .02 - rise * .46 / (w / 2) + .02, zf + .52), (0, h + rise + .02, zf + .52); T += bulbs(a, b, 11); T += bulbs((sx * (w / 2 + .53), h - .30, zf + .30), (sx * (w / 2 + .53), h - .30, -zf - .3), 12)
    cx, cz = style.get('chimney', (w * .24, -d * .18)); T += chimney(cx, cz, h * .6, h + rise + .55)
    for i in range(style.get('bushes', 3)): x = R.uniform(-w / 2, w / 2); z = zf + .42;
    for (x, z, r) in ((-w / 2 + .35, zf + .42, .34), (w / 2 - .35, zf + .40, .38)):
        if style.get('door', 'side') == 'front' or True: T.append(ball(r, M['green'], (x, r * .6, z), n=10)); T.append(ball(1, M['snow'], (x, r * .92, z), (r * .92, r * .62, r * .92), n=10))
    T.append(box(.50, .36, .36, M['plank'], (w * .02 + .9, .18, zf + .42), bevel=.03)) if style.get('door', 'side') != 'front' else None
    return finish(T, name)

if PART == 'houses':
    H = [house('houseA', 6.0, 6.6, 2.55, 2.55, dict(dormer=[(-1, .3), (1, .3)], doorside=1)), house('houseB', 4.9, 5.4, 2.25, 2.0, dict(door='front', chimney=(-1.1, -.9))), house('houseC', 6.6, 5.8, 2.6, 2.75, dict(dormer=[(1, .2)], doorside=-1, chimney=(-1.7, -.4)))]
    export(H, 'houses.glb')

elif PART == 'church':
    w, d, h, rise, t = 7.0, 9.4, 3.5, 2.9, .28; zf = d / 2; T = []
    DW, DHt = 1.9, 2.5; hole = arch(DW, DHt, 1.45, 16)
    T += [prism([(-w / 2, 0), (w / 2, 0), (w / 2, h), (0, h + rise), (-w / 2, h)], t, M['plaster'], (0, 0, zf - t / 2), holes=(hole[::-1],)), gable_wall(w, h, rise, t, M['plaster'], -zf + t / 2)]
    for s in (-1, 1): T.append(box(t, h, d, M['plaster'], (s * (w / 2 - t / 2), h / 2, 0), bevel=0)); T.append(box(.34, h + .1, .34, M['stone'], (s * (w / 2 - .02), h / 2, zf - .02), bevel=.04)); T.append(box(.34, h + .1, .34, M['stone'], (s * (w / 2 - .02), h / 2, -zf + .02), bevel=.04)); T.append(box(.26, .55, d + .2, M['stone'], (s * (w / 2 + .02), .22, 0), bevel=.04))
    for s in (-1, 1): T.append(box((w - DW) / 2, .55, .26, M['stone'], (s * (w + DW) / 4, .22, zf + .02), bevel=.04))
    T.append(box(w, .55, .26, M['stone'], (0, .22, -zf - .02), bevel=.04)); T.append(box(w - .1, .10, d - .1, M['oakfloor'], (0, .0, 0), bevel=0))
    ang = math.atan2(rise, w / 2); L = math.hypot(w / 2 + .5, rise * (w / 2 + .5) / (w / 2))
    for s in (-1, 1): T.append(box(L, .14, d + .8, M['beam'], (s * (w / 2 + .5) / 2, h + rise - rise * (w / 2 + .5) / w + .08, 0), (0, 0, -s * ang), bevel=.01)); T.append(box(L, .26, .16, M['beam'], (s * (w / 2 + .5) / 2, h + rise - rise * (w / 2 + .5) / w - .02, zf + .42), (0, 0, -s * ang), bevel=.03))
    T.append(snow_roof(w, d, rise, h + .14, voxel=.13)); T.append(prism([(x * 1.16, y * 1.07 if y > 0 else 0) for x, y in hole], .22, M['stone'], (0, 0, zf + .02), bevel=.02, holes=(hole[::-1],)))
    # rose window, side lancets in stained glass (visible from both sides)
    for z, ry in ((zf + .0, 0), (zf - t - .02, math.pi)): T += mullion_window(1.05, 1.05, 0, (0, h + .72, z), ry, round_=True, m='stained', fw=.10)
    for sx in (-1, 1):
        for z in (-2.7, 0, 2.7): T += mullion_window(.72, 1.85, 1.25, (sx * w / 2, 1.05, z), sx * math.pi / 2, m='stained'); T += mullion_window(.72, 1.85, 1.25, (sx * (w / 2 - t), 1.05, z), -sx * math.pi / 2, m='stained', snow=False, depth=.05)
        T += mullion_window(.62, 1.45, .95, (sx * 2.3, 1.0, zf), 0, m='stained')
    T += mullion_window(1.5, 2.6, 1.75, (0, 1.5, -zf + t), 0, m='stained', snow=False, depth=.07)
    # tower with open belfry
    tz = zf - 1.35; ty = h + rise - .75; s0 = 1.95
    T += [box(s0, 1.5, s0, M['plaster'], (0, ty + .55, tz), bevel=.03), box(s0 + .22, .16, s0 + .22, M['stone'], (0, ty + 1.32, tz), bevel=.04)]
    for sx in (-1, 1):
        for sz in (-1, 1): T.append(box(.34, 1.45, .34, M['plaster'], (sx * (s0 / 2 - .17), ty + 2.1, tz + sz * (s0 / 2 - .17)), bevel=.03))
    T += [box(s0 + .26, .18, s0 + .26, M['stone'], (0, ty + 2.88, tz), bevel=.04), cyl(1.52, 2.35, M['beam'], (0, ty + 4.12, tz), (0, math.pi / 4, 0), r2=.05, n=4), box(1.7, .07, .10, M['beam'], (0, ty + 2.62, tz), bevel=.01)]
    T.append(snow_shell([cyl(1.70, 2.45, M['snow'], (0, ty + 4.24, tz), (0, math.pi / 4, 0), r2=.09, n=4, bevel=.12), ball(1, M['snow'], (0, ty + 3.15, tz), (1.2, .16, 1.2), n=12)], M['snow'], .09, dec=.4, smooth_it=4))
    cy = ty + 5.95; cross = [box(.13, 1.15, .13, M['bulbglow'], (0, cy, tz), bevel=.03), box(.72, .13, .13, M['bulbglow'], (0, cy + .18, tz), bevel=.03)]; T += cross
    T += chimney(-2.2, -2.8, h, h + rise + .1, .5); T += wreath((0, h - .28, zf + .10), .34)
    for sx in (-1, 1): T += bulbs((sx * (w / 2 + .46), h - .36, zf + .52), (0, h + rise + .04, zf + .52), 12); T += lantern((sx * 1.62, 2.1, zf + .32), 1.25); T.append(tube([(sx * 1.62, 2.35, zf), (sx * 1.62, 2.36, zf + .32)], .02, M['iron'], n=5))
    # interior: beams, pews, altar, candles
    for z in (-3.0, -.8, 1.4): T.append(box(w - .5, .18, .18, M['beam'], (0, h - .05, z), bevel=.02)); T.append(box(.14, rise - .4, .14, M['beam'], (0, h + rise / 2 - .3, z), bevel=.02))
    for z in (-1.0, .35, 1.7):
        for sx in (-1, 1): x = sx * 1.95; T += [box(2.0, .07, .42, M['beam'], (x, .46, z), bevel=.015), box(2.0, .50, .06, M['beam'], (x, .74, z + .22), (.12, 0, 0), bevel=.015)] + [box(.07, .92, .52, M['beam'], (x + q * 1.0, .46, z + .03), bevel=.02) for q in (-1, 1)]
    T += [box(4.6, .18, 2.2, M['oakfloor'], (0, .12, -3.45), bevel=.02), box(1.15, .012, 6.2, M['rug'], (0, .058, .6), bevel=0), box(.42, 1.0, .34, M['beam'], (-1.75, .70, -2.75), bevel=.03), box(.56, .06, .46, M['beam'], (-1.75, 1.22, -2.72), (.3, 0, 0), bevel=.015)]
    T += [box(.10, 1.5, .10, M['gold'], (0, 3.0 + .75, -zf + t + .16), bevel=.015), box(.74, .10, .10, M['gold'], (0, 4.0, -zf + t + .16), bevel=.015)]
    for sx in (-1, 1):
        for z, hh in ((-3.9, 1.05), (-3.0, .9)): T += [cyl(.13, .04, M['brass'], (sx * 1.9 + (.0 if sx > 0 else -.5), .23, z), n=14), cyl(.02, hh, M['brass'], (sx * 1.9 + (.0 if sx > 0 else -.5), .2 + hh / 2, z), n=8), cyl(.10, .025, M['brass'], (sx * 1.9 + (.0 if sx > 0 else -.5), .2 + hh, z), n=14), cyl(.042, .24, M['wax'], (sx * 1.9 + (.0 if sx > 0 else -.5), .33 + hh, z), n=10)]
    C = finish(T, 'church', ao=.8)
    # doors swing separately; hinge at the outer edge
    D = []
    for s in (-1, 1):
        half = [(x, y) for x, y in arch(DW, DHt, 1.45, 24)]; poly = [(0, 0)] + ([(DW / 2, 0)] + [p for p in half[2:] if p[0] >= -1e-6]) if s > 0 else [(0, 0)] + [p for p in half[2:] if p[0] <= 1e-6] + [(-DW / 2, 0)]
        poly = [(x - s * DW / 2, y) for x, y in poly]; q = [prism(poly, .09, M['plank'], bevel=.008), box(.6, .06, .02, M['iron'], (-s * .42, .5, .055), bevel=.004), box(.6, .06, .02, M['iron'], (-s * .42, 1.5, .055), bevel=.004), ball(.045, M['brass'], (-s * .83, 1.05, .09), n=10)]; D.append(finish(q, 'churchDoorR' if s > 0 else 'churchDoorL', ao=.3, samples=12))
    bell = lathe([(0, .46), (.10, .46), (.16, .42), (.20, .30), (.24, .14), (.33, .02), (.35, -.03), (.32, -.04), (.21, .12), (.0, .30)], M['brass'], n=28, name='bell0'); B = finish([bell, ball(.06, M['iron'], (0, -.05, 0), n=10), tube([(0, .3, 0), (0, -.05, 0)], .018, M['iron'], n=6), box(.12, .10, .12, M['iron'], (0, .50, 0), bevel=.02)], 'bell', ao=.3, samples=12)
    export([C, B] + D, 'church.glb')

elif PART == 'home':
    # shell: x -4.6..4.6, z 0..8 ; the picture window sits in the z = 0 wall, the door in the x = +4.6 wall
    w, d, h, rise, t = 9.2, 8.0, 3.3, 2.5, .22; T = []; win = arch(2.16, 1.38, .60, 30, y0=1.10)
    outline = [(-w / 2, 0), (w / 2, 0), (w / 2, h), (0, h + rise), (-w / 2, h)]
    T.append(prism(outline, .10, M['redplank'], (0, 0, .05), holes=(win[::-1],))); T.append(prism(outline, .12, M['plank'], (0, 0, -.06), holes=(win[::-1],))); T.append(prism(outline, .10, M['redplank'], (0, 0, d - .05))); T.append(prism(outline, .12, M['plank'], (0, 0, d + .06)))
    DZ, DWd, DHt = 2.3, 1.5, 2.25
    for x, m in ((w / 2 - .05, 'redplank'), (w / 2 + .06, 'plank')):
        for z0, z1, y0, y1 in ((0, DZ - DWd / 2, 0, h), (DZ + DWd / 2, d, 0, h), (DZ - DWd / 2, DZ + DWd / 2, DHt, h)): T.append(box(.11, y1 - y0, z1 - z0, M[m], (x, (y0 + y1) / 2, (z0 + z1) / 2), bevel=0))
    T.append(box(.11, h, d, M['redplank'], (-w / 2 + .05, h / 2, d / 2), bevel=0)); T.append(box(.12, h, d, M['plank'], (-w / 2 - .06, h / 2, d / 2), bevel=0))
    T.append(box(w, .10, d, M['oakfloor'], (0, -.05, d / 2), bevel=0)); T.append(box(w + .5, .7, d + .5, M['stone'], (0, -.38, d / 2), bevel=.06))
    ang = math.atan2(rise, w / 2); L = math.hypot(w / 2 + .5, rise * (w / 2 + .5) / (w / 2))
    for s in (-1, 1): T.append(box(L, .12, d + 1.0, M['beam'], (s * (w / 2 + .5) / 2, h + rise - rise * (w / 2 + .5) / w + .08, d / 2), (0, 0, -s * ang), bevel=.01))
    for z in (1.6, 4.0, 6.4): T.append(box(w - .1, .20, .20, M['beam'], (0, h - .02, z), bevel=.025)); T.append(box(.16, rise - .1, .16, M['beam'], (0, h + rise / 2, z), bevel=.02))
    sr = snow_roof(w, d, rise, h + .14, voxel=.14, th=.30); sr.location = P(0, 0, d / 2); bake_xf(sr); T.append(sr)
    for sx in (-1, 1):
        for z in (0, d): T.append(box(.28, h + .1, .28, M['beam'], (sx * (w / 2 + .06), h / 2, z), bevel=.035))
    for z in (DZ - DWd / 2 - .07, DZ + DWd / 2 + .07): T.append(box(.34, DHt + .08, .14, M['beam'], (w / 2, DHt / 2, z), bevel=.02))
    T.append(box(.34, .16, DWd + .30, M['beam'], (w / 2, DHt + .06, DZ), bevel=.02)); T += [box(1.0, .16, 2.0, M['stone'], (w / 2 + .62, -.14, DZ), bevel=.04)]
    # window surround + deep sill (dimensions solved from interior.png)
    out = [(x * 1.155, (y - 1.10) * 1.105 + 1.10 if y > 1.1 else 1.0) for x, y in win]; T.append(prism(out, .34, M['beam'], (0, 0, .06), bevel=.018, holes=(win[::-1],))); T.append(prism([(x * 1.03, (y - 1.1) * 1.02 + 1.1 if y > 1.1 else 1.10) for x, y in win], .07, M['beam'], (0, 0, -.10), bevel=.01, holes=(arch(2.10, 1.34, .60, 30, y0=1.12)[::-1],)))
    T += [box(3.5, .13, .92, M['beam'], (0, 1.035, .56), bevel=.022, seg=3), box(3.2, .10, .10, M['beam'], (0, .93, .92), bevel=.02), box(2.5, .085, .12, M['beam'], (0, 1.135, .13), bevel=.015)]
    for s in (-1, 1): T.append(box(.13, .80, .62, M['beam'], (s * 1.45, .52, .36), bevel=.025))
    q = random.Random(4); D = [ball(1, M['snow'], (x, 1.13 + .02, -.12), (.16, .05 + .13 * abs(x / 1.05) ** 3, .10), n=10) for x in np.linspace(-1.02, 1.02, 21)]; T.append(snow_shell(D, M['snow'], .022, disp=.012, freq=7, dec=.5, smooth_it=3))
    # side windows, back window
    for (x, z, ry) in ((-w / 2 + .10, 6.6, math.pi / 2), (w / 2 - .10, 5.6, -math.pi / 2)): T += mullion_window(1.0, 1.35, .85, (x, 1.1, z), ry, m='frost', snow=False, depth=.12)
    for (x, z, ry) in ((-w / 2 - .12, 6.6, -math.pi / 2), (w / 2 + .12, 5.6, math.pi / 2)): T += mullion_window(1.0, 1.35, .85, (x, 1.1, z), ry)
    T += mullion_window(.7, .7, 0, (0, h + rise * .45, -.12), math.pi, round_=True); T += garland([(-3.9, h - .15, -.24), (0, h - .15, -.24), (3.9, h - .15, -.24)], .20)
    for sx in (-1, 1): T += bulbs((sx * (w / 2 + .46), h - .34, -.60), (0, h + rise + .06, -.60), 16); T += bulbs((sx * (w / 2 + .56), h - .36, -.4), (sx * (w / 2 + .56), h - .36, d + .4), 16)
    T += lantern((w / 2 + .42, 2.35, DZ - 1.15), 1.2); T.append(tube([(w / 2, 2.6, DZ - 1.15), (w / 2 + .42, 2.62, DZ - 1.15)], .02, M['iron'], n=5)); T += chimney(-w / 2 + .15, 4.0, 2.2, h + rise + .4, .95)
    # fireplace on the -x wall
    fx, fz = -w / 2 + .45, 4.0
    for s in (-1, 1): T.append(box(.75, 1.25, .42, M['stone'], (fx, .625, fz + s * .78), bevel=.045, seg=2))
    T += [box(.75, .36, 1.98, M['stone'], (fx, 1.30, fz), bevel=.045), box(.12, 1.2, 1.2, M['char'], (fx - .30, .6, fz), bevel=0), box(.95, .11, 2.3, M['beam'], (fx + .05, 1.53, fz), bevel=.02), box(.62, 1.75, 1.45, M['stone'], (fx - .08, 2.45, fz), bevel=.05), box(.75, .07, 2.1, M['stone'], (fx + .55, .03, fz), bevel=.025), box(.75, .05, 1.2, M['char'], (fx, .02, fz), bevel=0)]
    for (z, y, a, r) in ((-.10, .17, .12, .085), (.13, .16, -.2, .08), (.02, .30, .45, .075)): T.append(cyl(r, .82, M['bark'], (fx + .02, y, fz + z), (math.pi / 2, 0, 0) if a == 0 else (math.pi / 2, a, 0), n=10))
    for i in range(16): T.append(ball(.035, M['ember'], (fx + q.uniform(-.16, .16), .07, fz + q.uniform(-.34, .34)), (1, .7, 1), n=6))
    T += garland([(fx + .46, 1.60, fz - 1.1), (fx + .46, 1.60, fz), (fx + .46, 1.60, fz + 1.1)], .10)
    for i, s in enumerate((-.62, -.05, .55)):   # stockings
        m = ('velvet', 'giftG', 'velvet')[i]; z = fz + s; o = snow_shell([cyl(.085, .34, M[m], (0, 0, 0), n=12), ball(1, M[m], (0, -.20, .06), (.09, .09, .16), n=12)], M[m], .016, disp=0, dec=.4, smooth_it=3); o.location = P(fx + .50, 1.24, z); T.append(o); T.append(cyl(.098, .10, M['marsh'], (fx + .50, 1.42, z), n=14, bevel=.03))
    T += [cyl(.05, .20, M['wax'], (fx + .05, 1.69, fz - .85), n=12), cyl(.05, .14, M['wax'], (fx + .05, 1.66, fz - .68), n=12), box(.22, .30, .05, M['gold'], (fx - .12, 1.76, fz + .55), (0, math.pi / 2, 0), bevel=.01)]
    # bookcase at the back wall, table with cocoa, rug
    bx, bz = -1.6, d - .32
    T += [box(2.4, 2.35, .06, M['beam'], (bx, 1.175, bz + .19), bevel=.0)] + [box(.08, 2.4, .42, M['beam'], (bx + s * 1.2, 1.2, bz), bevel=.012) for s in (-1, 1)] + [box(2.4, .06, .42, M['beam'], (bx, y, bz), bevel=.01) for y in (.06, .62, 1.18, 1.74, 2.36)]
    for y in (.09, .65, 1.21, 1.77):
        x = bx - 1.12
        while x < bx + 1.05:
            if q.random() < .12: x += .16; continue
            bw = q.uniform(.045, .09); bh = q.uniform(.30, .44); T.append(box(bw, bh, .26, M[f'book{q.randint(1, 4)}'], (x + bw / 2, y + bh / 2, bz - .03), (0, 0, q.choice((0, 0, 0, .10))), bevel=.006)); x += bw + .006
    T += [cyl(1.55, .02, M['rug'], (-1.9, .012, 4.0), n=48), cyl(1.38, .022, M['cream'], (-1.9, .013, 4.0), n=48), cyl(1.30, .024, M['rug'], (-1.9, .014, 4.0), n=48)]
    T += [cyl(.42, .05, M['beam'], (-2.9, .62, 6.35), n=28, bevel=.012), cyl(.05, .6, M['beam'], (-2.9, .31, 6.35), n=10), cyl(.24, .04, M['beam'], (-2.9, .03, 6.35), n=20)]
    T += [box(.9, .55, .6, M['plank'], (3.6, .275, 7.4), bevel=.04), box(.96, .10, .66, M['beam'], (3.6, .58, 7.4), bevel=.03)]
    H = finish(T, 'home', ao=.9, samples=32)
    dr = [prism([(-.0, 0), (DWd - .04, 0), (DWd - .04, DHt - .04), (0, DHt - .04)], .09, M['plank'], bevel=.01)] + [box(DWd * .8, .07, .02, M['iron'], (DWd * .45, y, s * .055), bevel=.004) for y in (.45, 1.75) for s in (-1, 1)] + [ball(.05, M['brass'], (DWd - .20, 1.02, s * .09), n=10) for s in (-1, 1)] + mullion_window(.46, .46, 0, (DWd / 2, 1.42, .045), round_=True, fw=.05)
    dr += wreath((DWd / 2, 1.42, .05), .34); D = finish(dr, 'homeDoor', ao=.3, samples=12); export([H, D], 'home.glb')

elif PART == 'nook':
    O = []
    c = snow_shell([box(1.06, .10, .70, M['knit'], (0, .07, 0), bevel=.045, seg=3), ball(1, M['knit'], (0, .075, 0), (.50, .075, .32), n=20)] + [ball(1, M['knit'], (sx * .49, .07, sz * .31), (.07, .045, .07), n=10) for sx in (-1, 1) for sz in (-1, 1)], M['knit'], .018, disp=.012, freq=4, dec=.45, smooth_it=8); box_uv(c, 1.0)
    from mathutils.bvhtree import BVHTree
    tr = BVHTree.FromObject(c, bpy.context.evaluated_depsgraph_get()); st = [c]; per = []
    for k in range(64):
        a = k / 64 * math.tau; e = .32; x = .455 * math.copysign(abs(math.cos(a)) ** e, math.cos(a)); z = .285 * math.copysign(abs(math.sin(a)) ** e, math.sin(a)); per.append((x, z))
    dist = np.cumsum([0] + [math.dist(per[i], per[(i + 1) % 64]) for i in range(64)]);
    for i in range(38):
        a, b = [], []
        for off, dst in ((.12, a), (.62, b)): s = (i + off) / 38 * dist[-1]; k = int(np.searchsorted(dist, s) - 1) % 64; f = (s - dist[k]) / max(1e-6, dist[k + 1] - dist[k]); p, q = per[k], per[(k + 1) % 64]; x, z = p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f; hit = tr.ray_cast(P(x, 1, z), Vector((0, 0, -1))); dst += [x, (hit[0].z if hit[0] else .1) + .003, z]
        m_ = [(a[j] + b[j]) / 2 + (.006 if j == 1 else 0) for j in range(3)]; st.append(tube([a, m_, b], .0075, M['cream'], n=6))
    for o in st[1:]: box_uv(o)
    O.append(join(st, 'cushion'))
    # orange with dimples handled by the shader; leaf + stalk
    o = ball(.135, M['orange'], (0, .125, 0), (1, .93, 1), n=32); lf = []
    for (ry, L) in ((.4, .15), (3.4, .10)):
        V, F = [], []
        for i in range(8): t = i / 7; wd = .032 * math.sin(t * math.pi) ** .8; y = .262 + .05 * math.sin(t * 2.2); V += [P(-wd, y + .010, L * t), P(0, y, L * t), P(wd, y + .010, L * t)]
        for i in range(7): F += [(3 * i, 3 * i + 1, 3 * i + 4, 3 * i + 3), (3 * i + 1, 3 * i + 2, 3 * i + 5, 3 * i + 4)]
        q = raw('leaf', V, F, M['leaf'], rot=rot3((0, ry, 0))); s = q.modifiers.new('s', 'SOLIDIFY'); s.thickness = .003; apply(q); shade(q, 180); lf.append(q)
    lf.append(cyl(.008, .03, M['leaf'], (0, .255, 0), n=8)); O.append(finish([o] + lf, 'orange', ao=.0))
    # candle with drips on a brass dish
    w_ = [cyl(.105, .27, M['wax'], (0, .185, 0), n=28, bevel=.02)] + [ball(1, M['wax'], (.103 * math.cos(a), y, .103 * math.sin(a)), (.022, l, .022), n=8) for a, y, l in ((.4, .24, .075), (1.3, .27, .045), (2.5, .22, .095), (3.6, .26, .05), (4.5, .235, .08), (5.5, .27, .04))] + [ball(1, M['wax'], (.0, .318, 0), (.098, .020, .098), n=20)]
    w_ = snow_shell(w_, M['wax'], .011, disp=.002, freq=9, dec=.4, smooth_it=3); dish = lathe([(0, .012), (.15, .012), (.185, .034), (.205, .058), (.215, .060), (.213, .050), (.19, .018), (.155, .0), (0, .0)], M['brass'], n=44); ring = tube([(.205 + .045 * math.cos(a) + .035, .045 + .045 * math.sin(a), 0) for a in np.linspace(0, math.tau, 17)[:-1]], .010, M['brass'], n=8, closed=True); wick = tube([(0, .32, 0), (.004, .365, 0)], .006, M['char'], n=6); O.append(finish([w_, dish, ring, wick], 'candle', ao=.0))
    # mug, cocoa, marshmallows, red band with white diamonds
    body = lathe([(0, .012), (.125, .012), (.142, .030), (.150, .07), (.152, .285), (.149, .297), (.143, .299), (.138, .292), (.137, .10), (.12, .05), (0, .05)], M['cream'], n=52); T = [body, tube([(.146, .235, 0), (.20, .245, 0), (.238, .215, 0), (.245, .165, 0), (.228, .115, 0), (.19, .088, 0), (.146, .095, 0)], .021, M['cream'], n=12)]
    hs = T[1]; q = hs.modifiers.new('s', 'SUBSURF'); q.levels = 1; apply(hs); shade(hs, 180)
    T += [lathe([(.1512, .135), (.1535, .137), (.1535, .222), (.1512, .224)], M['red'], n=52), lathe([(.1512, .122), (.1528, .123), (.1528, .129), (.1512, .130)], M['red'], n=52), lathe([(.1512, .229), (.1528, .230), (.1528, .236), (.1512, .237)], M['red'], n=52), cyl(.138, .006, M['cocoa'], (0, .272, 0), n=36)]
    for i in range(13):
        a = i / 13 * math.tau; V = []
        for du, dv in ((-1, 0), (0, -1), (1, 0), (0, 1)): b = a + du * .135; V.append(P(.1548 * math.cos(b), .1795 + dv * .031, .1548 * math.sin(b)))
        T.append(raw('dia', V, [(0, 1, 2, 3)], M['cream']))
    for (x, z, ry, s) in ((-.045, .03, .3, .056), (.055, -.02, 1.0, .052), (.0, -.075, 1.8, .042)): T.append(box(s * 1.25, s, s, M['marsh'], (x, .287, z), (.1, ry, .08), bevel=.017, seg=3))
    O.append(finish(T, 'mug', ao=.0))
    O.append(bow((0, 0, 0), 1.0)); O[-1].name = 'bow'; s = sprig(.24, 58, .0042, 7); O.append(s); O[-1].name = 'sprig'
    O.append(ball(.032, M['berry'], n=14)); O[-1].name = 'berry'; k = pinecone((0, 0, 0), .052); k.name = 'pinecone'; O.append(k)
    V, F = [], []; pts = [(0, 0), (.035, .03), (.03, .06), (.055, .085), (.04, .115), (.05, .145), (.02, .17), (0, .20)]
    for x, y in pts: V += [P(-x, y, .010 + x * .35), P(0, y, 0), P(x, y, .010 + x * .35)]
    for i in range(7): F += [(3 * i, 3 * i + 1, 3 * i + 4, 3 * i + 3), (3 * i + 1, 3 * i + 2, 3 * i + 5, 3 * i + 4)]
    hl = raw('holly', V, F, M['leaf']); clean(hl); shade(hl, 180); O.append(hl)
    for o in O:
        if not o.data.uv_layers: box_uv(o)
    # small decorated fir for the foreground corners
    export(O, 'nook.glb')

elif PART == 'props':
    O = []
    def add(T, n, **k): O.append(finish(T, n, **k))
    add([lathe([(0, 0), (.19, 0), (.19, .05), (.13, .10), (.10, .16), (.075, .40), (.055, .46), (.05, .5), (.045, 2.1), (.075, 2.14), (.05, 2.2), (.10, 2.26), (.02, 2.28)], M['iron'], n=16)] + lantern((0, 2.45, 0), 1.75) + [ball(1, M['snow'], (0, 2.74, 0), (.19, .09, .19), n=12), ball(1, M['snow'], (0, .03, 0), (.34, .09, .30), n=12)], 'lamp', ao=.3)
    add([box(.14, .78, .14, M['beam'], (s, .36, 0), bevel=.03) for s in (0,)] + [ball(1, M['snow'], (0, .76, 0), (.10, .06, .10), n=8)] + [box(1.62, .10, .06, M['beam'], (.8, y, 0), (0, 0, .02 * (1 if y > .4 else -1)), bevel=.02) for y in (.26, .54)] + [ball(1, M['snow'], (.8, .60, 0), (.72, .035, .045), n=10)], 'fence', ao=.3)
    add([box(1.5, .07, .16, M['plank'], (0, .42, z), bevel=.02) for z in (-.18, 0, .18)] + [box(1.5, .13, .05, M['plank'], (0, y, .32), (.15, 0, 0), bevel=.02) for y in (.66, .84)] + [box(.09, .42, .50, M['beam'], (s * .62, .21, 0), bevel=.02) for s in (-1, 1)] + [box(.08, .56, .07, M['beam'], (s * .62, .66, .30), (.15, 0, 0), bevel=.02) for s in (-1, 1)] + [ball(1, M['snow'], (.1, .47, 0), (.62, .05, .22), n=12)], 'bench', ao=.3)
    add([box(.09, 1.05, .09, M['beam'], (0, .52, 0), bevel=.02), box(.30, .20, .46, M['red'], (0, 1.12, 0), bevel=.02), cyl(.15, .46, M['red'], (0, 1.22, 0), (math.pi / 2, 0, 0), n=18), box(.02, .16, .05, M['gold'], (.165, 1.25, .10), bevel=.004), ball(1, M['snow'], (0, 1.37, 0), (.16, .07, .25), n=12)], 'mailbox', ao=.3)
    for n, a, b in (('giftR', 'giftR', 'ribbon'), ('giftG', 'giftG', 'ribbonR'), ('giftC', 'giftC', 'ribbonR'), ('giftB', 'giftB', 'ribbon')): add([box(.6, .5, .6, M[a], (0, .25, 0), bevel=.018), box(.64, .11, .64, M[a], (0, .50, 0), bevel=.018), box(.10, .57, .652, M[b], (0, .283, 0), bevel=.004), box(.652, .57, .10, M[b], (0, .283, 0), bevel=.004), bow((0, .60, -.02), .62, (-.6, 0, 0), b)], n, ao=.3, samples=16)
    # special gift: open box + separate lid
    add([box(1.1, .04, 1.1, M['giftR'], (0, .02, 0), bevel=0)] + [box(1.1, .74, .04, M['giftR'], (0, .37, s * .53), bevel=.01) for s in (-1, 1)] + [box(.04, .74, 1.1, M['giftR'], (s * .53, .37, 0), bevel=.01) for s in (-1, 1)] + [box(.16, .75, .012, M['ribbon'], (0, .375, s * .555), bevel=0) for s in (-1, 1)] + [box(.012, .75, .16, M['ribbon'], (s * .555, .375, 0), bevel=0) for s in (-1, 1)], 'bigGift', ao=.4); add([box(1.18, .16, 1.18, M['giftR'], (0, .08, 0), bevel=.02), box(.17, .175, 1.19, M['ribbon'], (0, .082, 0), bevel=.004), box(1.19, .175, .17, M['ribbon'], (0, .082, 0), bevel=.004), bow((0, .24, -.02), 1.1, (-.5, 0, 0), 'ribbon')], 'bigLid', ao=.3)
    def rock(seed, s):
        bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1)
        for v in bm.verts: c = v.co.copy(); v.co *= 1 + .32 * noise.noise(c * 1.1 + Vector((seed, 0, 0))) + .10 * noise.noise(c * 3 + Vector((seed, 5, 0))); v.co.z *= .62
        r = from_bm('rock', bm, M['rock'], smooth=50); r.scale = (s[0], s[2], s[1]); bake_xf(r); return [r, snow_shell([ball(1, M['snow'], (0, .38 * s[1], 0), (.80 * s[0], .30 * s[1], .80 * s[2]), n=14), ball(1, M['snow'], (.2 * s[0], .5 * s[1], 0), (.5 * s[0], .22 * s[1], .5 * s[2]), n=12)], M['snow'], .08, dec=.3)]
    add(rock(1, (.9, .8, .75)), 'rockA', ao=.4); add(rock(7, (1.5, 1.3, 1.1)), 'rockB', ao=.4)
    q = random.Random(3); add([ball(.24, M['green'], (q.uniform(-.28, .28), .20 + q.uniform(0, .14), q.uniform(-.28, .28)), n=8) for _ in range(8)] + [snow_shell([ball(1, M['snow'], (q.uniform(-.24, .24), .44, q.uniform(-.24, .24)), (.26, .13, .26), n=10) for _ in range(5)], M['snow'], .05, dec=.35)] + [ball(.022, M['berry'], (.42 * math.cos(a), .28 + .1 * math.sin(a * 3), .42 * math.sin(a)), n=6) for a in [i * .7 for i in range(9)]], 'bush', ao=.0)
    def bare(seed):
        q = random.Random(seed); T = []
        def br(p, d, L, r, k):
            pts = [p];
            for i in range(3): d = (d + Vector((q.uniform(-.25, .25), q.uniform(-.02, .2), q.uniform(-.25, .25)))).normalized(); pts.append(pts[-1] + d * L / 3)
            T.append(tube(pts, r, M['bark'], n=6 if k > 1 else 4, radii=[r, r * .82, r * .66, r * .5]))
            if k: [br(pts[q.choice((1, 2, 3)) if k < 3 else 3 - (i % 2)], (d + Vector((q.uniform(-1, 1), q.uniform(-.1, .5), q.uniform(-1, 1)))).normalized(), L * q.uniform(.55, .78), r * .5, k - 1) for i in range(3)]
        br(Vector((0, -.1, 0)), Vector((0, 1, 0)), 1.5, .11, 3); return T
    add(bare(2), 'bareTree', ao=.0); add([(lambda a, l, h, d: tube([(math.cos(a) * (.03 + l * t ** 1.7), h * math.sin(t * d) / math.sin(min(d, 1.571)) - .03, math.sin(a) * (.03 + l * t ** 1.7)) for t in (0, .25, .5, .75, 1)], .0055, M['straw'], n=3))(R.uniform(0, 6.283), R.uniform(.12, .36), R.uniform(.22, .46), R.uniform(1.3, 2.25)) for _ in range(24)], 'grass', ao=.0)
    # arched footbridge: span 7 along x
    T = []; f = lambda x: 1.0 * math.cos(x / 3.7 * math.pi / 2)
    for i in range(27): x = -3.5 + i * 7 / 26; T.append(box(.245, .09, 2.1, M['plank'], (x, f(x) + .02 * R.uniform(-1, 1), 0), (0, 0, math.atan(-1.0 * math.pi / 7.4 * math.sin(x / 3.7 * math.pi / 2))), bevel=.02))
    for s in (-1, 1):
        T.append(tube([(x, f(x) - .16, s * .92) for x in np.linspace(-3.6, 3.6, 13)], .11, M['beam'], n=6)); T.append(tube([(x, f(x) + .80, s * 1.02) for x in np.linspace(-3.5, 3.5, 13)], .055, M['beam'], n=6)); T.append(tube([(x, f(x) + .44, s * 1.02) for x in np.linspace(-3.5, 3.5, 13)], .035, M['beam'], n=5)); T.append(tube([(x, f(x) + .85, s * 1.02) for x in np.linspace(-3.4, 3.4, 13)], .05, M['snow'], n=6))
        for x in np.linspace(-3.5, 3.5, 7): T.append(box(.15, 1.05, .15, M['beam'], (x, f(x) + .42, s * 1.02), bevel=.025)); T.append(ball(1, M['snow'], (x, f(x) + .97, s * 1.02), (.10, .06, .10), n=8))
    for s in (-1, 1): T.append(box(.9, .9, 2.5, M['stone'], (s * 3.75, -.42, 0), bevel=.08))
    add(T, 'bridge', ao=.5)
    add([cyl(.62, .10, M['frost'], (0, .02, 0), n=28, bevel=.03), cyl(.44, .13, M['icewater'], (0, .012, 0), n=28)], 'icehole', ao=.0); add([cyl(.24, .05, M['plank'], (0, .42, 0), n=16, bevel=.012)] + [tube([(.1 * math.cos(a), .42, .1 * math.sin(a)), (.22 * math.cos(a), 0, .22 * math.sin(a))], .022, M['beam'], n=6) for a in (0, 2.1, 4.2)] + [tube([(.55, .0, .2), (.5, .55, .1), (.2, 1.15, -.35)], .014, M['beam'], n=6), box(.34, .26, .26, M['giftB'], (-.55, .13, .1), bevel=.03)], 'icestool', ao=.3)
    # lookout deck with railing
    T = [box(4.2, .14, .33, M['plank'], (0, .07, -1.5 + i * .34), bevel=.02) for i in range(10)] + [box(.14, 1.0, .14, M['beam'], (x, .55, z), bevel=.025) for x, z in ((-2, -1.55), (-1, -1.55), (0, -1.55), (1, -1.55), (2, -1.55), (-2, -.3), (2, -.3), (-2, 1.0), (2, 1.0))] + [box(4.2, .09, .10, M['beam'], (0, 1.03, -1.55), bevel=.02)] + [box(.10, .09, 2.7, M['beam'], (s * 2, 1.03, -.25), bevel=.02) for s in (-1, 1)] + [ball(1, M['snow'], (0, 1.09, -1.55), (2.0, .05, .08), n=12)]; add(T, 'lookout', ao=.4)
    st = [(math.cos(a) * r, math.sin(a) * r) for i in range(10) for a, r in ((math.pi / 2 + i * math.pi / 5, .5 if i % 2 == 0 else .225),)]
    V = [P(x, y, 0) for x, y in st] + [P(0, 0, .15), P(0, 0, -.15)]; s = raw('star0', V, [(i, (i + 1) % 10, 10) for i in range(10)] + [((i + 1) % 10, i, 11) for i in range(10)], M['bulbglow']); clean(s); b = s.modifiers.new('b', 'BEVEL'); b.width = .035; b.segments = 2; apply(s); shade(s, 30); add([s], 'star', ao=.0)
    add([cyl(.10, .02, M['brass'], (0, .01, 0), n=16), cyl(.045, .20, M['wax'], (0, .12, 0), n=12)], 'smallCandle', ao=.0); add([box(.12, 1.5, .12, M['beam'], (0, .75, 0), bevel=.03)] + [prism([(-.1, -.11), (.62, -.11), (.78, 0), (.62, .11), (-.1, .11)], .05, M['plank'], (0, y, .06), (0, a, 0), bevel=.01) for y, a in ((1.35, .3), (1.05, 2.6))] + [ball(1, M['snow'], (0, 1.52, 0), (.11, .06, .11), n=8)], 'signpost', ao=.3)
    f = snow_shell([ball(1, M['giftB'], (0, 0, 0), (.09, .12, .28), n=14), ball(1, M['giftB'], (0, .02, -.30), (.02, .12, .10), n=10), ball(1, M['giftB'], (0, .12, .0), (.015, .06, .10), n=8)], M['giftB'], .018, disp=0, dec=.35, smooth_it=3); add([f] + [ball(.018, M['marsh'], (s * .062, .03, .19), n=8) for s in (-1, 1)], 'fish', ao=.0)
    add([box(.56, .44, .04, M['gold'], (0, .3, 0), bevel=.015), box(.05, .3, .05, M['beam'], (0, .13, -.10), (.5, 0, 0), bevel=.01)], 'easel', ao=.0)
    export(O, 'props.glb')

elif PART == 'trees':
    # card conifers: drooping fronds textured with a needle sprite (alpha tested), a dark core of needles, and soft drifts that lie along the branches
    def frond(V, F, U, o, yaw, L, W, droop, up, roll=0):
        c, s = math.cos(yaw), math.sin(yaw); N = 3; k = len(V)
        for i in range(N + 1):
            t = i / N; r = L * t; y = up * t - droop * t * t
            for j, q in enumerate((-1, 0, 1)): lx = q * W * (.55 + .45 * math.sin(min(1, t * 1.3 + .1) * math.pi * .8)); yy = o.y + y - abs(q) * W * .26 + q * roll * W; V.append(P(o.x + c * r - s * lx, yy, o.z + s * r + c * lx)); U.append((t, .5 + q * .5))
        for i in range(N):
            for j in range(2): a = k + i * 3 + j; F.append((a, a + 1, a + 4, a + 3))
    def drift(V, F, A, o, yaw, L, droop, up, roll, t0, t1, wide, th, q, n, m):
        """Snow lying along one frond: n - 1 rings of m + 1 points follow the droop, swell in the middle, close to a round tip and tuck their lip under the edge."""
        c, s = math.cos(yaw), math.sin(yaw); k = len(V); sway = q.uniform(-.14, .14) * wide
        def put(t, x, h, a): r = L * t; V.append(P(o.x + c * r - s * x, o.y + up * t - droop * t * t - abs(x) * .30 + roll * x * .8 + h, o.z + s * r + c * x)); A.append(a)
        put(t0, 0, th * .10, .7)
        for i in range(1, n):
            g = i / n * math.pi; t = t0 + (t1 - t0) * (.5 - .5 * math.cos(g)); e = math.sin(g); h = th * e ** .7 * q.uniform(.85, 1.15); wl, wr = (wide * e ** .9 * (1.08 - .22 * i / n) * q.uniform(.86, 1.14) for _ in (0, 1))
            for j in range(m + 1): f = math.radians(-34 + 248 * j / m); x = math.cos(f); put(t, x * (wr if x > 0 else wl) + sway * e, h * math.sin(f) + .004, .34 + .66 * max(0, min(1, .45 + 1.1 * math.sin(f))))
        put(t1, 0, th * .10, .7); e0 = k + 1; e1 = len(V) - 1; z = e0 + (n - 2) * (m + 1)
        for i in range(n - 2):
            for j in range(m): a = e0 + i * (m + 1) + j; F.append((a + m + 1, a + m + 2, a + 1, a))
        for j in range(m): F.append((e0 + j, e0 + j + 1, k)); F.append((z + j + 1, z + j, e1))
    def conifer(name, H, Rb, tiers, per, snow, seed, trunk=.09, lowest=.10, far=False):
        big = name == 'bigTree'; ks = .62 if big else 1.0; small = min(1, H / 4); q = random.Random(seed); V, F, U = [], [], []; SV, SF, SA = [], [], []; span = .94 - lowest
        level = lambda t: H * (lowest + span * (t if big else 1 - (1 - t) ** 1.22)); reach = lambda t: Rb * (1 - t) ** .86 + Rb * .05
        for i in range(tiers):
            t = i / (tiers - 1); y = level(t); h = (y / H - lowest) / span; r = reach(h); n = max(4, round(per * (1 - h * .62)))
            for k in range(n):
                a = (k + .5 * (i % 2) + q.uniform(-.22, .22)) / n * math.tau; L = r * q.uniform(.86, 1.12); W = L * q.uniform(.40, .50) + .05; dr = L * q.uniform(.40, .60); up = L * .12; roll = q.uniform(-.2, .2); o = Vector((0, y, 0)); frond(V, F, U, o, a, L, W, dr, up, roll)
                if q.random() < snow: nn, mm = (4, 4) if far else (5, 5) if big or H < 2 else (7, 6) if y < 3.3 else (5, 4); drift(SV, SF, SA, o, a, L, dr, up, roll, q.uniform(.45, .60) if big else q.uniform(.20, .40), q.uniform(.88, 1.02), (W * q.uniform(.44, .62) + .05 * small) * ks, (L * .085 + .025 * small) * q.uniform(.85, 1.25) * ks, q, nn, mm)
        for k in range(5): frond(V, F, U, Vector((0, H * .90, 0)), k / 5 * math.tau, H * .055, H * .02, H * .035, H * .03)
        for k in range(3):                                                  # the leader: three crossed upright sprays end the tree in a soft point
            a = k / 3 * math.pi; b = len(V); V += [P(s * math.cos(a) * H * .034, H * y, s * math.sin(a) * H * .034) for y, s in ((.80, -1), (.80, 1), (1.0, 1), (1.0, -1))]; U += [(.02, 0), (.02, 1), (1, 1), (1, 0)]; F.append((b, b + 1, b + 2, b + 3))
        kc = len(V)
        if not big:                                                         # shaggy needles close to the trunk: the tree reads as one volume, not as plates on a pole
            nc, C = 6, max(3, round(tiers * .45))
            for i in range(C):
                t = i / C * .80; y0 = H * (lowest + span * t); y1 = y0 + H * span / C * 1.25; r = reach(t) * .42; b = len(V); tw = q.uniform(0, 1)
                for yy, rr, u in ((y0, r, .95), (y1, r * .30, .10)):
                    for k in range(nc + 1): a = (k + tw) / nc * math.tau; V.append(P(math.cos(a) * rr, yy, math.sin(a) * rr)); U.append((u, .22 + .56 * (k % 2)))
                for k in range(nc): F.append((b + k, b + k + 1, b + nc + 2 + k, b + nc + 1 + k))
        if far:                                                             # the light version keeps its trunk in the needle material (the brown rib of the sprite): one draw call less per grove
            b = len(V); rt = H * trunk * .55
            for k in range(6): a = k / 6 * math.tau; V += [P(math.cos(a) * rt, -.05, math.sin(a) * rt), P(math.cos(a) * rt * .35, H * .62, math.sin(a) * rt * .35)]; U += [(.12, .5), (.80, .5)]
            for k in range(6): j = (k + 1) % 6; F.append((b + 2 * k, b + 2 * j, b + 2 * j + 1, b + 2 * k + 1))
        me = raw(name + 'f', V, F, M['sprig']); uv = me.data.uv_layers.new(name='UVMap')
        for l in me.data.loops: uv.data[l.index].uv = U[l.vertex_index]
        me.data.attributes.new('ao0', 'FLOAT', 'POINT').data.foreach_set('value', [-1.0 if i < kc else .40 for i in range(len(V))]); shade(me, 180); T = [me]
        if not far: tk = cyl(H * trunk * .55, H * .94, M['bark'], (0, H * .45, 0), r2=H * .008, n=8); box_uv(tk); T.append(tk)
        sn = raw('drifts', SV, SF, M['snowTree']); shade(sn, 180); sn.data.attributes.new('ao0', 'FLOAT', 'POINT').data.foreach_set('value', SA); box_uv(sn); T.append(sn)
        if name.startswith('pine'):                                     # drift gathered around the foot of the trunk
            q_ = H * trunk * .55; b = ball(1, M['snowTree'], (0, -.62, 0), (q_ * 1.7 + .16, q_ * .30 + .72, q_ * 1.65 + .16), n=8 if far else 12); box_uv(b); T.append(b)
        o = join(T, name); given = [d.value for d in o.data.attributes['ao0'].data]
        # normals point outward from the trunk so foliage shades as one soft volume; COLOR = inner occlusion
        a = o.data.color_attributes.new('AO', 'FLOAT_COLOR', 'POINT'); sp = {i for i, m in enumerate(o.data.materials) if m.name == 'sprig'}; fv = {v for p in o.data.polygons if p.material_index in sp for v in p.vertices}; nn = [v.normal.copy() for v in o.data.vertices]
        for v in o.data.vertices:
            ph = v.co.z / H; rr = max(.05, Rb * max(.04, 1 - (ph - lowest)) ** .86); rad = min(1, math.hypot(v.co.x, v.co.y) / rr); g = given[v.index] if given[v.index] > 0 else .30 + .70 * rad ** 1.2 if v.index in fv else 1.0 if rad > .12 else .5; a.data[v.index].color = (g, g, g, 1)
            if v.index in fv: nn[v.index] = Vector((v.co.x, v.co.y, H * .16 + .2 * math.hypot(v.co.x, v.co.y))).normalized()
        o.data.attributes.remove(o.data.attributes['ao0']); o.data.normals_split_custom_set_from_vertices(nn); o.data.color_attributes.active_color = o.data.color_attributes['AO']; print('ASSET', name, tris(o)); return o
    O = [conifer('pineA', 6.2, 1.85, 11, 11, .43, 1), conifer('pineB', 7.6, 1.95, 13, 10, .40, 2, lowest=.16), conifer('pineC', 4.0, 1.40, 9, 10, .45, 3), conifer('pineTall', 12.5, 2.5, 13, 10, .42, 4, trunk=.075, lowest=.34), conifer('pineLow', 6.4, 2.0, 9, 7, .55, 5, far=True), conifer('pineTallLow', 12.5, 2.5, 9, 7, .55, 5, trunk=.075, lowest=.34, far=True), conifer('bigTree', 8.6, 3.05, 22, 21, .10, 6, lowest=.13, trunk=.11), conifer('miniTree', 1.0, .36, 9, 10, .50, 8, lowest=.12), conifer('shrub', .72, .62, 5, 11, .72, 9, lowest=.10)]
    export(O, 'trees.glb')
