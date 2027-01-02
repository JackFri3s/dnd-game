// Placing furniture in a room (used by shared/rooms.ts, which says what goes where, and by
// shared/tavern.ts). The Kit knows the room's squares, walls, windows and doorways, and puts
// things down so that nothing overlaps, every doorway and everything one comes up to can still be
// reached, and a thing with a back stands against a wall. Everything is in whole squares in the
// building's own frame; small things (food on the bar, coal round the forge) are drawn by the
// screens from the seed and never stored.
// Each room has its own random numbers (see `kitFor` in buildings.ts), so tuning the clutter
// never moves a wall, a door or anything in the village around the building.

import type { Point } from './geometry.ts';
import type { Feature, FloorMaterial } from './places.ts';
import type { Rng } from './random.ts';

export type Box = { x: number; y: number; w: number; h: number };

// What a square inside a building holds while it's being furnished.
export const FREE = 0;
export const SOLID = 1; // furniture, stairs, pillars: nothing else goes here and nobody walks through
export const CLEAR = 2; // in front of doors and stairs: kept free
export const SEAT = 3; // a chair, or the keeper's walk behind the bar: taken, but people get past

/** What the building hands the furnisher. */
export interface Grid {
  cellAt(X: number, Y: number): number;
  mark(X: number, Y: number, w: number, h: number, v: number): void;
  /** Square sides with a wall: `h<x>,<y>` (the top side of square x, y) and `v<x>,<y>` (its left side). */
  wallSides: Set<string>;
  /** The wall sides that are outside walls, and those that get a window. */
  outer: Set<string>;
  windows: Set<string>;
  /** Whether left and right change places on the map (a building alone, its front at the bottom). */
  mirrored: boolean;
  /** Adds a thing in the building's frame; `tilt` turns it a little off the grid. Returns it as kept. */
  add(f: Feature, tilt?: number): Feature;
  /** Sets the tilt of a thing already added. */
  setTilt(f: Feature, tilt: number): void;
  /** A pillar on square (X, Y) (it blocks like a wall). */
  column(X: number, Y: number): void;
}

/** A place for a piece: its squares as it stands (X, Y, w × h), its turn, and the wall at its back (0 front, 1 right, 2 back, 3 left). */
export interface Spot {
  X: number;
  Y: number;
  w: number;
  h: number;
  a: number;
  side: number;
}

/** What a building is to the people in it: what they do there and how well off they are (0 poor, 1 plain, 2 rich). */
export interface Home {
  type: string;
  trade: string;
  wealth: 0 | 1 | 2;
  /** Every room on this floor by its use. */
  rooms: string[];
  /** The rugs it has, the next to be laid first. */
  rugs: string[];
  /** See BuildingSpec.school. */
  school?: boolean;
}

/** Things that stand tall against a wall: no window behind them. */
export const TALL = new Set(['shelf', 'bookshelf', 'cupboard', 'wine rack', 'rack', 'tool rack', 'stores', 'heap', 'oven', 'forge', 'hearth', 'bellows', 'wardrobe']);

/** What `place` looks for in a spot against a wall. */
export interface Want {
  /** Close to (or, `far`, away from) a point; no further than `maxd`. */
  near?: Point;
  far?: Point;
  maxd?: number;
  /** Only where its middle is somewhere (a shop's customers' side). */
  ok?: (at: Point) => boolean;
  /** How much it wants a corner (a bed, a barrel), and a window over it (a desk, a workbench). */
  corner?: number;
  light?: number;
  /** How much it wants an outside wall (a fire, for its chimney). */
  outer?: number;
  /** Someone comes up to it: a square in front stays clear (`all`: its whole front). */
  use?: boolean | 'all';
  tilt?: number;
  /** Which picture. */
  v?: number;
}

/** A small thing for a group: its kind and, where it matters, which picture. */
export type Loose = [kind: string, v?: number];

const ANGLE = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
/** A rug's colour, and by its place here its picture (scripts/art/rooms.ts, `set-rug`): the plain, worn ones first, the fine ones last. */
export const RUG_COLORS = ['#6b4f2a', '#8b3a3a', '#8a6a2e', '#3a5a6b', '#5e5240', '#9c3030', '#2f6f8b', '#b5623a', '#a8362a', '#4f6b3a', '#a84a4a', '#3a3f8b'];
/** The rugs of one floor in the order they are laid, no two the same: a poor house has the worn ones, a rich one the fine ones. */
export const rugsOf = (rng: Rng, wealth: Home['wealth']) => rng.shuffle(RUG_COLORS.slice(...[[0, 6], [1, 9], [5, 12]][wealth]));

/** Placing things in one room. */
export class Kit {
  readonly g: Grid;
  readonly r: Box;
  readonly rng: Rng;
  /** The room's doorways (local), the front door first. */
  readonly doors: Point[];
  /** Whose room it is. */
  readonly home: Home;
  /** Where each doorway leads: the room's name beyond it, or 'outside'. */
  readonly links: { at: Point; to: string }[];
  /** Everything added to this room so far (as kept). */
  readonly added: Feature[] = [];
  constructor(g: Grid, r: Box, rng: Rng, links: { at: Point; to: string }[], home: Home) {
    this.g = g;
    this.home = home;
    this.r = r;
    this.rng = rng;
    this.links = links;
    this.doors = links.map((l) => l.at);
  }

  /** Adds a thing to the room (see Grid.add). */
  add(f: Feature, tilt?: number): Feature {
    const kept = this.g.add(f, tilt);
    this.added.push(kept);
    return kept;
  }

  readonly inRoom = (x: number, y: number) => x >= this.r.x && y >= this.r.y && x < this.r.x + this.r.w && y < this.r.y + this.r.h;
  readonly cell = (x: number, y: number) => this.g.cellAt(x, y);
  readonly area = () => this.r.w * this.r.h;

  fits(X: number, Y: number, w: number, h: number) {
    for (let y = Y; y < Y + h; y++) for (let x = X; x < X + w; x++) if (!this.inRoom(x, y) || this.g.cellAt(x, y) !== FREE) return false;
    return true;
  }

  /** Whether everything kept clear in the room (doorways, the foot of the stairs) can still be reached. */
  passable() {
    const { r } = this;
    const W = r.w;
    const N = W * r.h;
    const cells = new Uint8Array(N);
    let first = -1;
    let clear = 0;
    for (let y = 0; y < r.h; y++)
      for (let x = 0; x < W; x++) {
        const c = this.g.cellAt(x + r.x, y + r.y);
        cells[y * W + x] = c;
        if (c === CLEAR) {
          clear++;
          if (first < 0) first = y * W + x;
        }
      }
    if (clear < 2) return true;
    // (a flood from the first clear square, without making arrays as it goes)
    const seen = new Uint8Array(N);
    const todo = new Int32Array(N);
    let n = 0;
    todo[n++] = first;
    seen[first] = 1;
    let found = 1;
    while (n) {
      const i = todo[--n];
      const x = i % W;
      for (let d = 0; d < 4; d++) {
        let j: number;
        if (d === 0) j = x + 1 < W ? i + 1 : -1;
        else if (d === 1) j = x > 0 ? i - 1 : -1;
        else if (d === 2) j = i + W < N ? i + W : -1;
        else j = i - W;
        if (j < 0 || seen[j] || cells[j] === SOLID) continue;
        seen[j] = 1;
        if (cells[j] === CLEAR && ++found === clear) return true;
        todo[n++] = j;
      }
    }
    return found === clear;
  }

  /** Puts a piece (fw × fh as made) on a spot; false if its squares aren't free or it would cut the room off. */
  put(kind: string, s: Spot, fw: number, fh: number, tilt = 0, v?: number) {
    if (!this.fits(s.X, s.Y, s.w, s.h)) return false;
    this.g.mark(s.X, s.Y, s.w, s.h, SOLID);
    if (!this.passable()) {
      this.g.mark(s.X, s.Y, s.w, s.h, FREE);
      return false;
    }
    this.add({ t: 'furniture', kind, x: s.X + s.w / 2, y: s.Y + s.h / 2, w: fw, h: fh, a: s.a, ...(v !== undefined ? { v } : {}) }, tilt);
    return true;
  }

  /** A little turn off the grid, now and then (loose things more). */
  tilt(p: number, max: number) {
    return this.rng.chance(p) ? Math.round(this.rng.range(-max, max) * 100) / 100 : 0;
  }

  /** A chair or stool on square (x, y) facing a. */
  seat(kind: string, x: number, y: number, a: number) {
    if (!this.inRoom(x, y) || this.g.cellAt(x, y) !== FREE) return false;
    this.g.mark(x, y, 1, 1, SEAT);
    this.add({ t: 'furniture', kind, x: x + 0.5, y: y + 0.5, w: 1, h: 1, a }, this.tilt(0.7, 0.3));
    return true;
  }

  /** Every place along the room's walls for a piece fw long and fh deep, in a shuffled order. */
  wallSpots(fw: number, fh: number): Spot[] {
    const { r } = this;
    const out: Spot[] = [];
    for (let side = 0; side < 4; side++) {
      const along = side % 2 === 0 ? r.w : r.h;
      const deep = side % 2 === 0 ? r.h : r.w;
      if (fw > along || fh > deep) continue;
      for (let s = 0; s <= along - fw; s++) {
        let ok = true;
        for (let i = 0; i < fw && ok; i++) {
          const key =
            side === 0 ? `h${r.x + s + i},${r.y}` : side === 2 ? `h${r.x + s + i},${r.y + r.h}` : side === 1 ? `v${r.x + r.w},${r.y + s + i}` : `v${r.x},${r.y + s + i}`;
          ok = this.g.wallSides.has(key);
        }
        if (!ok) continue;
        if (side === 0) out.push({ X: r.x + s, Y: r.y, w: fw, h: fh, a: ANGLE[0], side });
        else if (side === 2) out.push({ X: r.x + s, Y: r.y + r.h - fh, w: fw, h: fh, a: ANGLE[2], side });
        else if (side === 1) out.push({ X: r.x + r.w - fh, Y: r.y + s, w: fh, h: fw, a: ANGLE[1], side });
        else out.push({ X: r.x, Y: r.y + s, w: fh, h: fw, a: ANGLE[3], side });
      }
    }
    return this.rng.shuffle(out);
  }

  /** A piece with its back to a wall: nearest to (or, `far`, farthest from) a point, within `maxd` of it. */
  wall(kind: string, fw: number, fh: number, o: { near?: Point; far?: boolean; maxd?: number; tilt?: number } = {}): Spot | null {
    let spots = this.wallSpots(fw, fh);
    if (o.near) {
      const d = (s: Spot) => Math.hypot(s.X + s.w / 2 - o.near!.x, s.Y + s.h / 2 - o.near!.y);
      if (o.maxd !== undefined) spots = spots.filter((s) => d(s) <= o.maxd!);
      spots.sort((a, b) => (o.far ? d(b) - d(a) : d(a) - d(b)));
    }
    for (const s of spots) if (this.put(kind, s, fw, fh, o.tilt ? this.tilt(0.5, o.tilt) : 0)) return s;
    return null;
  }

  /** The room's corners that have walls on both sides: the square, and the way into the room. */
  corners() {
    const { r } = this;
    const has = (k: string) => this.g.wallSides.has(k);
    const out: { X: number; Y: number; dx: number; dy: number }[] = [];
    const R = r.x + r.w - 1;
    const B = r.y + r.h - 1;
    if (has(`h${r.x},${r.y}`) && has(`v${r.x},${r.y}`)) out.push({ X: r.x, Y: r.y, dx: 1, dy: 1 });
    if (has(`h${R},${r.y}`) && has(`v${R + 1},${r.y}`)) out.push({ X: R, Y: r.y, dx: -1, dy: 1 });
    if (has(`h${r.x},${B + 1}`) && has(`v${r.x},${B}`)) out.push({ X: r.x, Y: B, dx: 1, dy: -1 });
    if (has(`h${R},${B + 1}`) && has(`v${R + 1},${B}`)) out.push({ X: R, Y: B, dx: -1, dy: -1 });
    return this.rng.shuffle(out);
  }

  /**
   * A heap in a corner: a big heap of crates and sacks (2×2) where there's room, else a row of
   * stores (2×1) along one of its walls, else up to `n` loose things tucked into it.
   */
  heap(c: { X: number; Y: number; dx: number; dy: number }, loose: string[], n: number, o: { big?: boolean; stores?: boolean } = {}) {
    const { rng } = this;
    const hSide = c.dy > 0 ? 0 : 2; // the wall above or below the corner
    const vSide = c.dx > 0 ? 3 : 1; // the wall to its left or right
    if (o.big && Math.min(this.r.w, this.r.h) >= 5) {
      const side = rng.chance(0.5) ? hSide : vSide;
      const s = { X: c.dx > 0 ? c.X : c.X - 1, Y: c.dy > 0 ? c.Y : c.Y - 1, w: 2, h: 2, a: ANGLE[side], side };
      if (this.put('heap', s, 2, 2, this.tilt(0.4, 0.05))) return 4;
    }
    if (o.stores) {
      for (const side of rng.shuffle([hSide, vSide])) {
        const along = side % 2 === 0;
        const s = { X: along ? (c.dx > 0 ? c.X : c.X - 1) : c.X, Y: along ? c.Y : c.dy > 0 ? c.Y : c.Y - 1, w: along ? 2 : 1, h: along ? 1 : 2, a: ANGLE[side], side };
        if (this.put('stores', s, 2, 1, this.tilt(0.4, 0.06))) return 2;
      }
    }
    const cells: [number, number][] = [
      [c.X, c.Y],
      [c.X + c.dx, c.Y],
      [c.X, c.Y + c.dy],
      [c.X + c.dx, c.Y + c.dy],
      [c.X + 2 * c.dx, c.Y],
      [c.X, c.Y + 2 * c.dy],
    ];
    let placed = 0;
    for (const [x, y] of cells) {
      if (placed >= n) break;
      // (only squares against a wall or the heap)
      if (placed && !(x === c.X || y === c.Y) && ![[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].some(([a, b]) => this.inRoom(a, b) && this.g.cellAt(a, b) === SOLID)) continue;
      if (this.put(rng.pick(loose), { X: x, Y: y, w: 1, h: 1, a: ANGLE[rng.int(0, 3)], side: -1 }, 1, 1, this.tilt(0.8, 0.35))) placed++;
    }
    return placed;
  }

  /** A patch of another floor (flagstones under the barrels), squares X, Y, w × h inside the room. */
  patch(X: number, Y: number, w: number, h: number, material: FloorMaterial, more: Partial<Extract<Feature, { t: 'floor' }>> = {}) {
    const { r } = this;
    const x0 = Math.max(r.x, X);
    const y0 = Math.max(r.y, Y);
    const x1 = Math.min(r.x + r.w, X + w);
    const y1 = Math.min(r.y + r.h, Y + h);
    if (x1 <= x0 || y1 <= y0) return;
    this.add({ ...more, t: 'floor', poly: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], material });
  }

  /** A rug on squares that hold nothing solid. */
  rug(X: number, Y: number, w: number, h: number) {
    for (let y = Y; y < Y + h; y++) for (let x = X; x < X + w; x++) if (!this.inRoom(x, y) || this.g.cellAt(x, y) === SOLID) return false;
    // (one of the next two, then to the back of the line)
    const [color] = this.home.rugs.splice(this.rng.int(0, 1), 1);
    this.home.rugs.push(color);
    this.add({ t: 'rug', x: X + w / 2, y: Y + h / 2, w, h, a: 0, color });
    return true;
  }

  /** The wall's side key at `t` along a spot. */
  private sideAt(s: Spot, t: number) {
    if (s.side === 0) return `h${s.X + t},${s.Y}`;
    if (s.side === 2) return `h${s.X + t},${s.Y + s.h}`;
    if (s.side === 1) return `v${s.X + s.w},${s.Y + t}`;
    return `v${s.X},${s.Y + t}`;
  }

  /** How much of the room's floor is taken (a seat counts half: one gets past it). */
  used() {
    const { r } = this;
    let n = 0;
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) {
        const c = this.g.cellAt(x, y);
        n += c === SOLID ? 1 : c === SEAT ? 0.5 : 0;
      }
    return n / this.area();
  }

  /**
   * A piece with its back to the best wall for it (see Want): snug in a corner or against its
   * neighbour rather than leaving a gap nobody can use, nothing tall over a window, a way kept to it.
   */
  place(kind: string, fw: number, fh: number, o: Want = {}): Spot | null {
    const tall = TALL.has(kind);
    const taken = (x: number, y: number) => !this.inRoom(x, y) || this.g.cellAt(x, y) === SOLID;
    const ranked: { s: Spot; v: number }[] = [];
    for (const s of this.wallSpots(fw, fh)) {
      if (!this.fits(s.X, s.Y, s.w, s.h)) continue;
      const m = mid(s);
      if (o.ok && !o.ok(m)) continue;
      const len = s.side % 2 === 0 ? s.w : s.h;
      let v = this.rng() * 1.2;
      if (o.near) {
        const d = Math.hypot(m.x - o.near.x, m.y - o.near.y);
        if (o.maxd !== undefined && d > o.maxd) continue;
        v -= d * 0.7;
      }
      if (o.far) v += Math.min(6, Math.hypot(m.x - o.far.x, m.y - o.far.y)) * 0.5;
      let windows = 0;
      let outer = 0;
      for (let t = 0; t < len; t++) {
        if (this.g.windows.has(this.sideAt(s, t))) windows++;
        if (this.g.outer.has(this.sideAt(s, t))) outer++;
      }
      v += windows ? (tall ? -9 : (o.light ?? 0)) : 0;
      if (outer === len) v += o.outer ?? 0;
      for (const [t, past] of [[-1, -2], [len, len + 1]]) {
        const [x, y] = this.cellOf(s, t, 0);
        if (taken(x, y)) v += this.inRoom(x, y) ? 0.4 : (o.corner ?? 0.3);
        else if (taken(...this.cellOf(s, past, 0))) v -= 0.8;
        else if (this.g.cellAt(x, y) === CLEAR) v -= 0.3;
      }
      ranked.push({ s, v });
    }
    ranked.sort((a, b) => b.v - a.v);
    for (const { s } of ranked) if (this.stand(kind, s, fw, fh, o)) return s;
    return null;
  }

  /** Puts a piece on a spot and keeps the square in front of it clear, if it is used; false if either can't be. */
  stand(kind: string, s: Spot, fw: number, fh: number, o: Want = {}): boolean {
    if (!this.fits(s.X, s.Y, s.w, s.h)) return false;
    if (o.use) {
      const len = s.side % 2 === 0 ? s.w : s.h;
      const deep = s.side % 2 === 0 ? s.h : s.w;
      const front = Array.from({ length: len }, (_, t) => this.cellOf(s, t, deep));
      const free = front.filter(([x, y]) => this.inRoom(x, y) && this.g.cellAt(x, y) !== SOLID && this.g.cellAt(x, y) !== SEAT);
      if (!free.length || (o.use === 'all' && free.length < len)) return false;
      const keep = o.use === 'all' || free.some(([x, y]) => this.g.cellAt(x, y) === CLEAR) ? free : [free[Math.floor(free.length / 2)]];
      const was = keep.map(([x, y]) => this.g.cellAt(x, y));
      if (o.use === 'all' || !was.includes(CLEAR)) for (const [x, y] of keep) this.g.mark(x, y, 1, 1, CLEAR);
      if (this.put(kind, s, fw, fh, o.tilt ? this.tilt(0.7, o.tilt) : 0, o.v)) return true;
      keep.forEach(([x, y], i) => this.g.mark(x, y, 1, 1, was[i]));
      return false;
    }
    return this.put(kind, s, fw, fh, o.tilt ? this.tilt(0.7, o.tilt) : 0, o.v);
  }

  /** Small things kept together: the first in its corner, the others against the wall beside it. */
  group(list: Loose[], o: Want = {}, most = 0.5): Spot | null {
    let first: Spot | null = null;
    for (const [kind, v] of list) {
      if (this.used() > most) break;
      // (a keg lies on its side: it takes two squares)
      const s: Spot | null = this.place(kind, kind === 'keg' ? 2 : 1, 1, { tilt: kind === 'goods' ? 0.12 : 0.3, v, use: kind === 'chest', ...(first ? { near: mid(first), maxd: 2.3, ok: o.ok } : { corner: 1.6, ...o }) });
      if (!s) break;
      first ??= s;
    }
    return first;
  }

  /** A loose thing on a free square near a point (an anvil, a cat), never where it shuts something off. */
  set(kind: string, at: Point, maxd: number, o: { v?: number; tilt?: number; a?: number; under?: boolean; ok?: (x: number, y: number) => boolean } = {}): Spot | null {
    const { r } = this;
    const spots: { s: Spot; d: number }[] = [];
    for (let Y = r.y; Y < r.y + r.h; Y++)
      for (let X = r.x; X < r.x + r.w; X++) {
        const d = Math.hypot(X + 0.5 - at.x, Y + 0.5 - at.y);
        if (d <= maxd && this.g.cellAt(X, Y) === FREE && (!o.ok || o.ok(X, Y))) spots.push({ s: { X, Y, w: 1, h: 1, a: o.a ?? ANGLE[this.rng.int(0, 3)], side: -1 }, d: d + this.rng() * 0.3 });
      }
    spots.sort((a, b) => a.d - b.d);
    for (const { s } of spots) {
      const tilt = o.tilt ? this.tilt(0.8, o.tilt) : 0;
      if (o.under) {
        this.g.mark(s.X, s.Y, 1, 1, SEAT);
        this.add({ t: 'furniture', kind, x: s.X + 0.5, y: s.Y + 0.5, w: 1, h: 1, a: s.a, ...(o.v !== undefined ? { v: o.v } : {}) }, tilt);
        return s;
      }
      if (this.put(kind, s, 1, 1, tilt, o.v)) return s;
    }
    return null;
  }

  /**
   * A table with its seats: out in the floor where the room is big enough, else against a wall;
   * `n` seats (at least one, facing each other first), or a bench down each long side.
   */
  tableSet(o: { kind?: string; sizes: [number, number][]; n: number; seat: 'chair' | 'stool' | 'bench'; v?: number; near?: Point; wall?: boolean; least?: number; clear?: boolean }): Spot | null {
    const { r, rng } = this;
    const kind = o.kind ?? 'table';
    const roomy = !o.wall && Math.min(r.w, r.h) >= 5;
    for (const [tw, th] of o.sizes) {
      type Seat = { x: number; y: number; a: number; pair: number; end: boolean };
      const all: { s: Spot; seats: Seat[]; v: number }[] = [];
      for (const turned of tw === th ? [false] : [false, true]) {
        const w = turned ? th : tw;
        const h = turned ? tw : th;
        for (let Y = r.y; Y + h <= r.y + r.h; Y++)
          for (let X = r.x; X + w <= r.x + r.w; X++) {
            if (!this.fits(X, Y, w, h)) continue;
            // (two long tables never end to end: what lies on them is drawn a little past their squares)
            if (kind === 'long table' && this.added.some((f) => f.t === 'furniture' && f.kind === kind && Math.abs(f.x - X - w / 2) < (w + (Math.cos(f.a) ** 2 > 0.5 ? f.w : f.h)) / 2 + 0.6 && Math.abs(f.y - Y - h / 2) < (h + (Math.cos(f.a) ** 2 > 0.5 ? f.h : f.w)) / 2 + 0.6)) continue;
            const seats: Seat[] = [];
            const add = (x: number, y: number, a: number, pair: number, end: boolean) => {
              if (!this.inRoom(x, y) || this.g.cellAt(x, y) !== FREE) return;
              // (one has to get to it)
              const way = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
                const [nx, ny] = [x + dx, y + dy];
                return this.inRoom(nx, ny) && !(nx >= X && nx < X + w && ny >= Y && ny < Y + h) && (this.g.cellAt(nx, ny) === FREE || this.g.cellAt(nx, ny) === CLEAR);
              });
              if (way) seats.push({ x, y, a, pair, end });
            };
            for (let x = X; x < X + w; x++) {
              add(x, Y - 1, 0, x - X, turned);
              add(x, Y + h, Math.PI, x - X, turned);
            }
            for (let y = Y; y < Y + h; y++) {
              add(X - 1, y, -Math.PI / 2, y - Y, !turned && tw > th);
              add(X + w, y, Math.PI / 2, y - Y, !turned && tw > th);
            }
            const sides = o.seat === 'bench' ? seats.filter((q) => !q.end) : seats;
            // (a bench takes a whole side)
            if (o.seat === 'bench' ? ![0, Math.PI, Math.PI / 2, -Math.PI / 2].some((a) => sides.filter((q) => q.a === a).length >= tw) : sides.length < (o.least ?? 1)) continue;
            const gaps = [X - r.x, Y - r.y, r.x + r.w - X - w, r.y + r.h - Y - h];
            const c = { x: X + w / 2, y: Y + h / 2 };
            let v = rng() * 1.2 + Math.min(o.n, sides.length) * 0.8;
            if (roomy) v += Math.min(...gaps) >= 1 ? 2 : 0;
            else v += Math.max(turned ? 0 : gaps[1] === 0 || gaps[3] === 0 ? 1.5 : 0, turned && (gaps[0] === 0 || gaps[2] === 0) ? 1.5 : 0, gaps.includes(0) ? 1 : 0);
            // (nothing else right up against it)
            for (let i = -1; i <= Math.max(w, h); i++) for (const [x, y] of [[X + i, Y - 1], [X + i, Y + h], [X - 1, Y + i], [X + w, Y + i]]) if (this.inRoom(x, y) && this.g.cellAt(x, y) === SOLID && x < X + w + 1 && y < Y + h + 1) v -= 0.25;
            // (nor in the way of a door)
            if (o.clear && this.doors.some((d) => Math.hypot(Math.max(X - d.x, 0, d.x - X - w), Math.max(Y - d.y, 0, d.y - Y - h)) < 1.6)) v -= 3;
            if (o.near) v -= Math.hypot(c.x - o.near.x, c.y - o.near.y) * 0.6;
            else if (roomy) v -= Math.hypot(c.x - r.x - r.w / 2, c.y - r.y - r.h / 2) * 0.4;
            all.push({ s: { X, Y, w, h, a: turned ? Math.PI / 2 : 0, side: -1 }, seats: sides, v });
          }
      }
      all.sort((a, b) => b.v - a.v);
      for (const { s, seats } of all.slice(0, 24)) {
        const tilt = !o.clear && (tw === 1 || roomy) ? this.tilt(0.7, 0.07) : 0;
        if (!this.put(kind, s, tw, th, tilt, o.v)) continue;
        if (o.seat === 'bench') {
          // (along each long side that is free from end to end)
          const [ux, uy] = s.a ? [0, 1] : [1, 0];
          for (const a of new Set(seats.map((q) => q.a))) {
            const row = seats.filter((q) => q.a === a);
            if (row.length < tw) continue;
            const q = row[0];
            this.g.mark(q.x, q.y, ux ? tw : 1, uy ? tw : 1, SEAT);
            this.add({ t: 'furniture', kind: 'bench', x: q.x + (ux ? tw / 2 : 0.5), y: q.y + (uy ? tw / 2 : 0.5), w: tw, h: 1, a }, this.tilt(0.6, 0.05));
          }
          return s;
        }
        // (opposite each other: the pairs with both places first; the ends last)
        const both = (q: Seat) => seats.filter((z) => z.pair === q.pair && z.end === q.end).length;
        const order = rng.shuffle([...seats]).sort((a, b) => Number(a.end) - Number(b.end) || both(b) - both(a) || a.pair - b.pair);
        let n = 0;
        for (const q of order) if (n < o.n && this.seat(o.seat, q.x, q.y, q.a)) n++;
        return s;
      }
    }
    return null;
  }

  /** A desk or workbench where the light is, its seat drawn up to it. */
  seated(kind: string, seat: string, o: Want = {}): Spot | null {
    const s = this.place(kind, 2, 1, { light: 1.5, use: true, ...o });
    if (!s) return null;
    for (const t of this.rng.shuffle([0, 1])) {
      const [x, y] = this.cellOf(s, t, 1);
      if (!this.inRoom(x, y) || (this.g.cellAt(x, y) !== CLEAR && this.g.cellAt(x, y) !== FREE) || this.atDoor(x, y) || this.added.some((f) => f.t === 'furniture' && f.x === x + 0.5 && f.y === y + 0.5)) continue;
      // (one gets past a seat: the square stays kept)
      this.add({ t: 'furniture', kind: seat, x: x + 0.5, y: y + 0.5, w: 1, h: 1, a: s.a + Math.PI }, this.tilt(0.8, 0.3));
      if (this.g.cellAt(x, y) === FREE) this.g.mark(x, y, 1, 1, SEAT);
      break;
    }
    return s;
  }

  private readonly rugs: [at: Point, w: number, h: number, maxd: number][] = [];

  /** Asks for a rug near a point: laid when everything else stands (see layRugs). */
  rugNear(at: Point, w: number, h: number, maxd = 3) {
    this.rugs.push([at, w, h, maxd]);
  }

  /** The rugs asked for, each on the clearest patch of floor near its point: nothing half on it. */
  layRugs() {
    const { r } = this;
    for (const [at, w, h, maxd] of this.rugs.splice(0)) {
      let best: [number, number, number, number] | null = null;
      let least = maxd;
      for (const [rw, rh] of [[w, h], [h, w]])
        for (let Y = r.y; Y + rh <= r.y + r.h; Y++)
          for (let X = r.x; X + rw <= r.x + r.w; X++) {
            const d = Math.hypot(X + rw / 2 - at.x, Y + rh / 2 - at.y);
            let ok = d < least;
            for (let y = Y; y < Y + rh && ok; y++) for (let x = X; x < X + rw && ok; x++) ok = (this.g.cellAt(x, y) === FREE || this.g.cellAt(x, y) === CLEAR) && !this.atDoor(x, y);
            if (ok) [least, best] = [d, [X, Y, rw, rh]];
          }
      if (best) this.rug(...best);
    }
  }

  /** Whether a square is right inside a doorway. */
  atDoor(x: number, y: number) {
    return this.doors.some((d) => Math.hypot(d.x - x - 0.5, d.y - y - 0.5) < 1.2);
  }

  /** The squares of a run along a wall spot: `t` along it, `i` out from the wall. */
  cellOf(s: Spot, t: number, i: number): [number, number] {
    if (s.side === 0) return [s.X + t, s.Y + i];
    if (s.side === 2) return [s.X + t, s.Y + s.h - 1 - i];
    if (s.side === 1) return [s.X + s.w - 1 - i, s.Y + t];
    return [s.X + i, s.Y + t];
  }

  /** A piece `n` long in row `i` of a wall spot, from `t`, facing as the spot does. */
  inRow(kind: string, s: Spot, t: number, n: number, i: number) {
    const [x0, y0] = this.cellOf(s, t, i);
    const [x1, y1] = this.cellOf(s, t + n - 1, i);
    const X = Math.min(x0, x1);
    const Y = Math.min(y0, y1);
    return this.put(kind, { X, Y, w: Math.abs(x1 - x0) + 1, h: Math.abs(y1 - y0) + 1, a: s.a, side: s.side }, n, 1);
  }
}

export const mid = (s: Spot): Point => ({ x: s.X + s.w / 2, y: s.Y + s.h / 2 });

// ---------------------------------------------------------------------------
// Outside the walls
// ---------------------------------------------------------------------------

/** A stretch of outside wall: from a to b (local, whole squares), and the way out. */
export interface OuterEdge {
  a: Point;
  b: Point;
  out: Point;
}

type Piece = [kind: string, w: number, h: number];

/** What stands against the outside of each kind of building (the woodpile goes on the fire's wall first). */
const YARD: Record<string, { n: number; things: Piece[]; front?: Piece[] }> = {
  inn: { n: 6, things: [['barrels', 3, 1], ['stores', 2, 1], ['crate', 1, 1], ['barrel', 1, 1], ['keg', 2, 1]], front: [['bench', 2, 1], ['plant pot', 1, 1]] },
  smithy: { n: 5, things: [['coal', 1, 1], ['stores', 2, 1], ['barrels', 2, 1], ['crate', 1, 1], ['quench', 1, 1]] },
  shop: { n: 4, things: [['crates', 2, 1], ['barrel', 1, 1], ['goods', 1, 1], ['stores', 2, 1]], front: [['plant pot', 1, 1]] },
  farm: { n: 4, things: [['hay', 2, 1], ['basket', 1, 1], ['bucket', 1, 1], ['barrel', 1, 1]] },
  stable: { n: 4, things: [['hay', 2, 1], ['bucket', 1, 1], ['sack', 1, 1]] },
  mill: { n: 4, things: [['sack', 1, 1], ['stores', 2, 1], ['crates', 2, 1]] },
  house: { n: 3, things: [['basket', 1, 1], ['bucket', 1, 1], ['plant pot', 1, 1], ['barrel', 1, 1]], front: [['plant pot', 1, 1]] },
  hall: { n: 3, things: [['barrels', 2, 1], ['crate', 1, 1], ['plant pot', 1, 1]] },
  temple: { n: 2, things: [['plant pot', 1, 1]] },
};

/**
 * Things against the outside walls of a building standing alone (a village dresses its own
 * yards): a woodpile on the wall nearest the fire, crates, barrels and sacks along the sides and
 * back by what the building is for, a bench by an inn's door. Never in front of a door.
 */
export function yard(rng: Rng, type: string, edges: OuterEdge[], blocked: (X: number, Y: number) => boolean, fires: Point[], add: (f: Feature, tilt: number) => void) {
  const spec = YARD[type];
  if (!spec) return;
  const used = new Set<string>();
  const taken: Point[] = [];
  /** The squares just outside an edge, from t, n long; null if any is blocked. */
  const run = (e: OuterEdge, t: number, n: number) => {
    const len = Math.abs(e.b.x - e.a.x) + Math.abs(e.b.y - e.a.y);
    if (t < 0 || t + n > len) return null;
    const dx = Math.sign(e.b.x - e.a.x);
    const dy = Math.sign(e.b.y - e.a.y);
    const cells: [number, number][] = [];
    for (let i = t; i < t + n; i++) {
      const X = Math.floor(e.a.x + dx * (i + 0.5) + e.out.x * 0.5);
      const Y = Math.floor(e.a.y + dy * (i + 0.5) + e.out.y * 0.5);
      if (blocked(X, Y) || used.has(`${X},${Y}`)) return null;
      cells.push([X, Y]);
    }
    return cells;
  };
  const put = ([kind, n]: Piece, e: OuterEdge, t: number) => {
    const cells = run(e, t, n);
    if (!cells) return false;
    const x = cells.reduce((s, c) => s + c[0] + 0.5, 0) / n;
    const y = cells.reduce((s, c) => s + c[1] + 0.5, 0) / n;
    if (taken.some((p) => Math.hypot(p.x - x, p.y - y) < 2.2)) return false;
    for (const [X, Y] of cells) used.add(`${X},${Y}`);
    taken.push({ x, y });
    // (its back to the wall)
    const a = Math.atan2(-e.out.x, e.out.y);
    // (crates shut: 0-2; the others hold bread)
    add({ t: 'furniture', kind, x, y, w: n, h: 1, a, ...(kind === 'crate' ? { v: Math.abs(Math.floor(x + y)) % 3 } : {}) }, n === 1 ? Math.round(rng.range(-0.4, 0.4) * 100) / 100 : 0);
    return true;
  };
  const lenOf = (e: OuterEdge) => Math.abs(e.b.x - e.a.x) + Math.abs(e.b.y - e.a.y);
  const tryOn = (p: Piece, list: OuterEdge[]) => {
    for (const e of list) for (const t of rng.shuffle(Array.from({ length: Math.max(0, lenOf(e) - p[1] + 1) }, (_, i) => i))) if (put(p, e, t)) return true;
    return false;
  };
  const edgeMid = (e: OuterEdge) => ({ x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 });
  // The woodpile on the fire's wall.
  if (fires.length && type !== 'temple') {
    const f = fires[0];
    const near = [...edges].sort((p, q) => Math.hypot(edgeMid(p).x - f.x, edgeMid(p).y - f.y) - Math.hypot(edgeMid(q).x - f.x, edgeMid(q).y - f.y));
    tryOn(['firewood', 2, 1], near.slice(0, 2));
  }
  const front = edges.filter((e) => e.out.y < 0 && e.a.y === 0);
  const rest = edges.filter((e) => !front.includes(e));
  for (const p of spec.front ?? []) if (rng.chance(0.7)) tryOn(p, rng.shuffle([...front]));
  for (let i = 0; i < spec.n; i++) tryOn(rng.pick(spec.things), rng.shuffle([...rest]));
}
