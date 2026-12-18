// Furniture by purpose, room by room (used by shared/buildings.ts).
// Each room starts from its anchor (the bar, a hearth, the forge, an oven, a bed), puts its
// helpers within a few squares of it (stools at the bar, firewood by the hearth, bellows, anvil
// and quench tub at the forge), then runs along the walls (shelves, cupboards, barrel rows),
// heaps things in the corners and keeps a way clear from every door. Everything is in whole
// squares in the building's own frame; small things (food on the bar, coal round the forge)
// are drawn by the screens from the seed and never stored.
// Each room has its own random numbers (see `roomRng` in buildings.ts), so tuning the clutter
// never moves a wall, a door or anything in the village around the building.

import type { Point } from './geometry.ts';
import type { Feature } from './places.ts';
import type { Rng } from './random.ts';

export type Box = { x: number; y: number; w: number; h: number };

// What a square inside a building holds while it's being furnished.
const FREE = 0;
export const SOLID = 1; // furniture, stairs, pillars: nothing else goes here and nobody walks through
export const CLEAR = 2; // in front of doors and stairs: kept free
const SEAT = 3; // a chair, or the keeper's walk behind the bar: taken, but people get past

/** What the building hands the furnisher. */
export interface Grid {
  cellAt(X: number, Y: number): number;
  mark(X: number, Y: number, w: number, h: number, v: number): void;
  /** Square sides with a wall: `h<x>,<y>` (the top side of square x, y) and `v<x>,<y>` (its left side). */
  wallSides: Set<string>;
  /** Adds a thing in the building's frame; `tilt` turns it a little off the grid. */
  add(f: Feature, tilt?: number): void;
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

const ANGLE = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
/** The way a piece against wall `side` faces (into the room). */
const FACE: Point[] = [
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
  { x: 1, y: 0 },
];

export const RUG_COLORS = ['#8b3a3a', '#3a5a8b', '#6b4f2a', '#4f6b3a', '#7a4a7a'];

type Piece = [kind: string, w: number, h: number];

/** Placing things in one room. */
export class Kit {
  readonly g: Grid;
  readonly r: Box;
  readonly rng: Rng;
  /** The room's doorways (local), the front door first. */
  readonly doors: Point[];
  constructor(g: Grid, r: Box, rng: Rng, doors: Point[]) {
    this.g = g;
    this.r = r;
    this.rng = rng;
    this.doors = doors;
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
    const clear: number[] = [];
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (this.g.cellAt(x, y) === CLEAR) clear.push((y - r.y) * r.w + (x - r.x));
    if (clear.length < 2) return true;
    const seen = new Uint8Array(r.w * r.h);
    const todo = [clear[0]];
    seen[clear[0]] = 1;
    while (todo.length) {
      const i = todo.pop()!;
      const x = i % r.w;
      const y = (i - x) / r.w;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= r.w || ny >= r.h) continue;
        const j = ny * r.w + nx;
        if (seen[j] || this.g.cellAt(nx + r.x, ny + r.y) === SOLID) continue;
        seen[j] = 1;
        todo.push(j);
      }
    }
    return clear.every((i) => seen[i]);
  }

  /** Puts a piece (fw × fh as made) on a spot; false if its squares aren't free or it would cut the room off. */
  put(kind: string, s: Spot, fw: number, fh: number, tilt = 0) {
    if (!this.fits(s.X, s.Y, s.w, s.h)) return false;
    this.g.mark(s.X, s.Y, s.w, s.h, SOLID);
    if (!this.passable()) {
      this.g.mark(s.X, s.Y, s.w, s.h, FREE);
      return false;
    }
    this.g.add({ t: 'furniture', kind, x: s.X + s.w / 2, y: s.Y + s.h / 2, w: fw, h: fh, a: s.a }, tilt);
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
    this.g.add({ t: 'furniture', kind, x: x + 0.5, y: y + 0.5, w: 1, h: 1, a }, this.tilt(0.7, 0.3));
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

  /** Out in the room, with a square free all round it from other pieces (tables), and seats. */
  free(kind: string, fw: number, fh: number, o: { seat?: string; p?: number; near?: Point } = {}): Spot | null {
    const { r } = this;
    const spots: Spot[] = [];
    for (const turned of fw === fh ? [false] : [false, true]) {
      const w = turned ? fh : fw;
      const h = turned ? fw : fh;
      for (let Y = r.y + 1; Y + h <= r.y + r.h - 1; Y++)
        for (let X = r.x + 1; X + w <= r.x + r.w - 1; X++) {
          let ok = true;
          for (let y = Y - 1; y <= Y + h && ok; y++) for (let x = X - 1; x <= X + w && ok; x++) ok = this.g.cellAt(x, y) !== SOLID && this.g.cellAt(x, y) !== SEAT;
          if (ok && this.fits(X, Y, w, h)) spots.push({ X, Y, w, h, a: turned ? Math.PI / 2 : 0, side: -1 });
        }
    }
    this.rng.shuffle(spots);
    if (o.near) spots.sort((a, b) => Math.hypot(a.X + a.w / 2 - o.near!.x, a.Y + a.h / 2 - o.near!.y) - Math.hypot(b.X + b.w / 2 - o.near!.x, b.Y + b.h / 2 - o.near!.y));
    for (const s of spots.slice(0, 40)) {
      if (!this.put(kind, s, fw, fh, this.tilt(0.25, 0.06))) continue;
      if (o.seat) this.seats(o.seat, s, o.p ?? 0.7);
      return s;
    }
    // (no room out in the floor: against a wall, seats on its open sides)
    if (!o.seat) return null;
    const s = this.wall(kind, fw, fh);
    if (s) this.seats(o.seat, s, o.p ?? 0.7);
    return s;
  }

  /** Seats round a table, each facing it. */
  seats(kind: string, s: Spot, p: number) {
    const spots: [number, number, number][] = [];
    for (let x = s.X; x < s.X + s.w; x++) spots.push([x, s.Y - 1, 0], [x, s.Y + s.h, Math.PI]);
    for (let y = s.Y; y < s.Y + s.h; y++) spots.push([s.X - 1, y, -Math.PI / 2], [s.X + s.w, y, Math.PI / 2]);
    for (const [x, y, a] of spots) if (this.rng.chance(p)) this.seat(kind, x, y, a);
  }

  /** A piece on the floor near another (within `maxd` squares of its middle), against a wall if it can be. */
  near(kind: string, fw: number, fh: number, at: Spot, maxd: number, tilt = 0) {
    const c = mid(at);
    return this.wall(kind, fw, fh, { near: c, maxd, tilt }) ?? this.loose(kind, fw, fh, c, maxd, tilt);
  }

  /** A piece on any free squares within `maxd` of a point, nearest first. */
  loose(kind: string, fw: number, fh: number, c: Point, maxd: number, tilt = 0): Spot | null {
    const { r } = this;
    const spots: Spot[] = [];
    for (let Y = r.y; Y + fh <= r.y + r.h; Y++)
      for (let X = r.x; X + fw <= r.x + r.w; X++) if (Math.hypot(X + fw / 2 - c.x, Y + fh / 2 - c.y) <= maxd) spots.push({ X, Y, w: fw, h: fh, a: ANGLE[this.rng.int(0, 3)] * (fw === fh ? 1 : 0), side: -1 });
    this.rng.shuffle(spots).sort((a, b) => Math.hypot(a.X + fw / 2 - c.x, a.Y + fh / 2 - c.y) - Math.hypot(b.X + fw / 2 - c.x, b.Y + fh / 2 - c.y));
    for (const s of spots) if (this.put(kind, s, fw, fh, tilt ? this.tilt(0.7, tilt) : 0)) return s;
    return null;
  }

  /** A 1×1 piece `gap` squares out in front of a piece standing against a wall. */
  inFront(kind: string, at: Spot, gap: number, tilt = 0) {
    const f = FACE[at.side];
    if (!f) return null;
    const len = at.side % 2 === 0 ? at.w : at.h;
    const deep = at.side % 2 === 0 ? at.h : at.w;
    const ts = this.rng.shuffle(Array.from({ length: len }, (_, t) => t));
    for (const t of ts) {
      const d = deep + gap;
      const X = at.side % 2 === 0 ? at.X + t : at.side === 1 ? at.X - 1 - gap : at.X + at.w + gap;
      const Y = at.side % 2 === 1 ? at.Y + t : at.side === 0 ? at.Y + d : at.Y - 1 - gap;
      if (this.put(kind, { X, Y, w: 1, h: 1, a: at.a, side: -1 }, 1, 1, tilt ? this.tilt(0.8, tilt) : 0)) return { X, Y, w: 1, h: 1, a: at.a, side: -1 };
    }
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

  /** How much of the room's wall has something against it (0 to 1). */
  wallUse() {
    const { r } = this;
    let all = 0;
    let used = 0;
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) {
        const sides = [`h${x},${y}`, `h${x},${y + 1}`, `v${x},${y}`, `v${x + 1},${y}`].filter((k) => this.g.wallSides.has(k)).length;
        if (!sides) continue;
        all++;
        if (this.g.cellAt(x, y) === SOLID) used++;
      }
    return all ? used / all : 1;
  }

  /** More pieces against the walls until about `share` of the wall is used. */
  fill(pieces: Piece[], share: number, tries = 12) {
    for (let i = 0; i < tries && this.wallUse() < share; i++) {
      const [kind, w, h] = this.rng.pick(pieces);
      this.wall(kind, w, h, { tilt: w === 1 && h === 1 ? 0.3 : 0.05 });
    }
  }

  /** A rug on squares that hold nothing solid. */
  rug(X: number, Y: number, w: number, h: number) {
    for (let y = Y; y < Y + h; y++) for (let x = X; x < X + w; x++) if (!this.inRoom(x, y) || this.g.cellAt(x, y) === SOLID) return false;
    this.g.add({ t: 'rug', x: X + w / 2, y: Y + h / 2, w, h, a: 0, color: this.rng.pick(RUG_COLORS) });
    return true;
  }

  /** A hearth on a wall with firewood beside it and, sometimes, a rug in front. */
  hearth(rug: number) {
    const far = this.doors[0];
    const s = this.wall('hearth', 2, 1, far ? { near: far, far: true } : {});
    if (!s) return null;
    this.near('firewood', 1, 1, s, 2, 0.2);
    if (this.rng.chance(rug)) {
      const f = FACE[s.side];
      const across = s.side % 2 === 0;
      const X = across ? s.X - (this.rng.chance(0.5) ? 1 : 0) : f.x > 0 ? s.X + s.w : s.X - 2;
      const Y = across ? (f.y > 0 ? s.Y + s.h : s.Y - 2) : s.Y - (this.rng.chance(0.5) ? 1 : 0);
      this.rug(X, Y, across ? 3 : 2, across ? 2 : 3);
    }
    return s;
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

const mid = (s: Spot): Point => ({ x: s.X + s.w / 2, y: s.Y + s.h / 2 });

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------

/** A bar with the keeper's walk and shelves behind it and stools in front; a short counter in small rooms. */
function bar(k: Kit) {
  const { rng } = k;
  const door = k.doors[0];
  for (let L = Math.min(5, Math.max(k.r.w, k.r.h) - 2); L >= 3 && Math.min(k.r.w, k.r.h) >= 6; L--) {
    let spots = k.wallSpots(L, 3);
    if (door) spots = spots.sort((a, b) => Math.hypot(mid(b).x - door.x, mid(b).y - door.y) - Math.hypot(mid(a).x - door.x, mid(a).y - door.y));
    for (const s of spots.slice(0, 6)) {
      // (everything it needs must be free: the back row, the walk, the bar and the stools' row)
      let free = true;
      for (let t = 0; t < L && free; t++) for (let i = 0; i < 3 && free; i++) free = k.cell(...k.cellOf(s, t, i)) === FREE;
      if (!free) continue;
      const gapAtStart = rng.chance(0.5);
      const g = gapAtStart ? 0 : L - 1;
      const [gx, gy] = k.cellOf(s, g, 3);
      if (!k.inRoom(gx, gy) || k.cell(gx, gy) !== FREE) continue;
      // The walk behind the bar (and the gap at its end) can be crossed but holds nothing; the
      // square past the gap is kept clear, so the keeper can always get in.
      for (let t = 0; t < L; t++) k.g.mark(...k.cellOf(s, t, 1), 1, 1, SEAT);
      k.g.mark(...k.cellOf(s, g, 2), 1, 1, SEAT);
      k.g.mark(gx, gy, 1, 1, CLEAR);
      if (!k.inRow('bar', s, gapAtStart ? 1 : 0, L - 1, 2)) {
        for (let t = 0; t < L; t++) k.g.mark(...k.cellOf(s, t, 1), 1, 1, FREE);
        k.g.mark(...k.cellOf(s, g, 2), 1, 1, FREE);
        k.g.mark(gx, gy, 1, 1, FREE);
        continue;
      }
      // Shelves of bottles, wine racks and kegs along the wall behind it.
      for (let t = 0; t < L; ) {
        if (t + 2 <= L && rng.chance(0.85)) {
          k.inRow(rng.pick(['shelf', 'shelf', 'wine rack', 'keg']), s, t, 2, 0);
          t += 2;
        } else {
          k.inRow('barrel', s, t, 1, 0);
          t += 1;
        }
      }
      // Stools along the front.
      for (let t = gapAtStart ? 1 : 0; t < (gapAtStart ? L : L - 1); t++) {
        const [x, y] = k.cellOf(s, t, 3);
        if (rng.chance(0.75)) k.seat('stool', x, y, s.a + Math.PI);
      }
      return s;
    }
  }
  const s = k.wall('bar', 3, 1, door ? { near: door, far: true } : {});
  if (s) for (let t = 0; t < 3; t++) if (rng.chance(0.7)) k.seat('stool', ...k.cellOf(s, t, 1), s.a + Math.PI);
  return s;
}

function commonRoom(k: Kit) {
  const { rng } = k;
  bar(k);
  k.hearth(0.6);
  const tables = Math.max(1, Math.round(k.area() / 9));
  for (let i = 0; i < tables; i++) {
    const [w, h] = rng.pick([[2, 2], [2, 2], [2, 1], [3, 2]] as [number, number][]);
    k.free('table', w, h, { seat: rng.chance(0.2) ? 'stool' : 'chair', p: 0.75 }) ?? k.free('table', 2, 1, { seat: 'chair', p: 0.75 });
  }
  for (const c of k.corners().slice(0, rng.int(1, 2))) k.heap(c, ['barrel', 'barrel', 'crate', 'plant pot'], rng.int(1, 2));
  k.fill([['barrel', 1, 1], ['plant pot', 1, 1], ['keg', 2, 1]], 0.3, 4);
}

function kitchen(k: Kit) {
  const { rng } = k;
  const oven = k.wall('oven', 2, 1) ?? k.hearth(0);
  if (oven) {
    k.near('cauldron', 1, 1, oven, 2.5, 0.3);
    k.near('counter', 2, 1, oven, 4);
  }
  for (let i = rng.int(1, 2); i > 0; i--) k.wall('cupboard', 2, 1);
  k.free('table', 2, 1, { seat: 'stool', p: 0.4 });
  for (const c of k.corners().slice(0, rng.int(1, 3))) k.heap(c, ['sack', 'sack', 'barrel', 'basket', 'crate'], rng.int(2, 3), { stores: rng.chance(0.4) });
  k.fill([['sack', 1, 1], ['barrel', 1, 1], ['basket', 1, 1], ['bucket', 1, 1], ['cupboard', 2, 1], ['counter', 2, 1]], 0.6);
}

function storeroom(k: Kit) {
  const { rng } = k;
  if (rng.chance(0.65)) k.wall('barrels', Math.min(rng.int(2, 4), Math.max(k.r.w, k.r.h) - 1), 1);
  k.wall(rng.chance(0.3) ? 'wine rack' : 'shelf', 2, 1);
  for (const c of k.corners()) k.heap(c, ['crate', 'crate', 'sack', 'barrel', 'goods'], rng.int(2, 4), { big: rng.chance(0.6), stores: true });
  k.fill([['stores', 2, 1], ['crate', 1, 1], ['sack', 1, 1], ['barrel', 1, 1], ['goods', 1, 1], ['barrels', 2, 1]], 0.75, 16);
}

function bedroom(k: Kit, room: string) {
  const { rng } = k;
  const grand = room === "innkeeper's room" || room === "lord's chamber";
  const beds = room === 'barracks' ? 4 : room === 'bedroom' ? Math.max(1, Math.min(3, Math.round(k.area() / 13 + rng.range(-0.3, 0.3)))) : 1;
  for (let i = 0; i < beds; i++) {
    const bed = grand ? k.wall('bed', 2, 2) : k.wall('bed', 1, 2);
    if (!bed) break;
    if (rng.chance(room === 'barracks' ? 0.9 : 0.55)) k.inFront('chest', bed, 0) ?? k.near('chest', 1, 1, bed, 2.5);
    if (room !== 'barracks' && rng.chance(0.6)) k.near('side table', 1, 1, bed, 1.8);
  }
  if (grand) k.wall('desk', 2, 1);
  if (k.area() >= 12 && rng.chance(0.6)) k.wall('cupboard', 2, 1);
  // A big room gets a table to sit at, and a rug.
  if (k.area() >= 24 && room !== 'barracks') k.free('table', rng.chance(0.5) ? 2 : 1, 1, { seat: 'chair', p: 0.6 });
  if (rng.chance(0.4)) for (const c of k.corners().slice(0, 1)) k.heap(c, ['basket', 'chest', 'sack', 'plant pot'], 1);
  if (rng.chance(0.5) && k.r.w > 4 && k.r.h > 4) k.rug(k.r.x + 1 + rng.int(0, k.r.w - 4), k.r.y + 1 + rng.int(0, k.r.h - 4), 2, 2);
  k.fill([['chest', 1, 1], ['basket', 1, 1], ['side table', 1, 1], ['plant pot', 1, 1], ['cupboard', 2, 1], ['shelf', 2, 1]], 0.4, 6);
}

function homeRoom(k: Kit, room: string) {
  const { rng } = k;
  k.hearth(0.6);
  k.free('table', 2, rng.chance(0.5) ? 2 : 1, { seat: 'chair', p: 0.75 });
  if (room === 'living room' && rng.chance(0.6)) k.wall('bed', 1, 2);
  k.wall('cupboard', 2, 1);
  if (rng.chance(0.7)) k.wall('chest', 1, 1);
  for (const c of k.corners().slice(0, rng.int(1, 2))) k.heap(c, ['basket', 'sack', 'plant pot', 'bucket', 'barrel'], rng.int(1, 2));
  k.fill([['side table', 1, 1], ['barrel', 1, 1], ['basket', 1, 1], ['shelf', 2, 1], ['chest', 1, 1], ['plant pot', 1, 1], ['sack', 1, 1]], 0.45, 8);
}

function forge(k: Kit) {
  const { rng } = k;
  // The forge in a corner far from the door, its helpers round it.
  const door = k.doors[0];
  const corner = k.corners()[0];
  const want = corner ? { x: corner.X + 0.5, y: corner.Y + 0.5 } : door;
  const f = k.wall('forge', 2, 2, want ? { near: want, far: !corner } : {});
  if (f) {
    k.near('bellows', 2, 1, f, 2.6);
    const anvil = k.inFront('anvil', f, 1, 0.4) ?? k.inFront('anvil', f, 0, 0.4) ?? k.loose('anvil', 1, 1, mid(f), 3.5, 0.4);
    if (anvil) k.loose('quench', 1, 1, mid(anvil), 2.3, 0.2);
    k.near('coal', 1, 1, f, 3, 0.4);
    k.near('tool rack', 1, 1, f, 4);
  }
  k.wall('workbench', 2, 1);
  if (rng.chance(0.6)) k.wall('grindstone', 1, 1, { tilt: 0.3 });
  if (rng.chance(0.4)) k.wall('rack', 2, 1);
  for (const c of k.corners().slice(0, 2)) k.heap(c, ['crate', 'barrel', 'coal', 'sack'], rng.int(1, 3), { stores: rng.chance(0.4) });
  k.fill([['crate', 1, 1], ['barrel', 1, 1], ['coal', 1, 1], ['stores', 2, 1], ['tool rack', 1, 1]], 0.55);
}

function workshop(k: Kit) {
  const { rng } = k;
  for (let i = k.area() >= 16 ? 2 : 1; i > 0; i--) {
    const b = k.wall('workbench', 2, 1);
    if (b) {
      const [x, y] = k.cellOf(b, rng.int(0, 1), 1);
      k.seat('stool', x, y, b.a + Math.PI);
    }
  }
  k.wall('tool rack', 1, 1);
  if (rng.chance(0.5)) k.wall('rack', 2, 1);
  if (rng.chance(0.5)) k.wall('grindstone', 1, 1, { tilt: 0.3 });
  for (const c of k.corners().slice(0, 2)) k.heap(c, ['crate', 'barrel', 'sack'], rng.int(1, 3), { stores: true });
  k.fill([['crate', 1, 1], ['stores', 2, 1], ['barrel', 1, 1], ['sack', 1, 1], ['shelf', 2, 1]], 0.55);
}

function shopFloor(k: Kit) {
  const { rng } = k;
  k.free('counter', 3, 1, k.doors[0] ? { near: { x: k.r.x + k.r.w / 2, y: k.r.y + k.r.h / 2 } } : {}) ?? k.free('counter', 2, 1);
  for (let i = 0; i < 3; i++) k.wall(rng.pick(['shelf', 'shelf', 'cupboard']), 2, 1);
  for (const c of k.corners()) k.heap(c, ['goods', 'basket', 'barrel', 'crate'], rng.int(1, 3), { stores: rng.chance(0.5) });
  k.fill([['shelf', 2, 1], ['goods', 1, 1], ['basket', 1, 1], ['barrel', 1, 1], ['cupboard', 2, 1]], 0.6);
}

/** The other rooms: what stands in them (kind, width, depth, against a wall), then their corners. */
const OTHER_ROOMS: Record<string, { list: [string, number, number, boolean?][]; corners?: string[] }> = {
  barn: { list: [['hay', 2, 1], ['hay', 2, 1], ['stall', 2, 3, true], ['stall', 2, 3, true], ['barrel', 1, 1, true]], corners: ['sack', 'hay', 'farm tools', 'barrel'] },
  stable: { list: [['stall', 2, 3, true], ['stall', 2, 3, true], ['stall', 2, 3, true], ['hay', 2, 1]], corners: ['sack', 'bucket', 'barrel'] },
  vestry: { list: [['chest', 1, 1, true], ['shelf', 2, 1, true], ['desk', 2, 1], ['cupboard', 2, 1, true]], corners: ['chest', 'plant pot'] },
  library: { list: [['shelf', 3, 1, true], ['shelf', 3, 1, true], ['shelf', 2, 1, true], ['desk', 2, 1]], corners: ['chest', 'plant pot'] },
  'great hall': { list: [['long table', 5, 2], ['throne', 1, 1, true], ['hearth', 2, 1, true]], corners: ['plant pot', 'chest'] },
  office: { list: [['desk', 2, 1], ['shelf', 2, 1, true], ['chest', 1, 1, true], ['cupboard', 2, 1, true]], corners: ['chest', 'crate'] },
  'tower room': { list: [['chest', 1, 1, true]], corners: ['crate', 'barrel', 'sack'] },
  landing: { list: [['chest', 1, 1, true]], corners: ['plant pot', 'chest'] },
  gallery: { list: [['shelf', 3, 1, true], ['table', 2, 1]], corners: ['plant pot'] },
  study: { list: [['desk', 2, 1], ['shelf', 2, 1, true], ['chest', 1, 1, true]], corners: ['chest', 'plant pot'] },
  hayloft: { list: [['hay', 2, 1], ['hay', 2, 1], ['hay', 2, 1], ['sack', 1, 1, true]], corners: ['sack', 'hay'] },
  loft: { list: [['chest', 1, 1, true], ['shelf', 2, 1, true]], corners: ['crate', 'sack', 'chest'] },
  'ruined room': { list: [['rubble', 2, 2], ['rubble', 1, 1], ['table', 2, 1]] },
  'collapsed room': { list: [['rubble', 2, 2], ['rubble', 1, 1]] },
  'guard room': { list: [['table', 2, 1], ['rack', 2, 1, true], ['chest', 1, 1, true], ['barrel', 1, 1, true]], corners: ['barrel', 'crate'] },
  armoury: { list: [['rack', 2, 1, true], ['rack', 2, 1, true], ['crate', 1, 1, true], ['anvil', 1, 1]], corners: ['crate', 'barrel'] },
  'mill floor': { list: [['millstone', 3, 3], ['sack', 1, 1, true], ['sack', 1, 1, true], ['barrel', 1, 1, true]], corners: ['sack', 'sack', 'barrel'] },
  'tack room': { list: [['rack', 2, 1, true], ['chest', 1, 1, true], ['sack', 1, 1, true]], corners: ['sack', 'bucket', 'barrel'] },
  lookout: { list: [['chest', 1, 1, true]], corners: ['crate', 'barrel'] },
};

function otherRoom(k: Kit, room: string) {
  const spec = OTHER_ROOMS[room];
  if (!spec) return;
  for (const [kind, fw0, fh, atWall] of spec.list) {
    // Tables too long for the room are made a square or two shorter.
    for (let fw = fw0; fw >= Math.max(1, fw0 - (kind.includes('table') ? 2 : 0)); fw--) {
      const seat = kind === 'table' || kind === 'long table' ? 'chair' : undefined;
      if (atWall ? k.wall(kind, fw, fh) : k.free(kind, fw, fh, seat ? { seat, p: 0.6 } : {}) ?? (kind === 'desk' ? k.wall(kind, fw, fh) : null)) break;
    }
  }
  if (spec.corners) for (const c of k.corners().slice(0, k.rng.int(1, 2))) k.heap(c, spec.corners, k.rng.int(1, 2));
}

/** Pillars in big halls (they block movement), in two lines along the room. */
function pillars(k: Kit, g: Grid) {
  const { r } = k;
  if (Math.min(r.w, r.h) < 9 || Math.max(r.w, r.h) < 7) return;
  const long = r.h >= r.w;
  const len = long ? r.h : r.w;
  for (let t = 2; t <= len - 3; t += 3) {
    for (const s of [1, (long ? r.w : r.h) - 2]) {
      const X = long ? r.x + s : r.x + t;
      const Y = long ? r.y + t : r.y + s;
      if (g.cellAt(X, Y) !== FREE) continue;
      g.mark(X, Y, 1, 1, SOLID);
      if (!k.passable()) {
        g.mark(X, Y, 1, 1, FREE);
        continue;
      }
      g.column(X, Y);
    }
  }
}

/** The altar against a room's back wall. */
export function altar(k: Kit) {
  const { r } = k;
  const aw = Math.min(3, r.w - 2);
  if (aw >= 2) k.put('altar', { X: r.x + Math.floor((r.w - aw) / 2), Y: r.y + r.h - 1, w: aw, h: 1, a: Math.PI, side: 2 }, aw, 1);
}

/** Furnishes one room by what it's for. */
export function furnishRoom(k: Kit, g: Grid, room: string, o: { apse: boolean }) {
  if (room === 'nave' || room === 'great hall') pillars(k, g);
  if (room === 'nave') {
    // The altar at the back, pews in rows facing it with an aisle down the middle.
    if (!o.apse) altar(k);
    const { r } = k;
    const inset = Math.min(r.w, r.h) >= 9 ? 2 : 1;
    const pw = Math.min(3, Math.floor((r.w - inset * 2 - 1) / 2));
    if (pw >= 2) for (let Y = r.y + 2; Y <= r.y + r.h - 4; Y += 2) for (const X of [r.x + inset, r.x + r.w - inset - pw]) k.put('pew', { X, Y, w: pw, h: 1, a: Math.PI, side: -1 }, pw, 1);
    return;
  }
  switch (room) {
    case 'common room':
      return commonRoom(k);
    case 'kitchen':
      return kitchen(k);
    case 'storeroom':
      return storeroom(k);
    case 'bedroom':
    case 'guest room':
    case "innkeeper's room":
    case "lord's chamber":
    case 'barracks':
      return bedroom(k, room);
    case 'main room':
    case 'living room':
      return homeRoom(k, room);
    case 'forge':
      return forge(k);
    case 'workshop':
      return workshop(k);
    case 'shop floor':
      return shopFloor(k);
    default:
      if (room === 'great hall' && k.rng.chance(0.6) && k.r.w > 4 && k.r.h > 4) k.rug(k.r.x + 1, k.r.y + 1 + k.rng.int(0, k.r.h - 4), Math.min(4, k.r.w - 2), 2);
      return otherRoom(k, room);
  }
}

// ---------------------------------------------------------------------------
// Outside the walls
// ---------------------------------------------------------------------------

/** A stretch of outside wall: from a to b (local, whole squares), and the way out. */
export interface OuterEdge {
  a: Point;
  b: Point;
  out: Point;
}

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
    add({ t: 'furniture', kind, x, y, w: n, h: 1, a }, n === 1 ? Math.round(rng.range(-0.4, 0.4) * 100) / 100 : 0);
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
