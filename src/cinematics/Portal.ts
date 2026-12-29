import * as THREE from 'three';
import gsap from 'gsap';
import { CONFIG } from '../config';
import type { Assets } from '../core/Assets';
import type { Audio } from '../core/Audio';
import type { Look, Renderer } from '../core/Renderer';
import { clamp, lerp, smooth, wrapAngle } from '../core/util';
import { CARD, type Museum, type Stage } from '../museum/Museum';
import type { MuseumView } from '../museum/MuseumView';
import { WU } from '../world/Materials';
import type { World } from '../world/World';
import { christmasLook, museumLook, nookFov } from './looks';

const D2R = Math.PI / 180,
  V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
/** Monotone cubic through (t, v) keys: one unbroken camera move, no overshoot. */
export function monotone(keys: [number, number][]): (t: number) => number {
  const n = keys.length,
    d: number[] = [],
    m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]));
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 0;
    while (t > keys[i + 1][0]) i++;
    const h = keys[i + 1][0] - keys[i][0],
      s = (t - keys[i][0]) / h,
      s2 = s * s,
      s3 = s2 * s;
    return (
      (2 * s3 - 3 * s2 + 1) * keys[i][1] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * keys[i + 1][1] + (s3 - s2) * h * m[i + 1]
    );
  };
}
/** Scale between museum metres and painting units, and the centre of the invisible frame inside the cabin. */
const S = 0.5,
  END = 1.46,
  E = CONFIG.nook.eye,
  F = V(0, 1.86, E[2] + END * S),
  C = V(0, CARD.y, CARD.z);
/** Distance from the painted surface over the ten seconds (negative = already inside). */
export const approach = monotone([
  [0, 2.97],
  [1, 2.95],
  [2, 2.84],
  [3, 2.58],
  [4, 2.16],
  [5, 1.56],
  [6, 0.86],
  [6.7, 0.1],
  [7.0, -0.28],
  [7.5, -0.82],
  [8.2, -1.2],
  [9, -1.41],
  [10, -END],
]);

export class Portal {
  readonly cam = new THREE.PerspectiveCamera(44, 1, 0.02, 420);
  readonly museumCam = new THREE.PerspectiveCamera(44, 1, 0.02, 60);
  private rt?: THREE.WebGLRenderTarget;
  private letters!: THREE.Points;
  private flakes!: THREE.Points;
  private lu = { uP: { value: 0 }, uTime: { value: 0 }, uH: { value: 720 } };
  private fu = { uT: { value: -1 }, uH: { value: 720 }, uFlow: { value: 1 } };
  readonly look: Look = museumLook();
  readonly k = {
    yaw: 0,
    pitch: 0,
    shift: 0,
    y: 0,
    light: 1,
    npc: 1,
    candle: 0,
    bulbs: 0,
    ear: 0,
    words: 1,
    letters: 0,
    ripple: 0,
    reveal: 0,
    frost: 0,
    align: 1,
    fovK: 0,
    lookK: 0,
    clear: 1,
    hall: 1,
    world: 0,
  };
  private tl?: gsap.core.Timeline;
  t = 0;
  active = false;
  reverse = false;
  private fov0 = 44;
  private emitted = 0;
  calm = false;
  constructor(
    private r: Renderer,
    private museum: Museum,
    private world: World,
    private audio: Audio,
  ) {}

  async load(assets: Assets): Promise<void> {
    const b = new Uint16Array(await assets.binary('card-textpoints.bin')),
      n = b.length / 2,
      p = new Float32Array(n * 3),
      s = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      p[i * 3] = (b[i * 2] / 65535 - 0.5) * CARD.w;
      p[i * 3 + 1] = (0.5 - b[i * 2 + 1] / 65535) * CARD.h;
      p[i * 3 + 2] = 0.002;
      for (let k = 0; k < 3; k++) s[i * 3 + k] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('s', new THREE.BufferAttribute(s, 3));
    this.letters = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: this.lu,
        vertexShader: `attribute vec3 s; uniform float uP, uTime, uH; varying float a; void main(){ float d = s.x * .30 + (position.x / ${CARD.w.toFixed(3)} + .5) * .22; float k = clamp((uP - d) / (1.0 - d), 0.0, 1.0); vec3 p = position; float e = k * k; p.x += (s.x - .5) * .36 * e + sin(s.y * 40.0 + k * 5.0) * .06 * k; p.y += (s.y - .28) * .34 * e + sin(s.z * 30.0 + k * 7.0) * .03 * k; p.z += (.03 + s.z * .62) * e; vec4 mv = modelViewMatrix * vec4(p, 1.0); a = smoothstep(0.0, .05, uP) * (1.0 - smoothstep(.25 + .4 * s.y, .55 + .3 * s.y, k)) * mix(1.0, .6, k) * (.55 + .45 * sin(uTime * 14.0 + s.x * 60.0)); gl_PointSize = clamp(uH * projectionMatrix[1][1] * mix(.0050, .0072 * (.4 + s.z), k) / -mv.z, 1.0, 26.0); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `varying float a; void main(){ float d = length(gl_PointCoord - .5) * 2.0; float g = exp(-d * d * 3.2); if (d > 1.0) discard; gl_FragColor = vec4(vec3(1.9, 1.12, .40) * g * a, 1.0); }`,
      }),
    );
    this.letters.position.copy(this.museum.card.position);
    this.letters.frustumCulled = false;
    this.letters.visible = false;
    this.letters.renderOrder = 8;
    const N = 150,
      fp = new Float32Array(N * 3),
      fs = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      fp[i * 3] = (Math.random() - 0.5) * CARD.w * 0.86;
      fp[i * 3 + 1] = (Math.random() - 0.45) * CARD.h * 0.8;
      for (let k = 0; k < 4; k++) fs[i * 4 + k] = Math.random();
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(fp, 3));
    fg.setAttribute('s', new THREE.BufferAttribute(fs, 4));
    this.flakes = new THREE.Points(
      fg,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: this.fu,
        vertexShader: `attribute vec4 s; uniform float uT, uH, uFlow; varying float a; varying vec2 r; varying float k; void main(){ float t = uT - s.x * 2.3; float q = t * (.30 + s.y * .42) * uFlow; vec3 p = position; p.z += q * (1.1 + s.z * .8); p.x += (position.x * .55 + (s.w - .5) * .5) * q + sin(t * 1.6 + s.y * 20.0) * .035; p.y += (position.y * .5 + (s.z - .56) * .5) * q - .05 * t * t * .3 + cos(t * 1.2 + s.w * 20.0) * .02; vec4 mv = modelViewMatrix * vec4(p, 1.0); float sz = mix(.008, .034, s.z * s.z); a = step(0.0, t) * smoothstep(0.0, .25, t) * smoothstep(.05, .30, -mv.z); r = vec2(cos(t * .8 + s.x * 6.0), sin(t * .8 + s.x * 6.0)); k = step(.72, s.z); gl_PointSize = clamp(uH * projectionMatrix[1][1] * sz / max(.02, -mv.z), 1.5, 120.0); gl_Position = projectionMatrix * mv; if (t < 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`,
        fragmentShader: `varying float a; varying vec2 r; varying float k; void main(){ vec2 q = gl_PointCoord - .5; q = vec2(q.x * r.x - q.y * r.y, q.x * r.y + q.y * r.x) * 2.0; float d = length(q), g = smoothstep(1.0, .15, d); if (k > .5) { float an = atan(q.y, q.x), m = abs(mod(an + 3.14159, 1.0472) - .5236); float arm = smoothstep(.075, .02, abs(sin(m) * d) ) * smoothstep(1.0, .85, d); float m2 = abs(fract(d * 3.2) - .5); arm += smoothstep(.10, .03, abs(m2 - abs(sin(m)) * 1.6)) * step(.22, d) * smoothstep(.95, .6, d) * .7; g = clamp(arm, 0.0, 1.0) * .9 + .10 * smoothstep(1.0, .0, d); } if (g * a < .01) discard; gl_FragColor = vec4(vec3(1.25, 1.38, 1.6), g * a * .92); }`,
      }),
    );
    this.flakes.position.copy(this.museum.card.position);
    this.flakes.position.z += 0.004;
    this.flakes.frustumCulled = false;
    this.flakes.visible = false;
    this.flakes.renderOrder = 9;
    this.museum.scene.add(this.letters, this.flakes);
  }
  /** The way is done and its picture given back: some 20 MB that a phone needs for the village. */
  private spent = false;
  resize(): void {
    if (this.spent) return;
    const t = this.r.hdr,
      q = this.r.quality.portal,
      w = Math.max(2, Math.round(t.width * q)),
      h = Math.max(2, Math.round(t.height * q)),
      samples = this.r.quality.msaa ? 2 : 0;
    if (this.rt?.width === w && this.rt.height === h && this.rt.samples === samples) return;
    this.rt?.dispose();
    this.rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples,
      resolveDepthBuffer: false,
      storeMultisampledDepthBuffer: false,
    });
    this.museum.card.material.uniforms.tPortal.value = this.rt.texture;
  }
  /** Like every target of the renderer, the view through the frame uses only the share that the current resolution asks for. */
  private fit(): void {
    const { w, h } = this.r.size,
      k = this.r.dynamicScale,
      rt = this.rt!,
      u = this.museum.card.material.uniforms,
      pw = Math.max(2, Math.round(rt.width * k)),
      ph = Math.max(2, Math.round(rt.height * k));
    rt.viewport.set(0, 0, pw, ph);
    rt.scissor.set(0, 0, pw, ph);
    rt.scissorTest = k < 1;
    u.uRes.value.set(w, h);
    u.uPart.value.set(pw / rt.width, ph / rt.height);
  }

  /** Into the painting. Starts from whatever direction the visitor is looking. */
  start(view: MuseumView): void {
    const k = this.k;
    this.spent = false;
    this.resize();
    Object.assign(k, {
      yaw: wrapAngle(view.yaw),
      pitch: view.cam.rotation.x,
      shift: view.framing.pitch * view.shiftAmount(),
      y: CONFIG.museum.eye,
      light: 1,
      npc: 1,
      candle: 0,
      bulbs: 0,
      ear: 0,
      words: 1,
      letters: 0,
      ripple: 0,
      reveal: 0,
      frost: 0,
      align: 0.28,
      fovK: 0,
      lookK: 0,
      clear: 1,
      hall: 1,
      world: 0,
    });
    this.fov0 = view.cam.fov;
    const home = view.framing.vfov;
    this.t = 0;
    this.active = true;
    this.reverse = false;
    this.emitted = 0;
    const tl = gsap.timeline({ paused: true }),
      P = CONFIG.portal,
      m = this.museum.card.material.uniforms;
    tl.to(k, { yaw: 0, pitch: 0, shift: view.framing.pitch, duration: 1, ease: 'power2.inOut' }, 0)
      .to(this, { fov0: home, duration: 1, ease: 'power2.inOut' }, 0)
      .to(k, { y: CARD.y, duration: 4.6, ease: 'power1.inOut' }, 0.8)
      .to(k, { shift: 0, duration: 4.8, ease: 'power1.inOut' }, 1)
      .to(k, { clear: 0, duration: 1.3, ease: 'power1.in' }, P.muffleAt)
      .to(k, { hall: 0.1, duration: 1.8, ease: 'power1.inOut' }, P.muffleAt)
      .to(k, { hall: 0, duration: 1.6 }, 5)
      .to(k, { npc: 0, duration: 0.95, ease: 'power2.out' }, P.freezeAt)
      .to(k, { light: 0.34, duration: 1.1, ease: 'power1.inOut' }, P.freezeAt)
      .to(k, { candle: 1, duration: 0.5, ease: 'power2.out' }, P.candleAt)
      .to(k, { bulbs: 1, duration: 1.05, ease: 'none' }, P.candleAt + 0.05)
      .to(k, { ear: 1, duration: 0.09, repeat: 5, yoyo: true, ease: 'sine.inOut' }, P.candleAt + 0.48)
      .to(k, { frost: 1, duration: 1.5, ease: 'power1.inOut' }, P.snowAt)
      .to(k, { letters: 1, duration: 1.9, ease: 'none' }, P.lettersAt)
      .to(k, { words: 0, duration: 0.3, ease: 'power1.in' }, P.lettersAt + 0.06)
      .to(k, { ripple: 1, duration: 1.5, ease: 'none' }, P.lettersAt + 0.1)
      .to(k, { reveal: 1, duration: 1.6, ease: 'none' }, P.lettersAt)
      .to(k, { align: 0, duration: 0.85, ease: 'sine.inOut' }, P.lettersAt + 0.2)
      .to(k, { lookK: 1, duration: 1.15, ease: 'sine.inOut' }, 5.45)
      .to(k, { fovK: 1, duration: 2.3, ease: 'sine.inOut' }, 4.5)
      .to(k, { world: 1, duration: 2.6, ease: 'power1.inOut' }, 6.4);
    this.tl = tl;
    this.letters.visible = this.flakes.visible = true;
    void m;
    const A = this.audio;
    this.cues = [
      // a candle, frost on the glass, the letters come loose, and a long breath whose height is the moment of passing through
      [3.02, () => A.play('chime', { gain: 0.18, rate: 2 ** (-5 / 12) })],
      [3.95, () => A.play('frost_melt', { gain: 0.8 })],
      [4.9, () => A.play('sparkle')],
      [5.1, () => A.play('portal_low')],
      [5.7, () => A.play('portal_whoosh')],
      [6.6, () => A.play('sparkle', { gain: 0.5 })],
    ];
  }
  /**
   * Out of the painting: the room flattens into the catless card and the frame closes around it. The lens passes the surface at
   * about 1.4 s. Up to there the room is drawn directly, from there on as the content of the card, so whatever only one of the
   * two would show (the light of the hall, the painted window laid over the real one) has to wait until then, or it would flash.
   */
  startReturn(): void {
    const k = this.k;
    this.spent = false;
    this.resize();
    Object.assign(k, {
      yaw: 0,
      pitch: 0,
      shift: 0,
      y: CARD.y,
      light: 0.3,
      npc: 0,
      candle: 0.6,
      bulbs: 1,
      ear: 0,
      words: 0,
      letters: 0,
      ripple: 0,
      reveal: 1,
      frost: 0,
      align: 0,
      fovK: 1,
      lookK: 1,
      clear: 0,
      hall: 0,
      world: 1,
    });
    this.t = 0;
    this.active = true;
    this.reverse = true;
    this.fov0 = 44;
    const tl = gsap.timeline({ paused: true });
    tl.to(k, { fovK: 0, duration: 2.4, ease: 'sine.inOut' }, 0)
      .to(k, { align: 0.28, duration: 0.8, ease: 'sine.inOut' }, 1.8)
      .to(k, { reveal: 0, duration: 1.4, ease: 'none' }, 1.45)
      .to(k, { ripple: 1, duration: 1.5, ease: 'none' }, 1.42)
      .to(k, { lookK: 0, duration: 1.3, ease: 'sine.inOut' }, 1.45)
      .to(k, { words: 1, duration: 0.8 }, 2.4)
      .to(k, { candle: 0, bulbs: 0, duration: 1.0 }, 2.9)
      .to(k, { world: 0, duration: 1.4 }, 0.6)
      .to(k, { light: 1, duration: 1.9, ease: 'sine.inOut' }, 2.9)
      .to(k, { npc: 1, duration: 1.4, ease: 'power1.in' }, 3.1)
      .to(k, { hall: 1, duration: 1.8 }, 3.0)
      .to(k, { clear: 1, duration: 2.0, ease: 'power1.out' }, 3.1)
      .to(k, { y: CONFIG.museum.eye, duration: 2.8, ease: 'sine.inOut' }, 1.6);
    this.tl = tl;
    this.cues = [
      [0.02, () => this.audio.play('portal_low', { gain: 0.8 })],
      [0.6, () => this.audio.play('portal_whoosh', { gain: 0.75 })],
      [1.0, () => this.audio.play('sparkle', { gain: 0.7 })],
    ];
    this.letters.visible = false;
    this.flakes.visible = false;
  }
  private cues: [number, () => void][] = [];
  static readonly outAt = monotone([
    [0, -END],
    [0.5, -1.31],
    [1.0, -0.74],
    [1.35, -0.02],
    [1.8, 0.62],
    [2.4, 1.26],
    [3.0, 1.8],
    [3.7, 2.34],
    [4.6, 2.83],
    [5.4, 2.97],
  ]);
  /** The way out leads softly through the dark, which stays until the bright card has taken the place of the dim room. */
  get shade(): number {
    return this.reverse && this.active ? 0.62 * smooth(0.7, 1.5, this.t) * (1 - smooth(1.95, 3, this.t)) : 0;
  }
  get inside(): boolean {
    return this.d < 0.055;
  }
  private d = 3;

  update(dt: number, time: number, view: MuseumView): void {
    const t0 = this.t;
    this.t += dt;
    const t = this.t,
      k = this.k;
    this.tl!.time(Math.min(t, this.tl!.duration()));
    for (const c of this.cues) if (c[0] > t0 && c[0] <= t) c[1]();
    this.cues = this.cues.filter((c) => c[0] > t);
    const aspect = this.r.width / this.r.height,
      d = (this.d = this.reverse ? Portal.outAt(t) : approach(t)),
      fovN = nookFov(aspect),
      home = view.framing.vfov,
      fov = lerp(this.reverse ? home : this.fov0, fovN, k.fovK);
    const sway = this.calm ? 0 : 1,
      mc = this.museumCam,
      end = clamp(-d / END);
    const pitch =
      k.pitch +
      CONFIG.nook.pitch * smooth(0, 1, end) +
      (this.reverse ? 0 : Math.sin(t * 1.1) * 0.0025 * sway * smooth(1, 3, t) * smooth(9.6, 8, t));
    mc.aspect = aspect;
    mc.fov = fov;
    const yEnd = (E[1] - F.y) / S;
    mc.position.set(0, k.y + yEnd * smooth(0, 1, end), CARD.z + d);
    mc.rotation.set(pitch, k.yaw, 0, 'YXZ');
    mc.updateProjectionMatrix();
    const shift = this.reverse ? view.framing.pitch * smooth(1.8, 5, t) : k.shift;
    mc.projectionMatrix.elements[9] += Math.tan(shift) / Math.tan((fov * D2R) / 2);
    mc.projectionMatrixInverse.copy(mc.projectionMatrix).invert();
    mc.updateMatrixWorld();
    const c = this.cam;
    c.aspect = aspect;
    c.fov = fov;
    c.position.copy(mc.position).sub(C).multiplyScalar(S).add(F);
    c.quaternion.copy(mc.quaternion);
    c.updateProjectionMatrix();
    c.projectionMatrix.copy(mc.projectionMatrix);
    {
      const n = 0.02,
        f = 420,
        e = c.projectionMatrix.elements;
      e[10] = (f + n) / (n - f);
      e[14] = (2 * f * n) / (n - f);
    }
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.updateMatrixWorld();
    // while the surface dissolves, the real window is laid exactly over the painted one
    if (!this.inside && k.align > 0) {
      const a = V(0, CARD.y + 0.075 * CARD.h, CARD.z),
        nc = a.clone().project(mc),
        ne = a
          .clone()
          .add(V(0.4535 * CARD.w, 0, 0))
          .project(mc),
        w = V(0, 1.79, 0),
        nw = w.clone().project(c),
        we = w
          .clone()
          .add(V(1.08, 0, 0))
          .project(c);
      const z = lerp(1, (ne.x - nc.x) / Math.max(1e-4, we.x - nw.x), k.align),
        ox = lerp(nw.x, nc.x, k.align) - z * nw.x,
        oy = lerp(nw.y, nc.y, k.align) - z * nw.y,
        e = c.projectionMatrix.elements;
      for (let i = 0; i < 4; i++) {
        const w3 = e[i * 4 + 3];
        e[i * 4] = z * e[i * 4] + ox * w3;
        e[i * 4 + 1] = z * e[i * 4 + 1] + oy * w3;
      }
      c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    }
    const A = museumLook(),
      B = christmasLook(),
      q = k.lookK;
    for (const n of Object.keys(A) as (keyof Look)[]) this.look[n] = lerp(A[n], B[n], q);
    this.look.dof = this.calm ? 0 : 0.42 * smooth(0.2, 1, end);
    this.look.focus = lerp(1.5, 3.25, end);
    this.look.range = 60;
    Object.assign(this.r.look, this.look);
    const u = this.museum.card.material.uniforms;
    u.uTime.value = time;
    // from near by the card fills the whole view: without the eye adapting to it, it would flash up white between two dark rooms
    u.uLit.value = (0.98 / this.look.exposure) * lerp(0.48, 1, smooth(0.85, 1.95, d));
    u.uGain.value = (B.exposure / this.look.exposure) * lerp(1, 1.25, smooth(0.1, 0.8, d));
    u.uCandle.value = k.candle;
    u.uBulbs.value = k.bulbs;
    u.uEar.value = k.ear;
    u.uText.value = k.words;
    u.uRipple.value = this.calm ? 0 : k.ripple;
    u.uReveal.value = k.reveal;
    u.uFrost.value = k.frost * (1 - smooth(0.5, 1, k.reveal));
    this.museum.setLight(k.light * (A.exposure / this.look.exposure) ** 0.6);
    this.lu.uP.value = k.letters;
    this.lu.uTime.value = time;
    this.lu.uH.value = this.fu.uH.value = this.r.size.h / 2;
    this.fu.uT.value = this.reverse ? -1 : t - 4;
    WU.uGlowK.value = 1;
    this.audio.museum(k.hall, k.clear, 0.12);
    this.audio.worldLevel(k.world, 0.2);
    // flakes and light brushing past the lens on the way in
    if (this.inside && !this.reverse && t < 8.6) {
      this.emitted += dt * 60;
      while (this.emitted > 1) {
        this.emitted--;
        const f = c.getWorldDirection(V()),
          p = c.position
            .clone()
            .addScaledVector(f, 0.5 + Math.random() * 1.6)
            .add(V((Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 0.9, 0));
        const g = Math.random() < 0.4;
        this.world.fx.emit({
          p,
          v: V((Math.random() - 0.5) * 0.15, (Math.random() - 0.4) * 0.12, 0.35 + Math.random() * 0.5),
          life: 0.9 + Math.random() * 0.8,
          size: [g ? 0.035 : 0.018, g ? 0.01 : 0.02],
          color: g ? new THREE.Color(1, 0.68, 0.24) : new THREE.Color(0.75, 0.85, 1),
          alpha: 0.75,
          kind: g ? 1 : 0,
        });
      }
    }
  }
  render(time: number): void {
    if (this.inside) {
      this.r.render(this.world.scene, this.cam, time);
      return;
    }
    const gl = this.r.gl;
    if (this.k.reveal > 0.001 && this.rt) {
      const s = this.world.snow.points.visible;
      this.fit();
      gl.setRenderTarget(this.rt);
      gl.clear();
      gl.render(this.world.scene, this.cam);
      gl.setRenderTarget(null);
      this.world.snow.points.visible = s;
    }
    this.r.render(this.museum.scene, this.museumCam, time);
  }
  /** Everything the take will show reaches the graphics card beforehand, in portions that nobody notices in the hall. */
  async warm(village: Stage, hall: Stage): Promise<void> {
    const gl = this.r.gl;
    this.cam.position.set(...E);
    this.cam.rotation.set(CONFIG.nook.pitch, 0, 0);
    this.cam.aspect = this.r.width / this.r.height;
    this.cam.fov = nookFov(this.cam.aspect);
    this.cam.updateProjectionMatrix();
    this.cam.updateMatrixWorld();
    this.world.setShadowSpan(20);
    await village.warm(this.world.scene);
    await hall.warm(this.letters);
    await hall.warm(this.flakes);
    // the opening view once, off screen: buffers in their final size, shadows, light map
    this.world.update(1 / 60, this.cam, V(0, 0.6, 1), this.r.size.h);
    await hall.rest();
    this.fit();
    gl.setRenderTarget(this.rt!);
    gl.clear();
    gl.render(this.world.scene, this.cam);
    gl.setRenderTarget(null);
    await hall.rest();
  }
  finish(): void {
    this.active = false;
    this.spent = true;
    this.rt?.dispose();
    this.rt = undefined;
    this.museum.card.material.uniforms.tPortal.value = null;
    this.letters.visible = this.flakes.visible = false;
    this.tl?.kill();
  }
}
