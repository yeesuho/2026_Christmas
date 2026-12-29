import { CONFIG } from '../config';

export interface Tap {
  x: number;
  y: number;
  touch: boolean;
}
/** The strips in which a phone listens for its own gestures. */
export const nearSide = (x: number, width: number): boolean => x < 32 || x > width - 32;
const inside = (e: Event, what: string): boolean => !!(e.target as Element | null)?.closest?.(what);
/**
 * One pointer/keyboard front end for every state. A press is a tap only when it is short, still and single-fingered;
 * anything else is a drag. On touch screens the left half becomes a floating joystick when `stick` is enabled.
 */
export class Input {
  readonly keys = new Set<string>();
  readonly move = { x: 0, y: 0 };
  readonly look = { x: 0, y: 0 };
  stick = false;
  touchUsed = false;
  lastInput = performance.now();
  onTap: (t: Tap) => void = () => {};
  onKey: (code: string) => void = () => {};
  onFirst: () => void = () => {};
  onStick: (s: { on: boolean; x: number; y: number; dx: number; dy: number }) => void = () => {};
  onAny: () => void = () => {};
  /** Finger and mouse swapped: the on-screen controls follow. */ onDevice: () => void = () => {};
  private ptr = new Map<
    number,
    { x: number; y: number; x0: number; y0: number; t: number; far: boolean; role: 'look' | 'stick' | 'pending'; touch: boolean }
  >();
  private multi = false;
  private first = true;
  private st = { x: 0, y: 0 };

  constructor(private el: HTMLElement) {
    const o = { passive: false } as const;
    el.addEventListener('pointerdown', this.down, o);
    window.addEventListener('pointermove', this.moveEv, o);
    window.addEventListener('pointerup', this.up, o);
    window.addEventListener('pointercancel', this.cancel, o);
    // a finger that loses its way (a call, a system gesture) must not leave the cat walking; after an ordinary up it is gone already
    el.addEventListener('lostpointercapture', this.cancel);
    el.addEventListener('wheel', (e) => e.preventDefault(), o);
    // an iPhone turns pages when a finger comes in from the side, and there of all places the thumb pushes the stick
    el.addEventListener(
      'touchstart',
      (e) => {
        const t = e.changedTouches[0];
        if (e.cancelable && t && nearSide(t.clientX, window.innerWidth)) e.preventDefault();
      },
      o,
    );
    // no zooming with two fingers or a double tap, no rubber band, no menu on a long press; only the settings scroll and the notice of a failed start may be marked
    for (const n of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(n, (e) => e.preventDefault(), o);
    document.addEventListener('touchmove', (e) => e.cancelable && !inside(e, '.pages, #fallback') && e.preventDefault(), o);
    document.addEventListener('contextmenu', (e) => !inside(e, '#fallback') && e.preventDefault());
    window.addEventListener('keydown', this.kd);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.release();
    });
  }
  release(): void {
    this.keys.clear();
    this.ptr.clear();
    this.multi = false;
    this.st.x = this.st.y = 0;
    this.look.x = this.look.y = 0;
    this.onStick({ on: false, x: 0, y: 0, dx: 0, dy: 0 });
  }
  private poke(): void {
    this.lastInput = performance.now();
    if (this.first) {
      this.first = false;
      this.onFirst();
    }
    this.onAny();
  }
  private kd = (e: KeyboardEvent): void => {
    // inside the settings the keys belong to the settings; on any other button only those that press it
    const b = (e.target as HTMLElement)?.closest?.('#ui button, #ui [role=dialog]');
    if (b && e.code !== 'Escape' && (b.closest('[role=dialog]') || /Enter$|^Space$/.test(e.code))) return;
    if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
    this.poke();
    if (!e.repeat) {
      this.keys.add(e.code);
      this.onKey(e.code);
    }
  };
  private down = (e: PointerEvent): void => {
    e.preventDefault();
    (this.el as HTMLElement).focus?.({ preventScroll: true });
    const touch = e.pointerType !== 'mouse';
    if (this.touchUsed !== touch) {
      this.touchUsed = touch;
      this.onDevice();
    }
    this.poke();
    if (this.ptr.size) this.multi = true;
    const left =
      touch &&
      this.stick &&
      e.clientX < window.innerWidth * 0.46 &&
      e.clientY > window.innerHeight * 0.28 &&
      ![...this.ptr.values()].some((p) => p.role === 'stick');
    this.ptr.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      x0: e.clientX,
      y0: e.clientY,
      t: performance.now(),
      far: false,
      role: left ? 'pending' : 'look',
      touch,
    });
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events */
    }
  };
  private moveEv = (e: PointerEvent): void => {
    const p = this.ptr.get(e.pointerId);
    if (!p) return;
    // the mouse button was let go outside of the window
    if (!p.touch && e.buttons === 0) return this.cancel(e);
    const dx = e.clientX - p.x,
      dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    const d = Math.hypot(p.x - p.x0, p.y - p.y0);
    if (d > CONFIG.museum.tapSlop) p.far = true;
    this.lastInput = performance.now();
    if (p.role === 'pending' && p.far) p.role = 'stick';
    if (p.role === 'look' && p.far) {
      this.look.x += dx;
      this.look.y += dy;
    }
    if (p.role === 'stick') {
      const R = 56,
        k = Math.min(1, d / R) / Math.max(d, 1e-3);
      this.st.x = (p.x - p.x0) * k;
      this.st.y = (p.y - p.y0) * k;
      this.onStick({ on: true, x: p.x0, y: p.y0, dx: this.st.x * R, dy: this.st.y * R });
    }
  };
  private up = (e: PointerEvent): void => {
    const p = this.ptr.get(e.pointerId);
    if (!p) return;
    this.ptr.delete(e.pointerId);
    if (p.role === 'stick') {
      this.st.x = this.st.y = 0;
      this.onStick({ on: false, x: 0, y: 0, dx: 0, dy: 0 });
    }
    if (!p.far && !this.multi && performance.now() - p.t < CONFIG.museum.tapMs) this.onTap({ x: p.x, y: p.y, touch: p.touch });
    if (!this.ptr.size) this.multi = false;
  };
  private cancel = (e: PointerEvent): void => {
    const p = this.ptr.get(e.pointerId);
    this.ptr.delete(e.pointerId);
    if (p?.role === 'stick') {
      this.st.x = this.st.y = 0;
      this.onStick({ on: false, x: 0, y: 0, dx: 0, dy: 0 });
    }
    if (!this.ptr.size) this.multi = false;
  };

  /** x = strafe right, y = forward; keyboard and joystick combined. */
  poll(): { x: number; y: number; run: boolean; active: boolean } {
    const k = this.keys,
      a = (p: string, n: string, p2: string, n2: string): number => (k.has(p) || k.has(p2) ? 1 : 0) - (k.has(n) || k.has(n2) ? 1 : 0);
    let x = a('KeyD', 'KeyA', 'ArrowRight', 'ArrowLeft'),
      y = a('KeyW', 'KeyS', 'ArrowUp', 'ArrowDown');
    const l = Math.hypot(x, y);
    if (l > 1) {
      x /= l;
      y /= l;
    }
    const mag = Math.hypot(this.st.x, this.st.y);
    if (mag > 0.08) {
      x = this.st.x;
      y = -this.st.y;
    }
    const run = k.has('ShiftLeft') || k.has('ShiftRight') || mag > 0.93;
    if (x || y) this.lastInput = performance.now();
    return { x, y, run, active: x !== 0 || y !== 0 };
  }
  takeLook(): { x: number; y: number } {
    const l = { x: this.look.x, y: this.look.y };
    this.look.x = this.look.y = 0;
    return l;
  }
  get idle(): number {
    return (performance.now() - this.lastInput) / 1000;
  }
}
