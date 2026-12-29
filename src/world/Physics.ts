import RAPIER from '@dimforge/rapier3d-compat';
import { CONFIG } from '../config';
import { onBridge, polyDist, type P2 } from './Terrain';

const B = CONFIG.world.bounds;
/** A sphere of the cat's body, relative to its feet. */
export interface Probe {
  x: number;
  y: number;
  z: number;
  r: number;
}
export interface Slide {
  x: number;
  y: number;
  z: number;
  grounded: boolean;
  /** Share of the way that was lost to a wall. */
  blocked: number;
}
export interface Fit {
  x: number;
  y: number;
  z: number;
  /** How far the feet had to move. */
  pushed: number;
  /** How deep something still is because there is no room for the whole cat. */
  left: number;
}
/** What a query looks for (membership << 16 | filter): the camera and taps look through small animals, the body ignores what paws stand on. */
const SMALL = 0x0002ffff,
  GROUND = 0x0004ffff,
  NOT_SMALL = 0xfffffffd | 0,
  BODY = 0xfffffffb | 0,
  UPRIGHT = { x: 0, y: 0, z: 0, w: 1 };
/** A solid that follows something moving by itself. It has no body of its own: that way it is where it was put as soon as the world has stepped. */
export class Mover {
  constructor(
    private ph: Physics,
    readonly collider: RAPIER.Collider,
  ) {}
  place(x: number, y: number, z: number, q: { x: number; y: number; z: number; w: number }): void {
    this.collider.setTranslation({ x, y, z });
    this.collider.setRotation(q);
    this.ph.dirty = true;
  }
  set on(v: boolean) {
    if (this.collider.isEnabled() === v) return;
    this.collider.setEnabled(v);
    this.ph.dirty = true;
  }
}
/** Thin wrapper around Rapier: static village colliders, things that move by themselves, one cat, rays for the camera. */
export class Physics {
  readonly world: RAPIER.World;
  readonly collider: RAPIER.Collider;
  readonly ctrl: RAPIER.KinematicCharacterController;
  private ground = new Set<number>();
  readonly half = 0.05;
  readonly radius = CONFIG.cat.radius;
  /** Something was moved, added or switched since the last step. */
  dirty = true;
  /** The middle of the capsule. */
  private at = { x: 0, y: 0, z: 0 };
  private onGround = false;
  // scratch space: all of this runs every frame
  private want = { x: 0, y: 0, z: 0 };
  private got = { x: 0, y: 0, z: 0 };
  private p = { x: 0, y: 0, z: 0 };
  private slid: Slide = { x: 0, y: 0, z: 0, grounded: false, blocked: 0 };
  private fitted: Fit = { x: 0, y: 0, z: 0, pushed: 0, left: 0 };
  private ball!: RAPIER.Ball;
  private static engine?: Promise<void>;
  /** Fetches and starts the engine. May be called long before the world is built, for the engine is a big file. */
  static start(): Promise<void> {
    const e = (Physics.engine ??= RAPIER.init());
    e.catch(() => (Physics.engine = undefined));
    return e;
  }
  static async create(): Promise<Physics> {
    await Physics.start();
    return new Physics();
  }
  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -CONFIG.cat.gravity, z: 0 });
    this.world.timestep = 1 / 60;
    this.collider = this.world.createCollider(RAPIER.ColliderDesc.capsule(this.half, this.radius));
    this.ball = new RAPIER.Ball(0.2);
    this.ctrl = this.world.createCharacterController(0.02);
    this.ctrl.enableAutostep(0.26, 0.1, false);
    this.ctrl.enableSnapToGround(0.28);
    this.ctrl.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    this.ctrl.setMinSlopeSlideAngle((60 * Math.PI) / 180);
    this.ctrl.setSlideEnabled(true);
  }
  private floorLike(c: RAPIER.Collider): RAPIER.Collider {
    c.setCollisionGroups(GROUND);
    this.ground.add(c.handle);
    return c;
  }
  terrain(pos: Float32Array, idx: Uint32Array): void {
    this.mesh(pos, idx, true);
  }
  /** `walk`: something low and flat that paws stand on, no obstacle for the body. */
  box(x: number, y: number, z: number, hx: number, hy: number, hz: number, ry = 0, rx = 0, rz = 0, walk = false): RAPIER.Collider {
    const cy = Math.cos(ry / 2),
      sy = Math.sin(ry / 2),
      cx = Math.cos(rx / 2),
      sx = Math.sin(rx / 2),
      cz = Math.cos(rz / 2),
      sz = Math.sin(rz / 2); // q = Qy * Qx * Qz
    const a = { x: sx * cy, y: cx * sy, z: -sx * sy, w: cx * cy };
    const q = { x: a.x * cz + a.y * sz, y: a.y * cz - a.x * sz, z: a.z * cz + a.w * sz, w: a.w * cz - a.z * sz };
    return this.put(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setRotation(q), walk);
  }
  cyl(x: number, y: number, z: number, r: number, h: number): RAPIER.Collider {
    return this.put(RAPIER.ColliderDesc.cylinder(h / 2, r).setTranslation(x, y + h / 2, z));
  }
  /** A little fir; whoever leaps onto it slides off, see World.offFir(). */
  cone(x: number, y: number, z: number, r: number, h: number): RAPIER.Collider {
    return this.put(RAPIER.ColliderDesc.cone(h / 2, r).setTranslation(x, y + h / 2, z));
  }
  mesh(pos: Float32Array, idx: Uint32Array, walk = false): RAPIER.Collider {
    return this.put(RAPIER.ColliderDesc.trimesh(pos, idx), walk);
  }
  /** A narrow corner behind the furniture, from (x0, z0) to (x1, z1): nobody gets into it, but the lens and taps see it as the empty air it is. */
  nook(x0: number, z0: number, x1: number, z1: number, y: number, h: number): void {
    const d = RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, h / 2, (z1 - z0) / 2);
    this.put(d.setTranslation((x0 + x1) / 2, y + h / 2, (z0 + z1) / 2).setCollisionGroups(SMALL));
  }
  private put(d: RAPIER.ColliderDesc, walk = false): RAPIER.Collider {
    this.dirty = true;
    const c = this.world.createCollider(d);
    return walk ? this.floorLike(c) : c;
  }
  /** A box carried by something that moves: train cars, doors, the deer, the snowman, other cats. */
  mover(hx: number, hy: number, hz: number, small = false): Mover {
    const e = Math.min(0.06, hx * 0.5, hy * 0.5, hz * 0.5),
      d = RAPIER.ColliderDesc.roundCuboid(hx - e, hy - e, hz - e, e).setTranslation(0, -60, 0);
    if (small) d.setCollisionGroups(SMALL);
    const c = this.put(d);
    this.moving.add(c.handle);
    return new Mover(this, c);
  }
  private moving = new Set<number>();
  private fixed = (c: RAPIER.Collider): boolean => !this.moving.has(c.handle);
  /** Doors: they move, but for the other cats they are walls. */
  readonly leaves = new Set<number>();
  readonly walls = (c: RAPIER.Collider): boolean => this.fixed(c) || this.leaves.has(c.handle);
  /** Animals and the train: the camera waits until they have passed; a door stays where it is and counts as a wall. */
  readonly passing = new Set<number>();
  private lasting = (c: RAPIER.Collider): boolean => !this.passing.has(c.handle);
  remove(c: RAPIER.Collider): void {
    this.ground.delete(c.handle);
    this.world.removeCollider(c, false);
    this.dirty = true;
  }
  /** Rebuilds the query structures after colliders were added or moved; once per frame is enough, and nothing at all while all is still. */
  commit(): void {
    if (!this.dirty) return;
    this.dirty = false;
    // world.step() without what it does afterwards: it asks after every single collider whether the engine has made or lost one by
    // itself, which it never does here, and leaves megabytes of waste behind every second
    const w = this.world;
    w.physicsPipeline.step(
      w.gravity,
      w.integrationParameters,
      w.islands,
      w.broadPhase,
      w.narrowPhase,
      w.bodies,
      w.colliders,
      w.softBodies,
      w.impulseJoints,
      w.multibodyJoints,
      w.ccdSolver,
    );
  }
  teleport(x: number, y: number, z: number): void {
    this.moveTo(x, y + this.half + this.radius, z);
  }
  private moveTo(x: number, y: number, z: number): void {
    const t = this.at;
    t.x = x;
    t.y = y;
    t.z = z;
    this.collider.setTranslation(t);
  }
  /** Lets the capsule go by (x, y, z) as far as the world allows; what it really did is in `got`. */
  private go(x: number, y: number, z: number): void {
    const w = this.want,
      t = this.at;
    w.x = x;
    w.y = y;
    w.z = z;
    this.ctrl.computeColliderMovement(this.collider, w);
    const m = this.ctrl.computedMovement(this.got);
    this.moveTo(t.x + m.x, t.y + m.y, t.z + m.z);
  }
  /** Slides the cat by (dx, dy, dz) against the world; returns feet position and contact info. */
  slide(dx: number, dy: number, dz: number): Slide {
    const w = Math.hypot(dx, dz),
      s = this.slid,
      t = this.at;
    // on the ground a hint of gravity is enough, the snap does the rest: its full pull eats up a slow walk uphill, and the cat
    // marches on the spot
    const down = dy < 0 && w > 1e-5 && this.onGround;
    this.go(dx, down ? -1e-4 : dy, dz);
    let { x: mx, y: my, z: mz } = this.got,
      flat = Math.hypot(mx, mz);
    if (down && flat < 0.97 * w && my < 0.2 * w) {
      // every now and then the controller trips over the flat ground and loses some of the step or all of it; the rest gets through
      // without any pull, unless there really is something in the way
      const q = 1 - flat / w;
      this.go(dx * q, 0, dz * q);
      mx += this.got.x;
      my += this.got.y;
      mz += this.got.z;
      flat = Math.hypot(mx, mz);
    }
    const up = Math.max(0, my); // distance spent on climbing is not lost to a wall
    s.x = t.x;
    s.y = t.y - this.half - this.radius;
    s.z = t.z;
    s.grounded = this.onGround = this.ctrl.computedGrounded();
    s.blocked = w > 1e-5 ? 1 - Math.min(1, (flat + (up * up) / Math.max(flat, 1e-6)) / w) : 0;
    return s;
  }
  /** Way out of the last thing a ball was found in, see press(). */
  readonly n = { x: 0, z: 0 };
  /**
   * How far a ball has to step aside to be clear of everything solid; `n` is the direction, or nothing when it hangs over the thing
   * and only knows that it cannot stay. What is above it is no obstacle: a cat walks under a table. `only` chooses what counts.
   */
  press(x: number, y: number, z: number, r: number, only?: (c: RAPIER.Collider) => boolean): number {
    const p = this.p;
    p.x = x;
    p.y = y;
    p.z = z;
    const h = this.world.projectPoint(p, false, undefined, BODY, this.collider, undefined, only);
    if (!h) return 0;
    const dx = x - h.point.x,
      up = h.point.y - y,
      dy = Math.abs(up),
      dz = z - h.point.z,
      flat = Math.hypot(dx, dz),
      over = flat < 1e-4;
    this.n.x = over ? 0 : (dx / flat) * (h.isInside ? -1 : 1);
    this.n.z = over ? 0 : (dz / flat) * (h.isInside ? -1 : 1);
    if (h.isInside) return over ? r * 0.5 : flat + r;
    if (dy >= r || flat >= r || (up > 0 && flat < dy)) return 0;
    return over ? r * 0.5 : Math.sqrt(r * r - dy * dy) - flat;
  }
  /**
   * The capsule covers only the middle of the cat. These spheres (head, chest, rump) keep the rest out of walls, trunks and the
   * train: each gives way along the surface it touches until all of them are free, so the cat slides along things instead of
   * sticking to them. `most` limits the step, so that whatever comes up from the side pushes and does not throw.
   */
  fit(probes: readonly Probe[], most = 0.12): Fit {
    const t = this.at,
      f = this.fitted,
      x0 = t.x,
      z0 = t.z,
      left = this.spare(probes),
      { x, z } = this.way,
      d = Math.hypot(x, z);
    f.pushed = 0;
    f.left = left;
    if (d > 1e-5) {
      const k = Math.min(1, most / d);
      // by way of the capsule, so that nothing pushes it into something else or into the slope
      this.go(x * k, this.onGround ? -1e-4 : 0, z * k);
      f.pushed = Math.hypot(t.x - x0, t.z - z0);
      f.left = Math.max(f.left, d * k - f.pushed);
    }
    f.x = t.x;
    f.y = t.y - this.half - this.radius;
    f.z = t.z;
    return f;
  }
  /** The step that would free all of them. */
  private way = { x: 0, z: 0 };
  /** Looks for that step without taking it. Returns how deep something would still be, 0 if there is room for everything. */
  spare(probes: readonly Probe[]): number {
    const t = this.at,
      n = this.n,
      feet = this.half + this.radius,
      x0 = t.x,
      z0 = t.z;
    let x = 0,
      z = 0,
      left = 0;
    for (let pass = 0; pass < 6; pass++) {
      left = 0;
      for (const q of probes) {
        const need = this.press(x0 + x + q.x, t.y - feet + q.y, z0 + z + q.z, q.r);
        if (need < 5e-4) continue;
        const l = n.x || n.z ? 1 : -Math.hypot(q.x, q.z) || 1; // nowhere better to go: towards the feet
        x += ((n.x || n.z ? n.x : q.x) / l) * need;
        z += ((n.x || n.z ? n.z : q.z) / l) * need;
        left = Math.max(left, need);
      }
      if (left < 1e-3) break;
    }
    this.way.x = x;
    this.way.z = z;
    return left < 1e-3 ? 0 : left;
  }
  /** Way in front of a ball that moves along (dx, dz); `n` is the surface it would meet. Things to walk on do not count. */
  ahead(x: number, y: number, z: number, r: number, dx: number, dz: number, max: number): number {
    const p = this.p,
      w = this.want;
    p.x = x;
    p.y = y;
    p.z = z;
    w.x = dx;
    w.y = 0;
    w.z = dz;
    this.ball.radius = r;
    const h = this.world.castShape(p, UPRIGHT, w, this.ball, 0, max, false, undefined, BODY, this.collider);
    if (!h) return max;
    const l = Math.hypot(h.normal1.x, h.normal1.z);
    if (l < 0.35) return max;
    this.n.x = h.normal1.x / l;
    this.n.z = h.normal1.z / l;
    return h.time_of_impact;
  }
  ray(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, max: number): number {
    const h = this.world.castRay(new RAPIER.Ray(o, d), max, true, undefined, NOT_SMALL, this.collider);
    return h ? h.timeOfImpact : max;
  }
  /** Sphere sweep used by the camera boom. `lasting`: nothing that only passes by counts, so it cannot push the camera. */
  sweep(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, max: number, r: number, lasting = false): number {
    this.ball.radius = r;
    const only = lasting ? this.lasting : undefined,
      h = this.world.castShape(o, UPRIGHT, d, this.ball, 0, max, true, undefined, NOT_SMALL, this.collider, undefined, only);
    return h ? h.time_of_impact : max;
  }
  floor(x: number, y: number, z: number, max = 3): number | undefined {
    const t = this.ray({ x, y, z }, { x: 0, y: -1, z: 0 }, max);
    return t < max ? y - t : undefined;
  }
  private down?: RAPIER.Ray;
  /** The same for light that lies on the ground: whoever only passes by does not carry it. */
  bed(x: number, y: number, z: number, max: number): number | undefined {
    const r = (this.down ??= new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 }));
    r.origin.x = x;
    r.origin.y = y;
    r.origin.z = z;
    const h = this.world.castRay(r, max, true, undefined, NOT_SMALL, this.collider, undefined, this.fixed);
    return h ? y - h.timeOfImpact : undefined;
  }
  /** `fixed`: only what never moves counts. */
  blockedAt(x: number, y: number, z: number, r: number, h: number, fixed = false): boolean {
    const at = { x, y: y + h / 2, z },
      s = new RAPIER.Cylinder(h / 2, r);
    return !!this.world.intersectionWithShape(at, UPRIGHT, s, undefined, BODY, this.collider, undefined, fixed ? this.fixed : undefined);
  }
  isGround(h: number): boolean {
    return this.ground.has(h);
  }
}
/**
 * Grid A* over everything the cat can stand on. Used by tap-to-move and the automatic stroll. Nobody waits for the 80,000 cells:
 * `fill` looks at them in the background, and one that is asked for before its turn is looked at on the spot.
 */
export class Nav {
  readonly cell = 0.5;
  readonly nx: number;
  readonly nz: number;
  /** 1 = room to stand, 0 = none, 2 = not looked at yet. */
  private free: Uint8Array;
  /** What a step onto a cell costs; right for every cell that `open` was asked about. */
  readonly cost: Float32Array;
  /** Distance from the lanes the cat prefers; undefined until `fill` has worked it out for all cells at once. */
  private lane?: Float32Array;
  constructor(
    private ph: Physics,
    private height: (x: number, z: number) => number,
    private prefer: P2[][],
    /** What a step costs there on top of everything else; a plain step on a lane costs 1. */
    private toll: (x: number, z: number) => number = () => 0,
  ) {
    this.nx = Math.floor((B.x1 - B.x0) / this.cell);
    this.nz = Math.floor((B.z1 - B.z0) / this.cell);
    this.free = new Uint8Array(this.nx * this.nz).fill(2);
    this.cost = new Float32Array(this.nx * this.nz);
  }
  static async create(ph: Physics, height: (x: number, z: number) => number, prefer: P2[][], pause?: () => Promise<void>): Promise<Nav> {
    const n = new Nav(ph, height, prefer);
    await n.fill(pause);
    return n;
  }
  open(o: number): number {
    return this.free[o] === 2 ? this.look(o) : this.free[o];
  }
  private look(o: number): number {
    const { nx, cell, height } = this,
      i = o % nx,
      x = B.x0 + (i + 0.5) * cell,
      z = B.z0 + ((o - i) / nx + 0.5) * cell,
      h = height(x, z),
      sl = Math.max(Math.abs(height(x + 0.5, z) - h), Math.abs(height(x, z + 0.5) - h)) / 0.5,
      lane = this.lane ? this.lane[o] : Math.min(9, ...this.prefer.map((p) => polyDist(x, z, p)));
    this.cost[o] = 1 + Math.min(1.4, Math.max(0, lane - 1) * 0.3) + sl * 0.8 + this.toll(x, z);
    return (this.free[o] = sl < 1.15 && !this.ph.blockedAt(x, h + 0.29, z, 0.24, 0.5, true) ? 1 : 0);
  }
  /** Looks at everything that is left, a row at a time; `pause` is awaited in between. */
  async fill(pause: () => Promise<void> = async () => {}): Promise<void> {
    const { nx, nz, cell, prefer } = this,
      FAR = 5.8, // beyond this the distance to a lane no longer changes the cost
      lane = new Float32Array(nx * nz).fill(9);
    for (const p of prefer) {
      for (let k = 1; k < p.length; k++) {
        const s = [p[k - 1], p[k]],
          i0 = Math.max(0, Math.floor((Math.min(s[0][0], s[1][0]) - FAR - B.x0) / cell)),
          i1 = Math.min(nx - 1, Math.ceil((Math.max(s[0][0], s[1][0]) + FAR - B.x0) / cell)),
          j0 = Math.max(0, Math.floor((Math.min(s[0][1], s[1][1]) - FAR - B.z0) / cell)),
          j1 = Math.min(nz - 1, Math.ceil((Math.max(s[0][1], s[1][1]) + FAR - B.z0) / cell));
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const o = j * nx + i;
            lane[o] = Math.min(lane[o], polyDist(B.x0 + (i + 0.5) * cell, B.z0 + (j + 0.5) * cell, s));
          }
      }
      await pause();
    }
    this.lane = lane;
    for (let o = 0; o < nx * nz; o++) {
      this.open(o);
      if (o % 64 === 63) await pause();
    }
    this.lane = undefined;
    this.prefer = [];
    await this.seal(pause);
  }
  /**
   * Closes what is free but shut in on all sides, as between the walls of a house nobody can enter: a tap there would search the
   * whole village for a way that does not exist. Now it means the nearest place outside.
   */
  private async seal(pause: () => Promise<void>): Promise<void> {
    const { nx, nz, free } = this,
      seen = new Uint8Array(nx * nz);
    let n = 0;
    for (let o = 0; o < nx * nz; o++) {
      if (seen[o] || free[o] !== 1) continue;
      const row = [o];
      seen[o] = 1;
      for (let q = 0; q < row.length; q++) {
        const c = row[q],
          i = c % nx;
        for (const k of [i ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx]) {
          if (k < 0 || k >= nx * nz || seen[k] || free[k] !== 1) continue;
          seen[k] = 1;
          row.push(k);
        }
        if (++n % 512 === 0) await pause();
      }
      if (row.length < 40) for (const c of row) free[c] = 0;
    }
  }
  /** 1 = inside the cabin, 2 = inside the church, 3 = between the railings of the bridge, 0 = elsewhere. */
  static zone(x: number, z: number): number {
    const c = CONFIG.world.church;
    if (Math.abs(x) < 4.6 && z > 0 && z < 8) return 1;
    if (Math.abs(x - c.x) < 3.5 && Math.abs(z - c.z) < 4.6) return 2;
    const [along, across] = onBridge(x, z);
    return Math.abs(along) < 4 && Math.abs(across) < 1.05 ? 3 : 0;
  }
  id(x: number, z: number): number {
    const i = Math.floor((x - B.x0) / this.cell),
      j = Math.floor((z - B.z0) / this.cell);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }
  isFree(x: number, z: number): boolean {
    const i = this.id(x, z);
    return i >= 0 && this.open(i) === 1;
  }
  setFree(x: number, z: number, r: number, v: boolean): void {
    for (let dz = -r; dz <= r; dz += this.cell)
      for (let dx = -r; dx <= r; dx += this.cell) {
        const i = this.id(x + dx, z + dz);
        if (i < 0) continue;
        this.open(i);
        this.free[i] = v ? 1 : 0;
      }
  }
  /**
   * Closest standable point. With `from`, the side you are coming from wins, so a wall never swallows the goal; but only over a
   * point that is about as close, or every tap on a house would end a metre and a half in front of it.
   */
  nearest(x: number, z: number, R = 4, from?: P2): P2 | undefined {
    if (this.isFree(x, z)) return [x, z];
    const zone = Nav.zone(x, z),
      near = from ? Math.hypot(x - from[0], z - from[1]) : 0;
    let best: P2 | undefined,
      bd = 1e9;
    for (let r = this.cell / 2; r <= R && r < bd; r += this.cell / 2) {
      for (let a = 0; a < 16; a++) {
        const px = x + Math.cos((a / 8) * Math.PI) * r,
          pz = z + Math.sin((a / 8) * Math.PI) * r;
        if (!this.isFree(px, pz) || Nav.zone(px, pz) !== zone) continue;
        // on the far side it costs what the detour is worth, on this side nothing
        const d = r + (from ? Math.max(0, Math.hypot(px - from[0], pz - from[1]) - near + r * 0.5) : 0);
        if (d < bd) {
          bd = d;
          best = [px, pz];
        }
      }
    }
    return best;
  }
  clear(a: P2, b: P2): boolean {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]),
      n = Math.ceil(d / 0.25);
    for (let i = 1; i < n; i++) if (!this.isFree(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n)) return false;
    return true;
  }
  /**
   * Out of a corner behind the furniture for which this grid is too coarse: feels its way from `p` in small steps until a way to `to`
   * begins that is free from there on. Slower than path(), so only for somebody who has not got on with that.
   */
  creep(p: { x: number; y: number; z: number }, to: P2): P2[] | undefined {
    const S = 0.125,
      R = 20,
      n = 2 * R + 1,
      from = new Int16Array(n * n).fill(-1),
      row = [R * n + R],
      ways = new Map<number, P2[] | undefined>(),
      at = (c: number): P2 => [p.x + ((c % n) - R) * S, p.z + (Math.floor(c / n) - R) * S],
      fits = (x: number, z: number): boolean =>
        Math.abs((this.ph.floor(x, p.y + 0.5, z, 1.2) ?? 99) - p.y) < 0.3 && !this.ph.blockedAt(x, p.y + 0.06, z, 0.17, 0.5, true),
      open = (a: P2, b: P2): boolean => {
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let s = 0; s < Math.min(l, 1.5); s += S)
          if (!fits(a[0] + ((b[0] - a[0]) * s) / l, a[1] + ((b[1] - a[1]) * s) / l)) return false;
        return true;
      };
    from[row[0]] = row[0];
    for (let q = 0; q < row.length; q++) {
      const c = row[q],
        a = at(c),
        i = this.id(...a);
      if (this.isFree(...a)) {
        if (!ways.has(i) && ways.size < 12) ways.set(i, this.path(a, to)?.slice(1));
        const w = ways.get(i);
        // another place in the same cell may see more
        if (w?.length && open(a, w[0])) {
          if (!q) return undefined; // it is in no corner
          const out = [a, ...w];
          for (let k = from[c]; k !== from[k]; k = from[k]) out.unshift(at(k));
          return out;
        }
      }
      for (const [u, v] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const x = (c % n) + u,
          z = Math.floor(c / n) + v,
          k = z * n + x;
        if (x < 0 || z < 0 || x >= n || z >= n || from[k] >= 0 || !fits(...at(k))) continue;
        from[k] = c;
        row.push(k);
      }
    }
    return undefined;
  }
  /** `around`: circles that are in the way at the moment, although the grid knows nothing about them. */
  path(from: P2, to: P2, around: readonly [number, number, number][] = [], limit = 60000): P2[] | undefined {
    const shut: number[] = [],
      wide = 0.34; // half a cat and a little air
    for (const [x, z, r] of around)
      for (let dz = -r - wide; dz <= r + wide; dz += this.cell / 2)
        for (let dx = -r - wide; dx <= r + wide; dx += this.cell / 2) {
          const i = this.id(x + dx, z + dz);
          if (i < 0 || !this.open(i) || Math.hypot(dx, dz) > r + wide || Math.hypot(x + dx - from[0], z + dz - from[1]) < 0.5) continue;
          this.free[i] = 0;
          shut.push(i);
        }
    const p = this.search(from, to, limit);
    for (const i of shut) this.free[i] = 1;
    return p;
  }
  private search(from: P2, to: P2, limit: number): P2[] | undefined {
    const s0 = this.nearest(...from, 2),
      g0 = this.nearest(to[0], to[1], 4, from);
    if (!s0 || !g0) return undefined;
    const s = this.id(...s0),
      g = this.id(...g0),
      nx = this.nx,
      N = nx * this.nz,
      G = new Float32Array(N).fill(Infinity),
      prev = new Int32Array(N).fill(-1),
      heap: [number, number][] = [];
    const gi = g % nx,
      gj = Math.floor(g / nx);
    const push = (f: number, i: number): void => {
        heap.push([f, i]);
        let k = heap.length - 1;
        while (k) {
          const p = (k - 1) >> 1;
          if (heap[p][0] <= heap[k][0]) break;
          [heap[p], heap[k]] = [heap[k], heap[p]];
          k = p;
        }
      },
      pop = (): number => {
        const t = heap[0][1],
          e = heap.pop()!;
        if (heap.length) {
          heap[0] = e;
          let k = 0;
          for (;;) {
            let c = 2 * k + 1;
            if (c >= heap.length) break;
            if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
            if (heap[k][0] <= heap[c][0]) break;
            [heap[k], heap[c]] = [heap[c], heap[k]];
            k = c;
          }
        }
        return t;
      };
    const hh = (i: number): number => Math.hypot((i % nx) - gi, Math.floor(i / nx) - gj);
    G[s] = 0;
    push(hh(s), s);
    const done = new Uint8Array(N);
    let it = 0;
    while (heap.length && it++ < limit) {
      const c = pop();
      if (c === g) break;
      if (done[c]) continue;
      done[c] = 1;
      const ci = c % nx,
        cj = Math.floor(c / nx);
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const i = ci + di,
            j = cj + dj;
          if (i < 0 || j < 0 || i >= nx || j >= this.nz) continue;
          const n = j * nx + i;
          if (done[n] || !this.open(n) || (di && dj && (!this.open(cj * nx + i) || !this.open(j * nx + ci)))) continue;
          const v = G[c] + (di && dj ? 1.414 : 1) * this.cost[n];
          if (v < G[n]) {
            G[n] = v;
            prev[n] = c;
            push(v + hh(n), n);
          }
        }
    }
    if (prev[g] < 0 && g !== s) return undefined;
    const raw: P2[] = [];
    for (let c = g; c >= 0; c = prev[c]) raw.push([B.x0 + ((c % nx) + 0.5) * this.cell, B.z0 + (Math.floor(c / nx) + 0.5) * this.cell]);
    raw.reverse();
    const out: P2[] = [raw[0]];
    let a = 0;
    while (a < raw.length - 1) {
      let b = Math.min(raw.length - 1, a + 14);
      while (b > a + 1 && !this.clear(raw[a], raw[b])) b--;
      out.push(raw[b]);
      a = b;
    }
    return out;
  }
}
