import type { QualityName } from '../config';
import { STAR_IDS, type Save, type ViewName } from '../core/Save';

export interface UIHooks {
  mute(m: boolean): void;
  music(on: boolean): void;
  view(v: ViewName): void;
  quality(q: 'auto' | QualityName): void;
  calm(c: boolean): void;
  stroll(on: boolean): void;
  guide(on: boolean): void;
  home(): void;
  replay(): void;
  reset(): void;
  jump(): void;
  act(): void;
  roll(on: boolean): void;
  menu(open: boolean): void;
}
const el = <K extends keyof HTMLElementTagNameMap>(
  t: K,
  a: Record<string, string> = {},
  ...c: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(t);
  for (const [k, v] of Object.entries(a))
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  e.append(...c);
  return e;
};
/** Line drawings in a 24 box that take the colour of the text around them. */
const icon = (d: string): Node => {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  return t.content;
};
const GEAR =
    'M10.42 2.53A9.6 9.6 0 0 1 13.58 2.53L13.78 4.87A7.35 7.35 0 0 1 15.79 5.7L17.57 4.18A9.6 9.6 0 0 1 19.82 6.43L18.3 8.21A7.35 7.35 0 0 1 19.13 10.22L21.47 10.42A9.6 9.6 0 0 1 21.47 13.58L19.13 13.78A7.35 7.35 0 0 1 18.3 15.79L19.82 17.57A9.6 9.6 0 0 1 17.57 19.82L15.79 18.3A7.35 7.35 0 0 1 13.78 19.13L13.58 21.47A9.6 9.6 0 0 1 10.42 21.47L10.22 19.13A7.35 7.35 0 0 1 8.21 18.3L6.43 19.82A9.6 9.6 0 0 1 4.18 17.57L5.7 15.79A7.35 7.35 0 0 1 4.87 13.78L2.53 13.58A9.6 9.6 0 0 1 2.53 10.42L4.87 10.22A7.35 7.35 0 0 1 5.7 8.21L4.18 6.43A9.6 9.6 0 0 1 6.43 4.18L8.21 5.7A7.35 7.35 0 0 1 10.22 4.87ZM12 8.9a3.1 3.1 0 1 0 0 6.2a3.1 3.1 0 1 0 0-6.2Z',
  CROSS = 'M6.5 6.5l11 11M17.5 6.5l-11 11';
/** "[E] 또는 클릭": what stands in brackets is drawn as a key. */
const keyed = (t: string): (Node | string)[] =>
  t
    .split(/\[(.+?)\]/)
    .map((s, i) => (i % 2 ? el('kbd', {}, s) : s))
    .filter((s) => s !== '');
const HELP: Record<'museum' | 'touch' | 'keys', [string, string][]> = {
  museum: [
    ['둘러보기', '화면을 끌어서 고개를 돌려요'],
    ['들어가기', '정면의 그림을 눌러요'],
  ],
  touch: [
    ['걷기', '왼쪽을 끌거나 바닥을 톡 눌러요'],
    ['달리기', '동그라미를 끝까지 밀어요'],
    ['둘러보기', '오른쪽을 끌어요'],
    ['쓰다듬기', '고양이를 톡 눌러요'],
    ['구르기', '버튼을 길게 눌러요'],
  ],
  keys: [
    ['걷기', '[W][A][S][D] 또는 방향키'],
    ['달리기', '[Shift] 누르고 있기'],
    ['점프', '[Space]'],
    ['살펴보기', '[E] 또는 클릭'],
    ['구르기', '[R] 누르고 있기'],
    ['쉬기', '[C]'],
    ['시점 바꾸기', '[V]'],
    ['둘러보기', '마우스로 끌기'],
    ['쓰다듬기', '고양이 클릭'],
  ],
};

interface Line {
  text: string;
  sec: number;
  blink: boolean;
  /** At the upper edge: below, on the ground, lies something it must not cover. */
  high?: boolean;
}
/** Seconds the old line gets to fade before the next one appears (matches .caption in style.css). */
const FADE = 0.45;
/** The one line over the picture: a new text waits until the old one has left. */
export class Notice {
  private now?: Line;
  private next?: Line;
  private left = 0;
  private fading = 0;
  constructor(private draw: (l?: Line) => void) {}
  /** What stands there, or is about to ('' when quiet). */
  get text(): string {
    return (this.next ?? this.now)?.text ?? '';
  }
  say(l: Line): void {
    if (this.now && this.now.text !== l.text) this.fade();
    if (this.fading > 0) this.next = l;
    else this.show(l);
  }
  /** With `text`, only if that is the line in question. */
  clear(text?: string): void {
    if (text === undefined || this.next?.text === text) this.next = undefined;
    if (this.now && (text === undefined || this.now.text === text)) this.fade();
  }
  tick(dt: number): void {
    if (this.now && (this.left -= dt) <= 0) this.fade();
    else if (this.fading > 0 && (this.fading -= dt) <= 0 && this.next) this.show(this.next);
  }
  private show(l: Line): void {
    this.now = l;
    this.next = undefined;
    this.left = l.sec;
    this.fading = 0;
    this.draw(l);
  }
  private fade(): void {
    this.now = undefined;
    this.fading = FADE;
    this.draw();
  }
}

/**
 * Everything that lies over the picture. At rest that is one small button; the settings open from it like a printed programme,
 * all notices speak in one voice near the bottom (at the top when they would cover the star guide), and touch devices get a thumb ring and two pads.
 */
export class UI {
  open = false;
  private gear: HTMLButtonElement;
  private sheet: HTMLElement;
  private shut: HTMLButtonElement;
  private pads: HTMLElement;
  private stick: HTMLElement;
  private knob = el('i');
  private act: HTMLButtonElement;
  private actText = el('span');
  private offer?: string;
  private cap: HTMLElement;
  private capText = el('span');
  private live = el('div', { class: 'sr', 'aria-live': 'polite' });
  private notice: Notice;
  private thumb?: { x: number; y: number };
  private help = el('dl');
  private stroll: HTMLButtonElement;
  /** The note below the switch also says how many stars are found. */
  private tally: () => void;
  private view: { root: HTMLElement; set(v: ViewName): void };
  /** Shown only while exploring; the replay also needs a finished story. */
  private playOnly: HTMLElement[];
  private replay: HTMLElement;
  private byKey = false;

  constructor(
    private root: HTMLElement,
    save: Save,
    private h: UIHooks,
  ) {
    const D = save.data;
    this.gear = el(
      'button',
      { class: 'gear', type: 'button', 'aria-label': '설정', 'aria-expanded': 'false', 'aria-controls': 'sheet' },
      icon(GEAR),
    );
    // a click from the keyboard has no detail: only then does the focus come back to the button
    this.gear.onclick = (e) => this.toggle(true, e.detail === 0);
    this.shut = el('button', { class: 'shut', type: 'button', 'aria-label': '닫기' }, icon(CROSS));
    this.shut.onclick = () => this.toggle(false);

    const music = this.switch('음악', '라디오와 마을의 캐럴', D.music, (v) => h.music(v)),
      sound = this.switch('전체 소리', '', !D.muted, (v) => {
        music.classList.toggle('mute', !v);
        h.mute(!v);
      });
    music.classList.toggle('mute', D.muted);
    this.view = this.choice<ViewName>(
      '시점',
      [
        ['third', '3인칭'],
        ['first', '1인칭'],
      ],
      D.view,
      (v) => {
        h.view(v);
        // on a phone the sheet covers the village: step aside so the change can be seen
        if (matchMedia('(max-width: 560px), (max-height: 480px)').matches) this.toggle(false);
      },
    );
    this.stroll = this.switch('자동 산책', '직접 움직이면 바로 멈춰요', false, (v) => {
      h.stroll(v);
      if (v) this.toggle(false);
    });
    const guide = this.switch('별 길잡이', ' ', D.guide, (v) => h.guide(v)),
      count = el('span', { style: 'white-space: nowrap' });
    guide.querySelector('small')!.replaceChildren(count, '금빛 화살표로 알려\u00a0줘요');
    this.tally = () => (count.textContent = `별 ${save.data.stars.length}/${STAR_IDS.length} · `);
    const quality = this.choice<'auto' | QualityName>(
        '그래픽 품질',
        [
          ['auto', '자동'],
          ['low', '낮음'],
          ['medium', '보통'],
          ['high', '높음'],
          ['ultra', '최고'],
        ],
        D.quality,
        (v) => h.quality(v),
      ),
      calm = this.switch('움직임 줄이기', '어지러울 때 켜면 편해요', D.calm, (v) => h.calm(v));
    const part = (title: string, ...c: Node[]): HTMLElement => el('section', { class: 'part' }, el('h3', {}, title), el('div', {}, ...c)),
      quiet = (text: string, f: () => void): HTMLButtonElement => {
        const b = el('button', { class: 'quiet', type: 'button' }, text);
        b.onclick = () => {
          this.toggle(false);
          f();
        };
        return b;
      },
      views = part('시점', this.view.root),
      walks = part('산책', this.stroll, guide);
    this.playOnly = [views, walks];
    this.replay = quiet('엔딩 다시 보기', () => h.replay());
    const head = el('header', {}, el('h2', { id: 'sheet-title' }, '설정'), this.shut);
    this.sheet = el(
      'section',
      { class: 'sheet', id: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title', tabindex: '-1' },
      head,
      el(
        'div',
        { class: 'pages' },
        el('div', { class: 'page' }, part('소리', sound, music), views, walks),
        el(
          'div',
          { class: 'page' },
          part('화면', el('p', { class: 'name', 'aria-hidden': 'true' }, '그래픽 품질'), quality.root, calm),
          this.fold('조작 방법', this.help),
          el(
            'div',
            { class: 'part ends' },
            this.replay,
            quiet('처음으로 돌아가기', () => h.home()),
            this.eraser(),
          ),
        ),
      ),
    );
    this.pull(head);
    const scrim = el('div', { class: 'scrim' });
    scrim.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.toggle(false);
    });
    window.addEventListener('keydown', (e) => {
      if (!this.open) return;
      if (e.code === 'Escape') this.toggle(false);
      else if (e.code === 'Tab') this.wrap(e);
    });

    this.act = el('button', { class: 'do', type: 'button', tabindex: '-1' }, el('kbd', { 'aria-hidden': 'true' }, 'E'), this.actText);
    this.press(this.act, () => h.act());
    this.pads = el(
      'div',
      { class: 'pads', role: 'group', 'aria-label': '터치 조작' },
      // running needs none: the thumb ring pushed to its edge does it
      this.pad('점프', (on) => on && h.jump()),
      this.pad('구르기', (on) => h.roll(on)),
    );
    this.stick = el('div', { class: 'stick', 'aria-hidden': 'true' }, this.knob);
    this.cap = el('p', { class: 'caption', 'aria-hidden': 'true' }, this.capText);
    this.notice = new Notice((l) => {
      root.classList.toggle('spoken', !!l);
      if (!l) return; // a pulsing line goes on pulsing while it fades
      root.classList.toggle('inviting', l.blink);
      root.classList.toggle('high', !!l.high);
      this.capText.textContent = this.live.textContent = l.text;
      this.dodge();
    });
    root.append(el('div', { class: 'dusk' }), this.stick, this.pads, this.act, this.cap, this.gear, scrim, this.sheet, this.live);
    this.mode('museum', false, false);
    this.fit();
  }
  /** Phones set to very large letters enlarge those of web pages, too; what is written in a round button has to stay inside. */
  private fit(): void {
    const e = el('i', { style: 'position: absolute; visibility: hidden; font-size: 100px' });
    this.root.append(e);
    const k = parseFloat(getComputedStyle(e).fontSize) / 100;
    e.remove();
    if (k > 1.4) this.root.style.setProperty('--fit', (1.4 / k).toFixed(3));
  }

  /* ---------------------------------------------------------------- controls */
  private switch(label: string, note: string, on: boolean, f: (v: boolean) => void): HTMLButtonElement {
    const b = el(
      'button',
      { class: 'row', type: 'button', role: 'switch', 'aria-checked': String(on) },
      el('span', { class: 'name' }, label, ...(note ? [el('small', {}, note)] : [])),
      el('i', { class: 'track' }),
    );
    b.onclick = () => {
      const v = b.getAttribute('aria-checked') !== 'true';
      b.setAttribute('aria-checked', String(v));
      f(v);
    };
    return b;
  }
  /** A row of words, one of them chosen; arrow keys move the choice as in any radio group. */
  private choice<T extends string>(
    label: string,
    list: [T, string][],
    value: T,
    f: (v: T) => void,
  ): { root: HTMLElement; set(v: T): void } {
    const b = list.map(([, t]) => el('button', { type: 'button', role: 'radio' }, t)),
      root = el('div', { class: 'choice', role: 'radiogroup', 'aria-label': label, style: `--n: ${list.length}` }, ...b);
    let at = -1;
    const set = (v: T): void => {
      at = Math.max(
        0,
        list.findIndex((o) => o[0] === v),
      );
      root.style.setProperty('--at', String(at));
      b.forEach((x, i) => {
        x.setAttribute('aria-checked', String(i === at));
        x.tabIndex = i === at ? 0 : -1;
      });
    };
    const pick = (i: number): void => {
      if (i === at) return;
      set(list[i][0]);
      f(list[i][0]);
    };
    b.forEach((x, i) => (x.onclick = () => pick(i)));
    root.onkeydown = (e) => {
      const d = /Right|Down/.test(e.code) ? 1 : /Left|Up/.test(e.code) ? -1 : 0;
      if (!d || !e.code.startsWith('Arrow')) return;
      e.preventDefault();
      pick((at + d + b.length) % b.length);
      b[at].focus();
    };
    set(value);
    return { root, set };
  }
  private fold(title: string, body: HTMLElement): HTMLElement {
    const b = el(
        'button',
        { class: 'row', type: 'button', 'aria-expanded': 'false' },
        el('span', { class: 'name' }, title),
        el('i', { class: 'sign' }),
      ),
      box = el('div', { class: 'fold' }, el('div', {}, body));
    b.onclick = () => {
      const o = b.getAttribute('aria-expanded') !== 'true';
      b.setAttribute('aria-expanded', String(o));
      box.classList.toggle('on', o);
    };
    // once it has unfolded, all of it should be in view
    box.addEventListener('transitionend', (e) => {
      if (e.target === box && box.classList.contains('on')) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    return el('section', { class: 'part wide' }, b, box);
  }
  /** Asks once more before the discoveries are gone. */
  private eraser(): HTMLButtonElement {
    const rest = '발견 기록 지우기',
      b = el('button', { class: 'quiet faint', type: 'button' }, rest);
    let asked = false,
      timer = 0;
    b.onclick = () => {
      window.clearTimeout(timer);
      if (asked) this.h.reset();
      b.textContent = asked ? '기록을 지웠어요' : '한 번 더 누르면 별과 기록이 지워져요';
      asked = !asked;
      timer = window.setTimeout(
        () => {
          asked = false;
          b.textContent = rest;
        },
        asked ? 5000 : 2200,
      );
    };
    return b;
  }
  /** Reacts to the finger going down, not to a finished click. */
  private press(b: HTMLElement, down: () => void, up?: () => void): void {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      b.classList.add('down');
      down();
    });
    for (const n of ['pointerup', 'pointercancel', 'pointerleave'])
      b.addEventListener(n, () => {
        if (!b.classList.contains('down')) return;
        b.classList.remove('down');
        up?.();
      });
    // screen readers press without a pointer
    b.addEventListener('click', (e) => {
      if (e.detail > 0) return;
      down();
      up?.();
    });
  }
  private pad(label: string, f: (on: boolean) => void): HTMLButtonElement {
    const b = el('button', { class: 'pad', type: 'button' }, label);
    this.press(
      b,
      () => f(true),
      () => f(false),
    );
    return b;
  }

  /* ---------------------------------------------------------------- the settings sheet */
  private get phone(): boolean {
    return matchMedia('(max-width: 560px)').matches;
  }
  toggle(o: boolean, byKey = false): void {
    if (o === this.open) return;
    this.open = o;
    this.root.classList.toggle('open', o);
    this.gear.setAttribute('aria-expanded', String(o));
    if (o) {
      this.byKey = byKey;
      this.tally();
      this.sheet.lastElementChild!.scrollTop = 0;
      (byKey ? this.shut : this.sheet).focus({ preventScroll: true });
    } else if (this.byKey) this.gear.focus({ preventScroll: true });
    else if (this.sheet.contains(document.activeElement)) document.getElementById('view')?.focus({ preventScroll: true });
    this.h.menu(o);
  }
  /** Tab stays inside the open sheet. */
  private wrap(e: KeyboardEvent): void {
    const all = [...this.sheet.querySelectorAll<HTMLElement>('button')].filter(
        (b) => b.tabIndex >= 0 && b.offsetParent && !b.closest('.fold:not(.on)'),
      ),
      i = all.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey ? i > 0 : i >= 0 && i < all.length - 1) return;
    e.preventDefault();
    all[e.shiftKey ? all.length - 1 : 0].focus();
  }
  /** On phones the sheet can be pulled down by its head. */
  private pull(head: HTMLElement): void {
    let id = -1,
      y = 0,
      d = 0;
    const s = this.sheet.style;
    head.addEventListener('pointerdown', (e) => {
      if (!this.phone || (e.target as HTMLElement).closest('button')) return;
      id = e.pointerId;
      y = e.clientY;
      d = 0;
      head.setPointerCapture(id);
      s.transition = 'none';
    });
    head.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      d = Math.max(0, e.clientY - y);
      s.transform = `translateY(${d}px)`;
    });
    for (const n of ['pointerup', 'pointercancel'])
      head.addEventListener(n, () => {
        if (id < 0) return;
        id = -1;
        s.transition = s.transform = '';
        if (d > 64) this.toggle(false);
      });
  }
  /** Which controls apply right now. */
  mode(m: 'museum' | 'play' | 'cinema', touch: boolean, seen: boolean): void {
    const c = this.root.classList;
    c.toggle('quiet', m === 'cinema');
    c.toggle('play', m === 'play');
    c.toggle('touch', touch);
    for (const e of this.playOnly) e.hidden = m !== 'play';
    this.replay.hidden = m !== 'play' || !seen;
    this.tally();
    if (m === 'cinema') {
      this.toggle(false);
      this.clearCaption(); // whatever was said belongs to the moment before
    }
    if (m !== 'play') this.action(undefined);
    const list = HELP[m === 'museum' ? m : touch ? 'touch' : 'keys'];
    this.help.replaceChildren(...list.flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, ...keyed(b))]));
  }
  setStroll(v: boolean): void {
    this.stroll.setAttribute('aria-checked', String(v));
  }
  setView(v: ViewName): void {
    this.view.set(v);
  }

  /* ---------------------------------------------------------------- over the village */
  /** What the cat could do here; undefined hides it. Called every frame. */
  action(label: string | undefined): void {
    if (label === this.offer) return;
    this.offer = label;
    this.root.classList.toggle('offer', !!label);
    if (label) this.actText.textContent = label;
  }
  /** A short line that fades by itself; `high` while the arrows of the star guide lie where it would stand. */
  hint(text: string, sec = 4, high = false): void {
    this.caption(text, { sec, high });
  }
  /**
   * One quiet line of story at the bottom of the screen: the edge of the world, a stranger's door, the very first hint.
   * `sec: 0` keeps it until clearCaption(); `blink` lets it pulse evenly.
   */
  caption(text: string, o: { sec?: number; blink?: boolean; high?: boolean } = {}): void {
    this.notice.say({ text, sec: o.sec === 0 ? Infinity : (o.sec ?? 4), blink: !!o.blink, high: o.high });
  }
  /** Lets the current line fade; with `text`, only if that line is the one showing. */
  clearCaption(text?: string): void {
    this.notice.clear(text);
  }
  /** The line on screen, or the one about to appear ('' when quiet). */
  get line(): string {
    return this.notice.text;
  }
  tick(dt: number): void {
    this.notice.tick(dt);
  }
  joystick(s: { on: boolean; x: number; y: number; dx: number; dy: number }): void {
    if (s.on !== !!this.thumb) {
      this.thumb = s.on ? { x: s.x, y: s.y } : undefined;
      this.stick.classList.toggle('on', s.on);
      this.stick.style.transform = s.on ? `translate(${s.x}px, ${s.y}px) translate(-50%, -50%)` : '';
      this.dodge();
    }
    this.knob.style.transform = s.on ? `translate(${s.dx}px, ${s.dy}px)` : '';
  }
  /** A thumb that lands under the line pushes it up. */
  private dodge(): void {
    const t = this.thumb,
      c = this.cap,
      R = 92; // the ring and the knob pushed over its edge
    let up = 0;
    if (t && Math.abs(t.x - innerWidth / 2) < c.offsetWidth / 2 + R) up = Math.max(0, c.offsetTop + c.offsetHeight - (t.y - R));
    c.style.setProperty('--up', `${-Math.round(up)}px`);
  }
}
