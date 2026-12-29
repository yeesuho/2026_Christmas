/** A canvas keeps the context it was given first, so this has to be what three asks for (WebGLRenderer in Renderer.ts). */
const WANT: WebGLContextAttributes = {
  alpha: true,
  depth: true,
  stencil: false,
  antialias: false,
  premultipliedAlpha: true,
  preserveDrawingBuffer: false,
  powerPreference: 'high-performance',
  failIfMajorPerformanceCaveat: false,
};
let card = '';
/** The graphics card behind the picture, '' if the browser does not tell. */
export const gpuName = (): string => card;
/**
 * Opens the canvas for drawing; false: this browser cannot. Every further context made only to ask something costs a tenth of a
 * second or more before the first picture, so the one that draws answers all questions.
 */
export function openCanvas(canvas: HTMLCanvasElement): boolean {
  const g = canvas.getContext('webgl2', WANT) as WebGL2RenderingContext | null;
  if (!g) return false;
  const e = g.getExtension('WEBGL_debug_renderer_info');
  card = String(g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER) ?? '');
  return true;
}
