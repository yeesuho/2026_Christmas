/** How finely a place is drawn, in canvas pixels per CSS pixel: never coarser than `least`, `first` before anything is known. */
export interface Span {
  least: number;
  first: number;
  most: number;
}
/** Size of a step down, as a share of the finest picture. */
const STEP = 0.1;

/**
 * Keeps the picture fluid. It first draws fewer pixels, in steps too small to notice; only when that has proved to help and is
 * still not enough does it ask for a lower quality. A capped display (battery saver, 30 Hz) or a busy processor gains nothing
 * from fewer pixels: there the full resolution comes back and is left alone for a while. The busy processor does gain from fewer
 * things to draw, so in that case the lower quality is asked for. Every place (the hall, a room, the open air) costs something
 * else, so each has its own resolution and finds it again.
 */
export class Governor {
  /** Canvas pixels per CSS pixel to draw with. */
  ratio: number;
  fps = 60;
  /** Fewer pixels were tried and bought nothing. */
  capped = false;
  private dts = new Float32Array(256);
  private n = 0;
  private sum = 0;
  private busy = 0;
  private hold = 2;
  private rest = 0;
  private pause = 40;
  private slow = 0;
  private from?: { ratio: number; fps: number };
  /** The last step up: where it came from and how long ago. One that made the picture stutter is not repeated for a while. */
  private up?: { from: number; age: number };
  private roof = Infinity;
  private shut = 0;
  private calm = 60;
  private known = new Map<string, number>();
  constructor(
    public goal: number,
    private span: Span,
    private place = '',
  ) {
    this.ratio = span.first;
  }

  /** The picture shows another place now, or the same one under other rules. */
  enter(place: string, span: Span): void {
    if (place === this.place && span.least === this.span.least && span.most === this.span.most) return;
    this.known.set(this.place, this.ratio);
    this.ratio = Math.min(span.most, Math.max(span.least, this.known.get(place) ?? span.first));
    this.span = span;
    this.place = place;
    this.again();
  }
  /** After a change of quality: what was learned about this device under the old rules no longer counts. */
  reset(goal: number, fresh = false): void {
    this.goal = goal;
    // a choice of the visitor starts with the resolution of its own level, not with the one found under the old one
    if (fresh) this.place = '';
    this.known.clear();
    this.again();
    this.rest = 0;
    this.capped = false;
  }
  private again(): void {
    this.hold = 3;
    this.slow = this.shut = this.n = this.sum = this.busy = 0;
    this.roof = Infinity;
    this.from = this.up = undefined;
  }

  /** Call once per frame with its length and the share of it that the page itself was working, in seconds. True: only a lower quality can still help. */
  tick(dt: number, work = 0): boolean {
    if (dt <= 0) return false;
    // the tab slept or something large was loaded: says nothing about drawing
    if (dt > 0.25) {
      this.n = this.sum = this.busy = 0;
      return false;
    }
    this.dts[this.n++] = dt;
    this.sum += dt;
    this.busy += work;
    if (this.sum < 1 && this.n < this.dts.length) return false;
    const sec = this.sum,
      load = this.busy / sec;
    this.fps = 1 / typical(this.dts.subarray(0, this.n));
    this.n = this.sum = this.busy = 0;
    return this.judge(sec, load);
  }
  private judge(sec: number, load: number): boolean {
    const { least, most } = this.span,
      step = STEP * most;
    this.rest = Math.max(0, this.rest - sec);
    if ((this.shut = Math.max(0, this.shut - sec)) === 0) this.roof = Infinity;
    if (this.up && (this.up.age += sec) > 12) this.up = undefined;
    if (--this.hold > 0) return false;
    const f = this.from;
    if (f && this.ratio <= Math.max(least, f.ratio - 2 * step) + 1e-6) {
      this.from = undefined;
      if (this.fps < f.fps * 1.05) {
        this.capped = true;
        this.ratio = f.ratio;
        this.rest = this.pause;
        this.pause = Math.min(600, this.pause * 2);
        this.hold = 3;
        return false;
      }
      this.capped = false;
    }
    if (this.fps < this.goal * 0.85) {
      if (this.capped && load > 0.6) return this.tooSlow();
      if (this.rest > 0) return false;
      if (this.up) {
        this.ratio = this.roof = this.up.from;
        this.shut = this.calm;
        this.calm = Math.min(600, this.calm * 2);
        this.up = undefined;
        this.hold = 2;
        return false;
      }
      if (this.ratio > least + 1e-6) {
        this.from ??= { ratio: this.ratio, fps: this.fps };
        this.ratio = Math.max(least, this.ratio - step);
        this.hold = 2;
        return false;
      }
      return this.fps < this.goal * 0.7 && this.tooSlow();
    }
    this.slow = 0;
    this.from = undefined;
    const top = Math.min(most, this.roof);
    if (this.fps > this.goal * 0.95 && this.ratio < top - 1e-6) {
      this.up = { from: this.ratio, age: 0 };
      this.ratio = Math.min(top, this.ratio + step / 2);
      this.hold = 8;
    }
    return false;
  }
  /** For five seconds in a row. */
  private tooSlow(): boolean {
    if (++this.slow < 5) return false;
    this.slow = 0;
    return true;
  }
}

/** Mean frame time without the slowest tenth, so a single hitch never lowers the resolution. */
function typical(d: Float32Array): number {
  d.sort();
  const m = Math.max(1, Math.floor(d.length * 0.9));
  let s = 0;
  for (let i = 0; i < m; i++) s += d[i];
  return s / m;
}

/**
 * Leaves out pictures on fast displays: a phone with 120 Hz would draw twice as much for nothing but heat. It only ever takes every
 * second (third, ...) refresh, so the rhythm stays even; a display of 90 Hz is left alone.
 */
export class Beat {
  private last = 0;
  private gaps = new Float32Array(24);
  private n = 0;
  private skip = 1;
  /** Milliseconds between two refreshes of the display. */
  private period = 1000 / 60;
  private left = 0;
  /** `most`: pictures per second that are enough. */
  constructor(private most: number) {}
  /** Call at every refresh with its time stamp; true when this one is to be drawn. */
  due(t: number): boolean {
    const gap = t - this.last;
    this.last = t;
    if (gap > 0 && gap < 100) {
      this.gaps[this.n++] = gap;
      if (this.n === this.gaps.length) {
        this.n = 0;
        this.gaps.sort();
        // the shorter gaps tell how fast the display is, the longer ones only that something took its time
        this.period = this.gaps[6];
        this.skip = Math.max(1, Math.floor(1000 / this.period / this.most + 0.08));
      }
    }
    // a refresh that got lost while the last picture took its time counts as left out
    this.left -= Math.max(1, Math.round(gap / this.period));
    if (this.left > 0) return false;
    this.left = this.skip;
    return true;
  }
}
