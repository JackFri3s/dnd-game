// The square grid: 1 square = 5 ft = 1 map unit. Square corners are on whole numbers,
// centres at .5. Everything here follows "Playing on a Grid" in the 2024 rules (SRD 5.2.1):
//
//   "Entering a Square. ... It costs 1 square of movement to enter an unoccupied square
//    that's adjacent to your space (orthogonally or diagonally adjacent). A square of
//    Difficult Terrain costs 2 squares to enter."
//   "Corners. Diagonal movement can't cross the corner of a wall, a large tree, or another
//    terrain feature that fills its space."
//   "Ranges. To determine the range on a grid between two things ... count squares from a
//    square adjacent to one of them and stop counting in the space of the other one. Count
//    by the shortest route."
//
// So a diagonal step costs 5 ft like any other, and the distance between two spaces is the
// larger of the gaps across and down (counted in squares).

import type { BoardSize, Point } from './geometry.ts';
import { allWalls, doorLine, doorState, type Door, type Place } from './places.ts';
import { squareKey, wallTops, type WallTops } from './rampart.ts';

const FEET_PER_SQUARE = 5;

/** Squares across, by size ("Creature Size and Space"): Tiny creatures fit 4 to a square. */
const SPANS: Record<string, number> = { tiny: 0.5, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 };

/** Squares across a creature of a size ("Large", "Medium or Small": the first word counts). */
export function spanOfSize(size?: string): number {
  const word = size?.trim().split(/\s+/)[0]?.toLowerCase();
  return (word && SPANS[word]) || 1;
}

/**
 * Something on the map: a creature (tokens have a speed, and monsters a size) or just a
 * point (a door, the point a spell is aimed at).
 */
export type Spot = Point & { speedFt?: number; stats?: { size?: string }; up?: number };

/** A spot on a way: `up`: up on the wall, that many feet above the ground. */
export type Step = Point & { up?: number };

/** Squares across a creature (Medium: 1, Large: 2…, Tiny: ½); 0 for a point. */
export function spanOf(p: Spot): number {
  return typeof p.speedFt === 'number' ? spanOfSize(p.stats?.size) : 0;
}

// ---------------------------------------------------------------------------
// Standing on squares
// ---------------------------------------------------------------------------

/** A creature's space: the box it covers, in map units. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const boxOf = (p: Point, span: number): Box => ({ x0: p.x - span / 2, y0: p.y - span / 2, x1: p.x + span / 2, y1: p.y + span / 2 });

/** Whether two spaces share some ground (touching edges don't count). */
export const overlaps = (a: Box, b: Box) => a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6 && a.y0 < b.y1 - 1e-6 && b.y0 < a.y1 - 1e-6;

// Tiny creatures stand on quarter squares (4 to a square); everyone else on whole squares.
const stepOf = (span: number) => (span < 1 ? 0.5 : 1);
const snapAxis = (v: number, span: number) => Math.round((v - span / 2) / stepOf(span)) * stepOf(span) + span / 2;
/** The last centre on the board along one side (or the first, if the board is smaller than the creature). */
const lastCentre = (size: number, span: number) => Math.max(span / 2, Math.floor((size - span) / stepOf(span) + 1e-6) * stepOf(span) + span / 2);

/**
 * Where a creature of `span` squares stands when put down at `p`: its space lined up with the
 * squares (a Medium creature in the middle of a square, a Large one on a corner), on the board.
 */
export function snapToSquare(p: Point, span = 1, board?: BoardSize): Point {
  const s = Math.max(0.5, span);
  let x = snapAxis(p.x, s);
  let y = snapAxis(p.y, s);
  if (board) {
    x = Math.min(lastCentre(board.w, s), Math.max(s / 2, x));
    y = Math.min(lastCentre(board.h, s), Math.max(s / 2, y));
  }
  return { x, y };
}

/** Whether a creature already stands lined up with the squares. */
export function onSquares(p: Point, span = 1): boolean {
  const s = snapToSquare(p, span);
  return Math.abs(s.x - p.x) < 1e-6 && Math.abs(s.y - p.y) < 1e-6;
}

/** The whole squares a creature's space touches (a Tiny creature: the square it's in), as [x0, x1) × [y0, y1). */
export function cellsOf(p: Point, span: number): Box {
  if (span <= 0) return { x0: Math.floor(p.x), y0: Math.floor(p.y), x1: Math.floor(p.x) + 1, y1: Math.floor(p.y) + 1 };
  // (standing freely, outside a fight: the squares it is nearest to)
  const b = boxOf(snapToSquare(p, span), span);
  const x0 = Math.floor(b.x0 + 1e-6);
  const y0 = Math.floor(b.y0 + 1e-6);
  return { x0, y0, x1: Math.max(x0 + 1, Math.ceil(b.x1 - 1e-6)), y1: Math.max(y0 + 1, Math.ceil(b.y1 - 1e-6)) };
}

/** The squares (their top-left corners) a creature covers. */
export function squaresUnder(p: Spot, span = spanOf(p)): Point[] {
  const c = cellsOf(p, span);
  const out: Point[] = [];
  for (let y = c.y0; y < c.y1; y++) for (let x = c.x0; x < c.x1; x++) out.push({ x, y });
  return out;
}

// Squares between two ranges of squares along one side: next to each other is 1.
const gapCells = (a0: number, a1: number, b0: number, b1: number) => (b0 >= a1 ? b0 - a1 + 1 : a0 >= b1 ? a0 - b1 + 1 : 0);
const isWhole = (v: number) => Math.abs(v - Math.round(v)) < 1e-6;
// Squares from a range of squares to a point: a point on a grid line counts in the square nearer.
function gapToPoint(v: number, a0: number, a1: number) {
  if (v < a0 + 1e-6) return a0 - (isWhole(v) ? Math.round(v) : Math.floor(v));
  if (v > a1 - 1e-6) {
    const c = isWhole(v) ? Math.round(v) - 1 : Math.floor(v);
    return c >= a1 ? c - a1 + 1 : 0;
  }
  return 0;
}

/**
 * Squares between two things, by the grid rule: from a square next to one, into the other's
 * space (diagonals count 1 like any other square). Next to each other: 1; sharing a square: 0.
 * Someone up on a wall is that much higher too, counted the same way.
 */
export function squaresBetween(a: Spot, b: Spot): number {
  return Math.max(squaresAcross(a, b), Math.round(Math.abs((a.up ?? 0) - (b.up ?? 0)) / FEET_PER_SQUARE));
}

function squaresAcross(a: Spot, b: Spot): number {
  const sa = spanOf(a);
  const sb = spanOf(b);
  if (!sa && sb) return squaresAcross(b, a);
  const A = cellsOf(a, sa);
  if (sb) {
    const B = cellsOf(b, sb);
    return Math.max(gapCells(A.x0, A.x1, B.x0, B.x1), gapCells(A.y0, A.y1, B.y0, B.y1));
  }
  return Math.max(gapToPoint(b.x, A.x0, A.x1), gapToPoint(b.y, A.y0, A.y1));
}

/** Feet between two things on the grid (5 ft a square). */
export const feetBetween = (a: Spot, b: Spot) => squaresBetween(a, b) * FEET_PER_SQUARE;

/** "30 ft · 6 squares", for the places where counting squares helps. */
export const squaresText = (feet: number) => {
  const n = Math.floor(feet / FEET_PER_SQUARE);
  return `${n} square${n === 1 ? '' : 's'}`;
};

// ---------------------------------------------------------------------------
// What stops a step: walls and closed doors, found quickly
// ---------------------------------------------------------------------------

const BUCKET = 4;
interface BlockIndex {
  walls: number[][];
  byBucket: Map<number, number[][]>;
  doors: Map<number, Door[]>;
}
const bucketKey = (bx: number, by: number) => by * 100003 + bx;
const indexCache = new WeakMap<object, BlockIndex>();

/** Walls and doors sorted into buckets of the map, so a step only looks at the ones nearby. */
function blockIndex(place: Pick<Place, 'walls' | 'features'>): BlockIndex {
  const cached = indexCache.get(place.features);
  if (cached && cached.walls === place.walls) return cached;
  const byBucket = new Map<number, number[][]>();
  const doors = new Map<number, Door[]>();
  const add = <T>(map: Map<number, T[]>, item: T, x1: number, y1: number, x2: number, y2: number) => {
    for (let by = Math.floor(Math.min(y1, y2) / BUCKET); by <= Math.floor(Math.max(y1, y2) / BUCKET); by++)
      for (let bx = Math.floor(Math.min(x1, x2) / BUCKET); bx <= Math.floor(Math.max(x1, x2) / BUCKET); bx++) {
        const k = bucketKey(bx, by);
        const list = map.get(k);
        if (list) list.push(item);
        else map.set(k, [item]);
      }
  };
  for (const w of allWalls(place)) add(byBucket, w, w[0], w[1], w[2], w[3]);
  for (const f of place.features) {
    if (f.t !== 'door') continue;
    const [x1, y1, x2, y2] = doorLine(f);
    add(doors, f, x1, y1, x2, y2);
  }
  const index = { walls: place.walls, byBucket, doors };
  indexCache.set(place.features, index);
  return index;
}

// A step crosses a wall when it gets to it or past it (stepping onto a wall line counts: on
// older maps walls can run through the middle of squares); leaving the line it starts on
// doesn't. A wall's own ends count, so corners stop diagonal steps.
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (Math.abs(d) < 1e-9) return false;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
  return t > 0.001 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9;
}

/** What stops a short step from a to b (a wall or a closed door), using the buckets. */
export function stepBlocked(place: Pick<Place, 'walls' | 'features' | 'doors'> | undefined, a: Point, b: Point): 'wall' | 'door' | null {
  if (!place) return null;
  // (into a square the wall round a village fills: also where its line runs through the middle of one)
  const solid = wallTops(place.features)?.solid;
  if (solid?.has(squareKey(b.x, b.y)) && !solid.has(squareKey(a.x, a.y))) return 'wall';
  const idx = blockIndex(place);
  for (let by = Math.floor(Math.min(a.y, b.y) / BUCKET); by <= Math.floor(Math.max(a.y, b.y) / BUCKET); by++)
    for (let bx = Math.floor(Math.min(a.x, b.x) / BUCKET); bx <= Math.floor(Math.max(a.x, b.x) / BUCKET); bx++) {
      for (const d of idx.doors.get(bucketKey(bx, by)) ?? []) {
        if (doorState(place.doors, d).open) continue;
        const [x1, y1, x2, y2] = doorLine(d);
        if (crosses(a.x, a.y, b.x, b.y, x1, y1, x2, y2)) return 'door';
      }
      for (const [x1, y1, x2, y2] of idx.byBucket.get(bucketKey(bx, by)) ?? []) {
        if (crosses(a.x, a.y, b.x, b.y, x1, y1, x2, y2)) return 'wall';
      }
    }
  return null;
}

/** Whether a wall or a closed door runs closer than `r` to the line from a to b (or to the point a, when they are one). */
export function tooClose(place: Pick<Place, 'walls' | 'features' | 'doors'>, a: Point, b: Point, r: number): boolean {
  const idx = blockIndex(place);
  const near = ([x1, y1, x2, y2]: number[]) => {
    if (Math.min(x1, x2) - r > Math.max(a.x, b.x) || Math.max(x1, x2) + r < Math.min(a.x, b.x) || Math.min(y1, y2) - r > Math.max(a.y, b.y) || Math.max(y1, y2) + r < Math.min(a.y, b.y)) return false;
    // (lines that don't cross are nearest at one of their ends)
    return Math.min(toLine(a, x1, y1, x2, y2), toLine(b, x1, y1, x2, y2), toLine({ x: x1, y: y1 }, a.x, a.y, b.x, b.y), toLine({ x: x2, y: y2 }, a.x, a.y, b.x, b.y)) < r;
  };
  for (let by = Math.floor((Math.min(a.y, b.y) - r) / BUCKET); by <= Math.floor((Math.max(a.y, b.y) + r) / BUCKET); by++)
    for (let bx = Math.floor((Math.min(a.x, b.x) - r) / BUCKET); bx <= Math.floor((Math.max(a.x, b.x) + r) / BUCKET); bx++) {
      if (idx.byBucket.get(bucketKey(bx, by))?.some(near)) return true;
      if (idx.doors.get(bucketKey(bx, by))?.some((d) => !doorState(place.doors, d).open && near(doorLine(d)))) return true;
    }
  return false;
}
function toLine(p: Point, x1: number, y1: number, x2: number, y2: number) {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const t = Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - x1 - dx * t, p.y - y1 - dy * t);
}

// ---------------------------------------------------------------------------
// Moving square by square
// ---------------------------------------------------------------------------

/** Another creature on the way: whether the mover may pass through its space, and if that costs double. */
export interface Obstacle {
  box: Box;
  /** Up on the wall: in nobody's way on the ground, and the other way round. */
  up?: boolean;
  /** "You can pass through the space of an ally, an Incapacitated creature, a Tiny creature, or a creature two sizes larger or smaller." */
  pass: boolean;
  /** "Another creature's space is Difficult Terrain for you unless that creature is Tiny or your ally." */
  rough: boolean;
}

export interface MoveRules {
  board: BoardSize;
  /** Walls and closed doors stop the way (left out for the DM, who can put things anywhere). */
  place?: Pick<Place, 'walls' | 'features' | 'doors'>;
  /** Whether the square around a point is Difficult Terrain. */
  difficult?: (p: Point) => boolean;
  /** How many squares may still be looked at (used up as it goes; at 0 the search gives up). */
  budget?: { left: number };
  /** Squares nothing gets into: a stall, a wagon. */
  filled?: (p: Point) => boolean;
  /** Squares better walked round (furniture, for who walks freely). */
  avoid?: (p: Point) => boolean;
  /** The wall one can go up on, and whether a square up there is Difficult Terrain (a spell). */
  tops?: WallTops | null;
  difficultUp?: (p: Point) => boolean;
  others?: Obstacle[];
}

/** Whether `mover` can pass through the space of `other`, and whether that is slow going (the 2024 rules). */
export function obstacleFor(moverSpan: number, other: { span: number; ally: boolean; incapacitated: boolean }): Omit<Obstacle, 'box'> {
  const tiny = other.span < 1;
  const sizes = (s: number) => (s < 1 ? 0 : s <= 1 ? 2 : s + 1); // Tiny 0, Small/Medium 2, Large 3, Huge 4, Gargantuan 5
  const apart = Math.abs(sizes(moverSpan) - sizes(other.span)) >= 2;
  return { pass: other.ally || other.incapacitated || tiny || apart, rough: !tiny && !other.ally };
}

/** A way across the squares: the creature's centre at each square, and what it cost (in squares). */
export interface Route {
  steps: Step[];
  squares: number;
}

const DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];
const KEY = 65536;
/** Added to a square's key when it is the one up on the wall. */
const UP = 2 ** 29;

interface Searched {
  /** Squares to get there, and where from (keys are the top-left square of the creature's space). */
  cost: Map<number, number>;
  prev: Map<number, number>;
  cellSpan: number;
  /** The centre of a creature whose space starts at that square. */
  centre: (k: number) => Step;
  start: number;
}

/**
 * Searches the squares a creature can walk to, cheapest first (A* towards `goal` if one is
 * given). `maxSquares`: how far it may go; `rules.budget`: a limit on the work.
 */
function search(rules: MoveRules, from: Step, span: number, maxSquares: number, goal?: Step): Searched {
  const cs = Math.max(1, Math.round(span)); // a Tiny creature walks a whole square at a time
  const sx = span < 1 ? Math.floor(from.x) : Math.round(from.x - cs / 2);
  const sy = span < 1 ? Math.floor(from.y) : Math.round(from.y - cs / 2);
  const W = Math.floor(rules.board.w + 1e-6);
  const H = Math.floor(rules.board.h + 1e-6);
  // (stairs, ladders and the walk along a wall are for creatures one square across)
  const tops = cs === 1 ? rules.tops : null;
  const centre = (k: number): Step => {
    const flat = k % UP;
    return { x: (flat % KEY) + cs / 2, y: Math.floor(flat / KEY) + cs / 2, ...(k >= UP ? { up: tops!.tops.get(flat)! } : {}) };
  };
  const level = (p: Step, k: number) => (p.up && tops?.tops.has(k) ? k + UP : k);
  const start = level(from, sy * KEY + sx);
  const gx = goal ? (span < 1 ? Math.floor(goal.x) : Math.round(goal.x - cs / 2)) : 0;
  const gy = goal ? (span < 1 ? Math.floor(goal.y) : Math.round(goal.y - cs / 2)) : 0;
  const goalKey = goal ? level(goal, gy * KEY + gx) : -1;
  const h = (x: number, y: number) => (goal ? Math.max(Math.abs(x - gx), Math.abs(y - gy)) : 0);

  const cost = new Map<number, number>([[start, 0]]);
  // A little extra for long diagonal zigzags, so equally short ways look straight.
  const tie = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  const heap = new Heap();
  heap.push(h(sx, sy), start);
  const others = rules.others ?? [];
  const boxAt = (x: number, y: number): Box => ({ x0: x, y0: y, x1: x + cs, y1: y + cs });
  // (a limit on the work: huge open maps)
  const budget = rules.budget ?? { left: 60000 };
  const done = new Set<number>();
  while (heap.size) {
    const k = heap.pop()!;
    if (done.has(k)) continue;
    done.add(k);
    if (k === goalKey || budget.left-- <= 0) break;
    const up = k >= UP;
    const flat = k % UP;
    const x = flat % KEY;
    const y = Math.floor(flat / KEY);
    const g = cost.get(k)!;
    const visit = (nk: number, squares: number, far: number) => {
      const ng = g + squares;
      if (ng > maxSquares || done.has(nk)) return;
      const nt = tie.get(k)! + far;
      const old = cost.get(nk);
      if (old !== undefined && (old < ng || (old === ng && tie.get(nk)! <= nt))) return;
      cost.set(nk, ng);
      tie.set(nk, nt);
      prev.set(nk, k);
      const to = nk % UP;
      heap.push(ng + h(to % KEY, Math.floor(to / KEY)) + nt * 0.0001, nk);
    };
    // Up or down the stairs or a ladder, from its foot or its top (unless someone is in the way there).
    const link = up ? tops!.down.get(flat) : tops?.up.get(flat);
    if (link) {
      const there = boxAt(link.to % KEY, Math.floor(link.to / KEY));
      if (!others.some((o) => !!o.up !== up && !o.pass && overlaps(there, o.box))) visit(up ? link.to : link.to + UP, link.squares, 1);
    }
    for (const [dx, dy] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx + cs > W || ny + cs > H) continue;
      const flatTo = ny * KEY + nx;
      const nk = up ? flatTo + UP : flatTo;
      if (done.has(nk)) continue;
      if (up && !stepsAlong(tops!, flat, flatTo, dx, dy)) continue;
      // Walls and closed doors: every square of the creature's space has to get through.
      if (rules.place && !up) {
        let blocked = false;
        for (let j = 0; j < cs && !blocked; j++)
          for (let i = 0; i < cs && !blocked; i++) {
            if (stepBlocked(rules.place, { x: x + i + 0.5, y: y + j + 0.5 }, { x: nx + i + 0.5, y: ny + j + 0.5 })) blocked = true;
          }
        if (blocked) continue;
      }
      // Stalls and wagons (someone put on top of one still gets off it).
      if (rules.filled && !up) {
        const full = (bx: number, by: number) => Array.from({ length: cs * cs }, (_, i) => rules.filled!({ x: bx + (i % cs) + 0.5, y: by + Math.floor(i / cs) + 0.5 })).some(Boolean);
        if (full(nx, ny) && !full(x, y)) continue;
      }
      // Other creatures: some can be passed (slowly), others not at all.
      const box = boxAt(nx, ny);
      let rough = false;
      let stopped = false;
      for (const o of others) {
        if (!!o.up !== up || !overlaps(box, o.box)) continue;
        if (!o.pass) {
          stopped = true;
          break;
        }
        if (o.rough) rough = true;
      }
      if (stopped) continue;
      // (up there: the stairs, "a slope of 20 degrees or more", and spells)
      if (up) rough ||= tops!.steps.has(flatTo) || !!rules.difficultUp?.({ x: nx + 0.5, y: ny + 0.5 });
      // Difficult Terrain: any square newly entered that is difficult makes the step cost 2.
      else if (!rough && rules.difficult) {
        for (let j = 0; j < cs && !rough; j++)
          for (let i = 0; i < cs && !rough; i++) {
            const cx = nx + i;
            const cy = ny + j;
            if (cx >= x && cx < x + cs && cy >= y && cy < y + cs) continue; // already standing there
            if (rules.difficult({ x: cx + 0.5, y: cy + 0.5 })) rough = true;
          }
      }
      const round = !up && !!rules.avoid && !(nk === goalKey) && rules.avoid({ x: nx + cs / 2, y: ny + cs / 2 });
      visit(nk, (rough ? 2 : 1) + (round ? 4 : 0), dx && dy ? 1.4142 : 1);
    }
  }
  return { cost, prev, cellSpan: cs, centre, start };
}

/** Whether one can step from one square up on the wall to the next: no higher than a step of the stairs, and not over a corner. */
function stepsAlong(t: WallTops, from: number, to: number, dx: number, dy: number): boolean {
  const height = t.tops.get(to);
  if (height === undefined || Math.abs(height - t.tops.get(from)!) > FEET_PER_SQUARE) return false;
  return !dx || !dy || t.steps.has(from) || t.steps.has(to) || t.tops.has(from + dx) || t.tops.has(from + dy * KEY);
}

/** Puts a creature somewhere: from now on it stands on this spot, not where it still stood before (`off`). */
export function putAt(t: Spot & { off?: Point }, at: Step) {
  Object.assign(t, { x: at.x, y: at.y, up: at.up || undefined });
  delete t.off;
}

/** Whether a creature may stop at a spot (no one else's space there: "You can't willingly end a move in a space occupied by another creature"). */
export const freeToStop = (spot: Step, span: number, others: { box: Box; up?: boolean }[]) => !others.some((o) => !!o.up === !!spot.up && overlaps(boxOf(spot, span), o.box));

/**
 * The cheapest way for a creature (centre `from`, `span` squares across) to get to `to`, or null
 * if there is none within `maxSquares`. The last step is the exact spot asked for (snapped).
 */
export function findRoute(rules: MoveRules, from: Step, to: Step, span = 1, maxSquares = Infinity): Route | null {
  const end = snapToSquare(to, span, rules.board);
  const s = search(rules, from, span, maxSquares, { ...end, up: to.up });
  const cs = s.cellSpan;
  const flat = span < 1 ? Math.floor(end.y) * KEY + Math.floor(end.x) : Math.round(end.y - cs / 2) * KEY + Math.round(end.x - cs / 2);
  const goal = to.up && cs === 1 && rules.tops?.tops.has(flat) ? flat + UP : flat;
  const squares = s.cost.get(goal);
  if (squares === undefined) return null;
  const keys = [goal];
  while (keys[0] !== s.start) keys.unshift(s.prev.get(keys[0])!);
  const steps = keys.map((k) => s.centre(k));
  // Tiny creatures: from and to their own quarter of the square.
  if (span < 1) {
    steps[0] = { ...steps[0], x: from.x, y: from.y };
    steps[steps.length - 1] = { ...steps[steps.length - 1], ...end };
  }
  return { steps, squares };
}

/** The spots a creature can move to within `maxSquares` (where it may stop), with what each costs. */
export function reachableSpots(rules: MoveRules, from: Step, span = 1, maxSquares: number): { at: Step; squares: number }[] {
  const s = search(rules, from, span, maxSquares);
  const out: { at: Step; squares: number }[] = [];
  for (const [k, squares] of s.cost) {
    const at = s.centre(k); // (a Tiny creature: the middle of the square)
    // (where someone else stands can be passed through, not stopped in; a Tiny creature finds a free quarter)
    if (k === s.start || span < 1 || freeToStop(at, span, rules.others ?? [])) out.push({ at, squares });
  }
  return out;
}

/** The squares (top-left corners, as "x,y") covered by a creature standing at any of these spots. */
export function squaresCovered(spots: Point[], span: number): Set<string> {
  const out = new Set<string>();
  const cs = Math.max(1, Math.round(span));
  for (const p of spots) {
    const x0 = span < 1 ? Math.floor(p.x) : Math.round(p.x - cs / 2);
    const y0 = span < 1 ? Math.floor(p.y) : Math.round(p.y - cs / 2);
    for (let j = 0; j < cs; j++) for (let i = 0; i < cs; i++) out.add(`${x0 + i},${y0 + j}`);
  }
  return out;
}

/** A small binary heap of keys by priority (lowest first). */
class Heap {
  private p: number[] = [];
  private k: number[] = [];
  get size() {
    return this.k.length;
  }
  push(priority: number, key: number) {
    const p = this.p;
    const k = this.k;
    let i = k.length;
    p.push(priority);
    k.push(key);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (p[up] <= p[i]) break;
      [p[up], p[i]] = [p[i], p[up]];
      [k[up], k[i]] = [k[i], k[up]];
      i = up;
    }
  }
  pop(): number | undefined {
    const p = this.p;
    const k = this.k;
    if (!k.length) return undefined;
    const top = k[0];
    const lastP = p.pop()!;
    const lastK = k.pop()!;
    if (k.length) {
      p[0] = lastP;
      k[0] = lastK;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < k.length && p[l] < p[m]) m = l;
        if (r < k.length && p[r] < p[m]) m = r;
        if (m === i) break;
        [p[m], p[i]] = [p[i], p[m]];
        [k[m], k[i]] = [k[i], k[m]];
        i = m;
      }
    }
    return top;
  }
}

/** Whether a point (a tap on the map) is on a creature's space. */
function standsAt(t: Spot, at: Point, slack = 0.05): boolean {
  const half = (spanOf(t) || 1) / 2 + slack;
  return Math.abs(t.x - at.x) <= half && Math.abs(t.y - at.y) <= half;
}

/** Whom a tap means: the one tapped (`id`), else whoever stands at that spot (at that height first). */
export const tapped = <T extends Spot & { id: string }>(tokens: T[], at: Step, id?: string): T | undefined => {
  const there = tokens.filter((t) => standsAt(t, at));
  return tokens.find((t) => t.id === id) ?? there.find((t) => !!t.up === !!at.up) ?? there[0];
};
