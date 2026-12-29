/**
 * Plays the production build in WebKit, the engine of every browser on an iPhone, at the size of a phone, and checks what tends to
 * break there. Once:
 *   npm i --no-save playwright-core; npx playwright-core install webkit
 * then
 *   npm run build; node tools/dev/webkit.mjs [build folder] [--shots docs/.tmp/tmp-webkit] [--quality low|medium] [--kakao 1] [--play 8]
 *   --pw <folder>   use the playwright-core installed there (or set PLAYWRIGHT_CORE)
 * What it does: hall, tap on the card, portal, waking up, two thumbs at once, a finger the phone takes away, turning the phone while
 * walking, a visit to another app, losing the graphics. Every check prints "ok" or "BAD"; the exit code is the number of bad ones.
 * What it cannot tell: how fast an iPhone is (the frame rate here says nothing), how it sounds (there is no AudioContext), and what
 * the system does with gestures at the edge of the screen.
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const opt = {},
  pos = [];
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) opt[a.slice(2)] = process.argv[++i];
  else pos.push(a);
}
const ROOT = resolve(pos[0] ?? 'dist'),
  shots = opt.shots,
  home = opt.pw ?? process.env.PLAYWRIGHT_CORE;
if (!existsSync(join(ROOT, 'index.html'))) throw new Error('run "npm run build" first');
if (shots) mkdirSync(dirname(resolve(shots)), { recursive: true });
const { webkit, devices } = await import(
  home ? pathToFileURL(join(resolve(home), 'node_modules/playwright-core/index.mjs')).href : 'playwright-core'
);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
};
const server = createServer((q, r) => {
  let p = resolve(ROOT, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (p !== ROOT && !p.startsWith(ROOT + sep)) return r.writeHead(403).end();
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!existsSync(p)) return r.writeHead(404).end();
  const body = readFileSync(p);
  r.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream', 'content-length': body.length }).end(body);
});
await new Promise((d) => server.listen(0, '127.0.0.1', d));

const browser = await webkit.launch({ headless: true }),
  phone = devices['iPhone 14'],
  ctx = await browser.newContext({
    ...phone,
    locale: 'ko-KR',
    ...(opt.kakao ? { userAgent: `${phone.userAgent.replace(/ Version.*/, '')} Mobile/15E148 KAKAOTALK/25.10.1 (INAPP)` } : {}),
  }),
  page = await ctx.newPage(),
  size = phone.viewport;
let bad = 0,
  n = 0;
const errors = [],
  check = (what, ok, more = '') => {
    if (!ok) bad++;
    console.log(`${ok ? 'ok ' : 'BAD'} ${what}${more === '' ? '' : `  (${typeof more === 'string' ? more : JSON.stringify(more)})`}`);
  },
  shot = async (name) =>
    shots && page.screenshot({ path: `${shots}-${String(n++).padStart(2, '0')}-${name}.jpg`, type: 'jpeg', quality: 85 }),
  wait = (ms) => page.waitForTimeout(ms),
  marks = () => page.evaluate(() => Object.fromEntries(performance.getEntriesByType('mark').map((m) => [m.name, Math.round(m.startTime)]))),
  until = async (name, sec) => {
    for (let i = 0; i < sec * 5; i++) {
      const m = await marks().catch(() => ({}));
      if (m[name] !== undefined) return m[name];
      await wait(200);
    }
    throw new Error(`"${name}" was not reached in ${sec} s: ${JSON.stringify(await marks())}`);
  },
  /** The state of the piece; ?debug puts it on the window. */
  app = () =>
    page.evaluate(() => {
      const a = window.__app,
        c = a.play?.rig.cam;
      return {
        state: a.state,
        quality: a.quality,
        ratio: +(a.renderer.pixelRatio * a.renderer.dynamicScale).toFixed(2),
        canvas: [a.canvas.width, a.canvas.height],
        calls: a.renderer.gl.info.render.calls,
        triangles: a.renderer.gl.info.render.triangles,
        fov: c?.fov,
        at: c?.position.toArray().map((v) => +v.toFixed(2)),
        cat: a.cat?.pos.toArray().map((v) => +v.toFixed(2)),
        stick: document.querySelector('.stick')?.classList.contains('on'),
        time: +a.time.toFixed(2),
        textures: a.renderer.gl.info.memory.textures,
      };
    }),
  /** Fingers as the page sees them. Playwright has no driver for more than one. */
  finger = (type, id, x, y) =>
    page.evaluate(
      ([type, id, x, y]) =>
        (type === 'pointerdown' ? document.getElementById('view') : window).dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: 'touch',
            isPrimary: id === 11,
            clientX: x,
            clientY: y,
            bubbles: true,
            cancelable: true,
          }),
        ),
      [type, id, x, y],
    ),
  far = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
page.on('console', (m) => {
  if (['error', 'warning'].includes(m.type())) console.log(`[${m.type()}] ${m.text().slice(0, 300)}`);
});
page.on('pageerror', (e) => {
  errors.push(String(e));
  console.log(`[pageerror] ${String(e).slice(0, 400)}`);
});
if (opt.quality)
  await page.addInitScript((q) => {
    const k = '2026-christmas/v1',
      d = JSON.parse(localStorage.getItem(k) ?? '{"v":1}');
    localStorage.setItem(k, JSON.stringify({ ...d, quality: q }));
  }, opt.quality);

try {
  await page.goto(`http://localhost:${server.address().port}/?debug`);
  console.log(
    `WebKit ${browser.version()}`,
    JSON.stringify(
      await page.evaluate(() => {
        const g = document.createElement('canvas').getContext('webgl2'),
          x = document.createElement('canvas').getContext('2d');
        return {
          webgl2: !!g,
          halfFloatTargets: !!g?.getExtension('EXT_color_buffer_half_float') || !!g?.getExtension('EXT_color_buffer_float'),
          canvasFilter: 'filter' in x,
          imageBitmap: typeof createImageBitmap,
          audio: typeof AudioContext,
          vibrate: 'vibrate' in navigator,
          dvh: CSS.supports('height', '100dvh'),
          size: [innerWidth, innerHeight, devicePixelRatio],
        };
      }),
    ),
  );

  console.log('open after', await until('xmas:open', 120), 'ms');
  await wait(1500);
  await shot('hall');
  const hall = await app();
  check('the hall is drawn at about two pixels per CSS pixel', hall.quality === 'low' ? hall.ratio >= 1.1 : hall.ratio >= 1.3, hall);
  await page.touchscreen.tap(size.width / 2, size.height * 0.42);
  await until('xmas:PORTAL_TRANSITION', 20);
  await wait(5600);
  await shot('portal');
  await until('xmas:CAT_AWAKENING', 40);
  await wait(3000);
  await shot('wake');
  await until('xmas:FREE_EXPLORATION', 40);
  await wait(600);
  await shot('home');
  const inside = await app();
  check('the cat is mine, the picture is whole', inside.state === 'FREE_EXPLORATION' && Number.isFinite(inside.fov), inside);

  // left thumb walks, right thumb looks round, both at once
  const L = [size.width * 0.2, size.height * 0.78],
    R = [size.width * 0.75, size.height * 0.4];
  await finger('pointerdown', 11, ...L);
  await finger('pointermove', 11, L[0] + 30, L[1] - 40);
  await finger('pointerdown', 12, ...R);
  const yaw = await page.evaluate(() => window.__app.play.rig.yaw);
  for (let i = 1; i <= 12; i++) {
    await finger('pointermove', 12, R[0] - i * 9, R[1]);
    await finger('pointermove', 11, L[0] + 34, L[1] - 40 - (i % 3));
    await wait(60);
  }
  const both = await app();
  check('two thumbs: the cat walks', both.stick && far(both.cat, inside.cat) > 0.2, [inside.cat, both.cat]);
  check('two thumbs: the view turns', Math.abs((await page.evaluate(() => window.__app.play.rig.yaw)) - yaw) > 0.15);
  await shot('thumbs');
  await finger('pointerup', 12, R[0] - 108, R[1]);
  check('lifting one thumb leaves the other at work', (await app()).stick);
  await finger('pointercancel', 11, ...L);
  await wait(900);
  const a = await app();
  await wait(700);
  const b = await app();
  check('a finger the phone takes away stops the cat', !a.stick && far(a.cat, b.cat) < 0.05, [a.cat, b.cat]);

  // out through the door by the keys, which need no aim, then turn the phone
  await page.evaluate(() => {
    const c = window.__app.cat;
    c.place(9.5, window.__app.world.terrain.height(9.5, 1) + 0.05, 1, 2.6);
  });
  await page.keyboard.down('KeyW');
  await wait((Number(opt.play ?? 8) * 1000) / 2);
  await shot('walk');
  await page.setViewportSize({ width: size.height, height: size.width });
  await wait(1600);
  const wide = await app();
  check('turned: the canvas follows', wide.canvas[0] > wide.canvas[1] && Number.isFinite(wide.fov), wide);
  await shot('turned');
  await wait((Number(opt.play ?? 8) * 1000) / 2);
  await shot('turned');
  await page.setViewportSize(size);
  await wait(1300);
  const tall = await app();
  check('and back', tall.canvas[1] > tall.canvas[0], tall.canvas);
  await page.keyboard.up('KeyW');

  // another app comes to the front for a while
  const leave = (hidden) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await leave(true);
  const t0 = (await app()).time;
  await wait(1500);
  check('nothing is drawn while nobody looks', (await app()).time - t0 < 0.05);
  for (let i = 0; i < 6; i++) {
    await leave(false);
    await wait(90);
    await leave(true);
    await wait(60);
  }
  await leave(false);
  await wait(900);
  const again = await app();
  check(
    'back again: time goes on and the lens is still a lens',
    again.time > t0 + 0.4 && Number.isFinite(again.fov) && again.at.every(Number.isFinite),
    again,
  );
  await shot('back');

  // the back gesture only asks the first time
  await page.evaluate(() => history.back());
  await wait(700);
  check(
    'going back asks first',
    (await app()).state === 'FREE_EXPLORATION' &&
      (await page.evaluate(() => document.querySelector('#ui .caption').textContent)).includes('뒤로'),
  );
  await shot('asked');

  // the system takes the graphics away; right after coming back that would not count against the page (App.ts), so wait a little
  await wait(3600);
  await page.evaluate(() => {
    performance.clearMarks();
    window.__old = true;
    window.__app.renderer.gl.forceContextLoss();
  });
  for (let i = 0; i < 60 && (await page.evaluate(() => window.__old === true).catch(() => true)); i++) await wait(200);
  await until('xmas:open', 120);
  await wait(800);
  const after = await app();
  check('graphics lost: starts again by itself, with less to do', after.state === 'MUSEUM' && after.quality === 'low', after);
  await shot('revived');
} catch (e) {
  check(`it got to the end: ${e.message}`, false);
  await shot('failed').catch(() => {});
}
check('no errors on the page', errors.length === 0, errors.slice(0, 3));
await browser.close();
server.close();
console.log(bad ? `${bad} bad` : 'all good');
process.exit(bad);
