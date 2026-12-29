/** Dev-only acceptance run: triggers each discovery and star through ordinary player actions only. */
import { CONFIG } from '../config';

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function eggs(T: any, only?: string[]): Promise<Record<string, string>> {
  const app = T.app,
    W = CONFIG.world,
    out: Record<string, string> = {},
    c = app.cat,
    w = app.world;
  T.fast(true);
  const breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  const has = (id: string): boolean => app.save.data.eggs.includes(id);
  const to = (x: number, z: number, y = 0): number => Math.atan2(x - c.pos.x, z - c.pos.z) + y * 0;
  const turn = (x: number, z: number): void => {
    app.play.rig.yaw = to(x, z);
    app.play.rig.face(to(x, z));
  };
  const hold = (s: number, ...k: string[]): void => {
    T.hold(s, ...k);
  };
  const press = (k: string): void => {
    app.input.onKey(k);
  };
  const tests: Record<string, () => void> = {
    '01': () => {
      T.put(0.2, 1.9, Math.PI, 0.02);
      for (const i of [0, 1]) {
        const o = w.oranges[i].position;
        T.run(0.6);
        const r = T.click(o.x, o.y + 0.06, o.z);
        if (r !== 'ok') out['01x'] = r;
        T.run(0.7);
      }
      T.run(2);
      out['01b'] = `crown ${!!app.play.crown}, sill ${w.oranges.map((o: any) => o.visible)}`;
    },
    '02': () => {
      const s = W.snowman;
      T.put(s.x + 2, s.z, 0);
      for (let i = 0; i < 28 && !has('02'); i++) {
        const a = (i / 8) * 6.283;
        c.goTo(s.x + Math.cos(a) * 2, s.z + Math.sin(a) * 2, true);
        T.run(0.75);
      }
      T.go(6, -28);
      T.run(3);
      out['02b'] = `snowman ${w.snowman.position.distanceTo(c.pos).toFixed(1)}m away`;
    },
    '03': () => {
      T.put(-2, -18, 0);
      T.run(0.5);
      for (let i = 0; i < 40; i++) {
        app.input.look.y -= 14;
        T.run(1 / 60);
      }
      for (let i = 0; i < 8; i++) {
        app.input.look.y -= 2;
        T.run(0.8);
      }
      out['03b'] = `sky ${app.play.rig.skyTime.toFixed(1)} sled ${app.play.sledT.toFixed(1)}`;
      T.run(16);
      out['03c'] = `after: ${app.play.sledT}`;
      for (let i = 0; i < 40; i++) {
        app.input.look.y += 14;
        T.run(1 / 60);
      }
    },
    '04': () => {
      const h = w.hiddenCats[0].home;
      T.put(h.x + 3, h.z - 2.4, 0);
      T.go(h.x + 0.9, h.z - 0.7, false);
      T.run(2);
      T.go(h.x + 8, h.z - 10);
      T.run(1.5);
      const p = w.hiddenCats[0].m.root.position;
      out['04b'] = `follower ${p.distanceTo(c.pos).toFixed(1)}m`;
    },
    '05': () => {
      const g = W.bigGift;
      T.put(g.x + 2.6, g.z + 1.6, 0);
      T.go(g.x + 1.0, g.z + 0.9, false);
      T.run(0.3);
      out['05a'] = `near ${app.play.near?.id}`;
      press('KeyE');
      T.run(4);
      out['05b'] = `in box ${Math.hypot(c.pos.x - g.x, c.pos.z - g.z).toFixed(2)}m`;
      T.run(12);
      out['05c'] = `restored ${app.play.gift.t === -1} frozen ${c.frozen}`;
    },
    '06': () => {
      const h = W.church;
      T.put(h.x + 2.9, h.z + 6.6, Math.PI);
      T.go(h.x + 2.9, h.z + 5.7, false);
      T.run(0.3);
      out['06a'] = `near ${app.play.near?.id}`;
      for (let i = 0; i < 3; i++) {
        press('KeyE');
        T.run(1.2);
      }
      T.run(1);
      out['06b'] = `tree power ${w.power.get('tree').value.toFixed(2)}`;
      T.run(14);
      out['06c'] = `after ${w.power.get('tree').value.toFixed(2)}`;
    },
    '07': () => {
      T.put(-5, -14, -0.6);
      app.input.keys.add('KeyR');
      for (let i = 0; i < 14 && !has('07'); i++) T.run(0.6);
      out['07a'] = `ball ${app.play.ballT.toFixed(1)}`;
      T.run(5);
      app.input.keys.clear();
      T.run(1.5);
      out['07b'] = `rolling ${c.rolling} ball ${app.play.ball?.visible}`;
    },
    '08': () => {
      const l = W.lookout;
      T.put(l.x, l.z + 3.4, Math.PI);
      T.go(l.x, l.z, false);
      press('KeyE');
      T.run(1);
      for (let i = 0; i < 30; i++) {
        app.input.look.y -= 10;
        T.run(1 / 60);
      }
      T.run(6);
      out['08a'] = `meteor ${app.play.meteor.toFixed(1)} sled ${app.play.sledT}`;
      T.run(19);
      out['08b'] = `after ${app.play.meteor}`;
      for (let i = 0; i < 30; i++) {
        app.input.look.y += 10;
        T.run(1 / 60);
      }
      press('KeyC');
      T.run(1);
    },
    '09': () => {
      T.put(8, -26, 0.5);
      T.run(0.5);
      out['09a'] = T.click(c.pos.x, c.pos.y + 0.32, c.pos.z);
      T.run(1);
      out['09b'] = `${c.model.playing} eyes ${c.model.eyesClosed}`;
      T.run(5);
      out['09c'] = `after ${c.model.playing} eyes ${c.model.eyesClosed}`;
    },
    '10': () => {
      const h = W.icehole;
      T.put(h.x + 2.6, h.z + 1.4, 0, W.lake.y + 0.03);
      T.go(h.x + 1.3, h.z + 0.7, false);
      T.run(0.3);
      out['10a'] = `near ${app.play.near?.id} ${c.surface}`;
      press('KeyE');
      T.run(0.4);
      out['10b'] = `fish ${w.fish.visible} ${c.model.playing}`;
      T.run(4);
      out['10c'] = `after ${app.play.fishT}`;
    },
    '11': () => {
      T.put(-46, -61, -1.5);
      T.go(-60, -59, false);
      T.run(2);
      out['11a'] = `sun ${app.play.trailK.toFixed(2)}`;
      T.go(-73.4, -56.4, false);
      out['11b'] = `end ${c.pos.x.toFixed(1)}`;
      T.go(-42, -61);
      T.run(4);
      out['11c'] = `leave ${app.play.trailK.toFixed(2)}`;
    },
    '12': () => {
      T.put(-40, -74, 0);
      const e = w.easel.mesh.getWorldPosition(c.pos.clone());
      T.go(e.x + 0.6, e.z + 1.8, false);
      T.run(3);
      out['12a'] = `melt ${app.play.melt.toFixed(2)}`;
    },
    '13': () => {
      T.put(0.5, 4, -1.5, 0.02);
      T.go(-3.0, 4.0, false);
      T.run(11);
      out['13a'] = `${c.model.playing ?? c.model.base} asleep ${c.asleep}`;
      hold(1, 'KeyW');
      T.run(2);
      out['13b'] = `woke ${!c.asleep}`;
    },
    '14': () => {
      const l = W.lake;
      T.put(l.x - 14, l.z + 4, 1.2, l.y + 0.03);
      hold(3.5, 'KeyW', 'ShiftLeft');
      out['14a'] = `${c.model.playing} slip ${c.slipping.toFixed(1)} ${c.surface}`;
      T.run(4);
      out['14b'] = `after ${c.model.playing}`;
    },
    '15': () => {
      const d = w.deer.root.position;
      T.put(d.x + 6.6, d.z + 4.4, 0);
      T.go(d.x + 1.0, d.z + 0.8, false);
      T.run(3);
      out['15a'] = `bow ${w.deer.bow.toFixed(2)} dist ${Math.hypot(d.x - c.pos.x, d.z - c.pos.z).toFixed(2)}`;
      T.run(5);
    },
  };
  for (const id of Object.keys(tests).sort()) {
    const f = tests[id];
    if (only && !only.includes(id)) continue;
    const before = has(id);
    try {
      f();
    } catch (e) {
      out[`${id}!`] = String(e);
    }
    out[id] = has(id) ? (before ? 'already' : 'PASS') : 'FAIL';
    c.wake();
    T.run(0.3);
    await breathe();
  }
  T.fast(false);
  return out;
}
/** Collects every star on foot; walking is via the navigation grid from the previous star. */
export async function stars(T: any, ids?: string[]): Promise<Record<string, string>> {
  const app = T.app,
    c = app.cat,
    out: Record<string, string> = {};
  T.fast(true);
  for (const s of app.world.stars) {
    if (ids && !ids.includes(s.id)) continue;
    const r = T.go(s.p.x, s.p.z, true, 90);
    T.run(0.4);
    if (!app.save.data.stars.includes(s.id)) {
      app.play.rig.yaw = Math.atan2(s.p.x - c.pos.x, s.p.z - c.pos.z);
      app.play.rig.face(app.play.rig.yaw);
      T.keys('KeyW');
      app.input.onKey('Space');
      T.run(0.8);
      T.keys();
      T.run(0.5);
    }
    out[s.id] =
      `${app.save.data.stars.includes(s.id) ? 'PASS' : 'FAIL'} ${r.split(' {')[0]} d=${Math.hypot(s.p.x - c.pos.x, s.p.z - c.pos.z).toFixed(2)}`;
    await new Promise((r2) => setTimeout(r2, 0));
  }
  T.fast(false);
  return out;
}
