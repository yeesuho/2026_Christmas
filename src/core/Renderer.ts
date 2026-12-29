import * as THREE from 'three';
import type { QualitySettings } from '../config';

/**
 * Linear HDR pipeline: scene -> half-float target (MSAA) -> progressive blur chain -> composite.
 * The blur chain feeds bloom and, during cinematics, a cheap depth-of-field.
 *
 * Every target may be used only in part: `dynamicScale` picks how much of it is drawn, and each pass reads just that corner
 * (`uUse` is the used share, `uMax` the last texel centre in it). So the resolution can change from one frame to the next
 * without allocating anything and without touching the canvas, which a resize would empty.
 */
const VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DOWN = /* glsl */ `
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel, uUse, uMax; uniform float uFirst;
vec3 s(vec2 o){ vec3 c = texture2D(tMap, min(vUv * uUse + o * uTexel, uMax)).rgb; if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0); c = clamp(c, vec3(0.0), vec3(60.0)); return uFirst > .5 ? min(c, vec3(14.0)) / (1.0 + max(c.r, max(c.g, c.b)) * .22) : c; }
void main(){
  vec3 a = s(vec2(-2,2)), b = s(vec2(0,2)), c = s(vec2(2,2)), d = s(vec2(-2,0)), e = s(vec2(0)), f = s(vec2(2,0)), g = s(vec2(-2,-2)), h = s(vec2(0,-2)), i = s(vec2(2,-2));
  vec3 j = s(vec2(-1,1)), k = s(vec2(1,1)), l = s(vec2(-1,-1)), m = s(vec2(1,-1));
  gl_FragColor = vec4(e * .125 + (a + c + g + i) * .03125 + (b + d + f + h) * .0625 + (j + k + l + m) * .125, 1.0);
}`;

const UP = /* glsl */ `
varying vec2 vUv; uniform sampler2D tMap; uniform sampler2D tBase; uniform vec2 uTexel, uUse, uMax, uUseB, uMaxB; uniform float uMix;
vec3 s(vec2 o){ return texture2D(tMap, min(vUv * uUse + o * uTexel, uMax)).rgb; }
void main(){
  vec3 c = s(vec2(0.0)) * 4.0;
  c += (s(vec2(1.0, 0.0)) + s(vec2(-1.0, 0.0)) + s(vec2(0.0, 1.0)) + s(vec2(0.0, -1.0))) * 2.0;
  c += s(vec2(1.0)) + s(vec2(-1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, 1.0));
  gl_FragColor = vec4(mix(texture2D(tBase, min(vUv * uUseB, uMaxB)).rgb, c / 16.0, uMix), 1.0);
}`;

const COMPOSITE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene, tBloom, tBlur0, tBlur1, tDepth; uniform vec2 uUse, uMax, uUse0, uMax0, uUse1, uMax1;
uniform float uBloom, uExposure, uVignette, uTime, uFade, uDof, uFocus, uRange, uNear, uFar, uWarm, uSaturation, uSharp; uniform vec2 uTexel; uniform vec3 uFadeColor;
float linZ(float d){ return uNear * uFar / (uFar - d * (uFar - uNear)); }
// Filmic curve (Hable-style shoulder, neutral midtones) keeps the reds of the wall and the indigo night from clipping.
vec3 film(vec3 x){ x = max(vec3(0.0), x); return (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime) * 43758.5453); }
void main(){
  vec2 at = min(vUv * uUse, uMax), at0 = min(vUv * uUse0, uMax0);
  vec3 c = texture2D(tScene, at).rgb; if (any(isnan(c)) || any(isinf(c))) c = texture2D(tBlur0, at0).rgb;
  // fewer pixels than the screen has: edges are drawn a little tighter, never beyond what is really there
  if (uSharp != 0.0) {
    vec3 n = texture2D(tScene, min(at + vec2(0.0, uTexel.y), uMax)).rgb, s = texture2D(tScene, at - vec2(0.0, uTexel.y)).rgb, e = texture2D(tScene, min(at + vec2(uTexel.x, 0.0), uMax)).rgb, w = texture2D(tScene, at - vec2(uTexel.x, 0.0)).rgb;
    vec3 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
    if (uSharp > 0.0) c = clamp(c + (c - (n + s + e + w) * .25) * uSharp, lo, hi);
    // drawn with a single sample: hard edges are smoothed instead, or they would climb in steps; bright lamps count no more than the eye sees
    else { vec3 W = vec3(.3, .5, .2); vec2 q = vec2(dot(lo, W), dot(hi, W)); q /= 1.0 + q; float k = smoothstep(.08, .45, (q.y - q.x) / (q.y + .04)); vec4 r = vec4(c, 1.0) * 2.0 / (1.0 + dot(c, W)) + vec4(n, 1.0) / (1.0 + dot(n, W)) + vec4(s, 1.0) / (1.0 + dot(s, W)) + vec4(e, 1.0) / (1.0 + dot(e, W)) + vec4(w, 1.0) / (1.0 + dot(w, W)); c = mix(c, r.rgb / r.a, k * -uSharp); }
  }
  if (uDof > 0.001) {
    float z = linZ(texture2D(tDepth, at).x);
    float coc = clamp(abs(z - uFocus) / uRange - .12, 0.0, 1.0) * uDof; if (z < uFocus) coc = clamp((uFocus - z) / (uFocus * .55) - .25, 0.0, 1.0) * uDof;
    vec3 b0 = texture2D(tBlur0, at0).rgb, b1 = texture2D(tBlur1, min(vUv * uUse1, uMax1)).rgb;
    b0 /= max(vec3(.05), 1.0 - max(b0.r, max(b0.g, b0.b)) * .22); b1 /= max(vec3(.05), 1.0 - max(b1.r, max(b1.g, b1.b)) * .22);
    c = mix(c, b0, smoothstep(0.0, .45, coc)); c = mix(c, b1, smoothstep(.45, 1.0, coc));
  }
  c += texture2D(tBloom, at0).rgb * uBloom;
  c *= uExposure;
  c *= mix(vec3(1.0), vec3(1.05, 1.0, .93), uWarm);
  vec2 q = vUv - .5; c *= 1.0 - uVignette * smoothstep(.25, 1.05, length(q * vec2(1.15, 1.0)) * 1.25);
  c = film(c * .82);
  float l = dot(c, vec3(.2126, .7152, .0722)); c = mix(vec3(l), c, uSaturation);
  c = mix(c, uFadeColor, uFade);
  c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - .055, step(vec3(.0031308), c));
  c += (hash(gl_FragCoord.xy) - .5) / 160.0;
  gl_FragColor = vec4(c, 1.0);
}`;

export interface Look {
  bloom: number;
  exposure: number;
  vignette: number;
  warm: number;
  saturation: number;
  dof: number;
  focus: number;
  range: number;
}
const vec2 = (): { value: THREE.Vector2 } => ({ value: new THREE.Vector2(1, 1) });
/** While a window edge is being dragged, buffers are rebuilt at most this often; in between the picture is stretched, never empty. */
const REBUILD_MS = 110;

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly look: Look = { bloom: 0.05, exposure: 1, vignette: 0.12, warm: 0, saturation: 1.05, dof: 0, focus: 3, range: 20 };
  fade = 0;
  readonly fadeColor = new THREE.Color(0x1a0a0a);
  /** Size of the canvas on the page, in CSS pixels. */
  width = 1;
  height = 1;
  pixelRatio = 1;
  /** Share of the full resolution that is drawn, per axis. Takes effect with the next frame and costs nothing to change. */
  dynamicScale = 1;
  /** Without multisampling only: 1 smooths hard edges, 0 keeps the small print of the card sharp. */
  soft = 0;
  /** Counts how often canvas and targets were made anew: after that the canvas is empty until somebody draws. */
  builds = 0;
  /** Called after the targets were rebuilt. */
  onResize: (() => void)[] = [];

  private target!: THREE.WebGLRenderTarget;
  private downs: THREE.WebGLRenderTarget[] = [];
  private ups: THREE.WebGLRenderTarget[] = [];
  private quad: THREE.Mesh;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private qs = new THREE.Scene();
  private mDown: THREE.ShaderMaterial;
  private mUp: THREE.ShaderMaterial;
  private mFinal: THREE.ShaderMaterial;
  private moved = false;
  private stale = false;
  private rebuilt = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    public quality: QualitySettings,
  ) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.shadowMap.autoUpdate = true;
    this.gl.info.autoReset = false;
    // asking every program for its error log makes the page wait for the graphics card each time; finished shaders have none
    this.gl.debug.checkShaderErrors = import.meta.env.DEV;
    const m = (f: string, u: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: f,
        uniforms: u,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
    this.mDown = m(DOWN, { tMap: { value: null }, uTexel: vec2(), uUse: vec2(), uMax: vec2(), uFirst: { value: 0 } });
    this.mUp = m(UP, {
      tMap: { value: null },
      tBase: { value: null },
      uTexel: vec2(),
      uUse: vec2(),
      uMax: vec2(),
      uUseB: vec2(),
      uMaxB: vec2(),
      uMix: { value: 0.62 },
    });
    this.mFinal = m(COMPOSITE, {
      tScene: { value: null },
      tBloom: { value: null },
      tBlur0: { value: null },
      tBlur1: { value: null },
      tDepth: { value: null },
      uUse: vec2(),
      uMax: vec2(),
      uUse0: vec2(),
      uMax0: vec2(),
      uUse1: vec2(),
      uMax1: vec2(),
      uBloom: { value: 0 },
      uExposure: { value: 1 },
      uVignette: { value: 0 },
      uTime: { value: 0 },
      uFade: { value: 0 },
      uFadeColor: { value: this.fadeColor },
      uDof: { value: 0 },
      uFocus: { value: 3 },
      uRange: { value: 10 },
      uNear: { value: 0.1 },
      uFar: { value: 100 },
      uWarm: { value: 0 },
      uSaturation: { value: 1 },
      uSharp: { value: 0 },
      uTexel: vec2(),
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mFinal);
    this.quad.frustumCulled = false;
    this.qs.add(this.quad);
    this.measure();
    this.rebuild();
  }

  /** Takes effect at the start of the next frame, like every change of size. */
  setQuality(q: QualitySettings): void {
    this.quality = q;
    this.stale = true;
    this.rebuilt = 0;
  }
  /** The window may have changed; the next frame looks. */
  resized(): void {
    this.moved = true;
  }
  /**
   * The only place where canvas and targets change size: right before a frame is drawn, in the same task. Resizing a canvas
   * empties it, so doing it any later would show one blank picture. Returns true when the shape of the picture changed.
   */
  begin(now = performance.now()): boolean {
    const shape = this.moved && this.measure();
    if (shape) this.stale = true;
    this.moved = false;
    if (this.stale && now - this.rebuilt > REBUILD_MS) this.rebuild(now);
    return shape;
  }
  private measure(): boolean {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth),
      h = Math.max(1, this.canvas.clientHeight || window.innerHeight),
      changed = w !== this.width || h !== this.height || this.nextRatio !== this.pixelRatio;
    this.width = w;
    this.height = h;
    return changed;
  }
  /** Canvas pixels per CSS pixel that the current quality asks for; `pixelRatio` follows with the next frame. */
  get nextRatio(): number {
    const { px, mega } = this.quality;
    return Math.min(window.devicePixelRatio || 1, px, Math.sqrt((mega * 1e6) / (this.width * this.height)));
  }

  private rebuild(now = 0): void {
    this.stale = false;
    this.rebuilt = now;
    this.builds++;
    this.pixelRatio = this.nextRatio;
    const q = this.quality,
      W = Math.max(2, Math.floor(this.width * this.pixelRatio)),
      H = Math.max(2, Math.floor(this.height * this.pixelRatio));
    if (this.canvas.width !== W || this.canvas.height !== H) this.gl.setDrawingBufferSize(W, H, 1);
    this.disposeTargets();
    const opt = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    } as const;
    this.target = new THREE.WebGLRenderTarget(W, H, {
      ...opt,
      samples: q.msaa,
      depthBuffer: true,
      depthTexture: q.dof ? new THREE.DepthTexture(W, H, THREE.UnsignedIntType) : null,
      // only the depth of field reads depth, and nothing needs the samples once they are resolved
      resolveDepthBuffer: false,
      storeMultisampledDepthBuffer: false,
    });
    let x = W,
      y = H;
    for (let i = 0; i < q.bloom; i++) {
      x = Math.max(2, x >> 1);
      y = Math.max(2, y >> 1);
      this.downs.push(new THREE.WebGLRenderTarget(x, y, { ...opt, depthBuffer: false }));
      this.ups.push(new THREE.WebGLRenderTarget(x, y, { ...opt, depthBuffer: false }));
    }
    for (const f of this.onResize) f();
  }

  private disposeTargets(): void {
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    for (const t of [...this.downs, ...this.ups]) t.dispose();
    this.downs = [];
    this.ups = [];
  }
  /** Pixels of the scene target that are really drawn. */
  get size(): { w: number; h: number } {
    return { w: used(this.target.width, this.dynamicScale), h: used(this.target.height, this.dynamicScale) };
  }
  /** The target scenes are drawn into; programs depend on it, so whoever compiles ahead of time must bind it. */
  get hdr(): THREE.WebGLRenderTarget {
    return this.target;
  }

  /** Asks for the programs of the last steps to the screen, or the first picture would have to wait for them. */
  prepare(): void {
    const old = this.gl.getRenderTarget(),
      steps: [THREE.ShaderMaterial, THREE.WebGLRenderTarget | null][] = [
        [this.mDown, this.downs[0]],
        [this.mUp, this.ups[0]],
        [this.mFinal, null],
      ];
    for (const [mat, to] of steps) {
      this.quad.material = mat;
      this.gl.setRenderTarget(to);
      this.gl.compile(this.qs, this.cam);
    }
    this.gl.setRenderTarget(old);
  }
  private pass(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.gl.setRenderTarget(to);
    this.gl.render(this.qs, this.cam);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, time: number): void {
    const gl = this.gl,
      L = this.look,
      k = this.dynamicScale,
      T = this.target,
      n = this.downs.length,
      dof = this.quality.dof && T.depthTexture ? L.dof : 0;
    crop(T, k);
    T.resolveDepthBuffer = dof > 0.001;
    gl.setRenderTarget(T);
    gl.clear();
    gl.render(scene, camera);
    gl.shadowMap.autoUpdate = false;
    let src = T;
    for (let i = 0; i < n; i++) {
      const u = this.mDown.uniforms,
        d = this.downs[i];
      crop(d, k);
      u.tMap.value = src.texture;
      u.uTexel.value.set(1 / src.width, 1 / src.height);
      u.uFirst.value = i === 0 ? 1 : 0;
      share(src, u.uUse.value, u.uMax.value);
      this.pass(this.mDown, d);
      src = d;
    }
    for (let i = n - 2; i >= 0; i--) {
      const u = this.mUp.uniforms;
      crop(this.ups[i], k);
      u.tMap.value = src.texture;
      u.tBase.value = this.downs[i].texture;
      u.uTexel.value.set(1 / src.width, 1 / src.height);
      share(src, u.uUse.value, u.uMax.value);
      share(this.downs[i], u.uUseB.value, u.uMaxB.value);
      this.pass(this.mUp, this.ups[i]);
      src = this.ups[i];
    }
    const f = this.mFinal.uniforms;
    f.tScene.value = T.texture;
    f.tBloom.value = src.texture;
    f.tBlur0.value = this.downs[0].texture;
    f.tBlur1.value = this.downs[1].texture;
    f.tDepth.value = dof > 0.001 ? T.depthTexture : null;
    share(T, f.uUse.value, f.uMax.value);
    share(this.downs[0], f.uUse0.value, f.uMax0.value);
    share(this.downs[1], f.uUse1.value, f.uMax1.value);
    f.uBloom.value = L.bloom;
    f.uExposure.value = L.exposure;
    f.uVignette.value = L.vignette;
    f.uTime.value = time % 10;
    f.uFade.value = this.fade;
    f.uWarm.value = L.warm;
    f.uSaturation.value = L.saturation;
    f.uDof.value = dof;
    f.uFocus.value = L.focus;
    f.uRange.value = L.range;
    f.uNear.value = camera.near;
    f.uFar.value = camera.far;
    f.uTexel.value.set(1 / T.width, 1 / T.height);
    const crisp = Math.min(1.2, Math.max(0, (window.devicePixelRatio || 1) / (this.pixelRatio * k) - 1) * 1.2);
    f.uSharp.value = this.quality.msaa ? crisp : crisp + (-0.85 - crisp) * this.soft;
    this.pass(this.mFinal, null);
    gl.shadowMap.autoUpdate = true;
  }

  dispose(): void {
    this.disposeTargets();
    this.gl.dispose();
  }
}

const used = (full: number, k: number): number => Math.max(2, Math.round(full * k));
/** Limits drawing to the used corner of a target. */
function crop(t: THREE.WebGLRenderTarget, k: number): void {
  const w = used(t.width, k),
    h = used(t.height, k);
  t.viewport.set(0, 0, w, h);
  t.scissor.set(0, 0, w, h);
  t.scissorTest = k < 1;
}
/** Tells a shader which part of a texture was drawn. */
function share(t: THREE.WebGLRenderTarget, use: THREE.Vector2, max: THREE.Vector2): void {
  use.set(t.viewport.z / t.width, t.viewport.w / t.height);
  max.set((t.viewport.z - 0.5) / t.width, (t.viewport.w - 0.5) / t.height);
}
