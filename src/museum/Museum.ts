import * as THREE from 'three';
import { CONFIG, type QualitySettings } from '../config';
import { Assets, meshesOf } from '../core/Assets';
import { patch } from '../core/patch';
import { reflections } from '../core/Reflections';
import { Soft } from '../core/soft';
import { Visitors } from './Visitors';
import { Wires } from './Wires';

const M = CONFIG.museum;
export const FRAME_SCALE = 1.16;
export const CARD = { w: M.card.width * FRAME_SCALE, h: M.card.height * FRAME_SCALE, y: M.card.y + 0.03, z: M.card.z + 0.0285 };
export const FRAME_OUTER = { w: (M.card.width + M.card.border * 2) * FRAME_SCALE, h: (M.card.height + M.card.border * 2) * FRAME_SCALE };
/** Linear scale of the two baked light maps (written by tools/blender/museum.py). */
const LM = { front: 1.1599, room: 6.4195 };
/** How bright the baked light leaves the planks along the front wall (measured): metres from the wall, tint, opacity. */
const STRIP = [
  [0, 1.6, 1.53, 1.62, 1],
  [0.06, 1.8, 1.71, 1.81, 1],
  [0.18, 1.98, 1.88, 1.96, 1],
  [0.45, 1.9, 1.81, 1.91, 1],
  [0.75, 2.03, 1.92, 2.0, 1],
  [1.2, 2.22, 2.11, 2.19, 1],
  [2.4, 2.2, 2.12, 2.2, 0],
];
/** What lies behind everything if the hall does not arrive. */
const DUSK = new THREE.Color(0x2a0c0c);

/** How the hall gets ready: pauses between the pieces of work and a head start for the graphics card. */
export interface Stage {
  rest: () => Promise<void>;
  warm: (root: THREE.Object3D) => Promise<void>;
  /** Only the first half of it: programs and pictures are asked for, nobody waits for them. */
  meet: (root: THREE.Object3D) => Promise<void>;
}

/** The display transform undone, so the original card reaches the screen in its own colours. */
export const GLSL_UNFILM = /* glsl */ `vec3 unfilm(vec3 y){ y = min(y, vec3(.955)); vec3 a = 2.51 - 2.43 * y, b = .03 - .59 * y; return (-b + sqrt(b * b + 4.0 * a * .14 * y)) / (2.0 * a) / .82; }`;

export class Museum {
  readonly scene = new THREE.Scene();
  readonly visitors = new Visitors();
  readonly picks: THREE.Object3D[] = [];
  readonly card: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly heroGroup = new THREE.Group();
  private lights: { value: number } = { value: 1 };
  private skylight?: THREE.MeshBasicMaterial;
  private key = new THREE.DirectionalLight(0xfff4e6, 1.35);
  private heroMats: THREE.MeshStandardMaterial[] = [];
  private wires = new Wires();
  /** 0..1 idle hint: the lamp over the frame brightens a little. */
  glow = 0;
  ready = false;

  constructor(
    private assets: Assets,
    private gl: THREE.WebGLRenderer,
  ) {
    this.scene.background = DUSK;
    this.key.position.set(-1.2, 7, 2.4);
    this.key.target.position.set(0, 1, 1);
    this.scene.add(this.key, this.key.target, this.heroGroup);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        tCard: { value: null },
        tClean: { value: null },
        tNoCat: { value: null },
        tFrost: { value: null },
        tPortal: { value: null },
        uRes: { value: new THREE.Vector2(1, 1) },
        uPart: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uLit: { value: 1 },
        uGain: { value: 1 },
        uCandle: { value: 0 },
        uBulbs: { value: 0 },
        uEar: { value: 0 },
        uText: { value: 1 },
        uRipple: { value: 0 },
        uReveal: { value: 0 },
        uFrost: { value: 0 },
        uCatless: { value: 0 },
        uAspect: { value: CARD.w / CARD.h },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform sampler2D tCard, tClean, tNoCat, tFrost, tPortal; uniform vec2 uRes, uPart; uniform float uTime, uLit, uGain, uCandle, uBulbs, uEar, uText, uRipple, uReveal, uFrost, uCatless, uAspect;
      ${GLSL_UNFILM}
      vec3 lin(vec3 c){ return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
      vec2 px(float x, float y){ return vec2(x / 1672.0, 1.0 - y / 941.0); }
      float bulb(vec2 uv, vec2 p, float order){ float on = smoothstep(order, order + .06, uBulbs); vec2 d = (uv - p) * vec2(uAspect, 1.0); float tw = .85 + .15 * sin(uTime * 3.0 + order * 40.0); return on * tw * (exp(-dot(d, d) * 5200.0) * 1.0 + exp(-dot(d, d) * 420.0) * .42); }
      void main(){
        vec2 uv = vUv;
        // shallow rings spreading from the middle of the glass
        vec2 q = (uv - vec2(.5, .55)) * vec2(uAspect, 1.0); float r = length(q), front = uRipple * 1.5; float w = sin((r - front) * 34.0) * exp(-abs(r - front) * 5.5) * smoothstep(0.0, .12, uRipple) * (1.0 - smoothstep(.72, 1.0, uRipple));
        uv += normalize(q + 1e-4) * w * .011;
        // the sleeping cat's ear twitches: a local shear around the ear tips
        vec2 e1 = px(398.0, 650.0), e2 = px(524.0, 650.0); float k1 = smoothstep(.055, .0, length((uv - e1) * vec2(uAspect, 1.0))), k2 = smoothstep(.055, .0, length((uv - e2) * vec2(uAspect, 1.0))); uv.x += (k1 - k2 * .6) * uEar * .0075; uv.y -= (k1 + k2) * abs(uEar) * .0045;
        // the flame leans and stretches
        vec2 fl = px(1082.0, 640.0); float kf = smoothstep(.055, .0, length((uv - fl) * vec2(uAspect * 1.6, 1.0))); uv.x += kf * uCandle * .0042 * sin(uTime * 7.0 + uv.y * 90.0); uv.y -= kf * uCandle * .0035 * (sin(uTime * 11.0) + .6);
        vec2 suv = clamp(uv, .001, .999);
        vec3 full = texture2D(tCard, suv).rgb, clean = texture2D(tClean, suv).rgb; vec3 c = mix(clean, full, uText); c = mix(c, texture2D(tNoCat, suv).rgb, uCatless); c = lin(c);
        float edge = min(min(vUv.x, 1.0 - vUv.x) * uAspect, min(vUv.y, 1.0 - vUv.y));
        vec3 warm = vec3(1.0, .62, .22); vec2 cd = (vUv - px(1082.0, 632.0)) * vec2(uAspect, 1.0); float fk = .8 + .2 * sin(uTime * 9.0) * sin(uTime * 5.3 + 1.0); c += warm * uCandle * fk * (exp(-dot(cd, cd) * 26.0) * .20 + exp(-dot(cd, cd) * 700.0) * .5);
        float b = 0.0; b += bulb(uv, px(92.,904.), .02) + bulb(uv, px(259.,908.), .10) + bulb(uv, px(413.,881.), .18) + bulb(uv, px(571.,903.), .26) + bulb(uv, px(717.,905.), .34) + bulb(uv, px(860.,882.), .42) + bulb(uv, px(1016.,908.), .50) + bulb(uv, px(1166.,900.), .58) + bulb(uv, px(1300.,880.), .66) + bulb(uv, px(1445.,904.), .74) + bulb(uv, px(1588.,902.), .82);
        c += vec3(1.0, .74, .36) * b * 1.15;
        c = unfilm(clamp(c, 0.0, 1.0)) * uLit + vec3(1.0, .7, .3) * b * .35;
        // contact shade from the rebate of the frame
        c *= mix(.62, 1.0, smoothstep(0.0, .022, min(edge, (1.0 - vUv.y) * .72)));
        // frost creeps in, then the painted surface dissolves into the real room behind it
        float fr = texture2D(tFrost, vUv * vec2(uAspect, 1.0) * .9).r; float ice = smoothstep(uFrost * .30 + .02, 0.0, edge - fr * .11 * uFrost) * uFrost; c = mix(c, vec3(.74, .84, 1.05) * (.24 + fr) * uLit, ice * .66);
        if (uReveal > 0.0) {
          vec2 s = gl_FragCoord.xy / uRes + normalize(q + 1e-4) * w * .010; vec3 p = texture2D(tPortal, clamp(s, .001, .999) * uPart).rgb * uGain;
          float n = texture2D(tFrost, vUv * 1.7 + .3, 5.0).r * .55 + (1.0 - clamp(r * 1.05, 0.0, 1.0)) * .65; float k = smoothstep(0.0, .55, uReveal * 1.55 - (1.0 - n)); k = mix(k, 1.0, smoothstep(.86, 1.0, uReveal));
          c = mix(c, p, k); c += vec3(1.0, .78, .44) * (1.0 - abs(k * 2.0 - 1.0)) * .035 * uGain * step(uReveal, .999);
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
    });
    this.card = new THREE.Mesh(new THREE.PlaneGeometry(CARD.w, CARD.h), mat);
    this.card.position.set(0, CARD.y, CARD.z);
    this.card.name = 'card';
    this.heroGroup.add(this.card);
  }

  /** What the very first frame needs: front wall, frame, card, a strip of floor and what the gilding reflects. */
  async loadFront(stage: Stage): Promise<void> {
    const A = this.assets,
      u = this.card.material.uniforms;
    // the same list as in core/first.json, which index.html asks for while the scripts are still loading
    const [card, env, floor, lm, wc, wn, oc, on, or, front, frame] = await Promise.all([
      A.texture('card'),
      A.texture('env_hall', { srgb: true, flipY: false }),
      A.texture('oakfloor_c', { srgb: true, repeat: true, flipY: false }),
      A.texture('lm_front', { srgb: true, flipY: false }),
      A.texture('wall_c', { srgb: true, repeat: true, flipY: false }),
      A.texture('wall_n', { repeat: true, flipY: false }),
      A.texture('oak_c', { srgb: true, repeat: true, flipY: false }),
      A.texture('oak_n', { repeat: true, flipY: false }),
      A.texture('oak_r', { repeat: true, flipY: false }),
      A.model('museum_front'),
      A.model('frame'),
    ]);
    card.anisotropy = 8;
    u.tCard.value = u.tClean.value = u.tNoCat.value = card;
    lm.channel = 1;
    for (const t of [wc, wn]) t.repeat.set(1 / 2.6, 1 / 2.6);
    for (const t of [oc, on, or]) t.repeat.set(1 / 1.9, 1 / 0.75);
    this.mats.set(
      'wall',
      new THREE.MeshStandardMaterial({ map: wc, normalMap: wn, normalScale: new THREE.Vector2(0.55, -0.55), roughness: 0.74 }),
    );
    this.mats.set(
      'oak',
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(1.12, 1.34, 1.42),
        map: oc,
        normalMap: on,
        normalScale: new THREE.Vector2(0.5, -0.5),
        roughnessMap: or,
        roughness: 1,
      }),
    );
    this.simple();
    this.scene.environment = reflections(this.gl, env, 'hall');
    this.dress(front.scene, lm, LM.front);
    this.scene.add(front.scene, this.wires.mesh);
    const f = frame.scene;
    f.scale.setScalar(FRAME_SCALE);
    f.position.set(0, CARD.y, M.card.z + 0.012);
    const gold = new THREE.MeshStandardMaterial({
      color: 0xe0bb74,
      metalness: 0.7,
      roughness: 0.4,
      vertexColors: true,
      envMapIntensity: 1.25,
    });
    gildShader(gold);
    const dark = new THREE.MeshStandardMaterial({ color: 0x20120a, roughness: 0.9 });
    this.heroMats.push(gold, dark);
    for (const m of meshesOf(f)) {
      const n = (m.material as THREE.Material).name;
      if (n === 'darkwood') {
        m.visible = false;
        continue;
      }
      m.material = n === 'gold' ? gold : dark;
      this.picks.push(m);
      this.patchLit(m.material as THREE.MeshStandardMaterial);
    }
    this.heroGroup.add(f);
    this.picks.push(this.card);
    this.heroShadow();
    // the small web font has long arrived by now; a label in another face is better than waiting for one that never comes
    const face = document.fonts?.load('42px "Gowun Batang"', CONFIG.label.title);
    await Promise.race([face, new Promise((r) => setTimeout(r, 800))]).catch(() => {});
    this.addLabel();
    this.scene.add(this.strip(floor));
    await stage.warm(this.scene);
    this.ready = true;
  }
  /** The card without its words, without its cat, and the frost: only the way into it shows them, so they come later. */
  async loadCard(stage: Stage): Promise<void> {
    const A = this.assets,
      u = this.card.material.uniforms,
      [clean, nocat, frost] = await Promise.all([A.texture('card-notext'), A.texture('card-nocat'), A.texture('frost', { repeat: true })]);
    clean.anisotropy = nocat.anisotropy = 8;
    u.tClean.value = clean;
    u.tNoCat.value = nocat;
    u.tFrost.value = frost;
    await stage.warm(this.card);
  }
  private mats = new Map<string, THREE.MeshStandardMaterial>();
  private simple(): void {
    const s = (n: string, color: number, roughness: number, metalness = 0): void => {
      this.mats.set(n, new THREE.MeshStandardMaterial({ color, roughness, metalness }));
    };
    s('trimwhite', 0xe9e2d6, 0.85);
    s('label', 0xf4f2ec, 0.8);
    s('leather', 0x3a2016, 0.5);
    s('blackmetal', 0x1d1c1c, 0.45, 0.6);
    const g = new THREE.MeshStandardMaterial({ color: 0xb4915c, metalness: 0.7, roughness: 0.45 });
    this.mats.set('gold', g);
  }
  /** Light-mapped surfaces: baked irradiance supplies all diffuse light, the environment only adds reflections. */
  private dress(root: THREE.Object3D, lm: THREE.Texture, scale: number): void {
    const cache = new Map<string, THREE.Material>();
    root.updateMatrixWorld(true);
    for (const m of meshesOf(root)) {
      const n = (m.material as THREE.Material).name.replace(/\.\d+$/, '');
      if (n === 'blackmetal') this.wires.take(m);
      let mat = cache.get(n);
      if (!mat) {
        if (n === 'skyglass') {
          this.skylight = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.75, 3.0) });
          mat = this.skylight;
        } else if (n.startsWith('art_')) mat = this.artMaterial(n);
        else {
          const s = (this.mats.get(n) ?? this.mats.get('trimwhite')!).clone();
          s.lightMap = lm;
          s.lightMapIntensity = Math.PI * scale;
          this.baked(s);
          mat = s;
        }
        cache.set(n, mat);
      }
      m.material = mat;
      m.receiveShadow = false;
      m.castShadow = false;
    }
  }
  private art = new Map<string, THREE.Texture>();
  private artMaterial(n: string): THREE.Material {
    const map = this.art.get(n),
      mat = new THREE.MeshBasicMaterial(map ? { map } : { color: 0x4a3a2a });
    const L = this.lights;
    patch(mat, 'art', (s) => {
      s.uniforms.uDim = L;
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uDim;')
        .replace('#include <opaque_fragment>', 'outgoingLight *= uDim * .78;\n#include <opaque_fragment>');
    });
    return mat;
  }
  /** The paintings of the hall; those with an `m` hang mirrored in the next room. One that fails to load stays a dark canvas. */
  private async loadArt(root: THREE.Object3D): Promise<void> {
    const names = new Set(meshesOf(root).map((m) => (m.material as THREE.Material).name.replace(/\.\d+$/, '')));
    await Promise.all(
      [...names]
        .filter((n) => n.startsWith('art_'))
        .map(async (n) => {
          const mirror = n.endsWith('m');
          let t = await this.assets.texture(mirror ? n.slice(0, -1) : n, { srgb: true, flipY: false }).catch(() => undefined);
          if (t && mirror) {
            t = t.clone();
            t.wrapS = THREE.RepeatWrapping;
            t.repeat.x = -1;
            t.offset.x = 1;
            t.needsUpdate = true;
          }
          if (t) this.art.set(n, t);
        }),
    );
  }
  private baked(m: THREE.MeshStandardMaterial): void {
    const L = this.lights;
    patch(m, 'baked', (s) => {
      s.uniforms.uDim = L;
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uDim;')
        .replace(
          '#include <lights_fragment_maps>',
          THREE.ShaderChunk.lights_fragment_maps
            .replace(/iblIrradiance \+= [^;]+;/g, '')
            .replace(
              /(vec3 lightMapIrradiance = [^;]+;)/,
              '$1 lightMapIrradiance = mix(vec3(dot(lightMapIrradiance, vec3(.3, .55, .15))), lightMapIrradiance, .42);',
            ),
        )
        .replace(
          '#include <lights_fragment_end>',
          '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= 0.0; reflectedLight.directSpecular *= 0.0; reflectedLight.indirectDiffuse *= uDim; reflectedLight.indirectSpecular *= uDim;',
        );
    });
  }
  /** Unbaked objects (frame, people) share the same dimmer. */
  patchLit = (m: THREE.MeshStandardMaterial): void => {
    const L = this.lights;
    patch(m, 'lit', (s) => {
      s.uniforms.uDim = L;
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uDim;')
        .replace('#include <opaque_fragment>', 'outgoingLight *= uDim;\n#include <opaque_fragment>');
    });
  };
  /** Stands in for the floor along the front wall, should the hall not arrive with the real one. */
  private strip(planks: THREE.Texture): THREE.Mesh {
    const cols = 14,
      g = new THREE.PlaneGeometry(M.room.x * 2, 1, cols, STRIP.length - 1).rotateX(-Math.PI / 2),
      p = g.getAttribute('position'),
      uv = g.getAttribute('uv'),
      c = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) {
      const [d, r, gr, b, a] = STRIP[Math.floor(i / (cols + 1))],
        x = p.getX(i),
        z = M.room.front + d,
        k = 1 - 0.0085 * Math.min(16, x * x);
      p.setXYZ(i, x, 0.002, z);
      uv.setXY(i, (x + 0.145) / 1.92, (z + 0.56) / 0.96);
      c.set([r * k, gr * k, b * k, a], i * 4);
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 4));
    const map = planks.clone();
    map.anisotropy = 8;
    this.floor = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map, vertexColors: true, transparent: true }));
    this.floor.renderOrder = 1;
    return this.floor;
  }
  private floor?: THREE.Mesh;
  private heroShadow(): void {
    const W = FRAME_OUTER.w,
      H = FRAME_OUTER.h,
      S = 512 / (W * 1.5),
      ox = 256 - (W * S) / 2,
      oy = 192 - (H * S) / 2,
      c = new Soft(512, 384)
        .rect(ox + 2, oy + 16, W * S - 4, H * S + 14, 13, [28, 4, 4, 0.5])
        .rect(ox + 5, oy + 18, W * S - 10, H * S, 5, [24, 3, 3, 0.55])
        .canvas();
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(W * 1.5, (W * 1.5 * 384) / 512),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }),
    );
    m.position.set(0, CARD.y, M.card.z + 0.004);
    this.heroGroup.add(m);
  }
  private addLabel(): void {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 636;
    const x = c.getContext('2d')!;
    const L = CONFIG.label;
    x.fillStyle = '#f6f4ee';
    x.fillRect(0, 0, 512, 636);
    const F = '"Gowun Batang","Noto Serif KR","Nanum Myeongjo","Apple SD Gothic Neo","Batang",serif';
    let y = 24;
    // large and a little bolder than the face is cut: from where the visitor stands the whole label is as wide as a thumbnail
    const write = (text: string, size: number, colour: string, after: number): void => {
      x.font = `${size}px ${F}`;
      x.fillStyle = x.strokeStyle = colour;
      x.lineWidth = size / 28;
      let line = '';
      const put = (): void => {
        y += size * 1.16;
        x.strokeText(line.trim(), 36, y);
        x.fillText(line.trim(), 36, y);
        line = '';
      };
      for (const w of text.split(' ')) {
        if (line && x.measureText(line + w).width > 444) put();
        line += w + ' ';
      }
      put();
      y += after;
    };
    write(L.title, 86, '#1f1c1a', 14);
    if (L.artist) write(L.artist, 42, '#3f3a36', 0);
    write(L.year, 46, '#3f3a36', 40);
    write(L.note, 56, '#2b2826', 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(1.5, 1.52, 1.55), map: t, roughness: 0.85, envMapIntensity: 1.1 });
    this.patchLit(mat);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.163, 0.203), mat);
    m.position.set(FRAME_OUTER.w / 2 + 0.215, 1.09, M.card.z + 0.0085);
    m.scale.setScalar(1.12);
    this.scene.add(m);
  }

  /** Everything behind the viewer, always one continuous room: first the hall, then its people. */
  async loadRoom(q: QualitySettings, stage: Stage): Promise<void> {
    const A = this.assets;
    const [room, lm, fc, fn, fr] = await Promise.all([
      A.model('museum_room'),
      A.texture('lm_room', { srgb: true, flipY: false }),
      A.texture('oakfloor_c', { srgb: true, repeat: true, flipY: false }),
      A.texture('oakfloor_n', { repeat: true, flipY: false }),
      A.texture('oakfloor_r', { repeat: true, flipY: false }),
    ]);
    lm.channel = 1;
    for (const t of [fc, fn, fr]) {
      t.repeat.set(1 / 1.92, 1 / 0.96);
      t.anisotropy = 8;
    }
    this.mats.set(
      'oakfloor',
      new THREE.MeshStandardMaterial({
        map: fc,
        normalMap: fn,
        normalScale: new THREE.Vector2(0.35, -0.35),
        roughnessMap: fr,
        roughness: 0.95,
        envMapIntensity: 0.85,
      }),
    );
    await this.loadArt(room.scene);
    await stage.rest();
    this.dress(room.scene, lm, LM.room);
    await stage.warm(room.scene);
    this.scene.add(room.scene);
    this.floor?.removeFromParent();
    const n = Object.entries(CONFIG.quality).find(([, v]) => v === q)?.[0] as keyof typeof M.visitors;
    await this.visitors.load(A, M.visitors[n ?? 'high'], this.patchLit, stage.rest);
    await stage.warm(this.visitors.group);
    this.scene.add(this.visitors.group);
  }
  setLight(v: number): void {
    this.lights.value = v;
    this.skylight?.color.setRGB(2.6 * v, 2.75 * v, 3.0 * v);
  }
  update(dt: number, time: number, cam: THREE.Camera): void {
    this.visitors.update(dt, cam);
    const u = this.card.material.uniforms;
    u.uTime.value = time;
    for (const m of this.heroMats) m.envMapIntensity = 1.75 * (1 + this.glow * 0.35);
  }
}

/** Aged gilding: worn bole in the hollows, brighter burnish on the ridges. */
function gildShader(m: THREE.MeshStandardMaterial): void {
  patch(m, 'gild', (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vRest; float gh(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float gn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(mix(mix(gh(i), gh(i + vec3(1,0,0)), f.x), mix(gh(i + vec3(0,1,0)), gh(i + vec3(1,1,0)), f.x), f.y), mix(mix(gh(i + vec3(0,0,1)), gh(i + vec3(1,0,1)), f.x), mix(gh(i + vec3(0,1,1)), gh(i + vec3(1,1,1)), f.x), f.y), f.z); } float gWear;`,
      )
      .replace(
        '#include <color_fragment>',
        // the beads are smaller than a pixel: at their edges the occlusion is extrapolated far out of range, which sparkled green and red
        `float ao = clamp(vColor.r, 0.0, 1.0); float n = gn(vRest * 38.0) * .6 + gn(vRest * 130.0) * .4; gWear = smoothstep(.60, .86, n) * .55; vec3 bole = vec3(.20, .055, .022); diffuseColor.rgb = mix(diffuseColor.rgb, bole, clamp((1.0 - ao) * .85 + gWear * .35, 0.0, 1.0)); diffuseColor.rgb *= mix(.55, 1.08, ao);`,
      )
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(roughness + (n - .5) * .30 + gWear * .25, .22, .9);`)
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>\nreflectedLight.indirectSpecular *= mix(.35, 1.0, ao); reflectedLight.indirectDiffuse *= ao;`,
      );
  });
}
