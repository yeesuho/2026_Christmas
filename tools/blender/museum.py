"""Museum architecture, artwork frames and baked daylight.
blender -b --factory-startup -P museum.py -- front|room|frame
`front` bakes the wall you face (high density), `room` everything else, `frame` exports the hero frame."""
import sys, os, math, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
PART = sys.argv[sys.argv.index('--') + 1]
CARD = (1.16, 1.16 * 941 / 1672); BORDER = .17; ART_Y = 1.47
reset()
WALL = mat('wall', (.33, .045, .038), .82); FLOOR = mat('oakfloor', (.42, .23, .10), .42); OAK = mat('oak', (.27, .115, .035), .45); WHITE = mat('trimwhite', (.78, .74, .68), .8)
SKY = mat('skyglass', (1, 1, 1), 1, 0, 0); GOLD = mat('gold', (.62, .40, .14), .4, .9); LABEL = mat('label', (.86, .85, .82), .8); LEATHER = mat('leather', (.09, .045, .03), .5); METAL = mat('blackmetal', (.05, .05, .05), .4, .8)

def sweep_frame(w, h, prof, m, seg, ribs=None, name='frame'):
    """Mitred rectangular sweep. prof: [(outward, height)]; ribs: (first, last, pitch, amplitude) fluting across the cove."""
    V, F = [], []
    for side in range(4):
        L, H = (w, h) if side % 2 == 0 else (h, w); n = max(1, int(L / seg)); base = len(V); k = len(prof)
        for i in range(n + 1):
            t = -1 + 2 * i / n
            for q, (d, z) in enumerate(prof):
                s = t * (L / 2 + d)
                if ribs and ribs[0] <= q <= ribs[1]:
                    e = max(0, 1 - max(0, abs(s) - (L / 2 - .02)) / .05); z += ribs[3] * (abs(math.sin(math.pi * s / ribs[2])) - .4) * min(1, e + .25) * math.sin(math.pi * (q - ribs[0] + .5) / (ribs[1] - ribs[0] + 1))
                x, y = s, -(H / 2 + d)
                for _ in range(side): x, y = -y, x
                V.append((x, -z, y))
        for i in range(n):
            for q in range(k - 1): a = base + i * k + q; F.append((a, a + k, a + k + 1, a + 1))
    o = raw(name, V, F, m); clean(o, 1e-6); shade(o, 38); return o

SIMPLE = [(0, .012), (.012, .018), (.03, .02), (.036, .03), (.05, .03), (.06, .024), (.085, .035), (.105, .058), (.12, .066), (.132, .06), (.135, 0)]
# (texture, width, height, wall, along, centre height)
ART = [('p2', 1.62, 1.10, 'L', .2, 1.62), ('p4', .95, 1.25, 'L', 3.1, 1.66), ('p5', 1.70, 1.26, 'L', 6.5, 1.66),
       ('p7', 1.20, .93, 'B', -4.2, 1.62), ('p1', 3.30, 2.06, 'B', .2, 2.05), ('p8', 1.12, 1.12, 'B', 4.4, 1.62),
       ('p3', 1.55, 1.03, 'R', .3, 1.62), ('p6', 1.05, .89, 'R', 8.4, 1.6), ('p5m', 1.9, 1.41, 'N', 5.4, 1.75), ('p8m', 1.0, 1.0, 'N', 8.2, 1.62), ('p2m', 1.3, .88, 'N', 2.2, 1.62)]
def place(o, wall, along, y, off=0.0):
    X = {'L': (P(-7 + off, y, along), math.pi / 2), 'B': (P(along, y, 10 - off), math.pi), 'R': (P(7 - off, y, along), -math.pi / 2), 'N': (P(14 - off, y, along), -math.pi / 2), 'F': (P(along, y, -3 + off), 0)}[wall]
    o.matrix_world = Matrix.Translation(X[0]) @ Matrix.Rotation(X[1], 4, 'Z') @ o.matrix_world
def quad(w, h, m, name):
    o = raw(name, [(-w / 2, 0, -h / 2), (w / 2, 0, -h / 2), (w / 2, 0, h / 2), (-w / 2, 0, h / 2)], [(0, 1, 2, 3)], m); uv = o.data.uv_layers.new(name='UVMap')
    for l, c in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))): l.uv = c
    return o
def base(x0, z0, x1, z1):
    """Oak skirting with a moulded cap along a wall run; the room is on the left of the direction of travel."""
    d = Vector((x1 - x0, z1 - z0)); L = d.length; d /= L; n = Vector((-d.y, d.x)); V, F = [], []
    prof = [(0, .40), (.022, .40), (.034, .392), (.038, .378), (.030, .362), (.020, .352), (.022, .338), (.018, .33), (.018, .16), (.022, .154), (.022, .0)]
    for t in (0, L):
        for o_, y in prof: V.append(P(x0 + d.x * t + n.x * o_, y, z0 + d.y * t + n.y * o_))
    k = len(prof)
    for q in range(k - 1): F.append((q, q + 1, k + q + 1, k + q))
    o = raw('base', V, F, OAK); q = P(n.x, 0, n.y)
    if sum(p.normal.dot(q) * p.area for p in o.data.polygons) < 0: o.data.flip_normals()
    shade(o, 30); return o
def plane(a, b, c, d, m, name='plane'): return raw(name, [P(*a), P(*b), P(*c), P(*d)], [(0, 1, 2, 3)], m)

if PART == 'frame':
    w, h = CARD
    prof = [(-.004, .004), (0, .012), (.004, .017), (.010, .018), (.030, .020), (.034, .023), (.036, .028), (.043, .028), (.046, .024)] + [(.049 + .080 * t, .024 + .062 * (1 - math.cos(t * math.pi / 2)) ** .9) for t in [i / 9 for i in range(10)]] + [(.132, .092), (.137, .096), (.146, .097), (.153, .092), (.157, .094), (.163, .092), (.168, .084), (.17, .07), (.17, 0)]
    fr = sweep_frame(w, h, prof, GOLD, .0024, (10, 18, .0135, .0085))
    beads = []
    for side, L in ((0, w), (1, h)):
        n = int(L / .0118)
        for i in range(n):
            s = -L / 2 + (i + .5) * L / n
            for sg in (-1, 1):
                H = (h if side == 0 else w) / 2 + .0395; x, y = (s, sg * H) if side == 0 else (sg * H, s); beads.append((x, -.0285, y))
    bm = bmesh.new()
    for b in beads: bmesh.ops.create_icosphere(bm, subdivisions=1, radius=.0044, matrix=Matrix.Translation(b))
    bd = from_bm('beads', bm, GOLD, smooth=180); parts = [fr, bd]
    # acanthus corner: leaves fan out of the corner and climb the cove
    def cove(d): t = max(0, min(1, (d - .049) / .08)); return .026 + .062 * (1 - math.cos(t * math.pi / 2)) ** .9
    lobes = []
    for s in (-1, 1):
        for k in range(6):
            a = math.radians(45 + s * (6 + k * 7.5)); L = (.118, .108, .096, .082, .068, .056)[k]
            for j in range(26):
                t = j / 25; r = .012 + L * t; x = .150 - r * math.cos(a) * 1.0; y = .150 - r * math.sin(a) * 1.0; d = max(min(x, 1), min(y, 1)); d = max(x, y); z = cove(d) + .006 + .007 * math.sin(t * math.pi) + (.008 * max(0, t - .8) / .2)
                lobes.append((x, y, z, .0125 * math.sin(math.pi * (.22 + .74 * t)) ** .7 + .0015))
    lobes += [(.150, .150, .101, .013), (.139, .139, .098, .010), (.124, .124, .090, .009)]
    bm = bmesh.new()
    for x, y, z, r in lobes: bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r, matrix=Matrix.Translation((x, -z, y)))
    lf = from_bm('leaf', bm, GOLD); r = lf.modifiers.new('r', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = .0016; sm = lf.modifiers.new('s', 'SMOOTH'); sm.iterations = 2; sm.factor = .4; dc = lf.modifiers.new('d', 'DECIMATE'); dc.ratio = .16; apply(lf); lf.data.materials.clear(); lf.data.materials.append(GOLD); shade(lf, 180)
    for sx in (-1, 1):
        for sy in (-1, 1):
            c = dup(lf)
            for v in c.data.vertices: v.co = Vector((sx * (w / 2 + v.co.x), v.co.y, sy * (h / 2 + v.co.z)))
            bm = bmesh.new(); bm.from_mesh(c.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(c.data); bm.free(); parts.append(c)
    bpy.data.objects.remove(lf)
    parts.append(box(w + .30, h + .30, .02, mat('darkwood', (.05, .025, .012), .8), (0, 0, .006), bevel=0)); parts.append(box(.17, .026, .004, GOLD, (0, -h / 2 - .02, .0215), bevel=.001))
    o = join(parts, 'HeroFrame'); box_uv(o, 1.0); bake_ao([o], .06, 32, .12); export([o], 'frame.glb'); sys.exit()

# ---------------------------------------------------------------- architecture (always complete, so both bakes see the same light)
front, room, art, noBake = [], [], [], []
fw = plane((-7, 0, -3), (7, 0, -3), (7, 6, -3), (-7, 6, -3), WALL, 'frontwall'); front.append(fw); front.append(base(-7, -3, 7, -3))
fl = plane((-7, 0, 10), (7, 0, 10), (7, 0, -3), (-7, 0, -3), FLOOR, 'floor'); room.append(fl)
room.append(plane((-7, 0, 10), (-7, 0, -3), (-7, 6, -3), (-7, 6, 10), WALL)); room.append(plane((7, 0, 10), (-7, 0, 10), (-7, 6, 10), (7, 6, 10), WALL))
D0, D1, DH = 3.7, 6.3, 3.4                                                 # doorway on the right, behind the viewer
for z0, z1, y0 in ((-3, D0, 0), (D1, 10, 0), (D0, D1, DH)): room.append(plane((7, y0, z0), (7, y0, z1), (7, 6, z1), (7, 6, z0), WALL)); room.append(plane((7.45, y0, z1), (7.45, y0, z0), (7.45, 6, z0), (7.45, 6, z1), WALL))
room += [base(-7, 10, -7, -3), base(7, 10, -7, 10), base(7, -3, 7, D0 - .14), base(7, D1 + .14, 7, 10)]
for z in (D0 - .06, D1 + .06): room.append(box(.55, DH + .06, .16, OAK, (7.225, DH / 2, z), bevel=.015))
room.append(box(.55, .18, D1 - D0 + .30, OAK, (7.225, DH + .03, (D0 + D1) / 2), bevel=.015)); room.append(plane((7, .001, D1), (7.45, .001, D1), (7.45, .001, D0), (7, .001, D0), OAK))
# next gallery
room += [plane((7.45, 0, 10), (14, 0, 10), (14, 0, 0), (7.45, 0, 0), FLOOR), plane((14, 0, 0), (14, 0, 10), (14, 6, 10), (14, 6, 0), WALL), plane((7.45, 0, 0), (14, 0, 0), (14, 6, 0), (7.45, 6, 0), WALL), plane((14, 0, 10), (7.45, 0, 10), (7.45, 6, 10), (14, 6, 10), WALL), base(14, 0, 14, 10), base(7.45, 0, 14, 0), base(14, 10, 7.45, 10)]
def ceiling(x0, x1, z0, z1, sx0, sx1, sz0, sz1):
    for a in ((x0, x1, z0, sz0), (x0, x1, sz1, z1), (x0, sx0, sz0, sz1), (sx1, x1, sz0, sz1)): room.append(plane((a[0], 6, a[2]), (a[1], 6, a[2]), (a[1], 6, a[3]), (a[0], 6, a[3]), WHITE, 'ceil'))
    for a, b in (((sx0, sz0), (sx1, sz0)), ((sx1, sz0), (sx1, sz1)), ((sx1, sz1), (sx0, sz1)), ((sx0, sz1), (sx0, sz0))): room.append(plane((a[0], 6, a[1]), (b[0], 6, b[1]), (b[0], 7, b[1]), (a[0], 7, a[1]), WHITE, 'well'))
    noBake.append(plane((sx0, 7, sz0), (sx1, 7, sz0), (sx1, 7, sz1), (sx0, 7, sz1), SKY, 'glass'))
    n = round((sx1 - sx0) / 1.0); m = round((sz1 - sz0) / 1.0)
    for i in range(n + 1): room.append(box(.05, .09, sz1 - sz0, WHITE, (sx0 + i * (sx1 - sx0) / n, 6.72, (sz0 + sz1) / 2), bevel=0))
    for j in range(m + 1): room.append(box(sx1 - sx0, .07, .05, WHITE, ((sx0 + sx1) / 2, 6.72, sz0 + j * (sz1 - sz0) / m), bevel=0))
    # stepped cornice
    for k, (dy, dd) in enumerate(((5.93, .20), (5.83, .13), (5.74, .07))):
        for (cx, cz, w, d) in (((x0 + x1) / 2, z0 + dd / 2, x1 - x0, dd), ((x0 + x1) / 2, z1 - dd / 2, x1 - x0, dd), (x0 + dd / 2, (z0 + z1) / 2, dd, z1 - z0), (x1 - dd / 2, (z0 + z1) / 2, dd, z1 - z0)): room.append(box(w, .10, d, WHITE, (cx, dy, cz), bevel=.02))
ceiling(-7, 7, -3, 10, -4.4, 4.4, -.4, 7.4); ceiling(7.45, 14, 0, 10, 8.8, 12.7, 2, 8)
# lighting track with small spotlights below the skylight
for z in (-.75, 7.75): room.append(box(8.6, .035, .035, METAL, (0, 5.55, z), bevel=.005))
for x in (-4.75, 4.75): room.append(box(.035, .035, 7.6, METAL, (x, 5.55, 3.5), bevel=.005))
for x in (-3, -1, 1, 3): room.append(cyl(.05, .17, METAL, (x, 5.44, -.80), (.65, 0, 0), n=12)); room.append(cyl(.05, .17, METAL, (x, 5.44, 7.80), (-.65, 0, 0), n=12))
for z in (.4, 2.9, 6.4): room.append(cyl(.05, .17, METAL, (-4.8, 5.44, z), (0, 0, .65), n=12)); room.append(cyl(.05, .17, METAL, (4.8, 5.44, z), (0, 0, -.65), n=12))
for x in (-4.4, 4.4):
    for z in (-.4, 7.4): room.append(cyl(.008, .5, METAL, (x * 1.03, 5.8, z), n=6))
# bench, slightly off the axis
BX, BZ = 1.0, 5.1
room.append(box(1.9, .10, .52, LEATHER, (BX, .43, BZ), bevel=.03, seg=3)); room.append(box(1.84, .05, .46, OAK, (BX, .355, BZ), bevel=.008))
for sx in (-.78, .78):
    for sz in (-.17, .17): room.append(box(.07, .335, .07, OAK, (BX + sx, .1675, BZ + sz), bevel=.008))
for n, w, h, wall, along, y in ART:
    f = sweep_frame(w, h, SIMPLE if w < 3 else [(a * 1.7, b * 1.5) for a, b in SIMPLE], GOLD, .2); place(f, wall, along, y, .004); room.append(f)
    q = quad(w, h, mat('art_' + n, (.25, .22, .16), .5), 'art'); place(q, wall, along, y, .012); art.append(q)
    l = box(.15, .19, .006, LABEL, bevel=.0); bake_xf(l); place(l, wall, along + (w / 2 + .42) * {'L': -1, 'B': -1, 'R': 1, 'N': 1}[wall], 1.32, .004); room.append(l)
    for s in (-1, 1): c = cyl(.0022, 5.7 - y - h / 2, METAL, (s * w * .36, (5.7 - y - h / 2) / 2 + h / 2 + .1, 0), n=5); bake_xf(c); place(c, wall, along, y, .014); room.append(c)
for s in (-1, 1): front.append(cyl(.0024, 5.72 - ART_Y - CARD[1] / 2 - BORDER, METAL, (s * .52, (5.72 + ART_Y + CARD[1] / 2 + BORDER) / 2, -2.985), n=6)); front.append(cyl(.007, .022, METAL, (s * .52, ART_Y + CARD[1] / 2 + BORDER + .006, -2.985), n=8))
proxy = box(CARD[0] + 2 * BORDER, CARD[1] + 2 * BORDER, .085, GOLD, (0, ART_Y, -2.955), bevel=0)      # casts the hero frame's shadow into the bake

bpy.context.view_layer.update()
F = join(front, 'Front'); R = join(room, 'Room'); G = join(noBake, 'Skylight')
for o in art: bake_xf(o)
for o in (F, R): box_uv(o, 1.0)
# flat floor planks must run the same way everywhere
def lmuv(o, margin):
    uv = o.data.uv_layers.new(name='LM'); o.data.uv_layers.active = uv; bpy.context.view_layer.objects.active = o; o.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=margin, area_weight=0, scale_to_bounds=False); bpy.ops.object.mode_set(mode='OBJECT'); o.select_set(False)
# ---------------------------------------------------------------- daylight + warm gallery lights
S = bpy.context.scene; S.world = bpy.data.worlds.new('w'); S.world.use_nodes = True; S.world.node_tree.nodes['Background'].inputs[1].default_value = 0
def area(at, sx, sz, watts, col, rot): L = bpy.data.lights.new('a', 'AREA'); L.shape = 'RECTANGLE'; L.size = sx; L.size_y = sz; L.energy = watts; L.color = col; o = bpy.data.objects.new('a', L); S.collection.objects.link(o); o.location = P(*at); o.rotation_euler = rot; return o
area((0, 6.95, 3.5), 8.6, 7.6, 900, (.93, .96, 1.0), (0, 0, 0)); area((10.7, 6.95, 5), 3.8, 5.8, 400, (.93, .96, 1), (0, 0, 0))
def wash(at, to, watts, size=.5, ang=95): L = bpy.data.lights.new('s', 'SPOT'); L.energy = watts; L.color = (1, .86, .70); L.spot_size = math.radians(ang); L.spot_blend = 1; L.shadow_soft_size = size; o = bpy.data.objects.new('s', L); S.collection.objects.link(o); o.location = P(*at); o.rotation_euler = (P(*to) - P(*at)).to_track_quat('-Z', 'Y').to_euler()
for x in (-5, -2.5, 0, 2.5, 5): wash((x, 5.35, -.7), (x, 1.5, -3), 120, .22)
for z in (.2, 3.1, 6.5): wash((-4.6, 5.35, z), (-7, 1.5, z), 110)
for z in (.3, 8.4): wash((4.6, 5.35, z), (7, 1.5, z), 110)
for x in (-4.2, -.8, 1.2, 4.4): wash((x, 5.35, 7.7), (x, 1.7, 10), 120)
for z in (2.2, 5.4, 8.2): wash((12, 5.3, z), (14, 1.6, z), 110)

o, size, name = (F, 1024, 'lm_front') if PART == 'front' else (R, 2048, 'lm_room')
lmuv(o, .004 if PART == 'front' else .0015)
img = bpy.data.images.new(name, size, size, float_buffer=True)
for s in o.material_slots: nt = s.material.node_tree; n = nt.nodes.new('ShaderNodeTexImage'); n.image = img; nt.nodes.active = n
use_gpu(192 if PART == 'front' else 160); S.cycles.max_bounces = 6; S.cycles.use_adaptive_sampling = True; S.cycles.adaptive_threshold = .03
S.render.bake.use_pass_direct = True; S.render.bake.use_pass_indirect = True; S.render.bake.use_pass_color = False; S.render.bake.margin = 6
bpy.context.view_layer.objects.active = o; bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.ops.object.bake(type='DIFFUSE')
px = np.empty(size * size * 4, np.float32); img.pixels.foreach_get(px); px = px.reshape(size, size, 4)[::-1, :, :3].copy(); print('LM range', px.max(), np.percentile(px, 99), np.median(px[px > .01]))
# denoise-ish bilateral is unnecessary; store sqrt-encoded with a fixed scale so three.js can decode it exactly
SCALE = float(np.percentile(px, 99.7)); enc = np.clip(px / SCALE, 0, 1); srgb = np.where(enc <= .0031308, enc * 12.92, 1.055 * np.power(np.maximum(enc, 1e-6), 1 / 2.4) - .055); np.save(os.path.join(os.environ.get('LM_TMP', '.'), name + '.npy'), (srgb * 255 + .5).astype(np.uint8))
json.dump({'scale': SCALE}, open(os.path.join(os.environ.get('LM_TMP', '.'), name + '.json'), 'w'))
export([o] if PART == 'front' else [o, G] + art, 'museum_front.glb' if PART == 'front' else 'museum_room.glb')
