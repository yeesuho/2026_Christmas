import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng, TAU } from '../core/util';

/** Texture coordinates in metres, the grain (u) along the longest side: the way tools/blender/lib.py lays them. */
function grain(g: THREE.BufferGeometry, seed: number): THREE.BufferGeometry {
  g.computeBoundingBox();
  const r = rng(seed),
    ju = r(),
    jv = r(),
    size = g.boundingBox!.getSize(new THREE.Vector3()).toArray(),
    p = g.getAttribute('position'),
    n = g.getAttribute('normal'),
    uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const a = [n.getX(i), n.getY(i), n.getZ(i)].map(Math.abs),
      face = a.indexOf(Math.max(...a)),
      [u, v] = [0, 1, 2].filter((k) => k !== face).sort((x, y) => size[y] - size[x]);
    uv.setXY(i, p.getComponent(i, u) + ju, p.getComponent(i, v) + jv);
  }
  return g;
}
const tint = (g: THREE.BufferGeometry, k: number): THREE.BufferGeometry =>
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(k), 3));

/** A soft heap of snow around the foot of something, a little uneven all round. */
export function mound(r: number, h: number, seed = 1, n = 30): THREE.BufferGeometry {
  const rand = rng(seed),
    ph = [...Array(4)].map(() => rand() * TAU),
    profile = [1.06, 1, 0.9, 0.74, 0.52, 0.28, 0].map(
      (k) => new THREE.Vector2(r * k, h * (k > 1 ? -0.5 : 1 - k * k * (1.35 - 0.35 * k * k))),
    ),
    g = new THREE.LatheGeometry(profile, n),
    p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i)),
      k =
        1 +
        0.05 * Math.sin(2 * a + ph[0]) +
        0.035 * Math.sin(3 * a + ph[1]) +
        0.022 * Math.sin(7 * a + ph[2]) +
        0.012 * Math.sin(12 * a + ph[3]);
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return tint(g, 1);
}

/** The wooden box of the ice fisher: slats on corner posts, iron bands, a rope to carry it. Stands on the ground plane. */
export function crate(
  w: number,
  h: number,
  d: number,
): { plank: THREE.BufferGeometry; iron: THREE.BufferGeometry; straw: THREE.BufferGeometry } {
  let seed = 5;
  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number, k = 1): THREE.BufferGeometry =>
      tint(grain(new THREE.BoxGeometry(sx, sy, sz), seed++), k).translate(x, y, z),
    plank: THREE.BufferGeometry[] = [box(0, h / 2, 0, w - 0.05, h - 0.03, d - 0.05, 0.25)],
    iron: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const y = 0.015 + ((h - 0.03) * (k + 0.5)) / 3,
        t = (h - 0.03) / 3 - 0.008,
        c = 0.86 + 0.14 * ((k * 2 + s + 1) % 3);
      plank.push(box(0, y, s * (d / 2 - 0.012), w, t, 0.018, c), box(s * (w / 2 - 0.012), y, 0, 0.018, t, d - 0.03, c * 0.94));
    }
    for (const z of [-1, 1]) plank.push(box(s * (w / 2 - 0.016), h / 2, z * (d / 2 - 0.016), 0.042, h, 0.042, 0.8));
    iron.push(box(s * w * 0.27, h * 0.52, d / 2, 0.026, h * 0.98, 0.006), box(s * w * 0.27, h * 0.52, -d / 2, 0.026, h * 0.98, 0.006));
  }
  // lid: three boards that stand over a little
  for (let k = -1; k <= 1; k++)
    plank.push(box(0, h + 0.009, (k * (d + 0.03)) / 3, w + 0.03, 0.018, (d + 0.03) / 3 - 0.006, k ? 0.92 : 1.05));
  iron.push(box(0, h * 0.8, d / 2 + 0.004, 0.05, 0.06, 0.012));
  const arc = [...Array(9)].map((_, i) => {
      const a = (i / 8) * Math.PI;
      return new THREE.Vector3(Math.cos(a) * w * 0.3, h + 0.012 + Math.sin(a) * 0.075, 0.02 * Math.sin(a));
    }),
    rope = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc), 14, 0.0085, 6);
  return { plank: mergeGeometries(plank), iron: mergeGeometries(iron), straw: tint(rope, 0.9) };
}

/** A letter box on its post: round top, a door with a rim and a knob, a golden flag, a cap of snow. The door looks to +z. */
export function mailbox(): THREE.Group {
  const g = new THREE.Group(),
    put = (name: string, parts: THREE.BufferGeometry[]): void => {
      const m = new THREE.Mesh(mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p))), new THREE.MeshBasicMaterial({ name }));
      g.add(m); // the real material is found by this name, as with the models
    },
    /** Outline of the box, `by` larger all round. */
    arch = (by: number): THREE.Shape => {
      const s = new THREE.Shape(),
        r = 0.145 + by;
      s.moveTo(-r, -by);
      s.lineTo(r, -by);
      s.lineTo(r, 0.19);
      s.absarc(0, 0.19, r, 0, Math.PI, false);
      s.lineTo(-r, -by);
      return s;
    },
    slab = (by: number, z: number, depth: number, bevel: number): THREE.BufferGeometry =>
      tint(
        new THREE.ExtrudeGeometry(arch(by - bevel), {
          depth: depth - 2 * bevel,
          bevelSize: bevel,
          bevelThickness: bevel,
          bevelSegments: 1,
          curveSegments: 12,
        }),
        1,
      ).translate(0, 1.045, z + bevel),
    wood = (w: number, h: number, d: number, x: number, y: number, z: number, seed: number): THREE.BufferGeometry =>
      tint(grain(new THREE.BoxGeometry(w, h, d), seed), 1).translate(x, y, z),
    cap = tint(new THREE.SphereGeometry(1, 18, 6, 0, TAU, 0, Math.PI * 0.56), 1),
    p = cap.getAttribute('position') as THREE.BufferAttribute;
  // the snow lies on the round of the roof and hangs a little over the door
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * (0.135 + 0.012 * Math.sin(p.getZ(i) * 5)),
      z = p.getZ(i) * (0.245 + 0.014 * Math.sin(p.getX(i) * 6 + 1));
    p.setXYZ(i, x, 1.232 + Math.sqrt(Math.max(0, 0.147 ** 2 - x * x)) + Math.max(-0.012, p.getY(i) * 0.062), z);
  }
  cap.computeVertexNormals();
  put('red', [slab(0, -0.225, 0.45, 0.008), slab(0.011, 0.2, 0.022, 0.006), slab(-0.03, 0.216, 0.014, 0.005)]);
  put('gold', [
    tint(new THREE.SphereGeometry(0.014, 8, 6), 1).translate(0, 1.33, 0.238),
    tint(new THREE.BoxGeometry(0.012, 0.17, 0.02), 1).translate(0.158, 1.27, 0.07),
    tint(new THREE.BoxGeometry(0.01, 0.06, 0.095), 1).translate(0.158, 1.335, 0.033),
    tint(new THREE.CylinderGeometry(0.016, 0.016, 0.018, 10).rotateZ(Math.PI / 2), 1).translate(0.156, 1.195, 0.07),
  ]);
  put('beam', [
    wood(0.09, 1.1, 0.09, 0, 0.48, 0, 3),
    wood(0.26, 0.026, 0.42, 0, 1.03, 0, 4),
    ...[-1, 1].map((s) =>
      tint(grain(new THREE.BoxGeometry(0.045, 0.24, 0.045), 5 + s), 0.9)
        .rotateX(s * 0.72)
        .translate(0, 0.94, s * 0.1),
    ),
  ]);
  put('snow', [cap]);
  return g;
}

/**
 * Moves single corners of a mesh; `fn` changes them in place, in the space of the model. The packed numbers of a model reach no
 * further than its own outline, so the result is written as plain ones.
 */
export function nudge(m: THREE.Mesh, fn: (p: THREE.Vector3) => void): void {
  const a = m.geometry.getAttribute('position'),
    out = new Float32Array(a.count * 3),
    back = new THREE.Matrix4().copy(m.matrixWorld).invert(),
    p = new THREE.Vector3();
  for (let i = 0; i < a.count; i++) {
    fn(p.fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld));
    p.applyMatrix4(back).toArray(out, i * 3);
  }
  m.geometry.setAttribute('position', new THREE.BufferAttribute(out, 3));
}

/** Fairy lights as one piece. */
export const lights = (at: THREE.Vector3[], r: number): THREE.BufferGeometry =>
  mergeGeometries(at.map((p) => new THREE.IcosahedronGeometry(r, 1).translate(p.x, p.y, p.z)));

/** One twig of a garland along +x, light enough for hundreds: every needle is a pyramid of three faces. */
export function sprig(): THREE.Mesh {
  const r = rng(17),
    parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 22; i++) {
    const t = i / 21,
      l = 0.1 * (1 - 0.35 * t) * (0.85 + 0.3 * r());
    parts.push(
      tint(new THREE.ConeGeometry(0.0062, l, 3, 1, true), 0.62 + 0.55 * r())
        .translate(0, l / 2, 0)
        .rotateZ(-Math.PI / 2 + 0.85 * (1 - 0.55 * t))
        .rotateX(i * 2.4)
        .translate(0.15 * t, 0, 0),
    );
  }
  const m = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshBasicMaterial({ name: 'sprigN' }));
  m.name = 'needles';
  return m;
}
/** Places for twigs all round a line as thick as `r`, `per` of them to a metre. */
export function needles(line: THREE.Vector3[], r: number, per: number, s = 1, seed = 1): THREE.Matrix4[] {
  const c = new THREE.CatmullRomCurve3(line),
    rand = rng(seed),
    n = Math.ceil(c.getLength() * per),
    side = new THREE.Vector3(),
    out = new THREE.Vector3(),
    z = new THREE.Vector3();
  return [...Array(n)].map((_, i) => {
    const t = (i + rand()) / n,
      along = c.getTangentAt(t),
      a = i * 2.4 + rand(),
      k = s * (0.8 + 0.45 * rand());
    side.set(0, 0, 1).cross(along).normalize();
    out.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(z.copy(along).cross(side), Math.sin(a));
    const x = along
      .multiplyScalar(i % 2 ? 0.85 : -0.85)
      .addScaledVector(out, 0.5)
      .normalize();
    z.copy(x).cross(out).normalize();
    return new THREE.Matrix4()
      .makeBasis(x, new THREE.Vector3().copy(z).cross(x), z)
      .scale(new THREE.Vector3(k, k, k))
      .setPosition(c.getPointAt(t).addScaledVector(out, r));
  });
}

/** The boarded triangle of a gable, `w` wide and `h` high, in the plane z = 0; the boards lie across. */
export function gable(w: number, h: number): THREE.BufferGeometry {
  const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
  return tint(new THREE.ShapeGeometry(s), 0.5);
}

/** A lamb at rest, looking to +z: a fleece of soft curls, dark face, ears and feet. About 40 cm long. */
export function lamb(seed = 1): THREE.BufferGeometry {
  const r = rng(seed),
    ball = (c: [number, number, number], x: number, y: number, z: number, sx: number, sy = sx, sz = sx, n = 8): THREE.BufferGeometry => {
      const g = new THREE.SphereGeometry(1, n, n - 2),
        k = new Float32Array(g.getAttribute('position').count * 3);
      for (let i = 0; i < k.length; i++) k[i] = c[i % 3];
      return g.setAttribute('color', new THREE.BufferAttribute(k, 3)).scale(sx, sy, sz).translate(x, y, z);
    },
    dark: [number, number, number] = [0.1, 0.07, 0.055],
    wool: [number, number, number] = [0.93, 0.88, 0.8],
    parts = [ball(wool, 0, 0.115, -0.02, 0.1, 0.105, 0.165, 12), ball(wool, 0, 0.23, 0.135, 0.058, 0.055, 0.055, 10)];
  for (let i = 0; i < 46; i++) {
    const y = 1 - (1.55 * (i + 0.5)) / 46,
      a = i * 2.4,
      q = Math.sqrt(1 - y * y),
      l = 0.93 + 0.1 * r();
    parts.push(ball([l, l * 0.95, l * 0.87], Math.cos(a) * q * 0.1, 0.115 + y * 0.105, -0.02 + Math.sin(a) * q * 0.165, 0.031 + 0.01 * r(), undefined, undefined, 6)); // prettier-ignore
  }
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4;
    parts.push(
      ball(wool, Math.cos(a) * 0.036, 0.268 + 0.012 * Math.sin(a * 2), 0.125 + Math.sin(a) * 0.032, 0.024, undefined, undefined, 6),
    );
  }
  parts.push(ball(dark, 0, 0.215, 0.185, 0.036, 0.04, 0.055, 10), ball(wool, 0, 0.13, -0.19, 0.03));
  for (const s of [-1, 1])
    parts.push(
      ball(dark, s * 0.072, 0.232, 0.135, 0.034, 0.012, 0.018).rotateZ(-s * 0.05),
      ball([0.95, 0.9, 0.85], s * 0.024, 0.234, 0.214, 0.0085),
      ball([0.01, 0.01, 0.01], s * 0.026, 0.235, 0.2195, 0.006),
      ball(dark, s * 0.055, 0.016, 0.13, 0.018, 0.016, 0.055),
    );
  return mergeGeometries(parts);
}

/**
 * Makes a fish out of the smooth model (`body`, with the fins on it): a forked tail and a back fin one can see, a dark back, a pale
 * belly, and eyes with pupils, all in the colours of the corners. Looks to +z.
 */
export function trout(body: THREE.Mesh, color: number): THREE.BufferGeometry {
  body.updateWorldMatrix(true, false);
  const m = new THREE.Mesh(body.geometry.clone()),
    p0 = new THREE.Float32BufferAttribute(new Float32Array(body.geometry.getAttribute('position').count * 3), 3);
  // out of the packed numbers of the model, into metres
  for (let i = 0, p = new THREE.Vector3(); i < p0.count; i++)
    p.fromBufferAttribute(body.geometry.getAttribute('position'), i)
      .applyMatrix4(body.matrixWorld)
      .toArray(p0.array, i * 3);
  m.geometry.setAttribute('position', p0);
  const tone = new Float32Array(p0.count * 3),
    base = new THREE.Color(color),
    back = base.clone().multiplyScalar(0.16),
    belly = new THREE.Color(0xf6e6c8),
    c = new THREE.Color(),
    v = new THREE.Vector3();
  for (let i = 0; i < p0.count; i++) {
    v.fromBufferAttribute(p0, i);
    const speck = Math.sin(v.z * 131 + v.x * 40) * Math.sin(v.y * 117 + 2) > 0.55 && v.y > -0.01 ? 0.45 : 1;
    c.copy(base)
      .multiplyScalar(speck)
      .lerp(back, THREE.MathUtils.smoothstep(v.y, 0.02, 0.095));
    c.lerp(belly, 1 - THREE.MathUtils.smoothstep(v.y, -0.075, -0.02));
    if (v.z < -0.25 || v.y > 0.125) c.copy(base).multiplyScalar(0.5);
    if (Math.abs(v.z - 0.125) < 0.009 && v.y < 0.07) c.multiplyScalar(0.45); // the edge of the gills
    c.toArray(tone, i * 3);
  }
  nudge(m, (q) => {
    if (q.z < -0.25) {
      const k = Math.min(1, (-0.25 - q.z) / 0.14),
        off = q.y - 0.02;
      q.y = 0.02 + off * (1 + 0.95 * k);
      q.z -= 0.15 * k * (0.25 + 0.75 * Math.min(1, Math.abs(off) / 0.09));
    } else if (q.y > 0.115 && Math.abs(q.x) < 0.03) {
      q.z -= (q.y - 0.115) * 0.9;
      q.y = 0.115 + (q.y - 0.115) * 2;
    }
  });
  m.geometry.setAttribute('color', new THREE.BufferAttribute(tone, 3));
  const plain = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    const o = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'color'].includes(k)) o.deleteAttribute(k);
    const n = o.getAttribute('normal'),
      flat = new Float32Array(n.count * 3);
    for (let i = 0; i < n.count; i++) flat.set([n.getX(i), n.getY(i), n.getZ(i)], i * 3); // the packed ones do not join with plain ones
    return o.setAttribute('normal', new THREE.BufferAttribute(flat, 3));
  };
  return mergeGeometries([
    plain(m.geometry),
    ...[-1, 1].flatMap((s) => [
      plain(tint(new THREE.SphereGeometry(0.023, 10, 8), 0.95).translate(s * 0.062, 0.032, 0.19)),
      plain(tint(new THREE.SphereGeometry(0.0165, 10, 8), 0.005).translate(s * 0.0715, 0.034, 0.194)),
    ]),
  ]);
}
