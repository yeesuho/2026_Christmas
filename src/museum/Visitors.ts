import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Assets } from '../core/Assets';
import { meshesOf } from '../core/Assets';
import { patch as patchMat } from '../core/patch';
import { Rig } from '../core/Rig';
import { clamp, damp, wrapAngle } from '../core/util';
import { castOf } from './cast';
import { Crowd, POSE, type Cast, type ClipName, type Person } from './Crowd';
import { LegPlan, Legs } from './Legs';
import { bake, type Clips, type Stroll } from './Poses';

const Q = (): THREE.Quaternion => new THREE.Quaternion(),
  chest = Q(),
  turn = Q(),
  e = new THREE.Euler(0, 0, 0, 'YXZ');

/** The body of one person: gestures from the mixer, legs from the feet of the simulation, eyes on whatever caught them. */
export class Visitor {
  readonly root = new THREE.Group();
  private mixer: THREE.AnimationMixer;
  private act = new Map<ClipName, THREE.AnimationAction>();
  private weight = new Map<ClipName, number>();
  private legs?: Legs;
  private spine: THREE.Object3D[];
  private neck: THREE.Object3D;
  private head: THREE.Object3D;
  /** Neck and head as the clip left them. The mixer writes a bone only when its value changes, so a gaze has to be taken off again. */
  private bare = [Q(), Q()];
  private eye = { yaw: 0, pitch: 0 };
  /** Time that has passed since the skeleton was last evaluated; out of sight nothing is. */
  private owed = 0;
  private hips: THREE.Object3D;
  constructor(
    readonly person: Person,
    model: THREE.Object3D,
    clips: Clips,
    plan: LegPlan,
  ) {
    const c = person.cast;
    this.root.add(model);
    model.scale.setScalar(c.height);
    this.mixer = new THREE.AnimationMixer(model);
    clips.forEach((clip, n) => {
      const a = this.mixer.clipAction(clip),
        k = n === person.clip && !c.from ? 1 : 0;
      a.play();
      a.setEffectiveWeight(k);
      a.time = c.start % clip.duration;
      // one gesture never quite like the other, except where two people answer each other
      a.timeScale = n === 'walk' ? 0 : c.sync ? 1 : 0.92 + person.rnd() * 0.16;
      this.act.set(n, a);
      this.weight.set(n, k);
    });
    if (c.from) this.weight.set('stand', 1);
    const bone = (n: string): THREE.Object3D => model.getObjectByName(n)!;
    this.hips = bone('Hips');
    this.spine = ['Spine02', 'Spine01', 'Spine'].map(bone);
    this.neck = bone('neck');
    this.head = bone('Head');
    this.bare[0].copy(this.neck.quaternion);
    this.bare[1].copy(this.head.quaternion);
    if (!person.seated) this.legs = new Legs(plan, model, c.height);
    this.draw(1e-3, true);
  }
  get cast(): Cast {
    return this.person.cast;
  }
  get moving(): boolean {
    return this.person.speed > 0.25;
  }
  draw(dt: number, visible: boolean): void {
    const p = this.person,
      o = p.pose;
    this.root.position.set(o[POSE.x], 0, o[POSE.z]);
    this.root.rotation.y = o[POSE.yaw];
    this.owed += dt;
    if (!visible || this.owed <= 0) return;
    const s = Math.min(this.owed, 30);
    this.owed = 0;
    const walk = o[POSE.walk];
    let sum = 0;
    this.weight.forEach((w, n) => {
      if (n === 'walk') return;
      const on = n === p.clip,
        a = this.act.get(n)!;
      // a gesture that comes back starts from its beginning
      if (on && w < 0.02 && !this.cast.sync) a.time = 0;
      w = damp(w, on ? 1 : 0, 3.4, s);
      if (w < 0.004) w = 0;
      this.weight.set(n, w);
      sum += w;
    });
    this.weight.forEach((w, n) => {
      if (n !== 'walk') this.act.get(n)!.setEffectiveWeight((w / (sum || 1)) * (1 - walk));
    });
    const a = this.act.get('walk');
    if (a) {
      const f = o[POSE.phase];
      a.setEffectiveWeight(walk);
      a.time = f - Math.floor(f);
    }
    this.neck.quaternion.copy(this.bare[0]);
    this.head.quaternion.copy(this.bare[1]);
    this.mixer.update(s);
    this.bare[0].copy(this.neck.quaternion);
    this.bare[1].copy(this.head.quaternion);
    this.watch(Math.min(s, 0.5));
    this.legs?.solve(o);
  }
  /** Turns neck and head, on top of the gesture, to a picture or a passer-by; when the body turns, the head goes first. */
  private watch(dt: number): void {
    const p = this.person,
      g = p.gaze,
      o = p.pose;
    let yaw = clamp(p.turn * 0.42, -0.45, 0.45),
      pitch = 0;
    if (g) {
      const dx = g.x - o[POSE.x],
        dz = g.z - o[POSE.z],
        y = 1.55 * this.cast.height * (this.cast.model === 'child' ? 0.68 : 1);
      yaw = clamp(wrapAngle(Math.atan2(dx, dz) - o[POSE.yaw]), -1.15, 1.15);
      pitch = clamp(-Math.atan2(g.y - y, Math.hypot(dx, dz)), -0.35, 0.3);
    }
    const k = g ? 4.2 : 3;
    this.eye.yaw = damp(this.eye.yaw, yaw, k, dt);
    this.eye.pitch = damp(this.eye.pitch, pitch, k, dt);
    if (Math.abs(this.eye.yaw) + Math.abs(this.eye.pitch) < 0.004) return;
    chest.copy(this.hips.quaternion);
    for (const b of this.spine) chest.multiply(b.quaternion);
    this.nod(this.neck, 0.42);
    chest.multiply(this.neck.quaternion);
    this.nod(this.head, 0.58);
  }
  /** Rotates a bone about the axes of the body, whatever its parents do. */
  private nod(b: THREE.Object3D, share: number): void {
    e.set(this.eye.pitch * share, this.eye.yaw * share, 0);
    turn.setFromEuler(e).multiply(chest);
    b.quaternion.premultiply(turn.premultiply(inv.copy(chest).invert()));
  }
  get state(): { p: number[]; clip: string; t: number; step: number; phase: number } {
    const o = this.person.pose,
      n = this.person.path ? 'walk' : this.person.clip;
    return {
      p: [+o[POSE.x].toFixed(4), +o[POSE.z].toFixed(4)],
      clip: n,
      t: +this.act.get(this.person.clip)!.time.toFixed(4),
      step: this.person.stop,
      phase: +o[POSE.phase].toFixed(4),
    };
  }
}
const inv = Q();

/** Soft dark patches under everybody: one wide, two small ones that belong to the feet and fade when a foot lifts. */
class Shades {
  readonly mesh: THREE.InstancedMesh;
  private dark: THREE.InstancedBufferAttribute;
  private m = new THREE.Matrix4();
  constructor(n: number) {
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.dark = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 1);
    this.dark.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aDark', this.dark);
    this.mesh = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        vertexShader:
          'attribute float aDark; varying vec2 v; varying float k; void main(){ v = uv * 2.0 - 1.0; k = aDark; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }',
        fragmentShader:
          'varying vec2 v; varying float k; void main(){ float d = max(0.0, 1.0 - length(v)); gl_FragColor = vec4(vec3(.007, .0024, .0012), k * d * mix(d, 1.0, .35)); }',
      }),
      n * 3,
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  private put(i: number, x: number, z: number, yaw: number, w: number, d: number, dark: number): void {
    const s = Math.sin(yaw),
      c = Math.cos(yaw);
    this.m.set(c * w, 0, s * d, x, 0, 1, 0, 0.006, -s * w, 0, c * d, z, 0, 0, 0, 1);
    this.mesh.setMatrixAt(i, this.m);
    this.dark.array[i] = dark;
  }
  update(list: Visitor[]): void {
    list.forEach((v, i) => {
      const o = v.person.pose,
        h = v.cast.height * (v.cast.model === 'child' ? 0.72 : 1),
        sit = v.person.seated;
      this.put(i * 3, o[0], o[1] + (sit ? 0.2 : 0), o[2], (sit ? 1.3 : 1.05) * h, (sit ? 1.4 : 0.95) * h, 0.8);
      for (let k = 0; k < 2; k++) {
        const f = POSE.foot[k];
        this.put(i * 3 + 1 + k, o[f], o[f + 1], o[f + 2], 0.24 * h, 0.4 * h, sit ? 0 : 0.62 * clamp(1 - o[f + 3] / 0.07));
      }
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.dark.needsUpdate = true;
  }
}

export class Visitors {
  readonly group = new THREE.Group();
  readonly list: Visitor[] = [];
  private crowd = new Crowd([]);
  private shades?: Shades;
  private ball = new THREE.Sphere(new THREE.Vector3(), 1.2);
  private fr = new THREE.Frustum();
  private m = new THREE.Matrix4();
  /** `rest` is awaited between the pieces of work. */
  async load(assets: Assets, count: number, patch: (m: THREE.MeshStandardMaterial) => void, rest: () => Promise<void>): Promise<void> {
    const cast = castOf(count),
      crowd = new Crowd(cast),
      kinds = new Map<string, { scene: THREE.Object3D; clips: Clips; plan: LegPlan }>();
    await Promise.all([...new Set(cast.map((c) => c.model))].map((n) => assets.model(n)));
    for (const c of cast) {
      if (kinds.has(c.model)) continue;
      const { scene } = await assets.model(c.model),
        same = cast.filter((o) => o.model === c.model),
        names = new Set<ClipName>(same.flatMap((o) => o.stops.map((s) => s.clip)));
      if (same.some((o) => o.stops.length > 1)) names.add('stand').add('walk');
      await rest();
      const rig = new Rig(scene),
        plan = new LegPlan(rig);
      await rest();
      kinds.set(c.model, { scene, plan, clips: await bake(rig, names, STROLL[c.model] ?? 'swing', rest) });
    }
    for (const p of crowd.people) {
      const c = p.cast,
        k = kinds.get(c.model)!,
        body = cloneSkinned(k.scene);
      for (const m of meshesOf(body)) {
        const b = m.material as THREE.MeshStandardMaterial,
          mat = new THREE.MeshStandardMaterial({ map: b.map, roughness: 0.86, metalness: 0 });
        if (mat.map) mat.map.anisotropy = 4;
        patch(mat);
        if (c.dye) dye(mat, c.model, c.dye, c.scarf, c.hair);
        m.material = mat;
        m.frustumCulled = false;
        m.castShadow = false;
      }
      if (c.phone) holdPhone(body, patch);
      const v = new Visitor(p, body, k.clips, k.plan);
      this.list.push(v);
      this.group.add(v.root);
      await rest();
    }
    this.crowd = crowd;
    this.shades = new Shades(this.list.length);
    this.shades.update(this.list);
    this.group.add(this.shades.mesh);
  }
  /** dt = 0 while the painting holds time still: nobody moves by a hair. */
  update(dt: number, cam: THREE.Camera): void {
    if (dt > 0) this.crowd.update(dt);
    this.fr.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (const v of this.list) {
      this.ball.center.set(v.person.x, 0.9, v.person.z);
      const seen = this.fr.intersectsSphere(this.ball);
      v.root.visible = seen;
      v.draw(dt, seen);
    }
    if (dt > 0) this.shades?.update(this.list);
  }
  snapshot(): unknown[] {
    return this.list.map((v) => v.state);
  }
}
const STROLL: Record<string, Stroll> = { elder: 'behind' };

function holdPhone(body: THREE.Object3D, patch: (m: THREE.MeshStandardMaterial) => void): void {
  const hand = body.getObjectByName('RightHand');
  if (!hand) return;
  const mat = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.3 }),
    ph = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.15, 0.009), mat),
    s = new THREE.Vector3();
  patch(mat);
  body.updateMatrixWorld(true);
  hand.getWorldScale(s);
  ph.scale.setScalar(1 / s.x);
  ph.position.set(0, 0.09 / s.x, 0.03 / s.x);
  hand.add(ph);
}

/**
 * The coat of each model as painted (sRGB), how far a colour may be from it and still be coat, and where the coat ends (rest pose,
 * -1 = floor, 1 = crown). Light coats are recognised by hue, dark ones by the colour itself.
 */
const COAT: Record<string, { key: number; near: number; hem: number; light?: number }> = {
  man: { key: 0x090d1a, near: 0.07, hem: -0.24 },
  woman1: { key: 0xb2784b, near: 0.075, hem: -0.56, light: 0.26 },
  elder: { key: 0x2c323b, near: 0.08, hem: -0.5 },
  woman2: { key: 0xe9ddc6, near: 0.06, hem: -0.66, light: 0.45 },
};
/**
 * Another coat for a model that appears twice; skin and shoes keep their colours. The green scarf and the black hair of woman2 can
 * be dyed as well, or she would be recognised in any coat.
 */
function dye(mat: THREE.MeshStandardMaterial, model: string, hex: number, scarf?: number, hair?: number): void {
  const { key, near, hem, light } = COAT[model],
    lin = new THREE.Color(key),
    s0 = lin.clone().convertLinearToSRGB(),
    n = light ? Math.hypot(s0.r, s0.g, s0.b) : 1,
    all = scarf !== undefined && hair !== undefined;
  patchMat(mat, light ? (all ? 'dyeAll' : 'dyeLight') : 'dye', (s) => {
    s.uniforms.uDye = { value: new THREE.Color(hex) };
    if (all) Object.assign(s.uniforms, { uScarf: { value: new THREE.Color(scarf) }, uHair: { value: new THREE.Color(hair) } });
    s.uniforms.uCoat = { value: new THREE.Vector4(s0.r / n, s0.g / n, s0.b / n, near) };
    s.uniforms.uCoatL = { value: new THREE.Vector3(lin.r * 0.3 + lin.g * 0.59 + lin.b * 0.11, hem, light ?? 0) };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvUp = position.y;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vUp; uniform vec3 uDye, uCoatL, uScarf, uHair; uniform vec4 uCoat;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
      { vec3 c = diffuseColor.rgb, p = pow(max(c, vec3(0.0)), vec3(.4545)); float l = dot(p, vec3(.3, .59, .11));
        float d = ${light ? 'distance(p / max(.01, length(p)), uCoat.rgb)' : 'distance(p, uCoat.rgb)'}, k = (1.0 - smoothstep(uCoat.w, uCoat.w * 1.8, d)) * step(uCoatL.y, vUp)${light ? ' * smoothstep(uCoatL.z * .8, uCoatL.z, l)' : ''};
        diffuseColor.rgb = mix(c, uDye * clamp(dot(c, vec3(.3, .59, .11)) / uCoatL.x, .3, 1.5), k);${
          all
            ? `
        float w = dot(c, vec3(.3, .59, .11)), g = smoothstep(1.35, 1.8, p.g / max(.02, p.r)) * step(.3, vUp) * (1.0 - smoothstep(.3, .42, l));
        diffuseColor.rgb = mix(diffuseColor.rgb, uScarf * clamp(w / .023, .35, 1.6), g);
        diffuseColor.rgb = mix(diffuseColor.rgb, uHair * clamp(w / .0055, .5, 1.7), (1.0 - g) * (1.0 - smoothstep(.17, .3, l)) * smoothstep(.68, .74, vUp));`
            : ''
        } }`,
      );
  });
}
