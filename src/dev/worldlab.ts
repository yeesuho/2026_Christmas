/** Dev-only: free camera stills of the Christmas world. window.shot(x,y,z, tx,ty,tz, fov) */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { Assets } from '../core/Assets';
import { Renderer } from '../core/Renderer';
import { World } from '../world/World';
import { WU, worldPatch } from '../world/Materials';
import { CatModel } from '../cat/CatModel';
import { christmasLook, nookCamera } from '../cinematics/looks';

const r = new Renderer(document.getElementById('c') as HTMLCanvasElement, CONFIG.quality.high),
  a = new Assets(),
  t0 = performance.now(),
  w = new World(a, r.gl, CONFIG.quality.high),
  cat = await CatModel.load(a, 14);
for (const m of cat.materials) worldPatch(m);
w.scene.add(cat.root);
const N = CONFIG.nook;
cat.root.position.set(N.catX, N.sillY + 0.125, N.catZ);
cat.root.rotation.y = -1.75;
cat.snap('Sleep');
cat.eyesClosed = 1;
cat.blink = 1;
await w.build();
const cam = new THREE.PerspectiveCamera(30, 1, 0.05, 420);
Object.assign(r.look, christmasLook());
const focus = cat.root.position.clone();
const render = (dt = 1 / 30): void => {
  cat.update(dt, { time: w.time });
  w.update(dt, cam, focus, r.size.h);
  w.renderReflection(cam);
  r.gl.info.reset();
  r.render(w.scene, cam, w.time);
};
const g = window as unknown as Record<string, unknown>;
g.w = w;
g.r = r;
g.cat = cat;
g.WU = WU;
g.cam = cam;
g.THREE = THREE;
g.nook = (): string => {
  nookCamera(cam, r.width / r.height);
  focus.set(0, 1, 0.6);
  w.setShadowSpan(20);
  for (let i = 0; i < 5; i++) render();
  return 'ok';
};
g.shot = (x: number, y: number, z: number, tx: number, ty: number, tz: number, fov = 46, f?: [number, number, number]): string => {
  cam.fov = fov;
  cam.aspect = r.width / r.height;
  cam.updateProjectionMatrix();
  cam.position.set(x, y, z);
  cam.lookAt(tx, ty, tz);
  cam.updateMatrixWorld();
  focus.set(...(f ?? [tx, ty, tz]));
  for (let i = 0; i < 6; i++) render();
  return JSON.stringify({ calls: r.gl.info.render.calls, tris: r.gl.info.render.triangles });
};
(g.nook as () => string)();
g.ms = Math.round(performance.now() - t0);
g.done = true;
