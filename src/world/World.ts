import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CONFIG, type QualitySettings } from '../config';
import { Assets, findMesh, meshesOf } from '../core/Assets';
import { reflections } from '../core/Reflections';
import { clamp, damp, dampAngle, lerp, rng, smooth, TAU } from '../core/util';
import { postureOf } from '../cat/Bearing';
import { CatModel } from '../cat/CatModel';
import type { CoatName } from '../cat/Coats';
import { readLand, type Land } from './baked';
import { GlowField } from './Glow';
import { ensureColor, partPatch, WorldMaterials, WU, worldPatch, type Power } from './Materials';
import { Lead } from './Lead';
import { landHeight, Outland, PINES, skirtOf } from './Outland';
import { Nav, Physics } from './Physics';
import { Radio } from './Radio';
import { samples } from './samples';
import { Scenery, SHADE, type Plan, type Tree } from './Scenery';
import { measure, Solids, type Part } from './Solids';
import { FAR_SHORE, lakeD, lanes, onBridge, pathDist, POND, polyDist, spline, Terrain, toll, TRAIL, waterD, type P2 } from './Terrain';
import { Flames, Footprints, Meteors, Particles, Sky, Smoke, Snowfall } from './Effects';
import { LOAD_Y, rails, rollEngine, ROUND, wagon, wagonMaterial, WHEEL } from './Wagon';
import { patch, inject, twins } from '../core/patch';
import { without, withoutPiece } from './cut';
import { crate, gable, lamb, lights, mailbox, mound, needles, nudge, sprig, trout } from './Props';
import { cutGround } from './Tiles';
import type { Gate, Room } from './View';

const W = CONFIG.world,
  G = W.ground,
  UP = new THREE.Vector3(0, 1, 0);
const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
/** Ways past something that stands where a rabbit or the snowman wants to hop. */
export const DODGE = [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3];
/** Share of its way a door opens per frame while somebody still has to step aside. */
const EASY = 0.01;
export interface Xf {
  x: number;
  z: number;
  y?: number;
  ry?: number;
  s?: number;
}
export interface StarSpot {
  id: string;
  name: string;
  p: THREE.Vector3;
}
export type Surface = 'snow' | 'stone' | 'wood' | 'ice' | 'earth';
/** A door that never opens: the middle of its leaf, the way it faces, and how far in front of it a visitor still counts. */
export interface ClosedDoor {
  id: string;
  p: THREE.Vector3;
  ry: number;
  reach: number;
  /** How far in front of it its doorstep is too high to be climbed from the side, and how far to the side that begins. */
  side: P2;
}
/**
 * Doors in the space of their model as built in tools/blender/world.py (the cabin was measured): place on the ground plan, turn,
 * and the doorsteps in front of them as [from, to, height, half width].
 */
const DOORS: Record<string, { at: P2; turn: number; steps: [number, number, number, number][] }> = {
  houseA: { at: [3.0, 0.79], turn: Math.PI / 2, steps: [[0, 0.82, 0.36, 0.8], [0.4, 1.2, 0.18, 0.9]] }, // prettier-ignore
  houseB: { at: [0, 2.7], turn: 0, steps: [[0, 0.82, 0.36, 0.85], [0.4, 1.2, 0.18, 0.95]] }, // prettier-ignore
  houseC: { at: [-3.3, 0.7], turn: -Math.PI / 2, steps: [[0, 0.82, 0.36, 0.8], [0.4, 1.2, 0.18, 0.9]] }, // prettier-ignore
  cabin: { at: [0.6, 0.64], turn: 0, steps: [[0, 1.02, 0.48, 0.62], [0.9, 1.45, 0.26, 0.62]] }, // prettier-ignore
};
/** What stands in front of the houses, in the space of their models: two planted tubs and a crate below the window. */
const YARD: Record<string, { tubs: P2[]; crate?: P2 }> = {
  houseA: { tubs: [[-2.65, 3.75], [2.65, 3.77]], crate: [1.02, 3.72] }, // prettier-ignore
  houseB: { tubs: [[-2.1, 3.15], [2.1, 3.17]] }, // prettier-ignore
  houseC: { tubs: [[-2.95, 3.35], [2.95, 3.37]], crate: [1.03, 3.32] }, // prettier-ignore
};
export const HOUSES: { m: string; x: number; z: number; ry: number; s: number; g: string; lit?: P2 }[] = [
  { m: 'houseA', x: -10.6, z: -49, ry: 0.42, s: 1, g: 'h1' },
  { m: 'houseB', x: -4.4, z: -58.5, ry: 0.22, s: 1, g: 'h2' },
  { m: 'houseB', x: 15.6, z: -64.5, ry: -0.35, s: 1, g: 'h3' },
  { m: 'houseC', x: 23.6, z: -28, ry: -1.95, s: 1, g: 'h4' },
  { m: 'houseA', x: 29.6, z: -13.4, ry: -2.75, s: 1, g: 'h5' },
  { m: 'houseB', x: 41.8, z: -26.6, ry: -1.75, s: 1.05, g: 'h6' },
  { m: 'houseC', x: -14.4, z: -26.4, ry: 2.65, s: 0.96, g: 'h7' },
  { m: 'houseA', x: 44.4, z: -36.6, ry: -1.35, s: 0.94, g: 'h8' },
];

const LAMPS: P2[] = [
  [13.9, -6],
  [15.2, -13.6],
  [9.9, -23.2],
  [-3.6, -36.6],
  [18.9, -36.6],
  [2.4, -48.4],
  [6.6, -54],
  [4.1, -64.6],
  [-13, -40.4],
  [-22.2, -44.2],
  [31.0, -42.8],
  [38.9, -33.6],
  [27.3, -21.6],
  [20.6, -53.2],
  [-34.4, -61.4],
  [12.0, -79.4],
  [7.6, 4.7],
];

const tmpN = new THREE.Vector3();
/** Tells the space below the ceiling of a gabled house (half width, half depth, height of the walls, rise of the roof) at a place. */
const underRoof =
  (x: number, z: number, w: number, d: number, high: number, rise: number, floor = 0) =>
  (p: THREE.Vector3): boolean => {
    const a = Math.abs(p.x - x);
    return a < w - 0.1 && Math.abs(p.z - z) < d - 0.15 && p.y > floor + 1.6 && p.y < floor + high + rise * (1 - a / w) + 0.05;
  };

/** The painted world. `build` streams it in while the visitor is still in the museum. */
export class World {
  readonly scene = new THREE.Scene();
  readonly glow = new GlowField();
  readonly mats: WorldMaterials;
  terrain!: Terrain;
  private outland?: Outland;
  physics!: Physics;
  /** Everything that moves by itself and must not be walked through. */
  solids!: Solids;
  /** The cat the player leads (cat/CatController); `bulk` is the radius of the snowball it rolls in. */
  hero?: { pos: THREE.Vector3; yaw: number; bulk: number };
  /** Balls for everybody who can get in the way of the train or of a door: two for a cat, one for a rabbit or the snowman. */
  private crowd = Array.from({ length: 16 }, () => ({ x: 0, y: -99, z: 0, r: 0 }));
  private deerHead!: Part;
  nav!: Nav;
  readonly sky = new Sky();
  snow!: Snowfall;
  readonly fx = new Particles(1000);
  readonly prints = new Footprints();
  readonly meteors = new Meteors();
  readonly flames = new Flames();
  readonly lead = new Lead();
  readonly moon = new THREE.DirectionalLight(0x9db9ff, 1.55);
  readonly hemi = new THREE.HemisphereLight(0x7079b4, 0x574f74, 0.74);
  spot?: THREE.SpotLight;
  time = 0;
  readonly power = new Map<string, Power>();
  readonly order: string[] = ['home', 'h7', 'h1', 'plaza', 'tree', 'h2', 'church', 'h3', 'h4', 'h5', 'h6', 'h8', 'cabin'];
  readonly stars: StarSpot[] = [];
  readonly starMeshes = new Map<string, THREE.Object3D>();
  // moving pieces the gameplay layer drives
  homeDoor!: THREE.Object3D;
  /** The door of the house opens away from whoever comes: 1 to the outside, -1 into the room. */
  private doorSide = 1;
  churchDoors: THREE.Object3D[] = [];

  bell!: THREE.Object3D;
  bellSwing = 0;
  bellVel = 0;
  oranges: THREE.Object3D[] = [];
  snowman!: THREE.Object3D;
  deer!: {
    root: THREE.Object3D;
    neck: THREE.Object3D;
    head: THREE.Object3D;
    neckQ: THREE.Quaternion;
    headQ: THREE.Quaternion;
    bow: number;
  };
  rabbits: { o: THREE.Object3D; home: P2; t: number; from: P2; to: P2; hop: number }[] = [];
  gift!: { box: THREE.Object3D; lid: THREE.Object3D; open: number };
  loco!: THREE.Group;
  /** `nose`, `tail`: how far the train reaches before and behind the middle of the engine; `rest`: the breath it takes before it sets off again. */
  private train = { a: 0, v: 0, nose: 1.2, tail: 6.3, rest: 0 };
  /** How far the wheels of the cars have turned, in radians. */
  private trainRoll = { value: 0 };
  trainHeld = false;
  hiddenCats: { m: CatModel; home: THREE.Vector3; ry: number }[] = [];
  /** Metres up to which they are drawn; the ending flies away from them and needs more. */
  catsTo = 24;
  readonly closedDoors: ClosedDoor[] = [];
  /** Circles [x, z, radius] in which no tree may grow. */
  private taken: [number, number, number][] = [];
  /** Trunks with the reach of their lower branches. */
  readonly pines: { x: number; z: number; r: number }[] = [];
  /** The little firs, and how far from their middle a paw may still be on them. */
  private firs: { x: number; z: number; r: number }[] = [];
  /** The way down for somebody who has leapt onto a little fir: its tip is nothing to stand on. */
  offFir(p: THREE.Vector3): { x: number; z: number } | undefined {
    for (const f of this.firs) {
      const x = p.x - f.x,
        z = p.z - f.z,
        d = Math.hypot(x, z);
      if (d < f.r && p.y > this.floorAt(p.x, p.z) + 0.1) return d > 0.01 ? { x: x / d, z: z / d } : { x: 1, z: 0 };
    }
    return undefined;
  }
  fish!: THREE.Object3D;
  private school: { o: THREE.Object3D; r: number; a: number; s: number; cx: number; cz: number }[] = [];
  easel!: { mesh: THREE.Mesh; u: { uMelt: { value: number } } };
  fireflies!: { u: { uAmt: { value: number }; uLead: { value: number } } };
  shafts!: { u: { uAmt: { value: number } }; group: THREE.Group };
  lake!: THREE.Mesh;
  private lakeU = { tRefl: { value: null as THREE.Texture | null }, uReflOn: { value: 0 }, uReflM: { value: new THREE.Matrix4() } };
  nookOnly: THREE.Object3D[] = [];
  readonly nook = new THREE.Group();
  radio!: Radio;
  private reflect?: { rt: THREE.WebGLRenderTarget; cam: THREE.PerspectiveCamera };
  /** What of all this is drawn, and how finely. */
  readonly scenery: Scenery;
  private woods: Tree[] = [];
  private pineLow!: Plan['low'];
  private powers = new WeakMap<THREE.Object3D, Power>();
  ready = false;
  doorOpen = 0;
  churchOpen = 0;

  constructor(
    private assets: Assets,
    private gl: THREE.WebGLRenderer,
    public q: QualitySettings,
  ) {
    this.mats = new WorldMaterials(assets, this.glow);
    this.scenery = new Scenery(this.gates(), q);
    this.scene.add(
      this.sky.mesh,
      this.hemi,
      this.moon,
      this.moon.target,
      this.fx.points,
      this.prints.mesh,
      this.meteors.mesh,
      this.flames.group,
      this.lead.arrows,
      this.lead.shaft,
      this.nook,
    );
    this.scene.fog = new THREE.FogExp2(0x1a1c44, 0.001);
    const s = this.moon.shadow;
    this.moon.castShadow = true;
    s.mapSize.set(q.shadows, q.shadows);
    s.camera.near = 1;
    s.camera.far = 90;
    s.bias = -0.0006;
    s.normalBias = 0.035;
    s.radius = 3;
    s.camera.layers.enable(SHADE);
    this.setShadowSpan(20);
  }
  setShadowSpan(r: number): void {
    const c = this.moon.shadow.camera;
    if (c.right === r) return;
    c.left = c.bottom = -r;
    c.right = c.top = r;
    c.updateProjectionMatrix();
  }
  private pw(g: string): Power {
    let p = this.power.get(g);
    if (!p) {
      p = { value: 1 };
      this.power.set(g, p);
    }
    return p;
  }
  /** 0..1 light level of one building or area; keeps emissive glass and the light it throws in step. */
  setPower(g: string, v: number): void {
    this.pw(g).value = v;
    this.glow.set(g, v);
    if (g === 'home') this.flames.u.uPow.value = 1;
  }
  setAllPower(v: number): void {
    for (const g of this.order) this.setPower(g, v);
    this.setPower('lamps', v);
  }

  private async node(file: string, name: string): Promise<THREE.Object3D> {
    const g = await this.assets.model(file);
    await this.rest();
    return findMesh(g.scene, name);
  }
  private take(src: THREE.Object3D, x: Xf, power?: Power, shadow = true): THREE.Object3D {
    const g = new THREE.Group(),
      c = src.clone(true);
    c.updateMatrixWorld(true);
    g.add(c);
    this.mats.dress(g, power);
    g.position.set(x.x, x.y ?? this.terrain.height(x.x, x.z), x.z);
    g.rotation.y = x.ry ?? 0;
    g.scale.setScalar(x.s ?? 1);
    if (!shadow) for (const m of meshesOf(g)) m.castShadow = false;
    if (power) this.powers.set(g, power);
    this.scene.add(g);
    return g;
  }
  private instance(
    src: THREE.Object3D,
    list: Xf[],
    o: {
      shadow?: boolean;
      tilt?: number;
      lies?: boolean;
      mat?: (n: string) => THREE.Material;
      power?: Power;
      plant?: boolean;
      melts?: boolean;
    } = {},
  ): void {
    const q = new THREE.Quaternion(),
      r = rng(list.length * 7 + 3),
      made = new Map<string, THREE.Material>();
    const xs = list.map((l) => {
      q.setFromEuler(new THREE.Euler(o.tilt ? (r() - 0.5) * o.tilt : 0, l.ry ?? 0, o.tilt ? (r() - 0.5) * o.tilt : 0));
      if (o.lies) q.premultiply(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), this.terrain.normal(l.x, l.z)));
      const s = l.s ?? 1;
      return new THREE.Matrix4().compose(V(l.x, l.y ?? this.terrain.height(l.x, l.z), l.z), q.clone(), V(s, s, s));
    });
    const material = (c: THREE.Mesh): THREE.Material => {
      const n = (c.material as THREE.Material).name;
      let m = made.get(n);
      if (!m) made.set(n, (m = o.mat?.(n) ?? this.mats.get(n, o.power)));
      return m;
    };
    this.scenery.many(src, xs, { material, shadow: o.shadow, plant: o.plant, melts: o.melts, power: o.power });
  }
  /** Openings through which one looks from a room into the open and back. */
  private gates(): Gate[] {
    const C = W.church;
    return [
      { room: 'home', c: V(0, 1.86, 0), u: V(1.25, 0, 0), v: V(0, 0.95, 0), door: false, open: () => true },
      { room: 'home', c: V(4.6, 1.15, 2.3), u: V(0, 0, 0.9), v: V(0, 1.25, 0), door: true, open: () => this.doorOpen > 0.005 },
      {
        room: 'church',
        c: V(C.x, C.y + 1.4, C.z + 4.56),
        u: V(1.1, 0, 0),
        v: V(0, 1.5, 0),
        door: true,
        open: () => this.churchOpen > 0.005,
      },
    ];
  }
  /** The snow in squares, each as fine as it has to be. The whole mesh stays as the floor of the physics. */
  private ground(): void {
    const T = this.terrain,
      g = T.mesh.geometry;
    const tiles = cutGround(g.getAttribute('position').array, g.index!.array, T.nx, T.nz, 48);
    this.scene.add(...this.scenery.ground(g, T.mesh.material as THREE.Material, tiles));
  }
  /** Which things move, which belong to a room, and where the walls run. */
  private plan(): Plan {
    const C = W.church,
      shells: Plan['shells'] = new Map();
    for (const o of this.scene.children)
      if (o.name === 'homeShell')
        shells.set(o, {
          room: 'home',
          side: (x, y, z, m) => {
            const a = Math.abs(x);
            if (m === 'window' || (a > 4.3 && a < 4.9 && z > 1.3 && z < 3.3 && x > 0 && y < 2.6)) return 'both';
            if (a < 2.7 && z > -1.4 && z < 0.3) return m === 'snow' && y > 3.3 ? 'out' : 'both';
            return m !== 'snow' && z > 0.02 && z < 7.94 && a < 4.6 && y < 3.36 + 2.5 * (1 - a / 4.6) ? 'in' : 'out';
          },
        });
      else if (o.name === 'churchShell')
        shells.set(o, {
          room: 'church',
          side: (x, y, z, m) => {
            const a = Math.abs(x - C.x),
              b = z - C.z;
            if (m === 'stained' || (a < 1.4 && b > 4.25 && b < 4.95 && y < C.y + 3.2)) return 'both';
            return m !== 'snow' && a < 3.47 && Math.abs(b) < 4.62 && y < C.y + 3.56 + 2.9 * (1 - a / 3.5) ? 'in' : 'out';
          },
        });
    const leave = new Set<THREE.Object3D>([this.terrain.mesh, ...this.hiddenCats.map((h) => h.m.root)]);
    for (const o of this.scene.children) if (o.name === 'outland' || o.name === 'ground') leave.add(o);
    this.scenery.air(this.sky.mesh, this.snow.points, this.meteors.mesh);
    return {
      scene: this.scene,
      live: this.moving(),
      doors: new Set([this.homeDoor, ...this.churchDoors]),
      leave,
      sets: [this.nook, this.loco],
      shells,
      roomOf: (x, y, z): Room | undefined =>
        Math.abs(x) < 4.45 && z > 0.1 && z < 7.9 && y > -0.3 && y < 5
          ? 'home'
          : Math.abs(x - C.x) < 3.3 && Math.abs(z - C.z) < 4.4 && y > C.y - 0.3 && y < C.y + 5
            ? 'church'
            : undefined,
      power: this.powers,
      low: this.pineLow,
      rest: this.rest,
    };
  }
  /** Awaited between the pieces of work. The app puts its pace here, so that the hall stays fluid while the village is built. */
  rest = (_big?: boolean): Promise<void> => new Promise((r) => setTimeout(r, 0));
  private yieldFrame = (): Promise<void> => this.rest();
  /** Called whenever another part of the village stands: the graphics card gets to know it while the next part is built. */
  meet = async (_part?: THREE.Object3D): Promise<void> => {};

  /** Hears how much of the building is done, as a share of the time it takes. */
  told = (_share: number): void => {};

  async build(): Promise<void> {
    const step = async (p: number): Promise<void> => {
      this.told(p);
      performance.mark(`xmas:world ${p}`);
      // what the engine has to sort in grows with every part; all at once at the end it would hold up the page
      this.physics.commit();
      await this.yieldFrame();
      await this.meet();
    };
    let land: Land;
    [this.physics, land] = await Promise.all([
      Physics.create(),
      this.assets.binary('land.bin').then(readLand),
      this.mats.loadAll(),
      this.environment(),
    ]);
    this.solids = new Solids(this.physics);
    // all lights and reflections come first: every program is made for exactly this set
    if (this.q.spot) {
      const s = new THREE.SpotLight(0xffb060, 0, 11, 0.95, 0.75, 1.4);
      s.castShadow = true;
      s.shadow.mapSize.set(512, 512);
      s.shadow.bias = -0.002;
      s.shadow.normalBias = 0.03;
      s.shadow.camera.near = 0.3;
      s.shadow.camera.layers.enable(SHADE);
      this.spot = s;
      this.scene.add(s, s.target);
    }
    await step(0.08);
    await this.meet(samples(this.mats));
    await this.rest(true);
    this.terrain = new Terrain(this.mats, landHeight, skirtOf(this.q), land.heights);
    await this.rest(true);
    this.ground();
    await this.rest(true);
    {
      const g = this.terrain.mesh.geometry;
      this.physics.terrain(g.getAttribute('position').array as Float32Array, g.index!.array as Uint32Array);
    }
    await step(0.31);
    await this.home();
    await step(0.38);
    await this.village();
    await step(0.49);
    await this.plaza();
    await step(0.54);
    await this.church();
    await step(0.58);
    await this.lakeside();
    await step(0.6);
    await this.forest();
    await step(0.63);
    await this.secret();
    await this.starSpots();
    await step(0.65);
    await this.backdrop(land);
    this.embody();
    this.flames.build();
    this.snow = new Snowfall(this.q.snow);
    this.scene.add(this.snow.points);
    this.physics.commit();
    await this.yieldFrame();
    // the grid is filled later, see finish(); until then it looks at a place when it is asked about it
    this.nav = new Nav(this.physics, (x, z) => this.terrain.height(x, z), lanes(), toll);
    // no further than between the posts: a way that led through one of them left the cat standing before it
    this.nav.setFree(4.9, 2.25, 0.5, true);
    this.nav.setFree(-2.25, 6.75, 0, false); // between armchair, side table and shelf: room to stand, but nobody gets in
    // the upper doorstep is too high to be climbed from the side
    for (const {
      p,
      ry,
      side: [far, half],
    } of this.closedDoors)
      for (const s of [-half, half])
        for (let k = 0; k <= far; k += 0.1)
          this.nav.setFree(p.x + k * Math.sin(ry) + s * Math.cos(ry), p.z + k * Math.cos(ry) - s * Math.sin(ry), 0, false);
    // seen from above the bridge and the ice below it are one: along its railings no way leads from one to the other, not even aslant
    const { x, z, ry } = W.bridge;
    for (const s of [-1.45, -1.2, -1, 1, 1.2, 1.45])
      for (let k = -4; k <= 4; k += 0.2)
        this.nav.setFree(x + k * Math.cos(ry) + s * Math.sin(ry), z - k * Math.sin(ry) + s * Math.cos(ry), 0, false);
    await step(0.7);
    await this.scenery.settle(this.plan());
    twins(this.scene, () => new THREE.Material());
    this.setQuality(this.q);
    this.freeze();
    this.glow.update(this.gl, 0, true);
    await step(1);
    this.ready = true;
  }
  /** What nobody misses at first. Runs in the background once the painting can open. */
  async finish(rest: () => Promise<void>): Promise<void> {
    await this.nav.fill(rest);
  }
  setQuality(q: QualitySettings): void {
    this.q = q;
    for (const c of this.hiddenCats) c.m.setShells(q.shells);
    const s = this.moon.shadow;
    if (s.mapSize.x !== q.shadows) {
      s.mapSize.set(q.shadows, q.shadows);
      this.tick = 1; // the renderer resizes the map; the very next frame has to fill it, or one picture would lack its shadows
    }
    // a lamp that is not wanted stays in the set, dark: removing it would recompile every material
    if (this.spot && !q.spot) this.spot.intensity = 0;
    if (this.reflect?.rt.width !== q.reflect) {
      this.reflect?.rt.dispose();
      this.reflect = undefined;
      this.lakeU.uReflOn.value = 0;
      if (q.reflect)
        this.reflect = {
          rt: new THREE.WebGLRenderTarget(q.reflect, Math.round(q.reflect * 0.6), { type: THREE.HalfFloatType }),
          cam: new THREE.PerspectiveCamera(),
        };
    }
    if (this.snow) this.snow.points.geometry.setDrawRange(0, q.snow);
    this.outland?.setQuality(q);
    this.scenery.setQuality(q);
  }
  /** One photograph of the lit village (src/dev/bakeenv.ts) feeds metal, ice, eyes and glass. */
  private async environment(): Promise<void> {
    const atlas = await this.assets.texture('env_village', { srgb: true, flipY: false });
    this.scene.environment = reflections(this.gl, atlas, 'village');
    this.scene.environmentIntensity = 0.75;
  }

  /* ---------------------------------------------------------------- the cat's home */
  private async home(): Promise<void> {
    const P = this.physics,
      p = this.pw('home'),
      src = await this.node('home', 'home');
    // the garland on the mantelpiece lay inside the beam: up onto it, and no longer sagging into it
    src.updateMatrixWorld(true);
    for (const m of meshesOf(src))
      if (/^(wreath|bulb)(\.|$)/.test((m.material as THREE.Material).name))
        nudge(m, (v) => {
          if (v.x > -3.98 && v.x < -3.4 && v.y > 1.3 && v.y < 1.85 && v.z > 2.75 && v.z < 5.25) {
            const t = clamp(Math.abs(v.z - 4) / 1.1);
            v.y += 0.06 + 0.28 * t * (1 - t);
          }
        });
    this.scenery.many(sprig(), needles([V(-3.69, 1.625, 2.92), V(-3.69, 1.61, 4), V(-3.69, 1.625, 5.08)], 0.025, 40, 0.9, 9), {
      material: () => this.mats.get('sprigN'),
      shadow: false,
    });
    const h = this.take(src, { x: 0, z: 0, y: 0 }, p);
    h.name = 'homeShell';
    const w = 4.6,
      d = 8;
    for (const m of meshesOf(h)) {
      // cold glass on the inner side of the small windows, braided wool on the floor, and no roof snow hanging from the ceiling
      if (m.material === this.mats.get('frost')) m.material = this.mats.get('pane');
      if (m.material === this.mats.get('cream')) m.material = this.mats.get('rugring');
      if (m.material === this.mats.get('snow')) m.geometry = without(m.geometry, underRoof(0, d / 2, w, d / 2, 3.3, 2.5), m.matrixWorld);
    }
    const door = new THREE.Group(),
      dm = (await this.node('home', 'homeDoor')).clone(true);
    // the leaf was built four centimetres too small and hung above the step: light came in all round it
    door.scale.set(1.027, 1.038, 1);
    door.add(dm);
    this.mats.dress(door, p);
    door.position.set(w + 0.02, -0.045, 1.55);
    door.rotation.y = -Math.PI / 2;
    this.scene.add(door);
    this.homeDoor = door;

    P.box(0, -0.35, d / 2, w + 0.2, 0.35, d / 2 + 0.2, 0, 0, 0, true);
    P.box(0, 1.7, -0.02, w + 0.15, 1.9, 0.12);
    P.box(0, 1.7, d + 0.02, w + 0.15, 1.9, 0.12);
    P.box(-w, 1.7, d / 2, 0.14, 1.9, d / 2);
    P.box(w, 1.7, 0.78, 0.14, 1.9, 0.78);
    P.box(w, 1.7, (3.05 + d) / 2, 0.14, 1.9, (d - 3.05) / 2);
    P.box(w, 2.9, 2.3, 0.14, 0.62, 0.8);
    P.box(w + 0.65, -0.13, 2.3, 0.55, 0.08, 1.0, 0, 0, 0, true);
    const an = Math.atan2(2.5, w);
    for (const s of [-1, 1]) P.box((s * w) / 2, 3.3 + 1.35, d / 2, 2.75, 0.12, d / 2 + 0.4, 0, 0, -s * an);
    P.box(0, 1.035, 0.56, 1.75, 0.065, 0.46, 0, 0, 0, true);
    for (const s of [-1, 1]) P.box(s * 1.45, 0.5, 0.36, 0.08, 0.45, 0.32);
    P.box(-w + 0.45, 0.75, 4 - 0.8, 0.42, 0.8, 0.24);
    P.box(-w + 0.45, 0.75, 4.8, 0.42, 0.8, 0.24);
    P.box(-w + 0.4, 1.9, 4, 0.5, 0.65, 1.1);
    P.box(-w + 0.25, 0.6, 4, 0.2, 0.6, 0.6);
    P.box(-1.6, 1.2, d - 0.32, 1.26, 1.2, 0.24);
    P.box(3.6, 0.31, 7.4, 0.48, 0.32, 0.33);
    P.cyl(-2.9, 0, 6.35, 0.4, 0.64);
    const chair = (await this.assets.model('armchair')).scene.clone(true);
    this.mats.generated(chair, { rough: 0.85 });
    chair.position.set(-1.75, 0, 5.75);
    chair.rotation.y = -2.55;
    chair.scale.setScalar(1.0);
    this.scene.add(chair);
    // seat, back, arm and the arm under the blanket, so that a cat can really stand and sit in it
    for (const [x, y, z, hx, hz] of [
      [-0.03, 0.325, 0.1, 0.42, 0.45],
      [0, 0.75, -0.54, 0.7, 0.19],
      [0.55, 0.465, 0.08, 0.14, 0.44],
      [-0.5, 0.475, 0.08, 0.2, 0.44],
    ])
      P.box(-1.75 + x * Math.cos(-2.55) + z * Math.sin(-2.55), y, 5.75 - x * Math.sin(-2.55) + z * Math.cos(-2.55), hx, y, hz, -2.55);
    // the wireless on the side table, turned to the hearth
    this.radio = new Radio(this.mats, this.pw('radio'), (v) => this.setPower('radio', v), V(-2.92, 0.649, 6.38), 2.62);
    this.scene.add(this.radio.group);
    this.glow.add(-2.7, 0.8, 6.0, 0.9, 0xffb25a, 0.5, 'radio');
    P.box(-2.92, 0.82, 6.38, 0.18, 0.18, 0.1, 2.62);
    // window sill still life, solved from references/interior.png
    const N = async (n: string, x: number, y: number, z: number, ry: number, s: number): Promise<THREE.Object3D> => {
        const o = this.take(await this.node('nook', n), { x, z, y, ry, s }, p);
        this.nook.add(o);
        return o;
      },
      S = 1.1;
    await N('cushion', -0.46, S, 0.62, 0.06, 1.0);
    this.oranges = [await N('orange', 0.135, S, 0.8, 0.5, 0.47), await N('orange', 0.262, S, 0.815, 2.2, 0.47)];
    await N('candle', 0.365, S, 0.585, 0.15, 0.7);
    await N('mug', 0.675, S, 0.74, -0.12, 0.86);
    this.flames.add(0.366, S + 0.245, 0.586, 0.125, 0, 0.12);
    const bow = await N('bow', 0, 2.52, 0.375, 0, 0.62);
    // short streamers: behind them stand the spire and the cross of the church
    bow.updateMatrixWorld(true);
    for (const m of meshesOf(bow)) {
      m.geometry = m.geometry.clone();
      nudge(m, (v) => {
        if (v.y < 2.44) v.y = 2.44 - (2.44 - v.y) * 0.5;
      });
    }
    bow.rotation.x = 0.05;
    await this.nookGarland();
    const firs: THREE.Matrix4[] = [];
    // potted firs on both sides of the window sill, off the way to the door: a lens that comes close would thin out their branches
    for (const [x, z, s] of [
      [-2, 0.86, 1.0],
      [2, 0.86, 1.06],
    ] as const) {
      const t = this.take(await this.node('trees', 'miniTree'), { x, z, y: 0.62, s: 0.95 * s, ry: x * 3 });
      // a thrown pot with a lip, dark earth inside
      const turned = [[0, -0.12], [0.15, -0.12], [0.157, -0.113], [0.186, 0.066], [0.204, 0.072], [0.211, 0.082], [0.211, 0.114], [0.204, 0.122], [0.19, 0.122], [0.184, 0.1], [0.184, 0.092], [0, 0.092]], // prettier-ignore
        pot = new THREE.Mesh(
          new THREE.LatheGeometry(
            turned.map(([a, b]) => new THREE.Vector2(a, b)),
            32,
          ),
          this.mats.get('red'),
        ),
        tone = new Float32Array(pot.geometry.getAttribute('position').count * 3);
      for (let i = 0; i < tone.length; i += 3) tone.set((i / 3) % turned.length > 9 ? [0.16, 1.6, 0.9] : [1, 1, 1], i);
      pot.geometry.setAttribute('color', new THREE.BufferAttribute(tone, 3));
      pot.position.set(x, 0.52, z);
      pot.castShadow = pot.receiveShadow = true;
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.22, 0.4, 24), this.mats.get('bark')),
        grain = st.geometry.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < grain.count; i++) grain.setXY(i, grain.getY(i) * 0.4, grain.getX(i) * 1.3); // in metres, fibres upright
      st.geometry.setAttribute(
        'color',
        new THREE.Float32BufferAttribute(new Float32Array(st.geometry.getAttribute('position').count * 3).fill(1), 3),
      );
      st.position.set(x, 0.2, z);
      st.castShadow = true;
      this.scene.add(pot, st);
      P.cyl(x, 0, z, 0.22, 1.2);
      void t;
      firs.push(new THREE.Matrix4().makeScale(s, 1, s).setPosition(x, 0, z));
    }
    // their lights hang on the branches: when these draw back before the lens, the lights go with them
    const lit = this.mats.get('bulb', p) as THREE.MeshBasicMaterial;
    partPatch(lit);
    const strung = new THREE.InstancedMesh(
      lights(
        [...Array(16)].map((_, i) => {
          const a = i * 2.4,
            k = i / 16;
          return V(Math.cos(a) * 0.27 * (1 - k), 0.76 + k * 0.72, Math.sin(a) * 0.27 * (1 - k));
        }),
        0.011,
      ),
      lit,
      firs.length,
    );
    firs.forEach((m, i) => strung.setMatrixAt(i, m));
    strung.frustumCulled = false;
    this.nook.add(strung);
    // presents and books by the hearth
    const gifts = ['giftR', 'giftG', 'giftC'];
    for (const [i, x, z, s, ry] of [
      [0, -3.5, 1.1, 0.8, 0.3],
      [1, -2.9, 0.75, 0.62, 1.1],
      [2, -3.85, 1.75, 0.55, -0.4],
      [1, -3.6, 1.12, 0.5, 0.9],
    ] as const) {
      const g = { x, z, y: i === 1 && s === 0.5 ? 0.46 : 0, s, ry };
      this.take(await this.node('props', gifts[i]), g);
      this.wrapped(g);
    }
    // behind them, and behind the potted firs, a cat that had leapt over would have been caught
    P.nook(-3.7, 0.1, -1.53, 0.64, 0, 3.2);
    P.nook(-4.46, 0.1, -3.7, 1.7, 0, 3.2);
    P.nook(1.53, 0.1, 2, 0.64, 0, 3.2);
    this.glow.add(-3.9, 0.7, 4, 5.4, 0xff7a2a, 2.3, 'home', 0.16);
    this.glow.add(0.37, 1.45, 0.6, 1.9, 0xffa550, 1.7, 'home', 0.1);
    this.glow.add(0, 1.5, 1.7, 4.2, 0xffc08a, 0.62, 'home');
    this.glow.add(1.5, 2.2, 5.6, 5.4, 0xffb878, 1.5, 'home');
    this.glow.add(3.3, 1.9, 2.7, 3.6, 0xffc08a, 1.3, 'home');
    this.glow.add(-1.2, 2.0, 5.4, 4.2, 0xffb070, 1.1, 'home');
    this.glow.add(5.7, 2.2, 1.4, 5.0, 0xffb060, 1.5, 'home');
    this.glow.add(0, 1.4, 10.4, 5, 0xffa850, 0.7, 'home');
    this.glow.add(6.2, 1.3, 5.6, 3.6, 0xffa850, 0.9, 'home');
    this.flames.add(-w + 0.42, 0.13, 4, 0.92, 1, 0.95);
    this.flames.add(-w + 0.5, 0.12, 3.75, 0.6, 1, 0.5);
    this.flames.add(-w + 0.48, 0.12, 4.28, 0.55, 1, 0.5);
    this.flames.add(-w + 0.5, 1.79, 3.15, 0.13, 0, 0.1);
    this.flames.add(-w + 0.5, 1.73, 3.32, 0.12, 0, 0.1);
  }
  /** Garland, berries and bulbs follow the arch exactly; the string below the sill repeats the card. */
  private async nookGarland(): Promise<void> {
    const r = rng(31),
      at = (t: number): [number, number, number] => {
        const a = lerp(Math.PI * 1.02, -Math.PI * 0.02, t);
        return [Math.cos(a) * 1.24, 1.7 + Math.max(-0.08, Math.sin(a)) * 0.86, a];
      };
    const sp: { x: number; y: number; z: number; e: THREE.Euler; s: number }[] = [];
    for (let i = 0; i < 118; i++) {
      const t = (i + r() * 0.7) / 118,
        [x, y, a] = at(t),
        dir = r() < 0.5 ? 1 : -1;
      sp.push({
        x: x + (r() - 0.5) * 0.07,
        y: y + (r() - 0.5) * 0.07,
        z: 0.255 + r() * 0.07,
        e: new THREE.Euler((r() - 0.5) * 1.6, (r() - 0.5) * 0.9, a + (dir * Math.PI) / 2 + (r() - 0.5) * 1.7),
        s: 0.78 + r() * 0.5,
      });
    }
    const place = async (n: string, l: typeof sp, mat?: string): Promise<void> => {
      const src = await this.node('nook', n);
      src.updateMatrixWorld(true);
      for (const c of meshesOf(src)) {
        ensureColor(c.geometry);
        const im = new THREE.InstancedMesh(c.geometry, this.mats.get(mat ?? (c.material as THREE.Material).name), l.length),
          m = new THREE.Matrix4(),
          loc = new THREE.Matrix4().copy(c.matrixWorld);
        l.forEach((q, i) =>
          im.setMatrixAt(i, m.compose(V(q.x, q.y, q.z), new THREE.Quaternion().setFromEuler(q.e), V(q.s, q.s, q.s)).multiply(loc)),
        );
        im.castShadow = true;
        im.receiveShadow = true;
        im.frustumCulled = false;
        this.nook.add(im);
      }
    };
    await place('sprig', sp, 'sprigN');
    const berries: typeof sp = [],
      cones: typeof sp = [],
      holly: typeof sp = [];
    for (const t of [0.05, 0.225, 0.775, 0.95]) {
      const [x, y] = at(t);
      for (const [dx, dy] of [
        [0, 0.035],
        [-0.036, -0.02],
        [0.036, -0.022],
      ])
        berries.push({ x: x + dx, y: y + dy, z: 0.36, e: new THREE.Euler(), s: 1 });
    }
    for (const t of [0.135, 0.865]) {
      const [x, y, a] = at(t);
      cones.push({ x, y, z: 0.36, e: new THREE.Euler(0.4, 0, a), s: 0.95 });
      for (const k of [-1, 1]) holly.push({ x: x + k * 0.06, y: y + 0.03, z: 0.34, e: new THREE.Euler(0.2, k * 0.4, -k * 1.1), s: 0.75 });
    }
    await place('berry', berries);
    await place('pinecone', cones);
    await place('holly', holly);
    this.bulbs(
      [0.1, 0.17, 0.3, 0.385, 0.615, 0.7, 0.83, 0.9].map((t) => {
        const [x, y] = at(t);
        return V(x, y, 0.38);
      }),
      0.023,
      'home',
    );
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 60; i++) {
      const x = lerp(-1.75, 1.75, i / 60);
      pts.push(V(x, 0.9 + Math.cos(x * 5.4) * 0.028, 1.03));
    }
    const wire = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 90, 0.005, 5),
      new THREE.MeshStandardMaterial({ color: 0x1a120e }),
    );
    worldPatch(wire.material);
    this.nook.add(wire);
    this.bulbs(
      [...Array(11)].map((_, i) => {
        const x = lerp(-1.6, 1.6, i / 10);
        return V(x, 0.862 + Math.cos(x * 5.4) * 0.028, 1.035);
      }),
      0.021,
      'home',
    );
  }
  /** Fairy lights: tiny emissive spheres sharing one dimmer per area. */
  private bulbs(p: THREE.Vector3[], r: number, g: string, color?: number): void {
    this.scenery.bulbs(p, r, ` ${color ?? ''}`, () => {
      if (color === undefined) return this.mats.get('bulb', this.pw(g));
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.25, metalness: 0.15 });
      worldPatch(m);
      return m;
    });
  }

  /* ---------------------------------------------------------------- streets and houses */
  /** Registers the door of a house nobody opens, and makes its two doorsteps solid. */
  private shut(id: string, model: string, x: number, y: number, z: number, ry: number, s = 1): void {
    const { at, turn, steps } = DOORS[model],
      c = Math.cos(ry),
      n = Math.sin(ry),
      p = V(x + (c * at[0] + n * at[1]) * s, y + 1.2 * s, z + (c * at[1] - n * at[0]) * s),
      out = ry + turn;
    this.closedDoors.push({ id, p, ry: out, reach: 2.2, side: [steps[1][0] * s, (steps[0][3] + 0.15) * s] });
    const slab = (along: number, high: number, hx: number, hy: number, hz: number, tilt = 0): void => {
      const d = along * s;
      this.physics.box(p.x + Math.sin(out) * d, y + high * s, p.z + Math.cos(out) * d, hx * s, hy * s, hz * s, out, tilt, 0, true);
    };
    steps.forEach(([from, to, top, half], i) => {
      slab((from + to) / 2, top / 2, half, top / 2, (to - from) / 2);
      // a bare edge stops a cat that comes slowly; a short slope down to the next step, or into the snow, does not
      const tilt = 0.7,
        rise = top - (steps[i + 1]?.[2] ?? -0.12),
        run = rise / Math.tan(tilt);
      slab(to + run / 2 - 0.04 * Math.sin(tilt), top - rise / 2 - 0.04 * Math.cos(tilt), half, 0.04, Math.hypot(rise, run) / 2, tilt);
    });
  }
  /** Makes the things in front of a house solid. */
  private yard(model: string, x: number, y: number, z: number, ry: number, s = 1): void {
    const { tubs, crate } = YARD[model],
      P = this.physics,
      c = Math.cos(ry) * s,
      n = Math.sin(ry) * s;
    for (const [a, b] of tubs) P.cyl(x + c * a + n * b, y, z - n * a + c * b, 0.33 * s, 0.8 * s);
    if (crate) P.box(x + c * crate[0] + n * crate[1], y + 0.22 * s, z - n * crate[0] + c * crate[1], 0.27 * s, 0.22 * s, 0.21 * s, ry);
  }
  /** Wrapped presents, as wide as they are; the bows give way. */
  private wrapped(g: Xf): void {
    const s = g.s ?? 1;
    this.physics.box(g.x, (g.y ?? 0) + 0.31 * s, g.z, 0.33 * s, 0.31 * s, 0.33 * s, g.ry);
  }
  private async village(): Promise<void> {
    const P = this.physics,
      size: Record<string, [number, number, number]> = { houseA: [6, 6.6, 5.1], houseB: [4.9, 5.4, 4.25], houseC: [6.6, 5.8, 5.35] },
      smoke: ConstructorParameters<typeof Smoke>[0] = [],
      ch: Record<string, [number, number, number]> = { houseA: [1.44, 5.75, -1.19], houseB: [-1.1, 4.9, -0.9], houseC: [-1.7, 6.0, -0.4] },
      porch = await this.node('houses', 'houseB');
    // seen from the doorstep, the snow on the little roof over the door came through its boards
    porch.updateMatrixWorld(true);
    for (const m of meshesOf(porch))
      if ((m.material as THREE.Material).name.startsWith('snow'))
        m.geometry = without(m.geometry, (p) => p.z > 2.5 && Math.abs(p.x) < 0.86 && p.y < 2.82 - Math.abs(p.x) * 0.613, m.matrixWorld);
    for (const h of HOUSES) {
      const [w, d, H] = size[h.m],
        y =
          Math.min(
            ...[
              [-1, -1],
              [1, -1],
              [-1, 1],
              [1, 1],
            ].map(([a, b]) =>
              this.terrain.height(
                h.x + (Math.cos(h.ry) * a * w + Math.sin(h.ry) * b * d) / 2,
                h.z + (-Math.sin(h.ry) * a * w + Math.cos(h.ry) * b * d) / 2,
              ),
            ),
          ) + 0.06; // low enough for a cat to climb the doorstep
      this.take(await this.node('houses', h.m), { x: h.x, z: h.z, y, ry: h.ry, s: h.s }, this.pw(h.g));
      this.shut(h.g, h.m, h.x, y, h.z, h.ry, h.s);
      this.yard(h.m, h.x, y, h.z, h.ry, h.s);
      P.box(h.x, y + H * 0.3, h.z, (w / 2 + 0.12) * h.s, H * 0.42 * h.s, (d / 2 + 0.12) * h.s, h.ry);
      P.box(h.x, y + H * 0.8, h.z, (w / 4) * h.s, H * 0.25 * h.s, (d / 2 + 0.3) * h.s, h.ry);
      const loc = (a: number, b: number): P2 => [
        h.x + Math.cos(h.ry) * a * h.s + Math.sin(h.ry) * b * h.s,
        h.z - Math.sin(h.ry) * a * h.s + Math.cos(h.ry) * b * h.s,
      ];
      const [fx, fz] = loc(0, d / 2 + 1.4),
        side = h.m === 'houseA' ? 1 : -1,
        [sx, sz] = loc(side * (w / 2 + 1.0), 0.8),
        [bx, bz] = loc(-side * (w / 2 + 0.9), 0);
      this.glow.add(fx, y + 1.7, fz, 6.0, 0xffa04a, 2.9, h.g);
      this.glow.add(sx, y + 1.7, sz, 4.8, 0xffa850, 2.0, h.g);
      this.glow.add(bx, y + 1.5, bz, 4.0, 0xffa850, 1.4, h.g);
      const c = ch[h.m],
        [cx, cz] = loc(c[0], c[2]);
      smoke.push({ x: cx, y: y + c[1] * h.s, z: cz, w: 1.5, h: 4.6, a: 0.5, c: 0x8d93b8 });
    }
    for (const f of FAR_SHORE) {
      const g = `far${f.x}`;
      this.take(await this.node('houses', 'houseB'), { ...f, y: this.terrain.height(f.x, f.z) }, this.pw(g), false);
      this.shut(g, 'houseB', f.x, this.terrain.height(f.x, f.z), f.z, f.ry);
      this.yard('houseB', f.x, this.terrain.height(f.x, f.z), f.z, f.ry);
      P.box(f.x, this.terrain.height(f.x, f.z) + 1.3, f.z, 2.57, 1.8, 2.82, f.ry);
      this.glow.add(f.x, this.terrain.height(f.x, f.z) + 1, f.z + 4, 6, 0xffa04a, 1.3, g);
    }
    smoke.push(
      { x: -4.45, y: 6.6, z: 4, w: 2.0, h: 5.4, a: 0.5, c: 0x8d93b8 },
      { x: 0.675, y: 1.1 + 0.27, z: 0.74, w: 0.24, h: 0.52, a: 0.55, c: 0xd8d0cc },
    );
    this.scene.add(new Smoke(smoke).mesh);
    const lamp = (await this.node('props', 'lamp')).clone(true);
    // the heap at its foot had eight corners and lay level on every slope, like a plate
    const heap = new THREE.Group();
    lamp.updateMatrixWorld(true);
    for (const m of meshesOf(lamp))
      if ((m.material as THREE.Material).name.startsWith('snow')) {
        m.geometry = without(m.geometry, (v) => v.y < 0.4, m.matrixWorld);
        const g = mound(0.38, 0.1, 4),
          at = g.getAttribute('position'),
          n = g.getAttribute('normal');
        // its rim takes the light like the snow around it
        for (let i = 0; i < at.count; i++) {
          const k = smooth(0.12, 0.3, Math.hypot(at.getX(i), at.getZ(i)));
          tmpN
            .fromBufferAttribute(n, i)
            .lerp(V(0, 1, 0), k)
            .normalize();
          n.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
        }
        heap.add(new THREE.Mesh(g, m.material));
        break;
      }
    const posts = LAMPS.map(([x, z], i) => ({ x, z, ry: i, s: 1.12 }));
    this.instance(lamp, posts, { power: this.pw('lamps') });
    this.instance(heap, posts, { lies: true });
    for (const [x, z] of LAMPS) {
      const y = this.terrain.height(x, z);
      this.glow.add(x, y + 2.5, z, 6.4, 0xffae5c, 1.6, 'lamps');
      P.cyl(x, y - 0.2, z, 0.13, 3);
    }
    // fences follow the lanes; each run is a list of points
    const fence: Xf[] = [],
      ends: Xf[] = [];
    for (const run of [
      [
        [10.8, 3.4],
        [15, -0.6],
        [16.6, -8.4],
        [15.2, -14],
      ],
      [
        [-16.4, -36.4],
        [-7.6, -36.2],
      ],
      [
        [-6, -45.4],
        [-12.4, -43.6],
      ],
      [
        [-15, -44.6],
        [-20.6, -46.6],
      ],
      [
        [21.4, -21.6],
        [27.4, -24.6],
      ],
      [
        [33.4, -19.6],
        [37.1, -23.7],
      ],
      [
        [34.4, -44.8],
        [39.4, -40.6],
      ],
      [
        [-2.4, -52],
        [-1.72, -54.4],
      ],
    ] as P2[][]) {
      const L = spline(run, 1.6);
      for (let i = 0; i < L.length - 1; i++) {
        const [a, b] = [L[i], L[i + 1]];
        if (pathDist(...a) < 0.1 || pathDist(...b) < 0.1) continue;
        const y = this.terrain.height(...a),
          y2 = this.terrain.height(...b);
        fence.push({ x: a[0], z: a[1], y: y - 0.05, ry: -Math.atan2(b[1] - a[1], b[0] - a[0]) });
        // the last rails of a run need something to end at
        if (i === L.length - 2 || pathDist(...L[i + 2]) < 0.1) ends.push({ x: b[0], z: b[1], y: y2 - 0.05, ry: fence.at(-1)!.ry });
        P.box((a[0] + b[0]) / 2, (y + y2) / 2 + 0.35, (a[1] + b[1]) / 2, 0.88, 0.45, 0.08, -Math.atan2(b[1] - a[1], b[0] - a[0]));
      }
    }
    const piece = await this.node('props', 'fence'),
      post = piece.clone(true);
    this.instance(piece, fence);
    post.updateMatrixWorld(true);
    for (const m of meshesOf(post)) m.geometry = without(m.geometry, (p) => p.x > 0.12, m.matrixWorld);
    this.instance(post, ends);
    const one = async (n: string, l: Xf[], hx = 0, hy = 0, hz = 0): Promise<void> => {
      this.instance(n === 'mailbox' ? mailbox() : await this.node('props', n), l);
      if (hx)
        for (const q of l) P.box(q.x, (q.y ?? this.terrain.height(q.x, q.z)) + hy, q.z, hx * (q.s ?? 1), hy, hz * (q.s ?? 1), q.ry ?? 0);
    };
    await one(
      'mailbox',
      [
        { x: -8.0, z: -43.4, ry: -0.3 },
        { x: 20.4, z: -23.6, ry: 1.2 },
        { x: 36.6, z: -24.4, ry: 2.2 },
        { x: 33.2, z: -15.6, ry: 2.9 },
        { x: 7.8, z: 0.4, ry: 0.4 },
      ],
      0.15,
      0.6,
      0.2,
    );
    // right beside a lamp, two on the edge of the square with the tree before them, one with a view of the bridge; the last at the lookout.
    // One metre from lamp to middle: with 15 to 30 cm more a cat gets caught in between
    const benches = [
      { x: 1.55, z: -47.88, ry: -2.59 },
      { x: 18.92, z: -37.6, ry: 1.55 },
      { x: 30.19, z: -42.22, ry: 0.62 },
      { x: 14.2, z: -84.4, ry: 2.7 },
    ];
    await one('bench', benches);
    for (const { x, z, ry } of benches) {
      const y = this.terrain.height(x, z);
      // seat and back each for themselves, or whoever jumps up stands in the air
      P.box(x, y + 0.245, z, 0.76, 0.245, 0.27, ry);
      P.box(x + 0.3 * Math.sin(ry), y + 0.47, z + 0.3 * Math.cos(ry), 0.7, 0.47, 0.07, ry);
    }
    await one(
      'signpost',
      [
        { x: 12.9, z: -20.6, ry: 0.4 },
        { x: -20.4, z: -45.8, ry: 2.1 },
        { x: 17.4, z: -46.4, ry: -0.8 },
      ],
      0.1,
      0.7,
      0.1,
    );
    const r = rng(77),
      rocks: Xf[] = [],
      rocksB: Xf[] = [],
      bush: Xf[] = [],
      bare: Xf[] = [],
      grass: Xf[] = [];
    const okay = (x: number, z: number, m: number): boolean =>
      pathDist(x, z) > m &&
      Math.hypot(x - W.plaza.x, z - W.plaza.z) > 14 &&
      HOUSES.every((h) => Math.hypot(x - h.x, z - h.z) > 5.6) &&
      Math.hypot(x - W.church.x, z - W.church.z) > 8 &&
      !(Math.abs(x) < 6.6 && z > -1.6 && z < 10) &&
      Math.hypot(x - W.cabin.x, z - W.cabin.z) > 5.4 &&
      waterD(x, z) > 2.0;
    for (let i = 0; i < 90; i++) {
      const x = lerp(-52, 52, r()),
        z = lerp(-94, 10, r());
      if (!okay(x, z, 0.9) || (Math.abs(x) < 3 && z > -26)) continue;
      const k = r();
      (k < 0.34 ? rocks : k < 0.5 ? rocksB : k < 0.8 ? bush : bare).push({
        x,
        z,
        ry: r() * TAU,
        s: 0.7 + r() * 0.7,
        y: this.terrain.height(x, z) - 0.08,
      });
    }
    for (let i = 0; i < 46; i++) {
      const a = r() * TAU,
        x = W.lake.x + Math.cos(a) * (W.lake.rx + 0.9),
        z = W.lake.z + Math.sin(a) * (W.lake.rz + 0.9);
      if (pathDist(x, z) > 0.8 && waterD(x, z) > 0.6) rocks.push({ x, z, ry: r() * TAU, s: 0.5 + r() * 0.8 });
    }
    for (let i = 0; i < 90; i++) {
      const x = lerp(-60, 60, r()),
        z = lerp(-98, 14, r());
      if (okay(x, z, 0.3)) grass.push({ x, z, ry: r() * TAU, s: 0.7 + r() * 0.8 });
    }
    for (const p of spline(TRAIL, 0.5))
      for (const s of [-1, 1])
        if (r() < 0.75) grass.push({ x: p[0] + (r() - 0.5) * 0.8, z: p[1] + s * (1.25 + r() * 1.5), ry: r() * TAU, s: 0.35 + r() * 0.5 });
    // short tufts on the path itself, from a dice of their own so that nothing else moves
    const r2 = rng(311);
    for (const p of spline(TRAIL, 0.5))
      for (let i = 0; i < 4; i++)
        grass.push({ x: p[0] + (r2() - 0.5) * 0.8, z: p[1] + (r2() - 0.5) * 2.3, ry: r2() * TAU, s: 0.16 + r2() * 0.14 });
    // chance has also sown around the feet of lamps and into the fences; taken out last, so that all others stay where they are
    const rails = fence.map((f): P2[] => [[f.x, f.z], [f.x + Math.cos(f.ry!) * 1.6, f.z - Math.sin(f.ry!) * 1.6]]); // prettier-ignore
    for (const [l, wide] of [
      [rocks, 0.9],
      [rocksB, 1.6],
      [bush, 0.5],
      [bare, 0.3],
    ] as const)
      l.splice(
        0,
        l.length,
        ...l.filter(
          (q) =>
            LAMPS.every(([x, z]) => Math.hypot(q.x - x, q.z - z) > 1.1 * (q.s ?? 1)) &&
            rails.every((p) => polyDist(q.x, q.z, p) > wide * (q.s ?? 1) + 0.15),
        ),
      );
    // nor may a pine grow there later
    for (const [a, b] of rails) for (const k of [0, 0.5, 1]) this.taken.push([lerp(a[0], b[0], k), lerp(a[1], b[1], k), 0.45]);
    for (const q of rocksB) this.taken.push([q.x, q.z, 1.4 * q.s!]);
    await one('rockA', rocks);
    await one('rockB', rocksB);
    this.instance(await this.node('trees', 'shrub'), bush, { plant: true });
    await one(
      'bareTree',
      bare.map((b) => ({ ...b, s: (b.s ?? 1) * 1.25 })),
    );
    this.instance(await this.node('props', 'grass'), grass, { shadow: false, melts: true });
    // they reach deep into the ground, or on a slope a cat puts its head in from below
    for (const q of rocks) P.cyl(q.x, (q.y ?? this.terrain.height(q.x, q.z)) - 1.6, q.z, 0.76 * q.s!, 1.6 + 0.48 * q.s!);
    // the big ones are half as long again as they are wide
    for (const q of rocksB)
      for (const k of [-0.5, 0.5])
        P.cyl(q.x + Math.cos(q.ry!) * k * q.s!, q.y! - 1.6, q.z - Math.sin(q.ry!) * k * q.s!, 0.96 * q.s!, 1.6 + 0.76 * q.s!);
    for (const q of bare) P.cyl(q.x, q.y! - 0.1, q.z, 0.16, 2);
    for (const q of bush) {
      P.cone(q.x, q.y!, q.z, 0.44 * q.s!, 0.86 * q.s!);
      this.firs.push({ x: q.x, z: q.z, r: 0.44 * q.s! + 0.2 });
    }
  }

  /* ---------------------------------------------------------------- square: tree, train, market */
  private async plaza(): Promise<void> {
    const P = this.physics,
      { x: cx, z: cz } = W.plaza,
      y = G,
      tree = this.take(await this.node('trees', 'bigTree'), { x: cx, z: cz, y: y + 0.32, s: 1.06 });
    const p = this.pw('tree');
    for (const m of meshesOf(tree)) if (m.material === this.mats.get('sprig')) m.material = this.mats.get('sprigBig', p);
    const ring = new THREE.Mesh(
      new THREE.LatheGeometry(
        [
          [2.55, 0],
          [2.95, 0],
          [2.95, 0.4],
          [2.88, 0.46],
          [2.62, 0.46],
          [2.55, 0.4],
          [2.55, 0.34],
          [0.05, 0.36],
        ].map(([a, b]) => new THREE.Vector2(a, b)),
        48,
      ),
      this.mats.get('snow'),
    );
    const white = (m: THREE.Mesh): THREE.Mesh => {
      m.geometry.setAttribute(
        'color',
        new THREE.Float32BufferAttribute(new Float32Array(m.geometry.getAttribute('position').count * 3).fill(1), 3),
      );
      return m;
    };
    white(ring);
    ring.position.set(cx, y - 0.02, cz);
    ring.receiveShadow = true;
    this.scene.add(ring);
    const st = await this.node('props', 'rockA');
    this.instance(
      st,
      [...Array(22)].map((_, i) => {
        const a = (i / 22) * TAU;
        return { x: cx + Math.cos(a) * 2.98, z: cz + Math.sin(a) * 2.98, y: y - 0.08, ry: -a + 1.5, s: 0.46 };
      }),
    );
    P.cyl(cx, y - 0.2, cz, 2.95, 0.64);
    P.cyl(cx, y, cz, 0.75, 7);
    P.cyl(cx, y + 1.0, cz, 2.0, 1.2);
    P.cyl(cx, y + 2.2, cz, 1.5, 3);
    const r = rng(5),
      spiral: THREE.Vector3[] = [],
      red: THREE.Vector3[] = [],
      gold: THREE.Vector3[] = [];
    const rad = (t: number): number => 3.15 * Math.pow(1 - t, 0.86) + 0.14;
    for (let i = 0; i < 230; i++) {
      const t = Math.pow(i / 230, 0.92),
        a = i * 0.345;
      spiral.push(
        V(cx + Math.cos(a) * rad(t) * 1.0, y + 0.32 + 1.05 + t * 7.55 - 0.1 * Math.abs(Math.sin(i * 0.8)), cz + Math.sin(a) * rad(t)),
      );
    }
    for (let i = 0; i < 64; i++) {
      const t = Math.pow(r(), 1.25) * 0.86,
        a = r() * TAU;
      (i % 3 ? red : gold).push(V(cx + Math.cos(a) * rad(t) * 0.97, y + 1.18 + t * 7.4, cz + Math.sin(a) * rad(t) * 0.97));
    }
    this.bulbs(spiral, 0.052, 'tree');
    this.bulbs(red, 0.135, 'tree', 0xb0141b);
    this.bulbs(gold, 0.12, 'tree', 0xd99a34);
    const star = this.take(await this.node('props', 'star'), { x: cx, z: cz, y: y + 9.62, s: 1.25 }, p, false);
    star.name = 'treeStar';
    const st2 = star.children[0].clone(true);
    st2.rotation.y = Math.PI / 2;
    star.add(st2);
    this.glow.add(cx, y + 1.6, cz, 10.5, 0xffb562, 2.1, 'tree');
    this.glow.add(cx + 0.1, y + 3.5, cz, 16, 0xffa552, 0.62, 'tree');
    const gifts: Xf[][] = [[], [], [], []];
    for (let i = 0; i < 26; i++) {
      const g = { x: 0, z: 0, y: y + 0.33, ry: r() * TAU, s: 0.55 + r() * 0.5 };
      // nobody stacks presents inside each other: of a few places the one with the most room
      for (let k = 0, room = -9; k < 24 && room < 0.02; k++) {
        const a = r() * TAU,
          d = 1.7 + r() * 0.8,
          x = cx + Math.cos(a) * d,
          z = cz + Math.sin(a) * d,
          q = Math.min(9, ...gifts.flat().map((o) => Math.hypot(o.x - x, o.z - z) - 0.38 * (o.s! + g.s)));
        if (q <= room) continue;
        room = q;
        g.x = x;
        g.z = z;
      }
      gifts[i % 4].push(g);
      this.wrapped(g);
    }
    // rails and sleepers
    const R = W.rail;
    const track = new THREE.Mesh(rails(R), this.mats.get('iron'));
    track.position.set(cx, y + 0.13, cz);
    track.castShadow = track.receiveShadow = true;
    this.scene.add(track);
    const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.11, 0.98), this.mats.get('beam'), 76),
      m4 = new THREE.Matrix4();
    sl.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(72).fill(1), 3));
    for (let i = 0; i < 76; i++) {
      const a = (i / 76) * TAU;
      m4.compose(
        V(cx + Math.cos(a) * R, y + 0.038, cz + Math.sin(a) * R),
        new THREE.Quaternion().setFromAxisAngle(UP, -a + Math.PI / 2),
        V(1, 1, 1),
      );
      sl.setMatrixAt(i, m4);
    }
    sl.receiveShadow = true;
    sl.castShadow = true;
    this.scene.add(sl);
    this.loco = new THREE.Group();
    const lm = (await this.assets.model('loco')).scene.clone(true);
    const enamel = this.mats.generated(lm, { rough: 0.55 });
    lm.updateMatrixWorld(true);
    for (const m of meshesOf(lm)) rollEngine(m, enamel, this.trainRoll);
    lm.rotation.y = Math.PI / 2; // chimney ahead, cab next to the first car
    lm.position.y = 0.05;
    const eng = new THREE.Group();
    eng.add(lm);
    eng.name = 'car0';
    this.loco.add(eng);
    const toy = wagonMaterial(this.trainRoll),
      fine = this.q.msaa > 2;
    for (let i = 1; i <= 3; i++) {
      const c = new THREE.Group(),
        body = new THREE.Mesh(wagon(i % 2 ? 'green' : 'red', fine), toy);
      body.castShadow = body.receiveShadow = true;
      c.add(body);
      c.name = `car${i}`;
      // the last car carries a single parcel at its tail and leaves its boards to whoever jumps on
      for (let k = 0; k < (i < 3 ? 3 : 1); k++) {
        const s = (await this.node('props', ['giftC', 'giftR', 'giftB', 'giftG'][(i + k) % 4])).clone(true);
        const h = new THREE.Group();
        h.add(s);
        this.mats.dress(h);
        // turned a little each, but none sticks out through the rail
        h.scale.setScalar([0.56, 0.62, 0.7][k]);
        h.position.set([-0.17, 0.12, -0.05][k], LOAD_Y, [-0.45, 0, 0.44][k]);
        h.rotation.y = [0.12, -0.3, 0.16][k] * (i % 2 ? 1 : -1);
        c.add(h);
      }
      this.loco.add(c);
    }
    this.scene.add(this.loco);
    this.placeTrain();
    const stall = (await this.assets.model('stall')).scene,
      boards = this.mats.generated(stall.clone(true), { rough: 0.8 }),
      stalls: Xf[] = [];
    for (const [i, a] of [0.55, 1.35, 2.75, 3.55, 5.35].entries()) {
      const x = cx + Math.cos(a) * 10.4,
        z = cz + Math.sin(a) * 10.4,
        ry = Math.atan2(cx - x, cz - z);
      stalls.push({ x, y: y - 0.02, z, ry });
      P.box(x, y + 1.2, z, 1.18, 1.3, 0.66, ry);
      this.glow.add(x + Math.sin(ry) * 0.9, y + 1.5, z + Math.cos(ry) * 0.9, 4.2, 0xffa64e, 1.9, 'plaza');
      const c = Math.cos(ry),
        s = Math.sin(ry);
      this.bulbs(
        [...Array(9)].map((_, k) => {
          const u = (k / 8 - 0.5) * 2.2;
          return V(x + c * u + s * 0.72, y + 1.86 - 0.08 * Math.sin((k / 8) * Math.PI * 3) ** 2, z - s * u + c * 0.72);
        }),
        0.035,
        'plaza',
      );
      // beside the counter; at the first stall on the other side, where the big present is not in the way
      const k = i ? 1 : -1;
      gifts[i % 4].push({ x: x + c * 1.75 * k, z: z - s * 1.75 * k, y, ry: a, s: 1.0 });
      gifts[(i + 1) % 4].push({ x: x + c * 1.62 * k + s * 0.7, z: z - s * 1.62 * k + c * 0.7, y, ry: a + 1, s: 0.72 });
      for (const l of [gifts[i % 4], gifts[(i + 1) % 4]]) this.wrapped(l[l.length - 1]);
    }
    this.instance(stall, stalls, { mat: () => boards });
    // needles for the two smooth arcs of green over the counter, measured from the model
    const twigs = [
        [-0.94, 1.96, -0.8, 1.81, -0.64, 1.71, -0.48, 1.62, -0.32, 1.58, -0.16, 1.61, -0.04, 1.63],
        [0.06, 1.63, 0.2, 1.58, 0.36, 1.56, 0.5, 1.61, 0.64, 1.74, 0.76, 1.87, 0.84, 1.95],
      ].flatMap((l, i) =>
        needles(
          l.filter((_, k) => k % 2 === 0).map((lx, k) => V(lx, l[k * 2 + 1], -0.21 - 0.05 * (1 - Math.abs(lx)))),
          0.055,
          34,
          0.95,
          i + 3,
        ),
      ),
      where = new THREE.Matrix4();
    this.scenery.many(
      sprig(),
      stalls.flatMap((s) => {
        where.makeRotationY(s.ry!).setPosition(s.x, s.y!, s.z);
        return twigs.map((m) => where.clone().multiply(m));
      }),
      { material: () => this.mats.get('sprigN'), shadow: false },
    );
    // string lights spanning the square
    for (const [a, b] of [
      [0.55, 1.35],
      [2.75, 3.55],
      [1.35, 2.75],
      [3.55, 5.35],
    ] as const) {
      const A = V(cx + Math.cos(a) * 10.6, y + 2.75, cz + Math.sin(a) * 10.6),
        Bv = V(cx + Math.cos(b) * 10.6, y + 2.75, cz + Math.sin(b) * 10.6),
        n = Math.round(A.distanceTo(Bv) / 0.55),
        pts = [...Array(n + 1)].map((_, i) => {
          const t = i / n,
            q = A.clone().lerp(Bv, t);
          const o = V(q.x - cx, 0, q.z - cz),
            l = o.length();
          o.multiplyScalar(lerp(1, 10.6 / l, 0.55));
          return V(cx + o.x, q.y - 0.75 * 4 * t * (1 - t) * Math.min(1, n / 14), cz + o.z);
        });
      this.bulbs(pts, 0.04, 'plaza');
      const w = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, 0.012, 4), this.mats.get('char'));
      white(w);
      this.scene.add(w);
    }
    for (const [i, n] of ['giftR', 'giftG', 'giftC', 'giftB'].entries()) this.instance(await this.node('props', n), gifts[i]);
    const bx = this.take(await this.node('props', 'bigGift'), { x: W.bigGift.x, z: W.bigGift.z, y, ry: 0.5, s: 1.15 }),
      lid = this.take(await this.node('props', 'bigLid'), { x: W.bigGift.x, z: W.bigGift.z, y: y + 0.84, ry: 0.5, s: 1.15 });
    this.gift = { box: bx, lid, open: 0 };
    P.box(W.bigGift.x, y + 0.5, W.bigGift.z, 0.67, 0.5, 0.67, 0.5);
    this.glow.add(W.bigGift.x, y + 1.2, W.bigGift.z, 2.6, 0xffc070, 0.8, 'plaza');
    const sm = (await this.assets.model('snowman')).scene.clone(true);
    this.mats.generated(sm, { rough: 0.9 });
    const sr = new THREE.Group();
    sr.add(sm);
    sr.position.set(W.snowman.x, this.terrain.height(W.snowman.x, W.snowman.z), W.snowman.z);
    sr.rotation.y = 0.9;
    this.scene.add(sr);
    this.snowman = sr;
    this.glow.add(W.snowman.x + 1, sr.position.y + 1.4, W.snowman.z + 1, 3.4, 0xffb878, 0.7, 'lamps');
  }
  /** How far car `i` runs behind the engine. */
  private behind(i: number): number {
    return i === 0 ? 0 : 2.05 + (i - 1) * 1.72;
  }
  /**
   * The train brakes for everybody on the track ahead, early enough to come to rest in front of them; when the way is clear again it
   * takes a breath and sets off gently. Whoever stands beside it or rides along is not in its way.
   */
  private drive(dt: number): void {
    const T = this.train,
      R = W.rail;
    let gap = 1e9;
    for (const c of this.crowd) {
      const x = c.x - W.plaza.x,
        z = c.z - W.plaza.z;
      if (c.y > G + 0.8 || Math.abs(Math.hypot(x, z) - R) > 0.56 + c.r) continue;
      let a = (Math.atan2(z, x) - T.a) % TAU;
      if (a < 0) a += TAU;
      const way = a * R;
      if (way > T.nose - 0.06 && way < TAU * R - T.tail) gap = Math.min(gap, way - T.nose - c.r);
    }
    this.trainHeld = gap < 1.1;
    const most = Math.sqrt(3.2 * Math.max(0, gap - 0.32));
    if (most < T.v) T.v = gap < 0.04 ? 0 : Math.max(most, T.v - 9 * dt);
    T.rest = this.trainHeld && T.v < 0.05 ? 0.8 : T.rest - dt;
    if (T.rest <= 0) T.v = Math.min(most, 1.15, T.v + 0.6 * dt);
    T.a += (T.v * dt) / R;
  }
  /** Pieces of the hull of the train that follow the curve, see embody(). */
  private links: { o: THREE.Object3D; back: number }[] = [];
  /** Puts something on the rails, `back` metres behind the middle of the engine. */
  private onTrack(o: THREE.Object3D, back: number): void {
    const a = this.train.a - back / W.rail;
    o.position.set(W.plaza.x + Math.cos(a) * W.rail, G + 0.12, W.plaza.z + Math.sin(a) * W.rail);
    o.rotation.y = -a;
  }
  placeTrain(): void {
    this.trainRoll.value = ((this.train.a * W.rail) / WHEEL.r) % (TAU * ROUND);
    this.loco.children.forEach((c, i) => this.onTrack(c, this.behind(i)));
    for (const l of this.links) this.onTrack(l.o, l.back);
  }
  get trainSpeed(): number {
    return this.train.v;
  }
  get trainHead(): THREE.Vector3 {
    return this.loco.children[0].position;
  }

  /* ---------------------------------------------------------------- church on the hill */
  private async church(): Promise<void> {
    const P = this.physics,
      { x, z, y } = W.church,
      p = this.pw('church'),
      w = 3.5,
      d = 4.7;
    const shell = this.take(await this.node('church', 'church'), { x, z, y }, p);
    shell.name = 'churchShell';
    shell.updateMatrixWorld(true);
    for (const m of meshesOf(shell))
      if (m.material === this.mats.get('snow')) m.geometry = without(m.geometry, underRoof(x, z, w, d, 3.5, 2.9, y), m.matrixWorld);
      // the chimney began under the ceiling: its foot goes up between the boards
      else if (m.material === this.mats.get('stone'))
        nudge(m, (v) => {
          if (Math.abs(v.x - x + 2.2) < 0.34 && Math.abs(v.z - z + 2.8) < 0.34 && v.y < y + 4.2 && v.y > y + 3)
            v.y = y + 6.47 - (2.9 * Math.abs(v.x - x)) / 3.5;
        });
    // the great window over the altar was missing on the outside: the same once more, turned round, on the back of the wall
    const twin = this.take(await this.node('church', 'church'), { x, z: z - 9.12, y, ry: Math.PI }, p, false);
    twin.updateMatrixWorld(true);
    for (const m of meshesOf(twin)) {
      m.geometry = without(
        m.geometry,
        (v) => Math.abs(v.x - x) > 1.05 || v.y < y + 1.3 || v.y > y + 4.4 || Math.abs(v.z - z + 4.75) > 0.14,
        m.matrixWorld,
      );
      if (!m.geometry.index!.count) m.removeFromParent();
    }
    this.glow.add(x, y + 2.3, z - d - 1.5, 4.2, 0xff9a58, 0.9, 'church');
    for (const [n, s] of [
      ['churchDoorL', -1],
      ['churchDoorR', 1],
    ] as const) {
      const g = new THREE.Group();
      g.add((await this.node('church', n)).clone(true));
      // the leaves were cut short of the top of the arch, which left a wedge open between them
      g.updateMatrixWorld(true);
      for (const m of meshesOf(g))
        nudge(m, (v) => {
          if (v.y > 2.36 && Math.abs(v.x + s * 0.95) < 0.08) v.set(-s * 0.948, 2.498, v.z);
        });
      this.mats.dress(g, p);
      g.position.set(x + s * 0.95, y + 0.05, z + d - 0.14);
      this.scene.add(g);
      this.churchDoors.push(g);
    }

    const b = new THREE.Group();
    const bm = (await this.node('church', 'bell')).clone(true);
    bm.position.y -= 0.5;
    b.add(bm);
    this.mats.dress(b);
    b.position.set(x, y + 3.5 + 2.9 - 0.75 + 2.6, z + d - 1.35);
    b.scale.setScalar(1.35);
    this.scene.add(b);
    this.bell = b;
    P.box(x, y - 0.05, z, w - 0.05, 0.1, d - 0.05, 0, 0, 0, true);
    for (const s of [-1, 1]) {
      P.box(x + s * (w - 0.1), y + 1.8, z, 0.2, 1.9, d);
      P.box(x + s * (w + 0.95) * 0.5, y + 1.8, z + d - 0.14, (w - 0.95) / 2, 1.9, 0.18);
    }
    P.box(x, y + 1.8, z - d + 0.14, w, 1.9, 0.18);
    P.box(x, y + 3.4, z + d - 0.14, 1, 0.8, 0.18);
    const an = Math.atan2(2.9, w);
    for (const s of [-1, 1]) P.box(x + (s * w) / 2, y + 3.5 + 1.5, z, 2.3, 0.14, d + 0.3, 0, 0, -s * an);
    P.box(x, y + 7.2, z + d - 1.35, 1.05, 2, 1.05);
    P.box(x, y + 0.12, z - 3.45, 2.3, 0.09, 1.1, 0, 0, 0, true);
    // up to the wall: the gap behind the pews is too narrow for anybody, and a cat that jumps would only get caught in it
    for (const zz of [-1, 0.35, 1.7]) for (const s of [-1, 1]) P.box(x + s * 2.07, y + 0.48, z + zz + 0.05, 1.17, 0.45, 0.26);
    P.box(x - 1.75, y + 0.7, z - 2.75, 0.24, 0.5, 0.2);
    const nat = (await this.assets.model('nativity')).scene.clone(true);
    this.mats.generated(nat, { rough: 0.75 });
    // the brown animal beside the crib looked like a bear cub; two lambs have taken its place
    nat.updateMatrixWorld(true);
    for (const m of meshesOf(nat)) m.geometry = withoutPiece(m.geometry, (v) => v.x > 0.5, m.matrixWorld);
    for (const [lx, lz, ry, s] of [
      [0.6, 0.0, -0.75, 1.15],
      [0.66, 0.34, -1.3, 0.85],
    ]) {
      const l = new THREE.Mesh(lamb(lx * 100), this.mats.get('marsh'));
      l.position.set(lx, 0, lz);
      l.rotation.y = ry;
      l.scale.setScalar(s);
      l.castShadow = l.receiveShadow = true;
      nat.add(l);
    }
    nat.position.set(x + 0.1, y + 0.21, z - 3.55);
    nat.scale.setScalar(1.15);
    this.scene.add(nat);
    P.box(x + 0.1, y + 0.6, z - 3.55, 0.85, 0.5, 0.42);
    for (const s of [-1, 1])
      for (const [zz, hh] of [
        [-3.9, 1.05],
        [-3.0, 0.9],
      ]) {
        const cx = x + s * 1.9 + (s > 0 ? 0 : -0.5);
        this.flames.add(cx, y + 0.45 + hh, z + zz, 0.17, 0, 0.13);
        P.cyl(cx, y, z + zz, 0.13, 1.4);
      }
    const sc = await this.node('props', 'smallCandle'),
      cs: Xf[] = [];
    for (let i = 0; i < 9; i++) {
      const a = -2.6 + i * 0.65;
      cs.push({ x: x + 0.1 + Math.cos(a) * 1.35, z: z - 3.35 + Math.abs(Math.sin(a)) * 0.72, y: y + 0.21, s: 0.9 });
    }
    this.instance(sc, cs);
    for (const c of cs) {
      this.flames.add(c.x, c.y! + 0.2, c.z, 0.13, 0, 0.1);
      P.cyl(c.x, y, c.z, 0.09, 0.75); // with the flame, so that nobody takes them for a step
    }
    P.nook(x - 2.4, z - d, x + 1.9, z - 3, y, 3.6); // the same behind the candles and the crib
    this.glow.add(x, y + 1.4, z - 3.1, 4.2, 0xffb060, 1.9, 'church', 0.08);
    this.glow.add(x, y + 1.8, z + 1, 4.6, 0xffa860, 0.7, 'church');
    this.glow.add(x, y + 1.6, z + d + 1.8, 6.2, 0xffae5a, 2.1, 'church');
    for (const s of [-1, 1]) this.glow.add(x + s * 4.9, y + 1.6, z, 4.6, 0xff9a58, 0.9, 'church');
    // bell rope at the side of the tower
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 3.3, 8), this.mats.get('straw'));
    rope.geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(new Float32Array(rope.geometry.getAttribute('position').count * 3).fill(1), 3),
    );
    rope.position.set(x + 2.95, y + 2.35, z + d + 0.42);
    rope.name = 'rope';
    this.scene.add(rope);
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 10), this.mats.get('red'));
    knot.geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(new Float32Array(knot.geometry.getAttribute('position').count * 3).fill(1), 3),
    );
    knot.position.set(x + 2.95, y + 0.7, z + d + 0.42);
    this.scene.add(knot);
    // lookout with a view over the valley
    const L = W.lookout;
    this.take(await this.node('props', 'lookout'), { x: L.x, z: L.z, y: L.y + 0.02, ry: 0.0 });
    P.box(L.x, L.y + 0.08, L.z, 2.1, 0.08, 1.7, 0, 0, 0, true);
    P.box(L.x, L.y + 0.6, L.z - 1.55, 2.1, 0.5, 0.08);
    for (const s of [-1, 1]) P.box(L.x + s * 2, L.y + 0.6, L.z - 0.25, 0.07, 0.5, 1.35);
  }

  /* ---------------------------------------------------------------- frozen lake, bridge, ice fishing */
  private async lakeside(): Promise<void> {
    const P = this.physics,
      L = W.lake,
      sh = new THREE.Shape();
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * TAU,
        x = Math.cos(a) * (L.rx + 3.5),
        z = Math.sin(a) * (L.rz + 3.5);
      if (i) sh.lineTo(x, z);
      else sh.moveTo(x, z);
    }
    const lg = new THREE.ShapeGeometry(sh, 1).rotateX(Math.PI / 2);
    {
      const n = lg.getAttribute('normal') as THREE.BufferAttribute;
      for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
      const ix = lg.index!;
      for (let i = 0; i < ix.count; i += 3) {
        const a = ix.getX(i);
        ix.setX(i, ix.getX(i + 1));
        ix.setX(i + 1, a);
      }
    }
    const ice = new THREE.MeshStandardMaterial({ color: 0x1c3f66, roughness: 0.2, metalness: 0, envMapIntensity: 1.1 });
    patch(ice, 'ice', (s) => {
      Object.assign(s.uniforms, this.lakeU, {
        tIce: { value: this.mats.texture('ice_c') },
        tIceN: { value: this.mats.texture('ice_n') },
        tShore: { value: this.terrain.shore(W.lake.y) },
        tSnowN: { value: this.mats.texture('snow_n') },
      });
      s.vertexShader = inject(s.vertexShader, '#include <common>', '#include <common>\nuniform mat4 uReflM; varying vec4 vRef;');
      s.vertexShader = inject(
        s.vertexShader,
        '#include <project_vertex>',
        '#include <project_vertex>\nvRef = uReflM * modelMatrix * vec4(transformed, 1.0);',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <common>',
        '#include <common>\nuniform sampler2D tIce, tIceN, tRefl, tShore, tSnowN; uniform float uReflOn; varying vec4 vRef; float gCr, gDrift; vec2 gN; vec3 gBank;',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <map_fragment>',
        `vec3 k = texture2D(tIce, vWorld.xz * .085).rgb, k2 = texture2D(tIce, vWorld.zx * .031 + .4).rgb; vec3 par = texture2D(tIce, vWorld.xz * .085 + normalize(cameraPosition - vWorld).xz * .03).rgb; gCr = max(k.r, k2.r * .7); float fr = smoothstep(.10, .55, k.b + k2.b * .8); gN = texture2D(tIceN, vWorld.xz * .085).xy * 2.0 - 1.0; diffuseColor.rgb = mix(diffuseColor.rgb * .62, vec3(.09, .28, .42), par.g * .55); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.55, .68, .86), clamp(gCr * .75 + fr * .55, 0.0, 1.0));
        // snow has drifted from the bank onto the ice, in tongues: no straight edge of the ground is left to see
        { vec2 w = texture2D(tIceN, vWorld.xz * .31).xy + texture2D(tIceN, vWorld.zx * 1.3 + .2).xy * .5 - .75; vec2 su = (vWorld.xz - uGlowBox.xy) / uGlowBox.zw * SCALE + SHIFT, e = .5 / uGlowBox.zw; float off = texture2D(tShore, su).r; gBank = vec3(texture2D(tShore, su + vec2(e.x, 0.0)).r - texture2D(tShore, su - vec2(e.x, 0.0)).r, off, texture2D(tShore, su + vec2(0.0, e.y)).r - texture2D(tShore, su - vec2(0.0, e.y)).r); gDrift = smoothstep(.62, .34, off + (w.x + w.y) * .55 + (k2.b - .2) * .3); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.81, .86, .96), gDrift); }`
          .replace(
            'SCALE',
            `vec2(${((this.terrain.nx - 1) / this.terrain.nx).toFixed(6)}, ${((this.terrain.nz - 1) / this.terrain.nz).toFixed(6)})`,
          )
          .replace('SHIFT', `vec2(${(0.5 / this.terrain.nx).toFixed(6)}, ${(0.5 / this.terrain.nz).toFixed(6)})`),
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(.10, .75, clamp(gCr * .5 + smoothstep(.10, .55, k.b + k2.b * .8) * .75, 0.0, 1.0)); roughnessFactor = mix(roughnessFactor, .9, gDrift);',
      );
      // it rises towards the bank and has the grain of the field
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{ vec2 a = texture2D(tSnowN, vWorld.xz * .11).xy * 2.0 - 1.0, b = texture2D(tSnowN, vWorld.xz * .53 + .3).xy * 2.0 - 1.0, t = a * .55 + b * .30 + gBank.xz * .34 * smoothstep(.8, .1, gBank.y); normal = normalize(mix(normal, (viewMatrix * vec4(normalize(vec3(t.x, 1.0, t.y)), 0.0)).xyz, gDrift)); }`,
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <opaque_fragment>',
        `if (uReflOn > 0.0) { vec2 u = vRef.xy / vRef.w + gN * .010; float f = .06 + .94 * pow(1.0 - clamp(normalize(cameraPosition - vWorld).y, 0.0, 1.0), 3.2); vec3 c = texture2D(tRefl, u).rgb * .55 + texture2D(tRefl, u + vec2(.0, .006)).rgb * .25 + texture2D(tRefl, u + vec2(.004, .012)).rgb * .2; outgoingLight = mix(outgoingLight, c * vec3(.86, .95, 1.05), uReflOn * f * .82 * (1.0 - smoothstep(.10, .55, k.b + k2.b * .8) * .7) * (1.0 - gDrift)); }\n#include <opaque_fragment>`,
      );
    });
    worldPatch(ice);
    this.lake = new THREE.Mesh(lg, ice);
    this.lake.position.set(L.x, L.y, L.z);
    this.lake.receiveShadow = true;
    this.scene.add(this.lake);
    P.box(L.x, L.y - 0.1, L.z, L.rx + 3.5, 0.1, L.rz + 3.5, 0, 0, 0, true);
    const pond = new THREE.Mesh(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), ice);
    pond.scale.set(POND.r + 2, 1, POND.r + 2);
    pond.position.set(POND.x, L.y - 0.02, POND.z);
    pond.receiveShadow = true;
    this.scene.add(pond);
    // wide enough to run under the bank everywhere, also where that lies lowest, beside the bridge
    const chn = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 17).rotateX(-Math.PI / 2), ice);
    chn.position.set(25, L.y - 0.03, -50.6);
    chn.rotation.y = 0.52;
    chn.receiveShadow = true;
    this.scene.add(chn);
    P.box(25, L.y - 0.13, -50.6, 3.9, 0.1, 8.5, 0.52, 0, 0, true);
    P.box(POND.x, L.y - 0.12, POND.z, 5, 0.1, 5, 0, 0, 0, true);
    const b = W.bridge,
      by =
        Math.min(
          this.terrain.height(b.x + 3.7 * Math.cos(b.ry), b.z - 3.7 * Math.sin(b.ry)),
          this.terrain.height(b.x - 3.7 * Math.cos(b.ry), b.z + 3.7 * Math.sin(b.ry)),
        ) - 0.06;
    this.take(await this.node('props', 'bridge'), { x: b.x, z: b.z, y: by, ry: b.ry });
    const f = (x: number): number => Math.cos(((x / 3.7) * Math.PI) / 2);
    for (let i = 0; i < 12; i++) {
      const x0 = -3.9 + (i * 7.8) / 12,
        x1 = x0 + 7.8 / 12,
        xm = (x0 + x1) / 2,
        a = Math.atan2(f(x1) - f(x0), x1 - x0);
      P.box(b.x + xm * Math.cos(b.ry), by + f(xm) - 0.02, b.z - xm * Math.sin(b.ry), 0.36, 0.07, 1.05, b.ry, 0, a, true);
      for (const s of [-1, 1])
        P.box(
          b.x + xm * Math.cos(b.ry) + s * 1.05 * Math.sin(b.ry),
          by + f(xm) + 0.45,
          b.z - xm * Math.sin(b.ry) + s * 1.05 * Math.cos(b.ry),
          0.33,
          0.5,
          0.06,
          b.ry,
        );
    }
    const h = W.icehole;
    this.take(await this.node('props', 'icehole'), { x: h.x, z: h.z, y: L.y });
    const stool = this.take(await this.node('props', 'icestool'), { x: h.x - 1.15, z: h.z + 0.5, y: L.y + 0.01, ry: 0.6 }),
      box = Object.entries(crate(0.36, 0.25, 0.27));
    // a real wooden box for his things in place of the blue block
    for (const m of meshesOf(stool)) if (m.material === this.mats.get('giftB')) m.removeFromParent();
    for (const [n, g] of box) {
      const m = new THREE.Mesh(g, this.mats.get(n));
      m.position.set(-0.55, 0, 0.1);
      m.castShadow = m.receiveShadow = true;
      stool.add(m);
    }
    P.cyl(h.x - 1.15, L.y, h.z + 0.5, 0.24, 0.45);
    P.cyl(h.x - 1.63, L.y, h.z + 0.83, 0.16, 0.4); // the bucket
    this.glow.add(h.x, L.y + 0.8, h.z, 2.6, 0x9fd0ff, 0.5, 'lamps');
    const body = meshesOf(await this.node('props', 'fish')).find((m) => m.geometry.getAttribute('position').count > 300)!,
      scales = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0, vertexColors: true }),
      kinds = new Map<number, THREE.BufferGeometry>(),
      mk = (c: number): THREE.Group => {
        let q = kinds.get(c);
        if (!q) kinds.set(c, (q = trout(body, c)));
        const g = new THREE.Group();
        g.add(Object.assign(new THREE.Mesh(q, scales), { receiveShadow: true }));
        return g;
      };
    worldPatch(scales);
    this.fish = mk(0xe88632);
    this.fish.visible = false;
    this.fish.scale.setScalar(1.15);
    this.scene.add(this.fish);
    const r = rng(8);
    for (let i = 0; i < 9; i++) {
      const o = mk([0xd8742c, 0xb84a38, 0xc7a04a][i % 3]);
      o.scale.setScalar(0.9 + r() * 0.7);
      this.scene.add(o);
      this.school.push({
        o,
        r: 1.4 + r() * 4,
        a: r() * TAU,
        s: (r() < 0.5 ? -1 : 1) * (0.14 + r() * 0.2),
        cx: h.x + (r() - 0.5) * 7,
        cz: h.z + (r() - 0.5) * 6,
      });
    }
  }

  /* ---------------------------------------------------------------- pines, deer, rabbits, hidden cats */
  private async forest(): Promise<void> {
    const P = this.physics,
      r = rng(2026),
      kinds = ['pineA', 'pineB', 'pineC', 'pineTall'],
      place: (Xf & { k: number })[] = [];
    const B = W.bounds;
    const free = (x: number, z: number, s: number): boolean => {
      if (
        pathDist(x, z) < 1.5 * s ||
        waterD(x, z) < 2.6 ||
        Math.hypot(x - W.plaza.x, z - W.plaza.z) < 15.5 ||
        Math.hypot(x - W.church.x, z - W.church.z) < 9.5 ||
        Math.hypot(x - W.cabin.x, z - W.cabin.z) < 6.8 ||
        Math.hypot(x - W.lookout.x, z - W.lookout.z) < 5 ||
        Math.hypot(x - W.clearing.x, z - W.clearing.z) < 6.5 ||
        (Math.abs(x) < 8.4 && z > -4 && z < 12.5)
      )
        return false;
      if (HOUSES.some((h) => Math.hypot(x - h.x, z - h.z) < 6.6)) return false;
      const d = Math.hypot(x, z - 3.9);
      if (z < 0 && Math.abs(x) < Math.max(3, d * 0.36) && z > -72 && !(z < -62 && Math.abs(x - 1.5) > 9)) return false;
      // open views: over the valley from the lookout, and where the golden trail ends
      if ((Math.abs(x - W.lookout.x) < 9 && z < -86) || (x < -74 && Math.abs(z + 56) < 5)) return false;
      return place.every((p) => Math.hypot(x - p.x, z - p.z) > 2.1 * s);
    };
    const add = (x: number, z: number, k: number, s: number): void => {
      if (x > B.x0 + 1 && x < B.x1 - 1 && z > B.z0 + 1 && z < B.z1 - 1 && free(x, z, s))
        place.push({ x, z, k, s, ry: r() * TAU, y: this.terrain.height(x, z) - 0.12 });
    };
    const N = Math.round(1500 * this.q.trees);
    for (let i = 0; i < N; i++) {
      const x = lerp(B.x0, B.x1, r()),
        z = lerp(B.z0, B.z1, r()),
        e = Math.min(x - B.x0, B.x1 - x, z - B.z0, B.z1 - z),
        west = smooth(-18, -34, x) * smooth(-26, -44, z),
        dens = Math.max(0.1, 0.95 * (1 - smooth(6, 24, e)), west * 0.85);
      if (r() > dens) continue;
      const tall = west > 0.4 && r() < 0.5;
      add(x, z, tall ? 3 : r() < 0.45 ? 0 : r() < 0.55 ? 1 : 2, tall ? 0.9 + r() * 0.3 : 0.75 + r() * 0.55);
    }
    const T = spline(TRAIL, 2.6);
    for (const [i, p] of T.entries())
      for (const s of [-1, 1]) {
        const q = T[Math.min(T.length - 1, i + 1)],
          o = T[Math.max(0, i - 1)],
          dx = q[0] - o[0],
          dz = q[1] - o[1],
          l = Math.hypot(dx, dz) || 1;
        for (const m of [4.0, 6.4]) {
          const x = p[0] - (dz / l) * s * (m + r()),
            z = p[1] + (dx / l) * s * (m + r());
          if (place.every((t) => Math.hypot(x - t.x, z - t.z) > 1.5) && x > B.x0 + 1)
            place.push({
              x,
              z,
              k: 3,
              s: 0.85 + r() * 0.3,
              ry: r() * TAU,
              y:
                Math.min(
                  ...[
                    [0.6, 0],
                    [-0.6, 0],
                    [0, 0.6],
                    [0, -0.6],
                    [0, 0],
                  ].map(([a, b]) => this.terrain.height(x + a, z + b)),
                ) - 0.04,
            });
        }
      }
    // no pine grows through the houses across the lake or on their doorsteps, through a fence or a boulder; sorted out last, so that all
    // others stay where they are
    const yard = (x: number, z: number): boolean =>
      this.taken.some((t) => Math.hypot(x - t[0], z - t[1]) < t[2]) ||
      FAR_SHORE.some(
        (f) => Math.hypot(x - f.x, z - f.z) < 4.4 || Math.hypot(x - f.x - Math.sin(f.ry) * 4.4, z - f.z - Math.cos(f.ry) * 4.4) < 2.4,
      );
    for (const p of place) {
      if (yard(p.x, p.z)) continue;
      this.woods.push({ x: p.x, y: p.y!, z: p.z, k: p.k, s: p.s!, ry: p.ry! });
      P.cyl(p.x, p.y! - 0.2, p.z, (p.k === 3 ? 0.42 : 0.26) * p.s!, 3);
      this.pines.push({ x: p.x, z: p.z, r: (p.k === 3 ? 1.1 : 1.45) * p.s! });
    }
    const src = await Promise.all(kinds.map((k) => this.node('trees', k)));
    this.scenery.forest(src, this.woods, (m) => this.mats.get((m.material as THREE.Material).name));
    this.pineLow = { bushy: await this.node('trees', 'pineLow'), tall: await this.node('trees', 'pineTallLow'), height: 6.4 };
    const dg = (await this.assets.model('deer')).scene.clone(true);
    const deer = clone((await this.assets.model('deer')).scene);
    void dg;
    this.mats.generated(deer, { rough: 0.85 });
    for (const m of meshesOf(deer)) m.frustumCulled = false;
    const D = W.clearing,
      root = new THREE.Group();
    root.add(deer);
    root.position.set(D.x - 1.5, this.terrain.height(D.x - 1.5, D.z - 1), D.z - 1);
    root.rotation.y = 0.9;
    this.scene.add(root);
    const neck = deer.getObjectByName('neck')!,
      head = deer.getObjectByName('head')!;
    this.deer = { root, neck, head, neckQ: neck.quaternion.clone(), headQ: head.quaternion.clone(), bow: 0 };
    const d2 = clone((await this.assets.model('deer')).scene);
    this.mats.generated(d2, { rough: 0.85 });
    d2.position.set(D.x + 3.4, this.terrain.height(D.x + 3.4, D.z - 3.4), D.z - 3.4);
    d2.rotation.y = -1.9;
    d2.scale.setScalar(0.82);
    this.scene.add(d2);
    d2.getObjectByName('neck')!.rotateX(0.75);
    // body and lowered head
    for (const [a, b, hx, hy, hz] of [
      [-0.19, 0.6, 0.2, 0.6, 0.41],
      [0.44, 0.95, 0.15, 0.32, 0.26],
    ])
      P.box(d2.position.x - a * Math.sin(1.9), d2.position.y + b, d2.position.z + a * Math.cos(1.9), hx, hy, hz, -1.9);
    const rb = (await this.assets.model('rabbit')).scene;
    for (const [x, z] of [
      [D.x + 2.4, D.z + 1.6],
      [D.x - 4, D.z + 3],
      [15.8, -17.4],
      [-9.4, -37.6],
      [10, -62],
    ] as P2[]) {
      const o = new THREE.Group(),
        c = rb.clone(true);
      this.mats.generated(c, { rough: 0.9 });
      o.add(c);
      o.position.set(x, this.terrain.height(x, z), z);
      this.scene.add(o);
      this.rabbits.push({ o, home: [x, z], t: r() * 3, from: [x, z], to: [x, z], hop: 1 });
    }
    // four village cats in hiding, none of them ginger; the first and the third are met asleep
    for (const [i, [x, z, ry, coat, s]] of (
      [
        [-15.4, -21.6, 0.5, 'silver', 0.92],
        [33.4, -11.2, -1.2, 'snow', 0.95],
        [-3.0, -78.6, -0.5, 'ivory', 0.88],
        [47.2, -40.6, -2.2, 'blue', 0.98],
      ] as [number, number, number, CoatName, number][]
    ).entries()) {
      const m = await CatModel.load(this.assets, this.q.shells, coat);
      const y = this.terrain.height(x, z);
      m.root.position.set(x, y, z);
      m.root.rotation.y = ry;
      m.root.scale.setScalar(s);
      m.snap(i % 2 ? 'Sit' : 'Sleep');
      m.eyesClosed = i % 2 ? 0 : 1;
      for (const mt of m.materials) worldPatch(mt);
      this.scene.add(m.root);
      this.hiddenCats.push({ m, home: V(x, y, z), ry });
    }
    // fireflies: a loose cloud in the clearing and a trail of lights towards the hidden path
    const fp: number[] = [],
      fsd: number[] = [];
    for (let i = 0; i < 120; i++) {
      const lead = i > 52;
      let x: number, z: number;
      if (lead) {
        const t = ((i - 53) / 66) * 1.02,
          L = spline(
            [
              [D.x - 2, D.z - 1],
              [-40, -59],
              [-47, -61.4],
              [-53, -59],
            ],
            0.6,
          ),
          p = L[Math.min(L.length - 1, Math.floor(t * L.length))];
        x = p[0] + (r() - 0.5) * 1.5;
        z = p[1] + (r() - 0.5) * 1.5;
      } else {
        x = D.x + (r() - 0.5) * 15;
        z = D.z + (r() - 0.5) * 13;
      }
      fp.push(x, this.terrain.height(x, z) + 0.35 + r() * 1.7, z);
      fsd.push(r(), lead ? 1 : 0);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
    fg.setAttribute('sd', new THREE.Float32BufferAttribute(fsd, 2));
    const fu = { uTime: WU.uTime, uH: this.fx.u.uH, uAmt: { value: 1 }, uLead: { value: 0.75 } };
    this.scene.add(
      Object.assign(
        new THREE.Points(
          fg,
          new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            uniforms: fu,
            vertexShader:
              'attribute vec2 sd; uniform float uTime, uH, uAmt, uLead; varying float a; varying float k; void main(){ float t = uTime * .5 + sd.x * 60.0; vec3 p = position + vec3(sin(t * .9), sin(t * 1.3 + 2.0) * .5, cos(t * .7)) * .55; vec4 mv = viewMatrix * vec4(p, 1.0); a = (.35 + .65 * pow(.5 + .5 * sin(t * 2.3), 2.0)) * uAmt * mix(1.0, uLead, sd.y); k = sd.y; gl_PointSize = clamp(uH * projectionMatrix[1][1] * .10 / -mv.z, 2.0, 40.0); gl_Position = projectionMatrix * mv; }',
            fragmentShader:
              'varying float a; varying float k; void main(){ float d = length(gl_PointCoord - .5) * 2.0; float g = exp(-d * d * 5.0) + exp(-d * d * 60.0) * 3.0; gl_FragColor = vec4(mix(vec3(.72, 1.0, .25), vec3(1.0, .74, .26), k) * g * a * smoothstep(1.0, .7, d), 1.0); }',
          }),
        ),
        { frustumCulled: false, renderOrder: 5 },
      ),
    );
    this.fireflies = { u: fu };
    this.glow.add(D.x, -2.6, D.z, 7, 0xb8e060, 0.42, 'forest');
    this.glow.add(D.x - 9, -2, D.z - 3, 6, 0xffcc66, 0.34, 'forest');
    const cab = (await this.assets.model('cottage1')).scene.clone(true);
    this.mats.generated(cab, { rough: 0.85, glow: this.pw('cabin') });
    cab.position.set(W.cabin.x, W.cabin.y - 0.05, W.cabin.z);
    this.shut('cabin', 'cabin', W.cabin.x, W.cabin.y - 0.05, W.cabin.z, 0.55);
    cab.rotation.y = 0.55;
    this.scene.add(cab);
    // one looked through the open gable into the forest behind: boards close it, just behind the beams
    const wall = new THREE.Mesh(gable(3.9, 1.56), this.mats.get('plank'));
    wall.position.set(0.07, 3.16, 0.5);
    wall.receiveShadow = true;
    cab.add(wall);
    // needles for the smooth garland over the door, and the left half it never had; it hangs on a cord of its own there
    const right = [0.06, 2.49, 0.3, 2.59, 0.6, 2.64, 0.9, 2.6, 1.14, 2.46, 1.32, 2.22, 1.45, 1.9, 1.5, 1.55, 1.42, 1.2, 1.28, 0.9],
      hang = (l: number[], cz: number): THREE.Vector3[] => l.filter((_, k) => k % 2 === 0).map((lx, k) => V(lx, l[k * 2 + 1], cz)),
      left = hang([0.12, 2.5, 0.0, 2.38, -0.1, 2.2, -0.17, 1.95, -0.2, 1.6, -0.16, 1.25, -0.08, 0.95], 0.98),
      cord = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(left), 20, 0.05, 6), this.mats.get('wreath'));
    ensureColor(cord.geometry);
    cab.add(cord);
    cab.updateMatrixWorld(true);
    this.scenery.many(
      sprig(),
      [...needles(hang(right, 0.93), 0.08, 42, 1.1, 5), ...needles(left, 0.03, 60, 1.1, 6)].map((m) => m.premultiply(cab.matrixWorld)),
      { material: () => this.mats.get('sprigN'), shadow: false },
    );
    // walls and chimney, measured from the model
    P.box(W.cabin.x - 0.7, W.cabin.y + 1.6, W.cabin.z - 1.14, 2.34, 2.1, 2.03, 0.55);
    P.box(W.cabin.x + 0.81, W.cabin.y + 1.9, W.cabin.z - 3.37, 0.22, 2.4, 0.32, 0.55);
    // the lantern and the bowl beside the steps
    P.box(W.cabin.x - 0.62 * Math.cos(0.55) + 1.02 * Math.sin(0.55), W.cabin.y + 0.36, W.cabin.z + 0.62 * Math.sin(0.55) + 1.02 * Math.cos(0.55), 0.55, 0.4, 0.33, 0.55); // prettier-ignore
    this.glow.add(W.cabin.x + 1.9, W.cabin.y + 1.4, W.cabin.z + 3.4, 5.6, 0xffa04a, 2.0, 'cabin');
  }

  /* ---------------------------------------------------------------- the card in the woods and the golden trail (Proverbs 16:9) */
  private async secret(): Promise<void> {
    const c = W.cabin,
      ex = c.x + 4.6,
      ez = c.z + 3.7,
      ey = this.terrain.height(ex, ez),
      g = new THREE.Group(),
      u = { uMelt: { value: 0 }, tCard: { value: await this.assets.texture('card', {}) }, tFrost: { value: this.mats.texture('frost') } },
      card = new THREE.MeshStandardMaterial({ roughness: 0.6 });
    patch(card, 'easel', (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = inject(s.vertexShader, '#include <common>', '#include <common>\nvarying vec2 vQ;');
      s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvQ = uv;');
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <common>',
        '#include <common>\nvarying vec2 vQ; uniform sampler2D tCard, tFrost; uniform float uMelt;',
      );
      s.fragmentShader = inject(
        s.fragmentShader,
        '#include <emissivemap_fragment>',
        '{ vec3 c = texture2D(tCard, vQ).rgb; c = pow(c, vec3(2.2)); float f = texture2D(tFrost, vQ * vec2(1.6, .9)).r, n = f * .5 + .5 - length((vQ - .5) * vec2(1.2, 1.0)); float k = smoothstep(0.0, .25, uMelt * 1.5 - (1.0 - n)); vec3 ice = vec3(.42, .52, .78) * (.45 + f); diffuseColor.rgb = mix(ice, c, k); totalEmissiveRadiance += mix(vec3(0.0), c * .62, k) + vec3(1.0, .75, .35) * (1.0 - abs(k * 2.0 - 1.0)) * .5 * step(.01, uMelt); }',
      );
    });
    worldPatch(card);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.5, (1.5 * 941) / 1672), card);
    m.position.set(0, 1.02, 0.045);
    // the picture and the two front legs lean back a little, onto the third leg behind them
    const lean = 0.09,
      front = new THREE.Group();
    front.rotation.x = -lean;
    front.add(m);
    g.add(front);
    const wb = (w: number, h: number, d: number, x: number, y: number, z: number, n: string, rz = 0, rx = 0, to = front): void => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.mats.get(n));
      b.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(72).fill(1), 3));
      b.position.set(x, y, z);
      b.rotation.set(rx, 0, rz);
      b.castShadow = b.receiveShadow = true;
      to.add(b);
    };
    for (const s of [-1, 1]) {
      wb(0.1, 1.05, 0.09, s * 0.79, 1.02, 0.02, 'gold');
      wb(1.68, 0.1, 0.09, 0, 1.02 + s * 0.47, 0.02, 'gold');
      wb(0.08, 1.9, 0.07, s * 0.55, 0.85, -0.067, 'beam', s * 0.1);
    }
    wb(1.3, 0.07, 0.14, 0, 0.5, 0.03, 'beam');
    // the third leg hangs on a bar between the other two, hidden behind the picture, and stands in the snow well behind them
    wb(0.98, 0.08, 0.05, 0, 1.42, -0.067, 'beam');
    const size = 1.12,
      turn = 0.35,
      back = 0.85,
      hinge = V(0, 1.42, -0.125).applyEuler(front.rotation),
      foot = V(0, (this.terrain.height(ex - Math.sin(turn) * back * size, ez - Math.cos(turn) * back * size) - ey) / size - 0.07, -back),
      mid = hinge.clone().add(foot).multiplyScalar(0.5);
    wb(0.08, hinge.distanceTo(foot) + 0.08, 0.07, 0, mid.y, mid.z, 'beam', 0, Math.atan2(hinge.z - foot.z, hinge.y - foot.y), g);
    // the picture is a thin sheet that only has a front: a board behind it, with the bars that hold every painting from the back
    wb(1.54, 0.9, 0.02, 0, 1.02, 0.012, 'plank');
    for (const s of [-1, 1]) {
      wb(0.07, 0.86, 0.035, s * 0.71, 1.02, -0.015, 'beam');
      wb(1.42, 0.07, 0.035, 0, 1.02 + s * 0.39, -0.015, 'beam');
    }
    wb(0.07, 0.78, 0.03, 0, 1.02, -0.013, 'beam');
    g.position.set(ex, ey, ez);
    g.rotation.y = turn;
    g.scale.setScalar(size);
    this.scene.add(g);
    this.easel = { mesh: m, u };
    this.physics.box(ex, ey + 0.8, ez, 0.92, 0.85, 0.22, turn);
    this.physics.box(ex - Math.sin(turn) * 0.62, ey + 0.4, ez - Math.cos(turn) * 0.62, 0.08, 0.45, 0.38, turn); // the third leg
    // slanting sunlight between the trunks, visible only once the trail is entered
    const su = { uAmt: { value: 0 }, uTime: WU.uTime },
      sg = new THREE.Group(),
      r = rng(12),
      mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: su,
        vertexShader:
          'attribute float ground; varying vec2 v; varying vec3 w; varying float h; void main(){ v = uv; h = position.y - ground; vec4 p = modelMatrix * vec4(position, 1.0); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
        fragmentShader:
          'varying vec2 v; varying vec3 w; varying float h; uniform float uAmt, uTime; void main(){ float e = pow(max(0.0, sin(v.x * 3.14159)), 1.6), f = smoothstep(0.0, .25, v.y) * smoothstep(1.0, .55, v.y) * smoothstep(0.0, 1.5, h); float n = .72 + .28 * sin(w.x * 1.7 + uTime * .35) * sin(w.z * 1.3 - uTime * .2); float d = smoothstep(.8, 3.5, distance(w, cameraPosition)); gl_FragColor = vec4(vec3(1.0, .74, .32) * e * f * n * d * uAmt * .30, 1.0); }',
      });
    // all shafts are one mesh; every vertex knows the ground below it, so the light melts into the snow instead of cutting it
    const at = new THREE.Object3D(),
      c0 = V(0, 0, 0),
      pos: number[] = [],
      uv: number[] = [],
      ground: number[] = [],
      idx: number[] = [];
    for (const p of spline(TRAIL, 1.5))
      for (let k = 0; k < 2; k++) {
        const w = 0.7 + r() * 1.3,
          o = ground.length;
        at.position.set(p[0] + (r() - 0.5) * 4, -2.2 + 3.4, p[1] + (r() - 0.5) * 3);
        at.rotation.set(0, r() * Math.PI, 0.42 + r() * 0.12);
        at.updateMatrix();
        for (let j = 0; j <= 5; j++)
          for (const s of [0, 1]) {
            c0.set((s - 0.5) * w, (j / 5 - 0.5) * 9, 0).applyMatrix4(at.matrix);
            pos.push(c0.x, c0.y, c0.z);
            uv.push(s, j / 5);
            ground.push(this.terrain.height(c0.x, c0.z));
          }
        for (let j = 0; j < 10; j += 2) idx.push(o + j, o + j + 1, o + j + 3, o + j, o + j + 3, o + j + 2);
      }
    const beams = new THREE.BufferGeometry();
    beams.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    beams.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    beams.setAttribute('ground', new THREE.Float32BufferAttribute(ground, 1));
    beams.setIndex(idx);
    sg.add(Object.assign(new THREE.Mesh(beams, mat), { renderOrder: 6 }));
    sg.visible = false;
    this.scene.add(sg);
    this.shafts = { u: su, group: sg };
    for (const p of spline(TRAIL, 3)) this.glow.add(p[0], -1.2, p[1], 6.2, 0xffc878, 0.55, 'trail');
    this.glow.set('trail', 0);
  }

  private async starSpots(): Promise<void> {
    const h = (x: number, z: number, u = 0.55): THREE.Vector3 => V(x, this.terrain.height(x, z) + u, z),
      L: StarSpot[] = [
        { id: 'home', name: '집', p: V(3.6, 1.05, 7.3) },
        { id: 'tree', name: '트리', p: V(W.plaza.x - 0.6, G + 0.95, W.plaza.z - 2.45) },
        { id: 'belfry', name: '종탑', p: V(W.church.x + 4.6, W.church.y + 0.6, W.church.z + 3.3) },
        { id: 'forest', name: '소나무 숲', p: h(-39.4, -50.6) },
        { id: 'lake', name: '호수', p: V(50, W.lake.y + 0.55, -70) },
        { id: 'cabin', name: '오두막', p: h(W.cabin.x - 4.6, W.cabin.z - 1.6) },
        { id: 'trail', name: '황금빛 오솔길', p: h(-72.4, -56.7) },
      ];
    this.stars.push(...L);
    const src = await this.node('props', 'star');
    for (const s of L) {
      const o = this.take(src, { x: s.p.x, z: s.p.z, y: s.p.y, s: 0.34 }, this.pw(`star:${s.id}`), false);
      this.starMeshes.set(s.id, o);
      this.glow.add(s.p.x, s.p.y, s.p.z, 2.3, 0xffc65e, s.id === 'home' ? 0.42 : 1.4, `star:${s.id}`); // in a corner of the room its light would climb the walls as a stripe
    }
  }
  /** The land beyond the rim: valleys, distant woods, mountains and a few lights. */
  private async backdrop(land: Land): Promise<void> {
    await this.rest(true);
    const O = (this.outland = new Outland(this.gl, this.sky.u.uMoon.value, this.mats.texture('snow_n'), this.q)),
      pines = await Promise.all(PINES.map(([n]) => this.node('trees', n)));
    await this.rest(true);
    await O.plant(pines, this.mats.texture('sprig'), this.rest, this.woods, land.trees);
    this.scenery.pictures = O.nearby;
    this.scene.add(O.group);
    for (const s of O.slabs) this.scenery.slab(s.o, { geo: [s.o.geometry], err: [0] }, s.hull);
    this.scenery.air(...O.rest);
  }

  /* ---------------------------------------------------------------- doors, queries, per-frame */
  /** `x`: where the one stands for whom it opens; it swings away from him. */
  setHomeDoor(k: number, x = this.hero?.pos.x ?? 0): void {
    if (this.doorOpen === 0 && k > 0) this.doorSide = x < 4.6 ? 1 : -1;
    const angle = (q: number): number => -Math.PI / 2 + this.doorSide * q * 1.95,
      who = k > 0.04 ? this.meets(this.homeDoor, angle(k), 1.46) : 0;
    if (who === 2 && k > this.doorOpen && this.doorOpen < 0.85) {
      // it was still ajar towards him, for somebody on the other side: back into its frame, and then it swings away from him
      const q = Math.max(0, this.doorOpen - 2.5 * EASY);
      if (q > 0.04 && this.meets(this.homeDoor, angle(q), 1.46)) return;
      k = q;
    } else if (who === 2 || (who && k < this.doorOpen)) return;
    else if (who) k = Math.min(k, this.doorOpen + EASY);
    this.doorOpen = k;
    this.homeDoor.rotation.y = angle(k);
  }
  setChurchDoor(k: number): void {
    const [l, r] = this.churchDoors;
    const who = k > 0.04 ? Math.max(this.meets(l, -k * 1.75, 0.95), this.meets(r, k * 1.75, -0.95)) : 0;
    if (who === 2 || (who && k < this.churchOpen)) return;
    if (who) k = Math.min(k, this.churchOpen + EASY);
    this.churchOpen = k;
    l.rotation.y = -k * 1.75;
    r.rotation.y = k * 1.75;
  }
  /**
   * Would a door leaf (`w` wide, negative to the left) swing into somebody if it turned to `a`? 2 is the player's cat, for whom it
   * waits. 1 is anybody else: it does not close on them, but opening it nudges them aside, or a friend sitting outside would lock
   * the house.
   */
  private meets(o: THREE.Object3D, a: number, w: number): 0 | 1 | 2 {
    const p = o.position,
      far = (x: number, z: number, b: number): number => {
        const ux = Math.cos(b) * Math.sign(w),
          uz = -Math.sin(b) * Math.sign(w),
          t = clamp(x * ux + z * uz, 0, Math.abs(w));
        return Math.hypot(x - ux * t, z - uz * t);
      };
    let who: 0 | 1 = 0;
    for (const [i, c] of this.crowd.entries()) {
      const x = c.x - p.x,
        z = c.z - p.z;
      if (Math.abs(x) > 2.5 || Math.abs(z) > 2.5 || Math.abs(c.y - p.y) > 2) continue;
      const d = far(x, z, a);
      if (d >= c.r + 0.09 || d >= far(x, z, o.rotation.y)) continue;
      if (i < 2) return 2;
      who = 1;
    }
    return who;
  }
  /** Gives everything that moves by itself a body. The grid of ways is laid without them: they will be somewhere else in a moment. */
  private embody(): void {
    const S = this.solids,
      T = this.train;
    const leaves = [
      S.add(this.homeDoor, { half: [0.73, 1.1, 0.07], centre: [0.73, 1.1, 0.02], tag: 'door' }),
      ...this.churchDoors.map((d, i) => S.add(d, { half: [0.475, 1.25, 0.07], centre: [i ? -0.475 : 0.475, 1.25, 0.04], tag: 'door' })),
    ];
    for (const l of leaves) this.physics.leaves.add(l.m.collider.handle);
    // Engine and full cars are as high as their load, so that they cannot be climbed; the last car has free boards and takes the cat
    // along. Pieces that follow the curve close the gaps in between: whoever leans on the passing train feels one smooth side.
    const cars = this.loco.children,
      end = cars.length - 1,
      long = measure(cars[0]).max.z,
      top = measure(cars[1]).max.y,
      link = (back: number, half: number, high: number, wide: number): void => {
        const o = new THREE.Object3D();
        this.links.push({ o, back });
        this.onTrack(o, back);
        S.add(o, { half: [wide, high / 2, half], centre: [0, high / 2, 0], tag: 'train', ride: true });
      };
    for (const k of [-0.5, 0.5]) link(k * long, long / 2 + 0.01, top, 0.49);
    link((long + this.behind(1) - 0.75) / 2, 0.2, top, 0.48);
    for (let i = 1; i <= end; i++) {
      const high = i < end ? top : LOAD_Y;
      S.add(cars[i], { half: [0.47, high / 2, 0.76], centre: [0, high / 2, 0], tag: 'train', ride: true });
      if (i > 1) link((this.behind(i - 1) + this.behind(i)) / 2, 0.2, high, 0.48);
    }
    S.add(cars[end].children[1], { tag: 'train' });
    T.nose = long;
    T.tail = this.behind(end) + 0.86;
    S.add(this.snowman, { half: [0.47, 0.87, 0.43], centre: [0, 0.87, 0], tag: 'snowman' });
    S.add(this.deer.root, { half: [0.24, 0.72, 0.5], centre: [0.03, 0.72, -0.23], tag: 'deer' });
    this.deerHead = S.add(this.deer.root, { half: [0.2, 0.4, 0.28], centre: [0, 0.92, -0.05], on: () => this.deer.bow > 0.1, tag: 'deer' });
    // animals are taller than they look, so that nobody lands on their backs
    for (const r of this.rabbits) S.add(r.o, { half: [0.17, 0.5, 0.21], centre: [0, 0.5, 0], small: true, tag: 'rabbit' });
    for (const { m } of this.hiddenCats) {
      const up = (): boolean => postureOf(m.base) === 'stand' || postureOf(m.base) === 'loaf';
      S.add(m.root, { half: [0.17, 0.6, 0.48], centre: [0, 0.6, 0.08], small: true, on: up, tag: 'friend' });
      S.add(m.root, { half: [0.25, 0.6, 0.36], centre: [0.03, 0.6, 0], small: true, on: () => !up(), tag: 'friend' });
    }
    const lid = this.gift.lid,
      y = lid.position.y;
    S.add(lid, { on: () => Math.abs(lid.position.y - y) > 0.05 && lid.position.y < y + 0.4, tag: 'gift' });
  }
  private gather(): void {
    const l = this.crowd,
      h = this.hero,
      paws = WU.uPaws.value;
    let n = 0;
    if (h) paws[0].set(h.pos.x, h.pos.y, h.pos.z, h.yaw);
    for (let i = 0; i < Math.min(4, this.hiddenCats.length); i++) {
      const e = this.hiddenCats[i].m.root.matrixWorld.elements;
      paws[i + 1].set(e[12], e[13], e[14], Math.atan2(e[8], e[10]));
    }
    const put = (x: number, y: number, z: number, r: number): void => {
      const c = l[n++];
      if (!c) return;
      c.x = x;
      c.y = y;
      c.z = z;
      c.r = r;
    };
    if (h) {
      const s = Math.sin(h.yaw),
        c = Math.cos(h.yaw),
        b = h.bulk > 0.24;
      put(h.pos.x + s * (b ? 0 : 0.38), h.pos.y, h.pos.z + c * (b ? 0 : 0.38), b ? h.bulk : 0.2);
      put(h.pos.x - s * 0.18, h.pos.y, h.pos.z - c * 0.18, 0.2);
    }
    for (const { m } of this.hiddenCats) {
      const e = m.root.matrixWorld.elements; // the third column is where it looks
      put(e[12] + e[8] * 0.36, e[13], e[14] + e[10] * 0.36, 0.2);
      put(e[12] - e[8] * 0.18, e[13], e[14] - e[10] * 0.18, 0.2);
    }
    for (const { o } of this.rabbits) put(o.position.x, o.position.y, o.position.z, 0.2);
    put(this.snowman.position.x, this.snowman.position.y, this.snowman.position.z, 0.5);
  }
  /**
   * The other cats steer by themselves (cat/Pack); whatever they intend, in the end none of them stands in a fence or in the cat the
   * player leads. It gives way by a few centimetres per frame, and never pushes you.
   */
  giveWay(o: { pos: THREE.Vector3; yaw: number; m: CatModel }, dt: number): void {
    const P = this.physics,
      h = this.hero,
      p = o.pos,
      s = Math.sin(o.yaw),
      c = Math.cos(o.yaw);
    if (!h || Math.max(Math.abs(p.x - h.pos.x), Math.abs(p.z - h.pos.z)) > 14) return;
    let x = 0,
      z = 0;
    const hs = Math.sin(h.yaw),
      hc = Math.cos(h.yaw);
    for (const k of [0.36, -0.14, 0.36]) {
      const need = P.press(p.x + x + s * k, p.y + 0.45, p.z + z + c * k, 0.17, P.walls);
      x += P.n.x * need;
      z += P.n.z * need;
      if (Math.abs(p.y - h.pos.y) > 0.9) continue;
      for (const q of [0.38, 0.1, -0.18]) {
        const dx = p.x + x + s * k - h.pos.x - hs * q,
          dz = p.z + z + c * k - h.pos.z - hc * q,
          d = Math.hypot(dx, dz) || 1e-3,
          deep = 0.385 - d;
        if (deep <= 0) continue;
        x += (dx / d) * deep;
        z += (dz / d) * deep;
      }
    }
    const l = Math.hypot(x, z);
    if (l < 1e-4) return;
    const k = Math.min(1, ((1.6 + 1.2 * o.m.root.userData.v) * dt) / l);
    p.x += x * k;
    p.z += z * k;
    o.m.root.position.x += x * k;
    o.m.root.position.z += z * k;
    o.m.root.updateMatrixWorld(true);
  }
  /** Room for something round on the ground: nothing fixed there, nobody else and not between the rails. */
  roomFor(x: number, z: number, r: number, self: THREE.Object3D, rails = false): boolean {
    const N = this.nav,
      e = Math.max(0, r - 0.2);
    if (!N.isFree(x, z) || (e && !(N.isFree(x + e, z) && N.isFree(x - e, z) && N.isFree(x, z + e) && N.isFree(x, z - e)))) return false;
    if (!rails && Math.abs(Math.hypot(x - W.plaza.x, z - W.plaza.z) - W.rail) < 0.75 + r) return false;
    for (let i = 0; i < 2; i++) if (Math.hypot(this.crowd[i].x - x, this.crowd[i].z - z) < this.crowd[i].r + r + 0.06) return false;
    return this.solids.distance(x, z, self) > r + 0.06;
  }
  inside(p: THREE.Vector3): 'home' | 'church' | undefined {
    if (Math.abs(p.x) < 4.55 && p.z > 0.05 && p.z < 7.95 && p.y > -0.3 && p.y < 5) return 'home';
    const c = W.church;
    if (Math.abs(p.x - c.x) < 3.35 && Math.abs(p.z - c.z) < 4.6 && p.y > c.y - 0.3 && p.y < c.y + 5) return 'church';
    return undefined;
  }
  surface(x: number, y: number, z: number): Surface {
    const ins = this.inside(V(x, y + 0.1, z));
    if (ins) return 'wood';
    if (waterD(x, z) < 1.2 && y < W.lake.y + 0.16) return 'ice';
    if (y > this.terrain.height(x, z) + 0.1) return 'wood';
    const [a, , b] = this.terrain.maskAt(x, z);
    return b > 0.45 ? 'earth' : a > 0.5 ? 'stone' : 'snow';
  }
  /** Where one would stand out in the open: on the snow, or on the ice above the basin. */
  floorAt(x: number, z: number): number {
    return Math.max(this.terrain.height(x, z), waterD(x, z) < 1.5 ? W.lake.y : -Infinity);
  }
  /** Where light lies that falls on (x, z) from a little above `y`: boards, planks, sleepers, ice or snow. */
  bedAt(x: number, y: number, z: number): number | undefined {
    const f = this.physics.bed(x, y + 0.5, z, 1.8);
    // the sleepers of the railway have no body of their own
    return f !== undefined && f < G + 0.1 && Math.abs(Math.hypot(x - W.plaza.x, z - W.plaza.z) - W.rail) < 0.5 ? f + 0.1 : f;
  }
  /** Where a way begins for somebody at `p`: under the bridge beside it, for the walk grid only knows the bridge above him. */
  wayFrom(p: THREE.Vector3): P2 {
    const [along, across] = onBridge(p.x, p.z);
    if (Math.abs(along) > 3 || Math.abs(across) > 1.7 || p.y > W.lake.y + 0.4) return [p.x, p.z];
    const out = (across < 0 ? -2 : 2) - across;
    return [p.x + out * Math.sin(W.bridge.ry), p.z + out * Math.cos(W.bridge.ry)];
  }
  /**
   * The same for somebody who has to find it on his own feet: straight out or a little towards the middle, wherever no post stands in
   * between and the rest of the way (`left`) is the shortest.
   */
  wayOut(p: THREE.Vector3, left: (x: number, z: number) => number): P2 {
    const plain = this.wayFrom(p),
      [along, across] = onBridge(p.x, p.z),
      s = Math.sin(W.bridge.ry),
      c = Math.cos(W.bridge.ry),
      o = { x: p.x, y: p.y, z: p.z };
    if (plain[0] === p.x && plain[1] === p.z) return plain;
    // with room for the whole cat, or with a little less for one that leans against a post
    for (const r of [0.21, 0.17, 0.12]) {
      let best: P2 | undefined,
        bd = Infinity;
      o.y = p.y + 0.06 + r;
      for (const side of [-2 - across, 2 - across])
        for (let k = 0; k < 5; k++) {
          const on = -Math.sign(along) * k * 0.7,
            l = Math.hypot(side, on),
            x = on * c + side * s,
            z = side * c - on * s,
            d = l + left(p.x + x, p.z + z);
          if (d >= bd || this.physics.sweep(o, { x: x / l, y: 0, z: z / l }, l, r, true) < l) continue;
          best = [p.x + x, p.z + z];
          bd = d;
        }
      if (best) return best;
    }
    return plain;
  }
  /** Free space around a point before the first branches begin. */
  roomAt(x: number, z: number): number {
    let d = Infinity;
    for (const p of this.pines) d = Math.min(d, Math.hypot(x - p.x, z - p.z) - p.r);
    return d;
  }
  onLake(x: number, z: number): boolean {
    return lakeD(x, z) < 0.4;
  }
  ringBell(): void {
    this.bellVel += 5.2;
  }
  private eye = V(0, 0, 0);
  private lit = V(0, 0, 0);

  update(dt: number, cam: THREE.PerspectiveCamera, focus: THREE.Vector3, height: number): void {
    this.time += dt;
    WU.uTime.value = this.time;
    WU.uCat.value.copy(focus);
    this.fx.u.uH.value = height / 2;
    if (this.outland) this.outland.uH.value = height / 2;
    if (this.snow) {
      this.snow.u.uH.value = height / 2;
      this.snow.u.uC.value.copy(cam.position).addScaledVector(cam.getWorldDirection(this.eye), 9);
    }
    this.fx.update(dt); // moonlight follows the cat in texel-sized steps so shadows do not crawl
    const sp = this.moon.shadow.camera.right * 2,
      tx = sp / this.q.shadows,
      f = this.moon.target.position;
    f.set(Math.round(focus.x / tx) * tx, Math.round(focus.y / tx) * tx, Math.round(focus.z / tx) * tx);
    this.moon.position.copy(f).addScaledVector(this.sky.u.uMoon.value, 45);
    const sun = WU.uSun.value;
    // the moon goes over into the sun: the light turns as fast as it changes its colour, and never jumps
    if (sun > 0)
      this.moon.position
        .sub(f)
        .normalize()
        .lerp(this.eye.set(-26, 24, 9).normalize(), sun)
        .setLength(lerp(45, 36.5, sun))
        .add(f);
    this.moon.color.setRGB(lerp(0.55, 1.0, sun), lerp(0.61, 0.66, sun), lerp(0.94, 0.27, sun));
    this.moon.intensity = lerp(0.92, 4.4, sun);
    this.hemi.intensity = lerp(0.95, 1.5, sun);
    this.hemi.color.setRGB(lerp(0.115, 0.9, sun), lerp(0.19, 0.62, sun), lerp(0.68, 0.34, sun));
    this.hemi.groundColor.setRGB(lerp(0.07, 0.35, sun), lerp(0.08, 0.22, sun), lerp(0.22, 0.1, sun));
    const h = this.trainHead,
      dc = Math.hypot(focus.x - h.x, focus.z - h.z),
      dir = V(-Math.sin(this.train.a), 0, Math.cos(this.train.a));
    this.gather();
    this.drive(dt);
    this.placeTrain();
    if (Math.random() < dt * 5 * this.train.v && dc < 40)
      this.fx.emit({
        p: V(h.x + dir.x * 0.7, G + 1.55, h.z + dir.z * 0.7),
        v: V((Math.random() - 0.5) * 0.2, 0.75, (Math.random() - 0.5) * 0.2),
        life: 2.6,
        size: [0.12, 0.75],
        color: new THREE.Color(0.42, 0.42, 0.55),
        alpha: 0.42,
        drag: 0.5,
      });
    this.bellVel += (-this.bellSwing * 17 - this.bellVel * 0.42) * dt;
    this.bellSwing = clamp(this.bellSwing + this.bellVel * dt, -0.95, 0.95);
    this.bell.rotation.x = this.bellSwing;
    for (const s of this.school) {
      s.a += s.s * dt;
      s.o.position.set(s.cx + Math.cos(s.a) * s.r, W.lake.y - 0.1, s.cz + Math.sin(s.a) * s.r * 0.7);
      s.o.rotation.y = -s.a + (s.s > 0 ? 0 : Math.PI);
      s.o.visible = false;
    }
    for (const [id, o] of this.starMeshes)
      if (o.visible) {
        o.rotation.y = this.time * 1.1;
        o.position.y = this.stars.find((s) => s.id === id)!.p.y + Math.sin(this.time * 1.8) * 0.06;
      }
    const D = this.deer,
      bow = D.bow;
    D.neck.quaternion.copy(D.neckQ);
    D.head.quaternion.copy(D.headQ);
    D.neck.rotateX(bow * 1.12 + Math.sin(this.time * 0.6) * 0.05 * (1 - bow));
    D.head.rotateX(-bow * 0.28 + Math.sin(this.time * 0.9 + 1) * 0.05);
    this.deerHead.c.z = lerp(-0.05, 0.56, bow);
    for (const r of this.rabbits) this.hop(r, dt, focus);
    {
      const f = cam.getWorldDirection(this.eye);
      for (const c of this.hiddenCats) {
        const p = c.m.root.position,
          dx = p.x - cam.position.x,
          dy = p.y - cam.position.y,
          dz = p.z - cam.position.z,
          d = Math.hypot(dx, dy, dz);
        c.m.root.visible = d < this.catsTo && (d < 2.5 || (dx * f.x + dy * f.y + dz * f.z) / d > 0.45);
        if (!c.m.root.visible) continue;
        c.m.lod(d);
        c.m.glow(this.inside(p) ? 0 : 1 - WU.uSun.value, dt);
      }
    }
    if (this.spot && this.q.spot) {
      let best = 1e9;
      for (const [x, z] of LAMPS) {
        const d = (x - focus.x) ** 2 + (z - focus.z) ** 2;
        if (d < best) {
          best = d;
          this.lit.set(x, 0, z);
        }
      }
      const d = Math.sqrt(best),
        y = this.terrain.height(this.lit.x, this.lit.z) + 2.65;
      this.spot.position.set(this.lit.x, y, this.lit.z);
      this.spot.target.position.copy(focus);
      this.spot.intensity = 26 * smooth(8.5, 4.5, d) * smooth(0.25, 1.1, d) * this.glow.get('lamps') * (this.inside(focus) ? 0 : 1);
    }
    this.scenery.update(dt, cam, height, this.inside(cam.position), this.nearIce(cam) < 15 ? W.lake.y : undefined, focus);
    // the light set never changes at run time (that would recompile every material); only the shadow maps rest
    this.tick++;
    this.moon.shadow.autoUpdate = false;
    if ((this.moon.shadow.needsUpdate = this.tick % 2 === 0))
      this.scenery.shine(f, this.eye.copy(this.moon.position).sub(f).normalize(), this.moon.shadow.camera.right);
    if (this.spot) {
      this.spot.shadow.autoUpdate = false;
      this.spot.shadow.needsUpdate = this.tick < 3 || (this.tick % 2 === 1 && this.spot.intensity > 0.05);
    }
    this.glow.update(
      this.gl,
      this.time,
      Math.hypot(focus.x, focus.z - 4) < 14 || Math.hypot(focus.x - W.church.x, focus.z - W.church.z) < 10,
    );
  }
  private tick = 0;
  /** Static scenery keeps its matrices; only moving pieces are recomputed each frame. */
  private freeze(): void {
    const live = this.moving();
    this.scene.updateMatrixWorld(true);
    const walk = (o: THREE.Object3D): void => {
      for (const c of o.children) {
        if (live.has(c)) continue;
        c.matrixAutoUpdate = false;
        walk(c);
      }
    };
    walk(this.scene);
  }
  private moving(): Set<THREE.Object3D> {
    const live = new Set<THREE.Object3D>([
      this.homeDoor,
      ...this.churchDoors,
      this.bell,
      ...this.oranges,
      this.snowman,
      this.deer.root,
      ...this.rabbits.map((r) => r.o),
      this.gift.lid,
      this.loco,
      ...this.hiddenCats.map((h) => h.m.root),
      this.fish,
      ...this.school.map((s) => s.o),
      ...this.starMeshes.values(),
      this.moon,
      this.moon.target,
      this.sky.mesh,
    ]);
    if (this.spot) {
      live.add(this.spot);
      live.add(this.spot.target);
    }
    for (const c of this.loco.children) live.add(c);
    return live;
  }
  private hop(r: World['rabbits'][number], dt: number, cat: THREE.Vector3): void {
    r.t -= dt;
    const p = r.o.position;
    if (r.hop >= 1 && r.t < 0) {
      const near = Math.hypot(cat.x - p.x, cat.z - p.z);
      let a = Math.random() * TAU,
        L = 0.5 + Math.random() * 0.5;
      if (near < 2.6) {
        a = Math.atan2(p.z - cat.z, p.x - cat.x) + (Math.random() - 0.5);
        L = 1.1;
        r.t = 0.02;
      } else {
        r.t = 0.5 + Math.random() * 3.2;
        if (Math.hypot(p.x - r.home[0], p.z - r.home[1]) > 4.5) a = Math.atan2(r.home[1] - p.z, r.home[0] - p.x);
      }
      // straight on if there is room, or past whatever stands there
      for (const turn of DODGE) {
        const c = Math.cos(a + turn) * L,
          s = Math.sin(a + turn) * L;
        if (!this.roomFor(p.x + c, p.z + s, 0.2, r.o) || !this.roomFor(p.x + c * 0.5, p.z + s * 0.5, 0.2, r.o)) continue;
        r.from = [p.x, p.z];
        r.to = [p.x + c, p.z + s];
        r.hop = 0;
        break;
      }
    }
    if (r.hop < 1) {
      r.hop = Math.min(1, r.hop + dt * 2.9);
      const k = r.hop;
      p.x = lerp(r.from[0], r.to[0], k);
      p.z = lerp(r.from[1], r.to[1], k);
      p.y = this.floorAt(p.x, p.z) + Math.sin(k * Math.PI) * 0.24;
      const a = Math.atan2(r.to[0] - r.from[0], r.to[1] - r.from[1]);
      r.o.rotation.y = dampAngle(r.o.rotation.y, a, 12, dt);
      const s = Math.sin(k * Math.PI);
      r.o.scale.set(1 - s * 0.05, 1 + s * 0.08, 1 + s * 0.08);
    } else {
      const b = 1 + Math.sin(this.time * 3 + r.home[0]) * 0.012;
      r.o.scale.set(1, b, 1);
    }
  }

  private surfacePlane = new THREE.Plane();
  /** Metres from the lens to the nearest ice that mirrors the village; none on devices without mirrors, below the ice or indoors. */
  private nearIce(cam: THREE.Camera): number {
    const { x, y, z } = cam.position;
    if (!this.reflect || y < W.lake.y + 0.05 || this.inside(cam.position)) return Infinity;
    return Math.min(lakeD(x, z), Math.hypot(x - POND.x, z - POND.z) - POND.r);
  }
  /** Planar reflection of the village on the ice; only rendered close to the water and on capable devices. */
  renderReflection(cam: THREE.PerspectiveCamera): void {
    const R = this.reflect;
    if (!R) return;
    const far = this.nearIce(cam),
      seen = far < 15;
    // the mirror image comes up gradually on the way to the water instead of being switched on
    this.lakeU.uReflOn.value = seen ? smooth(15, 10, far) : 0;
    if (!seen) return;
    const y = W.lake.y,
      c = R.cam;
    c.copy(cam, false);
    c.projectionMatrix.copy(cam.projectionMatrix);
    const p = cam.getWorldPosition(V(0, 0, 0)),
      d = cam.getWorldDirection(V(0, 0, 0)),
      u = UP.clone().applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
    c.position.set(p.x, 2 * y - p.y, p.z);
    c.up.set(u.x, -u.y, u.z).negate();
    c.up.set(-u.x, u.y, -u.z);
    const t = V(p.x + d.x, 2 * y - p.y - d.y, p.z + d.z);
    c.up.set(-u.x, u.y, -u.z).normalize();
    c.lookAt(t);
    c.updateMatrixWorld();
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    this.lakeU.uReflM.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(c.projectionMatrix)
      .multiply(c.matrixWorldInverse);
    // What lies under water is cut off by leaning the near plane onto the surface (Lengyel's oblique frustum). A clipping plane
    // would need a second program for every material, half a hundred of them compiled at the first sight of the ice.
    const e = c.projectionMatrix.elements,
      s = this.surfacePlane.set(UP, -(y + 0.02)).applyMatrix4(c.matrixWorldInverse),
      n = s.normal,
      k = 2 / ((n.x * (Math.sign(n.x) + e[8])) / e[0] + (n.y * (Math.sign(n.y) + e[9])) / e[5] - n.z + (s.constant * (1 + e[10])) / e[14]);
    e[2] = n.x * k;
    e[6] = n.y * k;
    e[10] = n.z * k + 1;
    e[14] = s.constant * k;
    const vis = [this.fx.points, this.snow.points, this.prints.mesh, this.lake, this.lead.arrows, this.lead.shaft].filter((o) => o.visible);
    vis.forEach((o) => (o.visible = false));
    const au = this.gl.shadowMap.autoUpdate;
    this.gl.shadowMap.autoUpdate = false;
    this.lakeU.tRefl.value = null;
    this.gl.setRenderTarget(R.rt);
    this.gl.clear();
    this.gl.render(this.scene, c);
    this.gl.shadowMap.autoUpdate = au;
    vis.forEach((o) => (o.visible = true));
    this.lakeU.tRefl.value = R.rt.texture;
    this.gl.setRenderTarget(null);
  }
}
