/** Dev-only test driver, loaded with ?test. Steps the real app with a fixed clock and real key state. */
import type { App } from '../core/App';

export function attach(app: App): void {
  const w = window as unknown as Record<string, unknown>;
  app.manual = true;
  document.getElementById('veil')!.style.display = 'none';
  const run = (sec: number, dt = 1 / 60): void => {
    for (let i = 0; i < Math.round(sec / dt); i++) app.frame(dt);
  };
  const keys = (...k: string[]): void => {
    app.input.keys.clear();
    k.forEach((x) => app.input.keys.add(x));
    app.input.lastInput = performance.now();
  };
  const T = {
    run,
    keys,
    app,
    /** Skips to exploration without replaying the cinematics. */
    play(): string {
      if (!(app as unknown as { ready: boolean }).ready) return 'not ready';
      if (app.state === 'MUSEUM') app.enter();
      for (let i = 0; i < 1200 && (app.state as string) !== 'FREE_EXPLORATION'; i++) app.frame(1 / 30);
      return app.state;
    },
    put(x: number, z: number, yaw = 0, y?: number): string {
      const c = app.cat;
      c.frozen = false;
      c.stop();
      c.resting = undefined;
      c.asleep = false;
      c.model.eyesClosed = 0;
      c.place(x, y ?? app.world.floorAt(x, z) + 0.05, z, yaw);
      const v = app.play.rig.cam.clone();
      v.position.set(c.pos.x - Math.sin(yaw) * 3.6, c.pos.y + 1.3, c.pos.z - Math.cos(yaw) * 3.6);
      app.play.rig.adopt(v, app.play.rig.target(c.pos, false));
      run(0.3);
      return T.where();
    },
    where(): string {
      const c = app.cat;
      return JSON.stringify({
        s: app.state,
        p: [c.pos.x, c.pos.y, c.pos.z].map((v) => +v.toFixed(2)),
        yaw: +c.yaw.toFixed(2),
        v: +c.speed.toFixed(2),
        g: c.grounded,
        surf: c.surface,
        clip: c.model.playing ?? c.model.base,
        asleep: c.asleep,
        ...app.play.debug,
        eggs: app.save.data.eggs.join(','),
        stars: app.save.data.stars.join(','),
      });
    },
    /** Simulation without drawing, for long routes. */
    fast(on: boolean): void {
      const r = app.renderer as unknown as { render: unknown };
      const p = Object.getPrototypeOf(app.renderer) as { render: unknown };
      r.render = on ? () => {} : p.render;
      const q = app.world as unknown as { renderReflection: unknown };
      q.renderReflection = on ? () => {} : (Object.getPrototypeOf(app.world) as { renderReflection: unknown }).renderReflection;
    },
    /** Clicks the world position (x, y, z) through the real tap handler. */
    click(x: number, y: number, z: number): string {
      const c = app.play.rig.cam,
        v = c.position.clone().set(x, y, z).project(c);
      const e = { x: ((v.x + 1) / 2) * window.innerWidth, y: ((1 - v.y) / 2) * window.innerHeight, touch: false };
      if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return `offscreen ${v.x.toFixed(2)},${v.y.toFixed(2)}`;
      app.input.onTap(e);
      return 'ok';
    },
    /** Walks to a point through the navigation grid, like a tap on the ground. */
    go(x: number, z: number, runFast = true, max = 60): string {
      const ok = app.cat.goTo(x, z, runFast);
      let t = 0;
      while (app.cat.path.length && t < max) {
        app.frame(1 / 60);
        t += 1 / 60;
      }
      return `${ok} ${t.toFixed(1)}s ${T.where()}`;
    },
    /** Draws one more frame and stores the canvas as docs/captures/<name>.jpg. */
    async shot(name: string): Promise<string> {
      app.frame(1 / 60);
      const c = document.getElementById('view') as HTMLCanvasElement;
      const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92));
      const q = await fetch(`/__capture/${name}.jpg`, { method: 'POST', body: b });
      return `${name} ${q.status} ${c.width}x${c.height}`;
    },
    hold(sec: number, ...k: string[]): string {
      keys(...k);
      run(sec);
      keys();
      return T.where();
    },
  };
  w.T = T;
}
