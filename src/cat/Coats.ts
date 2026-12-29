import * as THREE from 'three';

/**
 * How a cat is coloured. There is one painted texture, the ginger hero; the shader reads it as pigments
 * (base fur, stripes, white, pink skin, iris) and every other coat gives those pigments colours of its own.
 */
export type CoatName = 'ginger' | 'silver' | 'snow' | 'blue' | 'ivory';
type RGB = [number, number, number];
interface Coat {
  /** Linear colours of the plain fur, the stripes and the parts that are white on the hero. */
  base: RGB;
  stripe: RGB;
  pale: RGB;
  /** Ears, mask, paws and tail of a pointed cat, and how much of it shows. */
  point: RGB;
  points: number;
  /** Multiplies nose, inner ears and pads. */
  pink: RGB;
  iris: RGB;
  lash: RGB;
  /** Light the coat keeps for itself at night: the blue moon alone would turn every pale cat into snow. */
  fill: RGB;
}
const COATS: Record<Exclude<CoatName, 'ginger'>, Coat> = {
  silver: {
    base: [0.5, 0.55, 0.63],
    stripe: [0.16, 0.19, 0.26],
    pale: [0.93, 0.95, 0.98],
    point: [0, 0, 0],
    points: 0,
    pink: [0.95, 1.0, 1.18],
    iris: [0.5, 0.62, 0.07],
    lash: [0.022, 0.024, 0.032],
    fill: [0.165, 0.15, 0.115],
  },
  snow: {
    base: [0.9, 0.92, 0.95],
    stripe: [0.872, 0.893, 0.928],
    pale: [0.95, 0.96, 0.98],
    point: [0, 0, 0],
    points: 0,
    pink: [1.05, 1.1, 1.3],
    iris: [0.1, 0.42, 0.85],
    lash: [0.06, 0.045, 0.05],
    fill: [0.165, 0.158, 0.12],
  },
  blue: {
    base: [0.21, 0.26, 0.36],
    stripe: [0.199, 0.247, 0.344],
    pale: [0.33, 0.38, 0.48],
    point: [0, 0, 0],
    points: 0,
    pink: [0.5, 0.62, 0.85],
    iris: [0.86, 0.25, 0.03],
    lash: [0.014, 0.017, 0.026],
    fill: [0.21, 0.19, 0.145],
  },
  ivory: {
    base: [0.93, 0.85, 0.74],
    stripe: [0.85, 0.765, 0.67],
    pale: [0.96, 0.9, 0.81],
    point: [0.35, 0.285, 0.345],
    points: 1,
    pink: [0.95, 0.98, 1.22],
    iris: [0.11, 0.32, 0.8],
    lash: [0.05, 0.036, 0.046],
    fill: [0.17, 0.145, 0.095],
  },
};

export const coatUniforms = (): Record<string, THREE.IUniform> => ({
  uCoat: { value: 0 },
  uBase: { value: new THREE.Color() },
  uStripe: { value: new THREE.Color() },
  uPale: { value: new THREE.Color() },
  uPoint: { value: new THREE.Color() },
  uPoints: { value: 0 },
  uPink: { value: new THREE.Color() },
  uIris: { value: new THREE.Color() },
  uLash: { value: new THREE.Color(0.1, 0.034, 0.015) },
});
/** The other coats carry their final colours; only the ginger one is warmed by `uTint`, which the app keeps in step with the light. */
export function applyCoat(u: Record<string, THREE.IUniform>, name: CoatName): void {
  u.uCoat.value = name === 'ginger' ? 0 : 1;
  if (name === 'ginger') {
    u.uLash.value.setRGB(0.1, 0.034, 0.015);
    return;
  }
  const c = COATS[name];
  u.uBase.value.setRGB(...c.base);
  u.uStripe.value.setRGB(...c.stripe);
  u.uPale.value.setRGB(...c.pale);
  u.uPoint.value.setRGB(...c.point);
  u.uPoints.value = c.points;
  u.uPink.value.setRGB(...c.pink);
  u.uIris.value.setRGB(...c.iris);
  u.uLash.value.setRGB(...c.lash);
  u.uTint.value.setRGB(1, 1, 1);
}
export const coatFill = (name: CoatName): RGB => (name === 'ginger' ? [0.15, 0.066, 0.024] : COATS[name].fill);

/** Landmarks measured on the model (tools/blender/cat_measure.py), rest-pose units. */
const EYE = { x: 0.0725, y: 0.458, rx: 0.044, ry: 0.041 };
/** The painted eyes themselves: the face leans a little to the cat's left, so both are measured from `mid`. */
const LID = { mid: 0.0078, x: 0.0733, y: 0.4585, r: 0.0385 };

/** Shared by both shader stages: where the lids and the open mouth are. */
export const LID_GLSL = /* glsl */ `
uniform float uBlink, uYawn;
/* 1 on the lips of a yawn. */
vec2 mouthUv(vec3 p){ return uYawn > .01 && p.z > .50 ? (p.xy - vec2(${LID.mid}, .369)) / vec2(.027 * (.55 + .45 * uYawn), .027 * uYawn) : vec2(9.0); }
vec2 lidUv(vec3 p){ return vec2(abs(p.x - ${LID.mid}) - ${LID.x}, p.y - ${LID.y}) / ${LID.r}; }
/* Heights of the upper and the lower lid at x. They turn about the corners of the eye like real ones: arched while they come down, then sagging into
   the smile-shaped line of the card. On the way the outer corner droops, which is the difference between a sleepy and a cross cat. */
vec2 lidLine(float x){
  float k = smoothstep(0.0, .5, uBlink), arc = sqrt(max(0.0, 1.0 - x * x / mix(1.35, x < 0.0 ? .86 : 1.02, k))), sag = 1.0 - x * x;
  float top = mix(1.14, -.44, uBlink), low = mix(-1.18, -.44, smoothstep(.35, 1.0, uBlink)), droop = uBlink * (1.0 - uBlink) * (.30 + .80 * x);
  return .02 + vec2(top * (top > 0.0 ? arc : sag), low * mix(arc, sag, uBlink)) - droop * vec2(1.0, .55);
}
/* 1 where a lid lies over the eye. */
float lidCover(vec2 e, vec2 line, float soft){
  float open = smoothstep(-soft, soft, line.x - e.y) * smoothstep(-soft, soft, e.y - line.y) * smoothstep(0.0, .08, line.x - line.y);
  return (1.0 - open) * (1.0 - smoothstep(1.12, 1.34, length(e))) * smoothstep(0.0, .06, uBlink);
}`;

export const FACE_GLSL = /* glsl */ `
${LID_GLSL}
uniform float uSnow, uCoat, uPoints; uniform vec3 uTint, uBase, uStripe, uPale, uPoint, uPink, uIris, uLash;
/* How far a lid lies over this spot, and how much of it is bare on the hero (ball, nose): his night light is meant for the coat, not for the eyes. */
float gLid = 0.0, gBare = 0.0;
vec2 eyeUv(vec3 p){ return vec2(abs(p.x) - ${EYE.x}, p.y - ${EYE.y}) / vec2(${EYE.rx}, ${EYE.ry}); }
float eyeMask(vec3 p){ return p.z > .455 ? 1.0 - smoothstep(.98, 1.12, length(eyeUv(p))) : 0.0; }
float noseMask(vec3 p){ return p.z > .55 ? 1.0 - smoothstep(.018, .026, length((p - vec3(0.0, .413, .585)) * vec3(1.0, 1.25, .7))) : 0.0; }
/* How high strands may stand on the face: none on the open ball and in the mouth, short ones close behind the edge of a lid so its line stays clean. Call after face(). */
float furHeight(vec3 p){
  if (p.z < .455) return 2.0; float lip = 2.0 * smoothstep(1.02, 1.7, length(mouthUv(p)));
  vec2 e = lidUv(p); float open = uCoat < .5 ? 2.0 - 2.0 * step(.35, eyeMask(p)) : 2.0 * step(1.03, length(e)), shut = mix(gLid * smoothstep(.08, .42, abs(e.y - lidLine(e.x).x)), 2.0, smoothstep(1.02, 1.3, length(e)));
  return min(lip, mix(open, shut, smoothstep(0.0, .3, uBlink)));
}
/* 0..1: the strands, 205 to the metre, become finer than a pixel. Village cats fade them into a calm coat then, or they would glitter. */
float blur(){ vec2 s = vViewPosition.xy / vViewPosition.z; return uCoat * smoothstep(.35, 1.2, 205.0 * vViewPosition.z * max(length(dFdx(s)), length(dFdy(s)))); }
/* Dark extremities of a pointed cat: ears, mask, paws, tail. */
float points(vec3 p){
  float ears = smoothstep(.575, .63, p.y + .30 * abs(p.x - ${LID.mid})) * smoothstep(.055, .10, abs(p.x - ${LID.mid})) * step(.36, p.z);
  float mask = 1.0 - smoothstep(.045, .145, length((p - vec3(${LID.mid}, .425, .565)) * vec3(.72, .95, .55)));
  float paws = 1.0 - smoothstep(.035, .15, p.y), tail = smoothstep(-.31, -.43, p.z);
  return max(max(ears, mask * .9), max(paws, tail));
}
/* Pigments are told apart by ratios, so painted shading and hair strokes survive the new colour as plain brightness. */
vec3 coat(vec3 c, vec3 p){
  if (uCoat < .5) return c;
  float g = c.g / max(c.r, .02), white = smoothstep(.54, .80, g), dark = 1.0 - smoothstep(.27, .44, g);
  float pink = smoothstep(.55, .85, c.b / max(c.g, .004)) * (1.0 - smoothstep(.56, .74, g));
  if (p.z > .56 && length((p.xy - vec2(.0085, .4175)) * vec2(1.0, 1.25)) < .022) pink = max(pink, 1.0 - smoothstep(.70, .80, g)); // the light on the nose is nearly white
  vec3 fur = mix(mix(uBase, uStripe, dark), uPale, white); if (uPoints > 0.0) fur = mix(fur, uPoint, uPoints * points(p));
  return mix(fur * min(c.r / mix(mix(.86, .515, dark), .97, white), 1.12), c * uPink, pink);
}
/* Amber takes the colour of the coat's eyes, the brown liner turns neutral; white and pupil stay. */
vec3 iris(vec3 c, vec2 e){
  if (uCoat < .5) return c;
  float amber = smoothstep(.60, .85, 1.0 - c.b / max(c.r, .02)) * smoothstep(.012, .05, c.r), liner = smoothstep(.80, .96, length(e)) * (1.0 - smoothstep(.25, .6, c.r));
  return mix(c, mix(uIris * (.06 + c.r * mix(1.25, .85, smoothstep(-.6, .5, e.y))), uLash * (1.0 + 2.0 * c.r), liner), amber);
}
/* Fur of a shut lid, in the pigments found just outside the painted eye: orange all round, white towards the muzzle, blush below. */
vec3 lidFur(vec2 e){ return mix(mix(vec3(.871, .450, .184), vec3(.823, .305, .114), .7 * smoothstep(.2, 1.1, dot(e, vec2(.60, -.80)))), vec3(.973, .823, .694), smoothstep(.62, 1.06, dot(e, vec2(-.832, -.555)))); }
/* A yawn: dark throat, tongue with its furrow, four small fangs and a soft lip. */
vec3 mouth(vec2 q, vec3 c){
  float r = length(q), tongue = 1.0 - smoothstep(.58, .74, length((q + vec2(0.0, .50)) * vec2(1.2, 1.25)));
  vec3 k = mix(vec3(.030, .004, .007), vec3(.30, .060, .065), smoothstep(.30, 1.0, r));
  k = mix(k, mix(vec3(.80, .27, .28), vec3(.50, .12, .14), .7 * smoothstep(.14, .0, abs(q.x))) * smoothstep(.45, -.55, q.y), tongue);
  vec2 u = vec2(abs(q.x) - .46, .86 - q.y) / vec2(.12, .46), d = vec2(abs(q.x) - .38, .90 + q.y) / vec2(.09, .26);
  float fang = max(step(0.0, 1.0 - u.y) * (1.0 - smoothstep(.75, 1.1, abs(u.x) + u.y)), step(0.0, 1.0 - d.y) * (1.0 - smoothstep(.75, 1.1, abs(d.x) + d.y)));
  k = mix(k, vec3(.90, .86, .78), fang); k = mix(k, uLash * 1.4, smoothstep(.80, .97, r) * .85);
  return mix(k, c, smoothstep(.97, 1.06, r));
}
/* The painted eyes stay in the texture; lids of living fur sweep over them. */
vec3 face(vec3 p, vec3 c, out float gloss){
  gloss = 0.0; gLid = 0.0; gBare = 0.0;
  vec2 e = p.z > .455 ? lidUv(p) : vec2(9.0); float R = length(e);
  if (R < 1.5) {
    vec2 line = lidLine(e.x); gLid = lidCover(e, line, .035);
    float eye = 1.0 - smoothstep(.93, 1.0, R), m = uCoat < .5 ? eyeMask(p) : eye;
    vec3 ball = iris(c, e); vec2 h = eyeUv(p);
    float spark = m > 0.0 ? (1.0 - smoothstep(.09, .15, length(h - vec2(.16, .34)))) * .9 + (1.0 - smoothstep(.04, .08, length(h - vec2(-.22, -.30)))) * .5 : 0.0;
    ball = mix(ball, vec3(1.0), spark) * (1.0 - .45 * eye * smoothstep(.06, .3, uBlink) * smoothstep(.45, .0, line.x - e.y));
    // the soft outer edge of the painted liner would show between the strands of a cat with fur right up to the eye
    float plain = max(gLid, uCoat * smoothstep(.99, 1.05, R) * (1.0 - smoothstep(1.2, 1.4, R)));
    c = mix(coat(mix(c, lidFur(e), plain), p), ball, (uCoat < .5 ? 1.0 : eye) * (1.0 - gLid)); gloss = m * (1.0 - gLid); if (uCoat < .5) gBare = eye * (1.0 - gLid);
    float end = mix(1.14, .98, uBlink), w = .115 * smoothstep(.02, .4, uBlink) * sqrt(max(0.0, 1.0 - pow(abs(e.x) / end, 6.0))), d = abs(e.y - line.x) * inversesqrt(1.0 + .7 * e.x * e.x);
    c = mix(c, uLash, (1.0 - smoothstep(w * .5, w * 1.2 + .001, d)) * smoothstep(0.0, .03, w));
  } else c = coat(c, p);
  vec2 q = mouthUv(p); if (q.y < 2.0) c = mouth(q, c);
  float nose = noseMask(p); gloss = max(gloss, nose * .55); if (uCoat < .5) gBare = max(gBare, nose * (1.0 - smoothstep(.55, .75, c.g / max(c.r, .02)))); return c;
}`;

/**
 * The model has a ball in a deep socket, which reads as a coin once it is painted over. For a shut eye every vertex around
 * it also knows its place on a smooth sheet stretched between the rim points: `aLid` holds that normal and the way forward.
 * `rim` is the mesh the sheet is measured on, so skin and fur close to the same surface.
 */
export function addLids(g: THREE.BufferGeometry, rim: THREE.BufferGeometry): void {
  if (g.getAttribute('aLid')) return;
  const uv = (x: number, y: number): [number, number, number] => {
    const s = x > LID.mid ? 1 : -1,
      ex = (Math.abs(x - LID.mid) - LID.x) / LID.r,
      ey = (y - LID.y) / LID.r;
    return [ex * s, ey, s];
  };
  const pts: Record<number, number[][]> = { 1: [], [-1]: [] };
  const P = rim.getAttribute('position'),
    N = rim.getAttribute('normal');
  for (let i = 0; i < P.count; i++) {
    if (P.getZ(i) < 0.42) continue;
    const [ex, ey, s] = uv(P.getX(i), P.getY(i)),
      R = Math.hypot(ex, ey);
    if (R > 1.3 && R < 1.6) pts[s].push([ex, ey, P.getZ(i), N.getX(i), N.getY(i), N.getZ(i)]);
  }
  const p = g.getAttribute('position'),
    n = g.getAttribute('normal'),
    out = new Float32Array(p.count * 4),
    v = new THREE.Vector3(),
    w = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(n, i);
    let push = 0;
    const [ex, ey, s] = uv(p.getX(i), p.getY(i)),
      R = Math.hypot(ex, ey);
    if (p.getZ(i) > 0.42 && R < 1.45) {
      let sum = 0,
        z = 0;
      w.set(0, 0, 0);
      for (const [x, y, pz, nx, ny, nz] of pts[s]) {
        const k = 1 / ((x - ex) ** 2 + (y - ey) ** 2 + 1e-4) ** 2;
        sum += k;
        z += pz * k;
        w.x += nx * k;
        w.y += ny * k;
        w.z += nz * k;
      }
      const dome = Math.max(0, 1 - (R / 1.3) ** 2),
        k = 1 - THREE.MathUtils.smoothstep(R, 1.15, 1.45);
      push = Math.max(0, z / sum + 0.007 * dome - p.getZ(i)) * k;
      w.divideScalar(sum);
      w.x += 0.2 * ex * Math.sqrt(dome);
      w.y += 0.2 * ey * Math.sqrt(dome);
      v.lerp(w.normalize(), k).normalize();
    }
    out.set([v.x, v.y, v.z, push], i * 4);
  }
  g.setAttribute('aLid', new THREE.BufferAttribute(out, 4));
}
