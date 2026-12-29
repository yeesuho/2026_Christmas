import { CONFIG, type QualityName } from '../config';

/** Seen from behind the cat, or through its eyes. */
export type ViewName = 'third' | 'first';
export interface SaveData {
  v: 1;
  stars: string[];
  eggs: string[];
  endingSeen: boolean;
  endingArmed: boolean;
  muted: boolean;
  /** Carols on the radio and out in the village. */
  music: boolean;
  view: ViewName;
  /** Arrows of light lead to the next star. */
  guide: boolean;
  /** He was told what the arrows are. */
  led: boolean;
  quality: 'auto' | QualityName;
  calm: boolean;
  visited: boolean;
}
export const STAR_IDS = ['home', 'tree', 'belfry', 'forest', 'lake', 'cabin', 'trail'] as const;
export const EGG_IDS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15'] as const;
const fresh = (): SaveData => ({
  v: 1,
  stars: [],
  eggs: [],
  endingSeen: false,
  endingArmed: true,
  muted: false,
  music: true,
  view: 'third',
  guide: true,
  led: false,
  quality: 'auto',
  calm: false,
  visited: false,
});
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Discoveries and preferences. Unknown or damaged data falls back to defaults; private mode keeps working in memory. */
export class Save {
  data: SaveData;
  private store?: Store;
  constructor(store?: Store) {
    try {
      this.store = store ?? window.localStorage;
    } catch {
      this.store = undefined;
    }
    this.data = this.read();
  }
  private read(): SaveData {
    const d = fresh();
    try {
      const raw = JSON.parse(this.store?.getItem(CONFIG.storageKey) ?? 'null') as Partial<SaveData> | null;
      if (!raw || raw.v !== 1) return d;
      d.stars = [...new Set((raw.stars ?? []).filter((s) => (STAR_IDS as readonly string[]).includes(s)))];
      d.eggs = [...new Set((raw.eggs ?? []).filter((s) => (EGG_IDS as readonly string[]).includes(s)))];
      for (const k of ['endingSeen', 'endingArmed', 'muted', 'music', 'guide', 'led', 'calm', 'visited'] as const)
        if (typeof raw[k] === 'boolean') d[k] = raw[k]!;
      if (raw.quality && ['auto', 'low', 'medium', 'high', 'ultra'].includes(raw.quality)) d.quality = raw.quality;
      if (raw.view === 'first' || raw.view === 'third') d.view = raw.view;
    } catch {
      /* damaged record: start clean */
    }
    return d;
  }
  write(): void {
    try {
      this.store?.setItem(CONFIG.storageKey, JSON.stringify(this.data));
    } catch {
      /* storage full or blocked */
    }
  }
  set<K extends keyof SaveData>(k: K, v: SaveData[K]): void {
    this.data[k] = v;
    this.write();
  }
  /** Returns true only the first time. */
  addStar(id: string): boolean {
    if (this.data.stars.includes(id) || !(STAR_IDS as readonly string[]).includes(id)) return false;
    this.data.stars.push(id);
    this.write();
    return true;
  }
  addEgg(id: string): boolean {
    if (this.data.eggs.includes(id)) return false;
    this.data.eggs.push(id);
    this.write();
    return true;
  }
  get allStars(): boolean {
    return this.data.stars.length === STAR_IDS.length;
  }
  /** Clears discoveries only; sound and graphics preferences stay. */
  resetProgress(): void {
    const { muted, music, view, guide, led, quality, calm } = this.data;
    this.data = { ...fresh(), muted, music, view, guide, led, quality, calm, visited: true };
    this.write();
  }
}
