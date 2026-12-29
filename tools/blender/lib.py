"""Shared modelling helpers. Units are metres, Blender Z-up; the exporter converts to three.js Y-up
(three.x = x, three.y = z, three.z = -y). `P(x, y, z)` takes three.js coordinates."""
import bpy, bmesh, math, os, random
import numpy as np
from mathutils import Vector, Matrix, noise

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MODELS = os.path.join(ROOT, 'assets', 'raw'); TEX = os.path.join(ROOT, 'public', 'textures')
def P(x, y, z): return Vector((x, -z, y))
def reset(): bpy.ops.wm.read_factory_settings(use_empty=True); _M.clear(); random.seed(12)

_M = {}
def mat(name, color=(.8, .8, .8), rough=.7, metal=0.0, emit=0.0):
    """Materials are matched by name at runtime (src/core/Materials.ts); colours here are previews and bake albedo."""
    if name in _M: return _M[name]
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if emit: b.inputs['Emission Color'].default_value = (*color, 1); b.inputs['Emission Strength'].default_value = emit
    _M[name] = m; return m

def link(name, me, m=None, loc=None, rot=None, scale=None, smooth=None):
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    if m: o.data.materials.append(m)
    if loc is not None: o.location = loc
    if rot is not None: o.rotation_euler = rot
    if scale is not None: o.scale = scale
    if smooth is not None: shade(o, smooth)
    return o
def shade(o, angle=40):
    for p in o.data.polygons: p.use_smooth = angle > 0
    if 0 < angle < 180: o.data.set_sharp_from_angle(angle=math.radians(angle))
def from_bm(name, bm, *a, **k):
    me = bpy.data.meshes.new(name); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free(); return link(name, me, *a, **k)
def raw(name, V, F, *a, **k):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in V], [], F); me.validate(); me.update(); return link(name, me, *a, **k)

def box(sx, sy, sz, m, at=(0, 0, 0), rot=None, bevel=.02, seg=2, name='box', taper=1.0):
    """three.js sizes: sx wide, sy tall, sz deep; `at` is the centre."""
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        k = taper if v.co.z > 0 else 1; v.co = Vector((v.co.x * sx * k, v.co.y * sz * k, v.co.z * sy))
    b = min(bevel, min(sx, sy, sz) * .45)
    if b > 0: bmesh.ops.bevel(bm, geom=bm.edges[:], offset=b, segments=seg, profile=.5, affect='EDGES')
    return from_bm(name, bm, m, P(*at), rot3(rot), smooth=35)
def rot3(r):
    """three.js XYZ euler -> Blender euler for the same orientation."""
    if r is None: return None
    C = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0))); R = Matrix.Rotation(r[0], 3, 'X') @ Matrix.Rotation(r[1], 3, 'Y') @ Matrix.Rotation(r[2], 3, 'Z')
    return (C @ R @ C.transposed()).to_euler()
def cyl(r, h, m, at=(0, 0, 0), rot=None, r2=None, n=20, bevel=.0, name='cyl', smooth=40):
    bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=n, radius1=r, radius2=r if r2 is None else r2, depth=h)
    if bevel: bmesh.ops.bevel(bm, geom=[e for e in bm.edges if e.calc_face_angle(0) > .8], offset=bevel, segments=2, profile=.5, affect='EDGES')
    return from_bm(name, bm, m, P(*at), rot3(rot), smooth=smooth)
def ball(r, m, at=(0, 0, 0), scale=(1, 1, 1), n=16, rot=None, name='ball'):
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=n, v_segments=max(6, n // 2 + 2), radius=r)
    return from_bm(name, bm, m, P(*at), rot3(rot), (scale[0], scale[2], scale[1]), smooth=180)
def lathe(prof, m, at=(0, 0, 0), n=32, name='lathe', smooth=50, rot=None, close=False):
    """prof: [(radius, height)...] around the vertical axis."""
    V, F = [], []
    for i in range(n):
        a = i / n * math.tau
        V += [(r * math.cos(a), r * math.sin(a), h) for r, h in prof]
    k = len(prof)
    for i in range(n):
        j = (i + 1) % n
        for q in range(k - 1): F.append((i * k + q, j * k + q, j * k + q + 1, i * k + q + 1))
    o = raw(name, V, F, m, P(*at), rot3(rot)); clean(o); shade(o, smooth); return o
def clean(o, d=1e-5):
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=d); bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free()
def tube(path, r, m, n=8, name='tube', closed=False, radii=None):
    """path in three.js coordinates."""
    pts = [P(*p) for p in path]; V, F = [], []; N = len(pts); up = Vector((0, 0, 1))
    for i, p in enumerate(pts):
        t = (pts[(i + 1) % N] - pts[i - 1]) if closed else (pts[min(i + 1, N - 1)] - pts[max(i - 1, 0)]); t.normalize()
        s = t.cross(up); s = s.normalized() if s.length > 1e-3 else Vector((1, 0, 0)); u = s.cross(t).normalized(); q = r if radii is None else radii[i]
        for k in range(n): a = k / n * math.tau; V.append(p + (s * math.cos(a) + u * math.sin(a)) * q)
    for i in range(N if closed else N - 1):
        j = (i + 1) % N
        for k in range(n): l = (k + 1) % n; F.append((i * n + k, i * n + l, j * n + l, j * n + k))
    if not closed: F += [tuple(range(n))[::-1], tuple(range((N - 1) * n, N * n))]
    o = raw(name, V, F, m); clean(o); shade(o, 60); return o
def prism(poly, depth, m, at=(0, 0, 0), rot=None, bevel=.0, name='prism', holes=()):
    """Extrudes a 2D (x, y) outline along z (three.js), centred on `at`."""
    cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions = '2D'; cu.fill_mode = 'BOTH'; cu.extrude = depth / 2 - bevel; cu.bevel_depth = bevel; cu.bevel_resolution = 2; cu.offset = -bevel
    for ring in (poly, *holes):
        s = cu.splines.new('POLY'); s.points.add(len(ring) - 1); s.use_cyclic_u = True
        for p, (x, y) in zip(s.points, ring): p.co = (x, y, 0, 1)
    t = bpy.data.objects.new(name, cu); bpy.context.scene.collection.objects.link(t); dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(t.evaluated_get(dg)); bpy.data.objects.remove(t)
    me.transform(Matrix.Rotation(math.pi / 2, 4, 'X')); me.materials.clear(); o = link(name, me, m, P(*at), rot3(rot)); clean(o); shade(o, 35); return o
def arch(w, h, spring, n=24, x0=0, y0=0, k=1.0):
    """Arched outline: width w, total height h, straight up to `spring`, elliptic crown."""
    return [(x0 - w / 2, y0), (x0 + w / 2, y0)] + [(x0 + w / 2 * math.cos(a), y0 + spring + (h - spring) * math.sin(a) ** k) for a in np.linspace(0, math.pi, n)]

def snow_shell(objs, m, voxel=.07, up=.12, name='snow', smooth_it=6, disp=.04, freq=1.2, dec=.5):
    """Merges blobs into one soft drift: voxel remesh, relax, gentle noise."""
    o = join(objs, name); r = o.modifiers.new('r', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = voxel; r.use_smooth_shade = True
    s = o.modifiers.new('s', 'SMOOTH'); s.iterations = smooth_it; s.factor = .6
    if dec < 1: d = o.modifiers.new('d', 'DECIMATE'); d.ratio = dec
    apply(o);
    for v in o.data.vertices: v.co += v.normal * (noise.noise(v.co * freq) * disp)
    o.data.materials.clear(); o.data.materials.append(m); shade(o, 180); return o
def apply(o):
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.clear(); o.data = me
def bake_xf(o): o.data.transform(o.matrix_basis); o.matrix_basis.identity()
def join(objs, name):
    objs = [o for o in objs if o is not None]
    if len(objs) == 1: bake_xf(objs[0]); objs[0].name = name; return objs[0]
    bpy.context.view_layer.update()
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, selected_objects=objs): bpy.ops.object.join()
    o = objs[0]; o.name = name; o.data.name = name; bake_xf(o); return o
def dup(o, at=None, rot=None, scale=None):
    c = o.copy(); c.data = o.data.copy(); bpy.context.scene.collection.objects.link(c)
    if at is not None: c.location = P(*at)
    if rot is not None: c.rotation_euler = rot3(rot)
    if scale is not None: c.scale = (scale,) * 3 if isinstance(scale, (int, float)) else (scale[0], scale[2], scale[1])
    return c

def box_uv(o, scale=1.0, layer='UVMap'):
    """World-scale box projection so tiling textures keep one density; grain (u) follows each part's long side."""
    me = o.data; uv = me.uv_layers.get(layer) or me.uv_layers.new(name=layer); me.update()
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    par = list(range(len(me.vertices)))
    def f(i):
        while par[i] != i: par[i] = par[par[i]]; i = par[i]
        return i
    for e in me.edges: a, b = f(e.vertices[0]), f(e.vertices[1]); par[a] = b
    root = np.array([f(i) for i in range(len(par))]); ext = {}
    for r in np.unique(root): q = co[root == r]; ext[r] = (q.max(0) - q.min(0), random.random(), random.random())
    for p in me.polygons:
        n = p.normal; e, ju, jv = ext[root[p.vertices[0]]]; ax = max(range(3), key=lambda i: abs(n[i])); o2 = [i for i in range(3) if i != ax]; u, v = (o2[0], o2[1]) if e[o2[0]] >= e[o2[1]] else (o2[1], o2[0])
        for li in p.loop_indices: c = co[me.loops[li].vertex_index]; uv.data[li].uv = (c[u] / scale + ju, c[v] / scale + jv)

def use_gpu(samples=64):
    S = bpy.context.scene; S.render.engine = 'CYCLES'; S.cycles.samples = samples; S.cycles.use_denoising = True
    try:
        c = bpy.context.preferences.addons['cycles'].preferences; c.compute_device_type = 'CUDA'; c.get_devices()
        for d in c.devices: d.use = d.type == 'CUDA'
        S.cycles.device = 'GPU'
    except Exception as e: print('CPU bake', e)
def bake_ao(objs, dist=.5, samples=48, floor=.25):
    """Bakes ambient occlusion into the vertex colours (exported as COLOR_0)."""
    use_gpu(samples); S = bpy.context.scene; S.world = S.world or bpy.data.worlds.new('w'); S.world.light_settings.distance = dist
    for o in objs:
        a = o.data.color_attributes.get('AO') or o.data.color_attributes.new('AO', 'FLOAT_COLOR', 'POINT'); o.data.color_attributes.active_color = a; o.data.color_attributes.render_color_index = list(o.data.color_attributes).index(a)
        with bpy.context.temp_override(active_object=o, object=o, selected_objects=[o], selected_editable_objects=[o]): bpy.ops.object.bake(type='AO', target='VERTEX_COLORS', margin=0)
        n = len(o.data.vertices); c = np.empty(n * 4, np.float32); a.data.foreach_get('color', c); c = c.reshape(-1, 4); c[:, :3] = floor + (1 - floor) * np.clip(c[:, :3], 0, 1) ** .9; c[:, 3] = 1; a.data.foreach_set('color', c.ravel())
def tris(o): o.data.calc_loop_triangles(); return len(o.data.loop_triangles)
def export(objs, fname, anim=False):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    os.makedirs(MODELS, exist_ok=True); path = os.path.join(MODELS, fname)
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB', export_apply=False, export_animations=anim, export_yup=True, export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True, export_image_format='NONE', export_materials='EXPORT', export_cameras=False, export_lights=False)
    print('EXPORT', fname, os.path.getsize(path), 'tris', sum(tris(o) for o in objs if o.type == 'MESH'))
