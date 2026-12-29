/** Continues in a new task, after waiting events had their turn. */
const channel = typeof MessageChannel === 'undefined' ? undefined : new MessageChannel(),
  queue: (() => void)[] = [];
if (channel) channel.port1.onmessage = () => queue.shift()?.();
const next = (): Promise<void> =>
  new Promise((r) => {
    if (!channel) setTimeout(r);
    else {
      queue.push(r);
      channel.port2.postMessage(0);
    }
  });
/** Milliseconds of work between two frames. */
const BUDGET = 4;
/** Resolves right after the next frame was drawn; a page that draws nothing at the moment goes on after a tenth of a second. */
export const drawn = (): Promise<void> =>
  new Promise((r) => {
    const late = setTimeout(r, 100);
    requestAnimationFrame(() => {
      clearTimeout(late);
      void next().then(r);
    });
  });

/**
 * Long preparations in small portions, so that the picture stays fluid while they run. `await pace.rest()` between two pieces of
 * work returns at once while this frame has time left for them and otherwise waits until another frame has been drawn.
 */
export class Pace {
  private from = 0;
  /** `unseen`: no frame is missed (closed curtain, test driver), so work through and only let events in. */
  constructor(private unseen: () => boolean) {}
  /** `big`: what comes next takes long and cannot be divided, so it gets a turn of its own. */
  readonly rest = async (big = false): Promise<void> => {
    const free = document.hidden || this.unseen();
    if (!big && performance.now() - this.from < (free ? 80 : BUDGET)) return;
    await (free ? next() : drawn());
    this.from = performance.now();
  };
}
