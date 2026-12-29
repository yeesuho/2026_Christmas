"""Measures the generated cat: symmetry plane, limb centres, tail centreline, eye / nose / mouth landmarks."""
import bpy, sys, json
import numpy as np
src = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=src)
o = [x for x in bpy.context.scene.objects if x.type == 'MESH'][0]; me = o.data; me.transform(o.matrix_world); o.matrix_world.identity()
n = len(me.vertices); co = np.empty(n * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
zmin = co[:, 2].min(); feet = co[co[:, 2] < zmin + .06]
cx = (np.percentile(feet[:, 0], 1) + np.percentile(feet[:, 0], 99)) / 2; print('plane x', cx)
c = co.copy(); c[:, 0] -= cx; c[:, 2] -= zmin; f = feet.copy(); f[:, 0] -= cx
for nme, m in (('front paw', f[:, 1] < 0), ('hind paw', f[:, 1] > 0)):
    for s in (-1, 1): q = f[m & (np.sign(f[:, 0]) == s)]; print(nme, s, q.mean(0).round(3), q.min(0).round(3), q.max(0).round(3))
for z in np.arange(.05, .56, .05):
    sl = c[np.abs(c[:, 2] - z) < .02]; fr = sl[(sl[:, 1] < .02) & (sl[:, 0] > .02)]; hd = sl[(sl[:, 1] > .1) & (sl[:, 0] > .02) & (sl[:, 1] < .56)]
    print('z', round(float(z), 2), 'front', fr.min(0).round(2) if len(fr) else '', fr.max(0).round(2) if len(fr) else '', 'hind', hd.min(0).round(2) if len(hd) else '', hd.max(0).round(2) if len(hd) else '')
for y in np.arange(-.9, .56, .1):
    sl = c[(np.abs(c[:, 1] - y) < .03) & (np.abs(c[:, 0]) < .08)]; w = c[np.abs(c[:, 1] - y) < .03]; print('y', round(float(y), 2), 'z', sl[:, 2].min().round(2) if len(sl) else '', sl[:, 2].max().round(2) if len(sl) else '', 'halfwidth', np.abs(w[:, 0]).max().round(2))
tail = c[c[:, 1] > .53]
for y in np.arange(.53, .95, .05): t = tail[np.abs(tail[:, 1] - y) < .025]; print('tail', round(float(y), 2), t.mean(0).round(3) if len(t) else '')
ears = c[c[:, 2] > c[:, 2].max() - .1]
for s in (-1, 1): e = ears[np.sign(ears[:, 0]) == s]; print('ear tip', s, e[e[:, 2].argmax()].round(3))
# sample the texture over the face
im = [i for i in bpy.data.images if i.size[0] > 0][0]; W, H = im.size; px = np.array(im.pixels[:], np.float32).reshape(H, W, 4)
uv = me.uv_layers.active.data; me.calc_loop_triangles(); rng = np.random.default_rng(1); pts, cols = [], []
for t in me.loop_triangles:
    v = c[list(t.vertices)]
    if v[:, 1].max() > -.62 or v[:, 2].min() < .45: continue
    u = np.array([uv[l].uv[:] for l in t.loops]); b = rng.dirichlet((1, 1, 1), 24); p = b @ v; q = b @ u; X = np.clip((q[:, 0] % 1 * W).astype(int), 0, W - 1); Y = np.clip((q[:, 1] % 1 * H).astype(int), 0, H - 1); pts.append(p); cols.append(px[Y, X, :3])
pts = np.concatenate(pts); cols = np.concatenate(cols); lum = cols.mean(1)
for s in (-1, 1):
    d = pts[(lum < .16) & (np.sign(pts[:, 0]) == s) & (pts[:, 2] > .55)]; print('pupil', s, np.median(d, 0).round(3), np.percentile(d, 5, 0).round(3), np.percentile(d, 95, 0).round(3), len(d))
    pc = np.median(d, 0); sat = cols.max(1) - cols.min(1); near = np.abs(pts - pc).max(1) < .13; w = pts[near & (lum > .8) & (sat < .14) & (np.sign(pts[:, 0]) == s) & (np.abs(pts[:, 0]) > abs(pc[0]))]; print('sclera outer', s, w.min(0).round(3) if len(w) else '', w.max(0).round(3) if len(w) else '')
pink = (cols[:, 0] > .6) & (cols[:, 0] - cols[:, 1] > .28) & (cols[:, 2] > .3) & (np.abs(pts[:, 0]) < .06); d = pts[pink]; print('nose', np.median(d, 0).round(3), np.percentile(d, 4, 0).round(3), np.percentile(d, 96, 0).round(3))
print('fur colour', np.median(cols[(cols[:, 0] - cols[:, 2] > .3) & (pts[:, 2] > .8)], 0).round(3))
