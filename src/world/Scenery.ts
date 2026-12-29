import * as THREE from 'three';
import type { QualitySettings } from '../config';
import { meshesOf } from '../core/Assets';
import { clonePatched } from '../core/patch';
import { clamp } from '../core/util';
import {
  bandPatch,
  fadeIn,
  fadeOut,
  fadePatch,
  indexOf,
  isPlain,
  isRooted,
  merge,
  isLandmark,
  paintOf,
  relist,
  surfMaterial,
  Thinner,
  type Part,
  type Shape,
} from './Detail';
import type { Power } from './Materials';
import type { Tile } from './Tiles';
import { View, type Gate, type Place, type Room } from './View';

/** Layer of what only throws shadows: coarse stand-ins for the still scenery. The lens never sees them. */
export const SHADE = 2;

export interface Tree {
  x: number;
  y: number;
  z: number;
  /** Kind, size and turn. */
  k: number;
  s: number;
  ry: number;
}
interface Wanted {
  src: THREE.Object3D;
  at: THREE.Matrix4[];
  material: (m: THREE.Mesh) => THREE.Material;
  shadow: boolean;
  plant: boolean;
  least: number;
  melts: boolean;
  power?: Power;
  name: string;
}
/** Everything World knows about its things and Scenery has to. */
export interface Plan {
  scene: THREE.Scene;
  /** Moved, turned or hidden by somebody else. */
  live: Set<THREE.Object3D>;
  /** Of those, what hangs in a wall and is seen from both sides. */
  doors: Set<THREE.Object3D>;
  /** Not to be touched. */
  leave: Set<THREE.Object3D>;
  /** Groups whose children are things of their own. */
  sets: THREE.Object3D[];
  /** Buildings one can go into: which triangle belongs to the room, to the wall with the window, to the outside. */
  shells: Map<THREE.Object3D, { room: Room; side: (x: number, y: number, z: number, material: string) => 'in' | 'both' | 'out' }>;
  roomOf: (x: number, y: number, z: number) => Room | undefined;
  power: WeakMap<THREE.Object3D, Power>;
  low: { bushy: THREE.Object3D; tall: THREE.Object3D; height: number };
  rest: () => Promise<void>;
}

/* ------------------------------------------------------------------ many of a kind */
/** Instances that share their draw calls. Every frame it is told which of them are to be seen; only a change is sent on. */
class Batch {
  readonly meshes: THREE.InstancedMesh[] = [];
  private all: number[] = [];
  private src = new Float32Array(0);
  private attr!: THREE.InstancedBufferAttribute;
  private ids = new Int32Array(0);
  private n = 0;
  private was = -1;
  private changed = true;
  add(m: THREE.Matrix4): number {
    m.toArray(this.all, this.all.length);
    return this.all.length / 16 - 1;
  }
  private fades?: { now: Float32Array; attr: THREE.InstancedBufferAttribute };
  /** `melts`: each instance can be there in part (fadePatch). */
  build(parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[], name: string, melts = false): this {
    this.src = Float32Array.from(this.all);
    this.all = [];
    this.ids = new Int32Array(this.src.length / 16).fill(-1);
    this.attr = new THREE.InstancedBufferAttribute(this.src.slice(), 16).setUsage(THREE.DynamicDrawUsage);
    if (melts) {
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(this.ids.length).fill(1), 1).setUsage(THREE.DynamicDrawUsage);
      this.fades = { now: new Float32Array(this.ids.length).fill(1), attr };
    }
    for (const p of parts) {
      const geo = this.fades ? relist(p.geo, indexOf(p.geo)).setAttribute('aFade', this.fades.attr) : p.geo,
        m = new THREE.InstancedMesh(geo, p.mat, 0);
      m.instanceMatrix = this.attr;
      m.boundingSphere = new THREE.Sphere();
      m.count = Math.min(1, this.ids.length); // so that it can be warmed up
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.receiveShadow = true;
      m.name = name;
      this.meshes.push(m);
    }
    return this;
  }
  push(id: number, fade = 1): void {
    if (this.ids[this.n] !== id) {
      this.ids[this.n] = id;
      this.changed = true;
    }
    if (this.fades && this.fades.now[this.n] !== fade) {
      this.fades.now[this.n] = fade;
      this.changed = true;
    }
    this.n++;
  }
  flush(): void {
    const n = this.n;
    this.n = 0;
    if (n === this.was && !this.changed) return;
    if (this.changed && n) {
      const a = this.attr.array as Float32Array,
        s = this.src;
      for (let i = 0; i < n; i++) for (let o = i * 16, q = this.ids[i] * 16, k = 0; k < 16; k++) a[o + k] = s[q + k];
      this.attr.clearUpdateRanges();
      this.attr.addUpdateRange(0, n * 16);
      this.attr.needsUpdate = true;
      if (this.fades) {
        const { now, attr } = this.fades;
        (attr.array as Float32Array).set(now);
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, n);
        attr.needsUpdate = true;
      }
    }
    this.was = n;
    this.changed = false;
    for (const m of this.meshes) {
      m.count = n;
      m.visible = n > 0;
    }
  }
}
interface Rank {
  batch: Batch;
  first: number;
  err: number;
}
/** Pines: 0 in full, 1 thinned out, 2 a picture; on the way from one to the next they are both for half a second. */
interface Wood {
  near: Batch;
  thin: Batch;
  ball: Float32Array;
  state: Float32Array;
  goal: Uint8Array;
  /** Number of each tree in the list of all. */
  id: Int32Array;
}
interface Flock {
  /** Middle and reach of each. */
  ball: Float32Array;
  size: Float32Array;
  at: Place[];
  ranks: Rank[];
  /** All of it in one mesh, for a distance at which no material can be told from its colour. */
  afar?: Rank;
  /** Smaller than this many pixels: not drawn. */
  least: number;
  melts?: boolean;
}

/* ------------------------------------------------------------------ single things */
/** Shared by the parts of a thing and its painted double: which of them is shown. */
interface Piece {
  far: boolean;
}
/** What a few meshes have in common that become one thing. */
interface Lot {
  /** Where the joined meshes hang. */
  space: THREE.Object3D;
  at: Place;
  /** What it moves with. */
  root?: THREE.Object3D;
  shell?: Room;
  power?: Power;
  name: string;
}
interface Item {
  o: THREE.Mesh;
  shape: Shape;
  x: number;
  y: number;
  z: number;
  r: number;
  at: Place;
  /** Outside of a building: from its room it is only seen through an open door. */
  shell?: Room;
  /** What it moves with, where its middle is on it, and whether it can go from room to room. */
  root?: THREE.Object3D;
  mid?: THREE.Vector3;
  roams?: boolean;
  piece?: Piece;
  painted?: boolean;
  least: number;
}
/** Large parts of the ground: tested by their hull. */
interface Slab {
  o: THREE.Mesh;
  shape: Shape;
  hull: Float32Array;
  ball: THREE.Sphere;
}
interface Caster {
  pos: Float32Array;
  idx: Uint32Array;
  m: THREE.Matrix4;
}

/** Height of the tall pine of the western woods. */
const TALL = 12.5,
  turnY = new THREE.Quaternion(),
  /** Where a tree stands, how it is turned and how large it is. */
  place = (t: { x: number; y: number; z: number; ry: number }, s: number): THREE.Matrix4 =>
    new THREE.Matrix4().compose(new THREE.Vector3(t.x, t.y, t.z), turnY.setFromAxisAngle(UP, t.ry), new THREE.Vector3(s, s, s));
const tmp = new THREE.Vector3(),
  ball = new THREE.Sphere(),
  ax = new THREE.Vector3(),
  ay = new THREE.Vector3(),
  UP = new THREE.Vector3(0, 1, 0);

/**
 * Decides every frame what of the village is drawn and how finely. Nothing is drawn that a wall or the edge of the picture hides;
 * everything else is as coarse as it may be without its outline straying by more than about a pixel, so the cost follows the
 * resolution by itself. Still things are joined into few draw calls, and coarse stand-ins throw their shadows.
 */
export class Scenery {
  readonly view: View;
  readonly group = new THREE.Group();
  /** Its helpers start early, so that they are there when the village stands. */
  private coming = Thinner.create();
  private thin!: Thinner;
  private items: Item[] = [];
  private slabs: Slab[] = [];
  private flocks: Flock[] = [];
  private batches: Batch[] = [];
  private wanted: Wanted[] = [];
  private woods?: { models: THREE.Object3D[]; trees: Tree[]; material: (m: THREE.Mesh) => THREE.Material };
  private lamps = new Map<string, { mat: THREE.Material; at: THREE.Matrix4[] }>();
  private casters = new Map<string, Caster[]>();
  private shade: { batch: Batch; ball: Float32Array }[] = [];
  private plants: { x: number; y: number; z: number; s: number; ry: number; tall: boolean }[] = [];
  /** Hidden together with everything else of the open air. */
  private open: THREE.Object3D[] = [];
  private wood: Wood[] = [];
  /** Metres at which a pine is thinned out, and at which its picture takes over. */
  private near = 12;
  private far = 32;
  /** How much of the picture of every tree is there (Outland). */
  pictures?: THREE.InstancedBufferAttribute;
  private was = new THREE.Vector3(1e9, 0, 0);
  private tolerance = 1;
  /** Pixels per metre below which nobody can make out the grain of a plank: there buildings become one painted mesh. */
  private grain = 17;
  private stray = 0.03;
  private roomOf: Plan['roomOf'] = () => undefined;

  constructor(gates: Gate[], q: QualitySettings) {
    this.view = new View(gates);
    this.group.name = 'scenery';
    this.group.matrixAutoUpdate = false;
    this.setQuality(q);
    this.stray = q.shade;
  }
  setQuality(q: QualitySettings): void {
    this.tolerance = q.stray;
    this.grain = 12 + 5 * q.stray;
    const n = q.near,
      f = q.far;
    this.near = n;
    this.far = f;
    this.bandEnd.value.set(-2, -1, f * 0.8, f);
    this.reach = n < 8 ? 2 : n < 12 ? 8 : 99;
  }
  /** Metres beyond the square around the cat from which trees still throw their shadow into it. */
  private reach = 99;

  /* ---------------------------------------------------------------- wishes, collected while the village is built */
  many(
    src: THREE.Object3D,
    at: THREE.Matrix4[],
    o: { material: (m: THREE.Mesh) => THREE.Material; shadow?: boolean; plant?: boolean; least?: number; melts?: boolean; power?: Power },
  ): void {
    if (!at.length) return;
    const { material, shadow = true, plant = false, least = plant ? 3 : 1.2, melts = false, power } = o;
    this.wanted.push({ src, at, material, shadow, plant, least, melts, power, name: src.name });
  }
  bulbs(at: THREE.Vector3[], r: number, key: string, mat: () => THREE.Material): void {
    let l = this.lamps.get(key);
    if (!l) this.lamps.set(key, (l = { mat: mat(), at: [] }));
    for (const p of at) l.at.push(new THREE.Matrix4().makeScale(r, r, r).setPosition(p));
  }
  forest(models: THREE.Object3D[], trees: Tree[], material: (m: THREE.Mesh) => THREE.Material): void {
    this.woods = { models, trees, material };
  }
  /** Something of the open air that needs no more than to vanish behind closed doors. */
  air(...o: THREE.Object3D[]): void {
    this.open.push(...o);
  }
  /** The ground, cut into squares (Tiles.ts). They are thinned out together with everything else. */
  ground(whole: THREE.BufferGeometry, mat: THREE.Material, tiles: Tile[]): THREE.Mesh[] {
    return tiles.map((t) => {
      const m = new THREE.Mesh(relist(whole, t.idx), mat);
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.name = 'ground';
      this.slab(m, { geo: [m.geometry], err: [0] }, t.hull);
      this.squares.push({ whole, t, s: this.slabs[this.slabs.length - 1] });
      return m;
    });
  }
  private squares: { whole: THREE.BufferGeometry; t: Tile; s: Slab }[] = [];
  /** A large piece of ground with its own levels. */
  slab(o: THREE.Mesh, shape: Shape, hull: Float32Array): void {
    const corners = [...Array(hull.length / 3)].map((_, i) => new THREE.Vector3().fromArray(hull, i * 3));
    this.slabs.push({ o, shape, hull, ball: new THREE.Sphere().setFromPoints(corners) });
  }

  /* ---------------------------------------------------------------- the great tidying up */
  async settle(P: Plan): Promise<void> {
    this.thin = await this.coming;
    this.roomOf = P.roomOf;
    this.height = P.low.height;
    // each thing waits for the helpers on its own while the next one is being joined
    const jobs: Promise<void>[] = [],
      also = (p: Promise<void>): void => {
        p.catch(() => {}); // heard below
        jobs.push(p);
      };
    P.scene.add(this.group);
    P.scene.updateMatrixWorld(true);
    for (const q of this.squares.splice(0)) {
      also(this.thin.patch(q.whole, q.t.idx, [0.03, 0.09, 0.27]).then((s) => void (q.s.shape = s)));
      await P.rest();
    }
    also(this.plantTrees(P));
    const rooms = new Map<string, Part[]>(),
      lit = new Map<string, Power>(),
      into = (key: string, p: Part[]): void => void (rooms.get(key) ?? rooms.set(key, []).get(key)!).push(...p),
      things = [...P.scene.children, ...P.sets.flatMap((s) => s.children)].filter(
        (c) => !P.leave.has(c) && !P.sets.includes(c) && c !== this.group,
      );
    for (const c of things) {
      const all = meshesOf(c);
      if (!all.length || all.some((m) => (m.material as THREE.ShaderMaterial).isShaderMaterial)) continue;
      if (all.some((m) => (m as THREE.InstancedMesh).isInstancedMesh)) {
        if (all.length === 1) also(this.adopt(c as THREE.InstancedMesh, P));
        continue;
      }
      ball.makeEmpty();
      for (const m of all) ball.union(reach(m));
      const shell = P.shells.get(c),
        parts = all.map((mesh): Part => ({ mesh, to: mesh.matrixWorld })),
        size = ball.radius * 2,
        inv = new THREE.Matrix4().copy(c.matrixWorld).invert(),
        own = all.map((mesh): Part => ({ mesh, to: new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld) })),
        { x, y, z } = ball.center;
      // whatever is moved by its bones counts as alive too: its shape is not the one in its buffers
      if (P.live.has(c) || all.some((m) => (m as THREE.SkinnedMesh).isSkinnedMesh)) {
        if (all[0] !== c)
          also(
            this.compile(own, {
              space: c,
              root: c,
              at: P.doors.has(c) ? 'both' : P.roomOf(x, y, z),
              size,
              far: all.length > 2,
              power: P.power.get(c),
              name: c.name,
            }),
          );
      } else if (shell) {
        const S = split(parts, shell.side);
        into(shell.room, S.in);
        also(this.compile(S.both, { space: this.group, at: 'both', size: 4, power: P.power.get(c), far: true, name: `${c.name} wall` }));
        if (P.power.has(c)) lit.set(shell.room, P.power.get(c)!);
        also(
          this.compile(S.out, {
            space: this.group,
            at: undefined,
            shell: shell.room,
            size,
            power: P.power.get(c),
            far: true,
            name: c.name,
          }),
        );
        for (const p of parts) p.mesh.removeFromParent();
      } else {
        const room = P.roomOf(x, y, z);
        if (room) into(room, parts);
        // whole buildings keep their place in the scene, so that houses of one kind share their buffers
        else if (all.length > 5 && size > 5)
          also(this.compile(own, { space: c, at: undefined, size, power: P.power.get(c), far: true, name: c.name }));
        else if (size > 5) also(this.compile(own, { space: c, at: undefined, size, name: c.name }));
        else into(`${Math.floor(x / 15)},${Math.floor(z / 15)}`, parts);
      }
      await P.rest();
    }
    for (const [key, parts] of rooms) {
      const room = key === 'home' || key === 'church' ? key : undefined;
      also(
        this.compile(parts, {
          space: this.group,
          at: room,
          size: room ? 1.6 : 2,
          power: room && lit.get(room),
          far: !!room,
          name: room ?? `corner ${key}`,
        }),
      );
      await P.rest();
    }
    for (const w of this.wanted.splice(0)) {
      also(this.flock(w, P));
      await P.rest();
    }
    await Promise.all(jobs);
    this.thin.close();
    this.light(P);
    this.shadeTrees();
    await P.rest();
    await this.castAll(P.rest);
    for (const b of this.batches) this.group.add(...b.meshes);
  }

  /** Joins what can be drawn together, finds coarser levels for the rest and hands stand-ins to the shadows. */
  private async compile(parts: Part[], o: Lot & { size: number; far?: boolean }): Promise<void> {
    if (!parts.length) return;
    const groups = new Map<string, Part[]>(),
      e = clamp(o.size * 0.0025, 0.004, 0.015),
      errors = o.size > 4 ? [e, e * 4, e * 10] : [e, e * 4],
      made: Item[] = [],
      dark: Caster[] = [];
    for (const p of parts) {
      const m = p.mesh.material as THREE.Material,
        key = isPlain(m) ? `plain${m.side}` : isRooted(m) ? p.mesh.uuid : m.uuid;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(p);
    }
    const id = o.space === this.group ? '' : parts.map((p) => p.mesh.geometry.uuid).join();
    const dim = o.far ? await this.painted(parts, o, id, e) : undefined;
    for (const [key, list] of groups) {
      const plain = key.startsWith('plain'),
        first = list[0],
        cast = list.some((p) => p.mesh.castShadow),
        mat = first.mesh.material as THREE.Material;
      let mesh = first.mesh;
      if (list.length > 1 || first.idx) {
        const geo = this.once(id && `${id}|${key}`, () => merge(list, plain ? (m) => paintOf(m.material as THREE.Material)! : undefined));
        mesh = new THREE.Mesh(geo, plain ? this.surf(mat.side) : mat);
        mesh.receiveShadow = true;
        mesh.name = `${o.name} ${plain ? 'plain' : (first.mesh.material as THREE.Material).name}`;
        for (const p of list) p.mesh.removeFromParent();
        o.space.add(mesh);
        mesh.updateWorldMatrix(true, false);
      }
      const metres = mesh.matrixWorld.getMaxScaleOnAxis() * skinScale(mesh),
        ask = [mesh.geometry, metres, mat.alphaTest ? [] : errors, !!(mat as THREE.MeshBasicMaterial).isMeshBasicMaterial] as const;
      await this.thin.ahead(...ask);
      const shape = this.thin.shape(...ask);
      // bones and patterns of holes are drawn as they are, everything else by a stand-in
      const asIs = !!mat.alphaTest || (mesh as THREE.SkinnedMesh).isSkinnedMesh;
      mesh.castShadow = cast && asIs && !!o.root;
      if (cast && asIs && !o.root) this.group.add(double(mesh));
      if (cast && !asIs) {
        await this.thin.aheadHull(shape, metres, this.stray);
        if (!o.root) this.cast(shape, metres, mesh.matrixWorld);
        else {
          const m = new THREE.Matrix4().copy(o.space.matrixWorld).invert().multiply(mesh.matrixWorld);
          dark.push({ ...this.thin.hull(shape, metres, this.stray), m });
        }
      }
      made.push(itemOf(mesh, shape, o));
    }
    if (dark.length) o.space.add(shadeOf(dark));
    if (dim) for (const it of made) if (!isLandmark(it.o.material as THREE.Material)) it.piece = dim;
    this.items.push(...made);
  }
  /** A building as it is seen from afar: one mesh, one material, the windows glow with the same power. */
  private async painted(parts: Part[], o: Lot, id: string, e: number): Promise<Piece> {
    const fine = [e, e * 4],
      seen = parts.filter(({ mesh: { material: m } }) => paintOf(m as THREE.Material) && !isLandmark(m as THREE.Material)),
      ask = (p: Part) =>
        [p.mesh.geometry, p.to.getMaxScaleOnAxis(), fine, !!(p.mesh.material as THREE.MeshBasicMaterial).isMeshBasicMaterial] as const;
    await Promise.all(seen.map((p) => (p.idx ? undefined : this.thin.ahead(...ask(p)))));
    const geo = this.once(id && `${id}|painted`, () =>
      merge(
        seen.map((p) => (p.idx ? p : { ...p, idx: indexOf(this.thin.shape(...ask(p)).geo.at(-1)!) })),
        (m) => paintOf(m.material as THREE.Material)!,
      ),
    );
    const errors = [e * 4, e * 7, e * 12];
    await this.thin.ahead(geo, 1, errors, true);
    const mesh = new THREE.Mesh(geo, this.dimmed(o.power)),
      shape = this.thin.shape(geo, 1, errors, true);
    mesh.name = `${o.name} painted`;
    mesh.receiveShadow = true;
    o.space.add(mesh);
    mesh.updateWorldMatrix(true, false);
    const it = itemOf(mesh, shape, o);
    it.piece = { far: false };
    it.painted = true;
    this.items.push(it);
    return it.piece;
  }
  private dims = new Map<Power | undefined, THREE.Material>();
  private dimmed(power?: Power): THREE.Material {
    let m = this.dims.get(power);
    if (!m) this.dims.set(power, (m = surfMaterial(THREE.FrontSide, power)));
    return m;
  }
  private kept = new Map<string, THREE.BufferGeometry>();
  private once(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    if (!key) return make();
    let g = this.kept.get(key);
    if (!g) this.kept.set(key, (g = make()));
    return g;
  }
  private surfs = new Map<THREE.Side, THREE.Material>();
  private surf(side: THREE.Side): THREE.Material {
    let m = this.surfs.get(side);
    if (!m) this.surfs.set(side, (m = surfMaterial(side)));
    return m;
  }

  /* ---------------------------------------------------------------- flocks */
  private async flock(w: Wanted, P: Plan): Promise<void> {
    w.src.updateWorldMatrix(true, true);
    const home = new THREE.Matrix4().multiplyMatrices(w.src.matrix, new THREE.Matrix4().copy(w.src.matrixWorld).invert()),
      meshes = meshesOf(w.src).map((c) => {
        const m = new THREE.Mesh(c.geometry, w.material(c));
        return { mesh: m, to: new THREE.Matrix4().multiplyMatrices(home, c.matrixWorld) };
      }),
      groups = new Map<string, Part[]>();
    for (const p of meshes) {
      const m = p.mesh.material as THREE.Material,
        key = isPlain(m) ? `plain${m.side}` : m.uuid;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(p);
    }
    const built = [...groups].map(([key, list]) => ({
        geo: merge(list, key.startsWith('plain') ? (m) => paintOf(m.material as THREE.Material)! : undefined),
        mat: key.startsWith('plain')
          ? this.surf((list[0].mesh.material as THREE.Material).side)
          : (list[0].mesh.material as THREE.Material),
      })),
      all = new THREE.Sphere().makeEmpty();
    for (const b of built) all.union(b.geo.boundingSphere!);
    const metres = w.at[0].getMaxScaleOnAxis(),
      e = clamp(all.radius * metres * 0.005, 0.004, 0.012),
      // twigs may be thinned out, but none of them may go
      errors = w.plant ? [0.02, 0.05] : [e, e * 4, e * 10],
      asks = built.map(
        (b) =>
          [
            b.geo,
            metres,
            b.mat.alphaTest && !w.plant ? [] : errors,
            w.plant || !!(b.mat as THREE.MeshBasicMaterial).isMeshBasicMaterial,
          ] as const,
      );
    await Promise.all(asks.map((a) => this.thin.ahead(...a)));
    const shapes = asks.map((a) => this.thin.shape(...a)),
      afar = !w.plant && built.length > 1 ? this.plain(built, shapes, w.power) : undefined;
    if (w.shadow && !w.plant) await Promise.all(shapes.map((s) => this.thin.aheadHull(s, metres, this.stray)));
    this.ranked(
      w.name,
      built.map((b) => (w.melts ? this.melting(b.mat) : b.mat)),
      shapes,
      w.at,
      all,
      P,
      w.least,
      metres,
      afar,
      w.melts,
    );
    if (!w.shadow) return;
    if (w.plant)
      for (const m of w.at) {
        tmp.setFromMatrixPosition(m);
        this.plants.push({ x: tmp.x, y: tmp.y, z: tmp.z, s: (all.radius * 2 * m.getMaxScaleOnAxis()) / P.low.height, ry: 0, tall: false });
      }
    else
      built.forEach((b, i) => {
        if (!(b.mat as THREE.MeshBasicMaterial).isMeshBasicMaterial) for (const m of w.at) this.cast(shapes[i], metres, m);
      });
  }
  /** A small thing of several materials as it is seen from afar: one mesh, see painted(). */
  private plain(
    built: { geo: THREE.BufferGeometry; mat: THREE.Material }[],
    shapes: Shape[],
    power?: Power,
  ): { geo: THREE.BufferGeometry; mat: THREE.Material } {
    const to = new THREE.Matrix4(),
      parts = built
        .map((b, i) => ({ mesh: new THREE.Mesh(shapes[i].geo.at(-1)!, b.mat), to }))
        .filter((p) => p.mesh.geometry.getAttribute('aSurf') || paintOf(p.mesh.material));
    return { geo: merge(parts, (m) => paintOf(m.material as THREE.Material)!), mat: this.dimmed(power) };
  }
  /** Fades at the far end of `far`: too many and too thin to be drawn any further. */
  private melting(mat: THREE.Material): THREE.Material {
    const m = clonePatched(mat);
    bandPatch(m, this.bandEnd);
    return m;
  }
  private bandEnd = { value: new THREE.Vector4(-2, -1, 24, 30) };
  /** As many batches as there are levels; every frame each instance is counted in one of them. */
  private ranked(
    name: string,
    mats: THREE.Material[],
    shapes: Shape[],
    at: THREE.Matrix4[],
    all: THREE.Sphere,
    P: Plan,
    least: number,
    metres: number,
    afar?: { geo: THREE.BufferGeometry; mat: THREE.Material },
    melts = false,
  ): void {
    const n = Math.max(...shapes.map((s) => s.geo.length)),
      ranks: Rank[] = [];
    for (let l = 0; l < n; l++) {
      const b = new Batch();
      for (const m of at) b.add(m);
      b.build(
        shapes.map((s, i) => ({ geo: s.geo[Math.min(l, s.geo.length - 1)], mat: mats[i] })),
        name,
      );
      this.batches.push(b);
      ranks.push({ batch: b, first: 0, err: Math.max(...shapes.map((s) => s.err[Math.min(l, s.err.length - 1)])) / metres });
    }
    const f: Flock = { ball: new Float32Array(at.length * 4), size: new Float32Array(at.length), at: [], ranks, least, melts };
    if (afar) {
      const b = new Batch();
      for (const m of at) b.add(m);
      this.batches.push(b.build([afar], `${name} painted`));
      f.afar = { batch: b, first: 0, err: 0 };
    }
    at.forEach((m, i) => {
      const s = m.getMaxScaleOnAxis();
      tmp.copy(all.center).applyMatrix4(m);
      f.ball.set([tmp.x, tmp.y, tmp.z, all.radius * s], i * 4);
      f.size[i] = s;
      f.at.push(P.roomOf(tmp.x, tmp.y, tmp.z));
    });
    this.flocks.push(f);
  }
  /** Instances somebody placed by hand: garlands, sleepers, steps. */
  private async adopt(im: THREE.InstancedMesh, P: Plan): Promise<void> {
    const at = [...Array(im.count)].map((_, i) => {
        const m = new THREE.Matrix4();
        im.getMatrixAt(i, m);
        return m.premultiply(im.matrixWorld);
      }),
      g = im.geometry,
      metres = at[0].getMaxScaleOnAxis();
    if (!g.boundingSphere) g.computeBoundingSphere();
    const size = g.boundingSphere!.radius * metres,
      errors = [clamp(size * 0.01, 0.002, 0.012), clamp(size * 0.04, 0.006, 0.045), clamp(size * 0.12, 0.018, 0.1)];
    await this.thin.ahead(g, metres, errors);
    const shape = this.thin.shape(g, metres, errors);
    if (im.castShadow) await this.thin.aheadHull(shape, metres, this.stray);
    this.ranked(im.name, [im.material as THREE.Material], [shape], at, g.boundingSphere!, P, 1.8, metres);
    if (im.castShadow) for (const m of at) this.cast(shape, metres, m);
    im.removeFromParent();
  }
  /** Fairy lights and baubles: round even before the lens, a crystal of twenty faces when they are but a few pixels. */
  private light(P: Plan): void {
    const geo = [4, 1, 0].map((d) => new THREE.IcosahedronGeometry(1, d)),
      shape: Shape = { geo, err: [0, 0.05, 0.17] },
      unit = new THREE.Sphere(new THREE.Vector3(), 1);
    for (const [key, l] of this.lamps) this.ranked(`bulbs ${key}`, [l.mat], [shape], l.at, unit, P, 0.25, 1);
    this.lamps.clear();
  }

  /* ---------------------------------------------------------------- woods */
  /** Near trees in full, further ones thinned out, distant ones as pictures (Outland); each melts into the next. */
  private async plantTrees(P: Plan): Promise<void> {
    const W = this.woods;
    if (!W) return;
    const /** The meshes of a model in the space of its instances. */
      own = (src: THREE.Object3D): { geo: THREE.BufferGeometry; mat: THREE.Material }[] => {
        src.updateWorldMatrix(true, true);
        const home = new THREE.Matrix4().multiplyMatrices(src.matrix, new THREE.Matrix4().copy(src.matrixWorld).invert());
        return meshesOf(src).map((c) => ({
          geo: merge([{ mesh: c, to: new THREE.Matrix4().multiplyMatrices(home, c.matrixWorld) }]),
          mat: W.material(c),
        }));
      },
      melting = new Map<THREE.Material, THREE.Material>(),
      melt = (mat: THREE.Material): THREE.Material => {
        let m = melting.get(mat);
        if (!m) {
          m = clonePatched(mat);
          fadePatch(m);
          melting.set(mat, m);
        }
        return m;
      },
      H = [6.2, 7.6, 4, TALL],
      models = W.models.map(own),
      // blurred as shadows are, a branch more or less is not missed
      dim = [P.low.bushy, P.low.tall].map(own),
      blunt = this.stray * 3.2;
    await Promise.all([
      ...models.flat().map((p) => this.thin.ahead(p.geo, 1, [0.085], true)),
      ...dim.flat().map((p) => this.thin.ahead(p.geo, 1, [blunt], true)),
    ]);
    const least = (g: THREE.BufferGeometry, e: number): THREE.BufferGeometry => this.thin.shape(g, 1, [e], true).geo.at(-1)!;
    this.dim = dim.map((l) => l.map((p) => ({ ...p, geo: least(p.geo, blunt) })));
    models.forEach((parts, k) => {
      const id = W.trees.flatMap((t, i) => (t.k === k ? [i] : [])),
        mine = id.map((i) => W.trees[i]);
      if (!mine.length) return;
      const src = W.models[k],
        near = new Batch(),
        thin = new Batch(),
        ball = new Float32Array(mine.length * 4);
      mine.forEach((t, i) => {
        const m = place(t, t.s),
          h = H[k] * t.s;
        near.add(m);
        thin.add(m);
        ball.set([t.x, t.y + h / 2, t.z, h * 0.56], i * 4);
        this.plants.push({ ...t, s: k === 3 ? t.s : h / P.low.height, tall: k === 3 });
      });
      near.build(
        parts.map((p) => ({ geo: p.geo, mat: melt(p.mat) })),
        src.name,
        true,
      );
      thin.build(
        parts.map((p) => ({ geo: least(p.geo, 0.085), mat: melt(p.mat) })),
        `${src.name} thin`,
        true,
      );
      this.batches.push(near, thin);
      const n = mine.length;
      this.wood.push({ near, thin, ball, state: new Float32Array(n), goal: new Uint8Array(n), id: Int32Array.from(id) });
    });
  }
  private dim: { geo: THREE.BufferGeometry; mat: THREE.Material }[][] = [];
  private height = 6.4;
  /** Two light trees throw the shadows of all of them, and of the bushes. */
  private shadeTrees(): void {
    if (!this.dim.length) return;
    for (const tall of [false, true]) {
      const mine = this.plants.filter((p) => p.tall === tall),
        b = new Batch(),
        ball = new Float32Array(mine.length * 4);
      if (!mine.length) continue;
      mine.forEach((t, i) => {
        const h = (tall ? TALL : this.height) * t.s;
        b.add(place(t, t.s));
        ball.set([t.x, t.y + h / 2, t.z, h * 0.56], i * 4);
      });
      b.build(this.dim[tall ? 1 : 0], 'shade of trees');
      for (const m of b.meshes) {
        m.castShadow = true;
        m.layers.set(SHADE);
        this.group.add(m);
      }
      this.shade.push({ batch: b, ball });
    }
  }
  /* ---------------------------------------------------------------- shadows */
  private cast(shape: Shape, metres: number, m: THREE.Matrix4): void {
    const h = this.thin.hull(shape, metres, this.stray);
    if (!h.idx.length) return;
    const b = shape.geo[0].boundingSphere!,
      r = b.radius * metres;
    tmp.copy(b.center).applyMatrix4(m);
    // what is large stays alone, or one end of the village would be drawn for a shadow at the other
    const key = r > 7 ? `big ${this.casters.size}` : `${Math.floor(tmp.x / 21)},${Math.floor(tmp.z / 21)}`;
    (this.casters.get(key) ?? this.casters.set(key, []).get(key)!).push({ ...h, m: m.clone() });
  }
  private async castAll(rest: () => Promise<void>): Promise<void> {
    for (const list of this.casters.values()) {
      this.group.add(shadeOf(list));
      await rest();
    }
    this.casters.clear();
  }
  /** Which trees reach into the light that falls on `focus`: everything in a box of half width `span` along the beam. */
  shine(focus: THREE.Vector3, toLight: THREE.Vector3, span: number): void {
    ax.crossVectors(UP, toLight).normalize();
    ay.crossVectors(toLight, ax).normalize();
    for (const S of this.shade) {
      for (let i = 0, o = 0; o < S.ball.length; i++, o += 4) {
        tmp.set(S.ball[o] - focus.x, S.ball[o + 1] - focus.y, S.ball[o + 2] - focus.z);
        const r = span + S.ball[o + 3];
        if (Math.abs(tmp.dot(ax)) < r && Math.abs(tmp.dot(ay)) < r && Math.hypot(tmp.x, tmp.z) < span + this.reach) S.batch.push(i);
      }
      S.batch.flush();
    }
  }

  /* ---------------------------------------------------------------- every frame */
  private ball = new Float64Array(4);
  update(
    dt: number,
    cam: THREE.PerspectiveCamera,
    height: number,
    room: Room | undefined,
    mirror: number | undefined,
    focus: THREE.Vector3,
  ): void {
    // plain roots instead of Math.hypot in here: it leaves waste behind with every call, and there are thousands per frame
    const V = this.view,
      ball = this.ball,
      tol = this.tolerance;
    V.look(cam, height, room, mirror);
    const out = V.outdoors,
      { x: ex, y: ey, z: ez } = V.eye;
    for (const o of this.open) o.visible = out;
    for (const it of this.items) {
      if (it.root) {
        if (!it.root.visible) continue;
        tmp.copy(it.mid!).applyMatrix4(it.root.matrixWorld);
        it.x = tmp.x;
        it.y = tmp.y;
        it.z = tmp.z;
        if (it.roams) it.at = this.roomOf(tmp.x, tmp.y, tmp.z);
      }
      const p = it.piece;
      if (p && it.painted) {
        // it changes over a little later than back, so that nothing flickers at the border
        const k = V.scale / Math.max(0.1, Math.sqrt((it.x - ex) ** 2 + (it.y - ey) ** 2 + (it.z - ez) ** 2));
        p.far = k < (p.far ? this.grain * 1.06 : this.grain);
      }
      ball[0] = it.x;
      ball[1] = it.y;
      ball[2] = it.z;
      ball[3] = it.r;
      let seen = (!p || p.far === !!it.painted) && V.seesAt(ball, 0, it.at) && !(it.shell && it.shell === room && !V.ajar(it.shell));
      const d = Math.sqrt((it.x - ex) ** 2 + (it.y - ey) ** 2 + (it.z - ez) ** 2);
      if (seen && (it.r * V.scale) / Math.max(0.05, d) < it.least) seen = false;
      // whatever moves near the cat throws its shadow into the picture even from outside of it
      const near = !seen && !room && it.root && it.o.castShadow && it.at !== 'home' && Math.hypot(it.x - focus.x, it.z - focus.z) < 16;
      it.o.visible = seen || !!near;
      if (seen || near) {
        const g = it.shape.geo[near ? it.shape.geo.length - 1 : levelOf(it.shape.err, V.scale / Math.max(0.05, d - it.r), tol)];
        if (it.o.geometry !== g) it.o.geometry = g;
      }
    }
    for (const s of this.slabs) {
      const seen = (s.o.visible = V.spans(s.hull));
      if (!seen || s.shape.geo.length < 2) continue;
      const d = Math.hypot(s.ball.center.x - ex, s.ball.center.y - ey, s.ball.center.z - ez) - s.ball.radius,
        g = s.shape.geo[levelOf(s.shape.err, V.scale / Math.max(0.05, d), tol)];
      if (s.o.geometry !== g) s.o.geometry = g;
    }
    // a cut to another place: nothing to melt
    const step = V.eye.distanceTo(this.was) > 3 ? 9 : dt * 2.2;
    this.was.copy(V.eye);
    for (const w of this.wood) this.melt(w, step);
    for (const f of this.flocks) this.count(f, tol);
    for (const b of this.batches) b.flush();
  }
  private melt(w: Wood, step: number): void {
    const V = this.view,
      B = w.ball,
      { x: ex, z: ez } = V.eye,
      n = this.near,
      f = this.far;
    for (let i = 0, o = 0; i < w.state.length; i++, o += 4) {
      const d = Math.sqrt((B[o] - ex) ** 2 + (B[o + 2] - ez) ** 2),
        // a little later out than in, so that no tree changes its mind on the line
        g = w.goal[i],
        goal = d > f * (g === 2 ? 1 : 1.06) ? 2 : d > n * (g ? 1 : 1.12) ? 1 : 0;
      w.goal[i] = goal;
      let s = w.state[i];
      if (s !== goal) {
        s = w.state[i] = s < goal ? Math.min(goal, s + step) : Math.max(goal, s - step);
        if (this.pictures) {
          (this.pictures.array as Float32Array)[w.id[i]] = Math.max(0, s - 1);
          this.pictures.needsUpdate = true;
        }
      }
      if (s === 2 || !V.seesAt(B, o, undefined)) continue;
      if (s < 1) w.near.push(i, fadeOut(1 - s));
      if (s > 0) w.thin.push(i, s < 1 ? fadeIn(s) : fadeOut(2 - s));
    }
  }
  private count(f: Flock, tol: number): void {
    const V = this.view,
      B = f.ball,
      R = f.ranks,
      { x: ex, y: ey, z: ez } = V.eye;
    for (let i = 0, o = 0; o < B.length; i++, o += 4) {
      const x = B[o],
        y = B[o + 1],
        z = B[o + 2],
        r = B[o + 3];
      if (!V.seesAt(B, o, f.at[i])) continue;
      const d = Math.sqrt((x - ex) ** 2 + (y - ey) ** 2 + (z - ez) ** 2);
      const px = V.scale / Math.max(0.05, d);
      if (r * px < f.least || (f.melts && d > this.bandEnd.value.w + r)) continue;
      if (f.afar && px < this.grain) {
        f.afar.batch.push(i);
        continue;
      }
      const k = (V.scale * f.size[i]) / Math.max(0.05, d - r);
      let l = 0;
      while (l + 1 < R.length && R[l + 1].err * k <= tol) l++;
      R[l].batch.push(R[l].first + i);
    }
  }
}

/** The coarsest level that strays by no more than `tol` pixels, `k` pixels being one metre. */
const levelOf = (err: number[], k: number, tol: number): number => {
  let l = 0;
  while (l + 1 < err.length && err[l + 1] * k <= tol) l++;
  return l;
};
function itemOf(mesh: THREE.Mesh, shape: Shape, o: Lot): Item {
  const b = reach(mesh),
    it: Item = { o: mesh, shape, x: b.center.x, y: b.center.y, z: b.center.z, r: b.radius, at: o.at, shell: o.shell, least: 1.2 };
  if (o.root) {
    it.root = o.root;
    it.mid = b.center.clone().applyMatrix4(new THREE.Matrix4().copy(o.root.matrixWorld).invert());
    it.r *= 1.1;
    it.roams = o.at !== 'both';
  }
  return it;
}
const DARK = new THREE.MeshBasicMaterial();
/** One mesh for the shadows of many things. */
function shadeOf(list: Caster[]): THREE.Mesh {
  const pos = new Float32Array(list.reduce((s, c) => s + c.pos.length, 0)),
    idx = new Uint32Array(list.reduce((s, c) => s + c.idx.length, 0));
  let n = 0,
    k = 0;
  for (const c of list) {
    const base = n;
    for (let i = 0; i < c.pos.length; i += 3)
      tmp
        .fromArray(c.pos, i)
        .applyMatrix4(c.m)
        .toArray(pos, n++ * 3);
    for (const i of c.idx) idx[k++] = base + i;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(n < 65536 ? new Uint16Array(idx) : idx, 1));
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, DARK);
  m.name = 'shade';
  m.castShadow = true;
  m.layers.set(SHADE);
  return m;
}
/** The same mesh once more for the shadows alone, where its pattern of holes has to be drawn as well. */
function double(m: THREE.Mesh): THREE.Mesh {
  const d = new THREE.Mesh(m.geometry, m.material);
  d.matrix.copy(m.matrixWorld);
  d.matrix.decompose(d.position, d.quaternion, d.scale);
  d.name = 'shade';
  d.castShadow = true;
  d.layers.set(SHADE);
  return d;
}
/** Skinned meshes are sized by their bones. */
const skinScale = (m: THREE.Mesh): number => {
  const s = m as THREE.SkinnedMesh;
  if (!s.isSkinnedMesh) return 1;
  s.computeBoundingSphere();
  if (!s.geometry.boundingSphere) s.geometry.computeBoundingSphere();
  return s.boundingSphere!.radius / s.geometry.boundingSphere!.radius;
};
/** Ball around a mesh in the world. */
function reach(m: THREE.Mesh): THREE.Sphere {
  const s = m as THREE.SkinnedMesh;
  if (s.isSkinnedMesh) {
    s.computeBoundingSphere();
    return s.boundingSphere!.clone().applyMatrix4(m.matrixWorld);
  }
  if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
  return m.geometry.boundingSphere!.clone().applyMatrix4(m.matrixWorld);
}
/** Sorts the triangles of a building one can go into. */
function split(
  parts: Part[],
  side: (x: number, y: number, z: number, material: string) => 'in' | 'both' | 'out',
): Record<'in' | 'both' | 'out', Part[]> {
  const out: Record<'in' | 'both' | 'out', Part[]> = { in: [], both: [], out: [] };
  for (const p of parts) {
    const g = p.mesh.geometry,
      P = g.getAttribute('position'),
      idx = indexOf(g),
      name = (p.mesh.material as THREE.Material).customProgramCacheKey().split('|')[0],
      lists: Record<'in' | 'both' | 'out', number[]> = { in: [], both: [], out: [] };
    for (let i = 0; i < idx.length; i += 3) {
      let x = 0,
        y = 0,
        z = 0,
        reaches = 0;
      for (let k = 0; k < 3; k++) {
        tmp.fromBufferAttribute(P, idx[i + k]).applyMatrix4(p.to);
        reaches |= side(tmp.x, tmp.y, tmp.z, name) === 'in' ? 1 : 2;
        x += tmp.x / 3;
        y += tmp.y / 3;
        z += tmp.z / 3;
      }
      // a large one may have its middle in the room and yet show outside: it belongs to one side only if all of it lies there
      const at = side(x, y, z, name);
      lists[(reaches | (at === 'in' ? 1 : 2)) === 3 ? 'both' : at].push(idx[i], idx[i + 1], idx[i + 2]);
    }
    for (const k of ['in', 'both', 'out'] as const) if (lists[k].length) out[k].push({ ...p, idx: lists[k] });
  }
  return out;
}
