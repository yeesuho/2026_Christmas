/** Every tunable value of the piece lives here. World units are metres-like; +Y up, the viewer first looks along -Z. */
export const CONFIG = {
  title: '2026 Christmas',
  url: 'https://2026christmas.yeesuho.com/',
  storageKey: '2026-christmas/v1',

  /** Wall label next to the frame. Leave `artist` empty to omit the line. */
  label: { title: '메리 크리스마스', artist: '', year: '2026', note: '올 한 해 감사했습니다. 따뜻한 연말 보내세요.' },

  museum: {
    eye: 1.65,
    card: { width: 1.16, height: 1.16 * (941 / 1672), border: 0.17, y: 1.47, z: -3 },
    /** Share of the screen width the frame takes at the start. */
    frameShare: { landscape: 0.42, portrait: 0.88 },
    maxPitch: (80 * Math.PI) / 180,
    dragSpeed: 1.0,
    damping: 7.5,
    /** The lens opens slightly while you look around, so the hall feels as large as it is. */
    lookAroundFov: 17,
    tapSlop: 9,
    tapMs: 600,
    idleGlowAfter: 14,
    room: { x: 7, back: 10, front: -3, height: 6, doorZ: [3.7, 6.3] as [number, number], nextX: 14 },
    bench: { x: 1.0, z: 5.1 },
    exposure: 0.66,
    visitors: { low: 9, medium: 11, high: 13, ultra: 13 },
  },

  portal: {
    duration: 10,
    /** Uniform scale between the museum card and the window alcove behind it. */
    alignFrom: 0,
    muffleAt: 1,
    freezeAt: 2,
    candleAt: 3,
    snowAt: 4,
    lettersAt: 5,
    passAt: 6,
    revealAt: 7.5,
    settleAt: 9,
  },

  /** Camera that matches references/interior.png (solved from the picture). */
  nook: { eye: [0, 1.92, 3.87] as [number, number, number], pitch: -0.052, hfov: 47, hfovPortrait: 35, catX: -0.44, catZ: 0.6, sillY: 1.1 },

  cat: {
    scale: 1,
    walkSpeed: 1.35,
    trotSpeed: 2.9,
    runSpeed: 5.6,
    accel: 9,
    brake: 11,
    airAccel: 3.2,
    turn: 9.5,
    turnRun: 6.5,
    jump: 5.0,
    gravity: 13.5,
    radius: 0.2,
    iceGrip: 0.085,
    sleepAfter: 30,
    lookAfter: 7,
    furLength: 0.026,
    snowGain: 0.012,
  },

  camera: {
    outdoor: { dist: 3.05, height: 1.42, look: 0.52, fov: 46 },
    indoor: { dist: 2.5, height: 1.05, look: 0.46, fov: 52 },
    portraitDist: 1.32,
    stiffness: 6.6,
    runFov: 5,
    minPitch: -0.62,
    maxPitch: 0.95,
    /** Radius of the lens against walls; less than a cat keeps from them, or its boom would begin inside one. */
    collide: 0.15,
    autoAlign: 0.75,
    /** Through the cat's eyes. `up`/`ahead` start at the head joint, pitch > 0 looks down. */
    eyes: {
      up: 0.1,
      ahead: 0.06,
      fov: 76,
      /** Limits of the width in degrees: portrait opens the lens, very wide screens close it a little. */
      width: [52, 112] as [number, number],
      /** The resting gaze: how far below the horizon the lower edge of the picture lies, in degrees; at a run far enough to see the paws. */
      below: [49.5, 57] as [number, number],
      minPitch: -1.1,
      maxPitch: 0.9,
      near: 0.03,
      collide: 0.09,
      /** Seconds from the back of the cat into its head. */
      glide: 0.5,
      turn: 2.3,
    },
  },

  world: {
    ground: -4.5,
    bounds: { x0: -84, x1: 70, z0: -108, z1: 24 },
    home: { x: 0, z: 0, door: [5.3, 2.3] as [number, number] },
    plaza: { x: 7.5, z: -38, r: 12.5 },
    rail: 5.6,
    church: { x: 1.5, z: -75, y: -2.6, ry: 0 },
    lake: { x: 45, z: -71, rx: 25, rz: 21, y: -5.05 },
    cabin: { x: -46, z: -84, y: -0.6 },
    clearing: { x: -34, z: -56 },
    lookout: { x: 17, z: -86, y: 0.4 },
    trail: { x: -66, z: -58 },
    icehole: { x: 38.5, z: -61 },
    bridge: { x: 24.6, z: -49.7, ry: -0.535 },
    snowman: { x: -5.8, z: -29.8 },
    bigGift: { x: 15.4, z: -30.2 },
  },

  /**
   * What a frame may cost. `stray`: pixels by which the outline of a coarser model may miss the real one; `near`, `far`: metres at
   * which a pine becomes light and at which it becomes a picture; `shade`: metres by which a shadow may miss its thing.
   * `px`: canvas pixels per CSS pixel, for no more than `mega` million of them in all. Of these `hall`, `room` and `open` are really
   * drawn in each place: [at least, at first, at most], see core/Governor.ts. The hall has the small print and costs little.
   */
  quality: {
    low: {
      px: 1.5,
      mega: 0.9,
      hall: [1.35, 1.5, 1.5],
      room: [0.8, 1, 1.4],
      open: [0.72, 0.9, 1.25],
      shadows: 512,
      msaa: 0,
      shells: 5,
      bloom: 4,
      reflect: 0,
      snow: 700,
      trees: 0.55,
      stray: 1.6,
      near: 6,
      far: 20,
      shade: 0.08,
      dof: false,
      spot: false,
      portal: 0.6,
      fps: 60,
    },
    medium: {
      px: 2,
      mega: 1.9,
      hall: [1.7, 2, 2],
      room: [1, 1.5, 1.8],
      open: [0.9, 1.25, 1.6],
      shadows: 1024,
      msaa: 2,
      shells: 9,
      bloom: 5,
      reflect: 0,
      snow: 1300,
      trees: 0.8,
      stray: 1.1,
      near: 10,
      far: 30,
      shade: 0.05,
      dof: false,
      spot: false,
      portal: 0.75,
      fps: 60,
    },
    high: {
      px: 1.5,
      mega: 99,
      hall: [0.9, 1.5, 1.5],
      room: [0.9, 1.5, 1.5],
      open: [0.9, 1.5, 1.5],
      shadows: 2048,
      msaa: 4,
      shells: 14,
      bloom: 6,
      reflect: 512,
      snow: 2200,
      trees: 1,
      stray: 0.7,
      near: 17,
      far: 46,
      shade: 0.03,
      dof: true,
      spot: true,
      portal: 1,
      fps: 60,
    },
    ultra: {
      px: 2,
      mega: 99,
      hall: [1.2, 2, 2],
      room: [1.2, 2, 2],
      open: [1.2, 2, 2],
      shadows: 4096,
      msaa: 4,
      shells: 20,
      bloom: 6,
      reflect: 1024,
      snow: 3200,
      trees: 1,
      stray: 0.45,
      near: 26,
      far: 68,
      shade: 0.02,
      dof: true,
      spot: true,
      portal: 1,
      fps: 60,
    },
  },
} as const;

export type QualityName = keyof typeof CONFIG.quality;
type Level = (typeof CONFIG.quality)[QualityName];
/** One quality level, or a mix of two while the automatic pacing changes levels unseen. */
export type QualitySettings = {
  readonly [K in keyof Level]: Level[K] extends boolean ? boolean : Level[K] extends readonly number[] ? readonly number[] : number;
};
export type StateName =
  | 'BOOT'
  | 'LOADING'
  | 'MUSEUM'
  | 'PORTAL_TRANSITION'
  | 'INTERIOR_REVEAL'
  | 'CAT_AWAKENING'
  | 'FREE_EXPLORATION'
  | 'SECRET_ENDING'
  | 'MUSEUM_RETURN';
