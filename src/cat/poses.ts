import { DEG, face, pose } from './pose';

/** The still pictures all cat motion is made of (see pose.ts for the axes). */
/** Elevation and azimuth of the six tail segments, in degrees. */
export const tail = (...a: number[]): number[] => a.map((v) => v * DEG);

export const STAND = pose({ root: [0, -0.006, 0], tail: tail(26, 0, 34, 0, 40, 0, 36, 0, 24, 0, 8, 0) });
export const SIT = pose({
  root: [0, -0.158, -0.035],
  pelvis: [-0.7],
  spine1: [0.05],
  spine2: [0.1],
  chest: [0.16],
  neck: [0.14],
  head: [0.21],
  f: [-0.012, 0, -0.05],
  h: [0.06, 0, 0.17, 0, 0.32, 0, 0.7, 0.35, 1],
  tail: tail(-38, 14, -46, 44, -24, 82, -2, 118, 1, 146, 2, 168),
  soft: [0.0, 1.03, 1, 0.08],
});
/** Lying with the head up, paws tucked under the chest. */
export const LOAF = pose({
  root: [0, -0.148, -0.01],
  pelvis: [-0.2],
  spine1: [0.08],
  spine2: [0.07],
  chest: [0.03],
  neck: [-0.03],
  head: [0.07],
  f: [0.004, 0, 0.09, 0, -0.06, 0, 0.6, 0.1, -1],
  h: [0.08, 0, 0.14, 0, 0.2, 0, 0.7, 0.6, 1],
  tail: tail(-42, 14, -50, 40, -36, 74, -10, 112, -2, 142, 1, 164),
  soft: [0.022, 1.08, 1.03, 0.16],
});
/** Asleep like the painted cat: body curved to the left, chin on the forepaws, tail around the side. */
export const CURL = face(
  pose({
    root: [-0.02, -0.152, 0.02],
    pelvis: [-0.14, -0.36, 0.16],
    spine1: [0.07, 0.36, -0.02],
    spine2: [0.09, 0.38, -0.03],
    chest: [0.17, 0.36, -0.05],
    neck: [0.54, 0.5, 0],
    reach: [0.012, -0.05, 0.022],
    fL: [0.265, 0, -0.14, 0, 1.0, 0, 0, -0.2, -1],
    fR: [-0.29, 0, 0.19, 0, -0.85, 0, 0.5, 0.1, -1],
    hL: [0.115, 0, 0.07, 0, 0.35, 0, 0.7, 0.5, 1],
    hR: [0.06, 0, 0.1, 0, 0.14, 0, 0.6, 0.6, 1],
    tail: tail(-40, 54, -42, 82, -26, 112, -13, 146, -3, 172, 1, 186),
    soft: [0.03, 1.08, 1.03, 0.32],
  }),
  0.07,
  1.72,
  0.1,
);
/** Low on all four, ready to spring. */
export const CROUCH = pose({
  root: [0, -0.07, -0.015],
  pelvis: [-0.02],
  spine1: [0.02],
  chest: [0.02],
  neck: [-0.04],
  head: [0.04],
  f: [0.004, 0, 0.02],
  h: [0.02, 0, 0.055, 0, 0.1, 0, 0.35, 0, 1],
  tail: tail(-4, 0, -6, 0, 0, 0, 8, 0, 12, 0, 10, 0),
  soft: [0.006, 1.03, 1, 0],
});
/** The long stretch: chest down between the outstretched forelegs, rump and tail up. */
export const BOW = pose({
  root: [0, 0.012, -0.055],
  pelvis: [0.2],
  spine1: [0.06],
  spine2: [0.02],
  chest: [-0.08],
  neck: [-0.22],
  head: [-0.16],
  reach: [0, 0, 0.02],
  ears: [-0.22, -0.22, 0.1],
  f: [0.006, 0, 0.17, 0, 0.06, 0, 0.7, -0.1, -1],
  h: [0.004, 0, -0.015],
  tail: tail(58, 0, 74, 0, 82, 0, 74, 0, 50, 0, 20, 0),
});
/** Leaning forward out of the bow, one hind leg drawn out behind. */
export const LEAN = pose({
  root: [0, 0.0, 0.075],
  pelvis: [-0.05, 0.03, 0.03],
  spine1: [-0.05],
  spine2: [-0.06],
  chest: [-0.06],
  neck: [-0.14],
  head: [-0.02],
  reach: [0, 0.01, 0.02],
  ears: [-0.1, -0.1, 0.05],
  f: [0.0, 0, 0.085],
  hL: [0, 0, -0.15, 0.75],
  hR: [0, 0, 0.02],
  tail: tail(30, 6, 30, 8, 28, 10, 24, 10, 20, 8, 18, 6),
});

/** Push-off: hind legs long, chest high. */
export const REACH = pose({
  root: [0, 0, 0],
  pelvis: [-0.34],
  spine1: [-0.02],
  spine2: [-0.02],
  chest: [0.02],
  neck: [0.12],
  head: [0.2],
  ears: [-0.2, -0.2, 0.08],
  f: [0, 0.11, 0.12, 0.5],
  h: [0, 0, -0.14, 0.8],
  tail: tail(-6, 0, -2, 0, 4, 0, 10, 0, 14, 0, 16, 0),
});
/** Top of a leap. */
export const TUCK = pose({
  pelvis: [0.02],
  spine1: [0.1],
  spine2: [0.1],
  chest: [0.0],
  neck: [-0.08],
  head: [-0.12],
  ears: [-0.12, -0.12, 0.05],
  f: [0.004, 0.09, 0.06, 0.9],
  h: [0.01, 0.055, 0.06, 0.55],
  tail: tail(14, 0, 24, 0, 30, 0, 28, 0, 20, 0, 12, 0),
});
/** Forelegs take the ground first. */
export const FORE = pose(
  {
    root: [0, -0.045, 0.02],
    pelvis: [0.2],
    spine1: [0.04],
    chest: [-0.1],
    neck: [-0.02],
    head: [-0.02],
    ears: [-0.2, -0.2],
    f: [0.016, 0, 0.05],
    h: [0.014, 0, 0.03],
    tail: tail(40, 0, 48, 0, 50, 0, 44, 0, 34, 0, 22, 0),
  },
  STAND,
);
