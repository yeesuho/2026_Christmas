import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CONFIG } from '../src/config';
import { Save } from '../src/core/Save';
import { glb } from './glb';

/** Answers every question with something harmless: stands in for the graphics card, the sound and the like. */
const dumb = (own: Record<string, unknown> = {}): never =>
  new Proxy(own, { get: (o, k: string) => (k in o ? o[k] : () => undefined) }) as never;
const G = globalThis as Record<string, unknown>,
  pixels = (w: number, h: number): unknown => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
  canvas = (): unknown => ({
    style: {},
    getContext: () =>
      dumb({
        getImageData: (_x: number, _y: number, w: number, h: number) => pixels(w, h),
        createImageData: pixels,
        createRadialGradient: () => ({ addColorStop: () => undefined }),
        createLinearGradient: () => ({ addColorStop: () => undefined }),
      }),
  });
G.self ??= globalThis;
G.window ??= { innerWidth: 1280, innerHeight: 720, addEventListener: () => undefined };
G.document ??= { hidden: false, addEventListener: () => undefined, createElement: canvas };
G.createImageBitmap ??= async () => ({ width: 4, height: 4, close: () => undefined });

/** The whole village with everybody in it and free play, as the visitor walks through it; only pictures and sounds are missing. */
export async function village() {
  const { CatController } = await import('../src/cat/CatController'),
    { CatModel } = await import('../src/cat/CatModel'),
    { unpack } = await import('../src/core/Net'),
    { Play } = await import('../src/gameplay/Play'),
    { World } = await import('../src/world/World');
  const models = new Map<string, Promise<GLTF>>(),
    assets = {
      model: (n: string) => models.get(n) ?? models.set(n, glb(`public/models/${n}.glb`)).get(n),
      texture: async () => Object.assign(new THREE.Texture(), { image: { width: 4, height: 4 } }),
      binary: async (n: string) => {
        const b = readFileSync(`public/textures/${n}`);
        return unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
      },
    } as never,
    gl = dumb({ getRenderTarget: () => null, getClearColor: (c: unknown) => c, getClearAlpha: () => 1, shadowMap: {} }),
    world = new World(assets, gl, CONFIG.quality.low);
  world.rest = async () => undefined;
  await world.build();
  const model = await CatModel.load(assets, 3);
  world.scene.add(model.root);
  const cat = new CatController(model, world),
    heard: string[] = [],
    lines: string[] = [],
    audio = dumb({ musicOn: true, play: (n: string) => void heard.push(n) }),
    /** The keys as they are held right now: x to the right, y ahead. */
    keys = { x: 0, y: 0, run: false },
    input = {
      keys: new Set<string>(),
      poll: () => ({ ...keys, active: keys.x !== 0 || keys.y !== 0 }),
      takeLook: () => ({ x: 0, y: 0 }),
    } as never,
    say = (t: string): void => void lines.push(t),
    ui = dumb({ open: false, line: '', caption: say, hint: say }),
    save = new Save({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }),
    play = new Play(world, cat, input, audio, save, ui);
  play.active = true;
  const run = (sec: number, each?: () => void, dt = 1 / 60): void => {
      for (let i = 0; i < Math.round(sec / dt); i++) {
        play.update(dt);
        world.update(dt, play.rig.cam, cat.pos, 720);
        each?.();
      }
    },
    /** Which way "ahead" is. */
    look = (yaw: number): void => play.rig.turnTo(yaw),
    put = (x: number, z: number, yaw = 0): void => {
      play.settle();
      play.active = true;
      keys.x = keys.y = 0;
      keys.run = false;
      cat.place(x, world.floorAt(x, z) + 0.03, z, yaw);
      look(yaw);
      const lens = play.rig.cam.clone(),
        t = play.rig.target(cat.pos, false);
      lens.position.set(t.x - Math.sin(yaw) * 3, t.y + 0.6, t.z - Math.cos(yaw) * 3);
      play.rig.adopt(lens, t);
    },
    /** Along the walk grid, like a tap on the ground. */
    go = (x: number, z: number, fast = false, most = 30): void => {
      cat.goTo(x, z, fast);
      for (let t = 0; t < most && cat.path.length; t += 0.1) run(0.1);
    };
  return { world, model, cat, play, audio, keys, heard, lines, run, look, put, go };
}
export type Village = Awaited<ReturnType<typeof village>>;
