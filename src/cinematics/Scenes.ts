import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CONFIG } from '../config';
import type { Assets } from '../core/Assets';
import { meshesOf } from '../core/Assets';
import type { Audio } from '../core/Audio';
import type { CameraRig } from '../core/CameraRig';
import type { Renderer } from '../core/Renderer';
import { Soft } from '../core/soft';
import { clamp, damp, dampAngle, lerp, smooth, TAU, wrapAngle } from '../core/util';
import { BEAT, CUSHION, HOME, stage, type At } from '../cat/Awaken';
import { gaits, settle, stride } from '../cat/Bearing';
import type { CatController } from '../cat/CatController';
import { CatModel } from '../cat/CatModel';
import { ease } from '../cat/pose';
import type { Play } from '../gameplay/Play';
import { CARD, type Museum } from '../museum/Museum';
import type { World } from '../world/World';
import { christmasLook, nookCamera } from './looks';
import { monotone } from './Portal';

const V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z),
  N = CONFIG.nook,
  W = CONFIG.world,
  UP = V(0, 1, 0),
  /** Leaning in over the sill, near enough to see the lids open. */
  CLOSE = V(-0.14, 1.74, 3.0),
  /** Metres per second at which the portal hands its camera over. */
  DRIFT = 0.0246;
const at = (t: number, dt: number, x: number): boolean => t >= x && t - dt < x;
const curve = (p: THREE.Vector3[]): THREE.CatmullRomCurve3 => new THREE.CatmullRomCurve3(p, false, 'centripetal');

/**
 * The cat wakes, stretches and hops down to you (cat/Awaken.ts). The camera leans in to its face, goes along with the leap and
 * ends where the camera of play already stands, so nothing changes in the moment the cat is yours. A key makes the cat hurry.
 */
export class Awakening {
  t = 0;
  readonly length = BEAT.end;
  readonly cam = new THREE.PerspectiveCamera(30, 1, 0.05, 420);
  private nook = new THREE.PerspectiveCamera();
  private home = V(HOME.x, HOME.y, HOME.z);
  /** Seconds of the performance per second, and whether somebody cannot wait. */
  private pace = 1;
  private haste = false;
  private dof = 0;
  private focus = 3;
  private g: At = { x: 0, y: 0, z: 0, yaw: 0 };
  private aim = V();
  private q = new THREE.Quaternion();
  private m = new THREE.Matrix4();
  constructor(
    private world: World,
    private cat: CatController,
    private rig: CameraRig,
    private audio: Audio,
    private r: Renderer,
  ) {}
  /** The sleeping cat exactly as the visitor first sees it. */
  pose(): void {
    const c = this.cat;
    c.frozen = true;
    c.asleep = false;
    c.resting = undefined;
    c.model.root.visible = true;
    c.model.eyesClosed = 1;
    c.model.blink = 1;
    c.model.u.uSnow.value = c.snowLoad = 0;
    c.place(CUSHION.x, CUSHION.y, CUSHION.z, CUSHION.yaw);
    c.model.motion.airborne = false;
    c.model.snap('Sleep', 0.5);
  }
  start(): void {
    this.t = 0;
    this.pace = 1;
    this.haste = false;
    const m = this.cat.model,
      a = this.r.width / this.r.height,
      I = CONFIG.camera.indoor,
      spot = this.rig.target(this.home, true),
      yaw = 2.15,
      pitch = 0.24;
    this.dof = this.r.look.dof;
    this.focus = this.r.look.focus;
    m.play('Awaken', { fade: 0.4, hold: true, rate: 0 });
    m.setBase('Idle');
    // the camera of play takes its place behind the spot where the cat will be yours, long before anybody looks through it
    this.cam.fov = I.fov + (a < 0.8 ? 12 : 0);
    this.cam.position
      .set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch))
      .multiplyScalar(I.dist * (a < 0.8 ? CONFIG.camera.portraitDist : 1))
      .add(spot);
    this.rig.adopt(this.cam, spot);
    this.rig.out = true;
    nookCamera(this.cam, a);
  }
  hurry(): void {
    if (this.t > 2.4) this.haste = true;
  }
  update(dt: number): boolean {
    const c = this.cat,
      m = c.model,
      A = this.audio,
      B = BEAT,
      // nothing makes a cat fall faster
      fall = smooth(B.push - 0.25, B.push, this.t) * smooth(B.touch + 0.4, B.touch + 0.1, this.t);
    this.pace = damp(this.pace, this.haste ? lerp(2.4, 1.15, fall) : 1, 5, dt);
    const d = dt * this.pace,
      t = (this.t = Math.min(this.length, this.t + d));
    if (at(t, d, 0.25)) m.twitchNow();
    if (at(t, d, B.eyes)) A.play('trill', { gain: 0.6, rate: 0.95 });
    if (at(t, d, B.yawn + 0.15)) A.play('cat_yawn');
    if (at(t, d, B.leap - 0.05)) A.play('jump_wood', { gain: 0.8 });
    if (at(t, d, B.touch)) A.play('land_wood');
    if (at(t, d, B.leap)) this.world.setShadowSpan(17); // the finer shadows of play; nobody sees the change in mid leap
    if (at(t, d, B.edge - 0.4)) m.stare(2.4);
    // the lids open to a slit, then all the way; content and half shut in the stretch
    m.eyesClosed = Math.max(
      1 - 0.45 * smooth(B.eyes, B.eyes + 0.6, t) - 0.55 * smooth(B.eyes + 0.8, B.eyes + 1.35, t),
      0.5 * smooth(B.reach + 0.1, B.bow, t) * smooth(B.round + 0.25, B.round - 0.1, t),
    );
    m.yawn = smooth(B.yawn, B.yawn + 0.7, t) * smooth(B.yawn + 1.5, B.yawn + 0.95, t);
    const g = stage(t, this.g);
    c.place(g.x, g.y, g.z, g.yaw);
    m.motion.airborne = t > B.leap - 0.05 && t < B.touch;
    m.actions.get('Awaken')!.time = Math.min(t, this.length - 1e-3);
    m.update(dt, { time: this.world.time });
    this.shoot(dt, t);
    const L = this.r.look,
      k = smooth(B.push - 1, B.touch, t);
    L.dof = this.dof * (1 - k);
    L.focus = lerp(this.focus, this.cam.position.distanceTo(this.aim), smooth(0.8, 2.5, t));
    if (t < this.length) return false;
    L.dof = 0;
    c.frozen = false;
    c.stop();
    m.stopShot();
    return true;
  }
  private shoot(dt: number, t: number): void {
    const cam = this.cam,
      a = this.r.width / this.r.height,
      lean = ease((t - 0.6) / 4.4),
      // the way in through the painting ends still gliding: that glide goes on and grows into the leaning in
      near = lean + ((1 - lean) * DRIFT * t) / (N.eye[2] - CLOSE.z),
      turn = ease((t - 0.8) / 3.4),
      from = BEAT.push - 1.1,
      away = ease((t - from) / (this.length - 0.1 - from)),
      settle = ease((t - BEAT.touch + 0.15) / (this.length - 0.1 - BEAT.touch + 0.15)),
      n = 8;
    nookCamera(this.nook, a);
    this.rig.update(dt, a, this.home, HOME.yaw, 0, false, true);
    // where the cat is, averaged over half a second, so that the lens goes along with the leap without a jerk
    this.aim.set(0, 0, 0);
    for (let i = 0; i < n; i++) {
      const g = stage(t + lerp(-0.24, 0.2, i / (n - 1)), this.g);
      this.aim.x += (g.x + Math.sin(g.yaw) * 0.16) / n;
      this.aim.y += (g.y + 0.34) / n;
      this.aim.z += (g.z + Math.cos(g.yaw) * 0.16) / n;
    }
    cam.position.copy(this.nook.position).lerp(CLOSE, near).lerp(this.rig.cam.position, away);
    this.q.setFromRotationMatrix(this.m.lookAt(cam.position, this.aim, UP));
    cam.quaternion.slerpQuaternions(this.nook.quaternion, this.q, turn).slerp(this.rig.cam.quaternion, settle);
    cam.fov = lerp(this.nook.fov * lerp(1, 0.9, near), this.rig.cam.fov, away);
    cam.aspect = a;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}

/** Seconds: while the screen is dark in the calm version, the lens changes from the church to the window. */
const CUT = 17;
/**
 * 0–21 s of the hidden ending: the village goes dark, the brightest star, light from the church, up to the aurora and home through the
 * window. Whoever came along watches it with the hero.
 */
export class Ending {
  t = 0;
  readonly length = 21;
  /** Movements are to be kept small: no flight, the lens stays with the cats before the church and is home after a moment in the dark. */
  calm = false;
  readonly cam = new THREE.PerspectiveCamera(46, 1, 0.05, 420);
  private p!: THREE.CatmullRomCurve3;
  private a!: THREE.CatmullRomCurve3;
  private kt!: (t: number) => number;
  private start0 = { p: V(), a: V(), f: 46 };
  private seatYaw = Math.PI;
  private catFrom = V();
  private catTo = V();
  private shots = 0;
  private gait = gaits();
  /** The brightest star, as far away as eyes can tell. */
  private star = V();
  /** 1 on an upright screen. */
  private tall = 0;
  constructor(
    private world: World,
    private cat: CatController,
    private play: Play,
    private audio: Audio,
    private r: Renderer,
  ) {}
  /**
   * The star lights up in the free sky to the right of the tower, where the cats look, then goes before the lens until it stands
   * over the valley behind the church (Matthew 2:9). Upright screens show less to the side and more above.
   */
  private shine(): void {
    const k = smooth(8.2, 11.8, this.t),
      az = lerp(lerp(24, 9, this.tall), lerp(3, -4, this.tall), k) * (Math.PI / 180),
      el = lerp(lerp(31, 39, this.tall), lerp(21.5, 20, this.tall), k) * (Math.PI / 180),
      d = this.world.sky.u.uStarAt.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    this.star.copy(d).multiplyScalar(60).add(this.catTo);
  }
  /** 0..1 darkness over the picture. */
  get veil(): number {
    return this.calm ? smooth(CUT - 0.8, CUT - 0.1, this.t) * (1 - smooth(CUT + 0.15, CUT + 1.2, this.t)) : 0;
  }
  /** `afar`: the cat was carried here in the dark, and whoever came along with it. */
  start(from: THREE.PerspectiveCamera, afar = false): void {
    this.t = 0;
    this.shots = 0;
    this.play.settle(true);
    const c = this.cat,
      C = W.church;
    c.frozen = true;
    c.stop();
    c.model.setBase('Idle');
    c.model.motion.relax();
    this.catFrom.copy(c.pos);
    this.catTo.set(C.x, 0, C.z + 8.6);
    this.catTo.y = this.world.terrain.height(this.catTo.x, this.catTo.z) + 0.02;
    from.updateMatrixWorld();
    this.play.gather(this.catTo, this.seatYaw, from, afar);
    this.tall = smooth(1.2, 0.75, from.aspect);
    this.shine();
    // the first look goes where the lens has been looking, or an upturned view would snap down; somewhat beyond the cat it turns gently
    this.start0.p.copy(from.position);
    from
      .getWorldDirection(this.start0.a)
      .multiplyScalar(2 * from.position.distanceTo(c.pos))
      .add(from.position);
    this.start0.f = from.fov;
    const s = this.catTo,
      // on an upright screen there is room for all of them only from a little further back
      far = this.play.alone ? 0 : smooth(1.2, 0.75, from.aspect);
    this.p = curve([
      this.start0.p.clone(),
      s.clone().add(V(0.75, 0.95 + 0.15 * far, 3.5 + 1.3 * far)),
      s.clone().add(V(0.35, 0.62 + 0.15 * far, 3.0 + 1.2 * far)),
      V(5.2, 1.6, -56),
      V(10, 8.5, -38),
      V(7, 12.5, -20),
      V(1.4, 6.4, -11),
      V(0, 2.02, -2.2),
      V(...N.eye),
    ]);
    this.a = curve([
      this.start0.a.clone(),
      s.clone().add(V(0, 0.9, -3)),
      V(C.x + 0.3, 5.6, C.z - 4),
      V(1.5, 1.6, -75),
      V(1, 13, -92),
      V(2.5, 9.5, -80),
      V(3.5, 0.5, -56),
      V(1.5, 0.8, -40),
      V(0, 1.72, 0),
    ]);
    this.kt = monotone([
      [0, 0],
      [3.2, 0.125],
      [7.4, 0.25],
      [12.4, 0.36],
      [15.6, 0.52],
      [17.4, 0.64],
      [19.0, 0.8],
      [20.1, 0.92],
      [21, 1],
    ]);
  }
  update(dt: number): boolean {
    this.t += dt;
    const t = this.t,
      w = this.world,
      c = this.cat,
      m = c.model,
      A = this.audio,
      O = w.order;
    const walk = clamp(t / 1.6),
      d = this.catFrom.distanceTo(this.catTo);
    const p = this.catFrom.clone().lerp(this.catTo, smooth(0, 1, walk));
    p.y = walk < 1 ? w.floorAt(p.x, p.z) + 0.02 : this.catTo.y;
    const mv = walk < 1 && d > 0.25;
    const yaw = mv
      ? dampAngle(c.yaw, Math.atan2(this.catTo.x - this.catFrom.x, this.catTo.z - this.catFrom.z), 8, dt)
      : dampAngle(c.yaw, this.seatYaw, 5, dt);
    const v = Math.hypot(p.x - c.pos.x, p.z - c.pos.z) / Math.max(dt, 1e-3);
    c.place(p.x, p.y, p.z, yaw);
    if (!mv) settle(m, 'sit');
    m.motion.want.lookPitch = -0.44 * smooth(3.9, 5.4, t);
    m.motion.want.lookYaw = wrapAngle(Math.atan2(this.star.x - p.x, this.star.z - p.z) - yaw) * smooth(3.9, 5.4, t);
    m.update(dt, v > 0.12 ? { time: w.time, speed: v, blend: stride(this.gait, v) } : { time: w.time });
    if (t > 18.4) m.root.visible = false;
    if (t >= CUT) this.play.dropCrown(true); // the window with both oranges comes into view
    // the friends stay where they are: small as they are in the end, they are in the picture until the hall has it back (App.returnFrame)
    this.shine();
    this.play.company(dt, this.cam, t > 4 ? this.star : undefined);
    // lights: out one by one, then back in rings from the church
    const rank: Record<string, number> = {
      church: 0,
      h3: 1,
      h2: 1.3,
      tree: 2.0,
      plaza: 2.3,
      h1: 2.6,
      h4: 3.0,
      h7: 3.3,
      h6: 3.5,
      h8: 3.6,
      h5: 3.9,
      cabin: 4.0,
      home: 4.4,
    };
    O.forEach((g, i) => {
      const off = g === 'home' ? smooth(3.0, 4.0, t) : smooth(0.4 + i * 0.24, 0.9 + i * 0.24, t);
      const on = g === 'church' ? smooth(5.0, 7.6, t) : smooth(8.4 + (rank[g] ?? 3) * 0.95, 9.4 + (rank[g] ?? 3) * 0.95, t);
      w.setPower(g, Math.max(0.03, 1 - off, on * (1 + 0.45 * Math.sin(clamp(on) * Math.PI))));
    });
    w.setPower('lamps', Math.max(0.03, 1 - smooth(1.0, 3.8, t), smooth(9.2, 13, t)));
    if (t < 4 && Math.floor(t / 0.42) !== Math.floor((t - dt) / 0.42)) A.play('radio_click', { gain: 0.6, rate: 0.7 }); // somebody turns the lights off, house by house
    const S = w.sky.u;
    S.uStar.value = smooth(3.8, 5.6, t) * (1 - smooth(19.5, 21, t) * 0.85) * (0.92 + 0.08 * Math.sin(t * 5));
    S.uAurora.value = lerp(0.28, 1.05, smooth(12, 15, t) * (1 - smooth(19, 21, t) * 0.65));
    w.setChurchDoor(Math.max(smooth(4.4, 6.4, t), this.play.ajar));
    if (at(t, dt, 4.4)) A.play('star', { gain: 0.8, rate: 2 ** (-5 / 12) });
    if (at(t, dt, 8)) {
      A.play('church_bell');
      w.ringBell();
    }
    if (at(t, dt, 8.3)) A.play('sparkle', { gain: 0.9 });
    if (at(t, dt, 10.4)) {
      A.play('church_bell', { gain: 0.7, rate: 2 ** (2 / 12) });
      w.ringBell();
    }
    if (at(t, dt, 13)) A.play('portal_whoosh', { gain: 0.5, rate: 0.6 });
    if (t > 8 && t < 13.4) {
      const n = Math.round(150 * dt + Math.random());
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU,
          r = (t - 8) * 7.5 + Math.random() * 3;
        const x = W.church.x + Math.cos(a) * r,
          z = W.church.z + 4 + Math.sin(a) * r;
        w.fx.emit({
          p: V(x, w.terrain.height(x, z) + 0.3 + Math.random() * 1.4, z),
          v: V(Math.cos(a) * 1.6, 0.4 + Math.random() * 0.7, Math.sin(a) * 1.6),
          life: 1.7,
          size: [0.17, 0.05],
          color: new THREE.Color(1, 0.7, 0.28),
          alpha: 0.9,
          kind: 1,
          drag: 0.8,
        });
      }
    }
    if (t > 13.2 && t < 18 && t > 13.2 + this.shots * 0.36) {
      this.shots++;
      this.play.shoot(Math.PI + (Math.random() - 0.5) * 0.5);
    }
    const cam = this.cam,
      home = this.calm && t >= CUT,
      k = home ? 1 : this.calm ? Math.min(this.kt(t), 0.36) : this.kt(t);
    cam.aspect = this.r.width / this.r.height;
    const nf = new THREE.PerspectiveCamera();
    nookCamera(nf, cam.aspect);
    cam.fov = lerp(lerp(this.start0.f, 48, smooth(0, 3, t)), nf.fov, home ? 1 : smooth(17.6, 20.9, t));
    cam.position.copy(this.p.getPoint(k));
    const look = this.a.getPoint(k);
    cam.lookAt(look);
    const q = cam.quaternion.clone();
    if (home) cam.quaternion.copy(nf.quaternion);
    else if (t > 19) cam.quaternion.slerpQuaternions(q, nf.quaternion, smooth(19, 20.9, t));
    const g = w.terrain.height(cam.position.x, cam.position.z) + 0.3;
    if (cam.position.y < g && t < 17) cam.position.y = g;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    Object.assign(this.r.look, christmasLook());
    w.setShadowSpan(20);
    if (t < this.length) return false;
    m.root.visible = false;
    w.setAllPower(1);
    w.setChurchDoor(0);
    return true;
  }
}

/** The cat that followed you out, sitting on the gallery floor beside its own snowy footprints and one orange. */
export class MuseumCat {
  readonly group = new THREE.Group();
  model?: CatModel;
  private prints?: THREE.Group;
  private orange?: THREE.Object3D;
  private seat = V(0.52, 0, -1.42);
  private yaw = 0;
  leaping = -1;
  private pet = 0;
  constructor(
    private museum: Museum,
    private assets: Assets,
    private audio: Audio,
  ) {
    this.group.visible = false;
    museum.scene.add(this.group);
  }
  async load(shared: CatModel['clips'], shells: number): Promise<void> {
    if (this.model) return;
    const [hi, lo, map, nook] = await Promise.all([
      this.assets.model('cat'),
      this.assets.model('cat_lo'),
      this.assets.texture('cat_c', { srgb: true, flipY: false }),
      this.assets.model('nook'),
    ]);
    const m = new CatModel(cloneSkinned(hi.scene), cloneSkinned(lo.scene), map, shells, shared);
    m.u.uTint.value.set(1.0, 1.05, 1.12);
    for (const x of m.materials) this.museum.patchLit(x);
    m.root.scale.setScalar(0.62);
    m.addCollar();
    this.model = m;
    // a little aside, only the head is turned to the visitor: from straight ahead all that shows of the tail is its white tip at one ear
    this.yaw = Math.atan2(-this.seat.x, -this.seat.z) - 0.45;
    m.root.position.copy(this.seat);
    m.root.rotation.y = this.yaw;
    const sh = document.createElement('canvas');
    sh.width = sh.height = 64;
    // kept away from the graphics card: to draw the first soft circle there it needs a program first, and the picture stands still for it
    const x = sh.getContext('2d', { willReadFrequently: true })!,
      g = x.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(18,8,4,.72)');
    g.addColorStop(1, 'rgba(18,8,4,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    const shade = (w: number, d: number): THREE.Mesh => {
      const q = new THREE.Mesh(
        new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sh), transparent: true, depthWrite: false }),
      );
      q.position.y = 0.004;
      return q;
    };
    const cs = shade(0.62, 0.72);
    cs.position.set(this.seat.x, 0.004, this.seat.z);
    cs.rotation.y = this.yaw;
    this.group.add(m.root, cs);
    this.prints = new THREE.Group();
    const paw = new Soft(64, 64);
    for (const [a, b, r, s] of [
      [32, 40, 12, 10],
      [18, 23, 5.4, 6.6],
      [27, 16, 5.4, 6.8],
      [38, 16, 5.4, 6.8],
      [47, 23, 5.4, 6.6],
    ])
      paw.oval(a, b, r, s, 1.2, [246, 250, 255, 0.95]);
    const pm = new THREE.MeshStandardMaterial({
      map: new THREE.CanvasTexture(paw.canvas()),
      transparent: true,
      depthWrite: false,
      roughness: 0.8,
    });
    this.museum.patchLit(pm);
    const from = V(0.02, 0, CARD.z + 0.32),
      n = 9;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1),
        q = new THREE.Mesh(new THREE.PlaneGeometry(0.088, 0.088).rotateX(-Math.PI / 2), pm);
      const s = i % 2 ? 1 : -1,
        dx = this.seat.x - from.x,
        dz = this.seat.z - 0.18 - from.z,
        a = Math.atan2(dx, dz);
      q.position.set(
        lerp(from.x, this.seat.x, u) + Math.cos(a) * 0.055 * s,
        0.0055,
        lerp(from.z, this.seat.z - 0.18, u) - Math.sin(a) * 0.055 * s,
      );
      q.rotation.y = a + Math.PI;
      q.renderOrder = 3;
      this.prints.add(q);
    }
    this.group.add(this.prints);
    const o = nook.scene.getObjectByName('orange')!.clone(true);
    for (const mm of meshesOf(o)) {
      const nme = (mm.material as THREE.Material).name;
      const mt = new THREE.MeshStandardMaterial({
        color: nme.startsWith('leaf') ? 0x3d7a37 : 0xf08a24,
        roughness: 0.45,
        side: THREE.DoubleSide,
      });
      this.museum.patchLit(mt);
      mm.material = mt;
    }
    const og = new THREE.Group();
    og.add(o);
    og.scale.setScalar(0.3);
    og.position.set(this.seat.x + 0.34, 0, this.seat.z + 0.1);
    og.rotation.y = 0.7;
    this.orange = og;
    const os = shade(0.16, 0.16);
    os.position.set(og.position.x, 0.005, og.position.z);
    this.group.add(og, os);
  }
  show(v: boolean): void {
    // a hidden cat is not updated any more, so nobody else would end its purring
    this.pet = 0;
    this.audio.loop('purr#museum', 0);
    this.group.visible = v;
    if (v && this.model) {
      this.leaping = -1;
      this.model.root.visible = true;
      this.model.snap('Sit');
      this.model.eyesClosed = 0;
      this.model.root.position.copy(this.seat);
      this.model.root.rotation.y = this.yaw;
      if (this.orange) this.orange.visible = true;
    }
    this.museum.card.material.uniforms.uCatless.value = v ? 1 : 0;
  }
  hit(r: THREE.Ray): boolean {
    return this.group.visible && r.distanceToPoint(this.seat.clone().add(V(0, 0.22, 0))) < 0.26;
  }
  stroke(): void {
    if (!this.model || this.leaping >= 0) return;
    this.pet = 3;
    this.model.eyesClosed = 1;
    this.audio.play('trill', { at: this.seat, bus: 'museum', ref: 2 });
  }
  /** Two slow blinks: "come along, then". */
  greet(): void {
    this.audio.play('meow', { at: this.seat, bus: 'museum', ref: 2.4 });
  }
  leap(): void {
    if (!this.model || this.leaping >= 0) return;
    this.leaping = 0;
    this.pet = 0;
    this.model.eyesClosed = 0;
    this.model.setBase('Idle');
    this.model.play('StandUp', { fade: 0.14 });
    this.audio.play('trill', { at: this.seat, bus: 'museum', ref: 2 });
  }
  /** Returns true when the cat has vanished into the picture. */
  update(dt: number, time: number, eye: THREE.Vector3): boolean {
    const m = this.model;
    if (!m || !this.group.visible) return false;
    let done = false;
    if (this.pet > 0) {
      this.pet -= dt;
      if (this.pet <= 0) m.eyesClosed = 0;
    }
    this.audio.loop('purr#museum', this.pet > 0 ? 1.2 : 0, this.seat, 'museum', 1.6);
    if (this.leaping >= 0) {
      this.leaping += dt;
      const q = this.leaping,
        r = m.root,
        tgt = V(-0.18, CARD.y - 0.18, CARD.z + 0.02);
      const yaw = Math.atan2(tgt.x - this.seat.x, tgt.z - this.seat.z);
      // up, round with a few steps, a wiggle, and off into the picture
      r.rotation.y += clamp(wrapAngle(yaw - r.rotation.y) * 8, -6.5, 6.5) * smooth(0.12, 0.3, q) * dt;
      if (at(q, dt, 0.55)) m.play('Pounce', { fade: 0.16, at: 0.24 });
      if (at(q, dt, 0.95)) this.audio.play('jump_wood', { at: this.seat, bus: 'museum', ref: 2 });
      m.motion.airborne = q > 0.98;
      const k = clamp((q - 1) / 0.62);
      r.position.lerpVectors(this.seat, tgt, k);
      r.position.y = lerp(0, tgt.y, smooth(0, 1, k)) + Math.sin(k * Math.PI) * 0.3;
      r.scale.setScalar(0.62 * lerp(1, 0.36, smooth(0.35, 1, k)));
      if (k >= 1) {
        r.visible = false;
        r.scale.setScalar(0.62);
        this.museum.card.material.uniforms.uCatless.value = 0;
        this.audio.play('sparkle', { gain: 0.8 });
        done = true;
        m.motion.airborne = false;
        this.leaping = -1;
        this.group.visible = false;
      }
    }
    // it looks up at whoever stands in front of it
    const w = m.motion.want,
      up = eye.y - this.seat.y - 0.26,
      far = Math.hypot(eye.x - this.seat.x, eye.z - this.seat.z),
      watch = this.leaping < 0 ? 1 : 0;
    w.lookPitch = watch * (-Math.atan2(up, far) * 0.72 - (this.pet > 0 ? 0.15 : 0));
    w.lookYaw =
      watch * (clamp(wrapAngle(Math.atan2(eye.x - this.seat.x, eye.z - this.seat.z) - this.yaw), -0.9, 0.9) + Math.sin(time * 0.4) * 0.08);
    w.lookRoll = watch * (Math.sin(time * 0.33) * 0.07 + (this.pet > 0 ? 0.14 : 0));
    m.update(dt, { time });
    return done;
  }
}
