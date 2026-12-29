"""Contact preview of hand-built GLBs. ... -- file.glb out.png yaw pitch [name,name,...] [cols]"""
import bpy, sys, math
from mathutils import Vector
a = sys.argv[sys.argv.index('--') + 1:]; src, out, yaw, pitch = a[0], a[1], float(a[2]), float(a[3]); only = a[4].split(',') if len(a) > 4 and a[4] != '*' else None; cols = int(a[5]) if len(a) > 5 else 4
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=src); S = bpy.context.scene
C = dict(plank=(.25, .10, .035), redplank=(.2, .02, .02), beam=(.14, .05, .02), oakfloor=(.35, .17, .07), stone=(.28, .25, .24), plaster=(.62, .48, .32), snow=(.8, .85, 1), window=(1, .55, .12), stained=(1, .4, .3), bulb=(1, .7, .3), bulbglow=(1, .8, .5), green=(.03, .12, .05), red=(.42, .012, .018), velvet=(.36, .008, .014), cream=(.8, .72, .58), wax=(.92, .84, .68), brass=(.72, .46, .16), gold=(.8, .5, .15), iron=(.03, .03, .035), orange=(.9, .28, .02), leaf=(.05, .22, .04), cocoa=(.10, .035, .015), knit=(.40, .012, .02), sprig=(.04, .16, .07), wreath=(.03, .12, .05), bark=(.13, .07, .045), rock=(.22, .21, .24), giftR=(.45, .015, .02), giftG=(.02, .18, .07), giftC=(.8, .68, .48), giftB=(.05, .12, .32), ribbon=(.85, .55, .16), ribbonR=(.5, .01, .02), frost=(.8, .9, 1), rug=(.36, .02, .03), char=(.03, .02, .018), ember=(1, .25, .04))
for m in bpy.data.materials:
    c = C.get(m.name.split('.')[0]);
    if c and m.use_nodes: b = m.node_tree.nodes.get('Principled BSDF'); [m.node_tree.links.remove(l) for l in list(m.node_tree.links) if l.to_node == b and l.to_socket.name == 'Base Color']; b.inputs['Base Color'].default_value = (*c, 1); m.use_backface_culling = False
    if m.name.split('.')[0] in ('window', 'bulb', 'bulbglow', 'stained', 'ember'): b.inputs['Emission Color'].default_value = (*c, 1); b.inputs['Emission Strength'].default_value = 1.4
obs = [o for o in S.objects if o.type == 'MESH' and (not only or o.name in only)]
for o in [o for o in S.objects if o not in obs]: bpy.data.objects.remove(o)
if only: obs.sort(key=lambda o: only.index(o.name))
if len(obs) > 1 or only:
    cell = max(max(o.dimensions) for o in obs) * 1.12
    for i, o in enumerate(obs): bb = [o.matrix_world @ Vector(c) for c in o.bound_box]; ctr = sum(bb, Vector()) / 8; mn = min(v.z for v in bb); o.location += Vector(((i % cols) * cell - ctr.x, (i // cols) * cell * 1.0 - ctr.y, -mn))
bpy.context.view_layer.update(); P = [o.matrix_world @ Vector(c) for o in obs for c in o.bound_box]; mn = Vector(map(min, *P)); mx = Vector(map(max, *P)); c = (mn + mx) / 2
w = bpy.data.worlds.new('w'); S.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.55, .62, .8, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .7
l = bpy.data.objects.new('s', bpy.data.lights.new('s', 'SUN')); l.data.energy = 3; l.rotation_euler = (.7, .3, .5); S.collection.objects.link(l)
cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); S.collection.objects.link(cam); S.camera = cam; cam.data.type = 'ORTHO'; y, p = math.radians(yaw), math.radians(pitch); d = Vector((math.sin(y) * math.cos(p), -math.cos(y) * math.cos(p), math.sin(p))); q = (-d).to_track_quat('-Z', 'Y'); cam.rotation_euler = q.to_euler(); cam.location = c + d * 60; cam.data.clip_end = 400
r, u = q @ Vector((1, 0, 0)), q @ Vector((0, 1, 0)); W = max(abs((v - c) @ r) for v in P) * 2.05; H = max(abs((v - c) @ u) for v in P) * 2.05
S.render.resolution_x = 1400; S.render.resolution_y = int(max(300, min(1100, 1400 * H / W))); cam.data.ortho_scale = max(W, H * 1400 / S.render.resolution_y) if S.render.resolution_x >= S.render.resolution_y else H
S.render.engine = 'BLENDER_EEVEE'; S.eevee.taa_render_samples = 8; S.view_settings.view_transform = 'Standard'; S.render.filepath = out; bpy.ops.render.render(write_still=True)
