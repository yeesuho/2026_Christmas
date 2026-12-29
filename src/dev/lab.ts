/**
 * Dev-only contact sheet for the cat.
 * lab.html?clips=Walk,Sit&n=6&view=side,front&shells=14&w=1600&h=900&cap=tmp-walk
 *   clips  one row per clip and view        n       frames per row          t      fixed clip time instead of a sweep
 *   view   side quarter front back top left right rear nook low             zoom,y,z  framing
 *   coat   coat name (CatModel.setCoat)     first   hide the head (1st person)     eyes   0 open .. 1 closed
 *   moon   night light like the village     cap     store the sheet as docs/.tmp/<cap>.jpg
 */
import * as THREE from 'three';
import { Assets } from '../core/Assets';
import { CatModel } from '../cat/CatModel';
import type { CatClip } from '../cat/CatClips';

const q = new URLSearchParams(location.search),
  num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
const clips = (q.get('clips') ?? 'Idle,Walk,Trot,Run').split(',') as CatClip[],
  views = (q.get('view') ?? 'side').split(','),
  n = num('n', 6),
  W = num('w', innerWidth),
  H = num('h', innerHeight);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const gl = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
gl.setPixelRatio(1);
gl.setSize(W, H);
gl.toneMapping = THREE.ACESFilmicToneMapping;
gl.toneMappingExposure = 1.1;
gl.shadowMap.enabled = true;
gl.setScissorTest(true);
const moon = q.has('moon');
const s = new THREE.Scene();
s.background = new THREE.Color(moon ? 0x18204a : 0x59637a);
s.add(moon ? new THREE.HemisphereLight(0x5a78d8, 0x2a2c58, 1.5) : new THREE.HemisphereLight(0xdfe8ff, 0x8a7060, 1.6));
const d = new THREE.DirectionalLight(moon ? 0xffb070 : 0xffe2bf, moon ? 1.7 : 2.6);
d.position.set(1.5, 2.5, 1.6);
d.castShadow = true;
d.shadow.mapSize.set(2048, 2048);
d.shadow.camera.left = d.shadow.camera.bottom = -1.2;
d.shadow.camera.right = d.shadow.camera.top = 1.2;
d.shadow.bias = -0.0008;
d.shadow.normalBias = 0.01;
s.add(d);
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(6, 6).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: moon ? 0x9fb4e6 : 0xb9b3ac }),
);
floor.receiveShadow = true;
s.add(floor);
const cat = await CatModel.load(new Assets(), num('shells', 14));
s.add(cat.root);
if (q.has('collar')) cat.addCollar();
cat.u.uSnow.value = num('snow', 0);
const extra = cat as unknown as { setCoat?: (c: string) => void; setFirst?: (v: boolean) => void };
if (q.get('coat')) extra.setCoat?.(q.get('coat')!);
if (q.has('first')) extra.setFirst?.(true);
const DIR: Record<string, [number, number, number]> = {
  side: [1, 0.12, 0],
  quarter: [0.75, 0.35, 0.85],
  front: [0, 0.15, 1],
  low: [0.35, 0.02, 1],
  back: [-0.35, 0.45, -1],
  top: [0.01, 1, 0],
  left: [0.9, 0.45, 0.5],
  nook: [0.98, 0.26, -0.18],
  rear: [-0.2, 0.55, -1],
  right: [-0.9, 0.5, -0.4],
};
const cam = new THREE.PerspectiveCamera(24, 1, 0.1, 20),
  at = new THREE.Vector3(0, num('y', 0.32), num('z', 0)),
  rows = clips.length * views.length,
  cw = W / n,
  ch = H / rows;
cam.aspect = cw / ch;
cam.updateProjectionMatrix();
clips.forEach((c, ci) =>
  views.forEach((v, vi) => {
    const r = ci * views.length + vi,
      len = cat.clips[c].clip.duration,
      eyes = q.has('eyes') ? num('eyes', 0) : ['Sleep', 'LieDown'].includes(c) ? 1 : num('blink', 0);
    cam.position.copy(at).add(new THREE.Vector3(...(DIR[v] ?? DIR.side)).normalize().multiplyScalar(3.6 / num('zoom', 1)));
    cam.lookAt(at);
    for (let i = 0; i < n; i++) {
      cat.snap(c, q.has('t') ? num('t', 0) : ((len * i) / (cat.clips[c].loop ? n : n - 1 || 1)) * 0.999);
      cat.u.uBlink.value = eyes;
      cat.u.uYawn.value = c === 'Yawn' ? Math.sin((i / (n - 1)) * Math.PI) : 0;
      gl.setViewport(i * cw, H - (r + 1) * ch, cw, ch);
      gl.setScissor(i * cw, H - (r + 1) * ch, cw, ch);
      gl.render(s, cam);
    }
  }),
);
if (q.get('cap')) {
  const b = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.92));
  await fetch(`/__capture/${q.get('cap')}.jpg`, { method: 'POST', body: b });
}
(window as unknown as { done: boolean }).done = true;
