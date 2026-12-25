// The effects of a fight on the map: plays the scenes (when.ts) with the creatures as they stand
// (overlay.ts), and costs nothing while nothing happens. What an effect leaves behind (blood,
// scorched ground, a web) stays until the fight is over; who has fallen lies there.

import type { Texture } from 'pixi.js';
import type { Point } from '../../../../shared/geometry.ts';
import type { Seg } from '../../../../shared/vision.ts';
import { COLOURS, Pieces, type Body } from './pieces.ts';
import { askSheet, forgetSheet, pictures } from './sheet.ts';
import { fieldOf, magic } from './spells.ts';
import { MOST, Stage, clamp, luck, mixColour } from './stage.ts';
import { UNIT } from './table.ts';
import { strike, type Act } from './weapons.ts';
import type { Scene } from './when.ts';

export interface EffectsSpec {
  scenes: Scene[];
  /** The walls that stop light and fire. */
  walls: Seg[];
  /** The roofs that are on: a fire outside lights them up too. */
  roofs: Point[][];
  /** The areas on the map now: a web is there as long as its area is. */
  areas: string[];
  fight: boolean;
  /** No flashes, no flicker, less of everything. */
  calm: boolean;
  blood: boolean;
  /** A phone: fewer pieces. */
  small: boolean;
}

/** A creature as the overlay draws it. */
export interface Standing {
  id: string;
  x: number;
  y: number;
  a: number;
  span: number;
  /** Its picture's width in squares. */
  w: number;
  pic: Texture | null;
  down: boolean;
  bleeds: boolean;
}
export type Pose = Pick<Body, 'dx' | 'dy' | 'turn' | 'size' | 'alpha' | 'fall' | 'burnt'>;

/** Most scenes at once: more than that and the oldest are cut short. */
const AT_ONCE = 8;
/** How long after its end a blow nobody could see yet is still shown (ms). */
const LATE = 2000;
/** Marks outside a fight, and after one, are gone after this long (ms). */
const FADE = 20_000;

/** A number for a text, for what falls this way or that. */
const seedOf = (s: string) => {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973;
  return h;
};

/** What the effects ask of the map they play on. */
interface MapOf {
  /** Puts the effects' two containers in their places on the map. */
  place: (stage: Stage) => void;
  standing: () => Standing[];
  /** The light of the hour somewhere (squares). */
  light: (x: number, y: number) => number;
  /** Something should be drawn again. */
  redraw: () => void;
  still: () => boolean;
}

export class Effects {
  private stage: Stage | null = null;
  private pieces: Pieces | null = null;
  private running: Scene[] = [];
  private played = new Set<string>();
  private spec: EffectsSpec | null = null;
  private poses = new Map<string, Pose>();
  /** How those who fell lie there, and the scene that felled them (while it plays). */
  private lying = new Map<string, Pose & { by?: Scene }>();
  /** Those a running scene has felled, once the game says so too. */
  private down = new Set<string>();
  private held = new Set<string>();
  private cameAt = new Map<string, number>();
  private warm = 0;
  private ticked = 0;
  /** The scenes whose blow has been drawn. */
  private landed = new WeakSet<Scene>();
  private shown = 0;
  private slow = 0;
  private rested = 0;
  private ending: ReturnType<typeof setTimeout> | undefined;
  private readying: ReturnType<typeof setTimeout> | undefined;
  private map: MapOf;

  constructor(map: MapOf) {
    this.map = map;
  }

  /** The stage is only built when it is first needed. */
  private get ready(): Stage {
    if (!this.stage) {
      this.stage = new Stage(pictures());
      askSheet(this.sheetCame);
      this.pieces = new Pieces(this.stage);
      this.fit(this.stage);
      this.map.place(this.stage);
      this.warm = 3;
    }
    return this.stage;
  }

  private sheetCame = () => {
    this.warm = 3;
    this.map.redraw();
  };

  /** For checks: how many play, the most pieces and squares of picture in one frame so far, and how many blows were drawn as they landed. */
  get load() {
    return { running: this.running.length, peak: this.stage?.peak ?? 0, cover: Math.round((this.stage?.widest ?? 0) / UNIT / UNIT), shown: this.shown };
  }

  update(spec: EffectsSpec) {
    const was = this.spec;
    this.spec = spec;
    // A fight begins: its pictures are fetched and painted while nobody is waiting for them.
    if (spec.fight && !this.stage && !this.readying) this.readying = setTimeout(() => void (this.ready, this.map.redraw()), 400);
    if (spec.fight && !was?.fight && this.stage) askSheet(this.sheetCame);
    const now = Date.now();
    for (const s of spec.scenes) {
      if (this.played.has(s.key)) continue;
      this.played.add(s.key);
      if (s.ends <= now) continue;
      this.running.push(s);
      // (who it is for looks as before until it lands: see `changed`)
      for (const o of s.on) if (now < o.hit) this.held.add(o.to);
    }
    // (too many at once: those that have been seen end early, never one still to come)
    const seen = this.running.filter((s) => this.landed.has(s));
    for (const s of seen.slice(0, Math.max(0, Math.min(seen.length, this.running.length - AT_ONCE)))) this.finish(s);
    const { stage } = this;
    if (stage) {
      this.fit(stage);
      if (stage.clean((id) => spec.areas.includes(id) || this.running.some((s) => s.area?.id === id))) this.map.redraw();
    }
    if (was?.fight && !spec.fight) this.fade(6000);
    if (spec.fight) clearTimeout(this.ending);
  }

  /** The stage as this screen wants it. */
  private fit(stage: Stage) {
    const { spec } = this;
    if (!spec) return;
    stage.setWalls(spec.walls);
    stage.setRoofs(spec.roofs);
    if (stage.setBlood(spec.blood)) this.map.redraw();
    stage.calm = spec.calm || this.map.still();
    const most = spec.small ? MOST.light : MOST.full;
    if (stage.most !== most || !this.fitted) stage.q = spec.small ? 0.5 : 1;
    this.fitted = true;
    stage.most = most;
  }
  private fitted = false;

  private fade(after: number) {
    clearTimeout(this.ending);
    this.ending = setTimeout(() => {
      if (this.running.length) return this.fade(4000);
      if (this.stage?.clean((id) => !!this.spec?.areas.includes(id), true)) this.map.redraw();
    }, after);
  }

  /** Another map: nothing of the last one stays. */
  clear() {
    this.running = [];
    this.poses.clear();
    this.lying.clear();
    this.held.clear();
    this.cameAt.clear();
    if (!this.stage) return;
    this.stage.clean(() => false, true);
    this.stage.begin();
    this.stage.end();
  }

  /** Somebody came onto the map. */
  came(id: string) {
    this.cameAt.set(id, Date.now());
  }

  /** Whether a blow at it is still on its way: until it lands, it looks as before (it can't fall before the axe is there). */
  holds(id: string) {
    const now = Date.now();
    return this.running.some((s) => s.on.some((o) => o.to === id && now < o.hit));
  }

  /** Whether an area is full of its own burst right now. */
  fills(id: string) {
    // (with less motion nothing fills it: its outline stays)
    return !this.map.still() && this.running.some((s) => s.area?.id === id && !s.late);
  }

  /** It appears somewhere else at once (Misty Step): nobody walks there. */
  jumps(id: string) {
    return this.running.some((s) => s.by === id && s.move.act === 'spell' && s.move.form === 'vanish');
  }

  /** How it stands (or lies) right now, apart from where. */
  pose(id: string, down: boolean): Pose | null {
    const live = this.poses.get(id);
    if (live) return live;
    if (!down) {
      this.lying.delete(id);
      return null;
    }
    return this.falling(id) ? null : this.rests(id);
  }

  /** How somebody lies who fell before. */
  private rests(id: string): Pose {
    let lies = this.lying.get(id);
    if (!lies) {
      // (it fell before this screen was looking)
      const n = seedOf(id);
      lies = { dx: 0, dy: 0, turn: (n % 2 ? 1 : -1) * (1.15 + 0.4 * luck(n, 5)), size: 0.97, alpha: 1, fall: 1, burnt: false };
      this.lying.set(id, lies);
    }
    return lies;
  }

  /** The scene that is felling somebody right now: it moves them, from where they stood. */
  private falling(id: string): Scene | undefined {
    const now = Date.now();
    const by = this.lying.get(id);
    return this.running.find((s) => (!by || by.by === s) && s.on.some((o) => o.to === id && o.strike.fell && now >= o.hit));
  }

  /** Somebody felled a moment ago stands again (the DM took it back, or they were healed): that scene is over, without marks. */
  private takeBack() {
    if (!this.running.some((s) => s.on.some((o) => o.strike.fell))) return this.down.clear();
    const now = Date.now();
    const who = new Map(this.map.standing().map((s) => [s.id, s]));
    this.running = this.running.filter((s) => {
      for (const { to, strike, hit } of s.on) {
        if (!strike.fell || now < hit) continue;
        if (who.get(to)?.down) this.down.add(to);
        else if (this.down.delete(to)) {
          this.lying.delete(to);
          return false;
        }
      }
      return true;
    });
  }

  private bodies(): Map<string, Body> {
    return new Map(
      this.map.standing().map((s): [string, Body] => [
        s.id,
        { id: s.id, x: s.x * UNIT, y: s.y * UNIT, r: s.span * 30, look: s.a, bleeds: s.bleeds, pic: s.pic, w: s.w * UNIT, dx: 0, dy: 0, turn: 0, size: 1, flash: 0, flashColour: 0xffffff, fall: 0, burnt: false, alpha: 1, ...(s.down && !this.falling(s.id) ? this.rests(s.id) : {}) },
      ]),
    );
  }

  private draw(s: Scene, now: number, bodies: Map<string, Body>, all: Body[]) {
    const { stage: S, pieces: F } = this;
    if (!S || !F) return;
    const by = (s.by && bodies.get(s.by)) || null;
    const hits = s.on.flatMap((o) => {
      const b = bodies.get(o.to);
      return b ? [{ b, strike: o.strike, t: (now - o.hit) / 1000, seed: seedOf(s.key + o.to) }] : [];
    });
    const at = s.area ? { x: s.area.target.x, y: s.area.target.y } : hits[0] ? { x: hits[0].b.x / UNIT, y: hits[0].b.y / UNIT } : null;
    if (!at) return;
    S.dim = this.map.light(at.x, at.y);
    const act: Act = { S, F, scene: s, by, hits, all, t: (now - s.start) / 1000, land: (s.lands - s.start) / 1000, seed: seedOf(s.key), born: (id) => this.cameAt.get(id) };
    // (who has fallen stays fallen, whatever strikes them next)
    const fallen = hits.filter((h) => h.b.fall >= 1).map((h) => ({ b: h.b, fall: h.b.fall, turn: h.b.turn }));
    if (this.map.still()) this.quietly(act);
    else if (s.move.act === 'spell') magic(act, s.move);
    else strike(act);
    for (const f of fallen) if (f.b.fall < 1) Object.assign(f.b, { fall: f.fall, turn: f.turn });
    S.clip = null;
  }

  /** For those who asked their device for less motion: a soft light where it lands, and nothing flies about. */
  private quietly(a: Act) {
    const { power } = a.scene.move;
    const f = a.scene.late ? null : fieldOf(a);
    if (f && a.t > a.land) {
      const t = a.t - a.land;
      a.S.clip = a.S.reach(f.X, f.Y, f.R * 1.02);
      a.S.wide('fx', 'soft', f.X, f.Y, { w: 2.2 * f.R, a: 0.4 * clamp(t * 2) * (1 - clamp((t - 0.8) / 1.2)), tint: power ? COLOURS[power].light : 0xfff1cf, add: true });
      a.S.clip = null;
    }
    for (const h of a.hits) {
      if (h.t < 0) continue;
      const k = clamp(h.t * 4) * (1 - clamp((h.t - 0.3) / 0.7));
      a.S.glow(h.b.x, h.b.y, h.b.r * 1.7, power ? COLOURS[power].light : 0xfff1cf, 0.5 * k);
      if (h.strike.fell) {
        a.F.die(h.b, luck(h.seed, 1) * 6.28, 1, h.seed);
        if (h.b.bleeds) a.F.puddle(h.b, 0, 4, h.seed);
      }
    }
  }

  /** A scene is over: its marks stay. */
  private finish(s: Scene) {
    const { stage } = this;
    const bodies = stage && this.bodies();
    this.running = this.running.filter((x) => x !== s);
    if (!stage || !bodies) return;
    const lasts = s.move.act === 'spell' && s.move.look && s.move.look !== 'fireball' && s.move.look !== 'hail' ? s.area?.id : undefined;
    stage.keep(() => this.draw(s, s.ends, bodies, [...bodies.values()]), lasts);
    if (lasts && !this.spec?.areas.includes(lasts)) stage.clean((id) => !!this.spec?.areas.includes(id));
    if (!this.spec?.fight) this.fade(FADE);
  }

  /** Draws this moment. Whether there is more to come. */
  tick(now: number): boolean {
    if (!this.running.length && !this.warm) {
      this.ticked = 0;
      // (each effect starts afresh: that the map was slow just before says nothing about it)
      this.slow = Math.min(this.slow, 40);
      this.rested = 0;
      return false;
    }
    const S = this.ready;
    const at = Date.now();
    const before = this.held;
    this.pace(now);
    this.takeBack();
    // (one that ended before it was ever drawn still gets its frame, unless that was long ago: the screen was off)
    const over = this.running.filter((x) => x.ends <= at && (this.landed.has(x) || at > x.ends + LATE));
    for (const s of over) this.finish(s);
    const bodies = this.bodies();
    const all = [...bodies.values()];
    S.begin();
    for (const s of this.running) {
      if (at < s.start) continue;
      // However slowly the frames come, every blow is seen: the first frame after it lands shows it landing.
      const first = at >= s.lands && !this.landed.has(s);
      const before = S.pieces;
      this.draw(s, first ? Math.min(at, s.lands + (s.area ? 200 : 60)) : at, bodies, all);
      if (!first) continue;
      this.landed.add(s);
      if (S.pieces > before) this.shown++;
    }
    this.shade(S, all);
    if (this.warm > 0) {
      // (every kind of drawing once, unseen: the graphics chip gets its pictures before they are needed)
      this.warm--;
      const [x, y] = all[0] ? [all[0].x, all[0].y] : [0, 0];
      for (const layer of ['decal', 'over', 'fx'] as const) for (const name of ['speck', 'fire9', 'puff12']) S.s(layer, name, x, y, { w: 2, a: 0.006, add: layer === 'fx' });
      S.light(x, y, 6, 0x010101, 0.03);
    }
    S.end();
    this.poses.clear();
    for (const b of all) {
      if (b.dx || b.dy || b.turn || b.size !== 1 || b.fall || b.alpha !== 1) this.poses.set(b.id, b);
      // (only the scene that felled them says how they lie: a blow at someone lying there shifts them for a moment)
      const by = b.fall >= 1 ? this.falling(b.id) : undefined;
      if (by) this.lying.set(b.id, { dx: b.dx, dy: b.dy, turn: b.turn, size: b.size, alpha: 1, fall: 1, burnt: b.burnt, by });
    }
    // (someone fallen keeps lying as they fell when the scene is over)
    if (!this.running.length) this.poses.clear();
    this.held = new Set(this.running.flatMap((s) => s.on.filter((o) => at < o.hit).map((o) => o.to)));
    this.changed = over.some((s) => s.area) || before.size !== this.held.size || [...before].some((id) => !this.held.has(id));
    return true;
  }
  /** A blow has just landed (who it was for looks different from now on), or an area has burnt out. */
  changed = false;

  /** Those near a strong light throw a shadow away from it, and those struck light up. */
  private shade(S: Stage, all: Body[]) {
    let n = 0;
    for (const b of all) {
      if (!b.pic) continue;
      const [x, y] = [b.x + b.dx, b.y + b.dy];
      const look = { w: b.w * b.size, rot: b.look - Math.PI / 2 + b.turn };
      let best: { q: number; a: number; d: number } | null = null;
      for (const l of S.lights) {
        const d = Math.hypot(l.x - x, l.y - y);
        const q = l.k * clamp(1 - d / l.r);
        if (d > 14 && (!best || q > best.q)) best = { q, a: Math.atan2(y - l.y, x - l.x), d };
      }
      if (best && best.q > 0.12 && n < (S.most < MOST.full ? 8 : 24)) {
        n++;
        const q = Math.min(1, best.q);
        const len = (9 + 13 * q * clamp(best.d / 90)) * Math.max(1, b.r / 34);
        for (let i = 1; i <= 3; i++) S.s('shadow', b.pic, x + (Math.cos(best.a) * len * i) / 3, y + (Math.sin(best.a) * len * i) / 3, { ...look, w: look.w * (1 + 0.05 * i), a: 0.3 * q * b.alpha, tint: 0 });
      }
      if (b.flash > 0.01) S.s('over', b.pic, x, y, { ...look, a: b.flash * 0.55, tint: b.flashColour, add: true });
    }
  }

  /** How long the map leaves the device alone after a frame of an effect (ms): where one takes long, half the time is for taps. */
  rest(): number {
    // (one hiccup, as when the pictures arrive, isn't slow yet)
    return (this.rested = this.running.length && this.slow > 120 ? Math.min(400, this.slow) : 0);
  }

  /**
   * Somebody tapped: on a slow device the effect stands still for a moment, so the answer is drawn
   * first (ms from now; 0: no need). It goes on by the clock, and never for long without a frame.
   */
  makeWay(now: number): number {
    if (!this.running.length || this.slow < 60 || now - this.ticked > 500) return 0;
    this.rested = now - this.ticked + 250;
    return 250;
  }

  /** Fewer pieces when the frames come slowly, more again when they don't. */
  private pace(now: number) {
    const S = this.stage!;
    const ms = this.ticked ? Math.max(0, now - this.ticked - this.rested) : 16;
    this.ticked = now;
    this.slow = this.slow * 0.8 + Math.min(ms, 500) * 0.2;
    const most = this.spec?.small ? 0.5 : 1;
    if (this.slow > 42) S.q = Math.max(0.3, S.q * 0.94);
    else if (this.slow < 24) S.q = Math.min(most, S.q * 1.02);
  }

  /** The light of the hour changed: what lies on the ground takes it on. */
  relight() {
    this.stage?.layMarks();
  }

  destroy() {
    clearTimeout(this.ending);
    clearTimeout(this.readying);
    forgetSheet(this.sheetCame);
    this.stage?.destroy();
    this.stage = null;
  }
}

/** The colour of someone who lies there: darker, or burnt black. */
export const fallenTint = (p: Pose) => (p.fall ? mixColour(0xffffff, p.burnt ? 0x96806f : 0xb9a49c, p.fall) : 0xffffff);
