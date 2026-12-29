import { App } from './core/App';
import { openCanvas } from './core/gpu';
import { advice, type Trouble } from './ui/advice';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
function fallback(kind: Trouble): void {
  const img = $('fallback').querySelector('img')!,
    { text, out } = advice(kind, navigator.userAgent, location.href);
  // fetched only now: hidden pictures are loaded all the same
  img.src = img.dataset.src!;
  $('fallback').hidden = false;
  $('veil').classList.add('off');
  $('fallback-text').textContent = text;
  if (!out || $('fallback').querySelector('a')) return;
  const a = document.createElement('a');
  a.href = out;
  a.textContent = '브라우저에서 열기';
  $('fallback-retry').before(a);
}
/**
 * Every browser keeps a page silent until somebody touches it. So the touch is asked for before the curtain opens, and the hall is
 * heard from its first moment.
 */
const touched = (): Promise<void> =>
  new Promise((done) => {
    $('veil').querySelector('p')!.textContent = '화면을 터치하면 시작해요.';
    $('veil').classList.add('ask');
    // a finger that slid a little makes no click
    for (const n of ['pointerup', 'touchend', 'click', 'keydown']) window.addEventListener(n, () => done(), { once: true });
  });
/** The number under "로딩 중입니다". Written at most once a frame, and only when it has changed. */
function count(app: App): void {
  const n = `${app.progress.percent(performance.now())}%`;
  if ($('percent').textContent !== n) $('percent').textContent = n;
  // gone it may be without a hundred: when loading has failed
  if (n !== '100%' && !$('veil').classList.contains('off')) requestAnimationFrame(() => count(app));
}
// all scripts are there: from now on the watch in index.html has nothing to say
(window as unknown as { begun: boolean }).begun = true;

const view = $('view') as HTMLCanvasElement;
if (!openCanvas(view)) fallback('webgl');
else {
  // reading all the scripts has taken a while: let the page breathe before the next long piece
  await new Promise((r) => setTimeout(r));
  try {
    const app = new App(view, $('ui'));
    app.onDead = () => fallback('lost');
    if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) (window as unknown as { __app: App }).__app = app;
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('test')) void import('./dev/harness').then((m) => m.attach(app));
    app
      .start(touched)
      .then(() => $('veil').classList.add('off'))
      .catch((e) => {
        console.error(e);
        fallback('asset');
      });
    count(app);
  } catch (e) {
    // the canvas opened, but then the graphics gave up, short of memory for instance: the curtain must not stay shut
    console.error(e);
    fallback('webgl');
  }
}
