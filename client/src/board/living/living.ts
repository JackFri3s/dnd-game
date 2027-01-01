// The living place: wind and water (wind.ts) and all that lives in it (life.ts), by one clock.
// Calm by nature, and the last in line: it draws thirty times a second at most (fewer on phones),
// stands still for a moment when somebody taps, waits while the map has something else to do, and
// on a device that can't keep up it draws less often, then without wind and water, then stops for good
// (it tries a step up again after a good while: see Pace).

import type { Texture } from 'pixi.js';
import type { Point } from '../../../../shared/geometry.ts';
import type { Place } from '../../../../shared/places.ts';
import { pointInPoly } from '../../../../shared/shapes.ts';
import { knownRoofs } from '../../../../shared/vision.ts';
import { spriteFor, type LoadedArt } from '../../art.ts';
import type { Hour, LightSpec } from '../light.ts';
import { shutWallRoofs } from '../../map/rampart.ts';
import { askSheet, forgetSheet, pictures } from '../fx/sheet.ts';
import { Stage } from '../fx/stage.ts';
import { aliveOf, cutFigure, type Alive } from './ground.ts';
import type { Walk } from './walks.ts';
import { MINUTE } from '../../../../shared/errands.ts';
import { serverNow } from '../../clock.ts';
import { planErrands } from './plan.ts';
import { Life, type Now } from './life.ts';
import { cutOut } from './pictures.ts';
import { Wind } from './wind.ts';

export interface LivingSpec {
  place: Place;
  art: LoadedArt;
  hour: Hour;
  light: LightSpec | null;
  rain: boolean;
  /** Rooms one looks into (their roofs are lifted). */
  open: Point[][];
  /** The ids of all lifted roofs, those on the walls too. */
  lifted: string[];
  /** What the party sees `now`, or has seen (null: everything is shown, nothing is hidden). */
  sees: ((p: Point, now?: boolean) => boolean) | null;
  explored: Record<string, string> | undefined;
  /** Who has stepped out of the scenery since the place was drawn (`Villager.key`, joined). */
  gone: string;
  /** Villagers on their way to where they now stand. */
  walks: Walk[];
  /** No errands in a fight. */
  fight: boolean;
  /** Where the party stands: villagers walk round them. */
  party: Point[];
  /** A phone: less of everything, less often. */
  small: boolean;
  /** No flicker. */
  calm: boolean;
}
/** What the map lends it. */
export interface MapOf {
  place: (stage: Stage) => void;
  light: (x: number, y: number) => number;
  folk: () => Point[];
  /** This device can't keep up: the map is to stand still, as it does without. */
  quit: () => void;
}

/** Frames a second: the Main Screen and computers, and phones. */
const RATE = { big: 30, small: 30 };
/** At most so many pieces on the screen. */
const MOST = 1100;
/** Each step down for a slow device: times this much longer between frames (1: wind and water go). */
const STEPS = [1.6, 1, 2, 1.7];
/** Good spells of 24 frames in a row before the first step back up. */
const RECOVER = 10;

/**
 * How far a slow device has been stepped down. It steps down when most frames take too long, back
 * up after a long good while (twice as long each time it has been tried), and past the last step
 * gives up.
 */
export class Pace {
  private base: number;
  private step = 0;
  private slow = 0;
  private counted = 0;
  private good = 0;
  private need = RECOVER;

  constructor(base: number) {
    this.base = base;
  }

  /** Ms from one frame to the next. */
  get every() {
    return STEPS.slice(0, this.step).reduce((ms, longer) => ms * longer, this.base);
  }

  /** Too slow for wind and water. */
  get plain() {
    return this.step > STEPS.indexOf(1);
  }

  /** What one frame cost (ms). True: this device can't keep up at all. */
  frame(cost: number): boolean {
    if (cost > Math.max(45, this.every / 2)) this.slow++;
    if (++this.counted < 24) return false;
    const slow = this.slow;
    this.counted = this.slow = 0;
    if (slow >= 16) {
      this.good = 0;
      if (this.step === STEPS.length) return true;
      this.step++;
    } else if (this.step && slow <= 4 && ++this.good >= this.need) {
      this.step--;
      this.good = 0;
      this.need *= 2;
    } else if (slow > 4) this.good = 0;
    return false;
  }
}

/**
 * How often the map is drawn while villagers walk: 60 a second, 30 if that is too much, and if
 * even that is, they fade across instead of walking (kept while the page is open).
 */
const GAITS = [{ every: 1000 / 60, late: 25 }, { every: 1000 / 30, late: 45 }];
const gait = { tier: 0, slow: 0, counted: 0 };
function walkedFrame(cost: number) {
  if (cost > GAITS[gait.tier].late) gait.slow++;
  if (++gait.counted < 30) return;
  if (gait.slow >= 15) gait.tier++;
  gait.slow = gait.counted = 0;
}

export class Living {
  /** None indoors: there is no wind or water to draw there. */
  readonly wind: Wind | null;
  readonly spec: LivingSpec;
  private alive: Alive;
  private stage: Stage;
  private life: Life;
  private map: MapOf;
  private t = 0;
  private last = 0;
  private waits = 0;
  private speed: Pace;
  private rain = 0;
  private wet = 0;
  private known = new Map<Alive['chimneys'][number], boolean>();
  private smoke: Texture | null = null;
  private gone = false;
  private stirred = 1;
  private held = 0;
  private cam = { x: 0, y: 0, scale: 40 };
  private mid = { x: 0, y: 0 };
  private size: { w: number; h: number };

  static make(spec: LivingSpec, map: MapOf, size: { w: number; h: number }, resolution: number): Living | null {
    const alive = aliveOf(spec.place, spec.art);
    return alive && new Living(spec, alive, map, size, resolution);
  }

  private constructor(spec: LivingSpec, alive: Alive, map: MapOf, size: { w: number; h: number }, resolution: number) {
    this.spec = spec;
    this.alive = alive;
    this.map = map;
    this.size = size;
    this.wind = spec.place.kind === 'building' ? null : new Wind(alive, size.w, size.h, resolution);
    this.stage = new Stage(pictures());
    this.stage.most = MOST;
    this.life = new Life(this.stage, alive);
    map.place(this.stage);
    this.speed = new Pace(1000 / (spec.small ? RATE.small : RATE.big));
    this.rain = this.wet = spec.rain ? 1 : 0;
    // (another place, or another day: never the same moment again)
    this.t = 40 + (spec.place.seed % 400);
    for (const [list, into] of [[alive.hens, this.life.hens], [alive.cats, this.life.cats], [alive.folk, this.life.folk]] as const)
      list.forEach((h, i) => void cutOut(h.pic).then((tex) => (into[i] = tex), () => {}));
    this.life.walks = spec.walks.filter((w) => !w.done);
    for (const w of this.life.walks) this.dress(w);
    const n = spriteFor(spec.art, ['smoke'], spec.place.seed, '0');
    if (n !== null) {
      const [s, k] = [spec.art.index.sprites[n], spec.art.k];
      void cutOut({ url: spec.art.urls[s.a], sx: s.x * k, sy: s.y * k, sw: s.w * k, sh: s.h * k, w: 1, h: 1 }).then((tex) => (this.smoke = tex), () => {});
    }
    this.update(spec);
  }

  private dress(w: Walk & { pic?: ReturnType<typeof cutFigure> | undefined; tex?: Texture }) {
    w.pic = cutFigure(this.spec.place, this.spec.art, w.f) ?? undefined;
    if (w.pic) void cutOut(w.pic).then((tex) => (w.tex = tex), () => {});
  }

  /** The minute whose errands have been asked for. */
  private minute = 0;
  private errands(clock: number, slow: boolean) {
    const minute = Math.floor(clock / MINUTE);
    if (minute === this.minute || this.spec.place.kind !== 'village') return;
    this.minute = minute;
    if (slow || this.spec.fight) return;
    planErrands(this.spec.place, minute, this.spec.party, (walks) => {
      if (this.gone) return;
      // (the same list the map keeps: a new time of day takes them on from where they are)
      const list = this.spec.walks;
      for (let i = list.length - 1; i >= 0; i--) if (list[i].done) list.splice(i, 1);
      for (const w of walks) {
        if (list.some((o) => o.id === w.id)) continue;
        this.dress(w);
        list.push(w);
        this.life.walks.push(w);
      }
    });
  }

  walkerAt(p: Point) {
    return this.life.walkerAt(p);
  }
  isOut(home: Point) {
    return this.life.isOut(home);
  }
  /** Someone walks to where the day takes them, and this device keeps up with it. */
  get holding() {
    return this.life.holding && gait.tier < GAITS.length;
  }

  update(spec: LivingSpec) {
    Object.assign(this.spec, spec);
    this.stage.calm = spec.calm;
    this.wind?.open(spec.open);
    this.gone_ = new Set(spec.gone.split(';'));
    this.known.clear();
    const lights = spec.light?.lights ?? [];
    this.panes = lights.flatMap((l) => (l.beam ? [{ x: l.x - Math.cos(l.a) * l.ry, y: l.y - Math.sin(l.a) * l.ry }] : []));
    const roofs = [...(spec.light?.roofs ?? []), ...shutWallRoofs(spec.place, spec.lifted)];
    // (fires in the open; the lamps have a light of their own)
    this.fires = lights.filter((l) => l.kind === 'fire' && !this.alive.lamps.some((p) => p.x === l.x && p.y === l.y) && !this.alive.flames.some((p) => Math.hypot(p.x - l.x, p.y - l.y) < 0.6) && !roofs.some((r) => pointInPoly(l, r))).map((l) => ({ x: l.x, y: l.y, r: l.rx }));
    if (this.fires.length && !spec.small) askSheet(this.sheetCame);
  }
  private sheetCame = () => {};

  private fires: Now['fires'] = [];
  private panes: Point[] = [];
  private gone_ = new Set<string>();

  view(cam: { x: number; y: number; scale: number }, mid: Point) {
    this.cam = cam;
    this.mid = mid;
    this.wind?.view(cam, mid);
  }
  resize(w: number, h: number) {
    this.size = { w, h };
    this.wind?.size(w, h);
  }

  /**
   * While an effect or a walk plays, trees and water are held still (every frame of it redraws the
   * map, and still is far cheaper); after it they ease back in. Whether that changed the picture.
   */
  hold(acting: boolean, now: number): boolean {
    // (a held-up frame moves it on only a little: nothing jumps)
    const dt = Math.min(now - this.held, 100) / 1000;
    this.held = now;
    const k = acting ? Math.max(0, this.stirred - dt / 0.2) : Math.min(1, this.stirred + dt / 0.8);
    if (k === this.stirred || !this.wind) return false;
    this.wind.stir((this.stirred = k));
    return !this.speed.plain;
  }

  /** Somebody taps: the answer goes first. */
  makeWay(now: number) {
    this.waits = now + (this.spec.small ? 700 : 350);
  }

  /** Too slow for wind and water: the map lies still under what lives on it. */
  get plain() {
    return this.speed.plain;
  }

  /** Moves everything on. Whether there is something new to draw. */
  tick(now: number, still: boolean): boolean {
    const passed = now - this.last;
    const { walking, holding } = this;
    const clock = serverNow();
    const slow = this.speed.plain || gait.tier >= GAITS.length;
    this.errands(clock, slow);
    // (a tap doesn't stop those who are walking; errands are drawn like everything else, 30 a second)
    if (document.hidden || (!walking && now < this.waits) || passed < (holding ? GAITS[gait.tier].every : this.speed.every) - 4) return false;
    this.last = now;
    // (after a rest it goes on where it was: nothing jumps)
    const dt = Math.min(passed, 250) / 1000;
    // (what a frame costs: how long until the screen is ready for the next)
    requestAnimationFrame(() => this.pace(performance.now() - now, holding));
    this.t += dt;
    const { spec, cam, mid, size, alive } = this;
    const to = (v: number, end: number, seconds: number) => (v < end ? Math.min(end, v + dt / seconds) : Math.max(end, v - dt / seconds));
    this.rain = to(this.rain, spec.rain ? 1 : 0, 6);
    this.wet = to(this.wet, spec.rain ? 1 : 0, spec.rain ? 9 : 45);
    const { hour } = spec;
    const night = hour.name === 'night';
    const bright = 1 - 0.75 * this.rain;
    const glint = { morning: [1, 0.93, 0.78], midday: [0.86, 0.95, 1], evening: [1, 0.72, 0.5], night: [0.75, 0.88, 1] }[hour.name].map((v) => v * (night ? 0.8 : 0.62) * bright) as [number, number, number];
    this.wind?.blow({ t: this.t, wind: (spec.small ? 0.7 : 1) + 0.5 * this.rain, rain: this.rain, wet: this.wet, clouds: night ? 0 : 0.15 * (1 - this.rain), glint });
    const seen = this.known;
    const sees = (p: Point & { house?: Alive['chimneys'][number]['house'] }, now?: boolean) => {
      if (!spec.sees) return true;
      if (!p.house) return spec.sees(p, now);
      // (a chimney belongs to a house whose outside they have seen)
      const c = p as Alive['chimneys'][number];
      let k = seen.get(c);
      if (k === undefined) seen.set(c, (k = knownRoofs([c.house], spec.explored).length > 0));
      return k;
    };
    const at: Now = {
      t: this.t,
      view: { x0: cam.x - mid.x / cam.scale, y0: cam.y - mid.y / cam.scale, x1: cam.x + (size.w - mid.x) / cam.scale, y1: cam.y + (size.h - mid.y) / cam.scale },
      lamps: hour.lamps,
      shadow: hour.shadow,
      night,
      rain: this.rain,
      sees,
      light: this.map.light,
      fires: this.fires,
      panes: this.panes,
      open: spec.open,
      gone: this.gone_,
      folk: this.map.folk(),
      much: spec.small ? 0.35 : 1,
      smoke: this.smoke,
      still,
      fade: gait.tier >= GAITS.length,
      clock,
      fight: this.spec.fight,
      slow,
    };
    // (zoomed far out nobody can make out a leaf)
    if (cam.scale > 9 || alive.chimneys.length < 40) this.life.draw(at);
    return true;
  }

  /** Someone is walking, and this device keeps up with it. */
  get walking() {
    return this.life.walking && gait.tier < GAITS.length;
  }

  private pace(cost: number, walking: boolean) {
    // (a screen that was put away says nothing)
    if (this.gone || cost > 1000) return;
    if (walking) walkedFrame(cost);
    else if (this.speed.frame(cost)) this.map.quit();
  }

  destroy() {
    this.gone = true;
    forgetSheet(this.sheetCame);
    this.wind?.destroy();
    this.stage.destroy();
  }
}
