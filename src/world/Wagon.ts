import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { partsOf } from '../core/parts';
import { inject, patch } from '../core/patch';
import { TAU } from '../core/util';
import { worldPatch } from './Materials';

/** The tread runs on the rails, which lie 32 cm to either side of the middle and 4.5 cm above the foot of a car. */
export const WHEEL = { r: 0.185, x: 0.33, y: 0.23, z: 0.45 };
/** Height of the boards the load stands on. */
export const LOAD_Y = 0.852;

type Finish = [color: number, metal: number, rough: number];
const GREEN: Finish = [0x1c5b35, 0, 0.4],
  RED: Finish = [0xa3151c, 0, 0.4],
  SPOKE: Finish = [0xb01a1d, 0, 0.42],
  IRON: Finish = [0x2c2d34, 0.55, 0.5],
  STEEL: Finish = [0x74767d, 0.9, 0.36],
  BRASS: Finish = [0xd3a04c, 0.85, 0.3],
  BOARD: Finish = [0x8a5630, 0, 0.78];

/** Both rails of the round track: foot, web and a head that the wheels keep bright. Drawn in iron, so the head is a multiple of its colour. */
export function rails(radius: number): THREE.BufferGeometry {
  const profile: [out: number, up: number, bright: number][] = [
    [0.043, -0.041, 0.8],
    [0.043, -0.032, 0.9],
    [0.012, -0.022, 0.8],
    [0.01, 0.004, 0.7],
    [0.022, 0.012, 1],
    [0.0225, 0.026, 6],
    [0.016, 0.032, 20],
    [-0.016, 0.032, 20],
    [-0.0225, 0.026, 6],
    [-0.022, 0.012, 1],
    [-0.01, 0.004, 0.7],
    [-0.012, -0.022, 0.8],
    [-0.043, -0.032, 0.9],
    [-0.043, -0.041, 0.8],
  ];
  return mergeGeometries(
    [-0.32, 0.32].map((o) => {
      const g = new THREE.LatheGeometry(
          profile.map(([out, up]) => new THREE.Vector2(radius + o + out, up)),
          112,
        ),
        n = g.getAttribute('position').count,
        c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.fill(profile[i % profile.length][2], i * 3, i * 3 + 3);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      return g;
    }),
  );
}

/** Lacquer, brass and iron in one material: colour and finish come with the vertices, and what belongs to a wheel rolls. */
export function wagonMaterial(roll: { value: number }): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, vertexColors: true, envMapIntensity: 0.8 });
  patch(m, 'wagon', (s) => {
    s.uniforms.uRoll = roll;
    s.vertexShader = inject(
      s.vertexShader,
      '#include <common>',
      '#include <common>\nattribute vec2 finish; attribute vec3 axle; uniform float uRoll; varying vec2 vFinish; vec3 rolled(vec3 v){ float c = cos(uRoll * axle.z), n = sin(uRoll * axle.z); return vec3(v.x, v.y * c - v.z * n, v.y * n + v.z * c); }',
    );
    s.vertexShader = inject(
      s.vertexShader,
      '#include <beginnormal_vertex>',
      '#include <beginnormal_vertex>\nobjectNormal = rolled(objectNormal);',
    );
    s.vertexShader = inject(
      s.vertexShader,
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvFinish = finish; { vec3 o = vec3(0.0, axle.xy); transformed = rolled(transformed - o) + o; }',
    );
    s.fragmentShader = inject(s.fragmentShader, '#include <common>', '#include <common>\nvarying vec2 vFinish;');
    s.fragmentShader = inject(s.fragmentShader, '#include <roughnessmap_fragment>', 'float roughnessFactor = vFinish.y;');
    s.fragmentShader = inject(s.fragmentShader, '#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.x;');
  });
  worldPatch(m);
  return m;
}

/** Turns of a wheel of the cars after which every wheel of the train stands as it did before; the angle starts anew there. */
export const ROUND = 40;
/**
 * The wheels of the engine are loose pieces of its model: pairs on an axle along z that stand on the ground. Finds them and lets
 * them roll with those of the cars, each as fast as its size asks for. Returns how many axles there are.
 */
export function rollEngine(mesh: THREE.Mesh, material: THREE.Material, roll: { value: number }): number {
  const g = mesh.geometry,
    ix = g.index!,
    axle = new Float32Array(g.getAttribute('position').count * 3),
    back = new THREE.Matrix4().copy(mesh.matrixWorld).invert(),
    middle = new THREE.Vector3(),
    size = new THREE.Vector3();
  let n = 0;
  for (const { box, tris } of partsOf(g, mesh.matrixWorld)) {
    box.getSize(size);
    if (tris.length < 200 || box.min.y > 0.03 || size.z < 0.2 || Math.abs(size.x / size.y - 1) > 0.15 || size.y > 0.6) continue;
    n++;
    box.getCenter(middle).applyMatrix4(back);
    const speed = Math.round((WHEEL.r / (size.y / 2)) * ROUND) / ROUND;
    for (const t of tris) for (let k = 0; k < 3; k++) axle.set([middle.x, middle.y, speed], ix.getX(t + k) * 3);
  }
  g.setAttribute('axle', new THREE.BufferAttribute(axle, 3));
  patch(material, 'engine', (s) => {
    s.uniforms.uRoll = roll;
    s.vertexShader = inject(
      s.vertexShader,
      '#include <common>',
      '#include <common>\nattribute vec3 axle; uniform float uRoll; vec2 rolled(vec2 v){ float c = cos(uRoll * axle.z), n = sin(uRoll * axle.z); return vec2(v.x * c - v.y * n, v.x * n + v.y * c); }',
    );
    s.vertexShader = inject(
      s.vertexShader,
      '#include <beginnormal_vertex>',
      '#include <beginnormal_vertex>\nobjectNormal.xy = rolled(objectNormal.xy);',
    );
    s.vertexShader = inject(
      s.vertexShader,
      '#include <begin_vertex>',
      '#include <begin_vertex>\ntransformed.xy = rolled(transformed.xy - axle.xy) + axle.xy;',
    );
  });
  return n;
}

/**
 * One car of the toy train round the tree, all of it a single mesh: a panelled tub with gold lining, a brass rail, sprung axles
 * with spoked wheels, buffers and a chain to the next car. `fine` rounds the edges and the wheels for the larger devices.
 */
export function wagon(paint: 'green' | 'red', fine: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [],
    add = (g: THREE.BufferGeometry, [color, metal, rough]: Finish, shade = 1, axle?: [number, number]): void => {
      const n = g.getAttribute('position').count,
        p = g.index ? g : g.setIndex(Array.from({ length: n }, (_, i) => i)),
        c = new THREE.Color(color).multiplyScalar(shade),
        col = new Float32Array(n * 3),
        fin = new Float32Array(n * 2),
        ax = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        col.set([c.r, c.g, c.b], i * 3);
        fin.set([metal, rough], i * 2);
        if (axle) ax.set([axle[0], axle[1], 1], i * 3);
      }
      p.deleteAttribute('uv');
      p.setAttribute('color', new THREE.BufferAttribute(col, 3));
      p.setAttribute('finish', new THREE.BufferAttribute(fin, 2));
      p.setAttribute('axle', new THREE.BufferAttribute(ax, 3));
      parts.push(p);
    },
    box = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry =>
      new THREE.BoxGeometry(w, h, d).translate(x, y, z),
    round = (w: number, h: number, d: number, x: number, y: number, z: number, r = 0.012): THREE.BufferGeometry =>
      fine ? new RoundedBoxGeometry(w, h, d, 1, r).translate(x, y, z) : box(w, h, d, x, y, z),
    rod = (a: [number, number, number], b: [number, number, number], r: number, n = 6): THREE.BufferGeometry => {
      const from = new THREE.Vector3(...a),
        way = new THREE.Vector3(...b).sub(from);
      return new THREE.CylinderGeometry(r, r, way.length(), n)
        .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.clone().normalize()))
        .translate(from.x + way.x / 2, from.y + way.y / 2, from.z + way.z / 2);
    },
    /** Turned on a lathe around the x axis: [radius, distance from the middle of the wheel outwards]. */
    turned = (profile: [number, number][], n: number, side: number): THREE.BufferGeometry => {
      const p = profile.map(([r, u]) => new THREE.Vector2(r, u * side));
      return new THREE.LatheGeometry(side > 0 ? p : p.reverse(), n).rotateZ(-Math.PI / 2);
    },
    coat = paint === 'green' ? GREEN : RED,
    sides = [-1, 1];

  // tub: recessed panels between rails and posts, gold lining, a star in the middle
  add(box(0.8, 0.385, 1.4, 0, 0.6175, 0), coat, 0.86);
  add(round(0.86, 0.07, 1.46, 0, 0.452, 0), coat);
  for (const s of sides) {
    add(round(0.05, 0.055, 1.46, s * 0.405, 0.825, 0), coat);
    add(round(0.86, 0.055, 0.05, 0, 0.825, s * 0.705), coat);
  }
  for (const x of sides) {
    for (const z of sides) add(round(0.06, 0.34, 0.06, x * 0.402, 0.64, z * 0.7), coat);
    for (const z of sides) add(box(0.022, 0.33, 0.045, x * 0.408, 0.64, z * 0.235), coat);
    for (const [z, w] of [
      [-0.465, 0.36],
      [0, 0.36],
      [0.465, 0.36],
    ]) {
      const at = x * 0.4015;
      for (const s of sides) {
        add(box(0.005, 0.007, w, at, 0.638 + s * 0.118, z), BRASS);
        add(box(0.005, 0.243, 0.007, at, 0.638, z + (s * w) / 2), BRASS);
      }
    }
    const star = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + (i / 10) * TAU,
        r = i % 2 ? 0.032 : 0.074;
      star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
    }
    add(
      new THREE.ExtrudeGeometry(star, { depth: 0.004, bevelSize: 0.004, bevelThickness: 0.005, bevelSegments: 1 })
        .rotateY((x * Math.PI) / 2)
        .translate(x * 0.401, 0.635, 0),
      BRASS,
    );
  }
  for (const z of sides) {
    for (const s of sides) {
      add(box(0.62, 0.007, 0.005, 0, 0.638 + s * 0.118, z * 0.7015), BRASS);
      add(box(0.007, 0.243, 0.005, s * 0.31, 0.638, z * 0.7015), BRASS);
    }
    add(round(0.92, 0.046, 0.05, 0, 0.876, z * 0.724, 0.016), BRASS);
    add(round(0.05, 0.046, 1.48, z * 0.435, 0.876, 0, 0.016), BRASS);
  }
  for (let i = 0; i < 5; i++) add(box(0.152, 0.02, 1.4, (i - 2) * 0.158, LOAD_Y - 0.01, 0), BOARD, i % 2 ? 0.8 : 1);

  // underframe: running board with rivets, sole bars, truss rods, springs over every axle
  add(round(0.84, 0.026, 1.47, 0, 0.404, 0, 0.008), IRON);
  if (fine)
    for (const x of sides)
      for (let i = 0; i < 9; i++) add(new THREE.SphereGeometry(0.0085, 6, 4).translate(x * 0.418, 0.404, (i - 4) * 0.17), BRASS);
  for (const x of sides) {
    const X = x * 0.235;
    add(box(0.05, 0.085, 1.42, X, 0.35, 0), IRON, 0.8);
    add(rod([X, 0.31, -0.33], [X, 0.215, -0.13], 0.009), IRON);
    add(rod([X, 0.215, -0.13], [X, 0.215, 0.13], 0.009), IRON);
    add(rod([X, 0.215, 0.13], [X, 0.31, 0.33], 0.009), IRON);
    for (const z of sides) {
      add(rod([X, 0.215, z * 0.13], [X, 0.32, z * 0.13], 0.011), IRON);
      for (let k = 0; k < 3; k++) add(box(0.05, 0.011, 0.24 - k * 0.07, X, 0.302 - k * 0.0125, z * WHEEL.z), IRON, 1.1 + k * 0.15);
      add(round(0.062, 0.07, 0.075, X, WHEEL.y + 0.008, z * WHEEL.z), IRON);
    }
  }

  // wheels: iron tyre with its flange inside, red felloe and spokes, brass cap on the hub
  const seg = fine ? 32 : 16,
    spokes = 8,
    tyre: [number, number][] = fine
      ? [[0.17, -0.034], [0.194, -0.034], [0.198, -0.03], [0.196, -0.025], [WHEEL.r, -0.02], [WHEEL.r, 0.017], [0.182, 0.021], [0.17, 0.021], [0.17, -0.034]] // prettier-ignore
      : [[0.194, -0.034], [WHEEL.r, -0.02], [WHEEL.r, 0.021], [0.17, 0.021]], // prettier-ignore
    felloe: [number, number][] = fine
      ? [[0.136, -0.018], [0.1705, -0.024], [0.1705, 0.017], [0.166, 0.0195], [0.143, 0.0195], [0.136, 0.013], [0.136, -0.018]] // prettier-ignore
      : [[0.1705, 0.0195], [0.138, 0.0195], [0.138, -0.018], [0.1705, -0.024]]; // prettier-ignore
  for (const z of sides) {
    const axle: [number, number] = [WHEEL.y, z * WHEEL.z];
    add(rod([-WHEEL.x, axle[0], axle[1]], [WHEEL.x, axle[0], axle[1]], 0.017), IRON, 1, axle);
    for (const x of sides) {
      const put = (g: THREE.BufferGeometry, f: Finish, shade = 1): void => add(g.translate(x * WHEEL.x, axle[0], axle[1]), f, shade, axle);
      put(turned(tyre, seg, x), STEEL);
      put(turned(felloe, seg, x), SPOKE);
      put(
        turned(
          [
            [0.03, -0.034],
            [0.045, -0.024],
            [0.044, 0.02],
            [0.036, 0.03],
            [0.02, 0.034],
          ],
          fine ? 16 : 8,
          x,
        ),
        SPOKE,
        0.9,
      );
      put(turned([[0.024, 0.03], [0.023, 0.038], [0.014, 0.044], [0, 0.046]], fine ? 14 : 6, x), BRASS); // prettier-ignore
      for (let i = 0; i < spokes; i++)
        put(
          new THREE.CylinderGeometry(0.0085, 0.0125, 0.1, fine ? 7 : 3, 1, true)
            .scale(0.8, 1, 1.15)
            .translate(0, 0.087, 0)
            .rotateX((i / spokes) * TAU),
          SPOKE,
        );
    }
  }

  // both ends: buffer beam, two buffers, and half of the chain that meets the one of the next car
  for (const z of sides) {
    add(round(0.78, 0.095, 0.04, 0, 0.352, z * 0.728, 0.01), RED);
    for (const x of sides) {
      const X = x * 0.25;
      if (fine) add(new THREE.CylinderGeometry(0.03, 0.036, 0.022, 12).rotateX((z * Math.PI) / 2).translate(X, 0.352, z * 0.758), IRON);
      add(rod([X, 0.352, z * 0.74], [X, 0.352, z * 0.806], 0.015, fine ? 8 : 5), STEEL);
      add(
        new THREE.CylinderGeometry(0.05, 0.053, 0.012, fine ? 20 : 10).rotateX((z * Math.PI) / 2).translate(X, 0.352, z * 0.811),
        IRON,
        1.25,
      );
    }
    add(box(0.05, 0.05, 0.014, 0, 0.34, z * 0.752), BRASS);
    for (let k = 0; k < 3; k++)
      add(
        new THREE.TorusGeometry(0.0205, 0.0068, fine ? 6 : 3, fine ? 12 : 6)
          .scale(1.25, 0.8, 1)
          .rotateY(Math.PI / 2)
          .rotateZ(k % 2 ? Math.PI / 2 : 0)
          .translate(0, 0.33 - [0, 0.012, 0.018][k], z * (0.772 + k * 0.034)),
        STEEL,
        0.8,
      );
  }
  const g = mergeGeometries(parts);
  g.computeBoundingSphere();
  return g;
}
