import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CONFIG } from '../config';
import { meshesOf } from '../core/Assets';
import { carolFor, type Audio } from '../core/Audio';
import { CameraRig } from '../core/CameraRig';
import type { Input, Tap } from '../core/Input';
import { STAR_IDS, type Save, type ViewName } from '../core/Save';
import { clamp, damp, dampAngle, lerp, smooth, TAU, wrapAngle } from '../core/util';
import type { CatController, Intent } from '../cat/CatController';
import { Friend } from '../cat/Friend';
import { Pack } from '../cat/Pack';
import { Reach } from '../cat/Reach';
import type { UI } from '../ui/UI';
import { WU } from '../world/Materials';
import { edgeDist, polyDist, spline, TRAIL, type P2 } from '../world/Terrain';
import { DODGE, type World } from '../world/World';
import { GiftShow } from './Gift';
import { CHURCH, FOLLOW, Guide, PLACES, type Moment } from './Guide';
import { Notices } from './Notices';

const V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z),
  W = CONFIG.world,
  GOLD = new THREE.Color(1.0, 0.7, 0.26);
/** A door stands open for him: it is still open from the one before, or he is close to it. */
const passes = (o: Friend, x: number, z: number, r: number, open: number): boolean =>
  open > 0.3 || Math.hypot(o.pos.x - x, o.pos.z - z) < r;
interface Spot {
  id: string;
  label: string | (() => string);
  p: () => THREE.Vector3;
  r: number;
  act: () => void;
  when?: () => boolean;
  tap: number;
}
/** Stops of the automatic stroll: where to walk, how long to pause, what to look at. */
export const STROLL: { to: P2; wait: number; look?: [number, number, number]; pose?: 'Sit' }[] = [
  { to: [2.4, 2.4], wait: 0.4 },
  { to: [6.6, 2.3], wait: 1.6, look: [8, -1, -20] },
  { to: [12.9, -7], wait: 1.2, look: [8, 0, -38] },
  { to: [6.4, -26.2], wait: 4, look: [7.5, 1.5, -38], pose: 'Sit' },
  { to: [-3.6, -30.6], wait: 3, look: [-5.8, -3.4, -29.8] },
  { to: [15.8, -38.4], wait: 2, look: [7.5, -1, -38] },
  { to: [24.6, -49.7], wait: 2.4, look: [34, -4, -62] },
  { to: [30.6, -51.6], wait: 0.6 },
  { to: [36.8, -58.8], wait: 5, look: [40, 6, -80], pose: 'Sit' },
  { to: [30.6, -51.6], wait: 0.4 },
  { to: [17.3, -46], wait: 0.4 },
  { to: [3.2, -60], wait: 1.4, look: [1.5, 1, -75] },
  { to: [1.5, -73.2], wait: 5, look: [1.6, -2, -79], pose: 'Sit' },
  { to: [1.5, -67.6], wait: 0.5 },
  { to: [16.6, -85.6], wait: 6, look: [14, 9, -110], pose: 'Sit' },
  { to: [1.8, -61.5], wait: 0.4 },
  { to: [-16.6, -42.2], wait: 1 },
  { to: [-32.4, -54.6], wait: 4, look: [-35.5, -2.4, -57] },
  { to: [-43.4, -77.4], wait: 4, look: [-41.4, 0.5, -80.3] },
  { to: [-50.5, -60], wait: 1, look: [-56, -1, -58.5] },
  { to: [-66, -58], wait: 5, look: [-74, 1, -56], pose: 'Sit' },
  { to: [-24.4, -47.6], wait: 0.5 },
  { to: [8.6, -26], wait: 0.5 },
  { to: [6.6, 2.3], wait: 0.4 },
  { to: [-2.7, 4.0], wait: 8, look: [-4.2, 0.5, 4] },
];

/** The lights of the village come back on a ladder of notes (semitones, pentatonic) that agrees with the carols. */
const LADDER = [-12, -10, -7, -5, -3, 0, 2, 5, 7, 9, 12, 14, 17],
  GOLDEN = spline(TRAIL, 3);
export const HEARTH = V(-4.1, 0.5, 4);
/** Motions that take the view out of the cat's head. */
const OUTSIDE = new Set<string>(['Roll', 'Slide', 'LieDown', 'WakeUp', 'PetReaction']);
/** Free exploration: player control, discoveries, collectable stars and the living details that react to the cat. */
export class Play {
  readonly rig: CameraRig;
  private reach: Reach;
  private notices: Notices;
  active = false;
  stroll = false;
  private si = 0;
  private tries = 0;
  private wait = 0;
  private jumpQ = false;
  rollHeld = false;
  private spots: Spot[] = [];
  near?: Spot;
  private t = 0;
  private keyR = false;
  onEnding: () => void = () => {};
  aspect = 1.6;
  height = 720;
  calm = false;
  /** 0..1 darkness laid over the picture by the story (used where the world ends). */
  veil = 0;
  // discovery state
  private orangeN = 0;
  private crown?: THREE.Object3D;
  private crownT = 0;
  private round = 0;
  private lastA?: number;
  /** `vx`, `vz`: where the present hop goes; `side`: the side on which it last went round something. */
  private snow = { alive: 0, hop: 0, home: V(), t: 0, vx: 0, vz: 0, side: 1, way: undefined as P2[] | undefined };
  private sled?: THREE.Group;
  private sledT = -1;
  private skyCool = 0;
  private pack: Pack;
  private gift: GiftShow;
  readonly guide: Guide;
  private moment: Moment;
  /** Asleep by the fire, seen from the room. */
  private cosy = false;
  private bells: number[] = [];
  private bellT = -1;
  private rolled = 0;
  private ball?: THREE.Mesh;
  private ballT = 0;
  private deckT = 0;
  private meteor = -1;
  private meteorN = 0;
  private petT = 0;
  private fishT = -1;
  private trailK = 0;
  private melt = 0;
  private hearthT = 0;
  private iceT = 0;
  private deerT = 0;
  private deerDone = false;
  private orbit: { t: number }[] = [];
  private birdT = 3;

  constructor(
    readonly world: World,
    readonly cat: CatController,
    readonly input: Input,
    readonly audio: Audio,
    readonly save: Save,
    readonly ui: UI,
  ) {
    this.rig = new CameraRig(world);
    this.reach = new Reach(cat.model);
    this.gift = new GiftShow(world, cat, this.rig, this.reach, audio);
    this.notices = new Notices(world, cat, this.rig, audio, ui);
    this.guide = new Guide(
      world,
      () => this.missing,
      () => save.data.endingArmed,
      () => save.data.guide,
    );
    this.moment = { pos: cat.pos, speed: 0, free: false, paused: false, cam: this.rig.cam, eyes: false, calm: false };
    this.snow.home.copy(world.snowman.position);
    const c = W.church,
      h = W.icehole,
      S = (
        id: string,
        label: string | (() => string),
        p: THREE.Vector3 | (() => THREE.Vector3),
        r: number,
        tap: number,
        act: () => void,
        when?: () => boolean,
      ): void => {
        const go = (): void => {
          this.guide.quiet(2.5);
          act();
        };
        this.spots.push({ id, label, p: typeof p === 'function' ? p : () => p, r, act: go, when, tap });
      };
    for (const i of [0, 1])
      S(
        `orange${i}`,
        '귤 건드리기',
        () => world.oranges[i].getWorldPosition(V()).add(V(0, 0.06, 0)),
        1.7,
        0.11,
        () => this.orange(i),
        () => world.oranges[i].visible,
      );
    S(
      'gift',
      '선물 열기',
      V(W.bigGift.x, W.ground + 0.6, W.bigGift.z),
      1.7,
      0.8,
      () => this.openGift(),
      () => this.gift.t < 0,
    );
    S('bell', '종 울리기', V(c.x + 2.95, c.y + 0.9, c.z + 5.12), 1.5, 0.7, () => this.bell());
    S(
      'fish',
      '구멍 들여다보기',
      V(h.x, W.lake.y + 0.1, h.z),
      1.9,
      0.7,
      () => this.fish(),
      () => this.fishT < 0,
    );
    S(
      'hearth',
      '난롯가에서 쉬기',
      V(-3.1, 0.3, 4),
      1.35,
      0,
      () => {
        this.hearthT = 9;
      },
      () => !cat.asleep,
    );
    S(
      'deck',
      '앉아서 하늘 보기',
      V(W.lookout.x, W.lookout.y + 0.4, W.lookout.z),
      1.7,
      0,
      () => {
        cat.sit(Math.PI);
        this.rig.face(Math.PI);
      },
      () => cat.resting !== 'Sit',
    );
    S(
      'chair',
      '올라앉기',
      V(-1.75, 0.6, 5.75),
      1.6,
      0.7,
      () => this.hopTo(-1.89, 0.67, 5.74, -2.55),
      () => cat.pos.y < 0.4 && !cat.frozen,
    );
    for (const d of world.closedDoors)
      S(`door:${d.id}`, '문 두드리기', d.p.clone().add(V(Math.sin(d.ry) * 0.5, 0, Math.cos(d.ry) * 0.5)), d.reach - 0.1, 0.75, () =>
        this.notices.knock(d),
      );
    const R = world.radio;
    S(
      'radio',
      () => (R.on ? '라디오 끄기' : '라디오 켜기'),
      R.at,
      1.6,
      0.34,
      () => {
        R.on = !R.on;
        audio.play('radio_click', { at: R.at });
      },
      // with the music switched off in the settings it is just a piece of furniture
      () => audio.musicOn,
    );
    audio.wireless(R.at);
    cat.onEvent = (e, k = 0.5, leg = 0) => this.sound(e, k, leg);
    // the first friend in line is heard behind you
    this.pack = new Pack(
      world,
      world.hiddenCats.map((h, i) => new Friend(i, h.m, h.home, h.ry, world)),
    );
    for (const f of this.pack.friends)
      f.onStep = (leg, at) => {
        if (leg < 2 && this.pack.line[0] === f) audio.paw(world.surface(at.x, at.y, at.z), f.speed / CONFIG.cat.runSpeed, leg, at);
      };
    for (const s of STAR_IDS) if (save.data.stars.includes(s)) this.hideStar(s);
    this.missing = this.unfound();
  }
  /** The stars that are still out there. */
  private missing: World['stars'] = [];
  private unfound(): World['stars'] {
    return this.world.stars.filter((s) => this.world.starMeshes.get(s.id)!.visible);
  }
  private hideStar(id: string): void {
    const o = this.world.starMeshes.get(id);
    if (o) o.visible = false;
    this.world.setPower(`star:${id}`, 0);
  }
  resetStars(): void {
    for (const [id, o] of this.world.starMeshes) {
      o.visible = true;
      this.world.setPower(`star:${id}`, 1);
    }
    this.missing = this.unfound();
    this.guide.reset();
  }
  private found(id: string): void {
    if (this.save.addEgg(id)) this.audio.play('chime', { gain: 0.8 });
  }
  private sparkle(p: THREE.Vector3, n: number, spread = 0.5, up = 0.6, size = 0.1): void {
    for (let i = 0; i < n; i++)
      this.world.fx.emit({
        p: p.clone().add(V((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread)),
        v: V((Math.random() - 0.5) * spread * 1.6, Math.random() * up, (Math.random() - 0.5) * spread * 1.6),
        life: 0.9 + Math.random(),
        size: [size, size * 0.3],
        color: GOLD,
        alpha: 1.1,
        kind: 1,
        drag: 1,
      });
  }

  /* ---------------------------------------------------------------- input */
  /** The cat does not listen now; in the big present it hears at least that somebody is in a hurry. */
  private get deaf(): boolean {
    if (this.gift.holds) this.gift.hurry();
    return this.notices.holds || this.gift.holds;
  }
  jump(): void {
    if (this.deaf) return;
    this.jumpQ = true;
    this.breakStroll();
  }
  key(code: string): void {
    if (!this.active || this.deaf) return;
    if (code === 'Space') this.jump();
    else if (code === 'KeyE' || code === 'Enter') this.act();
    else if (code === 'KeyC') {
      if (this.cat.resting || this.cat.asleep) this.cat.wake();
      else this.cat.sit();
      this.breakStroll();
    }
  }
  act(): void {
    // head over heels it can do nothing else: the roll would only begin anew, from one picture to the next
    if (!this.active || this.deaf || this.cat.model.playing === 'Roll') return;
    this.breakStroll();
    if (this.near) this.near.act();
    else this.pet();
  }
  setView(v: ViewName): void {
    this.rig.setFirst(v === 'first');
  }
  /** The story takes over: the view has to leave the head first (see App.startEnding). */
  leaving = false;
  private outT = 0;
  /** Moments that are better watched than lived through: rolling, slipping, sleeping, being petted, the gift box, the armchair. */
  private outside(dt: number): boolean {
    const c = this.cat,
      m = c.model.playing,
      now =
        this.gift.holds ||
        c.rolling ||
        c.frozen ||
        c.asleep ||
        c.slipping > 0 ||
        this.petT > 0 ||
        this.ballT > 0 ||
        this.leaving ||
        (!!m && OUTSIDE.has(m));
    // what began outside also ends there; after a slip the cat still has to shake itself
    if (now || (this.outT > 0 && m)) this.outT = Math.max(this.outT - dt, c.slipping > 0 ? 1.1 : 0.3);
    else this.outT -= dt;
    return this.outT > 0;
  }
  private turning = false;
  /** Keys and stick in the terms of the current view: around the cat, or forward and turning when looking through its eyes. */
  private intent(p: { x: number; y: number; run: boolean }, dt: number): Intent {
    const r = this.rig,
      s = Math.sin(r.heading),
      k = Math.cos(r.heading),
      jump = this.jumpQ && this.active;
    r.steer(r.eyes ? p.x : 0, dt);
    if (!r.eyes) return { x: s * p.y - k * p.x, z: k * p.y + s * p.x, run: p.run, jump };
    const back = p.y < -0.1,
      go = back ? p.y : clamp(p.y * 1.45),
      c = this.cat,
      d = wrapAngle(r.yaw - c.yaw);
    // walking on, the body follows the gaze by itself; standing, it comes round once the head has turned far enough
    this.turning = back || Math.abs(d) > (c.resting ? 1.2 : 0.75) || (this.turning && Math.abs(d) > 0.05);
    const turn = this.turning && go < 0.05 && !c.path.length && !c.busy && !c.frozen && c.grounded ? clamp(d * 5, -5, 5) : 0;
    return { x: s * go, z: k * go, run: p.run && !back, jump, back, turn };
  }
  setStroll(on: boolean): void {
    this.stroll = on;
    this.cat.stop();
    this.cat.lookAt = undefined; // what it looked at during the last pause, or it would walk on with its head turned back
    if (on) {
      this.cat.wake();
      let b = 0,
        d = 1e9;
      STROLL.forEach((s, i) => {
        const q = Math.hypot(s.to[0] - this.cat.pos.x, s.to[1] - this.cat.pos.z);
        if (q < d) {
          d = q;
          b = i;
        }
      });
      this.si = d < 2 ? (b + 1) % STROLL.length : b;
      this.wait = this.tries = 0;
      this.cat.scripted = true;
    } else this.cat.scripted = false;
    this.ui.setStroll(on);
  }
  private breakStroll(): void {
    if (this.stroll) this.setStroll(false);
  }
  private ray = new THREE.Raycaster();
  tap(t: Tap): void {
    if (!this.active || this.deaf) return;
    const n = new THREE.Vector2((t.x / window.innerWidth) * 2 - 1, -(t.y / window.innerHeight) * 2 + 1);
    this.ray.setFromCamera(n, this.rig.cam);
    const r = this.ray.ray,
      c = this.cat.pos.clone().add(V(0, 0.3, 0)),
      slack = t.touch ? 1.35 : 1;
    const cd = this.rig.eyes ? 9 : r.distanceToPoint(c); // nobody can tap the cat while being the cat
    let best: Spot | undefined,
      bd = 1e9;
    for (const s of this.spots) {
      if (!s.tap || (s.when && !s.when())) continue;
      const p = s.p(),
        d = p.distanceTo(r.origin);
      if (r.distanceToPoint(p) < s.tap * slack && d < 16 && d < bd && (s.id.startsWith('orange') || cd > 0.34)) {
        best = s;
        bd = d;
      }
    }
    if (best) {
      this.breakStroll();
      const s = best,
        p = s.p();
      if (this.cat.pos.distanceTo(p) < s.r + 0.6 || s.id.startsWith('orange')) s.act();
      else {
        const q = this.world.nav.nearest(p.x, p.z, 3, [this.cat.pos.x, this.cat.pos.z]);
        if (q)
          this.cat.goTo(q[0], q[1], true, () => {
            if (this.cat.pos.distanceTo(p) < s.r + 0.9) s.act();
          });
      }
      return;
    }
    if (cd < 0.36 * slack) {
      this.pet();
      return;
    }
    const d = this.world.physics.ray(r.origin, r.direction, 60),
      g = r.at(d, V());
    if (d >= 60 || edgeDist(g.x, g.z) < 0) this.beyond(r);
    else {
      this.breakStroll();
      this.cat.scripted = false;
      if (this.cat.goTo(g.x, g.z, Math.hypot(g.x - this.cat.pos.x, g.z - this.cat.pos.z) > 5))
        this.sparkle(g.add(V(0, 0.1, 0)), 5, 0.25, 0.4, 0.07);
    }
  }
  /** A tap on the land beyond the edge, or on the sky low above it: the cat goes to where the ground ends, and is led back there. */
  private beyond(r: THREE.Ray): void {
    const c = this.cat,
      p = c.pos,
      flat = Math.hypot(r.direction.x, r.direction.z);
    if (r.direction.y > 0.2 * flat) return;
    // only from nearby; from the middle of the village a tap on the far hills means nothing
    for (let s = 0.5; s < 25; s += 0.5) {
      const x = r.origin.x + (r.direction.x / flat) * s,
        z = r.origin.z + (r.direction.z / flat) * s;
      if (edgeDist(x, z) > 0.2) continue;
      this.breakStroll();
      c.scripted = false;
      const over = (): void => this.notices.end();
      if (Math.hypot(x - p.x, z - p.z) < 0.6 || !c.goTo(x, z, Math.hypot(x - p.x, z - p.z) > 5, over)) over();
      return;
    }
  }
  /**
   * Up into a seat that faces `yaw`: walk round to its open side, measure the leap, jump, turn about on the cushion the way cats
   * do and sit down looking into the room. Any key takes over again as soon as there is something to stand on.
   */
  private hopTo(x: number, y: number, z: number, yaw: number): void {
    const c = this.cat,
      s = Math.sin(yaw),
      k = Math.cos(yaw),
      ahead = (c.pos.x - x) * s + (c.pos.z - z) * k,
      aside = (c.pos.x - x) * k - (c.pos.z - z) * s;
    if (ahead < 0.65 || Math.abs(aside) > 0.55) {
      const p = [x + s * 1.0, z + k * 1.0] as const;
      if (Math.hypot(c.pos.x - p[0], c.pos.z - p[1]) > 0.3 && c.goTo(p[0], p[1], false, () => this.hopTo(x, y, z, yaw))) return;
    }
    c.wake();
    c.stop();
    c.frozen = true;
    const a = c.pos.clone(),
      there = Math.atan2(x - a.x, z - a.z),
      turn = wrapAngle(yaw - there) > 0 ? 1 : -1;
    let t = 0,
      step = 0;
    this.tweens.push(() => {
      const dt = this.dt;
      t += dt;
      if (step === 0) {
        // eye up the seat
        const d = wrapAngle(there - c.yaw);
        c.yaw += clamp(d * 9, -5.5, 5.5) * dt;
        c.lookAt = V(x, y + 0.1, z);
        if (t < 0.4 || Math.abs(d) > 0.05) return false;
        c.model.play('Jump', { fade: 0.12, at: 0 });
        step = 1;
        t = 0;
      } else if (step === 1) {
        const u = clamp((t - 0.1) / 0.5);
        if (t - dt < 0.1 && t >= 0.1) this.audio.play('jump_wood');
        c.place(lerp(a.x, x, u), lerp(a.y, y, u) + Math.sin(u * Math.PI) * 0.3 * (1 + 0.35 * (1 - u)), lerp(a.z, z, u), there);
        if (u < 1) return false;
        c.model.play('Land', { fade: 0.08 });
        this.audio.play('land_soft');
        step = 2;
        t = 0;
      } else {
        // round and down
        const u = clamp((t - 0.35) / 1.9),
          e = u * u * (3 - 2 * u),
          want = there + turn * (Math.PI + turn * wrapAngle(yaw - there - Math.PI)) * e;
        c.yaw = want;
        c.lookAt = V(x + Math.sin(want + turn * 0.7) * 0.5, y + lerp(0.05, 0.4, u * u), z + Math.cos(want + turn * 0.7) * 0.5);
        const out = t > 0.35 && this.input.poll().active;
        if (u < 1 && !out) return false;
        c.lookAt = undefined;
        c.frozen = false;
        if (!out) c.sit();
        return true;
      }
      return false;
    });
  }
  private dt = 0;
  /** The story has gone on within this frame: no sound may be started any more. */
  private settled = false;
  private tweens: (() => boolean)[] = [];

  /* ---------------------------------------------------------------- frame */
  update(dt: number): void {
    this.t += dt;
    this.dt = dt;
    this.settled = false;
    const c = this.cat,
      w = this.world,
      inside = w.inside(c.pos),
      look = this.input.takeLook();
    this.rig.out = this.outside(dt);
    if (this.active) this.rig.drag(look.x, look.y, this.height);
    if (this.cosy && Math.abs(look.x) + Math.abs(look.y) > 3) {
      // somebody wants to look round while the cat sleeps
      this.cosy = false;
      this.rig.show();
    }
    if (this.rig.eyes && (look.x || look.y)) c.idle = 0; // looking around counts as being awake
    let p = this.input.poll();
    if (!this.active || this.ui.open) p = { x: 0, y: 0, run: false, active: false };
    if (p.active) this.breakStroll();
    // the notices stop the cat by themselves; what they see has to be the key that is still held, or they would take it for let go
    if (p.active && !this.notices.holds && this.deaf) p = { x: 0, y: 0, run: false, active: false };
    const want = this.notices.steer(this.intent(p, dt));
    this.keyR = this.input.keys.has('KeyR');
    const roll = this.active && (this.rollHeld || this.keyR) && c.grounded && !c.busy && !inside && !this.notices.holds && !this.gift.holds;
    if (roll && (c.asleep || c.resting)) c.wake();
    c.rolling = roll;
    if (this.stroll && this.active) this.walkStroll(dt);
    this.tweens = this.tweens.filter((f) => !f());
    this.reach.relax();
    c.update(dt, want, !!inside);
    this.notices.update(dt, this.active && !this.stroll);
    this.veil = this.notices.veil;
    this.reach.apply(dt, this.active && this.rig.worn ? smooth(0.7, 1, this.rig.k) : 0, c.speed, c.grounded, this.rig.pitch, this.aspect);
    this.jumpQ = false;
    this.rig.reduce = this.calm;
    this.rig.follow = c.path.length > 0;
    this.rig.update(dt, this.aspect, c.pos, c.yaw, c.speed, c.speed > 0.4, !!inside, c.model.bones.head.getWorldPosition(this.headAt));
    this.wear(this.rig.worn);
    this.doors(dt);
    this.eggs(dt, inside);
    this.stars(dt);
    if (!this.settled) {
      this.lead(dt, inside);
      this.ambience(dt, inside);
    }
    if (this.active) {
      let best: Spot | undefined,
        bd = 1e9;
      for (const s of this.spots) {
        if (s.when && !s.when()) continue;
        const at = s.p(),
          d = c.pos.distanceTo(at),
          // of two things side by side the one it looks at is meant
          far = d - 0.5 * Math.cos(Math.atan2(at.x - c.pos.x, at.z - c.pos.z) - c.yaw);
        if (d < s.r && far < bd) {
          best = s;
          bd = far;
        }
      }
      this.near = best;
      this.ui.action(typeof best?.label === 'function' ? best.label() : best?.label);
      if (!this.stroll && !this.rig.eyes) c.fidget(dt, !!inside);
    }
  }
  private headAt = V();
  /** Inside the cat's head: that head is out of the way, its forelegs come into view (Reach). */
  private wear(first: boolean): void {
    if (this.cat.firstPerson === first) return;
    this.cat.firstPerson = first;
    this.cat.model.setFirst(first);
  }
  private walkStroll(dt: number): void {
    const c = this.cat,
      s = STROLL[this.si];
    if (this.wait > 0) {
      this.wait -= dt;
      c.lookAt = s.look ? V(...s.look) : undefined;
      if (this.wait <= 0) {
        c.lookAt = undefined;
        c.wake();
        this.si = (this.si + 1) % STROLL.length;
      }
      return;
    }
    if (!c.path.length) {
      if (Math.hypot(s.to[0] - c.pos.x, s.to[1] - c.pos.z) < 0.6 || this.tries > 2) {
        this.tries = 0;
        this.wait = s.wait;
        if (s.look && (s.pose || this.rig.eyes || s.wait >= 1)) {
          c.stop(); // the view only turns to something once the cat stands
          // once, so that the visitor may look elsewhere during the pause
          const dx = s.look[0] - c.pos.x,
            dz = s.look[2] - c.pos.z;
          this.rig.face(Math.atan2(dx, dz), this.rig.eyes ? Math.atan2(c.pos.y + 0.5 - s.look[1], Math.hypot(dx, dz)) : undefined);
        }
        if (s.pose) {
          c.sit(s.look && Math.atan2(s.look[0] - c.pos.x, s.look[2] - c.pos.z));
        }
      } else {
        this.tries++;
        if (!c.goTo(s.to[0], s.to[1], false)) {
          this.tries = 0;
          this.si = (this.si + 1) % STROLL.length;
        }
      }
    }
  }
  private doors(dt: number): void {
    const c = this.cat.pos,
      w = this.world,
      early = 0.18 * this.cat.speed, // at a run it has to be open sooner
      ch = W.church,
      // once open, a door stays so until all who come along are through; a shut one opens for each of them as it does for him
      f = this.pack.passing('home'),
      g = this.pack.passing('church'),
      me = Math.hypot(c.x - 4.6, c.z - 2.3) < 2.1 + early,
      a = (me || (f && passes(f, 4.6, 2.3, 2.3, w.doorOpen))) && this.active ? 1 : 0,
      b = Math.hypot(c.x - ch.x, c.z - ch.z - 4.6) < 2.8 + early || (g && passes(g, ch.x, ch.z + 4.6, 2.8, w.churchOpen)) ? 1 : 0;
    // a shut door gives way at the latch; swinging back, it is heard when it meets the frame
    const s = (k: number, t: number, name: string, x: number, y: number, z: number): number => {
      let v = damp(k, t, 3.6, dt);
      if (Math.abs(v - t) < 0.004) v = t;
      if (t && k === 0) this.audio.play(name, { at: V(x, y, z), ref: 3 });
      else if (!t && k > 0.09 && v <= 0.09) this.audio.play(`${name}_close`, { at: V(x, y, z), ref: 3 });
      return v;
    };
    w.setHomeDoor(s(w.doorOpen, a, 'door_home', 4.6, 1, 2.3), me || !f ? c.x : f.pos.x);
    w.setChurchDoor(s(w.churchOpen, b, 'door_church', ch.x, ch.y + 1, ch.z + 4.6));
  }

  /* ---------------------------------------------------------------- the fifteen discoveries */
  private orange(i: number): void {
    // 01
    const o = this.world.oranges[i];
    this.audio.play('orange_pop', { rate: 1 + i * 0.12 });
    const y = CONFIG.nook.sillY,
      t0 = this.t;
    this.tweens.push(() => {
      const k = clamp((this.t - t0) / 0.5);
      o.position.y = y + Math.sin(k * Math.PI) * 0.12;
      o.rotation.y += 0.2;
      return k >= 1;
    });
    if (this.orangeN & (1 << i)) return;
    this.orangeN |= 1 << i;
    if (this.orangeN !== 3) return;
    this.orangeN = 0;
    this.found('01');
    this.crown?.removeFromParent();
    const a = o.getWorldPosition(V()),
      g = o.clone(true);
    this.world.scene.add(g);
    o.visible = false;
    this.crown = g;
    this.crownT = 60;
    const t1 = this.t;
    this.tweens.push(() => {
      if (this.crown !== g) return true; // already lost on its way
      const k = clamp((this.t - t1) / 0.8),
        h = this.crownAt();
      g.position.lerpVectors(a, h, k).add(V(0, Math.sin(k * Math.PI) * 0.7, 0));
      if (k >= 1) {
        const b = this.cat.model.bones.head;
        b.updateMatrixWorld(true);
        const m = new THREE.Matrix4()
          .copy(b.matrixWorld)
          .invert()
          .multiply(new THREE.Matrix4().compose(h, this.cat.model.root.quaternion, V(1, 1, 1).multiplyScalar(0.47)));
        g.removeFromParent();
        m.decompose(g.position, g.quaternion, g.scale);
        b.add(g);
        this.cat.model.play('LookAround', { fade: 0.2 });
        this.audio.play('trill');
      }
      return k >= 1;
    });
  }
  private crownAt(): THREE.Vector3 {
    const b = this.cat.model.bones;
    const l = b.earL.getWorldPosition(V()),
      r = b.earR.getWorldPosition(V());
    return l
      .add(r)
      .multiplyScalar(0.5)
      .add(V(0, 0.045, 0));
  }
  /** The orange on its head is back on the window sill; `quiet` when nobody is to notice. */
  dropCrown(quiet = false): void {
    if (!this.crown) return;
    this.crown.removeFromParent();
    this.crown = undefined;
    for (const o of this.world.oranges) o.visible = true;
    if (!quiet) this.audio.play('orange_pop', { gain: 0.7, rate: 0.9 });
  }
  private openGift(): void {
    if (this.gift.t >= 0) return;
    this.gift.open();
    this.found('05');
  }
  private bell(): void {
    this.world.ringBell();
    this.audio.play('church_bell', { at: this.world.bell.position, ref: 10 });
    this.bells = [...this.bells.filter((t) => this.t - t < 14), this.t];
    if (this.bells.length >= 3 && this.bellT < 0) {
      this.bells = [];
      this.bellT = 0;
      this.found('06');
    }
  }
  private fish(): void {
    this.fishT = 0;
    this.found('10');
    const h = W.icehole;
    const yaw = Math.atan2(h.x - this.cat.pos.x, h.z - this.cat.pos.z);
    this.cat.face(yaw);
    if (this.rig.eyes) this.rig.face(yaw, 0.1);
    this.audio.play('fish_splash', { at: V(h.x, W.lake.y, h.z), ref: 3 });
  }
  pet(): void {
    if (this.cat.asleep || this.cat.busy) return;
    this.cat.stop();
    this.petT = 4.2;
    this.cat.enjoy(3.4);
    this.cat.model.eyesClosed = 1;
    this.found('09');
    this.audio.play('trill', { gain: 0.9 });
  }

  /** Moves the living snowman on until he is `near` enough; he turns to `look`, or to where he goes. Returns how far it still is. */
  private hopTowards(dt: number, to: { x: number; z: number }, near: number, look?: { x: number; z: number }): number {
    const n = this.snow,
      o = this.world.snowman,
      s = o.position,
      dx = to.x - s.x,
      dz = to.z - s.z,
      l = Math.hypot(dx, dz);
    if (l > near || n.hop > 0) {
      if (n.hop <= 0) this.aimHop(dx, dz, l);
      n.hop += dt * 2.5;
      const k = n.hop % 1;
      if (k < 0.75) {
        s.x += n.vx * dt;
        s.z += n.vz * dt;
      }
      const h = Math.abs(Math.sin(k * Math.PI));
      s.y = this.world.floorAt(s.x, s.z) + h * 0.28;
      o.scale.set(1 + (1 - h) * 0.06, 0.94 + h * 0.1, 1 + (1 - h) * 0.06);
      o.rotation.y = dampAngle(o.rotation.y, look ? Math.atan2(look.x - s.x, look.z - s.z) : Math.atan2(dx, dz), 5, dt);
      if (n.hop >= 1) {
        n.hop = 0;
        this.audio.play('snowman_hop', { at: s, ref: 3 });
      }
    }
    o.rotation.z = Math.sin(this.t * 2.4) * 0.05;
    return l;
  }
  /** Back to his old place along the walk grid: a hop at a time alone he would end behind the next fence. */
  private homeward(dt: number): number {
    const n = this.snow,
      s = this.world.snowman.position;
    n.way ??= this.world.nav.path([s.x, s.z], [n.home.x, n.home.z]) ?? [];
    while (n.way.length > 1 && Math.hypot(n.way[0][0] - s.x, n.way[0][1] - s.z) < 0.9) n.way.shift();
    if (n.way.length < 2) return this.hopTowards(dt, n.home, 0.15);
    this.hopTowards(dt, { x: n.way[0][0], z: n.way[0][1] }, 0.5);
    return Infinity;
  }
  /** He takes one hop at a time and looks for room first: straight to you, or past whatever stands between. */
  private aimHop(dx: number, dz: number, l: number): void {
    const n = this.snow,
      w = this.world,
      s = w.snowman.position,
      a = Math.atan2(dz, dx),
      far = Math.min(l, Math.min(3.4, 1.4 + l * 0.5) * 0.3); // 0.3 s of every hop go forward
    n.vx = n.vz = 0;
    for (const len of [far, far * 0.5])
      for (const turn of DODGE) {
        const b = a + turn * n.side,
          x = Math.cos(b) * len,
          z = Math.sin(b) * len;
        if (!w.roomFor(s.x + x, s.z + z, 0.5, w.snowman, true) || !w.roomFor(s.x + x / 2, s.z + z / 2, 0.5, w.snowman, true)) continue;
        n.vx = x / 0.3;
        n.vz = z / 0.3;
        if (turn < 0) n.side = -n.side;
        return;
      }
  }
  private eggs(dt: number, inside: 'home' | 'church' | undefined): void {
    const c = this.cat,
      p = c.pos,
      w = this.world,
      m = c.model,
      A = this.audio;
    if (this.crown) {
      this.crownT -= dt;
      if (this.crownT < 0 || c.rolling || c.asleep || m.playing === 'ShakeSnow' || (!c.grounded && c.vel.y < -5)) this.dropCrown();
    }
    {
      // 02 snowman: three full turns in one direction
      const s = w.snowman.position,
        d = Math.hypot(p.x - s.x, p.z - s.z);
      if (!this.snow.alive) {
        if (d < 3.4 && d > 0.5) {
          const a = Math.atan2(p.x - s.x, p.z - s.z);
          if (this.lastA !== undefined) {
            const q = wrapAngle(a - this.lastA);
            this.round += q;
          }
          this.lastA = a;
          if (Math.abs(this.round) > TAU * 3 - 0.15) {
            this.snow.alive = 1;
            this.snow.t = 0;
            this.round = 0;
            this.found('02');
            A.play('sparkle', { at: s, ref: 3 });
            this.sparkle(s.clone().add(V(0, 1, 0)), 40, 1.1, 1.4);
          }
        } else {
          this.lastA = undefined;
          this.round = 0;
        }
      } else {
        this.snow.t += dt;
        const back = inside || this.snow.t > 90;
        if (!back) this.snow.way = undefined;
        const // at the cat's side, or he would always stand right before the lens
          l = back ? this.homeward(dt) : this.hopTowards(dt, this.pack.flank(c, s), d > 1.3 ? 0.9 : Infinity, p);
        if (back && l < 0.2) {
          this.snow.alive = 0;
          w.snowman.rotation.set(0, 0.9, 0);
          w.snowman.scale.setScalar(1);
          this.lastA = undefined;
        }
      }
    }
    const onDeck = Math.hypot(p.x - W.lookout.x, p.z - W.lookout.z) < 2.1 && p.y > W.lookout.y - 0.1;
    this.skyCool -= dt; // 03 sleigh, never together with 08
    if (this.active && this.rig.skyTime > 5 && this.sledT < 0 && this.skyCool < 0 && !onDeck && this.meteor < 0) {
      this.sledT = 0;
      this.found('03');
      this.launchSled();
    }
    if (this.sledT >= 0) this.flySled(dt);
    this.deckT = onDeck && (c.resting === 'Sit' || c.speed < 0.05) && !inside ? this.deckT + dt * (this.rig.pitch < 0.06 ? 1.6 : 0.6) : 0;
    if (this.deckT > 5 && this.meteor < 0 && this.sledT < 0) {
      this.meteor = 0;
      this.meteorN = 0;
      this.found('08');
      if (c.resting !== 'Sit') c.sit();
    }
    if (this.meteor >= 0) {
      this.meteor += dt;
      if (this.meteor > this.meteorN * 0.42 && this.meteorN < 34) {
        this.meteorN++;
        this.shoot();
      }
      w.sky.u.uAurora.value = damp(w.sky.u.uAurora.value, 0.8, 0.7, dt);
      if (this.meteor > 18) {
        this.meteor = -1;
        this.deckT = -40;
      }
    }
    this.followers(dt, inside);
    this.gift.update(dt);
    if (this.bellT >= 0) {
      const q = (this.bellT += dt);
      const O = w.order;
      if (q < 2.4) {
        O.forEach((g, i) => w.setPower(g, 1 - smooth(0.2 + i * 0.1, 0.8 + i * 0.1, q) * 0.94));
        w.setPower('lamps', 1 - smooth(0.4, 2, q) * 0.9);
      } else {
        const u = (q - 3.0) / 0.62;
        O.forEach((g, i) => {
          const k = smooth(i, i + 0.8, u);
          if (k > 0.02 && k < 0.2 && Math.random() < dt * 9) A.play('chime', { gain: 0.4, rate: 2 ** (LADDER[i % LADDER.length] / 12) });
          w.setPower(g, lerp(0.06, 1, k) + Math.sin(k * Math.PI) * 0.5);
        });
        w.setPower('lamps', lerp(0.1, 1, smooth(2, 9, u)));
        if (u > O.length + 1) {
          this.bellT = -1;
          w.setAllPower(1);
        }
      }
    } // 06
    if (c.rolling) {
      if (c.surface === 'snow') {
        this.rolled += c.speed * dt;
        if (Math.random() < dt * 22) c.puff(1, 0.9);
      }
    } else this.rolled = Math.max(0, this.rolled - dt * 1.6); // 07
    {
      const k = clamp((this.rolled - 2.2) / 8.5),
        on = this.ballT > 0 || k > 0.02;
      if (on && !this.ball) this.makeBall();
      if (this.ball) {
        const R = this.ballT > 0 ? 0.92 : k * 0.92;
        this.ball.visible = R > 0.06;
        c.bulk = R;
        const f = V(Math.sin(c.yaw), 0, Math.cos(c.yaw));
        this.ball.scale.setScalar(Math.max(0.01, R));
        this.ball.position.set(p.x, p.y + Math.max(0.16, R * 0.94), p.z);
        this.ball.rotateOnWorldAxis(V(f.z, 0, -f.x), (c.speed * dt) / Math.max(0.2, R));
        if (k >= 1 && this.ballT <= 0) {
          this.ballT = 3.6;
          this.found('07');
          A.play('meow_short', { rate: 1.08 });
        }
        if (this.ballT > 0) {
          this.ballT -= dt;
          if (this.ballT <= 0 || !c.rolling) this.burst(1);
        } else if (R > 0.2 && !c.rolling && c.grounded) this.burst(R / 0.92);
      }
    }
    if (this.petT > 0) {
      this.petT -= dt;
      if (this.petT <= 0) {
        if (m.playing === 'PetReaction') m.stopShot();
        if (!c.asleep) m.eyesClosed = 0;
      } else if (c.speed > 0.4) this.petT = 0.01;
    } // 09
    if (this.fishT >= 0) {
      const q = (this.fishT += dt),
        h = W.icehole,
        f = w.fish,
        k = clamp(q / 1.15);
      f.visible = q < 1.15;
      const dx = p.x - h.x,
        dz = p.z - h.z;
      // across the view of the cat, so that one sees all of it
      const side = Math.atan2(dx, dz) + Math.PI / 2,
        on = (k - 0.5) * 0.4;
      f.position.set(
        h.x + dx * 0.1 + Math.sin(side) * on,
        W.lake.y + Math.sin(k * Math.PI) * 1.25 - 0.1,
        h.z + dz * 0.1 + Math.cos(side) * on,
      );
      f.rotation.set(lerp(-1.4, 1.4, k), side + Math.sin(q * 26) * 0.2, 0, 'YXZ');
      if (q > 0.1 && q - dt <= 0.1) {
        for (let i = 0; i < 26; i++) {
          const a = Math.random() * TAU;
          w.fx.emit({
            p: V(h.x, W.lake.y + 0.1, h.z),
            v: V(Math.cos(a) * 0.9 * Math.random(), 1.8 + Math.random() * 1.6, Math.sin(a) * 0.9 * Math.random()),
            life: 0.8,
            size: [0.04, 0.03],
            color: new THREE.Color(0.6, 0.8, 1),
            alpha: 0.9,
            g: 8,
            kind: 2,
          });
        }
        if (Math.hypot(dx, dz) < 3) {
          m.play('Startle', { fade: 0.05 });
          A.play('startle');
        }
      }
      if (q > 1.1 && q - dt <= 1.1) A.play('fish_splash', { at: V(h.x, W.lake.y, h.z), gain: 0.7, rate: 1.1, ref: 3 });
      if (q > 3) this.fishT = -1;
    } // 10
    {
      const d = p.x < -50 ? polyDist(p.x, p.z, GOLDEN) : 99,
        k = smooth(4.6, 2.2, d) * smooth(-50, -56, p.x),
        v = damp(this.trailK, k, 0.9, dt);
      this.trailK = v < 0.002 ? 0 : v;
      WU.uSun.value = this.trailK;
      w.shafts.group.visible = this.trailK > 0.01;
      w.shafts.u.uAmt.value = this.trailK;
      w.glow.set('trail', this.trailK);
      w.fireflies.u.uLead.value = lerp(0.8, 1.6, smooth(0, 1, this.trailK));
      if (this.snowPts) this.snowPts.u.uAmt.value = 1 - this.trailK * 0.95;
      if (this.trailK > 0.6) this.found('11');
      if (this.trailK > 0.4 && (this.birdT -= dt) < 0) {
        this.birdT = 2 + Math.random() * 4;
        A.play('bird', {
          at: p.clone().add(V((Math.random() - 0.5) * 9, 5, (Math.random() - 0.5) * 9)),
          rate: 0.95 + Math.random() * 0.12,
          ref: 6,
        });
      }
      if (Math.random() < dt * 14 * this.trailK)
        w.fx.emit({
          p: p.clone().add(V((Math.random() - 0.5) * 7, 0.4 + Math.random() * 2.4, (Math.random() - 0.5) * 7)),
          v: V(0.08, 0.05, 0.03),
          life: 3.5,
          size: [0.05, 0.05],
          color: GOLD,
          alpha: 0.6,
          kind: 1,
        });
    } // 11
    {
      const e = w.easel.mesh.getWorldPosition(V()),
        d = Math.hypot(p.x - e.x, p.z - e.z),
        n = damp(this.melt, d < 2.7 ? 1 : d > 9 ? 0 : this.melt > 0.5 ? 1 : 0, 0.8, dt);
      if (n > 0.25 && this.melt <= 0.25) {
        this.found('12');
        A.play('frost_melt', { at: e, ref: 3 });
        A.play('sparkle', { at: e, ref: 3, delay: 0.7 });
        this.sparkle(e, 40, 1.3, 0.8);
      }
      this.melt = n;
      w.easel.u.uMelt.value = n;
      if (d < 2.7 && this.active) c.lookAt = e;
      else if (c.lookAt && !this.stroll && this.deerT <= 0 && d < 4) c.lookAt = undefined;
    } // 12
    {
      const by = inside === 'home' && Math.hypot(p.x + 3.1, p.z - 4) < 1.5;
      this.hearthT = by && c.speed < 0.05 ? this.hearthT + dt : c.asleep ? this.hearthT : 0;
      if (by && this.hearthT > 6 && !c.asleep && !c.busy) {
        c.sleep(-0.9);
        this.found('13');
        this.fireside();
      }
      // through its own eyes: the picture stays until the view may return into the head, as with the present
      if (this.cosy && !c.asleep && (!this.rig.first || this.rig.eyes)) {
        this.cosy = false;
        this.rig.show();
      }
    } // 13
    {
      const fast = c.surface === 'ice' && c.speed > 3.7 && c.grounded && w.onLake(p.x, p.z);
      this.iceT = fast ? this.iceT + dt : Math.min(0, this.iceT + dt);
      if (this.iceT > 0.45 && c.slipping <= 0 && !c.model.playing) {
        this.iceT = -5;
        c.startSlip();
        this.found('14');
        m.play('Slide', { fade: 0.1, hold: true });
        const t0 = this.t;
        this.tweens.push(() => {
          const q = this.t - t0;
          if (q > 1.5 && c.model.playing === 'Slide') {
            m.play('Roll', { fade: 0.1, rate: 1.5 });
            A.play('tumble');
            A.play('meow_short', { delay: 0.22 });
          }
          if (q > 2.35) {
            c.model.stopShot();
            c.shake();
            return true;
          }
          return false;
        });
      }
    } // 14
    {
      const D = w.deer,
        r = D.root.position,
        d = Math.hypot(p.x - r.x, p.z - r.z),
        scared = d < 6.5 && c.speed > 2.5;
      if (scared) this.deerT = -3;
      else if (d < 1.75 && this.active) this.deerT = Math.min(3, this.deerT + dt * (this.deerT < 0 ? 2 : 1));
      else this.deerT = this.deerT < 0 ? Math.min(0, this.deerT + dt) : Math.max(0, this.deerT - dt);
      if (d < 7) D.root.rotation.y = dampAngle(D.root.rotation.y, Math.atan2(p.x - r.x, p.z - r.z), 0.9, dt);
      D.bow = damp(D.bow, this.deerT > 0.2 ? 1 : 0, 2.2, dt);
      if (this.deerT > 1.1 && !this.deerDone && !c.busy) {
        const to = Math.atan2(r.x - p.x, r.z - p.z);
        if (this.rig.eyes) this.rig.face(to, -0.25); // up to the face that bends down
        // first it turns to the deer, paw by paw
        if (Math.abs(wrapAngle(to - c.yaw)) > 0.2) {
          if (c.speed < 0.1) c.face(to);
        } else {
          this.deerDone = true;
          c.stop();
          m.play('NoseTouch', { fade: 0.3 });
          this.found('15');
          A.play('deer_snort', { at: r, ref: 3 });
          this.sparkle(c.headPos().add(V(0, 0.15, 0)), 10, 0.3, 0.3, 0.07);
        }
      }
      if (d > 5) this.deerDone = false;
    } // 15
  }
  /** The cat curled up in the glow, the fire behind it: from the room, low, and clear of everything that hangs from the mantelpiece. */
  private fireside(): void {
    const p = this.cat.pos,
      at = V(p.x - 0.12, p.y + 0.24, p.z),
      over = V(p.x, p.y + 0.4, p.z),
      d = V();
    let best = -1,
      a = 1.8;
    for (const x of [1.8, 1.55, 2.05, 1.3, 2.3]) {
      const free = this.world.physics.sweep(over, d.set(Math.sin(x), 0.32, Math.cos(x)).normalize(), 2.5, 0.2, true);
      if (free <= best + 0.2) continue;
      best = free;
      a = x;
    }
    if (best < 1.3) return; // in the opening of the hearth or between its pillars: no room for this picture
    this.cosy = true;
    this.rig.show({ p: at.clone().add(d.set(Math.sin(a), 0.32, Math.cos(a)).normalize().multiplyScalar(best)), at, fov: 40 });
  }
  /** The snowball falls apart; `k` is how much of it there is, 0..1. */
  private burst(k: number): void {
    const c = this.cat;
    this.ballT = this.rolled = c.bulk = 0;
    this.ball!.visible = false;
    this.audio.play('snowball_burst', { gain: lerp(0.5, 1, k) });
    c.surface = 'snow';
    c.puff(Math.round(46 * k), lerp(1.2, 2.6, k));
    c.rolling = false;
    this.rollHeld = false;
    c.model.stopShot();
    c.shake();
  }
  /** Built ahead of time so the first roll does not stall. */
  makeBall(): void {
    if (this.ball) return;
    const w = this.world,
      // its triangles come one by one; only welded together they share their normals, and the snow looks round
      g = mergeVertices(new THREE.IcosahedronGeometry(1, 7).deleteAttribute('uv').deleteAttribute('normal')),
      a = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i),
        y = a.getY(i),
        z = a.getZ(i),
        f = 1 + 0.035 * Math.sin(x * 7 + y * 5) * Math.sin(z * 6 + y * 3) + 0.02 * Math.sin(x * 17 + z * 13);
      a.setXYZ(i, x * f, y * f, z * f);
    }
    g.computeVertexNormals();
    this.ball = new THREE.Mesh(g, w.mats.snow(true));
    this.ball.castShadow = this.ball.receiveShadow = true;
    this.ball.visible = false;
    w.scene.add(this.ball);
  }
  private get snowPts(): World['snow'] {
    return this.world.snow;
  }

  /** 04: cats you find get up, greet you and come along (cat/Friend.ts, cat/Pack.ts). */
  private followers(dt: number, inside: 'home' | 'church' | undefined): void {
    const c = this.cat,
      K = this.pack;
    for (const f of K.friends) {
      const comes = K.line.includes(f);
      if (!comes && this.active && f.meets(c)) {
        K.join(f);
        f.greet();
        this.found('04');
        this.audio.play('meow_ask', { at: f.pos, rate: 0.92 + f.i * 0.06, ref: 3 });
      } else if (
        comes &&
        !inside &&
        ((f.since > 300 && f.speed < 0.3 && K.aloof(f)) || (c.asleep && f.since > 6 && f.pos.distanceTo(c.pos) > 9))
      ) {
        K.part(f);
        f.leave();
      } else if (f.tired && K.held > 0.4 && f.pos.distanceTo(c.pos) < 1) {
        f.rise();
        K.join(f);
      }
    }
    K.update(dt, c, !!inside, this.rig.cam, this.rig.eyes);
    for (const f of K.line) {
      const { x, z } = f.pos;
      this.world.giveWay(f, dt);
      f.hold(x, z);
    }
    const s = this.world.snowman.position;
    this.rig.high = Math.max(K.queue, this.snow.alive && K.hides(s.x, s.z, c) ? 1.1 : 0);
  }
  /** Harnesses the sleigh. Done before anybody looks for it, or the sky would stand still for a moment when it comes. */
  async makeSled(): Promise<THREE.Group> {
    const g = (this.sled ??= new THREE.Group());
    if (!this.sledMade) {
      g.scale.setScalar(2.1);
      this.sledMade = Promise.all([this.world['assets'].model('sleigh'), this.world['assets'].model('deer')]).then(([s, d]) => {
        const mk = (o: THREE.Object3D): void => {
          for (const m of meshesOf(o)) {
            const b = m.material as THREE.MeshStandardMaterial;
            m.material = new THREE.MeshBasicMaterial({ map: b.map, color: new THREE.Color(0.62, 0.55, 0.62), fog: false });
            m.frustumCulled = false;
          }
        };
        const sl = s.scene.clone(true);
        mk(sl);
        g.add(sl);
        for (let i = 0; i < 6; i++) {
          const x = cloneSkinned(d.scene);
          mk(x);
          x.position.set(i % 2 ? 0.62 : -0.62, 0.1, 2.4 + Math.floor(i / 2) * 1.75);
          x.name = `rd${i}`;
          g.add(x);
        }
      });
      // without a network just now: it is asked for again when it is to fly
      this.sledMade.catch(() => (this.sledMade = undefined));
    }
    await this.sledMade;
    return g;
  }
  private sledMade?: Promise<void>;
  private launchSled(): void {
    this.makeSled().catch(() => {});
    this.world.scene.add(this.sled!);
    this.sled!.visible = true;
    const f = this.rig.cam.getWorldDirection(V());
    this.sledYaw = Math.atan2(f.x, f.z);
    // as high as one is looking: whoever lay back altogether saw it only at the lower edge
    this.sledY = clamp(this.rig.cam.position.y + (88 * f.y) / Math.max(0.3, Math.hypot(f.x, f.z)) - 5, 31, 74);
    this.audio.play('sleigh_bells', { gain: 0.7 });
  }
  private sledYaw = 0;
  private sledY = 31;
  private flySled(dt: number): void {
    const q = (this.sledT += dt),
      D = 15,
      k = q / D,
      s = this.sled!,
      R = 88,
      a = this.sledYaw + lerp(0.85, -0.85, k),
      o = this.cat.pos;
    s.position.set(o.x + Math.sin(a) * R, this.sledY + Math.sin(k * Math.PI) * 9, o.z + Math.cos(a) * R);
    const a2 = a - 0.02,
      n = V(o.x + Math.sin(a2) * R, this.sledY + Math.sin((k + 0.012) * Math.PI) * 9, o.z + Math.cos(a2) * R);
    s.lookAt(n);
    s.children.forEach((c, i) => {
      if (i) {
        c.position.y = 0.1 + Math.sin(q * 7 + i) * 0.1;
        c.rotation.x = Math.sin(q * 7 + i) * 0.1;
      }
    });
    for (let i = 0; i < 2; i++)
      this.world.fx.emit({
        p: s.position.clone().add(V((Math.random() - 0.5) * 2, -0.4 + (Math.random() - 0.5), (Math.random() - 0.5) * 2)),
        v: V(0, -0.4, 0),
        life: 2.4,
        size: [0.9, 0.2],
        color: GOLD,
        alpha: 0.7,
        kind: 1,
      });
    if (Math.floor(q / 2.5) !== Math.floor((q - dt) / 2.5))
      this.audio.play('sleigh_bells', { at: s.position, gain: 0.2 + 0.8 * Math.sin(k * Math.PI), ref: 90 });
    if (k >= 1) {
      this.sledT = -1;
      this.skyCool = 40;
      s.visible = false;
    }
  }
  shoot(yaw = this.rig.yaw): void {
    const a = yaw + (Math.random() - 0.5) * 1.7,
      o = this.cat.pos,
      s = V(o.x + Math.sin(a) * 95, 42 + Math.random() * 34, o.z + Math.cos(a) * 95),
      d = V(-0.75 - Math.random() * 0.4, -0.62, 0.1)
        .applyAxisAngle(V(0, 1, 0), a)
        .normalize(),
      L = 26 + Math.random() * 18;
    if (Math.random() < 0.5) this.audio.play('meteor', { at: s, rate: 0.85 + Math.random() * 0.4, ref: 110 });
    this.world.meteors.shoot(s, d, L * 1.9, this.world.time);
  }

  /* ---------------------------------------------------------------- stars and the way to the ending */
  private stars(dt: number): void {
    const c = this.cat,
      w = this.world;
    if (this.active)
      for (const s of w.stars) {
        const o = w.starMeshes.get(s.id)!;
        // the nose reaches it as well as the paws: in front of a wall it is the nose that comes closest
        const near = Math.min(o.position.distanceTo(c.pos.clone().add(V(0, 0.35, 0))), o.position.distanceTo(this.headAt) + 0.1);
        if (!o.visible || near > 1.05) continue;
        this.hideStar(s.id);
        this.save.addStar(s.id);
        this.orbit.push({ t: 0 });
        this.sparkle(o.position, 36, 0.5, 1.2, 0.13);
        this.audio.play('star');
        const n = this.save.data.stars.length;
        // nothing else says that the stars lead somewhere
        this.missing = this.unfound();
        const next = this.guide.found(c.pos, w.inside(c.pos)),
          { guide } = this.save.data; // the next arrows come while the line still stands there
        if (n === 1) this.ui.hint('별 하나를 찾았어요. 일곱\u00a0개를\u00a0모으면 좋은 일이 생겨요.', 6, guide);
        else if (n < STAR_IDS.length && next && guide) this.ui.hint(`별 ${n}개를 찾았어요. 다음 별은 ${PLACES[next]} 반짝여요.`, 7, true);
        else if (n < STAR_IDS.length) this.ui.hint(`별 ${n}개를 찾았어요.`, 2.8, guide);
        else this.ui.hint('별 일곱 개를 모두 찾았어요. 교회 앞으로 가 보세요.', 7, guide);
      }
    for (const q of this.orbit) {
      q.t += dt;
      const k = clamp(q.t / 3.2),
        a = q.t * 5.2,
        r = lerp(0.62, 0.08, k * k);
      for (let i = 0; i < 2; i++)
        w.fx.emit({
          p: c.pos.clone().add(V(Math.cos(a + i * Math.PI) * r, 0.18 + k * 0.32 + Math.sin(a * 0.7) * 0.06, Math.sin(a + i * Math.PI) * r)),
          v: V(0, 0.1, 0),
          life: 0.6,
          size: [0.11 * (1 - k * 0.5), 0.02],
          color: GOLD,
          alpha: 1,
          kind: 1,
        });
      if (k >= 1) {
        this.sparkle(c.pos.clone().add(V(0, 0.4, 0)), 14, 0.3, 0.6, 0.08);
        this.audio.play('chime', { gain: 0.6, rate: 2 ** (5 / 12) });
      }
    }
    this.orbit = this.orbit.filter((q) => q.t < 3.2);
    const d = Math.hypot(c.pos.x - W.church.x, c.pos.z - (W.church.z + 8.2));
    if (d > 14 && !this.save.data.endingArmed && !this.save.data.endingSeen) this.save.set('endingArmed', true);
    if (
      this.active &&
      this.save.allStars &&
      this.save.data.endingArmed &&
      d < 4.2 &&
      !this.orbit.length &&
      c.grounded &&
      !w.inside(c.pos)
    ) {
      this.save.set('endingArmed', false);
      this.onEnding();
    }
  }

  /** Shows the way to the next star, unless the cat is busy with something else or does not listen. */
  private lead(dt: number, inside: 'home' | 'church' | undefined): void {
    const c = this.cat,
      m = this.moment,
      { data } = this.save;
    m.speed = c.speed;
    m.inside = inside;
    m.eyes = this.rig.k > 0.5;
    m.calm = this.calm;
    m.paused = this.ui.open;
    m.free =
      this.active &&
      !this.stroll &&
      !this.leaving &&
      !this.notices.holds &&
      this.notices.veil === 0 &&
      !this.gift.holds &&
      !this.cosy &&
      !c.asleep &&
      // sitting down of its own accord it only waits for somebody who does not know where to go
      (!c.resting || (c.drowsy && c.resting === 'Sit')) &&
      !c.frozen &&
      !c.rolling &&
      // running over the lake he slips again and again: seen from outside the light stays meanwhile
      (c.slipping <= 0 || !this.rig.first) &&
      this.ballT <= 0 &&
      this.petT <= 0 &&
      this.fishT < 0 &&
      this.bellT < 0 &&
      // on its way to something it was sent to
      !(c.path.length && c.onArrive);
    this.guide.update(dt, m);
    // he went elsewhere, or something else began: the line does not outlive the arrows it speaks of
    if (this.guide.k <= 0 && this.ui.line === FOLLOW) this.ui.clearCaption(FOLLOW);
    // with all seven found it leads to the church, and the line speaks of a star
    if (data.led || !this.guide.shown || this.guide.goal === CHURCH || this.ui.line) return;
    this.save.set('led', true);
    this.ui.hint(FOLLOW, 6, true);
  }

  /* ---------------------------------------------------------------- sound */
  private sound(e: string, k: number, leg: number): void {
    const A = this.audio,
      on = this.cat.surface,
      soft = on === 'snow' || on === 'earth';
    if (e === 'step') A.paw(on, k, leg);
    else if (e === 'jump') A.play(soft ? 'jump_snow' : 'jump_wood');
    else if (e === 'land') {
      A.play(soft ? 'land_snow' : 'land_wood', { gain: 0.35 + k * 0.75 });
      if (on === 'stone') A.play('land_snow', { gain: 0.3 }); // there is always a little snow on the flagstones
    } else if (e === 'shake') A.play('shake_fur');
    else if (e === 'yawn') A.play('cat_yawn', { gain: 0.8 });
    else if (e === 'slip') {
      A.play('ice_slip');
      if (Math.random() < 0.5) A.play('ice_crack', { gain: 0.7 });
    } else if (e === 'wake') {
      this.hearthT = -4;
      A.play('trill', { gain: 0.7 });
    }
  }
  private ambient = 6;
  private ambience(dt: number, inside: 'home' | 'church' | undefined): void {
    const A = this.audio,
      c = this.cat,
      w = this.world,
      open = inside ? 0.16 : 1,
      forest = smooth(-14, -34, c.pos.x),
      lake = w.onLake(c.pos.x, c.pos.z) ? 1 : 0;
    const v = clamp(w['train'].v / 1.15);
    A.place(inside);
    // outside, the cold is heard at once; it comes in long, uneven breaths
    const gust = 1.55 + 0.4 * Math.sin(this.t * 0.31) * Math.sin(this.t * 0.13 + 1) + 0.25 * Math.sin(this.t * 0.071);
    A.loop('wind', (inside ? 0.16 : gust) * (1 - this.trailK * 0.7) * (1 + lake * 0.35));
    A.loop('pines', open * forest);
    A.loop('fire', inside === 'home' ? 1 : 0, HEARTH, 'world', 2);
    A.loop('purr', c.model.playing === 'PetReaction' ? 1.1 : c.asleep ? 0.45 : 0, c.pos);
    A.loop('cat_breath', c.asleep ? 1 : 0, c.pos);
    A.loop('train', v < 0.06 ? 0 : 0.3 + 0.7 * v, w.trainHead, 'world', 2.6, 0.6 + 0.4 * v);
    A.loop('snow_roll', c.rolling ? clamp(c.speed / 1.8) * (c.surface === 'snow' ? 1 : 0.35) : 0, c.pos);
    this.carol(dt, inside);
    A.listener(this.rig.cam.position, this.rig.cam.getWorldDirection(this.aim));
    this.ambient -= dt;
    if (this.ambient < 0) {
      this.ambient = 9 + Math.random() * 14;
      const p = c.pos.clone().add(V((Math.random() - 0.5) * 34, 7, (Math.random() - 0.5) * 34));
      if (forest > 0.5 && this.trailK < 0.3) A.play('owl', { at: p, ref: 9 });
      else if (lake) A.play('ice_crack', { at: p, ref: 9, rate: 0.75 + Math.random() * 0.35 });
      else if (!inside && Math.hypot(c.pos.x - W.plaza.x, c.pos.z - W.plaza.z) < 26) A.play('train_whistle', { at: w.trainHead, ref: 5 });
    }
  }
  private aim = V();
  /** Seconds since the cat left the house. */
  private away = 0;
  /** The wireless at home, the carols outside; they make way in the church and on the golden trail. */
  private carol(dt: number, inside: 'home' | 'church' | undefined): void {
    const p = this.cat.pos,
      R = this.world.radio,
      home = inside === 'home';
    this.away = home ? 0 : this.away + dt;
    const far = Math.hypot(Math.max(0, Math.abs(p.x) - 4.6), Math.max(0, -p.z, p.z - 8));
    this.audio.music(carolFor(home, this.away, far, R.on), inside === 'church' ? 0.3 : 1 - this.trailK * 0.72);
    R.update(dt, R.on && this.audio.musicOn);
  }
  /** Puts every running surprise back to rest before leaving the painting. With `stay` the friends go home later, see disband(). */
  settle(stay = false): void {
    const w = this.world;
    this.setStroll(false);
    this.notices.reset();
    this.guide.reset();
    this.settled = true;
    w.setHomeDoor(0);
    // no door shuts on somebody who comes running after him into the ending, nor all at once while it is seen
    this.ajar = stay ? w.churchOpen : 0;
    w.setChurchDoor(this.ajar);
    this.veil = 0;
    // an orange on its head comes along into the story, unless it is still on its way up there
    if (!stay || this.crown?.parent !== this.cat.model.bones.head) this.dropCrown();
    this.tweens = [];
    for (const o of w.oranges) o.position.y = CONFIG.nook.sillY; // one may just have been in the air
    this.rolled = 0;
    this.ballT = 0;
    if (this.ball) this.ball.visible = false;
    if (this.sled) this.sled.visible = false;
    this.sledT = -1;
    this.meteor = -1;
    this.bellT = -1;
    this.fishT = -1;
    w.fish.visible = false;
    this.gift.reset();
    this.cosy = false;
    if (!stay) this.disband();
    this.cat.forget();
    this.deerT = this.petT = 0;
    this.rollHeld = false;
    this.rig.override = undefined;
    this.rig.cut();
    this.reach.relax();
    this.leaving = false;
    this.wear(false);
    w.setAllPower(1);
    // the golden trail keeps its sunlight: neither the ending nor the next visit begins by day
    this.trailK = WU.uSun.value = w.shafts.u.uAmt.value = 0;
    w.shafts.group.visible = false;
    w.glow.set('trail', 0);
    w.fireflies.u.uLead.value = 0.8;
    w.snow.u.uAmt.value = 1;
    for (const id of ['wind', 'pines', 'fire', 'purr', 'cat_breath', 'train', 'snow_roll']) this.audio.loop(id, 0);
    this.audio.place(undefined);
    this.world.radio.on = true;
    this.away = 0;
  }
  /** Friends and snowman are back where they were first met. */
  disband(): void {
    const s = this.world.snowman;
    this.pack.clear();
    for (const f of this.pack.friends) f.reset();
    this.world.catsTo = 24;
    this.snow.alive = this.snow.hop = 0;
    this.snow.way = undefined;
    this.post = undefined;
    s.position.copy(this.snow.home);
    s.rotation.set(0, 0.9, 0);
    s.scale.setScalar(1);
  }
  /** How far the church door stands open in the ending for those who are still in there. */
  ajar = 0;
  /** Where the snowman stands in the ending. */
  private post?: { x: number; z: number };
  /** Nobody has come along to the ending. */
  get alone(): boolean {
    return !this.pack.line.length && !this.post;
  }
  /**
   * The ending: whoever came along stays, and they all settle down around the hero, who sits at `p` and looks along `yaw`, so that
   * the lens behind him sees everybody. `afar`: he was carried there in the dark, and they with him.
   */
  gather(p: THREE.Vector3, yaw: number, lens: THREE.PerspectiveCamera, afar: boolean): void {
    const tall = smooth(1.2, 0.75, lens.aspect),
      s = Math.sin(yaw),
      c = Math.cos(yaw),
      man = this.world.snowman,
      o = man.position;
    this.world.catsTo = 64;
    if (afar) this.world.setChurchDoor((this.ajar = 0));
    if (!this.snow.alive || this.snow.t > 90) return this.pack.gather(p, yaw, tall, afar);
    // he is the tallest: on the outside, further ahead. Far behind and out of sight he takes a short cut and comes from beside the lens
    const v = V(o.x, o.y + 0.9, o.z).project(lens),
      x = lens.position.x - c * 2.4,
      z = lens.position.z + s * 2.4,
      short = !afar && (v.z > 1 || Math.abs(v.x) > 1.2) && o.distanceTo(p) > 6 && this.world.roomFor(x, z, 0.5, man, true);
    if (short) o.set(x, 0, z);
    // nobody walks through the picture: he keeps to the side on which he is
    const right = lerp(2.55, 1.5, tall) * (!afar && (o.x - p.x) * c - (o.z - p.z) * s > 0.3 ? -1 : 1),
      ahead = lerp(0.75, 2, tall);
    this.post = { x: p.x + s * ahead - c * right, z: p.z + c * ahead + s * right };
    if (afar) o.set(this.post.x - s * 1.2, 0, this.post.z - c * 1.2);
    this.pack.gather(p, yaw, tall, afar, this.post);
  }
  /** One frame of theirs while the story is told, seen through `cam`. `wonder` is what they look up to. */
  company(dt: number, cam: THREE.PerspectiveCamera, wonder?: THREE.Vector3): void {
    this.t += dt;
    this.world.solids.sync(this.cat.pos); // the cat of the player does that otherwise: the snowman takes his body along
    this.pack.wonder = wonder;
    this.pack.update(dt, this.cat, false, cam, false);
    for (const f of this.pack.line) this.world.giveWay(f, dt);
    // from where it really is: whoever stands beside the leaf has kept it open
    this.ajar = damp(this.world.churchOpen, this.pack.indoors('church') ? 1 : 0, 3.6, dt);
    if (this.ajar < 0.004) this.ajar = 0;
    if (this.post) this.hopTowards(dt, this.post, 0.4, this.cat.pos);
    else if (this.snow.alive) this.homeward(dt); // he was on his way home already
  }
  get debug(): Record<string, unknown> {
    return {
      round: this.round,
      rolled: this.rolled,
      sled: this.sledT,
      meteor: this.meteor,
      trail: this.trailK,
      melt: this.melt,
      line: this.pack.line.length,
      bell: this.bellT,
      gift: this.gift.t,
      fish: this.fishT,
      hearth: this.hearthT,
      deer: this.deerT,
      near: this.near?.id,
    };
  }
}
