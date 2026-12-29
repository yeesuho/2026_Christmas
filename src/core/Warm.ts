import * as THREE from 'three';
import { live } from './patch';

type Drawable = THREE.Object3D & { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] };
const drawable = (o: THREE.Object3D): o is Drawable =>
  !!((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine || (o as THREE.Sprite).isSprite);
const materials = (o: Drawable): THREE.Material[] => (Array.isArray(o.material) ? o.material : [o.material]);
const SLOT = 30,
  /** What the graphics card already has, and what the driver was already asked for. */
  done = new WeakMap<THREE.Object3D, THREE.BufferGeometry>(),
  sent = new WeakMap<THREE.Texture, number>(),
  asked = new WeakMap<THREE.Scene, Set<string>>(),
  /** Stand-ins for the materials with which shadows are drawn, see shade(). */
  shades = new Map<string, THREE.MeshDepthMaterial>();

export interface Warming {
  gl: THREE.WebGLRenderer;
  /** Whose lights and reflections count; what is warmed may still be outside of it. */
  scene: THREE.Scene;
  cam: THREE.Camera;
  /** What will be drawn into. */
  target: () => THREE.WebGLRenderTarget;
  /** Awaited between two portions. */
  rest: () => Promise<void>;
}

const drawables = (root: THREE.Object3D): Drawable[] => {
    const all: Drawable[] = [];
    root.traverse((o) => {
      if (drawable(o)) all.push(o);
    });
    return all;
  },
  lightsOf = (scene: THREE.Scene): THREE.Object3D[] => {
    const all: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if ((o as THREE.Light).isLight) all.push(o);
    });
    return all;
  };
/**
 * Asks for the programs of everything under `root` and sends its pictures. The driver translates in threads of its own, so the
 * earlier it hears of them the better; what it has heard of before costs nothing.
 */
export async function meet(w: Warming, root: THREE.Object3D): Promise<void> {
  const { gl, scene, cam, target, rest } = w,
    all = drawables(root),
    lights = lightsOf(scene),
    dark = !lights.some((l) => l.castShadow),
    kinds = asked.get(scene) ?? asked.set(scene, new Set()).get(scene)!,
    mats = new Set<THREE.Material>(),
    compile = (o: Drawable): void => {
      const old = gl.getRenderTarget();
      gl.setRenderTarget(target());
      among(scene, lights, () => gl.compile(o, cam, scene));
      gl.setRenderTarget(old);
    };
  for (const o of all)
    for (const m of materials(o)) {
      const kind = kindOf(o, m);
      if (kinds.has(kind)) {
        // met before; only a single thing may have got other pictures since
        if (root !== scene) mats.add(m);
        continue;
      }
      mats.add(m);
      kinds.add(kind);
      compile(o);
      if (!dark && o.castShadow) shade(o, m, scene, compile);
      await rest();
    }

  const pics = new Set<THREE.Texture>(),
    take = (v: unknown): void => {
      const t = v as THREE.Texture | null;
      if (t?.isTexture && !t.isRenderTargetTexture && t.image) pics.add(t);
    };
  for (const m of mats) {
    Object.values(m).forEach(take);
    const u = (m as THREE.ShaderMaterial).uniforms ?? live.get(m);
    if (u) for (const k of Object.values(u)) take(k.value);
  }
  for (const t of pics) {
    if (sent.get(t) === t.version) continue;
    sent.set(t, t.version);
    gl.initTexture(t);
    await rest();
  }
}

/**
 * Hands everything under `root` to the graphics card before it is seen, in small portions: programs, pictures, geometry. Done in
 * one go this freezes the page for seconds on a phone, and left undone it stutters whenever something first comes into view.
 */
export async function warm(w: Warming, root: THREE.Object3D): Promise<void> {
  const { gl, scene, cam, rest } = w,
    lights = lightsOf(scene),
    kinds = new Set<unknown>(),
    programOf = (m: THREE.Material): unknown => (gl.properties.get(m) as { currentProgram?: unknown }).currentProgram ?? m;
  if (!isUnder(root, scene)) root.updateMatrixWorld(true);
  await meet(w, root);
  const all = drawables(root),
    programs = gl.info.programs as unknown as { isReady(): boolean }[];
  for (let i = 0; i < 1500 && !programs.every((p) => p.isReady()); i++) await new Promise((r) => setTimeout(r, 12));

  // geometry travels with its first draw: a few objects at a time, on a layer of their own, into a corner of a target
  const eye = cam.clone();
  eye.layers.set(SLOT);
  for (let i = 0; i < all.length;) {
    const some: Drawable[] = [];
    let size = 0,
      fresh = false;
    // the first draw with a program costs more than thousands of vertices: one new program at a time
    while (i < all.length && some.length < 10 && size < 50000 && !fresh) {
      const o = all[i++];
      if (done.get(o) === o.geometry) continue;
      done.set(o, o.geometry);
      some.push(o);
      size += o.geometry.getAttribute('position')?.count ?? 0;
      for (const m of materials(o))
        if (!kinds.has(programOf(m))) {
          kinds.add(programOf(m));
          fresh = true;
        }
    }
    if (!some.length) break;
    draw(w, eye, some, lights);
    await rest();
  }
}

/** Does something with a scene that for the moment holds nothing but `few`: walking through a whole village again and again takes longer than the work itself. */
function among(scene: THREE.Scene, few: THREE.Object3D[], f: () => void): void {
  const all = scene.children,
    auto = scene.matrixWorldAutoUpdate;
  scene.children = few;
  scene.matrixWorldAutoUpdate = false;
  f();
  scene.children = all;
  scene.matrixWorldAutoUpdate = auto;
}
/**
 * Shadows are drawn with programs of their own, which compile() knows nothing about, so the first shadow of every kind would hold up
 * the page until the driver is through. This asks for the same programs in time; the choices are those of three's WebGLShadowMap.
 */
function shade(o: Drawable, m: THREE.Material, scene: THREE.Scene, compile: (o: Drawable) => void): void {
  const s = m as THREE.MeshStandardMaterial,
    test = m.alphaToCoverage ? 0.5 : m.alphaTest,
    side = m.shadowSide ?? [THREE.BackSide, THREE.FrontSide, THREE.DoubleSide][m.side],
    key = [
      side,
      !!s.map,
      !!s.alphaMap,
      test > 0,
      'isInstancedMesh' in o,
      'isSkinnedMesh' in o,
      ...Object.keys(o.geometry.attributes),
    ].join();
  if (shades.has(key)) return;
  const d = new THREE.MeshDepthMaterial({ side, map: s.map ?? null, alphaMap: s.alphaMap ?? null, alphaTest: test }),
    { material } = o,
    { fog } = scene;
  shades.set(key, d);
  o.material = d;
  scene.fog = null;
  compile(o);
  o.material = material;
  scene.fog = fog;
}
/** Everything that makes three.js pick another program for the same material. */
function kindOf(o: Drawable, m: THREE.Material): string {
  const c = o.geometry.getAttribute('color');
  return [
    m.uuid,
    (o as unknown as THREE.InstancedMesh).isInstancedMesh,
    (o as unknown as THREE.SkinnedMesh).isSkinnedMesh,
    m.vertexColors && c?.itemSize === 4,
  ].join();
}
function isUnder(o: THREE.Object3D, scene: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === scene) return true;
  return false;
}
/** One small draw of a few objects, whatever hides them otherwise. All in one task: the picture on screen never knows. */
function draw(w: Warming, eye: THREE.Camera, some: Drawable[], lights: THREE.Object3D[]): void {
  const { gl, scene } = w,
    t = w.target(),
    hidden = some.filter((o) => !o.visible),
    culled = some.map((o) => o.frustumCulled),
    old = gl.getRenderTarget(),
    view = t.viewport.clone(),
    test = t.scissorTest,
    sky = scene.background;
  scene.background = null;
  for (const o of [...some, ...lights]) o.layers.enable(SLOT);
  for (const o of some) {
    o.frustumCulled = false;
    o.visible = true;
  }
  t.viewport.set(0, 0, 4, 4);
  t.scissor.set(0, 0, 4, 4);
  t.scissorTest = true;
  gl.setRenderTarget(t);
  among(scene, [...lights, ...some], () => gl.render(scene, eye));
  t.viewport.copy(view);
  t.scissor.copy(view);
  t.scissorTest = test;
  gl.setRenderTarget(old);
  some.forEach((o, i) => (o.frustumCulled = culled[i]));
  for (const o of [...some, ...lights]) o.layers.disable(SLOT);
  for (const o of hidden) o.visible = false;
  scene.background = sky;
}
