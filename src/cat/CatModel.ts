import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Assets } from '../core/Assets';
import { meshesOf } from '../core/Assets';
import { patch, inject } from '../core/patch';
import { Rig } from '../core/Rig';
import { clamp, damp, lerp, smooth } from '../core/util';
import { buildCatClips, type CatClip, type ClipInfo } from './CatClips';
import { CatMotion, type Drive } from './CatMotion';
import { addLids, applyCoat, coatFill, coatUniforms, FACE_GLSL, LID_GLSL, type CoatName } from './Coats';

/** Everything the two cat shaders need. One set per cat; programs, textures and geometry are shared by all of them. */
const catUniforms = (): Record<string, THREE.IUniform> => ({
  uBlink: { value: 0 },
  uYawn: { value: 0 },
  uTime: { value: 0 },
  uSnow: { value: 0 },
  uTint: { value: new THREE.Color(1.02, 1.1, 1.24) },
  uFurLen: { value: 0.026 },
  uLayers: { value: 1 },
  uWind: { value: new THREE.Vector3() },
  uRim: { value: 1 },
  uFill: { value: new THREE.Color(0, 0, 0) },
  uFirst: { value: 0 },
  uHead: { value: new THREE.Vector4() },
  ...coatUniforms(),
});

/**
 * Its own forepaws, close before the eyes: longer white socks with a ragged edge and four round toes, which the painting only hints
 * at. `toes` is 1 in the furrows between them, `own` colours sock and toes; seen from outside the cat looks as it always did.
 */
const TOES = `float toes(vec3 p){
  if (uFirst < .5 || p.y > .10 || p.z < .2) return 0.0;
  float x = abs(p.x) - .0765, z = p.z + 10.0 * x * x;
  return smoothstep(.236, .270, z) * (1.0 - smoothstep(.0004, .0048, min(abs(x), abs(abs(x) - .0245))));
}`;
const PAWS = `uniform float uFirst;\n${TOES}
vec3 own(vec3 c, vec3 p){
  if (uFirst < .5 || p.y > .22 || p.z < .0) return c;
  float edge = .132 + .009 * sin(p.x * 140.0 + 1.0) + .006 * sin(p.x * 310.0 + p.z * 120.0), tip = smoothstep(.222, .275, p.z);
  c = mix(c, vec3(.93, .84, .76), smoothstep(edge + .010, edge - .010, p.y));
  return c * mix(1.0, .84 + .22 * pow(abs(cos((abs(p.x) - .0765) * 128.0)), .6), tip) * (1.0 - .42 * toes(p));
}`; /** Vertex half of the face: the skin around an eye rises to its closed sheet wherever a lid has passed, and a yawn opens the jaw. */
const FACE_VERT = `attribute vec4 aLid; uniform float uFirst; uniform vec4 uHead;\n${LID_GLSL}\n${TOES}
/* Everything under the nose is drawn down and the inside of the mouth sinks back. */
vec3 jaw(vec3 p){
  if (uYawn <= .01 || p.z < .42) return vec3(0.0);
  float k = uYawn * smoothstep(.402, .345, p.y) * smoothstep(.42, .50, p.z) * (1.0 - smoothstep(.045, .115, abs(p.x - .008)));
  return vec3(0.0, -.034 * k, -.014 * k - .030 * uYawn * (1.0 - smoothstep(.25, 1.05, length(mouthUv(p)))));
}
vec4 joint(float j){ return 1.0 - step(.5, abs(skinIndex - j)); }`;
const FACE_NORMAL = `#include <beginnormal_vertex>
  float lid = 0.0;
  if (uBlink > 0.0 && position.z > .42) { vec2 e = lidUv(position); lid = lidCover(e, lidLine(e.x), .14); objectNormal = normalize(mix(objectNormal, aLid.xyz, lid)); }`;
/**
 * For a camera between the ears the head is drawn into the neck like a hood, which leaves no hole to look into.
 * The shadow pass has shaders of its own and still shows a whole cat.
 */
const HOOD = `#include <skinning_vertex>
  if (uFirst > .5) {
    float share = dot(joint(uHead.x) + joint(uHead.y) + joint(uHead.z) + .5 * joint(uHead.w), skinWeight);
    vec4 neck = bindMatrixInverse * getBoneMatrix(uHead.w) * bindMatrix * vec4(.008, .385, .285, 1.0);
    transformed = mix(transformed, neck.xyz, smoothstep(.10, .60, share));
  }`;

/**
 * Bones that turn against each other shorten the blended normal, so its length tells where the skin folds. The coarser mesh of the
 * fur cuts such corners: there the skin sinks and the fur rises by `slack`, or wrists and elbows would show bare patches.
 */
const TURN = '#include <skinnormal_vertex>\nfloat turn = length(objectNormal), slack = .035 * clamp(1.0 - turn, 0.0, .4);';

/** Village cats are lit a little more from above by their own light, or a white one would lose its form in it. */
const OWN = 'mix(1.0, .70 + .42 * dot(normal, viewMatrix[1].xyz), uCoat)';

const FUR_VERT = `varying vec3 vRest; varying float vShell, vLen, vFold; uniform float uFurLen, uLayers, uCoat; uniform vec3 uWind;\n${FACE_VERT}
/* Length of the coat: a bush on the tail, a ruff on the chest, short on paws, crown and muzzle, none on the nose and around open eyes.
   The hero keeps the slightly wider bald rim it was painted with, the others have fur right up to the liner. */
float furLength(vec3 p){
  float l = mix(.42, 1.0, smoothstep(.03, .16, p.y));
  if (uFirst > .5 && p.y < .26 && p.z > -.02) l *= .72; // so near to the lens long hair would look like feathers
  l *= 1.0 + .35 * smoothstep(-.30, -.5, p.z) + .22 * smoothstep(.12, .0, abs(p.x)) * smoothstep(.35, .2, p.y) * step(-.1, p.z);
  if (p.y > .56 && p.z > .38) l *= mix(.45, 1.0, smoothstep(.66, .56, p.y));
  if (p.z > .42) {
    float ring = uCoat < .5 ? smoothstep(.040, .075, length(vec2(abs(p.x) - .0725, p.y - .458))) : .25 + .75 * smoothstep(1.0, 1.7, length(lidUv(p)));
    l *= mix(ring, .7 + .3 * ring, smoothstep(.05, .5, uBlink)) * mix(.45, 1.0, smoothstep(.60, .44, p.z));
    l *= smoothstep(.016, .05, length(p - (uCoat < .5 ? vec3(0.0, .413, .585) : vec3(.0085, .418, .585))));
  }
  return l;
}`;
const FUR_FRAG = `varying vec3 vRest; varying float vShell, vLen, vFold; uniform float uRim; uniform vec3 uFill;\n${FACE_GLSL}\n${PAWS}
float h31(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
vec3 h33(vec3 p){ return vec3(h31(p), h31(p + 17.3), h31(p + 41.7)); } float gTip;`;
/** Shell fur: the low-poly body drawn once per layer. The buffers are the model's own; a cat only decides how many layers it draws. */
function shells(src: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(src.index);
  for (const k of Object.keys(src.attributes)) g.setAttribute(k, src.getAttribute(k));
  return g;
}

/** Every cat moves by the same clips, so they are baked once; `todo` is what nobody has needed so far. */
let baked: Record<CatClip, ClipInfo> | undefined;
const todo = new Map<CatClip, Generator<void>>();

export class CatModel {
  readonly root = new THREE.Group();
  /** Clips, gaits, ground contact, gaze, tail and ears: everything that moves. */
  readonly motion: CatMotion;
  readonly clips: Record<CatClip, ClipInfo>;
  readonly u = catUniforms();
  readonly bones: Record<string, THREE.Object3D> = {};
  readonly materials: THREE.MeshStandardMaterial[] = [];
  private fur: THREE.SkinnedMesh<THREE.InstancedBufferGeometry, THREE.MeshStandardMaterial>;
  body: THREE.SkinnedMesh;
  private high: THREE.BufferGeometry;
  private low: THREE.BufferGeometry;
  private layers = 1;
  coat: CoatName = 'ginger';
  /** 0..1: how much of its own light the coat adds right now. */
  private own = 1;
  blink = 0;
  yawn = 0;
  private blinkT = 2;
  eyesClosed = 0;
  collar?: THREE.Object3D;
  readonly whiskers: THREE.Object3D;
  private twitch = 3;
  private stale = false;

  constructor(hi: THREE.Object3D, lo: THREE.Object3D, map: THREE.Texture, shellCount: number, shared?: Record<CatClip, ClipInfo>) {
    this.root.add(hi);
    hi.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones[o.name] = o;
    });
    this.body = meshesOf(hi)[0] as THREE.SkinnedMesh;
    this.high = this.body.geometry;
    this.low = meshesOf(lo)[0].geometry;
    addLids(this.high, this.high);
    addLids(this.low, this.high);
    this.root.updateMatrixWorld(true);
    this.clips = shared ?? (baked ??= buildCatClips(new Rig(hi)));
    const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.92, metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.FrontSide });
    this.skin(mat);
    this.body.material = mat;
    this.body.castShadow = true;
    this.body.receiveShadow = true;
    this.body.frustumCulled = false;
    this.fur = this.grow(map);
    this.setShells(shellCount);
    this.materials.push(mat, this.fur.material);
    const at = (n: string): number => this.body.skeleton.bones.findIndex((b) => b.name === n);
    this.u.uHead.value.set(at('head'), at('earL'), at('earR'), at('neck'));
    this.whiskers = this.makeWhiskers();
    this.bones.head.add(this.whiskers);
    this.motion = new CatMotion(hi, this.root, this.clips);
  }
  /** The loaded model stays untouched as the pattern; every cat is a copy that shares its meshes and painting. */
  static async load(assets: Assets, shells_: number, coat: CoatName = 'ginger', rest?: () => Promise<void>): Promise<CatModel> {
    const [hi, lo, map] = await Promise.all([
      assets.model('cat'),
      assets.model('cat_lo'),
      assets.texture('cat_c', { srgb: true, flipY: false }),
    ]);
    map.anisotropy = 4;
    // the poses in which the cats are first met, a few keys at a time with pauses for the picture on screen
    baked ??= buildCatClips(new Rig(clone(hi.scene)), todo);
    if (rest) await CatModel.bake(rest, ['Idle', 'Sleep', 'Sit']);
    const m = new CatModel(clone(hi.scene), lo.scene, map, shells_);
    m.setCoat(coat);
    return m;
  }
  /** Bakes clips before they are needed, the waking up first. */
  static async bake(rest: () => Promise<void>, names: CatClip[] = ['Awaken', ...todo.keys()]): Promise<void> {
    for (const n of names) {
      const work = todo.get(n);
      while (work && !work.next().done) await rest();
      todo.delete(n);
    }
  }

  private skin(m: THREE.MeshStandardMaterial): void {
    patch(m, 'catskin', (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = inject(s.vertexShader, '#include <common>', `#include <common>\nvarying vec3 vRest;\n${FACE_VERT}`);
      s.vertexShader = inject(s.vertexShader, '#include <beginnormal_vertex>', FACE_NORMAL);
      s.vertexShader = inject(
        s.vertexShader,
        '#include <begin_vertex>',
        // in first person the forelegs are stretched (Reach.ts): a slightly slimmer skin stays below the coarser mesh of the fur
        '#include <begin_vertex>\nvRest = position; transformed.z += aLid.w * lid; transformed += jaw(position); transformed.z -= .014 * toes(position); transformed -= normal * uFirst * mix(.024, .012, smoothstep(.07, .13, position.y)) * smoothstep(.38, .28, position.y);',
      );
      s.vertexShader = inject(s.vertexShader, '#include <skinnormal_vertex>', TURN);
      s.vertexShader = inject(
        s.vertexShader,
        '#include <skinning_vertex>',
        HOOD.replace('\n', '\ntransformed -= objectNormal * (slack / max(turn, .05));\n'),
      );
      // the same folds step back in depth alone: fur that still lies a little too low is seen all the same, the outline stays
      s.vertexShader = inject(
        s.vertexShader,
        '#include <project_vertex>',
        `#include <project_vertex>
        { vec4 back = projectionMatrix * (mvPosition - vec4(0.0, 0.0, .024 * smoothstep(0.0, .05, 1.0 - turn), 0.0)); gl_Position.z = back.z / back.w * gl_Position.w; }`,
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <common>',
        `#include <common>\nvarying vec3 vRest; uniform vec3 uFill;\n${FACE_GLSL}\n${PAWS}\nfloat gGloss;`,
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <map_fragment>',
        `#include <map_fragment>\ndiffuseColor.rgb = own(face(vRest, diffuseColor.rgb, gGloss), vRest) * uTint; diffuseColor.rgb *= mix(.62, 1.0, max(gGloss, uCoat < .5 ? step(.5, eyeMask(vRest)) * (1.0 - gLid) : blur()));`,
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .12, gGloss);',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <opaque_fragment>',
        `outgoingLight += diffuseColor.rgb * uFill * (1.0 - gBare) * ${OWN};\n#include <opaque_fragment>`,
      );
    });
  }
  /** The fur is one mesh drawn once per layer; every layer keeps only the strands that reach its height. */
  private grow(map: THREE.Texture): THREE.SkinnedMesh<THREE.InstancedBufferGeometry, THREE.MeshStandardMaterial> {
    const m = new THREE.MeshStandardMaterial({ map, roughness: 0.95, alphaToCoverage: true });
    patch(m, 'fur', (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = inject(s.vertexShader, '#include <common>', `#include <common>\n${FUR_VERT}`);
      s.vertexShader = inject(s.vertexShader, '#include <beginnormal_vertex>', FACE_NORMAL);
      s.vertexShader = inject(s.vertexShader, '#include <skinnormal_vertex>', TURN);
      s.vertexShader = inject(
        s.vertexShader,
        '#include <begin_vertex>',
        `vec3 transformed = position + jaw(position); transformed.z += aLid.w * lid;
        vRest = position; vShell = float(gl_InstanceID + 1) / uLayers; vFold = 1.0 - smoothstep(.55, .88, turn); vLen = furLength(position) * (1.0 - .5 * vFold);`,
      );
      // strands are raised from the posed skin: blended bones would flatten them together with it and leave elbows and knees bald
      s.vertexShader = inject(
        s.vertexShader,
        '#include <skinning_vertex>',
        HOOD.replace(
          '\n',
          `\nvec3 up = mix(normal, aLid.xyz, lid), comb = vec3(0.0, -.45, -.9) + uWind; comb -= up * dot(comb, up);
        vec3 rise = mat3(skinMatrix) * up, lean = mat3(skinMatrix) * comb; rise /= max(length(rise), .05); lean *= length(comb) / max(length(lean), .05);
        transformed += rise * slack + (rise * vShell + lean * vShell * vShell * .62) * uFurLen * vLen;\n`,
        ),
      );
      s.fragmentShader = inject(s.fragmentShader, '#include <common>', `#include <common>\n${FUR_FRAG}`);
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <map_fragment>',
        `#include <map_fragment>
        { float unused; vec3 q = vRest * (205.0 + 445.0 * uFirst); float far = blur(); diffuseColor.rgb = own(face(vRest, diffuseColor.rgb, unused), vRest);
          if (vLen < .06 || vShell > min(furHeight(vRest), 1.0 - .7 * toes(vRest))) discard;
          vec3 id = floor(q); float best = 9.0, hgt = 0.0; for (int i = 0; i < 2; i++) { vec3 o = i == 0 ? vec3(0.0) : sign(fract(q) - .5) * vec3(1.0, 0.0, 0.0); vec3 c = id + o; vec3 r = h33(c); float d = length(q - c - .2 - r * .6); if (d < best) { best = d; hgt = r.x; } }
          float len = .42 + .58 * hgt; float t = vShell / len; float rad = mix(.92, .16, pow(clamp(t, 0.0, 1.0), .8)); float a = 1.0 - smoothstep(rad - .12, rad + .06, best); if (t > 1.0) a = 0.0; a = mix(a, 1.0 - smoothstep(.25, .95, vShell), far); diffuseColor.a *= a; if (a < .3) discard;
          float clump = h31(floor(vRest * 46.0)); gTip = vShell; diffuseColor.rgb *= mix(mix(mix(.52, .72, smoothstep(.45, .8, diffuseColor.b)), 1.14, pow(vShell, .7)), 1.0, max(.75 * far, .6 * vFold)) * mix(.93, 1.06, clump) * uTint * (1.0 + .10 * gLid);
          float up = smoothstep(.36, .52, vRest.y) * smoothstep(.30, .05, vRest.z) * smoothstep(-.42, -.25, vRest.z) + smoothstep(.60, .67, vRest.y) * .6; float fl = step(1.0 - uSnow * .42 * up, h31(floor(vRest * 150.0) + 3.0)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.93, .96, 1.0), fl * step(.45, vShell)); }`,
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <opaque_fragment>',
        `float rim = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 2.6); outgoingLight += outgoingLight * rim * 1.1 * gTip * uRim + diffuseColor.rgb * uFill * ${OWN};\n#include <opaque_fragment>`,
      );
    });
    const b = this.body,
      f = new THREE.SkinnedMesh(shells(this.low), m);
    f.frustumCulled = false;
    f.receiveShadow = true;
    f.name = 'fur';
    f.bind(b.skeleton, b.bindMatrix);
    b.parent!.add(f);
    f.position.copy(b.position);
    f.quaternion.copy(b.quaternion);
    f.scale.copy(b.scale);
    return f;
  }
  setShells(n: number): void {
    this.layers = n;
    this.lod(0);
  }
  setCoat(name: CoatName): void {
    this.coat = name;
    applyCoat(this.u, name);
  }
  /** Hides head, ears and whiskers for a camera that sits between them; chest and legs stay in view. */
  setFirst(on: boolean): void {
    this.u.uFirst.value = on ? 1 : 0;
    this.whiskers.visible = !on;
    if (this.collar) this.collar.visible = !on;
  }
  /** Seen from `d` metres away. Layers thin out steadily, so none of them pops; far off the light body is enough. */
  lod(d: number, px?: number): void {
    if (this.stale) this.motion.refresh();
    this.stale = false;
    // with `px`, the pixels a metre covers over there: one layer for every pixel of the length of the fur
    const k = clamp(px === undefined ? (this.layers * 1.3) / Math.max(d, 0.1) : px * 0.03, Math.min(px ? 5 : 3, this.layers), this.layers);
    this.u.uLayers.value = k;
    this.fur.geometry.instanceCount = Math.ceil(k);
    this.body.geometry = (px === undefined ? d > 2.4 : px < 370) ? this.low : this.high;
  }
  /** Out in the blue night a coat keeps a little light of its own (`k` = 1), indoors and in the sun it needs none. */
  glow(k: number, dt: number): void {
    this.own = damp(this.own, k, 2.5, dt);
    const f = coatFill(this.coat);
    this.u.uFill.value.setRGB(f[0] * this.own, f[1] * this.own, f[2] * this.own);
  }
  private makeWhiskers(): THREE.Object3D {
    const g = new THREE.Group(),
      pos: number[] = [],
      inv = new THREE.Matrix4().copy(this.bones.head.matrixWorld).invert();
    for (const s of [1, -1])
      for (let i = 0; i < 4; i++) {
        const a = new THREE.Vector3(s * 0.04, 0.398 - i * 0.007, 0.56),
          L = 0.15 - i * 0.008,
          up = 0.18 - i * 0.16,
          N = 6;
        let p = a.clone();
        for (let k = 1; k <= N; k++) {
          const t = k / N,
            q = a.clone().add(new THREE.Vector3(s * L * t, L * (up * t - 0.2 * t * t), -0.045 * t * t * 1.6));
          const w = 0.0011 * (1 - t) + 0.0002,
            w0 = 0.0011 * (1 - (k - 1) / N) + 0.0002;
          for (const v of [
            [p, w0],
            [p, -w0],
            [q, w],
            [q, w],
            [p, -w0],
            [q, -w],
          ] as [THREE.Vector3, number][]) {
            const x = v[0].clone();
            x.y += v[1];
            pos.push(...x.applyMatrix4(inv).toArray());
          }
          p = q;
        }
      }
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.add(
      new THREE.Mesh(
        b,
        new THREE.MeshBasicMaterial({ color: 0xcfc2b4, side: THREE.DoubleSide, transparent: true, opacity: 0.75, forceSinglePass: true }),
      ),
    );
    return g;
  }
  /** Star pendant on a red ribbon, worn when the cat follows you out of the painting. */
  addCollar(): void {
    if (this.collar) {
      this.collar.visible = true;
      return;
    }
    const g = new THREE.Group(),
      ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.152, 0.013, 8, 36),
        new THREE.MeshStandardMaterial({ color: 0xa3161c, roughness: 0.6 }),
      );
    ring.rotation.x = Math.PI / 2 - 0.62;
    g.add(ring);
    const sh = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 5,
        r = i % 2 ? 0.017 : 0.036;
      if (i) sh.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else sh.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    const st = new THREE.Mesh(
      new THREE.ExtrudeGeometry(sh, { depth: 0.008, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2 }),
      new THREE.MeshStandardMaterial({ color: 0xf2bf55, metalness: 0.75, roughness: 0.28, emissive: 0x6a3c06 }),
    );
    st.position.set(0, -0.125, 0.135);
    st.rotation.x = -0.25;
    g.add(st);
    const inv = new THREE.Matrix4().copy(new THREE.Matrix4().makeTranslation(0, 0.39, 0.305));
    const b = this.bones.neck;
    const rest = new THREE.Matrix4();
    const sk = this.body.skeleton,
      i = sk.bones.findIndex((x) => x.name === 'neck');
    rest.copy(sk.boneInverses[i]).multiply(this.body.bindMatrix);
    rest.multiply(inv).decompose(g.position, g.quaternion, g.scale);
    b.add(g);
    this.collar = g;
  }

  get actions(): Map<CatClip, THREE.AnimationAction> {
    return this.motion.actions;
  }
  get base(): CatClip {
    return this.motion.base;
  }
  get playing(): CatClip | undefined {
    return this.motion.playing;
  }
  get phase(): number {
    return this.motion.phase;
  }
  setBase(n: CatClip): void {
    this.motion.setBase(n);
  }
  /** Plays a one-shot over the base pose and returns when it ends (or is replaced). */
  play(name: CatClip, o: { fade?: number; hold?: boolean; done?: () => void; at?: number; rate?: number } = {}): void {
    this.motion.play(name, o);
  }
  stopShot(): void {
    this.motion.stopShot();
  }
  /** Immediately adopt a pose with no cross-fade (used when a cinematic starts). */
  snap(n: CatClip, time = 0): void {
    this.motion.snap(n, time);
  }

  update(dt: number, o: Drive): void {
    this.blinkT -= dt;
    if (this.blinkT < 0) this.blinkT = lerp(2.2, 6, Math.random());
    const bl = this.blinkT < 0.16 ? Math.sin((this.blinkT / 0.16) * Math.PI) : 0;
    this.blink = damp(this.blink, this.eyesClosed, 5, dt);
    // no cat yawns with its eyes open
    this.u.uBlink.value = clamp(Math.max(this.blink, bl, smooth(0.25, 0.95, this.yawn)));
    this.u.uYawn.value = this.yawn;
    this.u.uTime.value = o.time;
    // a cat nobody sees keeps its state but need not move a bone
    this.stale = !this.root.visible;
    this.motion.update(dt, o, !this.stale);
    if (this.stale) return;
    this.twitch -= dt;
    if (this.twitch < 0) this.twitch = lerp(3, 9, Math.random());
    if (this.twitch < 0.4) {
      const a = Math.sin(this.twitch * 42) * 0.22 * Math.sin((this.twitch / 0.4) * Math.PI);
      this.bones.earL.rotateX(a);
      if (this.twitch < 0.25) this.bones.earR.rotateX(-a * 0.7);
    }
  }
  twitchNow(): void {
    this.twitch = 0.4;
  }
  /** Too busy looking to blink for the next seconds. */
  stare(sec: number): void {
    this.blinkT = Math.max(this.blinkT, sec);
  }
}
