import type { Audio } from '../core/Audio';
import type { Person } from './Crowd';

/** Soles and voices: which recording a visitor walks on, how heavy, how high. */
const SHOES: Record<string, [name: string, gain: number, rate: number]> = {
  man: ['hall_shoes', 1, 0.96],
  staff: ['hall_shoes', 0.9, 1.02],
  elder: ['hall_shoes', 0.75, 0.9],
  woman1: ['hall_shoes', 0.7, 1.14],
  woman2: ['hall_heels', 1, 1],
  child: ['hall_shoes', 0.5, 1.3],
};
/** Seconds of the photographer's gesture at which the phone is steady. */
const CLICKS = [2.7, 5.1];

/** Finds the moments at which feet meet the floor. */
export class Footfalls {
  private last: number[] = [];
  /** Calls `down` for every foot that has landed since the previous frame. */
  update(
    people: readonly { seated: boolean; gait: { feet: readonly { u: number; age: number }[] } }[],
    down: (person: number, foot: number) => void,
  ): void {
    for (let i = 0; i < people.length; i++) {
      if (people[i].seated) continue;
      for (let k = 0; k < 2; k++) {
        const f = people[i].gait.feet[k],
          j = i * 2 + k,
          age = f.u >= 0 ? 1e3 : f.age; // in the air it is as old as can be
        if (age < (this.last[j] ?? age)) down(i, k);
        this.last[j] = age;
      }
    }
  }
}

/** What one hears of the people in the hall: feet when they touch the floor, coats, a phone, and talk where somebody is talking. */
export class HallSound {
  private feet = new Footfalls();
  private rustle = 4;
  private clock = 0;
  private at = { x: 0, y: 0, z: 0 };
  /** The middle of the hall behind whoever looks at the painting, and the room next door. */
  private hall = { x: -0.6, y: 1.7, z: 6.4 };
  private door = { x: 9.4, y: 1.6, z: 5 };
  private people: Person[] = [];
  private talker?: Person;
  private camera?: Person;
  constructor(
    private audio: Audio,
    private visitors: { list: readonly { person: Person }[] },
  ) {}
  private spot(x: number, y: number, z: number): { x: number; y: number; z: number } {
    this.at.x = x;
    this.at.y = y;
    this.at.z = z;
    return this.at;
  }
  private step = (i: number, k: number): void => {
    const p = this.people[i],
      f = p.gait.feet[k],
      [name, gain, rate] = SHOES[p.cast.model] ?? SHOES.man,
      // a shift of weight is a whisper, a stride is a step
      v = Math.min(1, p.speed / 0.8),
      own = 0.97 + 0.06 * ((p.id * 0.37) % 1);
    this.audio.play(name, {
      at: this.spot(f.x, 0.03, f.z),
      gain: 1.3 * gain * (0.15 + 0.85 * v),
      rate: rate * own,
      bus: 'museum',
      ref: 2.4,
    });
  };
  /** `dt` runs with the clock of the hall: nothing happens while the painting holds time still. */
  update(dt: number): void {
    const A = this.audio;
    const list = this.visitors.list;
    if (this.people.length !== list.length) {
      this.people = list.map((v) => v.person);
      this.talker = this.people.find((p) => p.at.clip === 'talk');
      this.camera = this.people.find((p) => p.cast.phone);
    }
    A.loop('hall_bed', 1, this.hall, 'museum', 6);
    A.loop('hall_near', 0.9, this.door, 'museum', 4);
    this.feet.update(this.people, this.step);
    const t = this.talker,
      ph = this.camera;
    if (t) A.loop('hall_whisper', t.path ? 0 : 1, this.spot(t.x, 1.55, t.z), 'museum', 1.6);
    if (dt <= 0) return;
    this.rustle -= dt;
    if (this.rustle < 0) {
      this.rustle = 3 + Math.random() * 7;
      // coats are heard when their owners move
      const busy = this.people.filter((p) => p.speed > 0.3 || Math.abs(p.turn) > 0.3 || p.clip === 'talk');
      const p = busy[Math.floor(Math.random() * busy.length)];
      if (p) A.play('coat_rustle', { at: this.spot(p.x, 1.1, p.z), gain: 0.7 + Math.random() * 0.4, bus: 'museum', ref: 1.6 });
    }
    if (ph && !ph.path && ph.at.clip === 'photo') {
      const now = ph.clock % 12;
      for (const c of CLICKS)
        if (this.clock < c && now >= c && now - this.clock < 1)
          A.play('phone_shutter', { at: this.spot(ph.x, 1.5, ph.z), bus: 'museum', ref: 1.8 });
      this.clock = now;
    }
  }
  /** The door of the painting has closed behind us. */
  hush(): void {
    for (const id of ['hall_bed', 'hall_near', 'hall_whisper']) this.audio.loop(id, 0);
  }
}
