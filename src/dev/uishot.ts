/**
 * Dev only: a picture of the canvas together with the interface over it, sharper than the browser pane can show it.
 *   const { uiShot } = await import('/src/dev/uishot.ts'); await uiShot(app, 'tmp-name', { scale: 2, crop: [x, y, w, h] })
 * The DOM is redrawn through an SVG foreignObject with styles and fonts inlined; running animations keep their current opacity.
 */
import type { App } from '../core/App';

const inline = async (url: string): Promise<string> => {
  const b = await (await fetch(url)).blob();
  return new Promise((done) => {
    const r = new FileReader();
    r.onload = () => done(r.result as string);
    r.readAsDataURL(b);
  });
};
export async function uiShot(
  app: App | undefined,
  name: string,
  o: { scale?: number; crop?: [number, number, number, number]; ids?: string[]; dt?: number } = {},
): Promise<string> {
  const W = innerWidth,
    H = innerHeight,
    k = o.scale ?? 1,
    [x, y, w, h] = o.crop ?? [0, 0, W, H];
  let css = '';
  for (const s of document.styleSheets) for (const r of s.cssRules) css += `${r.cssText}\n`;
  for (const u of new Set([...css.matchAll(/url\("?((?!data:)[^")]+)"?\)/g)].map((m) => m[1])))
    css = css.split(u).join(await inline(new URL(u, location.href).href));
  let html = '';
  for (const id of o.ids ?? ['ui']) {
    const live = document.getElementById(id)!,
      copy = live.cloneNode(true) as HTMLElement,
      a = [live, ...live.querySelectorAll<HTMLElement>('*')],
      b = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
    a.forEach((e, i) => {
      const c = getComputedStyle(e);
      b[i].style.setProperty('animation', 'none', 'important');
      b[i].style.setProperty('transition', 'none', 'important');
      b[i].style.opacity = c.opacity;
    });
    html += new XMLSerializer().serializeToString(copy);
  }
  const safe = css.replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject width="${W}" height="${H}"><html xmlns="http://www.w3.org/1999/xhtml" lang="ko"><style>${safe} html, body { background: none !important; }</style><body style="width:${W}px;height:${H}px">${html}</body></html></foreignObject></svg>`,
    img = new Image(W * k, H * k);
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  await new Promise((r) => setTimeout(r, 80));
  const out = document.createElement('canvas');
  out.width = Math.round(w * k);
  out.height = Math.round(h * k);
  const g = out.getContext('2d')!;
  // the WebGL canvas keeps its picture only within the task that drew it
  if (app) app.frame(o.dt ?? 1 / 60);
  g.drawImage(document.getElementById('view') as HTMLCanvasElement, -x * k, -y * k, W * k, H * k);
  g.drawImage(img, -x * k, -y * k, W * k, H * k);
  const body = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/jpeg', 0.93));
  const q = await fetch(`/__capture/${name}.jpg`, { method: 'POST', body });
  return `${name} ${q.status} ${out.width}x${out.height}`;
}
