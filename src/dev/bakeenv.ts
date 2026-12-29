/**
 * Dev-only: photographs the hall or the village for src/core/Reflections.ts. Needed again only when a place looks different.
 * Open the page with ?test, wait until T.app.ready, then in the console:
 *   (await import('/src/dev/bakeenv.ts')).bake(T.app, 'hall')     // or 'village'
 * It writes docs/.tmp/tmp-env-<place>.jpg (really a lossless WebP) and returns the peaks for PEAKS. Then: node tools/images/env.mjs
 */
import * as THREE from 'three';
import type { App } from '../core/App';
import { ATLAS, LEVELS, type Place } from '../core/Reflections';

export async function bake(app: App, place: Place): Promise<{ peaks: number[]; bytes: number }> {
  const gl = app.renderer.gl,
    hall = place === 'hall',
    scene = hall ? app.museum.scene : app.world.scene,
    away = hall ? [app.museum.heroGroup, app.museum.visitors.group] : [app.cat.model.root, app.world.snow.points, app.world.fx.points],
    cube = new THREE.WebGLCubeRenderTarget(hall ? 256 : 128, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    }),
    cc = hall ? new THREE.CubeCamera(0.1, 40, cube) : new THREE.CubeCamera(0.3, 200, cube),
    keep = scene.environment,
    seen = away.map((o) => o.visible);
  if (hall) cc.position.set(0, 1.7, 1.6);
  else cc.position.set(13, -1.5, -46);
  away.forEach((o) => (o.visible = false));
  scene.environment = null;
  if (!hall) app.world.update(1 / 60, app.portal.cam, new THREE.Vector3(7.5, -4.5, -38), 720);
  cc.update(gl, scene);
  away.forEach((o, i) => (o.visible = seen[i]));
  scene.environment = keep;
  const pm = new THREE.PMREMGenerator(gl),
    env = pm.fromCubemap(cube.texture);

  // one texel of the atlas = one texel of a cube face, in the order the hardware uses
  const u = { tCube: { value: env.texture }, uFace: { value: 0 }, uCell: { value: new THREE.Vector3() }, uLod: { value: 0 } },
    mat = new THREE.ShaderMaterial({
      uniforms: u,
      depthTest: false,
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform samplerCube tCube; uniform float uFace, uLod; uniform vec3 uCell;
        void main(){ vec2 q = (gl_FragCoord.xy - uCell.xy) / uCell.z * 2.0 - 1.0; vec3 d = uFace < .5 ? vec3(1.0, -q.y, -q.x) : uFace < 1.5 ? vec3(-1.0, -q.y, q.x) : uFace < 2.5 ? vec3(q.x, 1.0, q.y) : uFace < 3.5 ? vec3(q.x, -1.0, -q.y) : uFace < 4.5 ? vec3(q.x, -q.y, 1.0) : vec3(-q.x, -q.y, -1.0);
          gl_FragColor = vec4(textureLod(tCube, d, uLod).rgb, 1.0); }`,
    }),
    quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat),
    s = new THREE.Scene(),
    cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    rt = new THREE.WebGLRenderTarget(ATLAS.w, ATLAS.h, { type: THREE.FloatType, depthBuffer: false });
  quad.frustumCulled = false;
  s.add(quad);
  rt.scissorTest = true;
  const auto = gl.autoClear;
  gl.autoClear = false;
  LEVELS.forEach((c, i) => {
    for (let f = 0; f < 6; f++) {
      u.uFace.value = f;
      u.uLod.value = i + 1;
      u.uCell.value.set(c.x + f * c.size, c.y, c.size);
      rt.viewport.set(c.x + f * c.size, c.y, c.size, c.size);
      rt.scissor.copy(rt.viewport);
      gl.setRenderTarget(rt);
      gl.render(s, cam);
    }
  });
  const px = new Float32Array(ATLAS.w * ATLAS.h * 4);
  gl.readRenderTargetPixels(rt, 0, 0, ATLAS.w, ATLAS.h, px);
  gl.setRenderTarget(null);
  gl.autoClear = auto;

  const img = new ImageData(ATLAS.w, ATLAS.h),
    peaks = LEVELS.map((c) => {
      let m = 0;
      const each = (f: (o: number) => void): void => {
        for (let y = c.y; y < c.y + c.size; y++) for (let x = c.x; x < c.x + c.size * 6; x++) f((y * ATLAS.w + x) * 4);
      };
      each((o) => (m = Math.max(m, px[o], px[o + 1], px[o + 2])));
      each((o) => {
        for (let k = 0; k < 3; k++) {
          const v = px[o + k] / m;
          img.data[o + k] = Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
        }
      });
      return +m.toFixed(4);
    });
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  const cv = document.createElement('canvas');
  cv.width = ATLAS.w;
  cv.height = ATLAS.h;
  cv.getContext('2d')!.putImageData(img, 0, 0);
  const blob = (await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/webp', 1)))!;
  await fetch(`/__capture/tmp-env-${place}.jpg`, { method: 'POST', body: blob });
  pm.dispose();
  env.dispose();
  cube.dispose();
  rt.dispose();
  return { peaks, bytes: blob.size };
}
