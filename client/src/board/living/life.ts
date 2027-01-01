// Everything small that lives on the map: smoke, lamps and fires, leaves, fireflies, chickens,
// birds and the falling rain. Drawn anew every frame from the time (and a little chance that is
// always the same for the same thing), on a stage of its own (fx/stage.ts). Slow, each in its own
// time, and never where the party can't look: `sees` is asked for each of them.

import type { Texture } from 'pixi.js';
import { dist, type Point } from '../../../../shared/geometry.ts';
import { pointInPoly } from '../../../../shared/shapes.ts';
import { UNIT } from '../fx/table.ts';
import { between, clamp, luck, mix, mixColour, type Stage } from '../fx/stage.ts';
import type { Alive, Cut, Flame, Hen, Villager } from './ground.ts';
import { lengthOf, type Walk } from './walks.ts';
import { contactShadow } from '../spots.ts';
import { picture } from './pictures.ts';

/** Which way the wind blows (to the right and a little up, as the smoke always has). */
const WIND = { x: 0.94, y: -0.34 };
/** A villager's stroll, squares a second (about a person's own pace), and how long they take to fade. */
const PACE = 0.9;
const FADE = 0.8;
/** One step, squares: the sway and the bob go with the ground covered. */
const STRIDE = 0.55;
/** Seconds the map must have stood painted before anyone sets off, and between one and the next. */
const STILL = 0.4;
const APART = 0.4;
/** A map that never comes to rest (someone keeps moving it) doesn't hold them for ever. */
const LONGEST = 8;
/** Seconds someone on an errand stays there. */
const PAUSE = 6;

/** This moment on the map. */
export interface Now {
  t: number;
  /** The part of the map on screen (squares). */
  view: { x0: number; y0: number; x1: number; y1: number };
  /** Lamps lit (0 to 1), the sun's shadows, and whether it is night. */
  lamps: number;
  shadow: { dx: number; dy: number; alpha: number };
  night: boolean;
  rain: number;
  /** The party has seen this spot, or (`now`, for what walks and flies there) sees it at this moment. */
  sees: (p: Point, now?: boolean) => boolean;
  /** The light of the hour somewhere. */
  light: (x: number, y: number) => number;
  /** Fires burning in the open, and the lit windows and doors (their panes). */
  fires: (Point & { r: number })[];
  panes: Point[];
  /** Rooms one looks into: no rain in there. */
  open: Point[][];
  /** Creatures walking about. */
  folk: Point[];
  /** Villagers who have stepped out of the scenery. */
  gone: Set<string>;
  /** How many of everything (1: a big screen). */
  much: number;
  smoke: Texture | null;
  /** The map is painted with everything on it. */
  still: boolean;
  /** This screen can't keep up with people walking. */
  fade: boolean;
  /** The server's clock (ms), whether there is a fight, and whether this screen is too slow for errands. */
  clock: number;
  fight: boolean;
  slow: boolean;
}

const turnTo = (from: number, to: number, k: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * k;
const soft = (k: number) => k * k * (3 - 2 * k);

/** How a hen or a cat goes about: seconds between moves, squares a second, how often it stays put. */
interface Gait {
  long: number;
  more: number;
  pace: number;
  stays: number;
  rock: number;
  step: number;
  pecks: boolean;
}
const HEN: Gait = { long: 5.5, more: 4.5, pace: 0.62, stays: 0.3, rock: 0.09, step: 21, pecks: true };
const CAT: Gait = { long: 15, more: 12, pace: 0.5, stays: 0.6, rock: 0.05, step: 9, pecks: false };

/** Something that is born, lives a while and is born again elsewhere. */
interface Brief extends Point {
  born: number;
  lasts: number;
  seed: number;
}

export class Life {
  private leaves: Brief[] = [];
  private flies: Brief[] = [];
  /** Flocks that were startled: when, and in which of their rounds. */
  private startled = new Map<number, { round: number; at: number }>();
  private born = 0;

  private S: Stage;
  private alive: Alive;
  hens: (Texture | null)[];
  cats: (Texture | null)[];
  folk: (Texture | null)[];
  /** Villagers on their way (`since`: when they set off). */
  walks: (Walk & { pic?: Cut; tex?: Texture })[] = [];
  private last = 0;
  private calm = 0;
  private waited = 0;
  /** Someone is on the way, on their feet: the map is drawn more often for them. */
  walking = false;
  /** Someone is on the way to where the day takes them: trees and water are held still for that. */
  holding = false;

  constructor(S: Stage, alive: Alive) {
    this.S = S;
    this.alive = alive;
    this.hens = alive.hens.map(() => null);
    this.cats = alive.cats.map(() => null);
    this.folk = alive.folk.map(() => null);
  }

  draw(n: Now) {
    const { S, alive } = this;
    const inView = (p: Point, r: number) => p.x > n.view.x0 - r && p.x < n.view.x1 + r && p.y > n.view.y0 - r && p.y < n.view.y1 + r;
    S.begin();
    S.dim = 0xffffff;
    // (what is under a roof shows only while one looks in)
    const shows = (p: Point & { inside?: boolean }) => !p.inside || n.open.some((poly) => pointInPoly(p, poly));
    if (alive.drift) this.drift(alive.drift, n);
    if (!n.night) alive.hens.forEach((h, i) => inView(h, 3) && this.walker(h, this.hens[i], i, HEN, n));
    alive.cats.forEach((c, i) => inView(c, 3) && shows(c) && this.walker(c, this.cats[i], i + 500, CAT, n));
    const coming = new Set<string>();
    // (after a rest they go on from where they were)
    // (and a held-up frame moves them on only a little, as it does a token)
    const dt = Math.min(Math.max(0, n.t - (this.last || n.t)), 0.05);
    this.last = n.t;
    // Nobody sets off until every way is known and the map has been painted again; then one by one.
    const due = this.walks.filter((w) => w.t === undefined && !w.errand);
    if (due.length) {
      this.calm = n.still ? this.calm + dt : 0;
      this.waited += dt;
      if (due.every((w) => w.route) && (this.calm >= STILL || this.waited >= LONGEST)) {
        due.forEach((w, i) => (w.t = -APART * i));
        this.waited = 0;
      }
    }
    this.walking = this.holding = false;
    this.walks = this.walks.filter((w) => (w.errand ? this.onErrand(w, dt, n) : this.onTheWay(w, dt, n)) || !(w.done = true));
    // (an errand not begun yet leaves them where they are)
    for (const w of this.walks) if (w.key && !(w.errand && n.clock < w.errand)) coming.add(w.key);
    alive.folk.forEach((v, i) => inView(v, 2) && shows(v) && !n.gone.has(v.key) && !coming.has(v.key) && this.villager(v, this.folk[i], i, n));
    alive.flames.forEach((f, i) => inView(f, 2) && shows(f) && n.sees(f) && this.flame(f, i, n));
    this.leavesFall(n, inView);
    for (const [i, c] of alive.chimneys.entries()) if (inView(c, 5) && n.sees(c)) this.smoke(c, i, c.busy, n);
    if (n.lamps > 0.3) {
      alive.lamps.forEach((l, i) => inView(l, 4) && n.sees(l) && this.lamp(l, i, n));
      n.panes.forEach((p, i) => luck(i, 71) < 0.45 && inView(p, 1) && n.sees(p) && S.glow(p.x * UNIT, p.y * UNIT, 34, 0xff9a48, 0.16 * n.lamps * this.waver(n.t, i + 40)));
      this.fireflies(n, inView);
    }
    n.fires.forEach((f, i) => inView(f, 6) && n.sees(f) && this.fire(f, i, n));
    if (!n.night) alive.birds.forEach((b, i) => (inView(b.ground, 12) ? this.flock(b, i, n) : undefined));
    if (n.rain > 0.02) this.rain(n);
    S.dim = 0xffffff;
    S.end();
  }

  /** A flame's breath, 0 to 1: slow, with a quick shiver now and then. */
  private waver(t: number, i: number) {
    if (this.S.calm) return 0.55;
    const shiver = clamp(Math.sin(t * 0.83 + i * 2.4) * 3 - 1.9);
    return clamp(0.55 + 0.16 * Math.sin(t * 3.1 + i * 1.9) + 0.12 * Math.sin(t * 7.3 + i * 4.1) + 0.22 * shiver * Math.sin(t * 17 + i));
  }

  private smoke(c: Point, seed: number, busy: number, n: Now) {
    const { S } = this;
    const count = Math.round(mix(5, 11, n.much));
    const tex = n.smoke ?? 'puff12';
    for (let i = 0; i < count; i++) {
      const life = n.t / 8.5 + i / count + luck(seed, 3);
      const p = life % 1;
      const own = luck(i * 31 + Math.floor(life), seed);
      // (it climbs out of the chimney, then the wind takes it)
      const far = 0.1 + 0.6 * p + 4 * p ** 1.6 * (0.7 + 0.6 * own);
      const side = (Math.sin(n.t * 0.41 + p * 4 + seed * 2) * 0.5 + (own - 0.5) * 1.3) * p;
      const [x, y] = [c.x + WIND.x * far - WIND.y * side, c.y + WIND.y * far + WIND.x * side];
      const w = (0.42 + 2.1 * p ** 0.8) * UNIT * (0.85 + 0.3 * own);
      const a = busy * (n.night ? 0.4 : 0.62) * Math.min(1, p * 9) * (1 - p) ** 1.7;
      const rot = own * 6.28 + p * (own - 0.5) * 2.4;
      if (n.much > 0.5 && i % 2 && !n.night) S.s('shadow', tex, (x + n.shadow.dx * 2.2) * UNIT, (y + n.shadow.dy * 2.2) * UNIT, { w: w * 1.1, a: a * 0.4 * n.shadow.alpha, rot, tint: 0x1c2030 });
      S.s('low', tex, x * UNIT, y * UNIT, { w, a, rot, tint: n.night ? 0xc9bfae : mixColour(0xb9b6b2, 0xeae9e6, p * 2) });
    }
  }

  private lamp(l: Point, i: number, n: Now) {
    const { S } = this;
    const [X, Y] = [l.x * UNIT, l.y * UNIT];
    const k = n.lamps * (0.72 + 0.5 * this.waver(n.t, i));
    S.light(X, Y, 172, 0xffb468, 0.42 * k);
    S.glow(X, Y, 44, 0xff8a34, 0.26 * k);
    S.glow(X, Y, 11, 0xffb878, 0.6 * k);
    S.glow(X, Y, 4.5, 0xffe9cf, 0.85 * k);
    // Two moths, round and round.
    if (n.much > 0.5 && n.rain < 0.3)
      for (const m of [1, 2]) {
        const w = n.t * (1.5 + 0.4 * luck(i, m)) + m * 2.3 + i;
        const r = 15 + 9 * Math.sin(w * 0.73 + m) + 5 * Math.sin(w * 2.9);
        S.s('fx', 'soft', X + Math.cos(w) * r, Y + Math.sin(w * 1.13) * r * 0.85, { w: 4.5, sx: 0.5 + 0.5 * Math.abs(Math.sin(n.t * 19 + m)), a: 0.55 * k, tint: 0xffe6bc, add: true });
      }
  }

  private fire(f: Point & { r: number }, i: number, n: Now) {
    const { S } = this;
    const [X, Y] = [f.x * UNIT, f.y * UNIT];
    const w = this.waver(n.t, i + 11);
    const lit = Math.max(0.3, n.lamps);
    S.light(X, Y, f.r * UNIT * 0.62, 0xff9d4e, lit * (0.18 + 0.38 * w));
    S.glow(X, Y, 46, 0xff7a28, 0.3 * lit * (0.6 + 0.6 * w));
    // Tongues that rise, lean with the wind and go out, one after another.
    const flames = ['fire2', 'fire7', 'fire5', 'fire8', 'small3'];
    for (let q = 0; q < 6; q++) {
      const life = n.t * (S.calm ? 0.4 : 0.9) + q / 6;
      const p = life % 1;
      const own = luck(q + 17 * Math.floor(life), i);
      S.s('fx', flames[Math.floor(own * 5)], X + (own - 0.5) * 12 + p * 7, Y - p * 9, { w: 25 * (0.7 + 0.5 * own) * (1 - 0.35 * p), a: 0.8 * Math.sin(Math.PI * p), rot: own * 6.28, own: true, add: q % 2 === 0 });
    }
    for (let q = 0; q < 5 * n.much; q++) {
      const life = n.t / (1.6 + luck(q, 8)) + luck(q, i);
      const p = life % 1;
      const own = luck(q + 13 * Math.floor(life), i + 5);
      if (own < 0.45) S.s('fx', 'soft', X + (own - 0.2) * 30 + p * 40, Y - p * 34 + Math.sin(p * 9 + q) * 5, { w: 4, a: 0.9 * (1 - p), tint: 0xffb050, add: true });
    }
  }

  /** The list with whoever's time is over born again, by `next` (null: not now). */
  private keep(list: Brief[], most: number, t: number, next: (seed: number) => Omit<Brief, 'seed'> | null) {
    for (let i = 0; i < list.length; ) if (t > list[i].born + list[i].lasts || list[i].born > t + 60) list.splice(i, 1);
      else i++;
    while (list.length < most) {
      const seed = ++this.born;
      const made = next(seed);
      if (!made) break;
      list.push({ ...made, seed });
    }
  }

  private leavesFall(n: Now, inView: (p: Point, r: number) => boolean) {
    const { S } = this;
    const near = this.alive.trees.filter((t) => inView(t, 3));
    this.keep(this.leaves, near.length ? Math.round(n.much * Math.min(16, 3 + near.length * 0.7)) : 0, n.t, (seed) => {
      const tree = near[Math.floor(luck(seed, 1) * near.length)];
      const a = luck(seed, 2) * 6.28;
      return { x: tree.x + Math.cos(a) * tree.r * 0.8, y: tree.y + Math.sin(a) * tree.r * 0.8, born: n.t + luck(seed, 3) * 9, lasts: 11 + 5 * luck(seed, 4) };
    });
    const tex = picture('leaf');
    for (const l of this.leaves) {
      const p = (n.t - l.born) / l.lasts;
      if (p < 0) continue;
      // (it falls for two thirds of its time, then lies there and is gone)
      const fall = clamp(p / 0.66);
      const own = luck(l.seed, 5);
      const far = (3.2 + 5.5 * own) * (0.7 * fall + 0.3 * soft(fall));
      const swing = Math.sin(fall * 13 + own * 6) * 0.5 * (1 - fall * 0.6);
      const high = 1.7 * (1 - fall) ** 1.3;
      const x = l.x + WIND.x * far - WIND.y * swing;
      const y = l.y + WIND.y * far + WIND.x * swing + fall * 0.6;
      if (!n.sees({ x, y })) continue;
      const rot = own * 6.28 + fall * (own - 0.5) * 16;
      const flip = fall < 1 ? 0.35 + 0.65 * Math.abs(Math.cos(fall * 15 + own * 4)) : 0.9;
      const a = Math.min(1, p * 14) * (1 - between(p, 0.86, 1));
      const w = 8.5 + 4 * luck(l.seed, 6);
      S.s('shadow', tex, (x + n.shadow.dx * high + 0.02) * UNIT, (y + n.shadow.dy * high + 0.03) * UNIT, { w, sy: flip, rot, a: 0.42 * a, tint: 0x10120c });
      S.s('low', tex, x * UNIT, y * UNIT, { w: w * (1 + 0.12 * high), sy: flip, rot, a, tint: [0x8a9a3e, 0xa88a3a, 0x9c6a30, 0x6f8438][l.seed % 4] });
    }
  }

  private fireflies(n: Now, inView: (p: Point, r: number) => boolean) {
    const { S } = this;
    const near = this.alive.dusk.filter((p) => inView(p, 0));
    this.keep(this.flies, n.rain > 0.1 ? 0 : Math.round(Math.min(near.length * 0.9, 40 * n.much)), n.t, (seed) => {
      const p = near[Math.floor(luck(seed, 1) * near.length)];
      return { x: p.x, y: p.y, born: n.t + luck(seed, 3) * 5, lasts: 9 + 8 * luck(seed, 4) };
    });
    for (const f of this.flies) {
      const age = n.t - f.born;
      if (age < 0) continue;
      const [q, r] = [luck(f.seed, 6) * 9, luck(f.seed, 7)];
      const x = f.x + 0.75 * Math.sin(age * (0.33 + 0.2 * r) + q) + 0.3 * Math.sin(age * 0.97 + q * 2);
      const y = f.y + 0.6 * Math.cos(age * (0.29 + 0.2 * r) + q * 1.7) + 0.3 * Math.sin(age * 0.71 + q);
      if (!n.sees({ x, y })) continue;
      // (it lights up quickly and dies away slowly, never all at once)
      const beat = (age / (2.4 + 2 * r) + r) % 1;
      const k = clamp(beat / 0.1) * Math.exp(-Math.max(0, beat - 0.1) * 4.2) * between(age, 0, 1.5) * (1 - between(age, f.lasts - 1.5, f.lasts));
      S.glow(x * UNIT, y * UNIT, 34, 0x9fc83c, 0.2 * k);
      S.glow(x * UNIT, y * UNIT, 9.5, 0xc4ec58, 0.75 * k);
      S.glow(x * UNIT, y * UNIT, 3.2, 0xf6ffc4, k);
    }
  }

  /** A hen or a cat: it stands or sits a while, looking about, then goes to another of its spots. */
  private walker(h: Hen, tex: Texture | null, i: number, gait: Gait, n: Now) {
    const { S } = this;
    if (!tex) return;
    const long = gait.long + gait.more * luck(i, 21);
    const time = n.t + luck(i, 22) * 40;
    const slot = Math.floor(time / long);
    // (in the rain they stay where they are)
    const spot = (k: number) => (h.spots.length < 2 || luck(k, i + 300) < gait.stays ? null : Math.floor(luck(k, i + 90) * h.spots.length));
    const where = (k: number): Point => {
      for (let q = k; q > k - 5; q--) {
        const s = spot(q);
        if (s !== null) return h.spots[s];
      }
      return h.spots[0];
    };
    const [from, to] = [where(slot - 1), where(slot)];
    const d = Math.hypot(to.x - from.x, to.y - from.y);
    const u = time - slot * long;
    const facing = (a: Point, b: Point, k: number) => (Math.hypot(b.x - a.x, b.y - a.y) > 0.05 ? Math.atan2(b.y - a.y, b.x - a.x) : luck(k, i + 7) * 6.28);
    const goes = clamp((u - 0.5) / Math.max(0.01, d / gait.pace));
    const walks = goes > 0 && goes < 1;
    let look = turnTo(facing(where(slot - 2), from, slot - 1), facing(from, to, slot), soft(clamp(u / 0.6)));
    // Standing: it looks about, and picks at the ground.
    let peck = 0;
    if (!walks) {
      const g = Math.floor(time / 1.4);
      const turn = (k: number) => (luck(k, i + 50) - 0.5) * 1.1;
      look += mix(turn(g - 1), turn(g), soft(clamp(((time % 1.4) / 1.4) * 4))) * clamp(u - 0.6);
      const q = time * 2.3;
      if (gait.pecks && luck(Math.floor(q), i + 61) > 0.52) peck = Math.sin(Math.PI * (q % 1)) ** 2;
    }
    // (walking, it goes in little pushes, and rocks)
    const push = walks && gait.pecks ? goes * d + 0.025 * Math.sin(goes * d * 21) : goes * d;
    const x = from.x + ((to.x - from.x) * push) / (d || 1) + Math.cos(look) * 0.055 * peck;
    const y = from.y + ((to.y - from.y) * push) / (d || 1) + Math.sin(look) * 0.055 * peck;
    if (!n.sees({ x, y }, true)) return;
    const rock = walks ? gait.rock * Math.sin(goes * d * gait.step) : 0;
    // (sitting, one sees it breathe)
    const breath = walks || gait.pecks ? 0 : 0.03 * Math.sin(n.t * 2.1 + i);
    const w = h.pic.w * UNIT;
    const len = h.pic.h * UNIT;
    S.s('shadow', 'soft', (x + 0.03 + n.shadow.dx * 0.1) * UNIT, (y + 0.05 + n.shadow.dy * 0.1) * UNIT, { w: w * 1.7, sy: (len / w) * 0.85, rot: look - Math.PI / 2, a: 0.55, tint: 0x0c0e08 });
    S.s('low', tex, x * UNIT, y * UNIT, { w: w * (1 + breath), sy: 1 - 0.1 * peck, rot: look - Math.PI / 2 + rock });
  }

  /**
   * Someone busy where they stand: one picture from above, so they turn, lean and shift a step.
   * A smith turns to the anvil and strikes it, and sparks fly. Only while someone sees them;
   * from memory they stand as still as the map's own pictures.
   */
  private villager(v: Villager, tex: Texture | null, i: number, n: Now) {
    const { S } = this;
    if (!tex || !n.sees(v)) return;
    let { x, y } = v;
    let rot = v.a;
    let lean = 0;
    let struck = -1;
    if (n.sees(v, true)) {
      // (a new thing to do every few seconds, each in their own time)
      const time = n.t / (3.5 + 3 * luck(i, 141)) + luck(i, 142);
      const slot = Math.floor(time);
      const k = soft(clamp((time - slot) * 3));
      const pose = (q: number) => ({ turn: (luck(q, i + 143) - 0.5) * 1.3, step: luck(q, i + 144) < 0.35 ? 0.16 : 0 });
      const [was, is] = [pose(slot - 1), pose(slot)];
      const step = mix(was.step, is.step, k);
      // (a picture that isn't turned looks down the map, and `a` is how far it is turned)
      rot = v.anvil ? Math.atan2(v.anvil.y - v.y, v.anvil.x - v.x) - Math.PI / 2 + 0.12 * mix(was.turn, is.turn, k) : v.a + mix(was.turn, is.turn, k);
      const [fx, fy] = [-Math.sin(rot), Math.cos(rot)];
      if (v.anvil) {
        // (three blows, then a look at the work)
        const beat = (n.t * 1.25 + luck(i, 145) * 7) % 5;
        const q = beat % 1;
        if (beat < 3) {
          lean = q < 0.6 ? -0.05 * soft(q / 0.6) : 0.13 * (1 - between(q, 0.72, 1));
          if (q >= 0.62) struck = (q - 0.62) / 0.38;
        }
      } else lean = 0.03 * Math.sin(n.t * 1.1 + i * 2.3) + step;
      x += fx * lean;
      y += fy * lean;
    }
    this.contact(x, y, 1, n);
    S.dim = n.light(v.x, v.y);
    S.s('low', tex, x * UNIT, y * UNIT, { w: v.pic.w * UNIT * (1 + 0.015 * Math.sin(n.t * 1.9 + i)), rot });
    S.dim = 0xffffff;
    if (struck >= 0 && v.anvil) {
      const [X, Y] = [v.anvil.x * UNIT, v.anvil.y * UNIT];
      S.glow(X, Y, 22, 0xffa040, 0.55 * (1 - struck));
      for (let q = 0; q < 7; q++) {
        const a = luck(q, i + 150) * 6.28;
        const far = (8 + 30 * luck(q, i + 151)) * struck;
        S.s('fx', 'soft', X + Math.cos(a) * far, Y + Math.sin(a) * far, { w: 4, a: 1 - struck, tint: 0xffd070, add: true });
      }
    }
  }

  /** Someone on the way to where the day takes them: one picture, strolling with a swaying step. Whether they are still going. */
  private onTheWay(w: Life['walks'][number], dt: number, n: Now) {
    if (w.key && n.gone.has(w.key)) return false;
    if (w.t !== undefined) w.t += dt;
    // (a screen that can't keep up shows no walking: they fade away here and in there)
    if (n.fade && w.route?.way) Object.assign(w, { route: { way: null, jump: true }, from: w.at ?? w.from, out: false, t: w.t === undefined ? undefined : Math.min(w.t, 0) });
    if (w.t === undefined || w.t < 0 || !w.route) {
      if (!w.out) this.stroller(w, w.from, w.look ?? w.f.a, 1, n);
      return true;
    }
    const { way, jump } = w.route;
    const legs = way ? way.slice(1).map((p, i) => dist(way[i], p)) : [];
    // (no way there: they stand for the moment it takes to fade)
    const walked = way ? legs.reduce((a, b) => a + b, 0) / PACE : w.out ? 0 : FADE;
    if (w.t < walked) {
      const gone = w.t * PACE;
      let far = gone;
      let i = 0;
      while (i < legs.length - 1 && far > legs[i]) far -= legs[i++];
      const [a, b] = way ? [way[i], way[i + 1]] : [w.from, w.from];
      const k = way ? far / (legs[i] || 1) : 0;
      const alpha = Math.min(1, w.out ? w.t / FADE : 1, jump ? (walked - w.t) / FADE : 1);
      w.at = { x: mix(a.x, b.x, k), y: mix(a.y, b.y, k) };
      // (they turn into the way they go, and roll from foot to foot)
      const heading = way ? Math.atan2(b.y - a.y, b.x - a.x) - Math.PI / 2 : w.f.a;
      this.stepping(w, heading, way ? gone : 0, alpha, dt, n);
      this.walking ||= !!way;
      this.holding ||= !!way;
      return true;
    }
    const since = (w.t - walked) / FADE;
    if (!jump || !w.key || since >= 1) return false;
    this.stroller(w, w.to, w.f.a, since, n);
    return true;
  }

  /** One step of the way: they turn into the way they go, and roll from foot to foot. */
  private stepping(w: Life['walks'][number], heading: number, gone: number, alpha: number, dt: number, n: Now) {
    const at = w.at!;
    w.look = turnTo(w.look ?? w.f.a, heading, Math.min(1, dt * 10));
    const step = Math.sin((gone / STRIDE) * Math.PI);
    const side = 0.05 * step;
    this.stroller(w, { x: at.x + Math.cos(w.look) * side, y: at.y + Math.sin(w.look) * side }, w.look + 0.17 * step, alpha, n, 0.08 * Math.abs(step));
  }

  /**
   * An errand, there and back, by the server's clock: whoever comes to the map halfway through
   * sees them where they should be by then. A fight sends them home. Whether it is still on.
   */
  private onErrand(w: Life['walks'][number], dt: number, n: Now) {
    const way = w.route!.way!;
    const t = (n.clock - w.errand!) / 1000;
    if (n.gone.has(w.key!) || n.slow) return false;
    if (n.fight) {
      if (t < 0) return false;
      w.home ??= n.clock;
    }
    if (t < 0) return true;
    if (w.home !== undefined) {
      const since = (n.clock - w.home) / 1000 / FADE;
      if (since < 1) this.stroller(w, w.at ?? w.from, w.look ?? w.f.a, 1 - since, n);
      else this.stroller(w, w.from, w.f.a, Math.min(1, since - 1), n);
      return since < 2;
    }
    const total = lengthOf(way);
    const there = total / PACE;
    if (t >= 2 * there + PAUSE) return false;
    const back = t > there + PAUSE;
    const gone = back ? total - (t - there - PAUSE) * PACE : Math.min(t * PACE, total);
    let far = gone;
    let i = 1;
    while (i < way.length - 1 && far > dist(way[i - 1], way[i])) far -= dist(way[i - 1], way[i++]);
    const [a, b] = [way[i - 1], way[i]];
    const k = far / (dist(a, b) || 1);
    w.at = { x: mix(a.x, b.x, k), y: mix(a.y, b.y, k) };
    const heading = Math.atan2(b.y - a.y, b.x - a.x) + (back ? Math.PI / 2 : -Math.PI / 2);
    if (t > there && !back) {
      this.stroller(w, w.at, w.look ?? w.f.a, 1, n);
    } else {
      this.stepping(w, heading, gone, 1, dt, n);
      this.walking = true;
    }
    return true;
  }

  /** Whoever is out on an errand at about `p`, and where exactly. */
  walkerAt(p: Point) {
    const near = this.walks.filter((w) => w.errand && w.at && w.home === undefined && dist(w.at, p) < 0.7).sort((a, b) => dist(a.at!, p) - dist(b.at!, p))[0];
    return near ? { home: { x: near.f.x, y: near.f.y }, at: near.at! } : null;
  }

  /** Whether whoever lives at `home` is out on an errand. */
  isOut(home: Point) {
    return this.walks.some((w) => w.errand && w.at && w.f.x === home.x && w.f.y === home.y);
  }

  private stroller(w: Life['walks'][number], at: Point, rot: number, alpha: number, n: Now, bob = 0) {
    const { S } = this;
    if (!w.tex || !w.pic || !n.sees(at, true)) return;
    this.contact(at.x, at.y, alpha, n);
    S.dim = n.light(at.x, at.y);
    S.s('low', w.tex, at.x * UNIT, at.y * UNIT, { w: w.pic.w * UNIT * (1 + bob), rot, a: alpha });
    S.dim = 0xffffff;
  }

  /** The soft shadow under someone's feet, the same as a token's. */
  private contact(x: number, y: number, alpha: number, n: Now) {
    const { dx, dy, alpha: sun } = n.shadow;
    this.S.s('shadow', contactShadow(), (x + 0.03 + dx * 0.18) * UNIT, (y + 0.03 + dy * 0.18) * UNIT, { w: 1.05 * UNIT, sy: 0.97 / 1.05, a: alpha * Math.min(1, sun / 0.55) });
  }

  /** The flames of a room: a hearth's and a forge's, or a candle's. */
  private flame(f: Flame, i: number, n: Now) {
    const { S } = this;
    const [X, Y] = [f.x * UNIT, f.y * UNIT];
    const w = this.waver(n.t, i + 61);
    if (f.kind === 'candle') {
      S.glow(X, Y, 26, 0xffa850, 0.14 + 0.22 * w);
      S.glow(X, Y, 5, 0xffe6b0, 0.35 + 0.6 * w);
      return;
    }
    S.glow(X, Y, 82, 0xff7a28, 0.1 + 0.2 * w);
    const flames = ['fire2', 'fire7', 'fire5', 'fire8', 'small3'];
    for (let q = 0; q < 2 + Math.round(3 * n.much); q++) {
      const life = n.t * (S.calm ? 0.4 : 1) + q / 5;
      const p = life % 1;
      const own = luck(q + 17 * Math.floor(life), i + 9);
      S.s('fx', flames[Math.floor(own * 5)], X + (own - 0.5) * 22, Y + (luck(q, i) - 0.5) * 10 - p * 5, { w: 19 * (0.7 + 0.5 * own) * (1 - 0.35 * p), a: 0.75 * Math.sin(Math.PI * p), rot: own * 6.28, own: true, add: q % 2 === 0 });
    }
  }

  /** Snow or sand lifted by the wind: thin veils that race along the ground, each patch of land in its own time. */
  private drift(kind: 'snow' | 'desert', n: Now) {
    const { S } = this;
    const LAND = 6;
    const { x0, y0, x1, y1 } = n.view;
    // (zoomed far out, fewer for the same land)
    const share = n.much / Math.max(1, ((x1 - x0) * (y1 - y0)) / (LAND * LAND * 40));
    const [tint, strong] = kind === 'snow' ? [0xffffff, 0.75] : [0xe2c48c, 0.6];
    const rot = Math.atan2(WIND.y, WIND.x);
    for (let cx = Math.floor(x0 / LAND) - 1; cx * LAND < x1; cx++)
      for (let cy = Math.floor(y0 / LAND); (cy - 1) * LAND < y1; cy++) {
        const id = cx * 4099 + cy;
        if (luck(id, 91) > share) continue;
        const life = n.t / (3.5 + 3 * luck(id, 92)) + luck(id, 93);
        const p = life % 1;
        const own = id + 977 * Math.floor(life);
        // (and lulls between)
        if (luck(own, 94) > 0.7) continue;
        const x = (cx + luck(own, 95)) * LAND + WIND.x * p * 7;
        const y = (cy + luck(own, 96)) * LAND + WIND.y * p * 7;
        if (!n.sees({ x, y }) || n.open.some((poly) => pointInPoly({ x, y }, poly))) continue;
        const a = Math.sin(Math.PI * p);
        S.dim = n.light(x, y);
        S.s('low', 'soft', x * UNIT, y * UNIT, { w: UNIT * (2.6 + 1.6 * luck(own, 97)), sy: 0.22, rot, a: strong * a, tint });
        for (let q = 0; q < 7 * n.much; q++) {
          const back = (luck(q, own) - 0.5) * 3.4;
          const side = (luck(q, own + 1) - 0.5) * 0.9 + 0.12 * Math.sin(n.t * 3 + q);
          S.s('low', 'soft', (x + WIND.x * back - WIND.y * side) * UNIT, (y + WIND.y * back + WIND.x * side) * UNIT, { w: 4 + 3 * luck(q, own + 2), a: 0.85 * a, tint });
        }
      }
    S.dim = 0xffffff;
  }

  private flock(b: Alive['birds'][number], i: number, n: Now) {
    const { S } = this;
    const every = 52 + 34 * luck(i, 31);
    const time = n.t + luck(i, 32) * every;
    const round = Math.floor(time / every);
    const u = time - round * every;
    const stays = 20 + 14 * luck(round, i + 33);
    let leaves = 4 + stays;
    const near = n.rain > 0.15 || n.folk.some((f) => Math.hypot(f.x - b.ground.x, f.y - b.ground.y) < 3.1);
    const was = this.startled.get(i);
    if (was?.round === round) leaves = Math.min(leaves, was.at);
    else if (near && u < leaves) this.startled.set(i, { round, at: (leaves = u) });
    if (u > leaves + 6) return;
    const count = Math.round((4 + 4 * luck(round, i + 34)) * mix(0.5, 1, n.much));
    for (let q = 0; q < count; q++) {
      const [r1, r2, r3] = [luck(q, i + 41), luck(q, i + 42), luck(q, i + 43)];
      const lands = r1 * 2.2;
      const goes = leaves + r2 * (was?.round === round ? 0.45 : 1.6);
      const comes = clamp((u - lands) / 3);
      const off = clamp((u - goes) / 3.4);
      // Down on the ground: it hops about.
      const hops = Math.min(u, goes) * 1.1 + r3 * 5;
      const hop = Math.floor(hops);
      const place = (k: number) => ({ x: b.ground.x + (luck(q + 9 * Math.floor(k / 3), i + 44) - 0.5) * 2.2, y: b.ground.y + (luck(q + 9 * Math.floor(k / 3), i + 45) - 0.5) * 1.9 });
      const [p0, p1] = [place(hop - 1), place(hop)];
      const jump = clamp((hops % 1) / 0.3);
      let [x, y] = [mix(p0.x, p1.x, soft(jump)), mix(p0.y, p1.y, soft(jump))];
      let look = Math.hypot(p1.x - p0.x, p1.y - p0.y) > 0.05 && jump < 1 ? Math.atan2(p1.y - p0.y, p1.x - p0.x) : luck(hop, q + i) * 6.28;
      let high = 0.08 * Math.sin(Math.PI * jump) * (p0.x === p1.x ? 0 : 1);
      let shown = 1;
      const flies = comes < 1 || off > 0;
      let flap = 1;
      if (flies) {
        const tree = off > 0 ? b.to : b.from;
        const end = { x: tree.x + (r1 - 0.5) * tree.r, y: tree.y + (r2 - 0.5) * tree.r };
        // (off it bursts away; coming in it glides and brakes)
        const k = off > 0 ? 1 - (off * 0.55 + 0.45 * off * off) : 1 - (1 - comes) ** 1.7;
        const ground = off > 0 ? { x, y } : place(Math.floor((lands + 3) * 1.1 + r3 * 5));
        const bow = (r3 - 0.5) * 5 + (r3 > 0.5 ? 1.4 : -1.4);
        const on = (k: number) => {
          const c = Math.sin(Math.PI * k) * bow;
          const l = Math.hypot(ground.x - end.x, ground.y - end.y) || 1;
          return { x: mix(end.x, ground.x, k) - ((ground.y - end.y) / l) * c, y: mix(end.y, ground.y, k) + ((ground.x - end.x) / l) * c };
        };
        const at = on(k);
        const ahead = on(clamp(k + (off > 0 ? -0.02 : 0.02)));
        [x, y] = [at.x, at.y];
        look = Math.atan2(ahead.y - at.y, ahead.x - at.x);
        high = Math.sin(Math.PI * Math.min(1, (1 - k) * 0.9)) ** 0.7 * 2.1;
        shown = clamp(k * 7);
        if (off <= 0 && comes <= 0) continue;
        // (some beats, then the wings held out)
        const glide = off > 0 && off < 0.4 ? 0 : clamp(Math.sin(u * 2.1 + r1 * 9) * 2);
        flap = mix(Math.cos((u + r1) * 2 * Math.PI * (7.5 + r2)), 0.92, glide);
      }
      if (!n.sees({ x, y }, true)) continue;
      const size = UNIT * (0.3 + 0.045 * r3) * (1 + 0.16 * high);
      const rot = look + Math.PI / 2;
      const tint = mixColour(0xffffff, [0x8d8376, 0x9aa2ac, 0x6d6a6a][Math.floor(r1 * 3)], 0.75);
      const [sx, sy] = [(x + 0.02 + n.shadow.dx * high) * UNIT, (y + 0.03 + n.shadow.dy * high) * UNIT];
      S.dim = n.light(x, y);
      const draw = (layer: 'shadow' | 'over', X: number, Y: number, a: number, colour: number) => {
        const body = picture(flies ? 'bird' : 'perched');
        const w = (size * body.width) / body.height;
        if (flies)
          for (const s of [-1, 1]) {
            const span = (0.25 + 0.75 * Math.abs(flap)) * (flap < 0 ? 0.86 : 1);
            const [ox, oy] = [s * w * 0.12, -size * 0.12];
            S.s(layer, picture('wing'), X + ox * Math.cos(rot) - oy * Math.sin(rot), Y + ox * Math.sin(rot) + oy * Math.cos(rot), { w: size * 0.95, ax: 0, ay: 0.35, sx: s * span, rot, a, tint: colour });
          }
        S.s(layer, body, X, Y, { w, rot, a, tint: colour });
      };
      draw('shadow', sx, sy, 0.42 * shown * (1 - 0.18 * high), 0x0c0e10);
      draw('over', x * UNIT, y * UNIT, shown, tint);
    }
    S.dim = 0xffffff;
  }

  private rain(n: Now) {
    const { S } = this;
    const { x0, y0, x1, y1 } = n.view;
    const [w, h] = [x1 - x0, y1 - y0];
    const count = Math.round(n.rain * n.much * Math.min(560, 160 + w * h * 0.8));
    S.dim = n.light((x0 + x1) / 2, (y0 + y1) / 2);
    const tex = picture('drop');
    const lean = 0.2;
    const len = Math.max(0.35, h * 0.042);
    for (let i = 0; i < count; i++) {
      const life = n.t / (0.42 + 0.2 * luck(i, 1)) + luck(i, 2);
      const p = life % 1;
      const own = i + 977 * Math.floor(life);
      const [x, y] = [x0 + luck(own, 3) * w * 1.1 - w * 0.05, y0 + luck(own, 4) * h * 1.1 - h * 0.05];
      // (it falls to that spot, and is gone)
      const left = (1 - p) * h * 0.2;
      const near = 0.45 + 0.85 * luck(i, 5) ** 2;
      const tilt = lean + 0.07 * (luck(i, 6) - 0.5);
      if (n.open.some((poly) => pointInPoly({ x, y }, poly) || pointInPoly({ x: x - tilt * left, y: y - left }, poly))) continue;
      S.s('over', tex, (x - tilt * left) * UNIT, (y - left) * UNIT, { w: (len * near * UNIT * tex.width) / tex.height, ay: 1, rot: -Math.atan(tilt), a: 0.46 * near * Math.min(1, p * 5) });
    }
  }
}
