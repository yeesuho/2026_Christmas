/** What the files count for; the rest is what has been built from them. */
const FILES = 0.15,
  /** How far the number may run ahead of what is really done. */
  LEAD = 0.15,
  /** Between two parts the number goes on a little slower than so far: better a small step forward at the end than standing still. */
  EASE = 0.7;

/**
 * How far the loading has come, for the number on the curtain. It only watches: files that have arrived, which is what a slow line
 * waits for, and parts that stand, which is what a slow phone waits for. Between two of them the number goes on at about the pace it
 * had so far, or it would stand still for seconds and look broken. It never goes back, and says 100 only when the loading is over.
 */
export class Progress {
  private built = 0;
  private real = 0;
  private shown = 0;
  private last = 0;
  /** `files`: share of the files asked for that have arrived. */
  constructor(private files: () => number) {}
  /** Another part stands; `share` is the part of the whole time that has usually passed by then. */
  at(share: number): void {
    this.built = Math.max(this.built, share);
  }
  /** The number to show `now`, in milliseconds since the page was asked for. */
  percent(now: number): number {
    const dt = Math.max(0, now - this.last);
    this.last = now;
    if (this.built >= 1) this.shown = 1;
    else {
      this.real = Math.max(this.real, FILES * this.files() + (1 - FILES) * this.built);
      const on = EASE * (this.real / Math.max(now, 1)) * dt,
        behind = (this.real - this.shown) * (1 - Math.exp(-dt / 300));
      this.shown = Math.max(this.shown, Math.min(this.shown + Math.max(on, behind), this.real + LEAD, 0.99));
    }
    // 0.29 * 100 is a little less than 29
    return Math.floor(this.shown * 100 + 1e-6);
  }
}
