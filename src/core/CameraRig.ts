import * as THREE from 'three';
import { CONFIG } from '../config';
import { clamp, damp, dampAngle, lerp, smooth, wrapAngle } from './util';
import type { World } from '../world/World';

const K = CONFIG.camera,
  E = K.eyes,
  D2R = Math.PI / 180;
// scratch space: the camera runs every frame and leaves nothing for the garbage collector
const dir = new THREE.Vector3(),
  origin = new THREE.Vector3(),
  aim = new THREE.Vector3(),
  eye = new THREE.Vector3(),
  ray = new THREE.Vector3(),
  pace = new THREE.Vector3(),
  low = new THREE.Vector3(),
  leaf = new THREE.Vector3(),
  straight = new THREE.Vector3(),
  quat = new THREE.Quaternion(),
  euler = new THREE.Euler(0, 0, 0, 'YXZ'),
  UP = new THREE.Vector3(0, 1, 0);
/**
 * Places for the lens when the way straight back is too short: [swung to a side, raised], in radians. Each costs something, so the
 * camera leaves its usual place only for a view that is worth it.
 */
const WAYS = (
  [
    [0, 0],
    [0.34, 0],
    [-0.34, 0],
    [0, 0.34],
    [0.36, 0.34],
    [-0.36, 0.34],
    [0, 0.68],
    [0.7, 0.3],
    [-0.7, 0.3],
    [0.45, 0.68],
    [-0.45, 0.68],
    [0, 1],
    [1.05, 0.5],
    [-1.05, 0.5],
    [1.57, 0.1],
    [-1.57, 0.1],
    [1.57, 0.55],
    [-1.57, 0.55],
    [2.3, 0.25],
    [-2.3, 0.25],
    [3.14, 0.3],
  ] as const
).map(([swing, lift]) => ({ swing, lift, cost: 0.42 * Math.abs(swing) + 0.25 * lift + 0.45 * lift * lift, free: 9, hidden: false }));
/** What hangs and stands about at home without being solid: the potted firs, the garland round the window, the stockings. */
const AT_HOME = (
  [
    [-1.75, 0.4, 1.15, -0.65, 1.6, 2.25],
    [0.65, 0.4, 1.15, 1.8, 1.65, 2.25],
    [-1.6, 1.4, 0, 1.6, 2.75, 0.7],
    [-4.6, 0.5, 2.7, -3.25, 1.6, 5.3],
  ] as const
).map(([a, b, c, d, e, f]) => new THREE.Box3(new THREE.Vector3(a, b, c), new THREE.Vector3(d, e, f)));
/** A picture somebody else composes for a while: where the lens stands, what it looks at (it swings around that), its angle. */
export interface Shot {
  p: THREE.Vector3;
  at: THREE.Vector3;
  fov: number;
}

/** Vertical angle of the cat's-eye lens: portrait screens need more of it, very wide ones less. */
export function eyeFov(aspect: number): number {
  const v = (w: number): number => (2 * Math.atan(Math.tan((w * D2R) / 2) / aspect)) / D2R;
  return clamp(E.fov, Math.min(92, v(E.width[0])), v(E.width[1]));
}

/**
 * Two ways to look at the village. From behind: spring follow, sphere-swept boom, room-aware distance, speed-aware lens.
 * Through the cat's eyes: the head carries the camera softly, without roll and with only a hint of the gait.
 */
export class CameraRig {
  readonly cam = new THREE.PerspectiveCamera(K.outdoor.fov, 1, 0.05, 420);
  yaw = Math.PI;
  pitch = 0.16;
  private tYaw = Math.PI;
  private tPitch = 0.16;
  private focus = new THREE.Vector3();
  private dist = 3;
  private boom = 3;
  private fov: number = K.outdoor.fov;
  private manual = 0;
  private ready = false;
  skyTime = 0;
  override?: { dist?: number; height?: number };
  private inK = 0;
  reduce = false;
  /** Wanted: looking through the cat's eyes instead of over its back. */
  first = false;
  /** Right now the cat is better seen from outside (rolling, sleeping, ...): the view glides out and comes back by itself. */
  out = false;
  /** The cat walks by itself: the view turns with it and comes to rest on its nose. */
  follow = false;
  private trail = 0;
  /** 0 behind the cat .. 1 in its eyes. */
  k = 0;
  /** Darkness between the two views when movements are to be kept calm: then the view cuts instead of flying. */
  blink = 0;
  private steering = 0;
  private goalYaw = 0;
  private goalPitch?: number;
  private seeking = false;
  /** The head joint seen from the paws, smoothed, and the heading of the body that carries it. */
  private head = new THREE.Vector3(0, 0.41, 0.33);
  private neck = this.head.clone();
  private body = 0;
  /** Height of the paws, smoothed, and how fast it changes. */
  private floor = 0;
  private rise = 0;
  private lastY = 0;
  /** How much of the way to the eyes is free of walls. */
  private free = 1;
  /** Which of WAYS the lens takes, and how far it has got there (value and speed). */
  private way = 0;
  private swing = [0, 0];
  private lift = [0, 0];
  private next = -1;
  /** Where the cat was, to know where it will be in a moment. */
  private last = new THREE.Vector3();
  private vel = new THREE.Vector3();
  /** Seconds a post or a trunk has stood in the line of sight. */
  private thin = 0;
  /** 0..1: raised above the roofs of the train that passes under the lens. */
  private over = 0;
  /** Wanted, 0..1: somebody walks right behind the cat, so the lens rises to look over them. */
  high = 0;
  private raised = 0;
  /** The guest picture and how much of it is seen, 0..1. */
  private shot?: Shot;
  private guest: Shot = { p: new THREE.Vector3(), at: new THREE.Vector3(), fov: 40 };
  private shown = 0;
  /** The way round to it, in radians. */
  private round = 0;
  constructor(private world: World) {}
  /** Hands the view over to a composed picture, or takes it back; it glides there and back around what the picture shows. */
  show(s?: Shot): void {
    this.shot = s;
    if (!s) return;
    if (this.shown === 0) this.round = 0;
    this.guest.p.copy(s.p);
    this.guest.at.copy(s.at);
    this.guest.fov = s.fov;
  }
  /** The lens is so deep in the cat's head that the head itself has to go. */
  get worn(): boolean {
    return this.k > 0.78 && this.shown < 0.16;
  }
  /** Behind the cat at once, without gliding: the story goes on somewhere else. */
  cut(): void {
    this.shot = undefined;
    this.k = this.blink = this.shown = 0;
  }
  /** Which way the camera of play looks when it is taken up again; only while nobody looks through it. */
  turnTo(yaw: number): void {
    this.yaw = this.tYaw = yaw;
    this.way = 0;
    this.swing.fill(0);
    this.lift.fill(0);
  }
  /** The keys mean "forward" and "turn" as long as this is true. */
  get eyes(): boolean {
    return this.first && !this.out;
  }
  /** Adopts the pose of a cinematic camera so play starts without a jump. */
  adopt(from: THREE.PerspectiveCamera, target: THREE.Vector3): void {
    const d = from.position.clone().sub(target);
    this.dist = this.boom = d.length();
    this.yaw = this.tYaw = Math.atan2(-d.x, -d.z);
    this.pitch = this.tPitch = clamp(Math.asin(clamp(d.y / this.dist, -1, 1)), K.minPitch, K.maxPitch);
    this.focus.copy(target);
    this.fov = from.fov;
    this.ready = true;
    this.manual = 1.2;
    this.seeking = false;
    this.k = this.blink = this.steering = this.way = this.thin = this.over = this.shown = this.raised = 0;
    this.shot = undefined;
    this.swing.fill(0);
    this.lift.fill(0);
  }
  drag(dx: number, dy: number, h: number): void {
    if (!dx && !dy) return;
    const s = 3.0 / h;
    this.tYaw -= dx * s;
    this.tPitch = this.limit(this.tPitch + dy * s);
    this.manual = 2.6;
    this.seeking = false;
  }
  /** Turns the view while a key or the stick is held; x > 0 is to the right. */
  steer(x: number, dt: number): void {
    const v = damp(this.steering, x * E.turn, x ? 7 : 16, dt);
    this.steering = Math.abs(v) < 0.01 && !x ? 0 : v;
    this.tYaw -= this.steering * dt;
  }
  /** Turns the gaze to something worth seeing at the pace of a calm head; a drag, a key or walking on takes over at any time. */
  face(yaw: number, pitch?: number): void {
    const d = wrapAngle(yaw - this.yaw);
    if (Math.abs(d) < 0.05) this.tYaw = this.yaw + d;
    this.goalYaw = yaw;
    this.goalPitch = pitch;
    this.seeking = true;
  }
  private limit(p: number): number {
    return this.eyes ? clamp(p, E.minPitch, E.maxPitch) : clamp(p, K.minPitch, K.maxPitch);
  }
  target(pos: THREE.Vector3, indoors: boolean, h = 0.5): THREE.Vector3 {
    return new THREE.Vector3(pos.x, pos.y + (indoors ? K.indoor.look : K.outdoor.look) + h - 0.5, pos.z);
  }
  setFirst(v: boolean): void {
    if (this.first !== v) this.seeking = false;
    this.first = v;
  }
  private lens: number = E.fov;
  /** Where the cat looks when nobody tells it to: tall and wide screens show the same stretch of ground at their lower edge. */
  private ahead(run: number): number {
    return (lerp(E.below[0], E.below[1], run) - this.lens / 2) * D2R;
  }

  /** `head` is the joint of the cat's head after its pose for this frame is known. */
  update(
    dt: number,
    aspect: number,
    pos: THREE.Vector3,
    catYaw: number,
    speed: number,
    moving: boolean,
    indoors: boolean,
    head?: THREE.Vector3,
  ): void {
    this.manual = Math.max(0, this.manual - dt);
    this.inK = damp(this.inK, indoors ? 1 : 0, 3, dt);
    this.glide(dt);
    const run = smooth(2.6, 5.4, speed),
      c = this.cam;
    this.lens = eyeFov(aspect) + (this.reduce ? 0 : run * 4);
    this.turn(dt, catYaw, moving, run, indoors);
    this.behind(dt, aspect, pos, run, indoors);
    c.fov = this.fov;
    if (head) this.carry(dt, pos, catYaw, head, run);
    if (this.k > 0) {
      const e = this.reduce ? 1 : smooth(0, 1, this.k);
      this.inside(dt, pos, indoors);
      // over the back and the ears, never through them
      c.position.lerp(eye, e).addScaledVector(UP, Math.sin(e * Math.PI) * 0.34);
      euler.set(-this.pitch, this.yaw + Math.PI, 0);
      c.quaternion.slerp(quat.setFromEuler(euler), e);
      c.fov = lerp(this.fov, this.lens, e);
    } else this.free = 1;
    if (this.shown > 0) this.stage(aspect);
    c.near = this.k > 0.5 ? E.near : 0.05;
    c.aspect = aspect;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.skyTime = c.getWorldDirection(dir).y > 0.17 && !indoors ? this.skyTime + dt : 0;
  }

  /** Moves between the two views: a short flight, or a cut in the dark when movements are to be kept calm. */
  private glide(dt: number): void {
    const to = this.eyes ? 1 : 0,
      was = this.k,
      on = this.shot ? 1 : 0;
    if (!this.reduce) {
      this.blink = 0;
      // behind a guest picture nobody sees the camera change its place
      if (was !== to) this.k = this.shown >= 1 ? to : clamp(was + Math.sign(to - was) * (dt / E.glide));
      // the longer the way round, the longer it takes
      if (this.shown !== on) this.shown = clamp(this.shown + Math.sign(on - this.shown) * (dt / (1.15 + 0.25 * Math.abs(this.round))));
    } else if (was === to && this.shown === on) this.blink = Math.max(0, this.blink - dt / 0.3);
    else if ((this.blink = Math.min(1, this.blink + dt / 0.2)) >= 1) {
      this.k = to;
      this.shown = on;
    }
    // both views begin with their own resting gaze
    if (was === 1 - to && this.k !== was) this.tPitch = to ? this.ahead(0) : 0.17;
  }
  private turn(dt: number, catYaw: number, moving: boolean, run: number, indoors: boolean): void {
    if (moving || this.steering) this.seeking = false;
    // the last corner of a walk is often turned just before the goal
    this.trail = this.follow ? 1.2 : this.steering || this.manual > 0 ? 0 : Math.max(0, this.trail - dt);
    if (this.seeking) {
      const d = wrapAngle(this.goalYaw - this.tYaw),
        p = this.goalPitch ?? this.tPitch;
      this.tYaw += clamp(d * (1 - Math.exp(-3.4 * dt)), -E.turn * dt, E.turn * dt);
      this.tPitch = damp(this.tPitch, p, 2.6, dt);
      this.seeking = Math.abs(d) > 0.005 || Math.abs(p - this.tPitch) > 0.005;
    } else if (this.manual <= 0) {
      const d = wrapAngle(catYaw - this.tYaw);
      if (this.eyes) {
        if (this.trail > 0) this.tYaw += clamp(d * (1 - Math.exp(-3.2 * dt)), -E.turn * dt, E.turn * dt);
        if (moving) this.tPitch = damp(this.tPitch, this.ahead(run), 1.4, dt);
      } else if (moving) {
        if (Math.abs(d) < 2.5) this.tYaw += d * (1 - Math.exp(-K.autoAlign * (0.5 + run) * dt));
        this.tPitch = damp(this.tPitch, indoors ? 0.26 : 0.17, 0.5, dt);
      }
    }
    this.tPitch = this.limit(this.tPitch);
    this.yaw += wrapAngle(this.tYaw - this.yaw) * (1 - Math.exp(-13 * dt));
    this.pitch = damp(this.pitch, this.tPitch, 13, dt);
  }
  /** Direction from the cat to the lens. */
  private from(yaw: number, pitch: number, o: THREE.Vector3): THREE.Vector3 {
    const c = Math.cos(pitch);
    return o.set(-Math.sin(yaw) * c, Math.sin(pitch) + 0.1 * c, -Math.cos(yaw) * c).normalize();
  }
  /** The camera on its boom behind the cat; it keeps running while we look through the eyes, so the way back is always ready. */
  private behind(dt: number, aspect: number, pos: THREE.Vector3, run: number, indoors: boolean): void {
    this.raised = damp(this.raised, this.high, 2, dt);
    const lean = clamp(this.pitch, K.minPitch, K.maxPitch),
      // whoever looks up at the sky wants to see the sky
      above = this.raised * smooth(-0.25, 0.1, lean),
      pitch = Math.min(K.maxPitch, lean + 0.36 * above),
      f = this.focus,
      P = this.world.physics,
      y = pos.y + (indoors ? K.indoor.look : K.outdoor.look) + 0.16 * smooth(-0.1, -0.55, pitch);
    if (!this.ready) {
      f.set(pos.x, y, pos.z);
      this.last.copy(pos);
      this.ready = true;
    }
    const k = K.stiffness + run * 2;
    f.x = damp(f.x, pos.x, k * 1.6, dt);
    f.z = damp(f.z, pos.z, k * 1.6, dt);
    f.y = damp(f.y, y, k, dt);
    pace.subVectors(pos, this.last).divideScalar(Math.max(dt, 1e-3));
    this.last.copy(pos);
    if (pace.lengthSq() > 100) this.vel.set(0, 0, 0);
    else this.vel.lerp(pace, 1 - Math.exp(-9 * dt));
    const tall = aspect < 0.8 ? K.portraitDist : 1,
      base = this.override?.dist ?? lerp(K.outdoor.dist, K.indoor.dist, this.inK) * tall * (1 + run * 0.05) * (1 + 0.12 * above);
    this.dist = damp(this.dist, base * (1 - 0.42 * smooth(0.05, -0.5, pitch)), 3.4, dt);
    origin.set(f.x, f.y + 0.1, f.z);
    this.choose(dt, pitch);
    this.from(this.yaw + this.swing[0], Math.min(1.3, pitch + this.lift[0]), dir);
    const hit = P.sweep(origin, dir, this.dist, K.collide, true),
      free = Math.max(0.6, this.past(dt, hit, indoors) ? this.dist : hit < this.dist ? hit - 0.05 : this.dist);
    // in quickly, but never from one picture to the next; out again at leisure
    this.boom =
      free < this.boom ? Math.max(free, damp(this.boom, free, 13, dt) - 2 * dt, this.boom - 14 * dt) : damp(this.boom, free, 2.4, dt);
    const c = this.cam;
    c.position.copy(origin).addScaledVector(dir, this.boom);
    const g = this.world.terrain.height(c.position.x, c.position.z) + 0.24;
    if (!indoors && c.position.y < g) c.position.y = g;
    this.ride(dt, c.position, pos);
    // close up it looks at the middle of the cat and opens a little, so that all of it stays in the picture
    const near = smooth(2.1, 1.05, this.boom),
      high = smooth(0.15, 0.7, this.lift[0]);
    aim.set(f.x, lerp(f.y + lerp(0.16, 0.1, this.inK), pos.y + 0.36, Math.max(near, high)), f.z);
    c.lookAt(aim);
    if (pitch < 0) c.rotateX(-pitch * 0.55 * (1 - high));
    this.fov = damp(
      this.fov,
      lerp(K.outdoor.fov, K.indoor.fov, this.inK) + (aspect < 0.8 ? 12 : 0) + (this.reduce ? 0 : run * K.runFov) + near * 11,
      3,
      dt,
    );
  }
  /** Looks for the best place for the lens: usually straight behind the cat, in a corner higher up or on the freer side. */
  private choose(dt: number, pitch: number): void {
    const P = this.world.physics,
      want = this.dist,
      // where the cat will be when the camera has got there
      at = ray.copy(origin).addScaledVector(this.vel, 0.24),
      look = (i: number): void => {
        const w = WAYS[i];
        w.free = P.sweep(at, this.from(this.yaw + w.swing, Math.min(1.3, pitch + w.lift), dir), want, K.collide, true);
        // its head may be in sight while a box or a bench hides the rest: look from the lens at its belly as well
        eye.copy(at).addScaledVector(dir, Math.min(want, w.free));
        low.set(at.x, at.y - 0.42, at.z);
        const l = dir.subVectors(eye, low).length();
        w.hidden = P.sweep(low, dir.divideScalar(l), l, 0.03, true) < l * 0.96;
        for (let k = 1; k > 0.3 && !w.hidden; k -= 0.3) w.hidden = this.leaves(leaf.copy(low).addScaledVector(dir, l * k));
      },
      cost = (i: number): number => {
        const w = WAYS[i],
          short = 1 - Math.min(1, w.free / want);
        // somebody who turns the view by hand means that side
        return (
          1.7 * short * smooth(0.08, 0.4, short) +
          (w.hidden ? 0.7 : 0) +
          // never nearer than the cat is long
          0.8 * smooth(1.2, 0.95, w.free) +
          w.cost +
          (this.manual > 1.6 ? 0.3 * Math.abs(w.swing) : 0) -
          (i === this.way ? 0.09 : 0)
        );
      };
    look(0);
    const fine = WAYS[0].free > want * 0.92 && !WAYS[0].hidden;
    if (fine && !this.way) this.next = -1;
    else {
      // the first time all of them, then a few per frame
      const n = this.next < 0 ? WAYS.length - 1 : 3;
      for (let i = 0; i < n; i++) {
        this.next = (Math.max(0, this.next) % (WAYS.length - 1)) + 1;
        look(this.next);
      }
      if (this.way) look(this.way);
      let best = 0;
      for (let i = 1; i < WAYS.length; i++) if (cost(i) < cost(best)) best = i;
      this.way = best;
    }
    const w = WAYS[this.way],
      rate = this.boom < 1.3 ? 8 : 5;
    this.ease(this.swing, w.swing, rate, dt);
    this.ease(this.lift, w.lift, rate, dt);
    // far round to the side the camera makes itself at home there, instead of leaning back at the first step
    const d = this.manual > 0 ? 0 : clamp(this.swing[0], -1.3 * dt, 1.3 * dt) * smooth(0.45, 0.8, Math.abs(this.swing[0]));
    this.yaw += d;
    this.tYaw += d;
    this.swing[0] -= d;
  }
  /** What "forward" means in the picture of the moment. */
  get heading(): number {
    return this.yaw + (this.k > 0.5 ? 0 : this.swing[0]);
  }
  /** Branches have no colliders, but nobody wants to look out of a fir. */
  private leaves(p: THREE.Vector3): boolean {
    const w = this.world;
    for (const t of w.pines) {
      const x = p.x - t.x,
        z = p.z - t.z;
      if (Math.abs(x) > 2.2 || Math.abs(z) > 2.2) continue;
      // cones about three times as high as they are wide at the foot
      const r = t.r * (1 - (p.y - w.terrain.height(t.x, t.z)) / (3 * t.r));
      if (Math.hypot(x, z) < r + 0.1) return true;
    }
    for (const b of AT_HOME) if (b.containsPoint(p)) return true;
    return false;
  }
  /** A mass on a spring that never overshoots. */
  private ease(v: number[], to: number, rate: number, dt: number): void {
    const x = v[0] - to,
      t = (v[1] + rate * x) * dt,
      e = Math.exp(-rate * dt);
    v[1] = (v[1] - rate * t) * e;
    v[0] = to + (x + t) * e;
  }
  /** Only a lamp post or a trunk stands in between and the lens itself is free: nobody zooms in for that, unless it stays. */
  private past(dt: number, hit: number, indoors: boolean): boolean {
    const far = this.dist;
    if (hit >= far) {
      this.thin = Math.max(0, this.thin - dt);
      return false;
    }
    if (this.thin < 1.2 && this.boom > far * 0.8) {
      const P = this.world.physics,
        // seen from where the lens wants to be; to both sides of a post the way is free, but not beside a wall or a deck
        clear = (aside: number): number => {
          eye.copy(origin).addScaledVector(dir, far);
          eye.x -= dir.z * aside;
          eye.z += dir.x * aside;
          return P.sweep(eye, ray, far - 0.5, 0.12, true);
        };
      ray.copy(dir).negate();
      const back = clear(0);
      if (back > 0.05 && far - hit - back < 0.75 && clear(0.55) > far - 0.6 && clear(-0.55) > far - 0.6) {
        this.thin += dt;
        return true;
      }
      // indoors a chair may slide past before the cat while the lens swings round it to a place that is free
      eye.copy(origin).addScaledVector(dir, far);
      if (indoors && back > 0.4 && far - hit - back < 1.1 && WAYS[this.way].free > far * 0.92 && this.world.inside(eye)) {
        this.thin += dt;
        return true;
      }
    }
    return false;
  }
  /** The train runs on under the lens instead of through it. */
  private ride(dt: number, p: THREE.Vector3, pos: THREE.Vector3): void {
    const W = CONFIG.world,
      close = Math.abs(p.x - W.plaza.x) < 9 && Math.abs(p.z - W.plaza.z) < 9;
    this.over = damp(this.over, close ? smooth(1.7, 0.7, this.world.solids.distance(p.x, p.z, undefined, 'train')) : 0, 3.2, dt);
    if (this.over > 0.002) p.y = Math.max(p.y, lerp(p.y, Math.max(pos.y, W.ground) + 2, this.over));
  }
  /** Mixes in the guest picture: the lens goes round what it shows, never through it. */
  private stage(aspect: number): void {
    const c = this.cam,
      g = this.guest,
      e = this.reduce ? 1 : smooth(0, 1, this.shown),
      direct = smooth(0, 0.6, this.k), // close to the head there is no going round any more
      x = c.position.x - g.at.x,
      z = c.position.z - g.at.z,
      a0 = Math.atan2(x, z),
      a1 = Math.atan2(g.p.x - g.at.x, g.p.z - g.at.z),
      r = lerp(Math.hypot(x, z), Math.hypot(g.p.x - g.at.x, g.p.z - g.at.z), e);
    // once on its way round, it keeps to that side
    this.round += wrapAngle(a1 - a0 - this.round);
    const a = a0 + this.round * e;
    // what it looked at before, as far away as the cat
    c.getWorldDirection(aim)
      .multiplyScalar(lerp(this.boom, 1.5, direct))
      .add(c.position);
    // from the eyes and back into them it is a short straight flight; on the way there one turns into the other
    straight.copy(c.position).lerp(g.p, e).y += Math.sin(e * Math.PI) * 0.15;
    c.position.set(g.at.x + Math.sin(a) * r, lerp(c.position.y, g.p.y, e) + Math.sin(e * Math.PI) * 0.25, g.at.z + Math.cos(a) * r);
    c.position.lerp(straight, direct);
    c.lookAt(aim.lerp(g.at, smooth(0, 0.8, e)));
    c.fov = lerp(c.fov, g.fov + (aspect < 0.8 ? 14 : 0), e);
  }
  /** Follows the head in the cat's own space, so speed adds no lag and the gait is all but gone. */
  private carry(dt: number, pos: THREE.Vector3, catYaw: number, head: THREE.Vector3, run: number): void {
    const x = head.x - pos.x,
      z = head.z - pos.z,
      s = Math.sin(catYaw),
      c = Math.cos(catYaw),
      k = this.reduce ? 4 : lerp(8, 5.5, run),
      n = this.neck;
    // two soft steps in a row: a gallop throws the head up and down by 18 cm and hardly any of it may reach the eyes
    n.set(damp(n.x, x * c - z * s, k, dt), damp(n.y, head.y - pos.y, k, dt), damp(n.z, x * s + z * c, k, dt));
    this.head.lerp(n, 1 - Math.exp(-k * dt));
    this.body = dampAngle(this.body, catYaw, 18, dt); // the story may turn the cat on the spot; its eyes swing round
    // steps become ramps; carrying the vertical speed along keeps the eyes from sinking or floating on a slope
    this.rise = damp(this.rise, clamp((pos.y - this.lastY) / Math.max(dt, 1e-3), -3.5, 3.5), 10, dt);
    this.lastY = pos.y;
    this.floor = Math.abs(pos.y - this.floor) > 0.8 ? pos.y : damp(this.floor + this.rise * dt, pos.y, 12, dt);
  }
  /** Finds the place of the eyes; near a wall it slides back over the shoulders instead of into the wall or the fur. */
  private inside(dt: number, pos: THREE.Vector3, indoors: boolean): void {
    const h = this.head,
      s = Math.sin(this.body),
      c = Math.cos(this.body),
      a = E.ahead * Math.cos(this.pitch);
    eye.set(
      pos.x + h.x * c + h.z * s + Math.sin(this.yaw) * a,
      this.floor + h.y + E.up,
      pos.z - h.x * s + h.z * c + Math.cos(this.yaw) * a,
    );
    if (!indoors) eye.y = Math.max(eye.y, this.world.terrain.height(eye.x, eye.z) + 0.16);
    const P = this.world.physics,
      up = Math.max(0.25, eye.y - this.floor - 0.35);
    origin.set(pos.x, this.floor + 0.35, pos.z);
    origin.y += P.sweep(origin, UP, up, E.collide, true);
    ray.copy(eye).sub(origin);
    const l = ray.length(),
      hit = l > 1e-3 ? P.sweep(origin, ray.divideScalar(l), l, E.collide, true) / l : 1;
    this.free = damp(this.free, hit, hit < this.free ? 30 : 6, dt);
    eye.lerpVectors(origin, eye, Math.min(this.free, hit + 0.05));
  }
}
