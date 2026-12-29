import * as THREE from 'three';
import { CONFIG, type QualityName, type QualitySettings, type StateName } from '../config';
import { Assets } from './Assets';
import { Audio } from './Audio';
import { Input, type Tap } from './Input';
import { Beat, Governor, type Span } from './Governor';
import { gpuName } from './gpu';
import { Guard } from './Guard';
import { line, NEED } from './Net';
import { ORDER } from './order';
import { drawn, Pace } from './Pace';
import { Progress } from './Progress';
import { Renderer } from './Renderer';
import { Save, type ViewName } from './Save';
import { damp, lerp, smooth, wrapAngle } from './util';
import { meet, warm, type Warming } from './Warm';
import { castOf } from '../museum/cast';
import { HallSound } from '../museum/HallSound';
import { CARD, Museum, type Stage } from '../museum/Museum';
import { MuseumView } from '../museum/MuseumView';
import { CatController } from '../cat/CatController';
import { CatModel } from '../cat/CatModel';
import { Awakening, Ending, MuseumCat } from '../cinematics/Scenes';
import { christmasLook, museumLook } from '../cinematics/looks';
import { Portal } from '../cinematics/Portal';
import { HEARTH, Play } from '../gameplay/Play';
import { UI } from '../ui/UI';
import { Thinner } from '../world/Detail';
import { worldPatch } from '../world/Materials';
import { Physics } from '../world/Physics';
import { World } from '../world/World';

/** What the hall says below the painting. */
const LINES = {
  invite: '그림을 터치해보세요.',
  again: '그림을 터치하면 다시 떠날 수 있어요.',
  failed: '그림 속 마을을 불러오지 못했어요. 그림을 터치하면 다시 시도할게요.',
};
/** Legal moves between states. Anything else (double clicks, late callbacks) is ignored. */
export const FLOW: Record<StateName, StateName[]> = {
  BOOT: ['LOADING'],
  LOADING: ['MUSEUM'],
  MUSEUM: ['PORTAL_TRANSITION'],
  PORTAL_TRANSITION: ['INTERIOR_REVEAL', 'MUSEUM'],
  INTERIOR_REVEAL: ['CAT_AWAKENING', 'MUSEUM'],
  CAT_AWAKENING: ['FREE_EXPLORATION', 'MUSEUM'],
  FREE_EXPLORATION: ['SECRET_ENDING', 'MUSEUM'],
  SECRET_ENDING: ['MUSEUM_RETURN', 'MUSEUM'],
  MUSEUM_RETURN: ['PORTAL_TRANSITION', 'MUSEUM'],
};
/** A storage that forgets everything. */
const DUMB = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
/** Graphics of phones from before about 2018, or of the cheapest since: they manage the simple picture only. */
const OLD_GPU = /Adreno \(TM\) ([1-5]\d\d|60\d|61[0-3])\b|Mali-(4\d\d|T\d+|G3\d|G5[12])\b|PowerVR|Apple A(\d|10|11)\b/i;
/** Phones and tablets; an iPad calls itself a Mac. */
export const handheld = (ua: string, touch: boolean): boolean => /Mobi|Android|iPhone|iPad/i.test(ua) || (touch && /Mac/.test(ua));
export function autoQuality(ua: string, touch: boolean, cores: number, memory: number, gpu: string): QualityName {
  if (/SwiftShader|llvmpipe|Basic Render/i.test(gpu)) return 'low';
  if (handheld(ua, touch)) return (memory && memory <= 3) || OLD_GPU.test(gpu) ? 'low' : 'medium';
  if (/RTX|RX [67]\d{3}|M[1-9] (Pro|Max|Ultra)/i.test(gpu) && cores >= 8) return 'ultra';
  return cores <= 4 || /Intel.*(HD|UHD)/i.test(gpu) ? 'medium' : 'high';
}
/** The three places by what they cost and how sharp they have to be. */
type PlaceName = 'hall' | 'room' | 'open';
export function spanOf([least, first, most]: readonly number[], top: number): Span {
  const m = Math.min(top, most);
  // on a screen with large pixels the least is the same share of what there is
  return { least: Math.min(least, Math.max(0.62, (least / most) * m), m), first: Math.min(first, m), most: m };
}
/** Where the visitor looks after the ending: down at the cat that has come along. */
const DOWN = { yaw: -0.3, pitch: -0.7 };
/** Seconds the curtain waits at most for what nobody misses at first: the last sounds, the cat of the ending, Santa. */
const EXTRAS = 20;
const sleep = (sec: number): Promise<void> => new Promise((r) => setTimeout(r, sec * 1000));
/** A darkness of 0..1 as the eye judges it. The renderer mixes light, where the last tenth would otherwise fall like a shutter. */
const even = (k: number): number => 1 - (1 - k) ** 2.2;

export class App {
  state: StateName = 'BOOT';
  readonly save = new Save();
  readonly renderer: Renderer;
  readonly assets = new Assets();
  readonly input: Input;
  readonly audio: Audio;
  readonly ui: UI;
  readonly museum: Museum;
  readonly view = new MuseumView();
  world!: World;
  cat!: CatController;
  play!: Play;
  portal!: Portal;
  awakening!: Awakening;
  ending!: Ending;
  museumCat!: MuseumCat;
  time = 0;
  private last = 0;
  private governor: Governor;
  /** Several tabs of a developer are no crashes. */
  private guard = import.meta.env.DEV ? new Guard(DUMB, DUMB) : new Guard();
  private beat = handheld(navigator.userAgent, navigator.maxTouchPoints > 1) ? new Beat(60) : undefined;
  manual = false;
  /** The painting can open. */
  private ready = false;
  private leaping = false;
  private returnT = 0;
  private quality: QualityName;
  private pulse = 0;
  private hallSound: HallSound;
  private aim = new THREE.Vector3();
  private hoverT = 0;
  readonly log: [StateName, number][] = [];

  constructor(
    private canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
  ) {
    this.quality = this.pickQuality();
    this.assets.lite = this.quality === 'low' || this.quality === 'medium';
    this.renderer = new Renderer(canvas, CONFIG.quality[this.quality]);
    this.governor = new Governor(
      CONFIG.quality[this.quality].fps,
      spanOf(CONFIG.quality[this.quality].hall, this.renderer.nextRatio),
      'hall',
    );
    this.assets.anisotropy = Math.min(8, this.renderer.gl.capabilities.getMaxAnisotropy());
    this.input = new Input(canvas);
    this.audio = new Audio(this.save.data.muted);
    this.audio.setMusic(this.save.data.music);
    this.museum = new Museum(this.assets, this.renderer.gl);
    this.hallSound = new HallSound(this.audio, this.museum.visitors);
    Object.assign(this.renderer.look, museumLook());
    // before the settings are drawn, or their switch would not know
    if (matchMedia('(prefers-reduced-motion: reduce)').matches && !this.save.data.visited) this.save.set('calm', true);
    this.ui = new UI(uiRoot, this.save, {
      mute: (m) => {
        this.save.set('muted', m);
        this.audio.setMuted(m);
        void this.audio.unlock();
      },
      music: (on) => {
        this.save.set('music', on);
        this.audio.setMusic(on);
      },
      view: (v) => this.setView(v),
      quality: (q) => {
        this.save.set('quality', q);
        this.guard.forgive();
        this.frail = false;
        this.setQuality(q === 'auto' ? this.pickQuality() : q);
      },
      calm: (c) => {
        this.save.set('calm', c);
        this.applyCalm();
      },
      stroll: (v) => {
        if (this.state === 'FREE_EXPLORATION') this.play.setStroll(v);
      },
      guide: (on) => {
        this.save.set('guide', on);
        // whoever asks for the way wants to go on: beside a cat that has lain down in the meantime nothing would light up
        if (on && this.state === 'FREE_EXPLORATION' && !this.play.stroll && (this.cat.asleep || this.cat.resting)) this.cat.wake();
      },
      home: () => this.goHome(),
      replay: () => this.startEnding(),
      reset: () => {
        this.save.resetProgress();
        this.play?.resetStars();
        this.ui.mode(this.uiMode(), this.input.touchUsed, false);
      },
      jump: () => this.play?.jump(),
      act: () => this.play?.act(),
      roll: (v) => {
        if (this.play) this.play.rollHeld = v;
      },
      menu: (o) => {
        if (o) this.input.release();
        else this.tellEyes();
      },
    });
    // resizing empties the canvas, so the events only leave a note; the next frame resizes and draws in one go
    const rs = (): void => {
      this.renderer.resized();
      // turning an iPhone can leave the page pushed up by the height of the address bar
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    };
    this.renderer.onResize.push(() => this.portal?.resize());
    window.addEventListener('resize', rs);
    window.visualViewport?.addEventListener('resize', rs);
    // some in-app browsers know their new size only a while after they were turned, and say nothing about it
    window.addEventListener('orientationchange', () => [60, 250, 600, 1200].forEach((ms) => setTimeout(rs, ms)));
    this.view.resize(this.renderer.width / this.renderer.height);
    this.view.home();
    this.input.onDevice = () => this.ui.mode(this.uiMode(), this.input.touchUsed, this.save.data.endingSeen);
    this.input.onTap = (t) => this.tap(t);
    this.input.onKey = (c) => this.key(c);
    this.input.onStick = (s) => this.ui.joystick(s);
    document.addEventListener('visibilitychange', () => {
      this.audio.suspend(document.hidden);
      this.last = performance.now();
      if (document.hidden) this.guard.rest();
      else {
        this.back = performance.now();
        rs();
        if (this.lost) this.revive();
      }
    });
    window.addEventListener('pagehide', () => this.guard.rest());
    window.addEventListener('pageshow', rs);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      // phones take the graphics away from pages in the background; that says nothing about this one, and it may hear of it only
      // after it has come back
      if (!document.hidden && performance.now() - this.back > 3000) this.dead = this.guard.lost();
      this.revive();
    });
    canvas.addEventListener('webglcontextrestored', () => !this.dead && location.reload());
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && performance.now() - this.hoverT > 80) {
        this.hoverT = performance.now();
        canvas.classList.toggle('pick', (this.state === 'MUSEUM' || this.state === 'MUSEUM_RETURN') && !!this.pick(e.clientX, e.clientY));
      }
    });
  }
  private lost = false;
  /** When the page last came back into view. */
  private back = -1e9;
  /** The graphics gave up twice within a minute: loading once more would not help. */
  private dead = false;
  onDead: () => void = () => {};
  /** Without graphics nothing can be drawn any more: load the page again as soon as somebody looks at it. */
  private revive(): void {
    setTimeout(() => {
      if (document.hidden) return;
      if (!this.dead) return location.reload();
      this.audio.suspend(true);
      this.onDead();
    }, 700);
  }
  /** The last visit broke off in the middle. */
  private frail = this.guard.careful;
  private pickQuality(): QualityName {
    if (this.frail) return 'low';
    const q = this.save.data.quality,
      dev = import.meta.env.DEV ? new URLSearchParams(location.search).get('q') : null;
    if (dev && dev in CONFIG.quality) return dev as QualityName;
    if (q !== 'auto') return q;
    return autoQuality(
      navigator.userAgent,
      navigator.maxTouchPoints > 1,
      navigator.hardwareConcurrency || 4,
      (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 0,
      gpuName(),
    );
  }
  /** `quiet` keeps the number of drawn pixels, so an automatic change is not noticed; a choice from the settings shows at once. */
  private setQuality(q: QualityName, quiet = false): void {
    if (q === this.quality && !this.later) return;
    this.quality = q;
    this.later = undefined;
    const s = CONFIG.quality[q];
    this.useQuality(s, !quiet);
    if (!quiet) this.renderer.dynamicScale = 1;
    this.cat?.model.setShells(s.shells);
    if (this.cat) for (const m of this.cat.model.materials) worldPatch(m);
  }
  /** Behind the cat or through its eyes; from the settings or with V. */
  private setView(v: ViewName): void {
    this.save.set('view', v);
    this.ui.setView(v);
    this.play?.setView(v);
    this.newEyes = v === 'first';
    this.tellEyes();
  }
  private newEyes = false;
  /** Once, and not before the settings are closed: they would cover the end of the line. */
  private tellEyes(): void {
    if (!this.newEyes || this.toldEyes || this.state !== 'FREE_EXPLORATION' || this.ui.open) return;
    this.toldEyes = true;
    this.ui.caption(`고양이의 눈으로 보고 있어요.${this.input.touchUsed ? '' : ' V를 누르면 시점이 바뀌어요.'}`);
  }
  private toldEyes = false;
  private applyCalm(): void {
    const c = this.save.data.calm;
    if (this.portal) this.portal.calm = c;
    if (this.play) this.play.calm = c;
    if (this.ending) this.ending.calm = c;
  }
  go(s: StateName): boolean {
    if (!FLOW[this.state].includes(s)) return false;
    this.state = s;
    this.log.push([s, +this.time.toFixed(2)]);
    performance.mark(`xmas:${s}`);
    const m = this.uiMode();
    this.ui.mode(m, this.input.touchUsed, this.save.data.endingSeen);
    this.input.stick = m === 'play';
    this.input.takeLook();
    if (this.play) this.play.active = s === 'FREE_EXPLORATION';
    if (s === 'FREE_EXPLORATION') this.moor();
    return true;
  }
  private moored = false;
  /**
   * On a phone a thumb that slides in from the edge means "back", and the whole village would be gone. The first time it only asks;
   * whoever goes back once more within a few seconds means it.
   */
  private moor(): void {
    if (this.moored || !this.beat) return;
    this.moored = true;
    const tie = (): void => history.pushState({ village: true }, '');
    let t = 0;
    window.addEventListener('popstate', () => {
      this.input.release();
      // it first closes what lies on top
      if (this.ui.open) {
        this.ui.toggle(false);
        tie();
        return;
      }
      this.ui.hint('한 번 더 뒤로 가면 나가요.', 4);
      clearTimeout(t);
      t = window.setTimeout(tie, 4200);
    });
    // after a reload in the village the entry is still there
    if (!(history.state as { village?: boolean } | null)?.village) tie();
  }
  private uiMode(): 'museum' | 'play' | 'cinema' {
    return this.state === 'FREE_EXPLORATION'
      ? 'play'
      : this.state === 'MUSEUM' || (this.state === 'MUSEUM_RETURN' && !this.portal?.active)
        ? 'museum'
        : 'cinema';
  }

  /** Writes down everything the piece will need, so that the network is never idle while the processor builds (see order.ts). */
  private fetchAhead(): void {
    const A = this.assets,
      n = CONFIG.museum.visitors[this.quality];
    for (const [need, kind, names] of ORDER) A.expect(kind, names, need);
    A.expect('models', [...new Set(castOf(n).map((c) => c.model))], NEED.people);
    if (typeof Worker !== 'undefined') Thinner.expect().catch(() => {});
  }
  /**
   * Everything gets ready behind the curtain: hall, painted room, village, sounds. Whoever turns round or goes in the moment it opens
   * then meets nothing half done. `ask` is awaited where the browser keeps the page silent until somebody touches it.
   */
  async start(ask: () => Promise<void>): Promise<void> {
    this.go('LOADING');
    this.progress.at(0.06);
    // letters, their shadows and the buttons hold up the first picture they appear in: let that be one behind the curtain
    this.ui.mode('play', !!this.beat, false);
    this.say(LINES.invite, true);
    this.fetchAhead();
    this.renderer.prepare();
    // the engine is a big file of its own; whether it came is asked when the world is built
    Physics.start().catch(() => {});
    // where the browser allows it, the hall is heard without any touch
    void this.audio.unlock();
    // a visit that breaks off while it loads counts as well
    const alive = window.setInterval(() => document.hidden || this.guard.beat(), 1000);
    await this.load().finally(() => clearInterval(alive));
    this.reach('ready', 1);
    this.say();
    this.view.home();
    this.go('MUSEUM');
    this.frame(0);
    this.last = performance.now();
    requestAnimationFrame(this.loop);
    // the graphics card still has to catch up: the curtain opens on a picture that runs
    for (let i = 0, even = 0; i < 40 && even < 6; i++) {
      const from = performance.now();
      await drawn();
      even = performance.now() - from < 40 ? even + 1 : 0;
    }
    if (!this.manual && !this.audio.awake) {
      await ask();
      // picture and sound begin together
      await Promise.race([this.audio.unlock(), sleep(0.3)]);
    }
    this.opened = this.time;
    performance.mark('xmas:open');
  }
  readonly progress = new Progress(() => line.share);
  /** The shares of time were measured; a phone, a slow phone and a computer differ in them by no more than a few hundredths. */
  private reach(part: string, share: number): void {
    performance.mark(`xmas:${part}`);
    this.progress.at(share);
  }
  /** Fails only if there is not even a card to look at. */
  private async load(): Promise<void> {
    const hall = this.stage(this.museum.scene, this.view.cam);
    await this.museum.loadFront(hall);
    this.reach('hall', 0.14);
    this.assets.hire();
    const sound = this.audio.load();
    try {
      const { extras } = await this.build(hall);
      await Promise.race([Promise.all([extras, sound]), sleep(EXTRAS)]);
      this.reach('extras', 0.985);
      await this.rehearse();
      this.ready = true;
    } catch (e) {
      // the card hangs there all the same, and says what is wrong
      console.error(e);
      this.failed = true;
    }
  }
  private failed = false;
  /** When the curtain opened. Until then keys and fingers are not meant for the painting. */
  private opened = Infinity;
  /** Once round the hall behind the curtain: what a picture costs only the first time is paid before anybody looks. */
  private async rehearse(): Promise<void> {
    const R = this.renderer,
      v = this.view;
    for (let i = 1; i <= 8; i++) {
      if (R.begin()) v.resize(R.width / R.height);
      v.yaw = v.tYaw = (i * Math.PI) / 4;
      v.update(0);
      this.museum.update(1 / 60, 0, v.cam);
      R.render(this.museum.scene, v.cam, 0);
      await drawn();
    }
  }
  /** The hall behind you, then the painted room, then the village. Resolves with the work on what can come a little later. */
  private async build(hall: Stage): Promise<{ extras: Promise<void> }> {
    const q = CONFIG.quality[this.quality];
    await this.museum.loadRoom(q, hall);
    this.reach('people', 0.22);
    this.world = new World(this.assets, this.renderer.gl, q);
    this.world.rest = this.pace.rest;
    this.world.told = (p) => this.progress.at(lerp(0.22, 0.75, p));
    const village = this.stage(this.world.scene, this.view.cam);
    this.world.meet = (part) => village.meet(part ?? this.world.scene);
    const [model] = await Promise.all([CatModel.load(this.assets, q.shells, 'ginger', this.pace.rest), this.world.build()]);
    for (const m of model.materials) worldPatch(m);
    this.world.scene.add(model.root);
    this.cat = new CatController(model, this.world);
    this.play = new Play(this.world, this.cat, this.input, this.audio, this.save, this.ui);
    this.play.onEnding = () => this.startEnding();
    this.play.setView(this.save.data.view);
    this.portal = new Portal(this.renderer, this.museum, this.world, this.audio);
    await Promise.all([this.portal.load(this.assets), this.museum.loadCard(hall)]);
    this.portal.resize();
    this.awakening = new Awakening(this.world, this.cat, this.play.rig, this.audio, this.renderer);
    this.ending = new Ending(this.world, this.cat, this.play, this.audio, this.renderer);
    this.museumCat = new MuseumCat(this.museum, this.assets, this.audio);
    this.applyCalm();
    this.awakening.pose();
    model.update(0.016, { time: 0 });
    this.play.makeBall();
    this.reach('built', 0.78);
    await this.portal.warm(this.stage(this.world.scene, this.portal.cam), hall);
    this.reach('warm', 0.84);
    await CatModel.bake(this.pace.rest);
    this.reach('baked', 0.88);
    await this.world.finish(this.pace.rest);
    this.reach('ways', 0.94);
    // whatever goes wrong with the rest, the painting is open
    return { extras: this.adorn(model, hall).catch((e) => console.warn(e)) };
  }
  /** The cat that follows you out into the hall is not met before the story has ended, Santa not before somebody looks at the sky. */
  private async adorn(model: CatModel, hall: Stage): Promise<void> {
    await this.museumCat.load(model.clips, Math.min(12, CONFIG.quality[this.quality].shells));
    await hall.warm(this.museumCat.group);
    await this.stage(this.world.scene, this.play.rig.cam).warm(await this.play.makeSled());
    await this.assets.settle(this.renderer.gl, this.pace.rest);
  }
  /** Behind the curtain loading takes long strides; what is left after it has opened has to fit between two frames. */
  private pace = new Pace(() => this.manual || this.state === 'LOADING');
  private stage(scene: THREE.Scene, cam: THREE.Camera): Stage {
    const { rest } = this.pace,
      w: Warming = { gl: this.renderer.gl, scene, cam, target: () => this.renderer.hdr, rest };
    return { rest, warm: (root) => warm(w, root), meet: (root) => meet(w, root) };
  }

  /* ---------------------------------------------------------------- museum */
  private ray = new THREE.Raycaster();
  private pick(x: number, y: number): 'frame' | 'cat' | undefined {
    const c = this.view.cam;
    this.ray.setFromCamera(new THREE.Vector2((x / this.renderer.width) * 2 - 1, -(y / this.renderer.height) * 2 + 1), c);
    if (this.museumCat?.hit(this.ray.ray)) return 'cat';
    return this.ray.intersectObjects(this.museum.picks, false).length ? 'frame' : undefined;
  }
  private tap(t: Tap): void {
    if (this.ui.open) return;
    if (this.state === 'FREE_EXPLORATION') {
      this.play.tap(t);
      return;
    }
    if (this.state === 'CAT_AWAKENING') this.awakening.hurry();
    if (this.state !== 'MUSEUM' && this.state !== 'MUSEUM_RETURN') return;
    if (this.portal?.active || this.leaping) return;
    // the second half of a double tap was still meant for the curtain
    if (this.time < this.opened + 0.4) return;
    const h = this.pick(t.x, t.y);
    if (h === 'cat') this.museumCat.stroke();
    else if (h === 'frame') this.enter();
  }
  private key(c: string): void {
    if (this.time < this.opened) return;
    if (this.state === 'FREE_EXPLORATION') {
      if (c === 'KeyV') this.setView(this.save.data.view === 'first' ? 'third' : 'first');
      else this.play.key(c);
    } else if (this.state === 'CAT_AWAKENING') this.awakening.hurry();
    else if ((this.state === 'MUSEUM' || this.state === 'MUSEUM_RETURN') && (c === 'Enter' || c === 'NumpadEnter') && !this.ui.open)
      this.enter();
  }
  enter(): void {
    if (this.failed) {
      location.reload();
      return;
    }
    if (!this.ready || this.leaping || this.portal.active) return;
    this.say();
    if (this.museumCat.group.visible && this.museumCat.model) {
      this.leaping = true;
      this.museumCat.leap();
      return;
    }
    this.museumCat.show(false); // it may never have arrived in the hall; the painting opens all the same
    this.open();
  }
  private open(): void {
    if (!this.go('PORTAL_TRANSITION')) return;
    this.museum.glow = 0;
    this.outside = 0;
    this.warmCat(0, false);
    this.cat.model.root.visible = true;
    this.cat.model.lod(0);
    this.awakening.pose();
    this.world.setAllPower(1);
    this.world.sky.u.uStar.value = 0;
    this.world.sky.u.uAurora.value = 0.28;
    this.frozen = undefined;
    this.portal.start(this.view);
    this.audio.rewind();
    this.audio.prepare('radio');
  }
  private said = '';
  private say(text = '', blink = false): void {
    if (text === this.said && (!text || this.ui.line)) return;
    if (this.said) this.ui.clearCaption(this.said);
    this.said = text;
    if (text) this.ui.caption(text, { sec: 0, blink });
  }
  private at = new THREE.Vector3();
  /** An invitation below the painting. It pulses while somebody faces the card, leaves when they turn away and is over once they go in. */
  private invite(): void {
    if (this.time < this.opened) return;
    const L = LINES,
      p = this.at.set(0, CARD.y, CARD.z).project(this.view.cam),
      // it goes a little later than it comes, so that it never flickers at the edge
      k = this.said ? 0.9 : 0.65,
      facing = p.z < 1 && Math.abs(p.x) < k && Math.abs(p.y) < k + 0.2;
    if (this.leaping) this.say();
    else if (this.failed) this.say(L.failed);
    else if (this.state === 'MUSEUM') this.say(facing ? L.invite : '', true);
    // after the ending the cat looks up at you: nothing is said until that moment has had its time, or once the way in has begun
    else {
      const still = this.state === 'MUSEUM_RETURN' && this.returnT > 15 && (this.said || this.input.idle > 6),
        v = this.view;
      // whoever is still looking down at the cat has no painting to touch: his view goes back up to it
      if (still && v.tYaw === DOWN.yaw && v.tPitch === DOWN.pitch) v.face();
      this.say(still && facing ? L.again : '');
    }
  }
  private frozen?: unknown[];
  goHome(): void {
    if (this.state === 'BOOT' || this.state === 'LOADING') return;
    if (this.state === 'MUSEUM' && !this.portal?.active) this.view.face();
    else this.through(() => this.toHall());
  }
  private toHall(): void {
    this.play.settle();
    this.portal.finish();
    this.leaping = false;
    this.world.sky.u.uStar.value = 0;
    this.museumCat.show(false);
    this.state = 'FREE_EXPLORATION';
    this.go('MUSEUM');
    this.resetMuseum();
    this.view.home();
  }
  private resetMuseum(): void {
    const u = this.museum.card.material.uniforms;
    Object.assign(this.renderer.look, museumLook());
    u.uLit.value = 0.98 / this.renderer.look.exposure;
    for (const n of ['uCandle', 'uBulbs', 'uEar', 'uRipple', 'uReveal', 'uFrost']) u[n].value = 0;
    u.uText.value = 1;
    this.museum.setLight(1);
    this.audio.museum(1, 1);
    this.audio.worldLevel(0);
    this.audio.music('none');
  }
  startEnding(): void {
    // out of the cat's head first, or it would walk away through the camera; playFrame calls again when that is done
    const P = this.play;
    P.leaving = this.state === 'FREE_EXPLORATION' && P.rig.k > 0;
    if (P.leaving || this.state !== 'FREE_EXPLORATION') return;
    const C = CONFIG.world.church,
      W = this.world,
      p = this.cat.pos,
      begin = (afar = false): void => {
        if (this.go('SECRET_ENDING')) this.ending.start(P.rig.cam, afar);
      };
    // it has 1.6 s to its seat: no further than it can run in that time, and nothing in between
    if (Math.hypot(p.x - C.x, p.z - C.z - 8.6) < 5.5 && !W.inside(p) && W.nav.clear([p.x, p.z], [C.x, C.z + 8.6])) return begin();
    // seen again from somewhere else, the flight to the church would lead through walls and hills: go there in the dark
    this.through(() => {
      const x = C.x - 0.3,
        z = C.z + 11.2,
        cam = P.rig.cam;
      this.cat.place(x, W.floorAt(x, z) + 0.02, z, Math.PI);
      cam.position.set(x + 2, p.y + 1.7, z + 4.2);
      cam.lookAt(p.x, p.y + 0.6, p.z);
      begin(true);
    });
  }

  /* ---------------------------------------------------------------- frame */
  private loop = (t: number): void => {
    requestAnimationFrame(this.loop);
    if (this.lost || this.manual || document.hidden || (this.beat && !this.beat.due(t))) return;
    const real = (t - this.last) / 1000,
      from = performance.now();
    // back from another app, the first time stamp can lie before the moment of coming back. No picture without time: speeds divide by it
    if (real <= 0.0005) {
      this.last = Math.min(this.last, t);
      return;
    }
    this.last = t;
    // every change of resolution or quality comes before the drawing: whatever empties the canvas is painted over in the same task
    this.tune(real);
    this.frame(Math.min(0.1, real));
    this.work = (performance.now() - from) / 1000;
    this.guard.beat();
  };
  /** Seconds the last frame kept the processor busy. */
  private work = 0;
  /** Measures the frame rate and trades pixels, then quality, for a fluid picture. */
  private tune(dt: number): void {
    const G = this.governor,
      R = this.renderer,
      place = this.place,
      top = R.nextRatio;
    if (place !== this.where || top !== this.top) {
      this.where = place;
      this.top = top;
      G.enter(place, spanOf(R.quality[place], top));
    }
    if (this.ready && G.tick(dt, this.work) && this.save.data.quality === 'auto') this.lower();
    if (this.later && this.unseen) this.setQuality(this.later, true);
    // every step melts into the next: the share that is drawn may change a little with each frame at no cost
    const to = Math.min(1, G.ratio / R.nextRatio);
    R.dynamicScale = Math.abs(R.dynamicScale - to) < 0.004 ? to : damp(R.dynamicScale, to, 4, dt);
    // the hall has letters to read, the village roofs and fences that would climb in steps
    R.soft = damp(R.soft, place === 'hall' ? 0 : 1, 3, dt);
  }
  private where?: PlaceName;
  private top = 0;
  private get place(): PlaceName {
    const s = this.state;
    // the take begins in the hall; from the moment the painted room shows behind the glass two scenes are drawn
    if (s === 'PORTAL_TRANSITION') return this.portal.t > 3.4 ? 'room' : 'hall';
    if (s === 'INTERIOR_REVEAL' || s === 'CAT_AWAKENING') return 'room';
    if (s === 'FREE_EXPLORATION') return this.world.inside(this.play.rig.cam.position) ? 'room' : 'open';
    if (s === 'SECRET_ENDING') return 'open';
    return s === 'MUSEUM_RETURN' && this.portal.active && this.returnT < 3 ? 'room' : 'hall';
  }
  /** The level whose visible half still waits, see lower(). */
  private later?: QualityName;
  /** One level down without anybody noticing: what would be seen to change (fur, reflections, lamps, snow) waits for a dark moment. */
  private lower(): void {
    // that alone was not enough: then the rest has to go as well, seen or not
    if (this.later) return this.setQuality(this.later, true);
    const o: QualityName[] = ['low', 'medium', 'high', 'ultra'],
      i = o.indexOf(this.quality);
    if (i < 1) return;
    const { dof, bloom, reflect, spot, snow } = CONFIG.quality[this.quality];
    this.quality = this.later = o[i - 1];
    this.useQuality({ ...CONFIG.quality[this.quality], dof, bloom, reflect, spot, snow });
  }
  private get unseen(): boolean {
    return this.renderer.fade > 0.97 || ((this.state === 'MUSEUM' || this.state === 'MUSEUM_RETURN') && !this.portal?.active);
  }
  private useQuality(s: QualitySettings, fresh = false): void {
    this.renderer.setQuality(s);
    this.governor.reset(s.fps, fresh);
    this.where = undefined;
    this.world?.setQuality(s);
  }
  /** A short soft fade through dark: it closes over the running picture, the place changes unseen, then it opens again. */
  private dim?: { t: number; then?: () => void };
  private through(then: () => void): void {
    if (this.dim?.then) return;
    this.dim = { t: 0, then };
    this.ui.mode('cinema', this.input.touchUsed, this.save.data.endingSeen);
  }
  private darkness(dt: number): number {
    const D = this.dim;
    if (!D) return this.renderer.fade > 0.001 ? damp(this.renderer.fade, 0, 3, dt) : 0;
    D.t += dt;
    if (D.then) {
      if (D.t < 0.52) return even(smooth(0, 0.5, D.t));
      const then = D.then;
      D.then = undefined;
      D.t = 0;
      then();
    }
    // dark a moment longer than needed: the first frame of the new place is the heaviest one
    if (D.t >= 1.1) this.dim = undefined;
    return even(1 - smooth(0.14, 1.1, D.t));
  }
  /** Advances everything by dt; tests call this directly with a fixed step. */
  frame(dt: number): void {
    this.time += dt;
    const R = this.renderer;
    if (R.begin()) this.view.resize(R.width / R.height);
    R.gl.info.reset();
    R.fade = this.darkness(dt);
    this.ui.tick(dt);
    switch (this.state) {
      case 'MUSEUM':
        this.museumFrame(dt);
        break;
      case 'PORTAL_TRANSITION':
      case 'INTERIOR_REVEAL':
        this.portalFrame(dt);
        break;
      case 'CAT_AWAKENING':
        this.wakeFrame(dt);
        break;
      case 'FREE_EXPLORATION':
        this.playFrame(dt);
        break;
      case 'SECRET_ENDING':
        this.endFrame(dt);
        break;
      case 'MUSEUM_RETURN':
        this.returnFrame(dt);
        break;
      default:
    }
  }
  private museumFrame(dt: number): void {
    const l = this.input.takeLook(),
      v = this.view;
    if (!this.ui.open) v.drag(l.x, l.y, this.renderer.height);
    v.update(dt);
    this.pulse = damp(this.pulse, this.input.idle > CONFIG.museum.idleGlowAfter ? 0.6 + 0.25 * Math.sin(this.time * 1.1) : 0, 2.2, dt);
    this.museum.glow = this.pulse;
    this.museum.card.material.uniforms.uLit.value = (0.98 / this.renderer.look.exposure) * (1 + this.pulse * 0.1);
    this.museum.update(dt, this.time, v.cam);
    if (this.museumCat?.update(dt, this.time, v.cam.position) && this.leaping) {
      this.leaping = false;
      this.open();
    }
    this.hallSound.update(dt);
    this.audio.listener(v.cam.position, v.cam.getWorldDirection(this.aim));
    this.renderer.render(this.museum.scene, v.cam, this.time);
    this.invite();
  }
  private portalFrame(dt: number): void {
    const P = this.portal;
    P.update(dt, this.time, this.view);
    const npc = P.k.npc < 0.004 ? 0 : P.k.npc;
    if (npc === 0 && !this.frozen) this.frozen = this.museum.visitors.snapshot();
    this.museum.update(dt * npc, this.time, P.museumCam);
    this.hallSound.update(dt * npc);
    if (P.inside && this.state === 'PORTAL_TRANSITION' && P.t >= CONFIG.portal.revealAt) {
      this.go('INTERIOR_REVEAL');
      this.audio.place('home');
      this.audio.loop('cat_breath', 1.2, this.cat.pos);
    }
    // its crackling comes gently once the rush of air has died away: right behind it, it sounds like a broken loudspeaker
    if (P.inside) this.audio.loop('fire', smooth(7.2, 9.4, P.t), HEARTH, 'world', 2);
    if (P.k.reveal > 0 || P.inside) {
      this.cat.model.update(dt, { time: this.world.time });
      this.world.setShadowSpan(20);
      this.world.update(dt, P.cam, new THREE.Vector3(0, 0.6, 1), this.renderer.size.h);
    }
    this.audio.listener(P.inside ? P.cam.position : P.museumCam.position, this.aim.set(0, 0, -1));
    P.render(this.time);
    if (P.t >= CONFIG.portal.duration) {
      P.finish();
      if (this.state === 'PORTAL_TRANSITION') this.go('INTERIOR_REVEAL');
      this.awakening.start();
      this.go('CAT_AWAKENING');
    }
  }
  private wakeFrame(dt: number): void {
    const done = this.awakening.update(dt),
      c = this.awakening.cam;
    this.world.update(dt, c, this.cat.pos, this.renderer.size.h);
    // the first thing the cat hears is the wireless
    if (this.awakening.t > 0.8) this.audio.music('radio');
    this.audio.listener(c.position, c.getWorldDirection(this.aim));
    this.renderer.render(this.world.scene, c, this.time);
    if (done) {
      this.go('FREE_EXPLORATION');
      this.audio.museum(0, 0);
      this.hallSound.hush();
      this.audio.prepare('village');
      this.world.setShadowSpan(17);
      if (!this.save.data.visited) {
        this.save.set('visited', true);
        const text = this.input.touchUsed
          ? '왼쪽 동그라미를 밀면 걷고, 오른쪽 화면을 밀면 둘러볼 수 있어요.'
          : 'WASD나 방향키로 걷고, 화면을 끌어 둘러보세요.';
        this.lesson = { text, t: 0, from: this.cat.pos.clone() };
        this.ui.hint(text, 20);
      }
    }
  }
  /** The hint for the first steps stays until they have been taken. */
  private lesson?: { text: string; t: number; from: THREE.Vector3; rest?: number };
  private learn(dt: number): void {
    const L = this.lesson;
    if (!L || (L.t += dt) < 3) return;
    if (this.cat.pos.distanceTo(L.from) < 0.4) {
      // the first arrows of light come while he still stands there: the word is theirs, and a while later the hint returns
      if (L.rest === undefined && this.play.guide.shown && !this.save.data.led) {
        L.rest = 5;
        this.ui.clearCaption(L.text);
      } else if (L.rest && this.save.data.led && !this.ui.line && (L.rest -= dt) <= 0) {
        L.rest = 0;
        this.ui.hint(L.text, 12, true);
      }
      return;
    }
    this.ui.clearCaption(L.text);
    this.lesson = undefined;
  }
  private outside = 0;
  /** Under the moon the coat keeps some of the village's warmth, as in both gameplay references. */
  private warmCat(dt: number, on: boolean): void {
    const k = (this.outside = damp(this.outside, on ? 1 : 0, 2.5, dt)),
      m = this.cat.model.u;
    m.uFill.value.setRGB(0.15 * k, 0.066 * k, 0.024 * k);
    m.uTint.value.setRGB(lerp(1.02, 1.16, k), lerp(1.1, 1.05, k), lerp(1.24, 1.02, k));
  }
  private playFrame(dt: number): void {
    this.warmCat(dt, !this.world.inside(this.cat.pos) && Number(this.play.debug.trail) < 0.5);
    const P = this.play,
      R = this.renderer;
    P.aspect = R.width / R.height;
    P.height = R.height;
    P.update(dt);
    this.learn(dt);
    if (P.leaving && P.rig.k === 0) this.startEnding();
    const dark = Math.max(P.veil, P.rig.blink);
    if (dark > 0) R.fade = Math.max(R.fade, dark);
    const c = P.rig.cam,
      i = this.world.inside(this.cat.pos);
    const L = christmasLook();
    L.exposure *= i ? 1.08 : 1;
    for (const k of Object.keys(L) as (keyof typeof L)[]) R.look[k] = damp(R.look[k], L[k], 3, dt);
    this.world.update(dt, c, this.cat.pos, R.size.h);
    this.comb(c);
    this.world.renderReflection(c);
    R.render(this.world.scene, c, this.time);
  }
  /** As much fur as can be made out from where the lens is. */
  private comb(c: THREE.PerspectiveCamera): void {
    const d = c.position.distanceTo(this.cat.pos);
    this.cat.model.lod(d, (c.projectionMatrix.elements[5] * this.renderer.size.h) / 2 / Math.max(0.15, d - 0.45));
  }
  private endFrame(dt: number): void {
    const done = this.ending.update(dt),
      c = this.ending.cam;
    this.world.update(dt, c, this.ending.t < 13 ? this.cat.pos : c.position.clone().setY(-3), this.renderer.size.h);
    this.comb(c);
    this.audio.worldLevel(1);
    this.audio.loop('wind', 0.7);
    this.audio.music('village', 0.34 * (1 - smooth(16.5, 19.5, this.ending.t)));
    this.audio.listener(c.position, c.getWorldDirection(this.aim));
    this.renderer.fade = Math.max(this.renderer.fade, this.ending.veil);
    this.renderer.render(this.world.scene, c, this.time);
    if (done) {
      this.go('MUSEUM_RETURN');
      this.returnT = 0;
      this.view.home();
      this.museumCat.show(true);
      this.museumCat.group.visible = false;
      this.portal.startReturn();
      this.audio.loop('wind', 0);
      this.audio.music('none');
      this.save.set('endingSeen', true);
      this.ui.mode('cinema', this.input.touchUsed, true);
    }
  }
  /** 21–30 s: out through the frame, time resumes, a meow, and someone looking up at you. */
  private returnFrame(dt: number): void {
    this.returnT += dt;
    const t = this.returnT,
      P = this.portal,
      v = this.view;
    if (P.active) {
      P.update(dt, this.time, v);
      this.museum.card.material.uniforms.uCatless.value = 1;
      this.museumCat.group.visible = t > 2.4;
      this.museum.update(dt * (P.k.npc < 0.004 ? 0 : P.k.npc), this.time, P.museumCam);
      this.museumCat.update(dt, this.time, P.museumCam.position);
      if (P.k.reveal > 0 || P.inside) this.world.update(dt, P.cam, new THREE.Vector3(0, 0.6, 1), this.renderer.size.h);
      this.hallSound.update(dt * (P.k.npc < 0.004 ? 0 : P.k.npc));
      this.audio.listener(P.museumCam.position, this.aim.set(0, 0, -1));
      this.renderer.fade = Math.max(this.renderer.fade, P.shade);
      P.render(this.time);
      if (t >= 5.4) {
        P.finish();
        this.play.disband(); // nobody sees the village any more
        this.resetMuseum();
        this.museum.card.material.uniforms.uCatless.value = 1;
        v.home();
        this.museumCat.greet();
        this.ui.mode('cinema', this.input.touchUsed, true);
      }
      return;
    }
    if (t < 9) {
      this.input.takeLook();
      const k = smooth(5.7, 7.2, t);
      v.tPitch = k < 1 ? lerp(v.framing.pitch, DOWN.pitch, k) : DOWN.pitch;
      v.tYaw = k < 1 ? lerp(0, DOWN.yaw, k) : DOWN.yaw;
      const cat = this.museumCat.model;
      if (cat && t - dt < 7.6 && t >= 7.6) cat.eyesClosed = 1;
      if (cat && t - dt < 8.1 && t >= 8.1) cat.eyesClosed = 0;
      if (t - dt < 8.9 && t >= 8.9) this.ui.mode('museum', this.input.touchUsed, true);
    }
    this.museumFrame(dt);
  }
  get stats(): Record<string, unknown> {
    const i = this.renderer.gl.info;
    return {
      state: this.state,
      quality: this.quality,
      fps: Math.round(this.governor.fps),
      scale: this.renderer.dynamicScale,
      calls: i.render.calls,
      tris: i.render.triangles,
      geometries: i.memory.geometries,
      textures: i.memory.textures,
      programs: i.programs?.length,
      ready: this.ready,
      missing: this.assets.missing,
    };
  }
}
