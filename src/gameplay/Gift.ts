import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Audio } from '../core/Audio';
import type { CameraRig, Shot } from '../core/CameraRig';
import { clamp, damp, lerp, smooth, TAU, wrapAngle } from '../core/util';
import type { CatController } from '../cat/CatController';
import type { Reach } from '../cat/Reach';
import type { World } from '../world/World';

const V = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z),
  B = CONFIG.world.bigGift,
  G = CONFIG.world.ground,
  /** How the box stands, half its width, the height of its rim, and where the lid sits (its origin is its lower edge). */
  BOX = { yaw: 0.5, half: 0.645, rim: 0.86, lid: 0.84 },
  COLOURS = [new THREE.Color(1, 0.3, 0.2), new THREE.Color(1, 0.7, 0.26), new THREE.Color(0.3, 0.8, 0.4), new THREE.Color(0.9, 0.9, 1)];
/** The little play, in seconds after the box was opened. */
const AT = {
  crouch: 0.55,
  leap: 0.95,
  inside: 1.5,
  rustle: 1.75,
  up: 2.35,
  left: 3.7,
  right: 4.8,
  back: 5.9,
  meow: 6.15,
  duck: 7.6,
  hop: 7.85,
  land: 8.4,
  home: 26,
};
const at = (t: number, dt: number, x: number): boolean => t >= x && t - dt < x;

/**
 * 05: the big present. The lid flies off, the cat cannot resist, and after a moment of rustling it looks over the rim with both paws,
 * right into the lens. A key makes it come out again.
 */
export class GiftShow {
  /** Seconds since the lid went up, -1 while the box is shut. */
  t = -1;
  private from = V();
  /** Where the front of the box looks, where the lens stands and on which side the lid comes down (-1 is left in the picture). */
  private yaw = 0;
  private lens = 0;
  private side = 1;
  private rest = V();
  private out = V();
  private leap = V();
  private shot: Shot = { p: V(), at: V(), fov: 40 };
  private look = V();
  private wrists = [V(), V()];
  private rise = 0;
  private riseV = 0;
  private shake = 0;
  private filming = false;
  constructor(
    private world: World,
    private cat: CatController,
    private rig: CameraRig,
    private reach: Reach,
    private audio: Audio,
  ) {}
  /** The cat is playing and does not listen. */
  get holds(): boolean {
    return this.t >= 0 && this.t < AT.land;
  }
  /** Somebody cannot wait: it comes out again as soon as it has shown its face. */
  hurry(): void {
    if (this.t > AT.up + 0.5 && this.t < AT.duck) this.t = AT.duck;
  }
  open(): void {
    if (this.t >= 0) return;
    this.t = 0;
    this.rise = this.riseV = this.shake = 0;
    this.compose();
    this.cat.wake();
    this.cat.stop();
    this.cat.face(Math.atan2(B.x - this.cat.pos.x, B.z - this.cat.pos.z));
    this.audio.play('gift_open', { at: V(B.x, G + 0.8, B.z), ref: 3 });
  }
  /** Shut again and nothing left of the show. */
  reset(): void {
    this.t = -1;
    this.filming = false;
    this.rig.show();
    const { lid, box } = this.world.gift;
    lid.position.set(B.x, G + BOX.lid, B.z);
    lid.rotation.set(0, BOX.yaw, 0);
    box.rotation.set(0, BOX.yaw, 0);
    this.fix(box);
  }
  /** Static scenery keeps its matrices, see World.freeze(). */
  private fix(o: THREE.Object3D): void {
    o.updateMatrix();
    o.updateMatrixWorld(true);
  }

  /** Finds the prettiest free side: near where the lens already is, with the lights of the great tree behind the box. */
  private compose(): void {
    const c = this.rig.cam.position,
      now = Math.atan2(c.x - B.x, c.z - B.z),
      tree = Math.atan2(CONFIG.world.plaza.x - B.x, CONFIG.world.plaza.z - B.z),
      P = this.world.physics,
      o = V(B.x, G + 1.25, B.z),
      d = V();
    let top = -Infinity;
    for (let i = 0; i < 4; i++)
      for (const turn of [0.34, -0.34]) {
        const yaw = BOX.yaw + (i * Math.PI) / 2,
          lens = yaw + turn,
          free = P.sweep(o, d.set(Math.sin(lens), 0.08, Math.cos(lens)).normalize(), 3, 0.2, true),
          score = 2.2 * Math.min(1, free / 3) - 0.35 * Math.abs(wrapAngle(lens - now)) - 0.7 * Math.cos(lens - tree);
        if (score <= top) continue;
        top = score;
        this.yaw = yaw;
        this.lens = lens;
      }
    // the lid comes down on the freer side of the box, a little behind it; the cat leaves on the other one
    const beside = (k: number, far: number, fwd: number, out: THREE.Vector3): THREE.Vector3 => {
        const s = Math.sin(this.yaw),
          q = Math.cos(this.yaw),
          x = B.x + s * fwd + q * k * far,
          z = B.z + q * fwd - s * k * far;
        return out.set(x, this.world.floorAt(x, z), z);
      },
      // how much of the ground around a point is free
      room = (p: THREE.Vector3, r: number): number => {
        let n = 0;
        for (let i = 0; i < 8; i++) if (this.world.nav.isFree(p.x + Math.sin(i * 0.785) * r, p.z + Math.cos(i * 0.785) * r)) n++;
        return n / 8;
      };
    // sides as the box has them: +1 is to its left, which is right in the picture
    top = -1;
    for (const k of [1, -1])
      for (const fwd of [-0.15, 0.2, 0.55]) {
        const h = this.cat.pos,
          S = this.world.solids,
          // nobody gets the lid on his head
          under =
            room(beside(k, 1.6, fwd, d), 0.85) * 1.5 -
            (Math.hypot(d.x - h.x, d.z - h.z) < 1.5 ? 2 : 0) -
            (S.distance(d.x, d.z, undefined, 'friend') < 0.9 ? 1 : 0),
          score =
            under + room(beside(-k, 1.5, 0.55, d), 0.4) - (S.distance(d.x, d.z, undefined, 'friend') < 0.4 ? 0.7 : 0) - 0.1 * Math.abs(fwd);
        if (score <= top) continue;
        top = score;
        this.side = k;
        beside(k, 1.6, fwd, this.rest).y += 0.012;
        beside(-k, 1.5, 0.55, this.out);
      }
  }

  /** Where it jumps down to: beside the box or before it, where most room is left by its friends. */
  private aim(): void {
    const s = Math.sin(this.yaw),
      k = Math.cos(this.yaw);
    let top = -Infinity;
    for (const [far, fwd] of [
      [1.5, 0.55],
      [1.15, 1.3],
      [1.85, 0.2],
      [0.35, 1.75],
      [1.5, -0.5],
    ]) {
      const x = B.x + s * fwd - k * this.side * far,
        z = B.z + k * fwd + s * this.side * far;
      if (!this.world.nav.isFree(x, z)) continue;
      const score = Math.min(1.1, this.world.solids.distance(x, z, undefined, 'friend')) - 0.12 * Math.abs(fwd - 0.55);
      if (score <= top) continue;
      top = score;
      this.out.set(x, this.world.floorAt(x, z), z);
    }
  }
  update(dt: number): void {
    if (this.t < 0) return;
    const t = (this.t += dt),
      c = this.cat,
      m = c.model,
      A = this.audio;
    this.lid(t, dt);
    if (this.t < 0) return; // shut again
    if (t < AT.hop) this.film(t);
    else if (this.filming) {
      // through its own eyes: the lens waits until the cat has landed, and only then flies into its head; not for long if something
      // else keeps the view outside, and not at all for somebody who has changed to the other view
      if (!this.rig.first || this.rig.eyes || t > AT.land + 1) {
        this.filming = false;
        this.rig.show();
      } else this.film(t);
    }
    if (at(t, dt, 0.15)) {
      this.confetti(46, 1);
      A.play('sparkle', { gain: 0.8 });
    }
    if (at(t, dt, AT.crouch)) {
      c.frozen = true;
      this.from.copy(c.pos);
      m.play('Pounce', { fade: 0.14, at: 0.36 });
    }
    if (t < AT.crouch || t >= AT.land + dt) return;
    const s = Math.sin(this.yaw),
      k = Math.cos(this.yaw),
      // down in the box it sits in the middle, or its nose would come through the paper; up at the rim it leans over the front
      deep = lerp(-0.06, 0.4, this.held(t, 0)),
      ix = B.x + s * deep,
      iz = B.z + k * deep;
    if (at(t, dt, AT.leap)) A.play('jump_snow');
    if (t < AT.inside) {
      const u = clamp((t - AT.leap) / (AT.inside - AT.leap)),
        way = Math.atan2(B.x - this.from.x, B.z - this.from.z);
      c.yaw += clamp(wrapAngle(way - c.yaw) * 12, -8, 8) * dt;
      // over the rim in a high bow, and gone
      this.put(lerp(this.from.x, B.x, u), lerp(this.from.y, G + 0.05, u) + 4 * 1.32 * u * (1 - u), lerp(this.from.z, B.z, u), c.yaw);
      return;
    }
    if (at(t, dt, AT.inside)) {
      m.stopShot();
      c.resting = 'Sit';
      c.yaw = this.yaw;
      this.shake = 1;
      A.play('land_soft', { gain: 1.4 });
      A.play('coat_rustle', { gain: 1.2, rate: 1.25 }); // wrapping paper
    }
    if (at(t, dt, AT.rustle)) {
      this.shake = 0.75;
      A.play('coat_rustle', { gain: 1, rate: 1.5 });
    }
    // up like a jack-in-the-box: a spring that swings over once
    const want = t < AT.up ? 0 : t < AT.duck ? 1 : t < AT.hop ? 0.62 : 1;
    for (let i = 0, n = Math.ceil(dt * 60 - 1e-6), h = dt / n; i < n; i++) {
      this.riseV += ((want - this.rise) * 210 - this.riseV * (t < AT.duck ? 15 : 26)) * h;
      this.rise += this.riseV * h;
    }
    if (at(t, dt, AT.up)) {
      this.confetti(16, 0.6);
      this.shake = 0.6;
      m.stare(2.2);
      m.eyesClosed = 0;
      A.play('coat_rustle', { gain: 0.9, rate: 1.7 });
    }
    if (t < AT.hop) {
      const breath = 0.006 * Math.sin(t * 2.6);
      this.put(ix, G + 0.05 + this.rise * 0.5 + breath, iz, this.yaw);
      this.gaze(t, dt);
      if (at(t, dt, AT.meow)) A.play('meow', { rate: 1.05 });
      if (at(t, dt, AT.meow + 0.75)) m.eyesClosed = 1;
      if (at(t, dt, AT.meow + 1.15)) m.eyesClosed = 0;
      // the mouth: open for as long as the meow lasts, and not so wide that the eyes close
      if (t > AT.meow && t < AT.meow + 0.7) m.yawn = 0.36 * Math.sin(clamp((t - AT.meow - 0.04) / 0.6) * Math.PI);
      // first the head, then one paw after the other: up inside the box, over the rim, and down on it
      for (let i = 0; i < 2; i++) {
        const h = this.held(t, i),
          x = i ? -0.105 : 0.105,
          z = lerp(0.36, BOX.half - 0.055, smooth(0.4, 1, h));
        this.wrists[i].set(
          B.x + s * z + k * x,
          G + BOX.rim + lerp(-0.24, 0.075, smooth(0, 0.55, h)) + 0.08 * Math.sin(Math.PI * clamp((h - 0.25) / 0.75)),
          B.z + k * z - s * x,
        );
      }
      this.reach.grip(this.wrists, smooth(AT.up - 0.25, AT.up, t), 0.5 * this.held(t, 0));
      return;
    }
    if (at(t, dt, AT.hop)) {
      this.aim();
      c.resting = undefined;
      c.lookAt = undefined;
      m.eyesClosed = 0;
      m.setBase('Idle');
      m.play('Jump', { fade: 0.07, at: 0.06 });
      A.play('jump_wood');
      this.leap.set(ix, G + 0.05 + this.rise * 0.5, iz);
      // the camera of play takes over while the cat is in the air, from where the way to it is short
      const p = this.rig.cam.position;
      if (!this.rig.first) {
        this.rig.turnTo(Math.atan2(this.out.x - p.x, this.out.z - p.z));
        this.rig.show();
      } else this.rig.turnTo(Math.atan2(this.out.x - ix, this.out.z - iz));
    }
    const u = clamp((t - AT.hop) / (AT.land - AT.hop)),
      l = this.leap,
      way = Math.atan2(this.out.x - l.x, this.out.z - l.z);
    if (t < AT.land) {
      c.yaw = this.yaw + wrapAngle(way - this.yaw) * smooth(0, 0.55, u);
      this.put(lerp(l.x, this.out.x, u), lerp(l.y, this.out.y, u) + Math.sin(u * Math.PI) * 0.78, lerp(l.z, this.out.z, u), c.yaw);
      return;
    }
    this.put(this.out.x, this.out.y + 0.03, this.out.z, way);
    m.play('Land', { fade: 0.06 });
    A.play('land_snow', { gain: 0.8 });
    c.frozen = false;
  }
  /** 0..1: how far a paw has come up over the rim; it lets go again just before the leap. */
  private held(t: number, i: number): number {
    return smooth(AT.up + 0.1 + i * 0.13, AT.up + 0.42 + i * 0.13, t) * smooth(AT.hop, AT.hop - 0.1, t);
  }
  /** Holds the cat at a point; the controller goes on from there. */
  private put(x: number, y: number, z: number, yaw: number): void {
    this.cat.vel.set(0, 0, 0);
    this.cat.place(x, y, z, yaw);
  }
  /** First of all it looks at you, then to both sides, then at you again. */
  private gaze(t: number, dt: number): void {
    const c = this.cat,
      a =
        this.lens +
        0.85 * (smooth(AT.left, AT.left + 0.35, t) - 2 * smooth(AT.right, AT.right + 0.45, t) + smooth(AT.back, AT.back + 0.35, t)),
      p = this.shot.p;
    this.look.set(
      c.pos.x + Math.sin(a) * 2,
      lerp(p.y - 0.12, c.pos.y + 0.75, Math.abs(Math.sin(a - this.lens))),
      c.pos.z + Math.cos(a) * 2,
    );
    c.lookAt = this.look;
    c.model.motion.want.lookRoll = damp(c.model.motion.want.lookRoll, 0.2 * smooth(AT.meow - 0.1, AT.meow + 0.3, t), 6, dt);
  }
  /** The lens comes round to the front of the box and then slowly closer. */
  private film(t: number): void {
    const s = this.shot,
      near = smooth(AT.inside, AT.back, t),
      r = lerp(3.1, 2.35, near);
    s.p.set(B.x + Math.sin(this.lens) * r, G + lerp(1.55, 1.3, near), B.z + Math.cos(this.lens) * r);
    s.at.set(B.x + Math.sin(this.yaw) * 0.25, G + lerp(0.85, 0.98, near), B.z + Math.cos(this.yaw) * 0.25);
    s.fov = lerp(46, 35, near);
    this.filming = true;
    if (t > AT.hop) {
      // after the cat with a turn of the head
      const u = smooth(AT.hop, AT.land + 0.25, t);
      s.at.lerp(this.look.copy(this.cat.pos).setY(this.cat.pos.y + 0.35), u);
      s.fov = lerp(35, 48, u);
    }
    this.rig.show(s);
  }
  /** Up, over once, and down beside the box, where it rocks and lies still; much later it closes the box again. */
  private lid(t: number, dt: number): void {
    const { lid, box } = this.world.gift,
      p = this.rest;
    this.shake = Math.max(0, this.shake - dt * 1.9);
    // the box trembles with whoever is in it
    box.rotation.z = Math.sin(t * 34) * 0.02 * this.shake;
    box.rotation.x = Math.cos(t * 29) * 0.014 * this.shake;
    if (t < AT.land) this.fix(box);
    if (t < 1.6) {
      const u = clamp(t / 1.02),
        go = smooth(0.12, 1, u),
        turn = smooth(0.14, 0.96, u) * TAU,
        rock = t > 1.02 ? Math.sin((t - 1.02) * 21) * 0.07 * Math.exp(-(t - 1.02) * 6.5) : 0;
      lid.position.set(lerp(B.x, p.x, go), lerp(G + BOX.lid, p.y, u * u) + 1.45 * 4 * u * (1 - u) * 0.62, lerp(B.z, p.z, go));
      // it turns over about the axis across its way
      lid.rotation.set(0, BOX.yaw + 0.3 * go, 0);
      lid.rotateOnWorldAxis(this.look.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)), -this.side * turn + rock);
      if (at(t, dt, 1.02)) this.audio.play('land_soft', { at: lid.position, gain: 1.1, rate: 0.9, ref: 3 });
      return;
    }
    const h = this.cat.pos,
      far = Math.hypot(h.x - B.x, h.z - B.z);
    if (t < AT.home && far < 11) return;
    // nobody near: it is simply shut when they come back; otherwise the lid hops on again by itself
    const u = far > 11 ? 1 : clamp((t - AT.home) / 1.1),
      go = smooth(0, 1, u);
    lid.position.set(lerp(p.x, B.x, go), lerp(p.y, G + BOX.lid, go) + 0.9 * 4 * u * (1 - u), lerp(p.z, B.z, go));
    lid.rotation.set(0, BOX.yaw + 0.3 * (1 - go), 0);
    if (u >= 1) this.reset();
  }
  private confetti(n: number, k: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      this.world.fx.emit({
        p: V(B.x, G + BOX.lid, B.z),
        v: V(Math.cos(a) * Math.random() * 1.7 * k, (2 + Math.random() * 2) * k, Math.sin(a) * Math.random() * 1.7 * k),
        life: 1.6 + Math.random(),
        size: [0.06, 0.05],
        color: COLOURS[i % 4],
        alpha: 0.95,
        g: 2.6,
        drag: 1.3,
        kind: i % 2 ? 1 : 2,
      });
    }
  }
}
