type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const RUN = '2026-christmas/run',
  CARE = '2026-christmas/care',
  DAY = 86400e3;

const open = (f: () => Store): Store | undefined => {
  try {
    return f();
  } catch {
    return undefined; // private mode
  }
};
interface Care {
  /** Last sign of life of a visit that has not said goodbye. */
  run?: number;
  /** Visits in a row that broke off. */
  broken?: number;
  /** Until then the device is asked for less. */
  until?: number;
  /** When the graphics card last gave up. */
  lost?: number;
}

/**
 * Remembers a visit that ended in the middle: out of memory, or a graphics card that gave up. The next one then starts on the lowest
 * quality instead of dying the same way again. A phone that reloads the page by itself after a crash keeps its session, so that is
 * certain; if the visitor has to open it anew (inside KakaoTalk, say), it takes two in a row, for he may as well have closed it.
 */
export class Guard {
  /** Start with little this time. */
  readonly careful: boolean;
  private beaten = 0;
  constructor(
    private session: Store | undefined = open(() => window.sessionStorage),
    private local: Store | undefined = open(() => window.localStorage),
    private now: () => number = Date.now,
  ) {
    const c = this.read(),
      t = now(),
      // a tab that was only duplicated brings the mark of its session along, but not the one of the device
      here = this.get(session, RUN) !== null && c.run !== undefined,
      died = here || (c.run !== undefined && t - c.run < 600e3);
    c.broken = died ? (c.broken ?? 0) + 1 : c.run === undefined ? 0 : c.broken;
    if (here || (c.broken ?? 0) > 1) c.until = t + 14 * DAY;
    delete c.run;
    this.careful = (c.until ?? 0) > t;
    this.write(c);
    this.put(session, RUN, null);
  }
  /** The visit goes on. Cheap enough for every frame. */
  beat(): void {
    const t = this.now();
    if (t - this.beaten < 4000) return;
    this.beaten = t;
    this.put(this.session, RUN, String(t));
    this.write({ ...this.read(), run: t });
  }
  /** Left in an orderly way, or merely out of sight: whatever happens now is nobody's fault. */
  rest(): void {
    this.beaten = 0;
    this.put(this.session, RUN, null);
    const c = this.read();
    delete c.run;
    this.write(c);
  }
  /** The graphics card gave up: the next start asks for less. True when it did so less than a minute after the last time. */
  lost(): boolean {
    const c = this.read(),
      t = this.now(),
      again = c.lost !== undefined && t - c.lost < 60e3;
    this.write({ ...c, lost: t, until: t + 14 * DAY });
    return again;
  }
  /** The visitor knows better. */
  forgive(): void {
    this.write({});
  }
  private read(): Care {
    try {
      const c = JSON.parse(this.get(this.local, CARE) ?? '{}') as Care | null;
      return c && typeof c === 'object' ? c : {};
    } catch {
      return {};
    }
  }
  private write(c: Care): void {
    this.put(this.local, CARE, JSON.stringify(c));
  }
  private get(s: Store | undefined, k: string): string | null {
    try {
      return s?.getItem(k) ?? null;
    } catch {
      return null;
    }
  }
  private put(s: Store | undefined, k: string, v: string | null): void {
    try {
      if (v === null) s?.removeItem(k);
      else s?.setItem(k, v);
    } catch {
      /* full or blocked: then there is no memory of it */
    }
  }
}
