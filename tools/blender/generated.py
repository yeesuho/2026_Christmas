"""Normalises the generated models (scale, origin, loose debris, simple rigs). ... -- <dir with source glbs> name [name...]"""
import bpy, sys, os, math
import numpy as np
from mathutils import Matrix, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import MODELS
a = sys.argv[sys.argv.index('--') + 1:]; src = a[0]
SIZE = {'deer': 1.95, 'rabbit': .50, 'snowman': 1.75, 'sleigh': 2.0, 'armchair': 1.55, 'stall': 2.7, 'loco': 1.35, 'nativity': 1.25, 'cottage1': 5.0}
for n in a[1:]:
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=os.path.join(src, n + '.glb')); person = n not in SIZE
    ms = [o for o in bpy.context.scene.objects if o.type == 'MESH' and not o.name.startswith('Icosphere')]; o = ms[0]
    if person:
        for x in list(bpy.data.actions): bpy.data.actions.remove(x)
        arm = [x for x in bpy.context.scene.objects if x.type == 'ARMATURE'][0]; arm.animation_data_clear(); o.name = n; arm.name = n + 'Rig'; keep = [o, arm]
    else:
        me = o.data; me.transform(o.matrix_world); o.parent = None; o.matrix_world = Matrix.Identity(4); o.name = n
        for x in list(bpy.context.scene.objects):
            if x is not o: bpy.data.objects.remove(x)
        co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
        if n == 'cottage1':            # drop the stray stump / stepping stones the generator placed beside the house
            import bmesh
            bm = bmesh.new(); bm.from_mesh(me); bad = [v for v in bm.verts if v.co.x < -.31]; print('debris verts', len(bad)); bmesh.ops.delete(bm, geom=bad, context='VERTS'); bm.to_mesh(me); bm.free()
            co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
        mn, mx = co.min(0), co.max(0); k = SIZE[n] / (mx[2] - mn[2]); c = (mn + mx) / 2; me.transform(Matrix.Scale(k, 4) @ Matrix.Translation((-c[0], -c[1], -mn[2]))); keep = [o]
        if n == 'deer':
            co = (co - [c[0], c[1], mn[2]]) * k; H = SIZE[n]; print('bounds', co.min(0).round(2), co.max(0).round(2))
            A = bpy.data.armatures.new('deerRig'); arm = bpy.data.objects.new('deerRig', A); bpy.context.scene.collection.objects.link(arm); bpy.context.view_layer.objects.active = arm; bpy.ops.object.mode_set(mode='EDIT')
            y0 = co[:, 1].min(); P = {'body': ((0, .2, .95), (0, -.12, .98), None), 'neck': ((0, -.20, 1.02), (0, -.42, 1.30), 'body'), 'head': ((0, -.42, 1.32), (0, y0 + .02, 1.28), 'neck')}
            for b, (h, t, p) in P.items(): e = A.edit_bones.new(b); e.head, e.tail = Vector(h), Vector(t); e.parent = A.edit_bones[p] if p else None
            bpy.ops.object.mode_set(mode='OBJECT'); g = {b: o.vertex_groups.new(name=b) for b in P}; ss = lambda e0, e1, x: (lambda t: t * t * (3 - 2 * t))(max(0, min(1, (x - e0) / (e1 - e0))))
            for i, v in enumerate(co):
                s = (-v[1] - .20) * .62 + (v[2] - 1.02) * .78; wn = ss(-.06, .16, s) if v[2] > .82 and v[1] < -.02 else 0; wh = ss(.27, .40, s) if v[1] < -.1 or v[2] > 1.45 else 0; wh = max(wh, ss(1.36, 1.46, v[2])); wn = max(wn, wh)
                for b, w in (('body', 1 - wn), ('neck', wn - wh), ('head', wh)):
                    if w > .001: g[b].add([i], w, 'REPLACE')
            m = o.modifiers.new('a', 'ARMATURE'); m.object = arm; o.parent = arm; keep = [o, arm]
    for i, m in enumerate(o.data.materials): m.name = 'gen_' + n
    bpy.ops.object.select_all(action='DESELECT'); [x.select_set(True) for x in keep]
    f = os.path.join(MODELS, n + '.glb'); bpy.ops.export_scene.gltf(filepath=f, use_selection=True, export_format='GLB', export_animations=False, export_yup=True, export_rest_position_armature=True); print('EXPORT', n, os.path.getsize(f))
