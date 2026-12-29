/**
 * Plays the production build in a throttled, phone-sized browser and prints what a visitor would feel.
 *   npm run build; node tools/dev/phone.mjs [device] [net] [cpu] [--play 20] [--shots docs/.tmp/tmp-phone] [--quality low|medium|high]
 *   --dir <folder> plays another build; --profile 20 names the 20 costliest functions until the painting opens (build with --minify false),
 *   --save x.cpuprofile keeps that profile for the browser's own tools
 *   device  iphone | iphone-kakao | galaxy | galaxy-kakao | tablet | desktop        net  wifi | lte | slow4g | 3g | none        cpu  slowdown factor
 * It is a simulation: processor, network, screen and user agent are imitated, the graphics chip is still the one in this computer.
 * Uses the installed Edge or Chrome with a throw-away profile; nothing is downloaded.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

const opt = {},
  pos = [];
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) opt[a.slice(2)] = process.argv[++i];
  else pos.push(a);
}
const [device = 'iphone', net = 'lte', cpu = '4'] = pos;
const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)',
  AND = 'Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko)';
const D = {
  iphone: { w: 390, h: 664, dpr: 3, ua: `${IOS} Version/18.6 Mobile/15E148 Safari/604.1`, cores: 6 },
  'iphone-kakao': { w: 390, h: 712, dpr: 3, ua: `${IOS} Mobile/15E148 KAKAOTALK/25.10.1 (INAPP)`, cores: 6 },
  galaxy: { w: 360, h: 660, dpr: 3, ua: `${AND} Chrome/143.0.0.0 Mobile Safari/537.36`, cores: 8, memory: 8 },
  'galaxy-kakao': {
    w: 360,
    h: 690,
    dpr: 3,
    ua: `${AND.replace('Android 15', 'Android 15; wv')} Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 KAKAOTALK/25.10.1 (INAPP)`,
    cores: 8,
    memory: 8,
  },
  tablet: { w: 820, h: 1106, dpr: 2, ua: `${IOS.replace('iPhone; CPU iPhone OS', 'iPad; CPU OS')} Version/18.6 Safari/604.1`, cores: 8 },
  desktop: { w: 1600, h: 900, dpr: 1 },
}[device];
/** Mbit/s down, up, round trip in ms. */
const N = { wifi: [60, 20, 15], lte: [20, 6, 50], slow4g: [4, 1.5, 150], '3g': [1.6, 0.75, 300], none: null }[net];
if (!D || N === undefined) throw new Error('unknown device or network');

/* ---- the site as a static host would serve it */
const ROOT = resolve(opt.dir ?? 'dist');
if (!existsSync(join(ROOT, 'index.html'))) throw new Error('run "npm run build" first');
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
  '.bin': 'application/octet-stream',
};
const packed = new Map(),
  sent = { files: 0, bytes: 0, by: {} };
const server = createServer((q, r) => {
  let p = resolve(ROOT, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (p !== ROOT && !p.startsWith(ROOT + sep)) return r.writeHead(403).end();
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!existsSync(p)) return r.writeHead(404).end();
  const e = extname(p),
    head = { 'content-type': TYPES[e] ?? 'application/octet-stream', 'cache-control': 'no-store' };
  let body = packed.get(p) ?? readFileSync(p);
  if (['.html', '.js', '.css', '.json', '.wasm', '.webmanifest'].includes(e)) {
    if (!packed.has(p)) packed.set(p, (body = brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } })));
    head['content-encoding'] = 'br';
  }
  sent.files++;
  sent.bytes += body.length;
  sent.by[e] = (sent.by[e] ?? 0) + body.length;
  r.writeHead(200, { ...head, 'content-length': body.length }).end(body);
});
await new Promise((d) => server.listen(0, '127.0.0.1', d));
const url = `http://localhost:${server.address().port}/`;

/* ---- a clean browser, driven over the DevTools protocol */
const exe = [
  process.env.BROWSER_EXE,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((x) => x && existsSync(x));
if (!exe) throw new Error('no Edge or Chrome found; set BROWSER_EXE');
const profile = mkdtempSync(join(tmpdir(), 'xmas-phone-'));
const child = spawn(
  exe,
  [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--mute-audio',
    '--enable-gpu',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    'about:blank',
  ],
  { stdio: 'ignore' },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, sid;
const wait = new Map(),
  events = [];
let id = 0;
const send = (method, params = {}, session = sid) =>
  new Promise((ok, no) => {
    wait.set(++id, [ok, no, method]);
    ws.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
  });
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const out = { device, net, cpu: Number(cpu), errors: [] };
try {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((ok, no) => {
    ws.onopen = ok;
    ws.onerror = no;
  });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) {
      const [ok, no, name] = wait.get(d.id) ?? [];
      wait.delete(d.id);
      if (d.error) no?.(new Error(`${name}: ${d.error.message}`));
      else ok?.(d.result);
    } else events.push(d);
    if (d.method === 'Runtime.exceptionThrown')
      out.errors.push(d.params.exceptionDetails.exception?.description?.slice(0, 300) ?? d.params.exceptionDetails.text);
    if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') out.errors.push(d.params.entry.text.slice(0, 300));
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' }, null);
  sid = (await send('Target.attachToTarget', { targetId, flatten: true }, null)).sessionId;
  for (const d of ['Page', 'Runtime', 'Network', 'Log', 'Performance']) await send(`${d}.enable`);
  const mobile = device !== 'desktop';
  await send('Emulation.setDeviceMetricsOverride', { width: D.w, height: D.h, deviceScaleFactor: D.dpr, mobile });
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  if (D.ua)
    await send('Emulation.setUserAgentOverride', {
      userAgent: D.ua,
      acceptLanguage: 'ko-KR',
      platform: /iPhone|iPad/.test(D.ua) ? 'iPhone' : 'Linux armv8l',
    });
  if (Number(cpu) > 1) await send('Emulation.setCPUThrottlingRate', { rate: Number(cpu) });
  if (N)
    await send('Network.emulateNetworkConditions', {
      offline: false,
      latency: N[2],
      downloadThroughput: (N[0] * 1e6) / 8,
      uploadThroughput: (N[1] * 1e6) / 8,
      connectionType: 'cellular4g',
    });
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => { ${D.cores ? `Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => ${D.cores} });` : ''}
      Object.defineProperty(navigator, 'deviceMemory', { get: () => ${D.memory ?? 'undefined'} });
      ${opt.quality ? `try { const k = '2026-christmas/v1', d = JSON.parse(localStorage.getItem(k) || '{"v":1}'); d.quality = '${opt.quality}'; localStorage.setItem(k, JSON.stringify(d)); } catch {}` : ''}
      const P = (window.__probe = { frames: [], long: [] });
      try { new PerformanceObserver((l) => l.getEntries().forEach((e) => P.long.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({ type: 'longtask', buffered: true }); } catch {}
      let last = 0; const f = (t) => { if (last) P.frames.push([Math.round(t), +(t - last).toFixed(1)]); last = t; requestAnimationFrame(f); }; requestAnimationFrame(f); })()`,
  });
  const marks = () => evaluate(`Object.fromEntries(performance.getEntriesByType('mark').map((m) => [m.name, Math.round(m.startTime)]))`);
  const shot = async (n) => {
    if (!opt.shots) return;
    const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    mkdirSync(resolve(opt.shots, '..'), { recursive: true });
    writeFileSync(`${opt.shots}-${n}.jpg`, Buffer.from(data, 'base64'));
  };
  /** Frame statistics between two page times. */
  const stats = (a, b) =>
    evaluate(
      `(() => { const f = __probe.frames.filter((x) => x[0] > ${a} && x[0] <= ${b}).map((x) => x[1]).sort((p, q) => p - q), at = (k) => f[Math.min(f.length - 1, Math.floor(f.length * k))]; const L = __probe.long.filter((x) => x[0] > ${a} && x[0] <= ${b}).map((x) => x[1]); return { fps: +(1000 / (f.reduce((s, x) => s + x, 0) / f.length)).toFixed(1), p50: at(.5), p95: at(.95), max: f.at(-1), over50ms: f.filter((x) => x > 50).length, longTasks: L.length, longest: Math.max(0, ...L) }; })()`,
    );
  const now = () => evaluate('performance.now()');
  const until = async (name, sec) => {
    const t0 = Date.now();
    for (;;) {
      const m = await marks();
      if (m[name] !== undefined) return m[name];
      if (Date.now() - t0 > sec * 1000) throw new Error(`"${name}" was not reached in ${sec}s; marks: ${JSON.stringify(m)}`);
      await sleep(150);
    }
  };
  const touch = async (type, points) =>
    send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i })) });
  const tap = async (x, y) => {
    if (mobile) {
      await touch('touchStart', [[x, y]]);
      await sleep(60);
      await touch('touchEnd', []);
    } else
      for (const type of ['mousePressed', 'mouseReleased'])
        await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  };

  if (opt.profile) {
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval', { interval: 1000 });
    await send('Profiler.start');
  }
  await send('Page.navigate', { url });
  // marks set by src/core/App.ts: xmas:hall (front of the hall is there), xmas:ready (everything is), xmas:open (the curtain opens),
  // xmas:<STATE>
  out.hall = await until('xmas:hall', 90);
  await shot('loading');
  out.ready = await until('xmas:ready', 240);
  out.readyMB = +(sent.bytes / 1e6).toFixed(2);
  if (opt.profile) {
    // where the main thread spent its time while loading; build with "vite build --minify false" to see names
    const { profile: P } = await send('Profiler.stop'),
      node = new Map(P.nodes.map((n) => [n.id, n])),
      self = new Map(),
      total = new Map(),
      parent = new Map();
    for (const n of P.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    P.samples.forEach((id, i) => {
      const ms = (P.timeDeltas[i] ?? 0) / 1000,
        seen = new Set();
      for (let k = id, first = true; k !== undefined; k = parent.get(k), first = false) {
        const f = node.get(k).callFrame,
          name = `${f.functionName || '(anonymous)'} ${f.url
            .split('/')
            .pop()
            .replace(/-[\w-]{8}\./, '.')}:${f.lineNumber + 1}`;
        if (first) self.set(name, (self.get(name) ?? 0) + ms);
        if (!seen.has(name)) total.set(name, (total.get(name) ?? 0) + ms);
        seen.add(name);
      }
    });
    const top = (m) =>
      [...m]
        .filter(([k]) => !/^\((idle|program|root)\)/.test(k))
        .sort((a, b) => b[1] - a[1])
        .slice(0, Number(opt.profile) || 25)
        .map(([k, v]) => `${Math.round(v)} ms  ${k}`);
    // a file for the performance panel of the browser, or for a closer look of your own
    if (opt.save) writeFileSync(opt.save, JSON.stringify(P));
    // idle: the processor waited for the network or for the next frame; program: the browser's own work
    for (const k of ['idle', 'program', 'garbage collector'])
      out[k.split(' ')[0]] = Math.round([...self].filter(([n]) => n.startsWith(`(${k})`)).reduce((s, [, v]) => s + v, 0));
    out.self = top(self);
    out.total = top(total);
    out.long = await evaluate('__probe.long.filter((x) => x[1] > 120)');
    throw new Error('profile only');
  }
  // a browser that keeps the page silent wants to be touched first; how long the visitor takes for that says nothing
  for (;;) {
    if ((await marks())['xmas:open'] !== undefined) break;
    if (await evaluate(`document.getElementById('veil').classList.contains('ask')`)) {
      out.asked = true;
      await shot('ask');
      await tap(D.w / 2, D.h / 2);
    }
    await sleep(150);
  }
  // somebody turns round the moment the curtain opens, and back again
  const open = (await marks())['xmas:open'],
    drag = async (dir) => {
      const x = (i) => D.w * (0.5 + dir * (i / 12 - 0.5) * 0.7),
        y = D.h * 0.5,
        mouse = (type, i) => send('Input.dispatchMouseEvent', { type, x: x(i), y, button: 'left', buttons: 1, clickCount: 1 });
      await (mobile ? touch('touchStart', [[x(0), y]]) : mouse('mousePressed', 0));
      for (let i = 1; i <= 12; i++) {
        await (mobile ? touch('touchMove', [[x(i), y]]) : mouse('mouseMoved', i));
        await sleep(16);
      }
      await (mobile ? touch('touchEnd', []) : mouse('mouseReleased', 12));
    };
  for (const dir of [1, 1, 1, 1, -1, -1, -1, -1]) await drag(dir);
  out.lookingFrames = await stats(open, await now());
  await sleep(900);
  await shot('hall');
  await tap(D.w / 2, D.h * 0.45);
  out.portal = await until('xmas:PORTAL_TRANSITION', 20);
  await sleep(6200);
  await shot('portal');
  out.awake = await until('xmas:CAT_AWAKENING', 60);
  out.portalFrames = await stats(out.portal, out.awake);
  out.free = await until('xmas:FREE_EXPLORATION', 60);
  out.awakeFrames = await stats(out.awake, out.free);
  await shot('home');
  const sec = Number(opt.play ?? 20),
    t0 = await now();
  if (mobile) {
    // left thumb pushes the stick towards the door and out, the right thumb turns the view now and then
    const L = [D.w * 0.22, D.h * 0.78];
    await touch('touchStart', [L]);
    for (let i = 0; i < sec * 2; i++) {
      await touch('touchMove', [[L[0] + (i % 12 < 8 ? 8 : -22), L[1] - 52]]);
      await sleep(500);
      if (i === Math.floor(sec)) await shot('play');
    }
    await touch('touchEnd', []);
  } else await sleep(sec * 1000);
  out.playFrames = await stats(t0, await now());
  await shot('end');
  const { metrics } = await send('Performance.getMetrics');
  out.heapMB = Math.round(metrics.find((m) => m.name === 'JSHeapUsedSize').value / 1e6);
  out.totalMB = +(sent.bytes / 1e6).toFixed(2);
  out.files = sent.files;
  out.byType = Object.fromEntries(Object.entries(sent.by).map(([k, v]) => [k, +(v / 1e6).toFixed(2)]));
  out.marks = await marks();
} catch (e) {
  out.failed = String(e.message ?? e);
} finally {
  try {
    ws?.close();
  } catch {
    /* already closed */
  }
  child.kill();
  server.close();
  server.closeAllConnections?.();
  await sleep(600);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    /* Windows may keep the profile busy for a moment */
  }
}
console.log(JSON.stringify(out, null, 1));
process.exit(out.failed ? 1 : 0);
