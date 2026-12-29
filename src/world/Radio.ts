import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { damp } from '../core/util';
import { patch } from '../core/patch';
import { ensureColor, worldPatch, type Power, type WorldMaterials } from './Materials';

/** Outline of a church window: straight sides up to `y1`, a round arch above. */
function arch(w: number, y0: number, y1: number): THREE.Shape {
  const s = new THREE.Shape(),
    r = w / 2;
  s.moveTo(-r, y0);
  s.lineTo(r, y0);
  s.lineTo(r, y1);
  s.absarc(0, y1, r, 0, Math.PI, false);
  s.lineTo(-r, y0);
  return s;
}

/** Coarse brown cloth in front of the loudspeaker. */
function cloth(): THREE.Material {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d')!;
  for (let i = 0; i < 8; i++)
    for (let k = 0; k < 8; k++) {
      const v = (i + k) % 2 ? 0.78 : 1,
        t = i % 4 === 0 ? 0.72 : 1;
      x.fillStyle = `rgb(${128 * v * t}, ${97 * v * t}, ${58 * v * t})`;
      x.fillRect(i * 4, k * 4, 4, 4);
    }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(64, 64);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({ map: t, roughness: 1, vertexColors: true, envMapIntensity: 0.1 });
  worldPatch(m);
  return m;
}

/**
 * The old wireless beside the armchair, 36 cm tall: a varnished case shaped like a church window, cloth behind wooden tracery,
 * three knobs and a half-moon dial that glows while it plays.
 */
export class Radio {
  readonly group = new THREE.Group();
  /** Where the sound comes from. */
  readonly at: THREE.Vector3;
  on = true;
  private light = 1;
  constructor(
    mats: WorldMaterials,
    private power: Power,
    private dim: (v: number) => void,
    pos: THREE.Vector3,
    yaw: number,
  ) {
    const add = (material: THREE.Material, parts: THREE.BufferGeometry[], shadow = true): void => {
        const flat = parts.map((g) => ensureColor(g.index ? g.toNonIndexed() : g)),
          m = new THREE.Mesh(mergeGeometries(flat), material);
        m.castShadow = shadow;
        m.receiveShadow = true;
        this.group.add(m);
      },
      box = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry =>
        new THREE.BoxGeometry(w, h, d).translate(x, y, z),
      knob = (r: number, x: number, y: number, z: number, h = 0.02): THREE.BufferGeometry =>
        new THREE.CylinderGeometry(r * 0.88, r, h, 20).rotateX(Math.PI / 2).translate(x, y, z),
      F = 0.093; // front of the case
    const grain = mats.texture('beam_c').clone();
    grain.repeat.set(1.6, 1.1);
    const varnish = new THREE.MeshStandardMaterial({
      map: grain,
      color: 0xa8633c,
      roughness: 0.34,
      vertexColors: true,
      envMapIntensity: 0.55,
    });
    worldPatch(varnish);
    add(varnish, [
      new THREE.ExtrudeGeometry(arch(0.32, 0.022, 0.186), {
        depth: 0.166,
        bevelSize: 0.01,
        bevelThickness: 0.01,
        bevelSegments: 3,
        curveSegments: 20,
      }).translate(0, 0, -0.083),
      box(0.372, 0.026, 0.222, 0, 0.013, 0),
      box(0.35, 0.012, 0.204, 0, 0.029, 0),
    ]);
    add(cloth(), [new THREE.ShapeGeometry(arch(0.208, 0.168, 0.204), 20).translate(0, 0, F + 0.0006)], false);
    // tracery: a frame, a mullion and two crossing curves
    const rim = 0.107,
      hoop = (r: number, tube: number, from: number, to: number, x: number, y: number): THREE.BufferGeometry =>
        new THREE.TorusGeometry(r, tube, 6, 24, to - from).rotateZ(from).translate(x, y, F + 0.002);
    add(mats.get('darkwood'), [
      hoop(rim, 0.0065, 0, Math.PI, 0, 0.204),
      box(0.226, 0.011, 0.012, 0, 0.166, F + 0.002),
      box(0.011, 0.04, 0.012, -rim, 0.186, F + 0.002),
      box(0.011, 0.04, 0.012, rim, 0.186, F + 0.002),
      box(0.009, 0.146, 0.009, 0, 0.238, F + 0.002),
      hoop(rim, 0.0045, 0, Math.PI / 3, -rim, 0.204),
      hoop(rim, 0.0045, (Math.PI * 2) / 3, Math.PI, rim, 0.204),
      knob(0.0155, -0.1, 0.066, F + 0.01),
      knob(0.0155, 0.1, 0.066, F + 0.01),
      knob(0.012, 0, 0.056, F + 0.009, 0.018),
    ]);
    add(mats.get('brass'), [
      hoop(0.0545, 0.004, 0, Math.PI, 0, 0.088),
      box(0.117, 0.0065, 0.008, 0, 0.0865, F + 0.002),
      ...[-0.1, 0.1].map((x) => knob(0.0062, x, 0.066, F + 0.0205, 0.002)),
    ]);
    // a crocheted mat under it
    add(mats.get('cream'), [new THREE.CylinderGeometry(0.232, 0.236, 0.005, 40).translate(0, -0.0015, 0)], false);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.053, 28, 0, Math.PI).translate(0, 0.088, F + 0.0012), this.dial());
    this.group.add(glass);
    this.group.position.copy(pos);
    this.group.rotation.y = yaw;
    this.at = new THREE.Vector3(0, 0.2, 0.12).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(pos);
  }
  /** Amber glass with the stations on it, lit from behind. */
  private dial(): THREE.Material {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const x = c.getContext('2d')!;
    x.fillStyle = '#f1c274';
    x.fillRect(0, 0, 256, 256);
    // CircleGeometry maps the full disc to the picture, so the half moon is its upper half
    x.translate(128, 128);
    x.strokeStyle = x.fillStyle = '#4a2408';
    x.textAlign = 'center';
    x.font = 'bold 15px Georgia, serif';
    for (let i = 0; i <= 24; i++) {
      const a = Math.PI + (Math.PI * (i + 1)) / 26,
        big = i % 4 === 0;
      x.lineWidth = big ? 3 : 1.6;
      x.beginPath();
      x.moveTo(Math.cos(a) * 118, Math.sin(a) * 118);
      x.lineTo(Math.cos(a) * (big ? 100 : 108), Math.sin(a) * (big ? 100 : 108));
      x.stroke();
      if (big) x.fillText(String([55, 60, 70, 90, 110, 140, 160][i / 4]), Math.cos(a) * 84, Math.sin(a) * 84 + 5);
    }
    x.lineWidth = 1.5;
    for (const r of [66, 44]) {
      x.beginPath();
      x.arc(0, 0, r, Math.PI, 0);
      x.stroke();
    }
    x.strokeStyle = '#b3140f';
    x.lineWidth = 4;
    x.beginPath();
    x.moveTo(0, 0);
    x.lineTo(Math.cos(-1.16) * 112, Math.sin(-1.16) * 112);
    x.stroke();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    const m = new THREE.MeshBasicMaterial({ map: t });
    patch(m, 'dial', (s) => {
      s.uniforms.uPow = this.power;
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uPow;')
        .replace(
          '#include <opaque_fragment>',
          '{ float d = length(vMapUv - vec2(.5, .5)) * 2.0; outgoingLight *= mix(vec3(.10, .085, .07), vec3(2.3, 1.62, .92) * (1.25 - .55 * d), uPow); }\n#include <opaque_fragment>',
        );
    });
    worldPatch(m);
    return m;
  }
  /** `lit`: it is switched on and there is something to play. The valves need a moment to warm up. */
  update(dt: number, lit: boolean): void {
    const to = lit ? 1 : 0;
    if (this.light === to) return;
    this.light = damp(this.light, to, lit ? 2.6 : 9, dt);
    if (Math.abs(this.light - to) < 0.01) this.light = to;
    this.dim(this.light);
  }
}
