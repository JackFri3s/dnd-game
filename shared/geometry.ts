// Map geometry on the square grid (see grid.ts). Positions are map units:
// 1 unit = 1 square = 5 feet = 1 inch on a calibrated Main Screen (by default).
// Creatures stand on squares; ranges count squares (diagonals too); spell areas cover the
// squares that lie at least half inside their shape.

import type { AreaShape } from './rules.ts';
import { type Box, type Spot, boxOf, cellsOf, feetBetween, overlaps, snapToSquare, spanOf, squaresUnder } from './grid.ts';

export interface Point {
  x: number;
  y: number;
}

const FEET_PER_UNIT = 5;
/** A Medium creature takes one square: its token is drawn a little under one unit across. */
export const TOKEN_RADIUS = 0.45;

export interface BoardSize {
  w: number; // map units
  h: number;
}

export const toUnits = (feet: number) => feet / FEET_PER_UNIT;
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Keeps a point (a view, a spot) on the board. */
export function clampToBoard(p: Point, board: BoardSize): Point {
  return {
    x: Math.min(board.w - TOKEN_RADIUS, Math.max(TOKEN_RADIUS, p.x)),
    y: Math.min(board.h - TOKEN_RADIUS, Math.max(TOKEN_RADIUS, p.y)),
  };
}

export const onBoard = (p: Point, board: BoardSize) => p.x >= 0 && p.y >= 0 && p.x <= board.w && p.y <= board.h;


/** Whether `target` is within `rangeFt` of `from`, counted in squares like on a battle map. */
export function inRange(from: Spot, target: Spot, rangeFt: number) {
  return feetBetween(from, target) <= rangeFt + 0.01;
}

/** Whether a creature of `span` squares standing at `p` would share ground with any of `taken`. */
/** (Someone up on the wall crowds nobody on the ground.) */
export function crowds(p: Spot, span: number, taken: Spot[]): boolean {
  const box = boxOf(p, span);
  return taken.some((t) => !!t.up === !!p.up && overlaps(box, boxOf(t, spanOf(t) || 1)));
}

/**
 * The nearest free spot to `start` where a creature `span` squares across fits, lined up with
 * the squares and not on anyone's space. Searched ring by ring of squares around `start`.
 */
export function freeSpotNear(start: Spot, taken: Spot[], board: BoardSize, avoid?: (p: Point) => boolean, span = 1): Point {
  const ok = (p: Point) => !crowds({ ...p, up: start.up }, span, taken) && !avoid?.(p);
  const s = snapToSquare(start, span, board);
  if (ok(s)) return s;
  const step = span < 1 ? 0.5 : 1;
  for (let ring = 1; ring < 40; ring++) {
    const spots: Point[] = [];
    for (let i = -ring; i <= ring; i++) {
      spots.push({ x: s.x + i * step, y: s.y - ring * step }, { x: s.x + i * step, y: s.y + ring * step });
      if (Math.abs(i) < ring) spots.push({ x: s.x - ring * step, y: s.y + i * step }, { x: s.x + ring * step, y: s.y + i * step });
    }
    // Nearest to where it was wanted first.
    spots.sort((a, b) => dist(a, start) - dist(b, start));
    for (const p of spots) {
      const q = snapToSquare(p, span, board);
      if (Math.abs(q.x - p.x) > 1e-6 || Math.abs(q.y - p.y) > 1e-6) continue; // off the board
      if (ok(q)) return q;
    }
  }
  return s;
}

// ---------------------------------------------------------------------------
// Spell areas
// ---------------------------------------------------------------------------

export interface AreaSpec {
  shape: AreaShape;
  sizeFt: number; // radius, length or side
  widthFt?: number; // lines
}

/** Whether the area starts at the caster (cone, line, emanation, "Self" cubes) or at a chosen point. */
export function fromCaster(spec: AreaSpec, rangeFt: number | null) {
  return spec.shape === 'cone' || spec.shape === 'line' || spec.shape === 'emanation' || (spec.shape === 'cube' && rangeFt === 0);
}

export type AreaGeometry =
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'polygon'; points: Point[] };

const rectPoints = (b: Box): Point[] => [
  { x: b.x0, y: b.y0 },
  { x: b.x1, y: b.y0 },
  { x: b.x1, y: b.y1 },
  { x: b.x0, y: b.y1 },
];

/**
 * The shape an area covers on the grid. `origin` is the caster's position (`span`: the
 * caster's squares across), `target` the point aimed at (the centre for spheres, the
 * direction for cones and lines). Lined up with the squares: spheres and cylinders centred on
 * a corner of squares, cubes along grid lines, cones and lines starting at a corner or the
 * middle of a side of the caster's space.
 */
function areaGeometry(spec: AreaSpec, origin: Point, target: Point, rangeFt: number | null, span = 1): AreaGeometry {
  const size = toUnits(spec.sizeFt);
  if (spec.shape === 'sphere' || spec.shape === 'cylinder') return { kind: 'circle', cx: Math.round(target.x), cy: Math.round(target.y), r: size };
  const me = cellsOf(snapToSquare(origin, span), span);
  if (spec.shape === 'emanation') {
    const n = Math.round(size);
    return { kind: 'polygon', points: rectPoints({ x0: me.x0 - n, y0: me.y0 - n, x1: me.x1 + n, y1: me.y1 + n }) };
  }
  const s = Math.max(1, Math.round(size));
  if (spec.shape === 'cube' && !fromCaster(spec, rangeFt)) {
    // Centred on the aimed point, its sides on grid lines.
    const x0 = Math.round(target.x - s / 2);
    const y0 = Math.round(target.y - s / 2);
    return { kind: 'polygon', points: rectPoints({ x0, y0, x1: x0 + s, y1: y0 + s }) };
  }
  const c = { x: (me.x0 + me.x1) / 2, y: (me.y0 + me.y1) / 2 };
  let dx = target.x - c.x;
  let dy = target.y - c.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  if (spec.shape === 'cube') {
    // From the caster: against one side of its space, or against a corner when aimed at one.
    const sx = Math.abs(dx) > 0.383 ? Math.sign(dx) : 0;
    const sy = Math.abs(dy) > 0.383 ? Math.sign(dy) : 0;
    const x0 = sx > 0 ? me.x1 : sx < 0 ? me.x0 - s : Math.round(c.x - s / 2);
    const y0 = sy > 0 ? me.y1 : sy < 0 ? me.y0 - s : Math.round(c.y - s / 2);
    return { kind: 'polygon', points: rectPoints({ x0, y0, x1: x0 + s, y1: y0 + s }) };
  }
  // Cones and lines start on the edge of the caster's space: at a corner or the middle of a side.
  const half = (me.x1 - me.x0) / 2;
  const reach = half / Math.max(Math.abs(dx), Math.abs(dy));
  const edge = {
    x: Math.min(me.x1, Math.max(me.x0, Math.round((c.x + dx * reach) * 2) / 2)),
    y: Math.min(me.y1, Math.max(me.y0, Math.round((c.y + dy * reach) * 2) / 2)),
  };
  const px = -dy; // perpendicular
  const py = dx;
  const at = (along: number, across: number): Point => ({ x: edge.x + dx * along + px * across, y: edge.y + dy * along + py * across });
  if (spec.shape === 'cone') {
    // "A Cone's width at any point along its length is equal to that point's distance from the point of origin."
    return { kind: 'polygon', points: [edge, at(size, -size / 2), at(size, size / 2)] };
  }
  const w = toUnits(spec.widthFt ?? 5) / 2;
  return { kind: 'polygon', points: [at(0, -w), at(size, -w), at(size, w), at(0, w)] };
}

/** SVG path data for the true shape of an area (round for a ball), however its squares fall. `round`: corners rounded this much. */
export function geometryPath(g: AreaGeometry, round = 0): string {
  if (g.kind === 'circle') {
    return `M${g.cx - g.r},${g.cy}a${g.r},${g.r} 0 1,0 ${2 * g.r},0a${g.r},${g.r} 0 1,0 ${-2 * g.r},0Z`;
  }
  if (round) {
    const n = g.points.length;
    // (from each corner a step towards the ones before and after it)
    const to = (p: Point, q: Point) => {
      const k = Math.min(0.5, round / (Math.hypot(q.x - p.x, q.y - p.y) || 1));
      return `${(p.x + (q.x - p.x) * k).toFixed(3)},${(p.y + (q.y - p.y) * k).toFixed(3)}`;
    };
    return `M${g.points.map((p, i) => `${to(p, g.points[(i + n - 1) % n])}A${round},${round} 0 0,1 ${to(p, g.points[(i + 1) % n])}`).join('L')}Z`;
  }
  return `M${g.points.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join('L')}Z`;
}

function insideShape(g: AreaGeometry, x: number, y: number): boolean {
  if (g.kind === 'circle') return (x - g.cx) ** 2 + (y - g.cy) ** 2 <= g.r * g.r + 1e-9;
  let inside = false;
  const pts = g.points;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** How many squares across an area may be before it is too big to count square by square. */
const MAX_AREA_SIDE = 240;

/**
 * The squares an area affects ("x,y" of each square's top-left corner): those at least half
 * inside its shape (measured on 16 points spread over each square). Cubes lie along grid
 * lines, so their squares are exact. An emanation is every square within its distance of the
 * caster's space, counted like a range, without the caster's own squares ("An Emanation's
 * origin (creature or object) isn't included in the area of effect").
 */
export function areaSquares(spec: AreaSpec, origin: Point, target: Point, rangeFt: number | null, span = 1): Set<string> {
  const out = new Set<string>();
  const g = areaGeometry(spec, origin, target, rangeFt, span);
  let box: Box;
  if (g.kind === 'circle') box = { x0: Math.floor(g.cx - g.r), y0: Math.floor(g.cy - g.r), x1: Math.ceil(g.cx + g.r), y1: Math.ceil(g.cy + g.r) };
  else {
    const xs = g.points.map((p) => p.x);
    const ys = g.points.map((p) => p.y);
    box = { x0: Math.floor(Math.min(...xs) + 1e-6), y0: Math.floor(Math.min(...ys) + 1e-6), x1: Math.ceil(Math.max(...xs) - 1e-6), y1: Math.ceil(Math.max(...ys) - 1e-6) };
  }
  if (box.x1 - box.x0 > MAX_AREA_SIDE || box.y1 - box.y0 > MAX_AREA_SIDE) return out;
  if (spec.shape === 'emanation' || spec.shape === 'cube') {
    const me = spec.shape === 'emanation' ? cellsOf(snapToSquare(origin, span), span) : null;
    for (let y = box.y0; y < box.y1; y++)
      for (let x = box.x0; x < box.x1; x++) {
        if (me && x >= me.x0 && x < me.x1 && y >= me.y0 && y < me.y1) continue;
        out.add(`${x},${y}`);
      }
    return out;
  }
  for (let y = box.y0; y < box.y1; y++)
    for (let x = box.x0; x < box.x1; x++) {
      let n = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) if (insideShape(g, x + (i + 0.5) / 4, y + (j + 0.5) / 4)) n++;
      if (n >= 8) out.add(`${x},${y}`);
    }
  return out;
}

/** Whether a creature (or a point) is in an area: any square of its space is one the area affects. */
export function inAreaSquares(squares: Set<string>, p: Spot): boolean {
  return squaresUnder(p).some((c) => squares.has(`${c.x},${c.y}`));
}

type AreaLike = { shape: AreaShape; sizeFt: number; widthFt?: number; rangeFt: number | null; origin: Point; target: Point; tokenId?: string | null };

/** The squares of an area on the map (the caster's size counts for emanations, cones and lines). */
export function squaresOfArea(a: AreaLike, tokens: (Spot & { id: string })[] = []): Set<string> {
  const caster = a.tokenId ? tokens.find((t) => t.id === a.tokenId) : undefined;
  return areaSquares({ shape: a.shape, sizeFt: a.sizeFt, widthFt: a.widthFt }, a.origin, a.target, a.rangeFt, caster ? spanOf(caster) || 1 : 1);
}

/** The shape of an area on the map, lined up with the squares like `squaresOfArea`. */
export function geometryOfArea(a: AreaLike, tokens: (Spot & { id: string })[] = []): AreaGeometry {
  const caster = a.tokenId ? tokens.find((t) => t.id === a.tokenId) : undefined;
  return areaGeometry({ shape: a.shape, sizeFt: a.sizeFt, widthFt: a.widthFt }, a.origin, a.target, a.rangeFt, caster ? spanOf(caster) || 1 : 1);
}

/** "20 ft radius", "15 ft cone", "100 ft line". */
export function describeArea(spec: AreaSpec, format: (ft: number) => string) {
  const names: Record<AreaShape, string> = {
    sphere: 'radius',
    cylinder: 'radius',
    emanation: 'around you',
    cone: 'cone',
    cube: 'cube',
    line: 'line',
  };
  return `${format(spec.sizeFt)} ${names[spec.shape]}`;
}

// ---------------------------------------------------------------------------
// Old saved games used a hex grid: convert their positions.
// ---------------------------------------------------------------------------

/** Centre of an old hex (axial q, r; pointy-top, 1 unit wide). */
export function fromHex(q: number, r: number): Point {
  return { x: q + r / 2 + 0.5, y: r * (Math.sqrt(3) / 2) + 0.6 };
}
