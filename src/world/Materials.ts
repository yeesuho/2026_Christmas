import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Assets } from '../core/Assets';
import { partsOf } from '../core/parts';
import { clonePatched, inject, patch } from '../core/patch';
import type { GlowField } from './Glow';

const B = CONFIG.world.bounds;
export const SKY_GLSL = /* glsl */ `
uniform float uDawn;
vec3 skyBase(vec3 d){ float h = clamp(d.y, -.12, 1.0); vec3 top = vec3(.0062, .0115, .034), mid = vec3(.017, .029, .082), low = vec3(.044, .052, .132), rim = vec3(.150, .078, .160);
  vec3 c = mix(mid, top, smoothstep(.18, .75, h)); c = mix(low, c, smoothstep(.02, .30, h)); float a = .55 + .45 * d.x * .4 - d.z * .28; c = mix(c, rim, (1.0 - smoothstep(-.02, .12, h)) * clamp(a, .25, 1.0) * .75); return c; }
// the last light behind the mountains: mauve close to the land, violet above it, strongest where the village looks
vec3 horizon(vec3 d){ float h = max(d.y, 0.0), a = clamp(.50 + .22 * d.x - .46 * d.z, .16, 1.0); return (vec3(.050, .012, .026) * exp(-h * h * 24.0) + vec3(.002, .003, .018) * exp(-h * 3.0)) * a; }`;

/** Shared uniforms of the painted night. */
export const WU = {
  tGlow: { value: null as THREE.Texture | null },
  uGlowBox: { value: new THREE.Vector4(B.x0, B.z0, B.x1 - B.x0, B.z1 - B.z0) },
  uTime: { value: 0 },
  uFog: { value: 0.0088 },
  uFogMax: { value: 0.94 },
  uGlowK: { value: 1 },
  uDawn: { value: 0 },
  uSun: { value: 0 },
  uIn: { value: [new THREE.Vector4(-4.62, 0.0, 4.62, 8.0), new THREE.Vector4(-2.0, -79.7, 5.0, -70.3)] },
  uInY: { value: new THREE.Vector4(-0.3, 5.9, -2.8, 4.0) },
  uInAmb: { value: [new THREE.Color(0.44, 0.285, 0.2), new THREE.Color(0.46, 0.31, 0.19)] },
  uWind: { value: new THREE.Vector3(1, 0, 0.3) },
  uCat: { value: new THREE.Vector3() },
  /** Where the cats stand and which way they look: the one you lead, then its friends. */
  uPaws: { value: Array.from({ length: 5 }, () => new THREE.Vector4(0, -99, 0, 0)) },
  uFade: { value: 1 },
};
const COMMON = /* glsl */ `
uniform vec4 uPaws[5]; uniform sampler2D tGlow; uniform vec4 uGlowBox, uInY; uniform vec4 uIn[2]; uniform vec3 uInAmb[2]; uniform float uTime, uFog, uFogMax, uGlowK, uSun, uFade; varying vec3 vWorld;
${SKY_GLSL}
float insideOf(vec3 p){ float a = step(uIn[0].x, p.x) * step(p.x, uIn[0].z) * step(uIn[0].y, p.z) * step(p.z, uIn[0].w) * step(uInY.x, p.y) * step(p.y, uInY.y - .05 - .556 * abs(p.x)); float b = step(uIn[1].x, p.x) * step(p.x, uIn[1].z) * step(uIn[1].y, p.z) * step(p.z, uIn[1].w) * step(uInY.z, p.y) * step(p.y, uInY.w - .15 - .83 * abs(p.x - 1.5)); return a > .5 ? 1.0 : b > .5 ? 2.0 : 0.0; }
vec3 glowAt(vec3 p, vec3 n, float inside){ vec2 uv = (p.xz - uGlowBox.xy) / uGlowBox.zw; vec4 g = texture2D(tGlow, uv); vec2 e = .55 / uGlowBox.zw; float l = dot(g.rgb, vec3(.3333)) + 1e-4;
  vec2 gr = vec2(dot(texture2D(tGlow, uv + vec2(e.x, 0.0)).rgb - texture2D(tGlow, uv - vec2(e.x, 0.0)).rgb, vec3(.3333)), dot(texture2D(tGlow, uv + vec2(0.0, e.y)).rgb - texture2D(tGlow, uv - vec2(0.0, e.y)).rgb, vec3(.3333))) / l;
  // the map knows no walls, and a lamp outside would drag the light of a room outwards: along its walls it comes from the middle
  float wall = 0.0; if (inside > .5) { vec4 b = inside < 1.5 ? uIn[0] : uIn[1]; vec2 q = (b.xy + b.zw - 2.0 * p.xz) / (b.zw - b.xy); wall = smoothstep(.60, .97, max(abs(q.x), abs(q.y))) * smoothstep(-.25, .05, dot(n.xz, q)) * smoothstep(.85, .45, abs(n.y)) * smoothstep(.92, .45, dot(normalize(gr + 1e-5), normalize(q + 1e-5))); gr = mix(gr, q * 1.1, wall); }
  float ly = g.a / l - 12.0; vec3 L = normalize(vec3(gr.x * 1.7, clamp((ly - p.y) * .42, -.7, 1.0) + .22, gr.y * 1.7)); float w = clamp(dot(n, L) * .72 + .28, 0.0, 1.0); float fall = exp(-max(0.0, abs(p.y - ly + .6) - 1.4) * .40);
  // what snow or floor boards throw back reaches the sides no lamp looks at
  float bounce = (inside > .5 && inside < 1.5 ? .11 : .05) * (1.0 - .8 * n.y); return mix(vec3(l), g.rgb, 1.04) * (w * w * (1.0 - .62 * wall) / (1.0 + .55 * l * wall) + bounce) * fall * uGlowK * 2.25; }
// the lamps of the map throw no shadows: under a cat they are dimmed, more the closer it is to the ground
float under(vec3 p, float up){ float k = 1.0; if (up > .3) for (int i = 0; i < 5; i++) { vec4 c = uPaws[i]; vec2 d = p.xz - c.xz; float h = c.y - p.y; if (dot(d, d) < 1.2 && h > -.3 && h < 1.6) { float s = sin(c.w), o = cos(c.w), wide = 1.0 + max(h, 0.0) * .7; vec2 q = vec2(d.x * o - d.y * s, d.x * s + d.y * o - .06) / (vec2(.27, .44) * wide); k *= 1.0 - .78 * exp(-dot(q, q)) * smoothstep(-.3, -.08, h) * exp(-max(h, 0.0) * 1.9); } } return k; }`;
/** What the sky throws back at snow that looks down: as bright as before, but blue like the field and not like the lamps in the photograph. */
const cool = (k: string): string =>
  `{ float low = (${k}) * (1.0 - uSun); vec3 hue = vec3(.60, .92, 2.68), l = vec3(.3, .6, .1); irradiance = mix(irradiance, dot(irradiance, l) * hue, low); radiance = mix(radiance, dot(radiance, l) * hue, low); }\n#include <lights_fragment_end>`;

/** Adds the glow map, indoor ambience and aerial perspective to any standard material. */
export function worldPatch(m: THREE.Material): void {
  patch(m, 'world', (s) => {
    const cat = s.fragmentShader.includes('vRest'); // coats take no shadow from themselves
    Object.assign(s.uniforms, WU);
    s.vertexShader = inject(s.vertexShader, '#include <common>', '#include <common>\nvarying vec3 vWorld;');
    s.vertexShader = inject(
      s.vertexShader,
      '#include <project_vertex>',
      `#include <project_vertex>\n{ vec4 wp = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nwp = instanceMatrix * wp;\n#endif\nvWorld = (modelMatrix * wp).xyz; }`,
    );
    s.fragmentShader = inject(s.fragmentShader, '#include <common>', `#include <common>\n${COMMON}`);
    if (s.fragmentShader.includes('#include <lights_fragment_end>'))
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
      { float ins = insideOf(vWorld); vec3 wn = inverseTransformDirection(normal, viewMatrix); vec3 warm = glowAt(vWorld, wn, ins);${cat ? '' : ' float shut = under(vWorld, wn.y); warm *= shut; reflectedLight.indirectDiffuse *= mix(1.0, shut, .8);'}
        if (ins > .5) { reflectedLight.indirectDiffuse *= .16; reflectedLight.directDiffuse *= mix(1.0, .55, step(1.5, ins)); reflectedLight.indirectDiffuse += (ins < 1.5 ? uInAmb[0] : uInAmb[1]) * (.62 + .38 * wn.y) * material.diffuseColor${cat ? '' : ' * shut'}; }
        reflectedLight.directDiffuse += warm * material.diffuseColor; reflectedLight.indirectSpecular += warm * mix(.03, .22, 1.0 - material.roughness) * mix(vec3(1.0), material.specularColor, .5); }`,
      );
    if (s.fragmentShader.includes('#include <fog_fragment>'))
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <fog_fragment>',
        `{ vec3 vd = vWorld - cameraPosition; float d = length(vd); float f = 1.0 - exp(-pow(d * uFog, 1.45)); f *= mix(1.0, .55, smoothstep(-2.0, 14.0, vWorld.y)); if (insideOf(vWorld) > .5) f *= .25; vec3 fc = mix(skyBase(normalize(vec3(vd.x, max(vd.y, 0.0) + d * .05, vd.z))), vec3(.031, .046, .118), .45); fc = mix(fc, vec3(1.2, .72, .30), uSun * .75); gl_FragColor.rgb = mix(gl_FragColor.rgb, fc, clamp(f, 0.0, uFogMax)); }`,
      );
  });
}

type Def = {
  tex?: string;
  scale?: [number, number];
  rough?: number;
  metal?: number;
  color?: number;
  n?: number;
  emissive?: number;
  ei?: number;
  ao?: boolean;
  side?: THREE.Side;
};
const DEFS: Record<string, Def> = {
  plank: { tex: 'plank', scale: [1.7, 1.7], color: 0xffeedd, n: 1 },
  redplank: { tex: 'redplank', scale: [2.0, 2.0], color: 0xffe9e2, n: 0.9 },
  beam: { tex: 'beam', scale: [1.7, 0.8], n: 0.9 },
  oakfloor: { tex: 'oakfloor', scale: [2.2, 1.1], color: 0xc08a62, n: 0.7 },
  stone: { tex: 'stone', scale: [1.7, 1.7], n: 1, rough: 0.92 },
  plaster: { tex: 'plaster', scale: [2.6, 2.6], n: 0.6, rough: 0.92 },
  bark: { tex: 'bark', scale: [0.8, 1.4], n: 1.2, rough: 0.95, color: 0xd2ccc8 },
  knit: { tex: 'knit', scale: [0.42, 0.42], n: 1.3, rough: 0.95 },
  green: { color: 0x3f7a4c, rough: 0.9 },
  red: { color: 0xa5161c, rough: 0.5 },
  velvet: { color: 0x820c15, rough: 0.78, side: THREE.DoubleSide },
  cream: { color: 0xf1e4cd, rough: 0.42, side: THREE.DoubleSide },
  wax: { color: 0xf5e6c8, rough: 0.5, emissive: 0xffa24a, ei: 0.16 },
  brass: { color: 0xb98a45, rough: 0.34, metal: 0.85 },
  gold: { color: 0xd8a044, rough: 0.32, metal: 0.8 },
  iron: { color: 0x23242a, rough: 0.55, metal: 0.4 },
  orange: { color: 0xf07a14, rough: 0.46 },
  leaf: { color: 0x2e6b2b, rough: 0.5, side: THREE.DoubleSide },
  cocoa: { color: 0x4a2413, rough: 0.25 },
  marsh: { color: 0xfaf2ea, rough: 0.75 },
  berry: { color: 0xb80f16, rough: 0.2 },
  cone: { color: 0x5b3420, rough: 0.85 },
  wreath: { color: 0x2a5a36, rough: 0.85 },
  sprigN: { color: 0x35633c, rough: 0.8 },
  giftR: { color: 0xa3151c, rough: 0.42 },
  giftG: { color: 0x1c5b35, rough: 0.42 },
  giftC: { color: 0xe6d3ae, rough: 0.5 },
  giftB: { color: 0x274a80, rough: 0.42 },
  ribbon: { color: 0xe1a53d, rough: 0.35, metal: 0.25 },
  ribbonR: { color: 0xb5121b, rough: 0.4 },
  straw: { color: 0xc9a35a, rough: 0.95 },
  rug: { color: 0x8a1c22, rough: 0.98 },
  rugring: { color: 0xe2d3b8, rough: 0.98 },
  char: { color: 0x1a1412, rough: 0.98 },
  book1: { color: 0x7a2b22, rough: 0.7 },
  book2: { color: 0x26493a, rough: 0.7 },
  book3: { color: 0x2f3a66, rough: 0.7 },
  book4: { color: 0xa9803c, rough: 0.7 },
  rock: { color: 0x86828f, rough: 0.95 },
  darkwood: { color: 0x2a170d, rough: 0.8 },
  icewater: { color: 0x0d3345, rough: 0.05 },
};

/** Per-building dimmer for windows, bulbs and lanterns. */
export interface Power {
  value: number;
}
export class WorldMaterials {
  private cache = new Map<string, THREE.Material>();
  private tx = new Map<string, THREE.Texture>();
  readonly all: THREE.Material[] = [];
  constructor(
    private assets: Assets,
    glow: GlowField,
  ) {
    WU.tGlow.value = glow.target.texture;
  }
  async load(names: string[]): Promise<void> {
    await Promise.all(
      names.map(async (n) => {
        const [base, o] = n.split(':');
        // the card in the hall shares the picture of the frost; there it is the other way up
        const t = await this.assets.texture(base, { srgb: o === 's', repeat: true, flipY: base === 'frost' });
        this.tx.set(base, t);
      }),
    );
  }
  async loadAll(): Promise<void> {
    await this.load([
      'plank_c:s',
      'plank_n',
      'plank_r',
      'redplank_c:s',
      'redplank_n',
      'redplank_r',
      'beam_c:s',
      'beam_n',
      'beam_r',
      'oakfloor_c:s',
      'oakfloor_n',
      'oakfloor_r',
      'stone_c:s',
      'stone_n',
      'plaster_c:s',
      'plaster_n',
      'bark_c:s',
      'bark_n',
      'knit_c:s',
      'knit_n',
      'sprig:s',
      'snow_n',
      'flag_c:s',
      'flag_n',
      'frost',
      'ice_c',
      'ice_n',
      'ground',
    ]);
  }
  texture(n: string): THREE.Texture {
    const t = this.tx.get(n);
    if (!t) throw new Error(`texture ${n} not loaded`);
    return t;
  }
  get(name: string, power?: Power): THREE.Material {
    const n = name.replace(/\.\d+$/, '');
    const dyn = ['window', 'bulb', 'bulbglow', 'stained', 'ember'].includes(n);
    const key = dyn && power ? undefined : n;
    if (key && this.cache.has(key)) return this.cache.get(key)!;
    const m = this.make(n, power ?? { value: 1 });
    if (key) this.cache.set(key, m);
    this.all.push(m);
    return m;
  }
  private make(n: string, p: Power): THREE.Material {
    if (n === 'snow') return this.snow();
    if (n === 'snowTree') {
      const m = this.snow();
      partPatch(m);
      crumbPatch(m);
      return m;
    }
    if (n === 'pane') return this.pane();
    if (n === 'green') return this.hedge();
    if (n === 'sprig') return this.sprig();
    if (n === 'sprigBig') return this.sprig(p);
    if (n === 'window' || n === 'stained') return this.window(n === 'stained', p);
    if (n === 'bulb' || n === 'bulbglow' || n === 'ember') return this.bulb(n, p);
    if (n === 'frost') {
      const m = new THREE.MeshStandardMaterial({ color: 0xb8c9e8, roughness: 0.6, transparent: true, opacity: 0.9 });
      worldPatch(m);
      return m;
    }
    const d = DEFS[n] ?? { color: 0xaaaaaa, rough: 0.8 };
    const m = new THREE.MeshStandardMaterial({
      color: d.color ?? 0xffffff,
      roughness: d.rough ?? 1,
      metalness: d.metal ?? 0,
      vertexColors: true,
      side: d.side ?? THREE.FrontSide,
    });
    if (d.tex) {
      const s = d.scale!;
      const set = (k: string): THREE.Texture | undefined => {
        const t = this.tx.get(`${d.tex}_${k}`)?.clone();
        if (t) {
          t.repeat.set(1 / s[0], 1 / s[1]);
          t.needsUpdate = true;
        }
        return t;
      };
      m.map = set('c') ?? null;
      m.normalMap = set('n') ?? null;
      m.roughnessMap = set('r') ?? null;
      m.normalScale.set(d.n ?? 1, -(d.n ?? 1));
      if (d.tex === 'bark')
        for (const t of [m.map, m.normalMap])
          if (t) {
            t.rotation = Math.PI / 2;
          }
    }
    if (d.emissive) {
      m.emissive.set(d.emissive);
      m.emissiveIntensity = d.ei ?? 1;
    }
    if (n === 'plaster') m.color.setRGB(1.5, 1.52, 1.62);
    m.envMapIntensity = d.metal ? 1 : 0.35;
    if (n in PAPERS) paperPatch(m, n);
    if (n === 'bark') barkPatch(m);
    if (n === 'stone' || n === 'plank' || n === 'beam') dustPatch(m, this.tx.get('snow_n')!, n === 'stone' ? 0.1 : 0);
    if (n === 'rug' || n === 'rugring') rugPatch(m);
    worldPatch(m);
    return m;
  }
  /**
   * The small windows of the cat's home seen from inside: hills and a few lights in a blue night, snow coming down, more of it on
   * the bars, and frost flowers that grow in from the corners. The sky is painted by the direction one looks, so it stays far away.
   */
  private pane(): THREE.Material {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, envMapIntensity: 0.1 });
    patch(m, 'pane', (s) => {
      s.uniforms.tFrost = { value: this.tx.get('frost')! };
      s.vertexShader = inject(s.vertexShader, '#include <common>', '#include <common>\nvarying vec2 vPane;');
      s.vertexShader = inject(
        s.vertexShader,
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPane = vec2(uv.x - .5, (1.0 - uv.y) * 1.35);',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <common>',
        `#include <common>\nvarying vec2 vPane; uniform sampler2D tFrost; vec3 gNight; float ph(vec2 p){ return fract(sin(dot(p, vec2(12.9, 78.2))) * 43758.5); } float pn(float x){ float i = floor(x), f = fract(x); return mix(ph(vec2(i, 3.0)), ph(vec2(i + 1.0, 3.0)), f * f * (3.0 - 2.0 * f)); }`,
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <map_fragment>',
        `{ vec3 d = normalize(vWorld - cameraPosition); float up = d.y / max(length(d.xz), .2), az = d.z / max(abs(d.x), .12) * 6.0 + step(0.0, d.x) * 47.0 + 90.0;
          vec3 c = vec3(.006, .016, .062) + vec3(.012, .020, .056) * smoothstep(.75, .0, up) + vec3(.030, .046, .090) * exp(-3.0 * acos(clamp(dot(d, vec3(-.42, .52, -.74)), -1.0, 1.0)));
          float hill = .050 + .085 * pn(az * .55) + .012 * pn(az * 2.7), wood = hill + .070 * pn(az * 1.3 + 9.0) * (1.0 - abs(fract(az * 3.0) * 2.0 - 1.0)) + .02;
          c = mix(c, vec3(.006, .012, .036), smoothstep(.012, -.012, up - wood)); c = mix(c, vec3(.026, .054, .165) * (.75 + 1.4 * clamp(hill - up, 0.0, .5)), smoothstep(.008, -.008, up - hill));
          vec2 lc = vec2(az * 1.5, 0.0); float li = ph(floor(lc) + 31.0); float ld = length(vec2(fract(lc.x) - .5, (up - hill + .035 + .05 * li) * 9.0)); c += vec3(1.0, .50, .15) * step(.55, li) * (smoothstep(.040, .018, ld) * 1.1 + exp(-ld * ld * 90.0) * .10);
          // flakes near and far behind the glass
          vec2 way = vec2(d.z, d.y) / max(abs(d.x), .15); for (int i = 0; i < 3; i++) { float z = .5 + float(i) * .9; vec2 q = (vWorld.zy + way * z) * (3.4 - .5 * float(i)) + vec2(sin(uTime * .4 + float(i) * 2.0) * .35, uTime * (.9 - .15 * float(i))); vec2 id = floor(q); float r = ph(id + float(i) * 7.0); vec2 o = vec2(fract(r * 7.0), ph(id + 5.0)) * .7 + .15; c += vec3(.42, .54, .90) * smoothstep(.020 + .035 * fract(r * 13.0), .008, length(fract(q) - o)) * step(.52, r) * .42; }
          vec2 p = vPane; float ax = abs(p.x), side = p.y > .85 ? (1.0 - length(vec2(p.x, p.y - .85)) * 2.0) * .5 : .5 - ax, bar = abs(p.y - .731) - .017, post = ax - .017;
          float f = texture2D(tFrost, p * .92 + .13).r + texture2D(tFrost, p.yx * 1.7 + .4).r * .7, near = min(side, post);
          float corner = exp(-min(side, .2) * 8.0) * (exp(-p.y * 3.2) * 1.15 + exp(-max(bar, 0.0) * 9.0) * .55 + smoothstep(.95, 1.35, p.y) * .75) + exp(-post * 13.0) * (exp(-p.y * 7.0) * .7 + exp(-max(bar, 0.0) * 14.0) * .35);
          float veil = smoothstep(.32, 1.05, corner + f * .22), fern = smoothstep(.10, .62, f) * smoothstep(.16, .62, corner); float ice = clamp(veil * .55 + fern, 0.0, 1.0);
          // snow that has settled on the sill outside and on the cross bar
          float hx = (ax - .2585) / .2415, heap = sqrt(max(0.0, 1.0 - hx * hx * hx * hx)) * (.75 + .35 * pn(p.x * 13.0 + 40.0)), lie = max(smoothstep(.004, -.004, p.y - .075 * heap - .03 * ax), smoothstep(.004, -.004, p.y - .748 - .030 * heap) * step(.731, p.y));
          c = mix(c, vec3(.045, .080, .215) + vec3(.13, .16, .24) * f, ice * .85); c = mix(c, vec3(.085, .125, .270), lie); gNight = c; diffuseColor.rgb = vec3(.006) + vec3(.07, .075, .09) * ice + vec3(.26, .28, .32) * lie; }`,
      );
      s.fragmentShader = inject(s.fragmentShader, '#include <emissivemap_fragment>', 'totalEmissiveRadiance += gNight * 1.15;');
    });
    worldPatch(m);
    return m;
  }
  /** Clipped box trees at the doors: small leaves with their own shade and tilt, and an outline of leaves instead of a ball. */
  private hedge(): THREE.Material {
    const m = new THREE.MeshStandardMaterial({ color: 0x3f7a4c, roughness: 0.75, vertexColors: true, envMapIntensity: 0.25 });
    patch(m, 'hedge', (s) => {
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <common>',
        '#include <common>\nvec4 gLeaf; vec3 lh(vec2 p){ return fract(sin(vec3(dot(p, vec2(12.9, 78.2)), dot(p, vec2(39.3, 11.1)), dot(p, vec2(73.1, 52.2)))) * 43758.5); }',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <color_fragment>',
        // two layers of small pointed leaves; the crown of the ball stands out of its cap of snow and is left away
        `#include <color_fragment>\n{ vec3 wn = inverseTransformDirection(normalize(vNormal), viewMatrix), a = abs(wn); if (wn.y > .60) discard; vec2 at = (a.y > a.x && a.y > a.z ? vWorld.xz : a.x > a.z ? vWorld.zy : vWorld.xy); float best = 0.0, rim = 0.0; vec3 id = vec3(.5);
          for (int k = 0; k < 2; k++) { vec2 u = at * (k == 0 ? 30.0 : 37.0) + float(k) * 7.3, g = floor(u); for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) { vec2 c = g + vec2(i, j); vec3 h = lh(c); vec2 q = u - c - .5 - .55 * (h.xy - .5); float t = h.z * 6.28; q = vec2(q.x * cos(t) + q.y * sin(t), q.y * cos(t) - q.x * sin(t)); float leaf = 1.0 - (abs(q.y) * 2.1 + q.x * q.x * 1.9) * 1.25, top = leaf > 0.0 ? .3 + h.x + leaf * .2 : 0.0; if (top > best) { best = top; id = h; rim = leaf; gLeaf = vec4(h - .5, abs(q.y)); } } }
          float nv = abs(dot(normalize(vNormal), normalize(vViewPosition))); if (nv < (best > 0.0 ? .10 : .34)) discard;
          diffuseColor.rgb *= best > 0.0 ? (.42 + .75 * id.x) * (.75 + .35 * smoothstep(.0, .3, rim)) * (.86 + .3 * smoothstep(.0, .05, gLeaf.w)) : .13; diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.5, 1.25, .7), id.y * .6); }`,
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\nnormal = normalize(normal + gLeaf.xyz * .85);',
      );
    });
    worldPatch(m);
    return m;
  }
  /** Packed snow: blue shade, crystals that catch the light, dusted by a fine normal map in world space. */
  snow(terrain = false): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ color: 0xe9eefb, roughness: 0.86, vertexColors: !terrain, envMapIntensity: 0.25 });
    const nt = this.tx.get('snow_n')!;
    patch(m, terrain ? 'snowT' : 'snow', (s) => {
      s.uniforms.tSnowN = { value: nt };
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <common>',
        '#include <common>\nuniform sampler2D tSnowN; float sh(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }',
      );
      if (!terrain)
        s.fragmentShader = inject(
          s.fragmentShader,
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>\n{ vec3 wn = inverseTransformDirection(normal, viewMatrix); vec3 a = abs(wn); vec2 u = a.y > a.x && a.y > a.z ? vWorld.xz : a.x > a.z ? vWorld.zy : vWorld.xy; vec3 t = texture2D(tSnowN, u * .22).xyz * 2.0 - 1.0; wn = normalize(wn + vec3(t.x, 0.0, t.y) * .35); normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); }`,
        );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <opaque_fragment>',
        // a crystal is a point of light, never wider than a millimetre or two unless a pixel is
        `{ vec3 at = vWorld * 58.0, id = floor(at); float r = sh(id), px = length(fwidth(at)); if (r > .965) { vec3 rd = normalize(vec3(sh(id + 7.1), sh(id + 3.7), sh(id + 9.2)) * 2.0 - 1.0), c = fract(at) - .5 - rd * .2, up = inverseTransformDirection(normalize(vNormal), viewMatrix); float d = length(vWorld - cameraPosition), size = clamp(px * .7, .09, 1.0), tw = pow(max(0.0, dot(rd, normalize(cameraPosition - vWorld))), 60.0); outgoingLight += (outgoingLight * 7.0 + .2) * tw * smoothstep(size, size * .3, length(c - up * dot(c, up))) * smoothstep(22.0, 3.0, d); } }\n#include <opaque_fragment>`,
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <lights_fragment_end>',
        cool('smoothstep(.55, -.25, inverseTransformDirection(normal, viewMatrix).y)'),
      );
    });
    worldPatch(m);
    return m;
  }
  /** Conifer needles: alpha-tested sprays, soft normals, wind in the tips. */
  private sprig(big?: Power): THREE.Material {
    const m = new THREE.MeshStandardMaterial({
      map: this.tx.get('sprig')!,
      alphaTest: 0.38,
      side: THREE.DoubleSide,
      roughness: 0.9,
      vertexColors: true,
      color: big ? 0xa6dc96 : 0xb9d6c2,
      envMapIntensity: 0.2,
      alphaToCoverage: false,
    });
    windPatch(m, 0.05);
    partPatch(m);
    patch(m, big ? 'needlesBig' : 'needles', (s) => {
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\nnormal = normalize(vNormal);',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <map_fragment>',
        '#include <map_fragment>\n{ vec2 du = dFdx(vMapUv) * vec2(512.0, 256.0), dv = dFdy(vMapUv) * vec2(512.0, 256.0); float mip = max(0.0, .5 * log2(max(dot(du, du), dot(dv, dv)))); diffuseColor.a *= 1.0 + mip * .55; ' +
          // seen from the foot of the big tree: every needle keeps its light and its dark side, and the lamps behind them do not wash it out
          (big
            ? 'float lum = dot(diffuseColor.rgb, vec3(.3, .6, .1)); diffuseColor.rgb *= mix(vec3(.30, .34, .36), vec3(1.04, 1.12, .90), smoothstep(.035, .165, lum)); '
            : '') +
          'float fr = smoothstep(.62, 1.0, vMapUv.x) * ' +
          (big ? '.14' : '.5') +
          '; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .72, .86), fr * .45); vec3 sp = vWorld * 1.9; float sn = sin(sp.x * 1.7 + sin(sp.z * 2.3)) * sin(sp.z * 1.9 + sin(sp.y * 3.1)) * .5 + .5; float up = gl_FrontFacing ? 1.0 : .25; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.80, .86, .97), smoothstep(.34, .78, sn) * up * smoothstep(.12, .5, vMapUv.x) * ' +
          (big ? '.10' : '.62') +
          '); }',
      );
      if (big)
        s.fragmentShader = inject(
          s.fragmentShader,
          '#include <emissivemap_fragment>',
          '{ totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, .74, .26) * (.34 + .7 * vColor.r) * uPow; }',
        );
      if (big) {
        s.uniforms.uPow = big;
        s.fragmentShader = inject(s.fragmentShader, '#include <common>', '#include <common>\nuniform float uPow;');
      }
    });
    worldPatch(m);
    return m;
  }
  /** Lit panes with a painted sense of a room behind them. */
  private window(stained: boolean, p: Power): THREE.Material {
    const m = new THREE.MeshStandardMaterial({ color: stained ? 0x30180c : 0x3a1c08, roughness: 0.35, envMapIntensity: 0.3 });
    patch(m, stained ? 'stained' : 'window', (s) => {
      s.uniforms.uPow = p;
      s.vertexShader = inject(
        s.vertexShader,
        '#include <common>',
        '#include <common>\nattribute vec4 color; varying vec2 vPane; varying float vSeed;',
      );
      s.vertexShader = inject(
        s.vertexShader,
        '#include <begin_vertex>',
        // blue is the lot of the pane (lots()); every house shuffles them anew
        '#include <begin_vertex>\nvPane = uv; vSeed = color.b < .01 ? -1.0 : fract(color.b + dot(floor(modelMatrix[3].xz * 3.0), vec2(.137, .291)));',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <common>',
        '#include <common>\nvarying vec2 vPane; varying float vSeed; uniform float uPow; float ph(vec2 p){ return fract(sin(dot(p, vec2(12.9, 78.2))) * 43758.5); }',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <emissivemap_fragment>',
        stained
          ? `
        { vec2 u = vec2(vPane.x, 1.0 - vPane.y); // v runs downwards: the cross has to stand upright
          vec2 c = u * vec2(5.0, 9.0); vec2 b = vec2(9.0); vec2 id = vec2(0.0); float d2 = 9.0, d1 = 9.0; for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) { vec2 g = floor(c) + vec2(i, j); vec2 o = g + .5 + (vec2(ph(g), ph(g + 5.0)) - .5) * .75; float d = distance(c, o); if (d < d1) { d2 = d1; d1 = d; id = g; } else if (d < d2) d2 = d; }
          float k = ph(id + 2.0); vec3 g = k < .26 ? vec3(.95, .085, .035) : k < .50 ? vec3(.035, .13, .90) : k < .64 ? vec3(.03, .46, .13) : k < .88 ? vec3(1.0, .44, .05) : vec3(1.0, .74, .40); float lead = smoothstep(.02, .09, d2 - d1); vec2 q = (u - vec2(.5, .58)) * vec2(1.0, 1.9); float cr = max(1.0 - smoothstep(.045, .06, abs(q.x)) , (1.0 - smoothstep(.05, .066, abs(q.y - .18))) * step(abs(q.x), .26)) * step(abs(q.y), .62); g = mix(g, vec3(1.0, .70, .26), cr); totalEmissiveRadiance += g * lead * uPow * (.80 + .35 * ph(id + 8.0)); }`
          : `
        { // v runs downwards; p in heights of the pane
          vec2 u = vec2(vPane.x - .5, 1.0 - vPane.y), p = vec2(u.x * .74, u.y); float ax = abs(u.x), glow = 1.12 - .85 * length(vec2(u.x, u.y - .56) * vec2(1.0, .8)); vec3 c = mix(vec3(1.0, .33, .045), vec3(1.0, .58, .17), glow);
          // curtains gathered at half height, and a lace edge at the top
          float hem = .40 - .20 * smoothstep(.42, .95, u.y) - .09 * smoothstep(.36, .0, u.y), cur = smoothstep(-.012, .014, ax - hem), fold = .74 + .26 * sin((ax - hem) * mix(80.0, 34.0, smoothstep(.3, .95, u.y)) + 1.2); c = mix(c, vec3(1.0, .27, .06) * fold * .78, cur * .82);
          float lace = smoothstep(.010, -.004, .905 - .018 * abs(sin(u.x * 38.0)) - u.y); c = mix(c, vec3(1.0, .60, .27) * (.62 + .2 * sin(u.x * 76.0)), lace * .7);
          // on the sill: a cat that looks into the room, a candle arch or a little tree
          float k = vSeed, dark = 1.0; vec3 spark = vec3(0.0);
          if (k > 0.0 && k < .36) { vec2 e = vec2(abs(p.x) - .036, p.y - .335); float body = length((p - vec2(0.0, .10)) / vec2(.088, .135)) * .1 - .1, head = length((p - vec2(0.0, .262)) * vec2(.92, 1.0)) - .058, ear = max(e.y + 1.5 * abs(e.x), -.05 - e.y), tail = max(abs(length(p - vec2(.105, .055)) - .052) - .013, .03 - p.x + step(.055, p.y) * .06); dark = min(min(body, head), min(ear, tail)); }
          else if (k >= .36 && k < .68) { float r = length(p - vec2(0.0, .02)); dark = max(abs(r - .165) - .010, .02 - p.y); dark = min(dark, max(p.y - .035, ax - .30)); for (int i = 0; i < 5; i++) { float a = .52 + float(i) * .525; vec2 q = p - vec2(0.0, .035) - .19 * vec2(cos(a), sin(a)); dark = min(dark, max(abs(q.x) - .007, abs(q.y) - .022)); q.y -= .040; spark += vec3(1.0, .74, .34) * exp(-dot(q * vec2(1.5, 1.0), q * vec2(1.5, 1.0)) * 5200.0) * 1.6; } }
          else if (k >= .68) { float t = clamp(p.y - .05, 0.0, .28); dark = max(abs(p.x) - (.28 - t) * .40 - .022 * fract(-t * 13.0), max(.05 - p.y, p.y - .33)); dark = min(dark, max(abs(p.x) - .012, p.y - .06)); vec2 q = p - vec2(0.0, .345); spark = vec3(1.0, .80, .42) * exp(-dot(q, q) * 3000.0) * 1.5; vec2 b = fract(p * vec2(17.0, 15.0) + vec2(step(1.0, mod(p.y * 15.0, 2.0)) * .5, 0.0)) - .5; spark += vec3(1.0, .5, .16) * exp(-dot(b, b) * 60.0) * step(dark, -.012) * 1.1; }
          c = mix(c, vec3(.13, .036, .010), smoothstep(.006, -.004, dark)); float rime = smoothstep(.40, .54, max(ax, .5 - u.y)); c = mix(c, vec3(1.0, .80, .58), rime * .22); totalEmissiveRadiance += (c * (.76 + .50 * glow) + spark) * uPow; }`,
      );
      s.fragmentShader = inject(s.fragmentShader, '#include <map_fragment>', '#include <map_fragment>');
    });
    worldPatch(m);
    return m;
  }
  private bulb(n: string, p: Power): THREE.Material {
    const m = new THREE.MeshBasicMaterial({ color: n === 'ember' ? 0xff5a18 : n === 'bulb' ? 0xffbc5c : 0xffb858 });
    const k = n === 'bulb' ? 5.2 : n === 'ember' ? 3.4 : 2.9;
    patch(m, `bulb${n}`, (s) => {
      s.uniforms.uPow = p;
      s.fragmentShader = inject(s.fragmentShader, '#include <common>', '#include <common>\nuniform float uPow;');
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <opaque_fragment>',
        `{ float h = fract(sin(dot(floor(vWorld.xz * 6.0 + vWorld.y * 5.0), vec2(12.98, 78.23))) * 43758.5); outgoingLight *= ${k.toFixed(1)} * uPow * (${n === 'bulbglow' ? '1.0' : '.74 + .26 * sin(uTime * (1.3 + h * 1.9) + h * 40.0)'}) + .03; }\n#include <opaque_fragment>`,
      );
    });
    worldPatch(m);
    return m;
  }
  /** Replaces the exporter's placeholder materials on a hand-built model. */
  dress(root: THREE.Object3D, power?: Power): void {
    const local = new Map<string, THREE.Material>();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      ensureColor(m.geometry);
      const n = (m.material as THREE.Material).name;
      let x = local.get(n);
      if (!x) {
        x = this.get(n, power);
        local.set(n, x);
      }
      m.material = x;
      const base = n.replace(/\.\d+$/, '');
      if (base === 'window') lots(m.geometry);
      m.castShadow = !['window', 'stained', 'bulb', 'bulbglow', 'frost', 'ember'].includes(base);
      m.receiveShadow = true;
    });
  }
  /** Generated models keep their painted texture. `glowWindows` lights the yellow panes. */
  generated(root: THREE.Object3D, o: { rough?: number; glow?: Power } = {}): THREE.MeshStandardMaterial {
    let out!: THREE.MeshStandardMaterial;
    root.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh) return;
      const b = m.material as THREE.MeshStandardMaterial;
      if (!out) {
        out = new THREE.MeshStandardMaterial({ map: b.map, roughness: o.rough ?? 0.8, envMapIntensity: 0.4 });
        if (o.glow) {
          const p = o.glow;
          patch(out, 'panes', (s) => {
            s.uniforms.uPow = p;
            s.fragmentShader = inject(s.fragmentShader, '#include <common>', '#include <common>\nuniform float uPow;');
            s.fragmentShader = inject(
              s.fragmentShader,
              '#include <emissivemap_fragment>',
              '{ vec3 c = diffuseColor.rgb; float y = smoothstep(.62, .85, min(c.r, c.g)) * (1.0 - smoothstep(.12, .38, c.b)); totalEmissiveRadiance += vec3(1.0, .62, .22) * y * 1.5 * uPow; }',
            );
          });
        }
        worldPatch(out);
        this.all.push(out);
      }
      m.material = out;
      m.castShadow = true;
      m.receiveShadow = true;
    });
    return out;
  }
}

const drawn = new WeakSet<THREE.BufferGeometry>();
/** Gives every tall window its lot in the blue of the vertices: what stands on its sill. Round ones in doors and gables get none. */
export function lots(g: THREE.BufferGeometry): void {
  if (drawn.has(g)) return;
  drawn.add(g);
  const c = new Uint8Array(g.getAttribute('position').count * 4).fill(255);
  partsOf(g, new THREE.Matrix4()).forEach(({ box: b, tris }, i) => {
    const w = Math.max(b.max.x - b.min.x, b.max.z - b.min.z),
      lot = b.max.y - b.min.y > w * 1.12 ? 14 + Math.round(((i * 0.618) % 1) * 230) : 0;
    for (const t of tris) for (let k = 0; k < 3; k++) c[g.index!.getX(t + k) * 4 + 2] = lot;
  });
  g.setAttribute('color', new THREE.BufferAttribute(c, 4, true));
}

/** Wrapping papers: colour of the print, metres from one motif to the next, and which: dots, snowflakes, stripes, stars. */
const PAPERS: Record<string, [ink: number, size: number, motif: number]> = {
  giftR: [0xe9bd6a, 0.092, 0],
  giftG: [0xe8dcc0, 0.125, 1],
  giftC: [0xb3202a, 0.105, 2],
  giftB: [0xdfe8fa, 0.115, 3],
};
function paperPatch(m: THREE.MeshStandardMaterial, name: string): void {
  const [ink, size, motif] = PAPERS[name];
  // one program for all of them
  patch(m, 'paper', (s) => {
    Object.assign(s.uniforms, { uInk: { value: new THREE.Color(ink) }, uSheet: { value: new THREE.Vector2(1 / size, motif) } });
    s.vertexShader = inject(s.vertexShader, '#include <common>', '#include <common>\nuniform vec2 uSheet; varying vec2 vSheet;');
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvSheet = uv * uSheet.x;');
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <common>',
      '#include <common>\nuniform vec3 uInk; uniform vec2 uSheet; varying vec2 vSheet;',
    );
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <map_fragment>',
      // far away, where a motif is smaller than a pixel, only a trace of its colour is left
      `{ vec2 q = vSheet; q.x += .5 * mod(floor(q.y), 2.0); vec2 c = fract(q) - .5; float r = length(c), a = atan(c.y, c.x), px = max(fwidth(vSheet.x), fwidth(vSheet.y));
        float d = uSheet.y < .5 ? r - .115 : uSheet.y < 1.5 ? r - .055 - .235 * pow(abs(cos(3.0 * a)), 9.0) - .03 * step(.13, r) * step(r, .17) : uSheet.y < 2.5 ? abs(fract(vSheet.x + vSheet.y) - .5) - .09 : r - .10 - .065 * cos(5.0 * a + 1.57);
        diffuseColor.rgb = mix(diffuseColor.rgb, uInk, mix(smoothstep(px * .75 + .012, -px * .75 - .012, d) * .82, .07, smoothstep(.22, .55, px))); }`,
    );
  });
}
/** Whatever lies open to the sky keeps some snow in patches: steps, doorsteps, the boards of the bridge, benches, rails. */
function dustPatch(m: THREE.MeshStandardMaterial, noise: THREE.Texture, more: number): void {
  patch(m, 'dust', (s) => {
    Object.assign(s.uniforms, { tDust: { value: noise }, uDust: { value: more } });
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <common>',
      '#include <common>\nuniform sampler2D tDust; uniform float uDust; float gDust;',
    );
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <map_fragment>',
      // the face itself has to lie flat as well: the normals of a thinned-out arch lean upwards on its front
      `#include <map_fragment>
      { gDust = 0.0; vec3 ex = dFdx(vWorld), ey = dFdy(vWorld); float up = min(inverseTransformDirection(normalize(vNormal), viewMatrix).y, abs(cross(ex, ey).y) / max(length(cross(ex, ey)), 1e-9)); vec2 dx = ex.xz, dy = ey.xz; if (up > .6 && insideOf(vWorld) < .5) { vec2 wide = vec2(.022, 0.0), a = textureGrad(tDust, vWorld.xz * .27, wide, wide.yx).xy, b = textureGrad(tDust, vWorld.zx * .83 + .3, wide * .7, wide.yx * .7).xy, c = textureGrad(tDust, vWorld.xz * 1.9, dx * 1.9, dy * 1.9).xy;
        float n = (a.x + a.y - 1.0) * 4.2 + (b.x + b.y - 1.0) * 2.4 + (c.x + c.y - 1.0) * .5 + uDust; gDust = smoothstep(-.04, .30, n) * smoothstep(.6, .85, up) * .92; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.80, .85, .96), gDust); } }`,
    );
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .9, gDust);',
    );
  });
}
/**
 * Standing trunks: snow has gathered at the foot, so that no round of eight corners ends on a white field, and sticks to the side
 * the weather comes from. Logs and stumps under a roof (not instanced) only get the colour.
 */
function barkPatch(m: THREE.MeshStandardMaterial): void {
  patch(m, 'bark', (s) => {
    s.vertexShader = inject(
      s.vertexShader,
      '#include <common>',
      '#include <common>\nattribute float foot; varying float vUp; // foot: height of the ground in the space of the mesh, 0 for models in metres',
    );
    s.vertexShader = inject(
      s.vertexShader,
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvUp = 99.0;\n#ifdef USE_INSTANCING\nvUp = (position.y - foot) * length(instanceMatrix[1].xyz);\n#endif',
    );
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <common>',
      '#include <common>\nvarying float vUp; float gSnowy, gFoot; float bh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); } float bn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(bh(i), bh(i + vec2(1, 0)), f.x), mix(bh(i + vec2(0, 1)), bh(i + vec2(1, 1)), f.x), f.y); }',
    );
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <map_fragment>',
      `#include <map_fragment>
      { float grey = dot(diffuseColor.rgb, vec3(.35, .45, .20)); diffuseColor.rgb = mix(vec3(grey), diffuseColor.rgb, .34) * vec3(.98, 1.0, 1.04); gSnowy = 0.0;
        if (vUp < 90.0) { vec3 n = inverseTransformDirection(normalize(vNormal), viewMatrix); float a = atan(n.x, n.z), fine = bn(vec2(a * 9.0, vUp * 16.0)), wide = bn(vec2(a * 2.6 + 7.0, vUp * 1.7));
          float foot_ = smoothstep(.34, .10, vUp - .16 * wide - .10 * fine), stuck = smoothstep(.50, .84, dot(n, vec3(-.62, .1, .78)) * .46 + wide * .56 + fine * .12 - .08) * smoothstep(4.5, 1.5, vUp);
          gSnowy = max(foot_, stuck * .92); gFoot = smoothstep(.42, .16, vUp); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.81, .86, .96), gSnowy); } }`,
    );
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <normal_fragment_maps>',
      // down at the ground the heap takes the light like the field around it, so that nobody sees where one ends
      'vec3 smooth_ = normal;\n#include <normal_fragment_maps>\nnormal = normalize(mix(normal, smooth_ * (1.0 - gFoot) + (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz * mix(.6, 1.0, gFoot), gSnowy));',
    );
    // neither the shade painted on the foot of the trunk nor the lamps in the reflections: the field has none
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <color_fragment>',
      '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(.81, .86, .96), gSnowy);',
    );
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_fragment_end>', cool('min(1.0, gSnowy * 3.0)'));
  });
}
/** At home a braided round rug, plait beside plait; in the church a woven runner with a golden border. */
function rugPatch(m: THREE.MeshStandardMaterial): void {
  patch(m, 'rug', (s) => {
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <map_fragment>',
      `{ float k, far; if (vWorld.z > -20.0) { vec2 c = vWorld.xz - vec2(-1.9, 4.0); float r = length(c) / .058, i = floor(r), f = fract(r) - .5, n = floor(6.2832 * (i + .5) * .058 / .085), t = atan(c.y, c.x) / 6.2832 * n + i * .5; float tw = abs(fract(t + f * .9) - .5) * 2.0, tw2 = abs(fract(t - f * .9 + .5) - .5) * 2.0; float strand = mix(tw, tw2, step(0.0, f)); far = smoothstep(.3, .9, max(fwidth(r), .02)); k = sqrt(max(0.0, 1.0 - 4.0 * f * f)) * (.62 + .38 * smoothstep(.05, .55, strand)); k *= .92 + .16 * fract(i * .5); }
        else { vec2 q = vWorld.xz * vec2(95.0, 62.0); far = smoothstep(.35, .9, max(fwidth(q.x), fwidth(q.y))); k = .72 + .28 * sin(q.x * 3.1416) * sin((q.y + step(1.0, mod(q.x, 2.0))) * 3.1416); float e = abs(vWorld.x - 1.5); float line = smoothstep(.006, .0, abs(e - .50) - .012) + smoothstep(.003, .0, abs(e - .462) - .004); float leaf = smoothstep(.03, -.02, abs(e - .405) / .035 + abs(fract(vWorld.z * 4.5) - .5) * 2.0 - .8); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .36, .10), clamp(line + leaf * .8, 0.0, 1.0)); }
        diffuseColor.rgb *= mix(mix(.34, 1.16, k), .86, far); }`,
    );
  });
}
/**
 * The pads of snow on the branches are made of few triangles. Their rims, seen from the side or from below, are eaten away
 * unevenly like real crusted snow, so no straight polygon edge is left to see.
 */
function crumbPatch(m: THREE.MeshStandardMaterial): void {
  m.alphaToCoverage = true; // the samples of a pixel make the edge soft
  patch(m, 'crumb', (s) => {
    s.fragmentShader = inject(
      s.fragmentShader,
      '#include <color_fragment>',
      // the baked colour is .34 along the open edge under a pad and .73 where it is widest
      `#include <color_fragment>\n{ float far = distance(vWorld, cameraPosition), rim = min((vColor.r - .34) * 3.4, abs(dot(normalize(vNormal), normalize(vViewPosition))) * 2.3), soft = clamp(fwidth(rim) * 1.2, .006, .2); vec2 u = vWorld.xz + vWorld.yy * vec2(.61, -.47), dx = dFdx(u) * 2.8, dy = dFdy(u) * 2.8;
        if (far < 16.0 && rim < 1.2) { rim += (textureGrad(tSnowN, u * .75, dx * .75, dy * .75).x + textureGrad(tSnowN, u.yx * 2.1 + .3, dx.yx * 2.9, dy.yx * 2.9).y * .5 - .75) * 1.35; float at = .34 * smoothstep(16.0, 10.0, far); diffuseColor.a = smoothstep(at - soft, at + soft, rim); if (diffuseColor.a < .02) discard; } }`,
    );
  });
}

/** Hand-built parts without baked occlusion get neutral vertex colours, so one material serves both. */
export function ensureColor(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!g.getAttribute('color'))
    g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(g.getAttribute('position').count * 4).fill(255), 4, true));
  return g;
}

export function windPatch(m: THREE.Material, amp: number): void {
  patch(m, `wind${amp}`, (s) => {
    s.uniforms.uTime = WU.uTime;
    s.vertexShader = inject(s.vertexShader, '#include <common>', '#include <common>\nuniform float uTime;');
    s.vertexShader = inject(
      s.vertexShader,
      '#include <begin_vertex>',
      `#include <begin_vertex>\n{ vec3 ip = vec3(0.0);\n#ifdef USE_INSTANCING\nip = instanceMatrix[3].xyz;\n#endif\nfloat ph = ip.x * .7 + ip.z * .9; float r = length(position.xz); transformed.xz += vec2(sin(uTime * 1.1 + ph), cos(uTime * .9 + ph * 1.3)) * ${amp.toFixed(3)} * position.y * .12; transformed.y += sin(uTime * 2.1 + ph + position.x * 2.0 + position.z * 1.7) * ${amp.toFixed(3)} * r * .45; }`,
    );
  });
}
/**
 * Branches (and the snow on them) that come between the lens and the cat draw back towards their trunk. A branch gives way as a
 * whole, judged by the worst of four points along its line, so nothing is cut, no hole opens and nothing flickers.
 */
export function partPatch(m: THREE.Material): void {
  patch(m, 'part', (s) => {
    s.uniforms.uCat = WU.uCat;
    s.vertexShader = inject(
      s.vertexShader,
      '#include <common>',
      '#include <common>\nuniform vec3 uCat; float clearOf(vec3 q){ vec3 b = uCat + vec3(0.0, .42, 0.0) - cameraPosition; float t = clamp(dot(q - cameraPosition, b) / max(dot(b, b), 1e-4), 0.0, 1.0), r = mix(1.0, .42, t); return smoothstep(r * .75, r * 1.65, distance(q, cameraPosition + b * t)); }',
    );
    s.vertexShader = inject(
      s.vertexShader,
      '#include <begin_vertex>',
      `#include <begin_vertex>\n{ mat4 pm = modelMatrix;\n#ifdef USE_INSTANCING\npm = pm * instanceMatrix;\n#endif\nvec3 tip = (pm * vec4(transformed, 1.0)).xyz, axis = vec3(pm[3].x, tip.y, pm[3].z), arm = tip - axis; if (distance(tip, cameraPosition) < 7.0) { arm *= max(1.0, 1.3 / max(length(arm), .05)); transformed.xz *= mix(.06, 1.0, min(min(clearOf(axis + arm * .3), clearOf(axis + arm * .55)), min(clearOf(axis + arm * .8), clearOf(axis + arm)))); } }`,
    );
  });
}
export { clonePatched };
