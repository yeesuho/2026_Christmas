import * as THREE from 'three';

/**
 * What varnish, gilding, ice and eyes reflect. Each place was photographed once from its middle and filtered for every roughness
 * (src/dev/bakeenv.ts), so the very first picture is already in its final light, and nobody waits for a photograph at run time.
 * An atlas holds six cube faces side by side for each level; a level is stored as a share of its brightest value.
 */
export const LEVELS = [
  { size: 128, x: 0, y: 0 },
  { size: 64, x: 0, y: 128 },
  { size: 32, x: 384, y: 128 },
  { size: 16, x: 576, y: 128 },
  { size: 8, x: 672, y: 128 },
];
export const ATLAS = { w: 768, h: 192 };
/** Brightest value of each level, printed by the bake. */
export const PEAKS = {
  hall: [2.9688, 2.7656, 2.5586, 2.0898, 1.1904],
  village: [3.7656, 1.4834, 0.873, 0.7417, 0.5176],
};
export type Place = keyof typeof PEAKS;

/** Copies the atlas into the kind of cube map that standard materials read. */
export function reflections(gl: THREE.WebGLRenderer, atlas: THREE.Texture, place: Place): THREE.Texture {
  const N = 256,
    out = new THREE.WebGLCubeRenderTarget(N, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: false,
    }),
    t = out.texture as THREE.CubeTexture & { isPMREMTexture: boolean; mipmaps: { width: number; height: number }[] },
    u = { tAtlas: { value: atlas }, uCell: { value: new THREE.Vector3() }, uGain: { value: 1 } },
    quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: u,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
        // the sharpest level is never looked up: there is no perfect mirror anywhere, so it only repeats the next one
        fragmentShader:
          'uniform sampler2D tAtlas; uniform vec3 uCell; uniform float uGain; void main(){ gl_FragColor = vec4(texelFetch(tAtlas, ivec2(uCell.xy) + ivec2(gl_FragCoord.xy * uCell.z), 0).rgb * uGain, 1.0); }',
      }),
    ),
    scene = new THREE.Scene(),
    cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    old = gl.getRenderTarget();
  quad.frustumCulled = false;
  scene.add(quad);
  for (let l = 0; l <= LEVELS.length; l++) t.mipmaps.push({ width: N >> l, height: N >> l });
  t.name = 'PMREM';
  t.isPMREMTexture = true;
  for (let l = 0; l <= LEVELS.length; l++) {
    const i = Math.max(0, l - 1),
      c = LEVELS[i];
    for (let f = 0; f < 6; f++) {
      u.uCell.value.set(c.x + f * c.size, c.y, c.size / (N >> l));
      u.uGain.value = PEAKS[place][i];
      out.viewport.set(0, 0, N >> l, N >> l);
      gl.setRenderTarget(out, f, l);
      gl.render(scene, cam);
    }
  }
  gl.setRenderTarget(old);
  quad.geometry.dispose();
  quad.material.dispose();
  return t;
}
