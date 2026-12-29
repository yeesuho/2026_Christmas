/** Red, green, blue as 0..255, opacity as 0..1. */
type Ink = [r: number, g: number, b: number, a: number];

/** Share of a Gauss curve of width 1 that lies below x (Abramowitz and Stegun 7.1.27, good to a thousandth). */
export function below(x: number): number {
  const t = Math.abs(x) / Math.SQRT2,
    e = 1 / (1 + t * (0.278393 + t * (0.230389 + t * (0.000972 + t * 0.078108)))) ** 4;
  return x < 0 ? e / 2 : 1 - e / 2;
}

/**
 * Shapes with soft edges for small canvas pictures. The edges are what `filter = 'blur(..px)'` would give, only worked out by hand,
 * because Safari has no filters on a canvas and would draw them hard.
 */
export class Soft {
  readonly data: Uint8ClampedArray<ArrayBuffer>;
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.data = new Uint8ClampedArray(w * h * 4);
  }
  private over(o: number, [r, g, b]: Ink, a: number): void {
    const d = this.data,
      was = d[o + 3] / 255,
      sum = a + was * (1 - a);
    if (sum <= 0) return;
    const k = a / sum;
    d[o] = r * k + d[o] * (1 - k);
    d[o + 1] = g * k + d[o + 1] * (1 - k);
    d[o + 2] = b * k + d[o + 2] * (1 - k);
    d[o + 3] = sum * 255;
  }
  rect(x: number, y: number, w: number, h: number, blur: number, ink: Ink): this {
    // a blurred rectangle is the product of two blurred strips
    const strip = (n: number, a: number, b: number): Float32Array =>
        Float32Array.from({ length: n }, (_, i) => below((i + 0.5 - a) / blur) - below((i + 0.5 - b) / blur)),
      X = strip(this.w, x, x + w),
      Y = strip(this.h, y, y + h);
    for (let j = 0, o = 0; j < this.h; j++) for (let i = 0; i < this.w; i++, o += 4) this.over(o, ink, X[i] * Y[j] * ink[3]);
    return this;
  }
  oval(cx: number, cy: number, rx: number, ry: number, blur: number, ink: Ink): this {
    for (let j = 0, o = 0; j < this.h; j++)
      for (let i = 0; i < this.w; i++, o += 4) {
        const x = i + 0.5 - cx,
          y = j + 0.5 - cy,
          e = Math.hypot(x / rx, y / ry),
          // distance to the outline, measured along its slope
          far = e < 1e-6 ? -Math.min(rx, ry) : ((e - 1) * e) / Math.hypot(x / (rx * rx), y / (ry * ry));
        this.over(o, ink, below(-far / blur) * ink[3]);
      }
    return this;
  }
  canvas(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = this.w;
    c.height = this.h;
    // made without the graphics card, which would hold up the picture on screen the first time (see MuseumCat.load)
    c.getContext('2d', { willReadFrequently: true })!.putImageData(new ImageData(this.data, this.w, this.h), 0, 0);
    return c;
  }
}
