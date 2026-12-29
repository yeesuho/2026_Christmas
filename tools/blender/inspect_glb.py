"""blender -b --factory-startup -P inspect_glb.py -- model.glb out.png [views=front,left,back,right] [size=480]
Prints mesh statistics and renders a contact sheet so generated models can be reviewed."""
import bpy, sys, math, os
import numpy as np
from mathutils import Vector

a = sys.argv[sys.argv.index('--') + 1:]
src, out = a[0], a[1]; size = int(a[2]) if len(a) > 2 else 480
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
S = bpy.context.scene; mn = Vector((1e9,) * 3); mx = Vector((-1e9,) * 3); tris = 0
for o in list(S.objects):
    if o.type == 'MESH':
        if o.name.startswith('Icosphere'): bpy.data.objects.remove(o); continue
        o.data.calc_loop_triangles(); tris += len(o.data.loop_triangles)
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c); mn = Vector(map(min, mn, w)); mx = Vector(map(max, mx, w))
        print('MESH', o.name, 'verts', len(o.data.vertices), 'mats', [m.name for m in o.data.materials if m], 'groups', len(o.vertex_groups))
    elif o.type == 'ARMATURE': print('ARM', o.name, [(b.name, b.parent.name if b.parent else '-') for b in o.data.bones])
print('TRIS', tris, 'MIN', [round(v, 3) for v in mn], 'MAX', [round(v, 3) for v in mx])
print('IMAGES', [(i.name, tuple(i.size)) for i in bpy.data.images], 'ACTIONS', [x.name for x in bpy.data.actions])
c = (mn + mx) / 2; r = max((mx - mn).length / 2, .01)
w = bpy.data.worlds.new('w'); S.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.75, .8, .9, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .8
l = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); l.data.energy = 2.6; l.rotation_euler = (.8, .2, .6); S.collection.objects.link(l)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); S.collection.objects.link(cam); S.camera = cam; cam.data.type = 'ORTHO'; cam.data.ortho_scale = r * 2.05
S.render.engine = 'BLENDER_EEVEE'; S.render.resolution_x = S.render.resolution_y = size; S.view_settings.view_transform = 'Standard'
S.eevee.taa_render_samples = 8
tiles = []
for i, (yaw, pitch) in enumerate(((0, 8), (90, 8), (180, 8), (35, 28))):
    y, p = math.radians(yaw), math.radians(pitch); d = Vector((math.sin(y) * math.cos(p), -math.cos(y) * math.cos(p), math.sin(p)))
    cam.location = c + d * r * 4; cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    f = out + f'.{i}.png'; S.render.filepath = f; bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(f); px = np.array(im.pixels[:], np.float32).reshape(size, size, 4); tiles.append(px); bpy.data.images.remove(im); os.remove(f)
sheet = np.concatenate(tiles, 1); im = bpy.data.images.new('sheet', size * 4, size); im.pixels = sheet.ravel(); im.filepath_raw = out; im.file_format = 'PNG'; im.save()
print('SHEET', out)
