/** Dev-only referee for "nothing passes through anything": walks into things from all sides, or about at random, and measures how deep the cat gets. */
import { CONFIG } from '../config';

/* eslint-disable @typescript-eslint/no-explicit-any */
const NOT_GROUND = 0xfffffffb | 0,
  W = CONFIG.world,
  breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Metres the head, chest or rump is inside something solid (not the ground), with everything where the picture shows it. */
export function deep(app: any): { d: number; part: number; at: string } {
  const c = app.cat,
    P = c.world.physics,
    b = c.body(c.yaw);
  c.world.solids.sync();
  let best = { d: -1, part: -1, at: '' };
  for (let i = 0; i < 3; i++) {
    const q = { x: c.pos.x + b[i].x, y: c.pos.y + b[i].y, z: c.pos.z + b[i].z },
      h = P.world.projectPoint(q, false, undefined, NOT_GROUND, P.collider);
    if (!h) continue;
    const s = Math.hypot(q.x - h.point.x, q.y - h.point.y, q.z - h.point.z),
      d = b[i].r + (h.isInside ? s : -s);
    if (d > best.d) {
      const o = h.collider.translation();
      best = { d, part: i, at: `${o.x.toFixed(1)},${o.y.toFixed(1)},${o.z.toFixed(1)}` };
    }
  }
  return best;
}

const AREAS: Record<string, [number, number, number, number]> = {
  plaza: [-4.5, 19.5, -50, -26],
  train: [0.5, 14.5, -45, -31],
  home: [-4.3, 4.3, 0.4, 7.6],
  porch: [2, 9, 0, 5],
  church: [-1.6, 4.6, -79.2, -68],
  lake: [22, 62, -88, -54],
  forest: [-56, -26, -72, -44],
  cabin: [-53, -38, -91, -74],
  village: [-20, 44, -66, -10],
  lookout: [10, 24, -92, -78],
};
export interface Tally {
  sec: number;
  worst: number;
  /** Frames deeper than 3 cm, the longest run of them in seconds, and where. */
  over: number;
  longest: number;
  where: string[];
  /** Places where the cat pushed for three seconds in changing directions and got nowhere. */
  stuck: string[];
  physics: number;
}
/** Random walk in one part of the village: changing direction, gait, jumps and rolls. */
export async function fuzz(T: any, area: string, sec: number, seed = 1): Promise<Tally> {
  const app = T.app,
    c = app.cat,
    w = app.world,
    [x0, x1, z0, z1] = AREAS[area],
    out: Tally = { sec: 0, worst: 0, over: 0, longest: 0, where: [], stuck: [], physics: 0 };
  let s = seed * 7919;
  const rnd = (): number => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) / 16777216;
  };
  const drop = (): void => {
    for (let i = 0; i < 400; i++) {
      const x = x0 + rnd() * (x1 - x0),
        z = z0 + rnd() * (z1 - z0);
      if (!w.nav.isFree(x, z) || w.solids.distance(x, z) < 1) continue;
      T.put(x, z, rnd() * 6.28, area === 'home' ? 0.05 : area === 'church' && z < -70.6 ? W.church.y + 0.15 : undefined);
      return;
    }
  };
  T.fast(true);
  drop();
  let run = 0,
    since = 0,
    fx = c.pos.x,
    fz = c.pos.z,
    tries = 0,
    t = 0,
    last = performance.now();
  while (out.sec < sec) {
    const r = rnd(),
      keys = [['KeyW'], ['KeyW', 'KeyA'], ['KeyW', 'KeyD'], ['KeyS'], ['KeyA'], ['KeyD'], ['KeyS', 'KeyA'], []][Math.floor(rnd() * 8)];
    if (rnd() < 0.45) keys.push('ShiftLeft');
    if (r < 0.07) keys.push('KeyR');
    T.keys(...keys);
    if (rnd() < 0.2) app.play.rig.yaw = app.play.rig.tYaw = rnd() * 6.28;
    const len = 0.25 + rnd() * 1.5,
      jump = rnd() < 0.3 ? rnd() * len : -1;
    let gone = 0;
    for (let k = 0; k < len; k += 1 / 60) {
      if (jump >= k && jump < k + 1 / 60) app.play.jump();
      app.frame(1 / 60);
      out.sec += 1 / 60;
      const d = deep(app);
      if (!c.frozen && d.d > 0.03) {
        out.over++;
        run += 1 / 60;
        if (run > out.longest) out.longest = run;
        if (d.d > out.worst || out.where.length < 6)
          out.where.push(
            `${d.d.toFixed(3)} ${['head', 'chest', 'rump'][d.part]} in ${d.at} cat ${c.pos.x.toFixed(2)},${c.pos.y.toFixed(2)},${c.pos.z.toFixed(2)} yaw ${c.yaw.toFixed(2)} ${c.model.playing ?? c.model.base} v${c.speed.toFixed(1)} g${c.grounded}`,
          );
      } else run = 0;
      if (!c.frozen) out.worst = Math.max(out.worst, d.d);
      if (performance.now() - last > 25) {
        await breathe();
        last = performance.now();
      }
    }
    gone = Math.hypot(c.pos.x - fx, c.pos.z - fz);
    if (keys.some((k) => /[WASD]$/.test(k))) {
      since += len;
      tries++;
    }
    if (gone > 0.35) {
      since = tries = 0;
      fx = c.pos.x;
      fz = c.pos.z;
    } else if (since > 4 && tries > 5) {
      out.stuck.push(`${c.pos.x.toFixed(2)},${c.pos.y.toFixed(2)},${c.pos.z.toFixed(2)} yaw ${c.yaw.toFixed(2)}`);
      since = tries = 0;
      drop();
      fx = c.pos.x;
      fz = c.pos.z;
    }
    // back into the area when it has left it, and somewhere else now and then
    if ((t += len) > 25 || c.pos.x < x0 - 4 || c.pos.x > x1 + 4 || c.pos.z < z0 - 4 || c.pos.z > z1 + 4) {
      drop();
      t = since = tries = 0;
      fx = c.pos.x;
      fz = c.pos.z;
    }
  }
  T.keys();
  T.fast(false);
  out.where = out.where.sort().reverse().slice(0, 8);
  out.sec = Math.round(out.sec);
  return out;
}

/** Walks (or runs) at something from eight sides and reports the deepest moment, how it ended and whether the legs came to rest. */
export async function bump(T: any, x: number, z: number, run = false, from = 2.2, y?: number): Promise<string[]> {
  const app = T.app,
    c = app.cat,
    out: string[] = [];
  T.fast(true);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2,
      sx = x + Math.sin(a) * from,
      sz = z + Math.cos(a) * from;
    if (!app.world.nav.isFree(sx, sz)) {
      out.push(`${i}: no room to start`);
      continue;
    }
    const yaw = Math.atan2(x - sx, z - sz);
    T.put(sx, sz, yaw, y);
    app.play.rig.yaw = app.play.rig.tYaw = yaw;
    T.keys(...(run ? ['KeyW', 'ShiftLeft'] : ['KeyW']));
    let worst = -1,
      at = '',
      shake = 0,
      still = 0;
    const p = c.pos.clone();
    for (let k = 0; k < 110; k++) {
      app.play.rig.manual = 1; // the view stays, so the direction does
      app.frame(1 / 60);
      const d = deep(app);
      if (d.d > worst) {
        worst = d.d;
        at = d.at;
      }
      if (k > 85) {
        shake = Math.max(shake, c.pos.distanceTo(p));
        still = Math.max(still, c.speed);
      }
      p.copy(c.pos);
    }
    T.keys();
    out.push(
      `${i}: deep ${(worst * 100).toFixed(1)}cm in ${at} | end ${Math.hypot(c.pos.x - x, c.pos.z - z).toFixed(2)}m v${c.speed.toFixed(2)} most ${still.toFixed(2)} step ${(shake * 1000).toFixed(1)}mm y${c.pos.y.toFixed(2)}`,
    );
    await breathe();
  }
  T.fast(false);
  return out;
}
