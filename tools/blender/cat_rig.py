"""Rigs the generated cat: normalise, build a quadruped skeleton, heat weights, straighten the tail, export LODs.
blender -b --factory-startup -P cat_rig.py -- cat1.glb out_dir proof.png
The heat weights are only a start: they fold badly when the cat lies down. Afterwards, from the project folder,
  node tools/cat-skin.mjs        new weights, shoulder blades and a soft belly for assets/raw/cat*.glb (mesh and UVs stay)
  node tools/pack.mjs cat cat_lo"""
import bpy, sys, os, math
import numpy as np
from mathutils import Vector, Matrix, Quaternion
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
src, outdir, proof = sys.argv[sys.argv.index('--') + 1:][:3]
K = 0.62                                   # model units -> game units (nose to rump = 0.90)
PLANE_X = -0.10820578
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=src)
o = [x for x in bpy.context.scene.objects if x.type == 'MESH'][0]; o.name = 'Cat'; me = o.data; o.parent = None
me.transform(o.matrix_world); o.matrix_world = Matrix.Identity(4)
zmin = min(v.co.z for v in me.vertices); me.transform(Matrix.Scale(K, 4) @ Matrix.Translation((-PLANE_X, 0, -zmin)))
# weld UV-seam duplicates so heat weighting and normals are continuous
import bmesh
bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bm.to_mesh(me); bm.free()
for p in me.polygons: p.use_smooth = True
print('verts welded', len(me.vertices))

co = np.array([v.co[:] for v in me.vertices]) / K
def tail_c(y): t = co[(np.abs(co[:, 1] - y) < .03) & (co[:, 1] > .52)]; return t.mean(0)
tp = [np.array((0, .485, .69))] + [tail_c(y) for y in (.585, .665, .745, .82, .88)] + [np.array((.505, .955, .945))]

B = {  # name: (head, tail, parent)  Blender axes: -Y forward, Z up
    'root': ((0, .0, .0), (0, .0, .12), None),
    'pelvis': ((0, .36, .54), (0, .17, .56), 'root'), 'spine1': ((0, .17, .56), (0, -.04, .56), 'pelvis'), 'spine2': ((0, -.04, .56), (0, -.24, .55), 'spine1'),
    'chest': ((0, -.24, .55), (0, -.42, .60), 'spine2'), 'neck': ((0, -.42, .60), (0, -.54, .67), 'chest'), 'head': ((0, -.54, .67), (0, -.92, .72), 'neck')}
for s, n in ((-1, 'R'), (1, 'L')):         # +X is the cat's left when it faces -Y
    B[f'ear{n}'] = ((.165 * s, -.70, .92), (.24 * s, -.73, 1.08), 'head')
    B[f'fUp{n}'] = ((.17 * s, -.27, .47), (.165 * s, -.27, .27), 'chest'); B[f'fLo{n}'] = ((.165 * s, -.27, .27), (.125 * s, -.33, .10), f'fUp{n}'); B[f'fPaw{n}'] = ((.125 * s, -.33, .10), (.125 * s, -.46, .035), f'fLo{n}')
    B[f'hUp{n}'] = ((.20 * s, .33, .50), (.19 * s, .235, .28), 'pelvis'); B[f'hLo{n}'] = ((.19 * s, .235, .28), (.155 * s, .425, .14), f'hUp{n}'); B[f'hPaw{n}'] = ((.155 * s, .425, .14), (.15 * s, .27, .03), f'hLo{n}')
for i in range(6): B[f'tail{i + 1}'] = (tuple(tp[i]), tuple(tp[i + 1]), 'pelvis' if i == 0 else f'tail{i}')

arm = bpy.data.objects.new('CatRig', bpy.data.armatures.new('CatRig')); bpy.context.scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm; arm.select_set(True); bpy.ops.object.mode_set(mode='EDIT')
for n, (h, t, p) in B.items():
    b = arm.data.edit_bones.new(n); b.head = Vector(h) * K; b.tail = Vector(t) * K; b.roll = 0
    if p: b.parent = arm.data.edit_bones[p]
    b.use_deform = n != 'root'
bpy.ops.object.mode_set(mode='OBJECT')
o.select_set(True); bpy.context.view_layer.objects.active = arm; bpy.ops.object.parent_set(type='ARMATURE_AUTO')
W = {g.index: g.name for g in o.vertex_groups}; n0 = sum(1 for v in me.vertices if not v.groups); print('unweighted', n0)

# Limit cross-talk: tail verts only follow the tail / pelvis, head verts never follow the legs, left never follows right.
names = [g.name for g in o.vertex_groups]; w = np.zeros((len(me.vertices), len(names)), np.float32)
for v in me.vertices:
    for g in v.groups: w[v.index, g.group] = g.weight
ix = {n: i for i, n in enumerate(names)}
for i, c in enumerate(co):
    if c[1] < -.60:
        for n in names:
            if n[0] in 'fh' and n != 'head': w[i, ix[n]] = 0
    s = 'R' if c[0] > .035 else 'L' if c[0] < -.035 else None
    if s:
        for n in names:
            if n.endswith(s) and n[0] in 'fhe': w[i, ix[n]] = 0
    if c[1] > .56:
        for n in names:
            if not n.startswith('tail'): w[i, ix[n]] *= .0 if c[1] > .6 else .5
adj = [[] for _ in range(len(co))]
for e in me.edges: a, b = e.vertices; adj[a].append(b); adj[b].append(a)
for _ in range(3): w = np.array([w[i] * .5 + (w[a].mean(0) * .5 if a else w[i] * .5) for i, a in enumerate(adj)])   # relax creases
top = np.argsort(-w, 1)[:, :4]; keep = np.zeros_like(w); np.put_along_axis(keep, top, np.take_along_axis(w, top, 1), 1); keep /= np.maximum(keep.sum(1, keepdims=True), 1e-6)
if (keep.sum(1) < .5).any():
    for i in np.where(keep.sum(1) < .5)[0]: keep[i] = 0; keep[i, ix['spine2']] = 1
for g in o.vertex_groups: g.remove(range(len(me.vertices)))
for i in range(len(co)):
    for j in top[i]:
        if keep[i, j] > .001: o.vertex_groups[j].add([i], float(keep[i, j]), 'REPLACE')

# Straighten the tail into the symmetry plane, then make that the rest pose.
bpy.context.view_layer.objects.active = arm; bpy.ops.object.mode_set(mode='POSE')
pts = [Vector((0, .485, .69))]; L = [(Vector(tp[i + 1]) - Vector(tp[i])).length for i in range(6)]; ang = [18, 22, 24, 24, 22, 20]
for i in range(6): a = math.radians(ang[i]); pts.append(pts[-1] + Vector((0, math.cos(a), math.sin(a))) * L[i])
for i in range(6):
    pb = arm.pose.bones[f'tail{i + 1}']; d0 = pb.bone.matrix_local.to_3x3() @ Vector((0, 1, 0)); d1 = (pts[i + 1] - pts[i]).normalized()
    R = d0.rotation_difference(d1).to_matrix() @ pb.bone.matrix_local.to_3x3(); M = R.to_4x4(); M.translation = pts[i] * K; pb.matrix = M; bpy.context.view_layer.update()
bpy.ops.object.mode_set(mode='OBJECT')
bpy.context.view_layer.objects.active = o
with bpy.context.temp_override(object=o, active_object=o): bpy.ops.object.modifier_apply(modifier=o.modifiers[0].name)
bpy.context.view_layer.objects.active = arm; bpy.ops.object.mode_set(mode='POSE'); bpy.ops.pose.armature_apply(selected=False); bpy.ops.object.mode_set(mode='OBJECT')
m = o.modifiers.new('Armature', 'ARMATURE'); m.object = arm

for mt in o.data.materials: mt.name = 'catfur'
im = [i for i in bpy.data.images if i.size[0] > 0][0]; os.makedirs(outdir, exist_ok=True)
sc = bpy.context.scene; sc.render.image_settings.file_format = 'WEBP'; sc.render.image_settings.quality = 90; sc.view_settings.view_transform = 'Standard'
im.save_render(os.path.join(os.path.dirname(outdir), 'textures', 'cat_c.webp'), scene=sc)

def exp(fn):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); arm.select_set(True); bpy.context.view_layer.objects.active = arm
    f = os.path.join(outdir, fn); bpy.ops.export_scene.gltf(filepath=f, use_selection=True, export_format='GLB', export_skins=True, export_animations=False, export_image_format='NONE', export_yup=True, export_rest_position_armature=True, export_influence_nb=4)
    o.data.calc_loop_triangles(); print('EXPORT', fn, os.path.getsize(f), 'tris', len(o.data.loop_triangles))
exp('cat.glb')
d = o.modifiers.new('dec', 'DECIMATE'); d.ratio = .32; bpy.context.view_layer.objects.active = o
with bpy.context.temp_override(object=o, active_object=o): bpy.ops.object.modifier_move_to_index(modifier='dec', index=0); bpy.ops.object.modifier_apply(modifier='dec')
exp('cat_lo.glb')

# quick deformation proof: walk-like stretch, sit fold, head turn, tail curl
def rot(n, ax, deg): pb = arm.pose.bones[n]; R = pb.bone.matrix_local.to_3x3(); q = Matrix.Rotation(math.radians(deg), 3, ax); pb.rotation_mode = 'QUATERNION'; pb.rotation_quaternion = (R.transposed() @ q @ R).to_quaternion()
rot('fUpL', 'X', -35); rot('fLoL', 'X', 20); rot('fUpR', 'X', 35); rot('fLoR', 'X', -45); rot('hUpL', 'X', 35); rot('hLoL', 'X', -25); rot('hUpR', 'X', -30); rot('head', 'Z', 30); rot('neck', 'X', -12)
for i in range(6): rot(f'tail{i + 1}', 'X', -16)
S = sc; r = .62; wd = bpy.data.worlds.new('w'); S.world = wd; wd.color = (.7, .75, .85)
l = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); l.data.energy = 3; l.rotation_euler = (.8, .2, .6); S.collection.objects.link(l)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); S.collection.objects.link(cam); S.camera = cam; cam.data.type = 'ORTHO'; cam.data.ortho_scale = 1.6
S.render.engine = 'BLENDER_WORKBENCH'; S.display.shading.color_type = 'TEXTURE'; S.render.resolution_x = 640; S.render.resolution_y = 480; S.render.image_settings.file_format = 'PNG'
for i, yaw in enumerate((90, 215, 320)):
    y = math.radians(yaw); v = Vector((math.sin(y), -math.cos(y), .25)).normalized(); cam.location = Vector((0, .1, .35)) + v * 4; cam.rotation_euler = (-v).to_track_quat('-Z', 'Y').to_euler(); S.render.filepath = proof.replace('.png', f'_{i}.png'); bpy.ops.render.render(write_still=True)
