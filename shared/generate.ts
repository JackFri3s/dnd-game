// Procedural generators: villages, building interiors, dungeons and caves.
// Everything comes from a seed (same seed + same context = same place), in map
// units (1 = 5 ft = one square of the grid). Things are the grid's size (rooms, furniture,
// doors and corridors in whole squares) but laid out freely: buildings stand at natural
// angles along winding roads, fields, gardens, trees and walls follow the land. Entrances
// and arrival spots are square centres, and every way in can be walked square by square.
// The generators only make the data; how it looks is up to the map renderer (client/src/map/).

import { dist, type Point } from './geometry.ts';
import { LOOK, PERSONALITY, SECRET, innName, makeNoise, makeRng, personName, placeName, type Rng } from './random.ts';
import type { BuildingType, Entrance, Feature, Npc, Place, PlaceContext, Roof, RoofLook, GenerateKind, SquareShape, Stand } from './places.ts';
import { inBuilding } from './places.ts';
import { findStands, placeFolk, varyLooks } from './stands.ts';
import { distToSegment, onSquare, pointInPoly, r2, rect, rockOn } from './shapes.ts';
import { buildingFrame, hasUpstairs, makeBuilding, pickShape, shiftFeature, type MadeBuilding, type Shape } from './buildings.ts';
import { generateWild } from './land.ts';
import { generateUnderground, pickUnderground, undergroundFromText } from './dungeons.ts';
import type { UndergroundKind } from './underground.ts';
import { NATURE, pickTree, villagePatches } from './biome-land.ts';
import { openGrassIn, settledMask } from './coverage.ts';
import { backPart, inPlot, plotAt, type Plot } from './plots.ts';
import { layPiece, pickPiece, pieceBox, type Piece, type Spot as PieceSpot } from './pieces.ts';
import { LOT, Lots, Props, convex, fieldFeatures, fieldsAlong, frontOf, groundWarp, local, wobbly, pickCrop, probesOf, simplifyLine, yardBehind, type Farmland, type Frame } from './settle.ts';

export type GeneratedPlace = Omit<Place, 'id' | 'parentId' | 'parentEntranceId'>;
type Wall = number[]; // [x1, y1, x2, y2]

// ---------------------------------------------------------------------------
// The DM's description steers the generator
// ---------------------------------------------------------------------------

export interface Flavour {
  river: boolean;
  walled: boolean;
  ruined: boolean; // haunted / abandoned
  market: boolean;
  farming: boolean;
  mining: boolean;
  holy: boolean;
  dark: boolean; // fewer, more nervous people
}

export function readContext(ctx: PlaceContext, rng: Rng): Flavour {
  const text = `${ctx.description} ${ctx.mood}`.toLowerCase();
  const has = (...words: string[]) => words.some((w) => text.includes(w));
  return {
    river: has('river', 'fishing', 'fisher', 'lake', 'mill', 'bridge', 'water', 'boat') || rng.chance(0.35),
    walled: has('wall', 'fort', 'war', 'palisade', 'border', 'besieged', 'guard'),
    ruined: has('haunted', 'abandoned', 'ruin', 'cursed', 'plague', 'burned', 'deserted', 'war-torn'),
    market: has('market', 'trade', 'merchant', 'rich', 'festival', 'fair', 'festive'),
    farming: has('farm', 'harvest', 'field', 'crop', 'sheep', 'cattle') || rng.chance(0.6),
    mining: has('mine', 'miner', 'cave', 'mountain', 'ore', 'dwar'),
    holy: has('temple', 'holy', 'church', 'shrine', 'pilgrim', 'priest', 'cult'),
    dark: has('haunted', 'fear', 'dark', 'cursed', 'dread', 'plague', 'abandoned', 'war'),
  };
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

const edges = (poly: Point[]): Wall[] => poly.map((p, i) => [p.x, p.y, poly[(i + 1) % poly.length].x, poly[(i + 1) % poly.length].y]);
const boxOf = (pts: Point[], pad: number) => [Math.min(...pts.map((p) => p.x)) - pad, Math.min(...pts.map((p) => p.y)) - pad, Math.max(...pts.map((p) => p.x)) + pad, Math.max(...pts.map((p) => p.y)) + pad];
const overlaps = (a: number[], b: number[]) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

export function distToPolyline(p: Point, pts: Point[]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) best = Math.min(best, distToSegment(p, pts[i], pts[i + 1]));
  return best;
}

/** The shortest distance between two line segments (0 if they cross). */
export function segmentGap(a: Point, b: Point, c: Point, d: Point) {
  if (segmentIntersection(a, b, c, d)) return 0;
  return Math.min(distToSegment(a, c, d), distToSegment(b, c, d), distToSegment(c, a, b), distToSegment(d, a, b));
}

function segmentIntersection(a: Point, b: Point, c: Point, d: Point): Point | null {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } : null;
}

/** A wobbly path from a to b (roads, rivers). */
export function wobblyPath(rng: Rng, a: Point, b: Point, wobble: number, step = 6): Point[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const n = Math.max(2, Math.round(len / step));
  const px = -(b.y - a.y) / len;
  const py = (b.x - a.x) / len;
  let off = 0;
  const pts: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (i > 0 && i < n) off = Math.max(-wobble, Math.min(wobble, off + rng.range(-wobble / 2, wobble / 2)));
    else off = 0;
    pts.push({ x: a.x + (b.x - a.x) * t + px * off, y: a.y + (b.y - a.y) * t + py * off });
  }
  return pts;
}

/** Rounds a polyline's corners (keeps its two ends). */
export function chaikin(pts: Point[], iterations: number): Point[] {
  let out = pts;
  for (let k = 0; k < iterations; k++) {
    const next: Point[] = [out[0]];
    for (let i = 0; i < out.length - 1; i++) {
      const a = out[i];
      const b = out[i + 1];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

/** Walks along a polyline: the point and direction at a distance from its start. */
export function walker(pts: Point[]) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  const length = cum[cum.length - 1];
  const at = (d: number) => {
    let i = 1;
    while (i < pts.length - 1 && cum[i] < d) i++;
    const a = pts[i - 1];
    const b = pts[i];
    const t = Math.max(0, Math.min(1, (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)));
    return { p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, dir: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  return { length, at };
}

/** Where a ray from p (angle a) leaves a w × h map. */
export function toEdge(p: Point, a: number, w: number, h: number): Point {
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const ts = [dx > 1e-6 ? (w - p.x) / dx : Infinity, dx < -1e-6 ? -p.x / dx : Infinity, dy > 1e-6 ? (h - p.y) / dy : Infinity, dy < -1e-6 ? -p.y / dy : Infinity];
  const t = Math.min(...ts);
  return { x: p.x + dx * t, y: p.y + dy * t };
}

const angleDiff = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** A coarse map of what's already used, for placing things quickly. */
export class Occupancy {
  readonly cells: Uint8Array;
  private readonly cw: number;
  private readonly ch: number;
  constructor(w: number, h: number) {
    this.cw = Math.ceil(w);
    this.ch = Math.ceil(h);
    this.cells = new Uint8Array(this.cw * this.ch);
  }
  get(x: number, y: number) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= this.cw || iy >= this.ch) return 255;
    return this.cells[iy * this.cw + ix];
  }
  private set(ix: number, iy: number, v: number) {
    if (ix < 0 || iy < 0 || ix >= this.cw || iy >= this.ch) return;
    this.cells[iy * this.cw + ix] = v;
  }
  markPoly(poly: Point[], v: number, margin = 0) {
    const xs = poly.map((p) => p.x);
    const ys = poly.map((p) => p.y);
    for (let y = Math.floor(Math.min(...ys) - margin); y <= Math.max(...ys) + margin; y++)
      for (let x = Math.floor(Math.min(...xs) - margin); x <= Math.max(...xs) + margin; x++) {
        const c = { x: x + 0.5, y: y + 0.5 };
        if (pointInPoly(c, poly) || (margin > 0 && poly.some((p, i) => distToSegment(c, p, poly[(i + 1) % poly.length]) < margin))) this.set(x, y, v);
      }
  }
  markLine(pts: Point[], radius: number, v: number) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      for (let y = Math.floor(Math.min(a.y, b.y) - radius); y <= Math.max(a.y, b.y) + radius; y++)
        for (let x = Math.floor(Math.min(a.x, b.x) - radius); x <= Math.max(a.x, b.x) + radius; x++) {
          if (distToSegment({ x: x + 0.5, y: y + 0.5 }, a, b) < radius) this.set(x, y, v);
        }
    }
  }
  free(pts: Point[]) {
    return pts.every((p) => this.get(p.x, p.y) === 0);
  }
}

/**
 * A name nobody in `others` has, first name or surname (tokens show first names, houses
 * are named after surnames). Gives up after a few tries rather than loop forever.
 */
function freshName(rng: Rng, others: { name: string }[]): string {
  const firsts = new Set(others.map((o) => o.name.split(' ')[0]));
  const lasts = new Set(others.map((o) => o.name.split(' ')[1]));
  let name = personName(rng);
  // Both names new if that's easy; in a big town at least a new first name.
  for (let i = 0; i < 24 && (firsts.has(name.split(' ')[0]) || (i < 12 && lasts.has(name.split(' ')[1]))); i++) name = personName(rng);
  return name;
}

/** `others`: the people already in the place, so no two share a name. */
export function makeNpc(rng: Rng, role: string, flavour: Flavour, entranceId?: string, others: { name: string }[] = []): Npc {
  const personality = flavour.dark && rng.chance(0.5) ? rng.pick(['frightened of the dark', 'nervous, keeps looking over their shoulder', 'grieving someone recently lost', 'suspicious of strangers']) : rng.pick(PERSONALITY);
  return {
    id: `n${Math.floor(rng() * 1e9).toString(36)}`,
    name: freshName(rng, others),
    role,
    personality,
    look: rng.pick(LOOK),
    secret: rng.pick(SECRET),
    ...(entranceId ? { entranceId } : {}),
  };
}

const ROLE: Partial<Record<BuildingType, string>> = {
  inn: 'innkeeper',
  smithy: 'blacksmith',
  temple: 'priest',
  shop: 'merchant',
  hall: 'village elder',
  farm: 'farmer',
  keep: 'captain of the guard',
  mill: 'miller',
  stable: 'stablehand',
  tower: 'guard',
};

/** Footprint in the village (along the road × depth), in squares (1 square = 5 ft). */
const ROOF_OF: Record<RoofLook, Roof> = { thatch: 'thatch', 'tile-red': 'wood', 'tile-brown': 'wood', shingle: 'wood', slate: 'slate' };

const BIG: Partial<Record<BuildingType, [number, number]>> = {
  inn: [12, 9],
  smithy: [8, 7],
  temple: [8, 13],
  shop: [8, 6],
  hall: [11, 9],
  keep: [14, 12],
  mill: [7, 7],
  stable: [10, 7],
  tower: [5, 5],
};

// ---------------------------------------------------------------------------
// Village
// ---------------------------------------------------------------------------

const TOWN = {
  // Capped so a town stays well under what one message can carry (the editor sends the whole map).
  small: { w: 180, h: 132, R: 30, max: 75 },
  medium: { w: 225, h: 162, R: 38, max: 125 },
  large: { w: 275, h: 198, R: 49, max: 175 },
};

const VILLAGE = {
  small: { w: 100, h: 70, R: 18, max: 60 },
  medium: { w: 136, h: 94, R: 25, max: 120 },
  large: { w: 180, h: 126, R: 33, max: 220 },
};

export function generateVillage(seed: number, ctx: PlaceContext, name?: string, town = false): GeneratedPlace {
  const rng = makeRng(seed);
  const f = readContext(ctx, rng);
  // Towns: a stone wall, a market, a keep; streets packed with houses.
  if (town) {
    f.walled = true;
    f.market = true;
  }
  const noise = makeNoise(seed);
  const { w, h, R, max } = (town ? TOWN : VILLAGE)[ctx.size];
  const villageName = name || placeName(rng);
  const c = { x: w * rng.range(0.42, 0.58), y: h * rng.range(0.42, 0.58) };
  const grid = new Occupancy(w, h);
  const features: Feature[] = [];
  const walls: Wall[] = [];
  const entrances: Entrance[] = [];
  const npcs: Npc[] = [];
  const clampIn = (p: Point, m: number) => ({ x: Math.min(w - m, Math.max(m, p.x)), y: Math.min(h - m, Math.max(m, p.y)) });

  // Where a town wall or a palisade goes: round the middle, following the lie of the land.
  const wobble = [rng.range(0, Math.PI * 2), rng.range(0, Math.PI * 2), rng.range(0.03, 0.07), rng.range(0.02, 0.05)];
  const ringOf = (rx: number, ry: number, m: number) => wallRing(c, rx, ry, wobble, w, h, m);
  const ring = town ? ringOf(R * 1.4, R * 1.25, 3) : f.walled ? ringOf(R * 1.45, R * 1.3, 2) : [];
  const ringLine = ring.length ? [...ring, ring[0]] : [];
  const insideRing = (p: Point, m: number) => pointInPoly(p, ring) && distToPolyline(p, ringLine) > m;

  // Villages: the square's shape and how clearly it is one (its own rng: towns stay as they are).
  // A long market place, a rounded one, an oval green, a wedge where a road forks off, an L, or
  // just the road widening; crisp (houses tight all round, a clear edge) to loose (the edge fades).
  const shapeRng = makeRng(seed ^ 0x5a5a);
  const sqShape: SquareShape = town ? 'rounded' : shapeRng.pick(['long', 'long', 'long', 'rounded', 'rounded', 'oval', 'oval', 'wedge', 'wedge', 'L', 'widening'] as const);
  const crisp = town ? 1 : sqShape === 'widening' ? shapeRng.range(0, 0.35) : shapeRng.range(0.15, 1);

  // ---- roads: a main road through the village, branches, and lanes (whole squares wide) ----
  type Way = { pts: Point[]; w: number; lane?: boolean };
  const roads: Way[] = [];
  const mainA = rng.range(-0.4, 0.4);
  const mainPts = [...wobblyPath(rng, toEdge(c, mainA + Math.PI, w, h), c, 5, 9), ...wobblyPath(rng, c, toEdge(c, mainA, w, h), 5, 9).slice(1)];
  roads.push({ pts: chaikin(mainPts, 3), w: 3 });
  const usedAngles = [mainA, mainA + Math.PI];
  const branches = town ? rng.int(3, 5) : ctx.size === 'small' ? rng.int(1, 2) : ctx.size === 'medium' ? rng.int(2, 3) : rng.int(3, 4);
  // (a wedge-shaped square: the first side road forks off from the middle, square off the main road)
  const forkSide = shapeRng.chance(0.5) ? 1 : -1;
  for (let i = 0; i < branches; i++) {
    let a = rng.range(0, Math.PI * 2);
    for (let tries = 0; tries < 30 && !usedAngles.every((u) => angleDiff(a, u) > 0.75); tries++) a = rng.range(0, Math.PI * 2);
    if (sqShape === 'wedge' && i === 0) a = mainA + forkSide * (Math.PI / 2 + shapeRng.range(-0.25, 0.25));
    usedAngles.push(a);
    // (villages: the side roads leave the main road out past the square, so its sides are lined
    // with houses; now and then one leaves from the middle of a side, a T)
    let from = c;
    if (!town && !(i === 0 && (rng.chance(0.4) || sqShape === 'wedge'))) {
      const mw = walker(roads[0].pts);
      let dC = 0;
      for (let d = 0, best = Infinity; d < mw.length; d += 1) {
        const e = dist(mw.at(d).p, c);
        if (e < best) [best, dC] = [e, d];
      }
      const t = rng.range(15, 15 + R * 0.6);
      const sAt = mw.at(Math.max(4, Math.min(mw.length - 4, dC + (Math.cos(a - mainA) > 0 ? t : -t))));
      from = sAt.p;
    }
    const end = rng.chance(0.7) ? toEdge(from, a, w, h) : clampIn({ x: from.x + Math.cos(a) * R * rng.range(town ? 1.8 : 1.4, town ? 2.6 : 2.2), y: from.y + Math.sin(a) * R * rng.range(town ? 1.8 : 1.4, town ? 2.6 : 2.2) }, 4);
    roads.push({ pts: chaikin(wobblyPath(rng, from, end, 4, 8), 3), w: 2.5 });
  }
  // The square in the middle (its size first: lanes and the river keep off it).
  // (a long market place along the main road, sized for its stalls: half its length and depth)
  const sqL0 = town ? rng.range(12, 14) : f.market ? rng.range(8.5, 9.5) : rng.range(7.5, 8.5);
  const sqD0 = town ? rng.range(9.2, 10) : f.market ? rng.range(7.6, 8) : rng.range(7.2, 7.6);
  // (half its length along the main road, and half its depth across it)
  const [sqL, sqD] = town
    ? [sqL0, sqD0]
    : sqShape === 'long'
      ? [shapeRng.range(10.5, 12.5), shapeRng.range(6.2, 7)]
      : sqShape === 'oval'
        ? [shapeRng.range(9, 10.5), shapeRng.range(7.2, 8.2)]
        : sqShape === 'wedge'
          ? [shapeRng.range(9, 10.5), shapeRng.range(6.8, 7.6)]
          : sqShape === 'L'
            ? [shapeRng.range(9.5, 11), shapeRng.range(6.5, 7.2)]
            : sqShape === 'widening'
              ? [shapeRng.range(10, 12), shapeRng.range(6.5, 7.5)]
              : [sqL0, sqD0];
  // (how far out it reaches from the middle at most)
  const sqR = town ? sqL : sqShape === 'wedge' || sqShape === 'L' ? Math.max(sqL, sqD * 2) : sqShape === 'widening' ? sqL * 1.3 : sqL;

  // ---- a river (worked out before the lanes, so they can stop at it) ----
  let river: Point[] | null = null;
  let riverW = 0;
  if (f.river) {
    riverW = rng.range(4.5, 6.5);
    // (clear of the square, whichever way it wanders)
    const rx = c.x + (rng.chance(0.5) ? 1 : -1) * (sqR + riverW / 2 + 9 + rng.range(0, R * 0.5));
    river = chaikin(wobblyPath(rng, { x: rx + rng.range(-6, 6), y: -2 }, { x: rx + rng.range(-6, 6), y: h + 2 }, 7, 11), 3);
  }

  // ---- lanes: from a road, square off it, on until they meet another road (making blocks of
  // houses between them), or end in a yard. Towns: they stay inside the wall, and one runs round
  // just inside it (in pieces, so it can stop at a river). ----
  if (town) {
    // (just inside the wall: the wall walk, no houses between it and the wall)
    const inner = ringOf(R * 1.4 - 3.2, R * 1.25 - 3.2, 8);
    if (inner.length) {
      const n = inner.length;
      for (let k = 0; k < 6; k++) {
        const from = Math.floor((k / 6) * n + n * 0.01);
        const to = Math.floor(((k + 1) / 6) * n - n * 0.01);
        roads.push({ pts: Array.from({ length: to - from + 1 }, (_, i) => inner[(from + i) % n]), w: 2, lane: true });
      }
    }
  }
  const laneTarget = (town ? { small: 14, medium: 22, large: 32 } : { small: 4, medium: 8, large: 13 })[ctx.size];
  const starts: Point[] = [];
  const nearestOn = (p: Point, pts: Point[]) => {
    let best = { d: Infinity, q: p };
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
      const q = { x: a.x + vx * t, y: a.y + vy * t };
      const d = dist(p, q);
      if (d < best.d) best = { d, q };
    }
    return best;
  };
  // Each road in short pieces with boxes round them, so a lane only looks at the pieces nearby.
  const chunks = new Map<Way, { pts: Point[]; box: number[] }[]>();
  const chunksOf = (o: Way) => {
    let list = chunks.get(o);
    if (!list) {
      list = [];
      for (let i = 0; i < o.pts.length - 1; i += 8) {
        const pts = o.pts.slice(i, i + 9);
        list.push({ pts, box: boxOf(pts, 0) });
      }
      chunks.set(o, list);
    }
    return list;
  };
  const roadNear = (p: Point, o: Way, reach: number) => {
    let best = { d: Infinity, q: p };
    for (const ch of chunksOf(o)) {
      if (p.x < ch.box[0] - reach || p.x > ch.box[2] + reach || p.y < ch.box[1] - reach || p.y > ch.box[3] + reach) continue;
      const n = nearestOn(p, ch.pts);
      if (n.d < best.d) best = n;
    }
    return best;
  };
  for (let tries = 0, lanes = 0; lanes < laneTarget && tries < laneTarget * 14; tries++) {
    const r = tries % 3 === 2 && roads.some((x) => x.lane) ? rng.pick(roads.filter((x) => x.lane)) : rng.pick(roads.filter((x) => !x.lane));
    const walk = walker(r.pts);
    const s = walk.at(rng.range(0, walk.length));
    const dc = dist(s.p, c);
    if (dc < sqR + 6 || (town ? !insideRing(s.p, 9) : dc > R * 1.4)) continue;
    // (lanes leave a road at least a block apart)
    if (starts.some((q) => dist(q, s.p) < (town ? 17 : 18))) continue;
    let a = s.dir + (rng.chance(0.5) ? 1 : -1) * (Math.PI / 2 + rng.range(-0.25, 0.25));
    const pts: Point[] = [s.p];
    let p = s.p;
    let joined = false;
    let crowded = 0;
    const most = town ? R * 1.3 : R * rng.range(0.5, 0.9);
    for (let step = 0; step * 1.5 < most; step++) {
      a += rng.range(-0.07, 0.07);
      p = { x: p.x + Math.cos(a) * 1.5, y: p.y + Math.sin(a) * 1.5 };
      if (p.x < 4 || p.y < 4 || p.x > w - 4 || p.y > h - 4) break;
      if (town ? !insideRing(p, 5) : dist(p, c) > R * 1.35) break;
      if (river && distToPolyline(p, river) < riverW / 2 + 2.5) break;
      if (dist(p, c) < sqR + 2) break;
      // Meets another road: joins it there.
      const other = step > 3 ? roads.find((o) => o !== r && roadNear(p, o, 2).d < o.w / 2 + 0.8) : undefined;
      if (other) {
        pts.push(roadNear(p, other, 2).q);
        joined = true;
        break;
      }
      // (keeps a block's depth from roads running alongside)
      if (step > 3 && roads.some((o) => o !== r && roadNear(p, o, 13).d < 13)) crowded++;
      pts.push(p);
    }
    const len = (pts.length - 1) * 1.5;
    if (len < 10 || crowded > pts.length * 0.3 || (town && !joined && len < R * 0.4)) continue;
    starts.push(s.p);
    roads.push({ pts: chaikin(pts, 2), w: 2, lane: true });
    lanes++;
  }

  // Villages: where a wide wedge round the square has no street at all, a lane runs out from the
  // square through it (on until it meets another road or the village ends), so the houses can
  // close in round the square on every side instead of leaving a lawn behind it.
  if (!town) {
    const mw = walker(roads[0].pts);
    let ax = mainA;
    for (let d = 0, best = Infinity; d < mw.length; d += 1) {
      const q = mw.at(d);
      if (dist(q.p, c) < best) [best, ax] = [dist(q.p, c), q.dir];
    }
    const angs: number[] = [];
    for (const r of roads)
      for (const p of r.pts) {
        const d = dist(p, c);
        if (d > sqR + 3 && d < R * 1.1) angs.push(Math.atan2(p.y - c.y, p.x - c.x));
      }
    angs.sort((x, y) => x - y);
    const gaps: [number, number][] = [];
    for (let i = 0; i < angs.length; i++) {
      const a0 = angs[i];
      const a1 = i + 1 < angs.length ? angs[i + 1] : angs[0] + Math.PI * 2;
      if (a1 - a0 > 1.35) gaps.push([a0, a1]);
    }
    for (const [g0, g1] of gaps) {
      // A back lane round behind the houses on the square, from the road on one side of the
      // wedge part way round (on to the road on the other side if the wedge is narrow, else
      // ending as a spur out to the fields), never a ring drawn with compasses: it wanders in and
      // out and its middle is not the square's.
      const rr = sqR + rng.range(13, 16);
      const span = Math.min(g1 - g0, rng.range(1.5, 2.1));
      const fromEnd = rng.chance(0.5);
      const [a0, a1] = fromEnd ? [g1 - span, g1] : [g0, g0 + span];
      const swell = rng.range(2.4, 3.6);
      const ph = rng.range(0, Math.PI * 2);
      const drift = rng.range(-3, 3);
      const pts: Point[] = [];
      const steps = Math.max(3, Math.ceil(((a1 - a0) * rr) / 1.5));
      let wob = 0;
      for (let k = 0; k <= steps; k++) {
        wob = Math.max(-1.2, Math.min(1.2, wob + rng.range(-0.25, 0.25)));
        const u = k / steps;
        const a = a0 + (a1 - a0) * u;
        // (the free end bends outwards a little, as a lane off to the fields would)
        const out = (fromEnd ? 1 - u : u) > 0.75 ? ((fromEnd ? 1 - u : u) - 0.75) * 10 : 0;
        const r = rr + wob + swell * Math.sin(u * Math.PI * 1.6 + ph) + drift * (fromEnd ? 1 - u : u) + out;
        const p = { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r };
        if (p.x < 4 || p.y < 4 || p.x > w - 4 || p.y > h - 4 || (river && distToPolyline(p, river) < riverW / 2 + 2.5)) {
          if (pts.length > 1) break;
          pts.length = 0;
          continue;
        }
        pts.push(p);
      }
      if (pts.length < 6) continue;
      // (each end joins the nearest road, if there's one close by)
      for (const end of [0, 1]) {
        const p = end ? pts[pts.length - 1] : pts[0];
        let best: { d: number; q: Point } | null = null;
        for (const o of roads) {
          const n = roadNear(p, o, 8);
          if (n.d < 8 && (!best || n.d < best.d)) best = n;
        }
        if (best) {
          if (end) pts.push(best.q);
          else pts.unshift(best.q);
        }
      }
      // (trimmed back if it runs along another road too closely)
      const trimmed = pts.filter((p, k) => k === 0 || k === pts.length - 1 || roads.every((o) => roadNear(p, o, 4).d > o.w / 2 + 3));
      if (trimmed.length >= 6) roads.push({ pts: chaikin(trimmed, 2), w: 2, lane: true });
    }
  }

  // ---- the river, with bridges where roads cross it ----
  if (river) {
    features.push({ t: 'water', pts: river, w: riverW });
    grid.markLine(river, riverW / 2 + 1.6, 3);
  }
  // Lanes stop at the river rather than each getting a bridge.
  if (river) {
    for (let i = roads.length - 1; i >= 0; i--) {
      const r = roads[i];
      if (!r.lane) continue;
      const k = r.pts.findIndex((p, j) => j < r.pts.length - 1 && distToPolyline(p, river!) < riverW / 2 + 1.5);
      if (k < 0) continue;
      if (k < 4) roads.splice(i, 1);
      else r.pts = r.pts.slice(0, k);
    }
  }
  // Roads cross the river square on, each crossing with its own bridge: a road that would cross
  // and soon come back keeps to its own bank instead, and one meeting the river at a shallow
  // angle turns to cross straight over. (Bridges never touch: a road crossing right by another
  // road's bridge uses that one.)
  const bridges: { a: Point; b: Point; w: number }[] = [];
  if (river) {
    const water = river;
    const reach = riverW / 2 + 2;
    // The nearest point of the river, and the way across it there (a unit normal).
    const across = (p: Point) => {
      let best = { d: Infinity, q: p, nx: 0, ny: 0 };
      for (let j = 0; j < water.length - 1; j++) {
        const a = water[j];
        const vx = water[j + 1].x - a.x;
        const vy = water[j + 1].y - a.y;
        const len = Math.hypot(vx, vy) || 1;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (len * len)));
        const q = { x: a.x + vx * t, y: a.y + vy * t };
        const d = dist(p, q);
        if (d < best.d) best = { d, q, nx: -vy / len, ny: vx / len };
      }
      return best;
    };
    const bank = (p: Point, side: number) => {
      const s = across(p);
      return { x: s.q.x + s.nx * side * reach, y: s.q.y + s.ny * side * reach };
    };
    const sideOf = (p: Point) => {
      const s = across(p);
      return Math.sign((p.x - s.q.x) * s.nx + (p.y - s.q.y) * s.ny) || 1;
    };
    type Crossing = { i: number; p: Point; sin: number; along: number };
    const crossingsOf = (pts: Point[]) => {
      const out: Crossing[] = [];
      let along = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        for (let j = 0; j < water.length - 1; j++) {
          const x = segmentIntersection(pts[i], pts[i + 1], water[j], water[j + 1]);
          if (!x) continue;
          const ra = Math.atan2(pts[i + 1].y - pts[i].y, pts[i + 1].x - pts[i].x);
          const wa = Math.atan2(water[j + 1].y - water[j].y, water[j + 1].x - water[j].x);
          out.push({ i, p: x, sin: Math.abs(Math.sin(ra - wa)), along: along + dist(pts[i], x) });
        }
        along += dist(pts[i], pts[i + 1]);
      }
      return out;
    };
    // The last point before and the first point after a stretch that is clear of the water.
    const before = (pts: Point[], i: number) => {
      let k = i;
      while (k > 0 && across(pts[k]).d < reach) k--;
      return k;
    };
    const after = (pts: Point[], i: number) => {
      let k = i;
      while (k < pts.length - 1 && across(pts[k]).d < reach) k++;
      return k;
    };
    for (const r of roads) {
      if (r.lane) continue;
      for (let pass = 0; pass < 6; pass++) {
        const pts = r.pts;
        const xs = crossingsOf(pts);
        const k = xs.findIndex((x, n) => n < xs.length - 1 && xs[n + 1].along - x.along < 40);
        if (k >= 0) {
          // Over and straight back: along the near bank instead.
          const from = before(pts, xs[k].i);
          const to = after(pts, xs[k + 1].i + 1);
          const side = sideOf(pts[from]);
          r.pts = [...pts.slice(0, from + 1), ...pts.slice(from + 1, to).map((p) => bank(p, side)), ...pts.slice(to)];
          continue;
        }
        const x = xs.find((q) => q.sin < 0.8);
        if (!x) break;
        // Across at a slant: to the bank, then straight over.
        const from = before(pts, x.i);
        const to = after(pts, x.i + 1);
        const side = sideOf(pts[from]);
        r.pts = [...pts.slice(0, from + 1), bank(x.p, side), bank(x.p, -side), ...pts.slice(to)];
      }
      for (let pass = 0; pass < 8; pass++) {
        let joined = false;
        for (const x of crossingsOf(r.pts)) {
          if (bridges.some((o) => distToSegment(x.p, o.a, o.b) < o.w / 2)) continue;
          const dir = Math.atan2(r.pts[x.i + 1].y - r.pts[x.i].y, r.pts[x.i + 1].x - r.pts[x.i].x);
          const half = riverW / 2 + 1.6;
          const b = { a: { x: x.p.x - Math.cos(dir) * half, y: x.p.y - Math.sin(dir) * half }, b: { x: x.p.x + Math.cos(dir) * half, y: x.p.y + Math.sin(dir) * half }, w: r.w + 1 };
          const o = bridges.find((o) => segmentGap(o.a, o.b, b.a, b.b) < (o.w + b.w) / 2 + 2);
          if (!o) {
            bridges.push(b);
            continue;
          }
          // Right by another bridge: this road goes over that one.
          const from = before(r.pts, x.i);
          const to = after(r.pts, x.i + 1);
          const side = sideOf(r.pts[from]);
          const [near, far] = sideOf(o.a) === side ? [o.a, o.b] : [o.b, o.a];
          r.pts = [...r.pts.slice(0, from + 1), near, far, ...r.pts.slice(to)];
          joined = true;
          break;
        }
        if (!joined) break;
      }
    }
  }
  // The square's lie: along the main road where it passes the middle.
  let axis = 0;
  {
    const near = walker(roads[0].pts);
    let best = Infinity;
    for (let d = 0; d < near.length; d += 1) {
      const q = near.at(d);
      if (dist(q.p, c) < best) {
        best = dist(q.p, c);
        axis = q.dir;
      }
    }
  }
  const au = { x: Math.cos(axis), y: Math.sin(axis) };
  const an = { x: -au.y, y: au.x };
  const onSq = (t: number, o: number) => ({ x: c.x + au.x * t + an.x * o, y: c.y + au.y * t + an.y * o });
  // (the main road runs straight across it, easing back into its bends beyond)
  roads[0].pts = roads[0].pts.map((p) => {
    const t = (p.x - c.x) * au.x + (p.y - c.y) * au.y;
    const o = (p.x - c.x) * an.x + (p.y - c.y) * an.y;
    const k = Math.max(0, Math.min(1, (sqL + 6 - Math.abs(t)) / 6));
    return Math.abs(o) > 8 ? p : onSq(t, o * (1 - k));
  });
  // (saved with fewer points: the screens draw them smooth anyway)
  for (const r of roads) features.push({ t: 'road', pts: simplifyLine(r.pts, 0.06).map((p) => ({ x: r2(p.x), y: r2(p.y) })), w: r.w });
  for (const b of bridges) features.push({ t: 'bridge', ...b });
  for (const r of roads) grid.markLine(r.pts, r.w / 2 + 0.5, 1);

  // The party arrives along the main road, a little way in (towns: outside the gate), on open ground with the first houses ahead: no building
  // is put up right round that spot.
  const arrive = (() => {
    const way = walker(roads[0].pts);
    let along = Math.min(14, way.length / 3);
    if (town) for (along = 4; along < way.length / 2 && dist(way.at(along).p, c) > R * 1.6; ) along += 1;
    return way.at(along).p;
  })();
  const ARRIVAL_CLEAR = 9;

  // ---- the square, with a well (and market stalls): long, along the main road, its corners
  // rounded off ----
  const square: Point[] = town
    ? Array.from({ length: 16 }, (_, i) => {
        const a = ((i + 0.5) / 16) * Math.PI * 2;
        const k = (v: number) => Math.sign(v) * Math.abs(v) ** 0.45;
        const p = onSq(k(Math.cos(a)) * sqL * rng.range(0.96, 1.04), k(Math.sin(a)) * sqD * rng.range(0.94, 1.06));
        return { x: r2(p.x), y: r2(p.y) };
      })
    : villageSquare(shapeRng, sqShape, crisp, sqL, sqD, roads[0].w / 2, forkSide).map(([t, o]) => {
        const p = onSq(t, o);
        return { x: r2(p.x), y: r2(p.y) };
      });
  features.push({ t: 'square', poly: square, ...(town ? {} : { shape: sqShape, edge: r2(crisp) }) });
  grid.markPoly(square, 4, 0.5);
  // The well: about a square and a half across, to one side of the way through.
  const wellSide = rng.chance(0.5) ? 1 : -1;
  // (villages: towards one end, out of the way of the stall rows)
  const wellP = town
    ? onSq(rng.range(-0.3, 0.3) * sqL, wellSide * (roads[0].w / 2 + 2.2))
    : (() => {
        // (whatever the square's shape: well inside it, off the way through)
        const sqLine = [...square, square[0]];
        const okAt = (p: Point) => pointInPoly(p, square) && distToPolyline(p, sqLine) > 2.6 && distToPolyline(p, roads[0].pts) > roads[0].w / 2 + 2;
        const first = onSq((rng.chance(0.5) ? 1 : -1) * sqL * rng.range(0.55, 0.65), wellSide * (roads[0].w / 2 + 2.4));
        if (okAt(first)) return first;
        // (else the roomiest spot off the way)
        let best = first;
        let room = -Infinity;
        for (let k = 0; k < 80; k++) {
          const p = onSq(shapeRng.range(-1, 1) * sqR, shapeRng.range(-1, 1) * sqR);
          if (okAt(p)) return p;
          const r = Math.min(distToPolyline(p, sqLine), distToPolyline(p, roads[0].pts) - roads[0].w / 2);
          if (pointInPoly(p, square) && r > room) [best, room] = [p, r];
        }
        return best;
      })();
  const wellAt = { x: r2(wellP.x), y: r2(wellP.y) };
  features.push({ t: 'well', x: wellAt.x, y: wellAt.y });
  walls.push(...edges(Array.from({ length: 8 }, (_, k) => ({ x: r2(wellAt.x + Math.cos(((k + 0.5) / 8) * Math.PI * 2) * 0.75), y: r2(wellAt.y + Math.sin(((k + 0.5) / 8) * Math.PI * 2) * 0.75) }))));
  // Whether a short stretch a-b crosses one of `ways` or comes within `margin` of its side
  // (each way in pieces with a box round it, so only the pieces nearby are looked at).
  const pieceCache = new Map<{ pts: Point[]; w: number }[], { pts: Point[]; w: number; box: number[] }[]>();
  const crossing = (list: { pts: Point[]; w: number }[], a: Point, b: Point, margin: number) => {
    let pieces = pieceCache.get(list);
    if (!pieces) {
      pieces = list.flatMap((r) => {
        const out: { pts: Point[]; w: number; box: number[] }[] = [];
        for (let i = 0; i < r.pts.length - 1; i += 6) {
          const pts = r.pts.slice(i, i + 7);
          out.push({ pts, w: r.w, box: boxOf(pts, r.w / 2 + 2) });
        }
        return out;
      });
      pieceCache.set(list, pieces);
    }
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const box = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
    return pieces.some((r) => overlaps(r.box, box) && (r.pts.some((p, j) => j < r.pts.length - 1 && !!segmentIntersection(a, b, p, r.pts[j + 1])) || (margin > 0 && distToPolyline(m, r.pts) < r.w / 2 + margin)));
  };
  // ---- towns: gates are where roads and the river go through the wall; docks ----
  const gates: Point[] = [];
  if (town) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (crossing(roads, a, b, 0)) gates.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }
  }
  const piers: Point[][] = [];
  if (town && river) {
    const walk = walker(river);
    for (let tries = 0; tries < 60 && piers.length < 4; tries++) {
      const s = walk.at(rng.range(0, walk.length));
      if (dist(s.p, c) > R * 1.15) continue;
      const side = rng.chance(0.5) ? 1 : -1;
      const nx = -Math.sin(s.dir) * side;
      const ny = Math.cos(s.dir) * side;
      const a = { x: s.p.x + nx * (riverW / 2 + 1.5), y: s.p.y + ny * (riverW / 2 + 1.5) };
      const b = { x: s.p.x + nx * riverW * 0.05, y: s.p.y + ny * riverW * 0.05 };
      if (piers.some((q) => dist(q[0], a) < 7 || segmentGap(q[0], q[1], a, b) < 4) || roads.some((r) => distToPolyline(a, r.pts) < r.w / 2 + 2.5)) continue;
      if (bridges.some((o) => segmentGap(o.a, o.b, a, b) < (o.w + 2) / 2 + 2)) continue;
      piers.push([a, b]);
      bridges.push({ a, b, w: 2 });
      features.push({ t: 'bridge', a, b, w: 2 });
    }
    if (piers.length) features.push({ t: 'label', x: piers[0][0].x, y: piers[0][0].y + 3, text: 'The Docks' });
  }
  if (ringLine.length) grid.markLine(ringLine, 2.5, 1);

  // ---- buildings along the roads and round the square, facing them (with their insides: walk
  // straight in); yards behind them, things outside them ----
  const lots = new Lots();
  const centreOf = (poly: Point[]) => poly.reduce((a, p) => ({ x: a.x + p.x / poly.length, y: a.y + p.y / poly.length }), { x: 0, y: 0 });
  // Road outlines in short pieces with their boxes, so a check only looks at the roads nearby.
  const roadBoxes = roads.flatMap((r) => {
    const out: { pts: Point[]; w: number; box: number[]; of: Way }[] = [];
    for (let i = 0; i < r.pts.length - 1; i += 6) {
      const pts = r.pts.slice(i, i + 7);
      out.push({ pts, w: r.w, box: boxOf(pts, r.w), of: r });
    }
    return out;
  });
  const ringBand = Math.max(5, Math.round(R * 0.3));
  // Whether a line (a road's middle, the town wall) runs across an outline, even between the probes.
  const cutsAcross = (poly: Point[], box: number[], line: Point[]) => {
    for (let j = 0; j < line.length - 1; j++) {
      const p = line[j];
      const q = line[j + 1];
      if (Math.max(p.x, q.x) < box[0] || Math.min(p.x, q.x) > box[2] || Math.max(p.y, q.y) < box[1] || Math.min(p.y, q.y) > box[3]) continue;
      if (poly.some((a, i) => !!segmentIntersection(a, poly[(i + 1) % poly.length], p, q)) || pointInPoly(p, poly)) return true;
    }
    return false;
  };
  // The town wall in short pieces with their boxes, like the roads.
  const ringPieces: { pts: Point[]; box: number[] }[] = [];
  for (let i = 0; i < ringLine.length - 1; i += 8) {
    const pts = ringLine.slice(i, i + 9);
    ringPieces.push({ pts, box: boxOf(pts, 2.5) });
  }
  // Points every square round an outline.
  const alongEdges = (poly: Point[]) =>
    poly.flatMap((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const n = Math.max(1, Math.ceil(dist(a, b)));
      return Array.from({ length: n }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }));
    });
  const nearRing = (poly: Point[], reach = 2.2) => {
    const own = boxOf(poly, 0);
    const pieces = ringPieces.filter((r) => overlaps(r.box, own));
    if (!pieces.length) return false;
    const pts = alongEdges(poly);
    return pieces.some((r) => cutsAcross(poly, own, r.pts) || pts.some((p) => distToPolyline(p, r.pts) < reach));
  };
  const ringDist = (p: Point) => Math.hypot((p.x - c.x) / 1.4, (p.y - c.y) / 1.25);
  /**
   * Whether ground is open: in the map, off the roads (by `roadM` beyond their edge), the river,
   * the town wall and the piers; and off the square unless `squareOk`.
   */
  const openGround = (poly: Point[], roadM: number, squareOk = false) => {
    const probes = probesOf(poly);
    if (probes.some((p) => p.x < 1 || p.y < 1 || p.x > w - 1 || p.y > h - 1)) return false;
    const box = boxOf(probes, 3);
    const own = boxOf(poly, 0);
    if (roadBoxes.some((r) => overlaps(r.box, box) && (probes.some((p) => distToPolyline(p, r.pts) < r.w / 2 + roadM) || (roadM >= 0 && cutsAcross(poly, own, r.pts))))) return false;
    if (river && probes.some((p) => distToPolyline(p, river!) < riverW / 2 + 1.2)) return false;
    if (!squareOk && probes.some((p) => pointInPoly(p, square))) return false;
    const cc = centreOf(poly);
    if (ringLine.length && Math.abs(ringDist(cc) - R) < ringBand * 1.5 + 4 && nearRing(poly, 1.8)) return false;
    if (piers.some((q) => probes.some((p) => distToPolyline(p, q) < 1.4))) return false;
    return true;
  };
  const fits = (polys: Point[][], gap = 0.45) =>
    polys.every((poly) => {
      if (poly.some((p) => p.x < 2 || p.y < 2 || p.x > w - 2 || p.y > h - 2)) return false;
      const cc = centreOf(poly);
      const rad = Math.max(...poly.map((p) => dist(p, cc)));
      if (dist(cc, arrive) < rad + ARRIVAL_CLEAR) return false;
      if (lots.hits(poly, gap, [LOT.building])) return false;
      const probes = [...poly, cc, ...poly.map((p, i) => ({ x: (p.x + poly[(i + 1) % poly.length].x) / 2, y: (p.y + poly[(i + 1) % poly.length].y) / 2 }))];
      const box = boxOf(probes, 3);
      const own = boxOf(poly, 0);
      if (roadBoxes.some((r) => overlaps(r.box, box) && (probes.some((p) => distToPolyline(p, r.pts) < r.w / 2 + 0.25) || cutsAcross(poly, own, r.pts)))) return false;
      if (river && probes.some((p) => distToPolyline(p, river!) < riverW / 2 + 1.2)) return false;
      if (probes.some((p) => pointInPoly(p, square))) return false;
      if (ringLine.length && Math.abs(ringDist(cc) - R) < rad + ringBand * 1.5 && nearRing(poly)) return false;
      if (piers.some((q) => probes.some((p) => distToPolyline(p, q) < 1.4))) return false;
      return true;
    });
  // ---- how the buildings look (their own rng, so the layout doesn't hang on it): a village has
  // its own style of roof, thatch for the poor, tiles or slate for the rich, the inn, the hall ----
  const lookRng = makeRng(seed ^ 0x700f);
  // (fields' and fences' gentle bends: a function of where they are, so the layout is the same)
  const warp = groundWarp(seed, 0.4, 7);
  const yardWarp = groundWarp(seed ^ 0x99, 0.28, 5);
  const style = lookRng.pick(['thatch', 'tile', 'mixed'] as const);
  const lookOf = (type: BuildingType, o: { rich?: boolean; poor?: boolean; barn?: boolean }): RoofLook => {
    const r = lookRng;
    if (type === 'temple') return 'slate';
    if (type === 'hall' || type === 'keep') return r.chance(0.5) ? 'slate' : 'tile-red';
    if (o.barn || type === 'farm' || type === 'stable') return r.chance(0.6) ? 'thatch' : 'shingle';
    if (type === 'inn' || type === 'shop' || o.rich) return r.pick(style === 'thatch' ? ['tile-brown', 'shingle', 'slate'] : ['tile-red', 'tile-red', 'tile-brown', 'slate']);
    if (o.poor) return r.chance(0.7) ? 'thatch' : 'shingle';
    if (style === 'thatch') return r.chance(0.6) ? 'thatch' : r.chance(0.6) ? 'shingle' : 'tile-brown';
    if (style === 'tile') return r.chance(0.45) ? 'tile-red' : r.chance(0.65) ? 'tile-brown' : 'thatch';
    return r.pick(['thatch', 'tile-red', 'tile-brown', 'shingle']);
  };
  const roofFor = (type: BuildingType): Roof =>
    type === 'temple' || type === 'hall' ? 'slate' : type === 'farm' ? (rng.chance(0.6) ? 'thatch' : 'wood') : type === 'inn' ? 'wood' : rng.chance(0.62) ? 'wood' : rng.chance(0.6) ? 'slate' : 'thatch';
  const gardenTrees: Point[] = [];
  const hedges: Point[] = [];
  /** What was built, for the yards and the things outside. */
  type Built = { frame: Frame; type: BuildingType; bid: string; door: number; rich: boolean; poor: boolean; barn?: boolean };
  const built: Built[] = [];
  let farms = 0;
  let count = 0;
  /** Puts up a building with its main part centred on cc, its front along u, n pointing back. */
  const build = (cc: Point, u: Point, n: Point, W: number, D: number, type: BuildingType, opts: { rich?: boolean; poor?: boolean; barn?: boolean; tight?: boolean; snug?: boolean } = {}): Built | null => {
    // A quick check of the main part before working out the whole building.
    if (!fits([buildingFrame(cc, u, n, W, D).main], opts.snug ? 0.04 : 0.45)) return null;
    const ruined = type === 'ruin' || (f.ruined && rng.chance(0.2));
    const label = type === 'keep' ? `${villageName} Keep` : type === 'inn' ? innName(rng) : type === 'temple' ? `${town ? 'Temple' : 'Shrine'} of ${rng.pick(['the Dawn', 'the Harvest', 'Saint ' + personName(rng).split(' ')[0], 'the Quiet Moon', 'the Old Oak'])}` : undefined;
    const cellar = (type === 'inn' || type === 'hall' || type === 'temple' || type === 'ruin') && rng.chance(0.55);
    const upstairs = !ruined && !opts.barn && hasUpstairs(type, W, D);
    // (in a row of houses wings go out the back, never to the sides where the neighbours stand)
    const picked = pickShape(rng, type);
    const shape: Shape = opts.barn ? 'rect' : opts.tight && (type === 'house' || type === 'shop') && (picked === 'tower' || picked === 'round' || picked === 'bay') ? 'rect' : picked;
    const look = town ? null : lookOf(type, opts);
    const made = makeBuilding(rng, { id: `b${count + 1}`, type, c: cc, u, n, W, D, shape, roof: town ? (opts.barn ? (rng.chance(0.5) ? 'thatch' : 'wood') : roofFor(type)) : ROOF_OF[look!], label, ruined, cellar, upstairs, seed: rng.int(1, 1e9) });
    if (!fits(made.footprint, opts.snug ? 0.04 : 0.45)) return null;
    // (never in front of another building's door, and its own door never up against a wall)
    const dp = made.door.front;
    if (lots.hits(rect(dp.x, dp.y, 0.6, 0.6, 0), 0.7, [LOT.building])) return null;
    if (entrances.some((e) => e.kind === 'building' && made.footprint.some((poly) => pointInPoly(e, poly) || distToPolyline(e, [...poly, poly[0]]) < 1.2))) return null;
    count++;
    for (const poly of made.footprint) {
      lots.add(poly, LOT.building);
      grid.markPoly(poly, 2, 0.6);
    }
    features.push(made.building, ...made.inside);
    {
      // (for drawing: the roof's covering, its height, chimneys and their smoke)
      const mb = made.building;
      const roof = mb.roof ?? 'wood';
      mb.roofLook = look ?? (roof === 'wood' ? lookRng.pick(['tile-red', 'tile-brown', 'shingle']) : roof);
      mb.storeys = made.upstairs ? 2 : 1;
      if (!ruined && !opts.barn && type !== 'temple' && type !== 'stable' && type !== 'tower' && type !== 'mill') {
        const m = mb.poly;
        const mc = centreOf(m);
        const eu = { x: (m[1].x - m[0].x) / W, y: (m[1].y - m[0].y) / W };
        const en = { x: (m[3].x - m[0].x) / D, y: (m[3].y - m[0].y) / D };
        const ends = type === 'inn' || type === 'hall' || opts.rich ? [-1, 1] : [lookRng.chance(0.5) ? -1 : 1];
        mb.chimneys = ends.map((sx) => {
          const along = sx * Math.max(0.5, W / 2 - lookRng.range(0.9, 1.4));
          const across = lookRng.range(-0.25, 0.25) * D;
          return { x: r2(mc.x + eu.x * along + en.x * across), y: r2(mc.y + eu.y * along + en.y * across) };
        });
        if (type === 'smithy' || lookRng.chance(f.dark ? 0.15 : 0.55)) mb.smoke = true;
      }
    }
    const id = `e${entrances.length}`;
    const owner = !opts.barn && ROLE[type] && (type !== 'farm' || farms++ < 3) ? makeNpc(rng, ROLE[type]!, f, id, npcs) : null;
    // Houses and farms are named after families who don't live elsewhere in the village.
    const families = [...npcs, ...entrances.map((e) => ({ name: ` ${e.name.split(' ')[0]}` }))];
    const named =
      label ??
      (opts.barn
        ? `${freshName(rng, families).split(' ')[1]} Barn`
        : type === 'smithy'
          ? `${owner?.name.split(' ')[0]}'s Smithy`
          : type === 'shop'
            ? `${owner?.name.split(' ')[0]}'s ${rng.pick(['General Store', 'Bakery', 'Apothecary', 'Tailor', 'Trading Post', 'Butcher', 'Cobbler'])}`
            : type === 'hall'
              ? town
                ? 'Guildhall'
                : 'Village Hall'
              : type === 'mill'
                ? river
                  ? 'Watermill'
                  : 'Windmill'
                : type === 'stable'
                  ? `${(owner?.name ?? personName(rng)).split(' ')[0]}'s Stables`
                  : type === 'tower'
                    ? 'Watchtower'
                    : type === 'farm'
                      ? `${(owner?.name ?? freshName(rng, families)).split(' ')[1]} Farm`
                      : type === 'ruin'
                        ? 'Burned-out house'
                        : `${freshName(rng, families).split(' ')[1]} house`);
    // No two places in the village with the same name (a second watchtower is the east one).
    const taken = new Set(entrances.map((e) => e.name));
    const entranceName = taken.has(named) ? (['East', 'West', 'North', 'South', 'Old', 'New'].map((w) => `${w} ${named}`).find((n) => !taken.has(n)) ?? `${named} ${count}`) : named;
    // The building is part of the village: no separate map behind its door.
    entrances.push({ id, name: entranceName, kind: 'building', building: type, x: made.door.front.x, y: made.door.front.y, targetId: null, embedded: true, bid: made.building.id });
    if (made.upstairs) entrances.push({ id: `u${count}`, name: `${entranceName}: upstairs`, kind: 'up', x: made.upstairs.x, y: made.upstairs.y, targetId: null, bid: made.building.id });
    if (made.cellar) entrances.push({ id: `c${count}`, name: `${entranceName}: ${type === 'temple' ? 'crypt' : 'cellar'}`, kind: 'deeper', x: made.cellar.x, y: made.cellar.y, targetId: null, hidden: true, bid: made.building.id });
    if (owner) npcs.push(owner);
    // (its own frame from its main part as built: squared to the grid and moved, if it was)
    const m = made.building.poly;
    const fu = { x: (m[1].x - m[0].x) / W, y: (m[1].y - m[0].y) / W };
    const fn = { x: (m[3].x - m[0].x) / D, y: (m[3].y - m[0].y) / D };
    const fc = centreOf(m);
    const back = Math.max(D, ...made.footprint.flat().map((q) => (q.x - fc.x) * fn.x + (q.y - fc.y) * fn.y + D / 2));
    const frame: Frame = { c: fc, u: fu, n: fn, W, D, back };
    const door = (made.door.at.x - frame.c.x) * fu.x + (made.door.at.y - frame.c.y) * fu.y;
    const b: Built = { frame, type, bid: made.building.id!, door, rich: !!opts.rich, poor: !!opts.poor, barn: opts.barn };
    if (!ruined) built.push(b);
    return b;
  };
  /** A building beside a road (or the square) at s, on one side of it, facing it. */
  const tryAt = (s: { p: Point; dir: number }, side: number, roadW: number, W: number, D: number, type: BuildingType, opts: { rich?: boolean; poor?: boolean; barn?: boolean; turn?: number; tight?: boolean; snug?: boolean } = {}) => {
    // The front faces the road, give or take a little (now and then a lot, in villages); a
    // building at an angle to the road stands back more, so its near corner keeps off it.
    const away = Math.atan2(Math.cos(s.dir) * side, -Math.sin(s.dir) * side);
    // (in the middle the fronts keep to the street line, a square back for the doorsteps and what
    // stands by the doors; out at the edges they stand as they please)
    const loose = !town && dist(s.p, c) > R * 1.3;
    const turn = opts.turn ?? (town ? rng.range(-0.04, 0.04) : loose && rng.chance(0.3) ? rng.range(-0.4, 0.4) : rng.range(-0.06, 0.06));
    const nn = { x: Math.cos(away + turn), y: Math.sin(away + turn) };
    const u = { x: nn.y, y: -nn.x };
    const setback = roadW / 2 + 1.4 + rng.range(0, loose ? 1.6 : 0.3) + (W / 2) * Math.abs(Math.sin(turn));
    const cc = { x: s.p.x + nn.x * (setback + D / 2), y: s.p.y + nn.y * (setback + D / 2) };
    return build(cc, u, nn, W, D, type, { ...opts, tight: opts.tight ?? !loose });
  };
  type Spot = { p: Point; dir: number; side: number; w: number; main: boolean; sq?: boolean };
  const spots: Spot[] = roads.flatMap((r, ri) => {
    const walk = walker(r.pts);
    const out: Spot[] = [];
    for (let d = 2; d < walk.length - 2; d += 1.5) for (const side of [1, -1]) out.push({ ...walk.at(d), side, w: r.w, main: ri === 0 });
    return out;
  });
  // Round the square: the side away from its middle.
  const squareLoop = [...square, square[0]];
  const squareSpots: Spot[] = (() => {
    const walk = walker(squareLoop);
    const out: Spot[] = [];
    for (let d = 0; d < walk.length; d += 1.5) {
      const s = walk.at(d);
      const side = -Math.sin(s.dir) * (s.p.x - c.x) + Math.cos(s.dir) * (s.p.y - c.y) > 0 ? 1 : -1;
      out.push({ ...s, side, w: 0.4, main: false, sq: true });
    }
    // (starting somewhere along it, so the first big building isn't always on the same side)
    const k = rng.int(0, out.length - 1);
    return [...out.slice(k), ...out.slice(0, k)];
  })();
  /** Spots sorted by a key (worked out once each); `keep` filters them first. */
  const sorted = (list: Spot[], key: (s: Spot) => number, keep: (s: Spot) => boolean = () => true) =>
    list
      .filter(keep)
      .map((s) => [key(s), s] as const)
      .sort((a, b) => a[0] - b[0])
      .map(([, s]) => s);
  const byCentre = sorted(spots, (s) => dist(s.p, c));
  // The important buildings first: the temple and the hall on the square, shops round it and
  // along the main road, the inn on the main road near the middle, the smithy and the stables
  // by a gate or where the main road comes in, the keep a little way off, the mill by the water.
  const keepDir = rng.range(0, Math.PI * 2);
  const keepAt = { x: c.x + Math.cos(keepDir) * R * 0.85, y: c.y + Math.sin(keepDir) * R * 0.75 };
  const inside = (p: Point) => (town ? ringDist(p) < R - 4 : dist(p, c) < R * 1.4);
  const nearGate = (p: Point) => (gates.length ? Math.min(...gates.map((g) => dist(p, g))) : Math.abs(dist(p, c) - R * 0.95));
  let innAt: Point | null = null;
  let inns = 0;
  const spotsFor = (type: BuildingType): Spot[] => {
    switch (type) {
      case 'temple':
      case 'hall':
        return [...squareSpots, ...byCentre];
      case 'shop':
        return [...squareSpots, ...sorted(spots, (s) => dist(s.p, c), (s) => s.main)];
      case 'inn':
        return inns === 0
          ? [...sorted(spots, (s) => dist(s.p, c), (s) => s.main && dist(s.p, c) > sqR + 2), ...squareSpots]
          : sorted(spots, (s) => nearGate(s.p), (s) => s.main && inside(s.p));
      case 'smithy':
        return sorted(spots, (s) => nearGate(s.p) + (s.main ? 0 : 12), (s) => inside(s.p) && dist(s.p, c) > sqR + 4);
      case 'stable':
        return innAt ? sorted(spots, (s) => dist(s.p, innAt!), (s) => inside(s.p)) : sorted(spots, (s) => nearGate(s.p), (s) => inside(s.p));
      case 'keep':
        return sorted(spots, (s) => dist(s.p, keepAt), (s) => dist(s.p, c) < R * 1.2);
      case 'mill':
        return river ? sorted(spots, (s) => distToPolyline(s.p, river!), (s) => dist(s.p, c) < R * 1.8) : sorted(spots, (s) => Math.abs(dist(s.p, c) - R * 1.7));
      case 'tower':
        return sorted(spots, (s) => -dist(s.p, c), (s) => dist(s.p, c) < R * 1.2);
      default:
        return byCentre;
    }
  };
  const important: BuildingType[] = town
    ? ['keep', 'temple', 'hall', 'inn', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'smithy', 'stable', 'smithy', 'inn', 'mill', 'tower']
    : [
        ...(f.holy || rng.chance(0.65) ? (['temple'] as const) : []),
        'inn',
        ...(ctx.size !== 'small' ? (['hall'] as const) : []),
        ...(f.market ? (['shop', 'shop', 'shop'] as const) : (['shop', 'shop'] as const)),
        'smithy',
        ...(ctx.size !== 'small' && rng.chance(0.6) ? (['stable'] as const) : []),
      ];
  // ---- villages: the street fronts cut into plots (shared/plots.ts), round the square first,
  // then along the main road, the other roads and the lanes; each plot with its house at the
  // front facing the street and its yard behind, neighbours sharing their boundaries. The plots
  // grow wider and deeper, and the houses fewer, out towards the fields. The important
  // buildings take the plots that suit them (temple, hall and shops on the square, the inn on
  // the main road near the middle, the smithy where the main road comes in) ----
  type VPlot = { plot: Plot; b: Built | null; kind: 'house' | 'garden' | 'farm'; bid: string; zone: number; joined: boolean; setback: number };
  const vplots: VPlot[] = [];
  const leftover: BuildingType[] = [];
  const plotLots = new Lots();
  if (!town) {
    const queue: BuildingType[] = [...important];
    const take = (ok: (t: BuildingType) => boolean) => {
      const i = queue.findIndex(ok);
      return i < 0 ? null : queue.splice(i, 1)[0];
    };
    // (off every road, and not crossed by any but its own street, which may bow a little into
    // its front on a bend)
    const plotFree = (poly: Point[], own: Way) => {
      if (!convex(poly) || plotLots.hits(poly, -0.12) || lots.hits(poly, 0.1, [LOT.building]) || pointInPoly(arrive, poly) || dist(centreOf(poly), arrive) < 5) return false;
      const probes = probesOf(poly);
      if (probes.some((p) => p.x < 1.5 || p.y < 1.5 || p.x > w - 1.5 || p.y > h - 1.5 || pointInPoly(p, square))) return false;
      const box = boxOf(poly, 3);
      const ob = boxOf(poly, 0);
      if (roadBoxes.some((r) => overlaps(r.box, box) && (probes.some((p) => distToPolyline(p, r.pts) < r.w / 2 + (r.of === own ? -0.2 : 0.1)) || (r.of !== own && cutsAcross(poly, ob, r.pts))))) return false;
      return !(river && probes.some((p) => distToPolyline(p, river!) < riverW / 2 + 1.2));
    };
    const pointFree = (q: Point) => {
      if (q.x < 2 || q.y < 2 || q.x > w - 2 || q.y > h - 2 || pointInPoly(q, square)) return false;
      const box = [q.x - 3, q.y - 3, q.x + 3, q.y + 3];
      if (roadBoxes.some((r) => overlaps(r.box, box) && distToPolyline(q, r.pts) < r.w / 2 + 0.15)) return false;
      if (river && distToPolyline(q, river) < riverW / 2 + 1.3) return false;
      return !plotLots.hits([{ x: q.x - 0.05, y: q.y - 0.05 }, { x: q.x + 0.05, y: q.y - 0.05 }, { x: q.x + 0.05, y: q.y + 0.05 }, { x: q.x - 0.05, y: q.y + 0.05 }], -0.02) && !lots.hits([{ x: q.x - 0.3, y: q.y - 0.3 }, { x: q.x + 0.3, y: q.y - 0.3 }, { x: q.x + 0.3, y: q.y + 0.3 }, { x: q.x - 0.3, y: q.y + 0.3 }], 0.1, [LOT.building]);
    };
    // First the square, lined all round: house fronts in a row along each side, facing in, a
    // hand's width apart or joined, only broken where a street comes in (the temple, the hall and
    // the shops among them); each with its yard behind.
    // How tight they stand goes with how crisp the square is: a loose one has gaps, houses set
    // back, and no second round.
    {
      // (its sides: runs of the outline that keep roughly one direction)
      const sides: { p: Point; u: Point; o: Point; len: number }[] = [];
      {
        const n = square.length;
        // (start at a sharp turn, so a side isn't cut in two)
        let start = 0;
        let sharpest = -1;
        for (let i = 0; i < n; i++) {
          const a = square[(i + n - 1) % n];
          const b = square[i];
          const q = square[(i + 1) % n];
          const turn = Math.abs(angleDiff(Math.atan2(b.y - a.y, b.x - a.x), Math.atan2(q.y - b.y, q.x - b.x)));
          if (turn > sharpest) [sharpest, start] = [turn, i];
        }
        let i0 = start;
        for (let k = 1; k <= n; k++) {
          const a = square[i0 % n];
          const b = square[(start + k) % n];
          const nx = square[(start + k + 1) % n];
          const dir0 = Math.atan2(square[(i0 + 1) % n].y - a.y, square[(i0 + 1) % n].x - a.x);
          const next = Math.atan2(nx.y - b.y, nx.x - b.x);
          if (k === n || Math.abs(angleDiff(dir0, next)) > 0.5) {
            const len = dist(a, b);
            if (len > 3) {
              const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
              let o = { x: -u.y, y: u.x };
              const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
              if ((mid.x - c.x) * o.x + (mid.y - c.y) * o.y < 0) o = { x: -o.x, y: -o.y };
              sides.push({ p: a, u, o, len });
            }
            i0 = (start + k) % n;
          }
        }
      }
      const k0 = rng.int(0, Math.max(0, sides.length - 1));
      const rounds = crisp > 0.7 ? 3 : crisp > 0.45 ? 2 : 1;
      // (a second time round with small houses, into the gaps left at the corners)
      for (let kk = 0; kk < sides.length * rounds; kk++) {
        const side = sides[(k0 + kk) % sides.length];
        const second = kk >= sides.length;
        const o = side.o;
        const u = side.u;
        const half = side.len / 2;
        // (the side's own middle as its origin)
        const sc = { x: side.p.x + u.x * half, y: side.p.y + u.y * half };
        for (let t = -half - 2.5 + rng.range(0, 1); t < half + 1 && count < max; ) {
          // (a loose square: gaps along its edge)
          if (!second && rng.chance((1 - crisp) * 0.45)) {
            t += rng.range(3, 6);
            continue;
          }
          // (a small village's inn faces its square: there's little main road to spare)
          const type: BuildingType = (second ? null : take((x) => x === 'temple' || x === 'hall' || x === 'shop' || (x === 'inn' && ctx.size === 'small'))) ?? 'house';
          const big = type !== 'house' ? BIG[type]!.map((v) => Math.round(v * 0.85 * rng.range(0.95, 1.05))) : null;
          let put: Built | null = null;
          let W = 0;
          let D = 0;
          let front = 0;
          const sizes: [number, number, BuildingType][] = big
            ? [[big[0], big[1], type], [Math.max(5, Math.round(big[0] * 0.75)), Math.max(5, Math.round(big[1] * 0.75)), type], [rng.int(5, 7), 5, 'house']]
            : second
              ? crisp > 0.6
                ? [[4, 4, 'house'], [3, 4, 'house']]
                : [[4, 4, 'house']]
              : [[rng.int(5, 8), rng.int(5, 6), 'house'], [rng.int(4, 5), 5, 'house']];
          for (const [w0, d0, t0] of sizes) {
            if (t + w0 > half + 3) continue;
            // (out from the square's edge just far enough to clear it; a loose square's houses
            // stand back a little, unevenly)
            const back = (1 - crisp) * rng.range(0, 1.6);
            for (let off = -0.8; off < 3 + crisp * 1.5 && !put; off += 0.25) {
              const cc = { x: sc.x + u.x * (t + w0 / 2) + o.x * (off + 0.4 + d0 / 2), y: sc.y + u.y * (t + w0 / 2) + o.y * (off + 0.4 + d0 / 2) };
              const probe = rect(cc.x, cc.y, w0 + 0.2, d0 + 0.8, Math.atan2(u.y, u.x));
              if (probesOf(probe).some((p) => pointInPoly(p, square))) continue;
              const at = { x: cc.x + o.x * back, y: cc.y + o.y * back };
              put = build(at, u, o, w0, d0, t0, { tight: true, snug: true, rich: true });
              if (put) [W, D, front] = [w0, d0, off + 0.4 + back];
              break;
            }
            if (put) break;
          }
          if (!put) {
            if (type !== 'house') queue.unshift(type);
            t += second || crisp > 0.7 ? 0.5 : 1;
            continue;
          }
          if (put.type !== type && type !== 'house') queue.unshift(type);
          // (its yard: back from the house, as deep as there's room)
          const f0 = { x: sc.x + u.x * (t - 0.05) + o.x * (front - 0.4), y: sc.y + u.y * (t - 0.05) + o.y * (front - 0.4) };
          const f1 = { x: f0.x + u.x * (W + 0.1), y: f0.y + u.y * (W + 0.1) };
          const mk = (dep: number): Plot => ({ poly: [f0, f1, { x: f1.x + o.x * dep, y: f1.y + o.y * dep }, { x: f0.x + o.x * dep, y: f0.y + o.y * dep }], f0, f1, mid: { x: (f0.x + f1.x) / 2, y: (f0.y + f1.y) / 2 }, u, n: o, W: W + 0.1, D: dep });
          let plot: Plot | null = null;
          for (let dep = rng.range(13, 17); dep >= D + 1 && !plot; dep -= 1) {
            const pl = mk(dep);
            const [a0, a1, b1, b0] = pl.poly;
            if ([0.1, 0.5, 0.9].every((q) => [0.3, 0.6, 0.95].every((y) => pointFree({ x: a0.x + (a1.x - a0.x) * q + (b0.x - a0.x) * y, y: a0.y + (a1.y - a0.y) * q + (b0.y - a0.y) * y }))) && !plotLots.hits(pl.poly, -0.12)) plot = pl;
          }
          plot ??= mk(D + 0.6);
          plotLots.add(plot.poly, LOT.yard);
          vplots.push({ plot, b: put, kind: 'house', bid: put.bid, zone: 0, joined: true, setback: 0.4 });
          t += W + (rng.chance(0.5) ? 0.06 : rng.range(0.2, 0.7));
        }
      }
      // (a crisp square: small houses into what gaps are left round its edge, at the corners
      // and beside the streets, each facing the middle)
      if (crisp > 0.55) {
        const mid = { x: square.reduce((a, q) => a + q.x, 0) / square.length, y: square.reduce((a, q) => a + q.y, 0) / square.length };
        const edge = walker([...square, square[0]]);
        for (let d = rng.range(0, 1); d < edge.length && count < max; d += 1) {
          const q = edge.at(d).p;
          const r0 = dist(q, mid) || 1;
          const o = { x: (q.x - mid.x) / r0, y: (q.y - mid.y) / r0 };
          const u = { x: -o.y, y: o.x };
          const ahead = { x: q.x + o.x * 2, y: q.y + o.y * 2 };
          if (roadBoxes.some((r) => distToPolyline(ahead, r.pts) < r.w / 2 + 1.2)) continue;
          if (lots.hits(rect(ahead.x, ahead.y, 1.5, 1.5, Math.atan2(u.y, u.x)), 1.2, [LOT.building])) continue;
          let put: Built | null = null;
          for (const [w0, d0] of [[4, 4], [3, 4]] as const) {
            for (let off = -0.5; off < 3.5 && !put; off += 0.25) {
              const cc = { x: q.x + o.x * (off + 0.4 + d0 / 2), y: q.y + o.y * (off + 0.4 + d0 / 2) };
              if (probesOf(rect(cc.x, cc.y, w0 + 0.2, d0 + 0.8, Math.atan2(u.y, u.x))).some((p) => pointInPoly(p, square))) continue;
              put = build(cc, u, o, w0, d0, 'house', { tight: true, snug: true, rich: true });
              if (put) {
                const f0 = { x: cc.x - u.x * (w0 / 2 + 0.05) - o.x * (d0 / 2), y: cc.y - u.y * (w0 / 2 + 0.05) - o.y * (d0 / 2) };
                const f1 = { x: f0.x + u.x * (w0 + 0.1), y: f0.y + u.y * (w0 + 0.1) };
                const dep = d0 + 0.6;
                const plot: Plot = { poly: [f0, f1, { x: f1.x + o.x * dep, y: f1.y + o.y * dep }, { x: f0.x + o.x * dep, y: f0.y + o.y * dep }], f0, f1, mid: { x: (f0.x + f1.x) / 2, y: (f0.y + f1.y) / 2 }, u, n: o, W: w0 + 0.1, D: dep };
                plotLots.add(plot.poly, LOT.yard);
                vplots.push({ plot, b: put, kind: 'house', bid: put.bid, zone: 0, joined: true, setback: 0.4 });
                d += w0;
              }
              break;
            }
            if (put) break;
          }
        }
      }
    }
    const loopWalk = walker(squareLoop);
    const s0 = loopWalk.at(0.5);
    const outSide = -Math.sin(s0.dir) * (s0.p.x - c.x) + Math.cos(s0.dir) * (s0.p.y - c.y) > 0 ? 1 : -1;
    const fronts: { r: Way; sq: boolean; side: number }[] = [
      { r: { pts: squareLoop, w: 0 }, sq: true, side: outSide },
      ...roads.flatMap((r) => [1, -1].map((side) => ({ r, sq: false, side }))),
    ];
    for (const { r, sq, side } of fronts) {
      const walk = walker(r.pts);
      const off = sq ? 0.9 : r.w / 2 + 0.4;
      let joined = false;
      for (let d = sq ? 0 : 1; d < walk.length - (sq ? 1 : 3) && count < max; ) {
        const s = walk.at(d);
        const dc = dist(s.p, c);
        if (dc > R * 2.6) {
          d += 2;
          joined = false;
          continue;
        }
        const zone = dc < R * 1.2 ? 0 : dc < R * 1.8 ? 1 : 2;
        const main = r === roads[0];
        let type: BuildingType | 'garden' =
          (sq ? take((t) => t === 'temple' || t === 'hall' || t === 'shop') : null) ??
          ((main && dc < R * 1.3) || (!main && !sq && dc < R * 1.3) ? take((t) => t === 'inn') : null) ??
          (main && zone === 0 && !sq && dc > sqR ? take((t) => t === 'shop') : null) ??
          (main && dc > sqR + 6 && dc > R * 0.55 ? take((t) => t === 'smithy') : null) ??
          (!sq && !r.lane && dc > R * 0.6 && innAt ? take((t) => t === 'stable') : null) ??
          'house';
        if (type === 'house' && zone === 2 && f.farming && rng.chance(0.45)) type = 'farm';
        else if (type === 'house' && zone >= 1 && rng.chance(zone === 2 ? 0.08 : 0.02)) type = 'garden';
        const big = type !== 'garden' && type !== 'house' && type !== 'farm' ? BIG[type]!.map((v) => v * 0.85) : null;
        const W = big ? Math.round(big[0] * rng.range(0.92, 1.05)) : type === 'farm' ? rng.int(8, 10) : type === 'garden' ? rng.int(6, 9) : zone === 0 ? rng.int(6, 9) : zone === 1 ? rng.int(5, 8) : rng.int(5, 6);
        const D = big ? Math.round(big[1] * rng.range(0.92, 1.05)) : type === 'farm' ? rng.int(6, 7) : zone <= 1 ? rng.int(5, 6) : 5;
        const joinedRow = zone === 0 ? rng.chance(0.45) : zone === 1 && rng.chance(0.2);
        const gap = joinedRow ? 0.06 : zone === 0 ? rng.range(0.3, 0.9) : zone === 1 ? rng.range(0.4, 1.3) : rng.range(0.9, 2.4);
        const pw = W + gap;
        const setback = sq ? rng.range(0.3, 0.6) : zone === 0 ? rng.range(1.2, 1.6) : zone === 1 ? rng.range(1.3, 1.8) : rng.range(1.5, 2.4);
        const deep = big ? D + setback + rng.range(5, 8) : type === 'farm' ? rng.range(20, 26) : zone === 0 ? rng.range(14, 20) : zone === 1 ? rng.range(16, 22) : rng.range(16, 22);
        // (as deep as there's room for: back to the next road, the river or another plot)
        let plot: Plot | null = null;
        const probe = plotAt(walk.at, d, d + pw, side, off, deep);
        if (probe) {
          const [a0, a1, b1, b0] = probe.poly;
          let room = deep;
          for (const t of [0.04, 0.5, 0.96]) {
            const f0 = { x: a0.x + (a1.x - a0.x) * t, y: a0.y + (a1.y - a0.y) * t };
            const g0 = { x: b0.x + (b1.x - b0.x) * t, y: b0.y + (b1.y - b0.y) * t };
            for (let y = 0.5; y < room; y += 0.5) {
              const k = y / deep;
              if (!pointFree({ x: f0.x + (g0.x - f0.x) * k, y: f0.y + (g0.y - f0.y) * k })) {
                room = y - 0.4;
                break;
              }
            }
          }
          for (let dep = room; dep >= (type === 'garden' ? 5 : D + setback + 0.6) && !plot; dep -= 1) {
            const p = plotAt(walk.at, d, d + pw, side, off, dep);
            if (p && plotFree(p.poly, r)) plot = p;
          }
        }
        if (!plot) {
          if (big) queue.unshift(type as BuildingType);
          d += 1;
          joined = false;
          continue;
        }
        // The house at the front of it, square to the street (a little to one side in a wide plot).
        let b: Built | null = null;
        let kind: VPlot['kind'] = type === 'garden' ? 'garden' : type === 'farm' ? 'farm' : 'house';
        if (type !== 'garden') {
          const u = { x: plot.n.y, y: -plot.n.x };
          const slack = Math.max(0, plot.W - W - 0.6);
          const at = (w0: number, d0: number) => inPlot(plot!, (zone === 0 ? rng.range(-0.3, 0.3) : rng.range(-0.5, 0.5)) * slack * (w0 === W ? 1 : 0), setback + d0 / 2);
          const rich = dc < R * 0.45;
          const poor = zone === 2;
          b = build(at(W, D), u, plot.n, W, D, type as BuildingType, { tight: true, rich, poor, snug: zone <= 1 });
          if (!b && big) {
            queue.unshift(type as BuildingType);
            const w2 = Math.min(rng.int(5, 7), Math.floor(plot.W - 0.6));
            if (w2 >= 4) b = build(at(w2, 5), u, plot.n, w2, 5, 'house', { tight: true });
          }
          if (!b) kind = 'garden';
          else if (type === 'inn') innAt = b.frame.c;
          // (a shed at the back of a long yard, now and then)
          if (b && type === 'house' && zone >= 1 && plot.D - setback - D > 9 && rng.chance(0.4) && count < max) {
            const sw = rng.int(3, 4);
            build(inPlot(plot, (rng.chance(0.5) ? 1 : -1) * Math.max(0, plot.W / 2 - sw / 2 - 0.4), plot.D - 2.2), u, plot.n, sw, 3, 'stable', { barn: true });
          }
          // (a farm's barn at the back of its yard)
          if (b && type === 'farm' && count < max) {
            const bw = Math.min(rng.int(7, 9), Math.floor(plot.W - 1));
            build(inPlot(plot, rng.range(-0.5, 0.5) * Math.max(0, plot.W - bw - 1), plot.D - 3.4), u, plot.n, bw, 5, 'stable', { barn: true });
          }
        }
        plotLots.add(plot.poly, LOT.yard);
        vplots.push({ plot, b, kind, bid: b?.bid ?? `g${vplots.length}`, zone, joined, setback });
        joined = true;
        d += pw;
      }
    }
    // (the square lined all round: where a plot didn't fit, a house fronting it all the same)
    for (const sp of squareSpots) if (count < max) tryAt(sp, sp.side, 0.4, rng.int(5, 8), rng.int(5, 6), 'house', { snug: true, turn: 0 });
    // (then smaller ones into the gaps left round it, so house fronts line the square)
    for (const sp of squareSpots) if (count < max) tryAt(sp, sp.side, 0.3, rng.int(4, 5), 4, 'house', { snug: true, turn: 0 });
    leftover.push(...queue);
  }
  for (const type of town ? important : leftover) {
    const [bw, bd] = BIG[type]!.map((v) => Math.round(v * (town && type === 'temple' ? 1.35 : 1) * rng.range(0.92, 1.1)));
    // (villages: a smaller one if the full size finds no room)
    for (const k of town ? [1] : [1, 0.75, 0.6]) {
      let done = false;
      for (const s of spotsFor(type).slice(0, town ? 2500 : 600)) {
        const b = tryAt(s, s.side, s.w, Math.max(5, Math.round(bw * k)), Math.max(5, Math.round(bd * k)), type, { rich: true });
        if (!b) continue;
        if (type === 'inn' && !inns++) innAt = b.frame.c;
        done = true;
        break;
      }
      if (done) break;
    }
  }
  // Then houses along every road and round the square: packed in the middle (in towns wall to
  // wall, the bigger, richer houses near the square and small ones by the walls), in villages in
  // clusters with gaps between them; farms further out, each with its barn (towns: inside the
  // wall first, then outside it).
  const clusters = makeNoise(seed + 77);
  const ways: Way[] = [{ pts: squareLoop, w: 0.4, lane: true }, ...roads];
  for (const pass of town ? ['in', 'out'] : []) {
    for (const r of ways) {
      const walk = walker(r.pts);
      const sq = r.pts === squareLoop;
      for (const side of sq ? [0] : [1, -1]) {
        for (let d = 1.5; d < walk.length - (sq ? 0 : 2) && count < max; ) {
          const s = walk.at(d);
          const dc = dist(s.p, c);
          const sd = sq ? (-Math.sin(s.dir) * (s.p.x - c.x) + Math.cos(s.dir) * (s.p.y - c.y) > 0 ? 1 : -1) : side;
          if ((pass === 'in' && ringDist(s.p) >= R - 1) || (pass === 'out' && ringDist(s.p) < R - 1)) {
            d += 2;
            continue;
          }
          const village = !town;
          // (villages: a tight core round the square; out past it, houses in clusters with gaps)
          const together = village ? dc < R * 1.3 || clusters(s.p.x, s.p.y, 13) > 0.35 : true;
          let density = town ? (ringDist(s.p) < R ? 1 : dc < R * 1.9 ? 0.3 : 0.06) : dc < R * 1.3 ? 1 : dc < R * 2 ? 0.95 - ((dc - R * 1.3) / (R * 0.7)) * 0.75 : f.farming ? 0.14 : 0.05;
          if (!together) density *= 0.2;
          if (!rng.chance(f.dark ? density * 0.8 : density)) {
            d += 2;
            continue;
          }
          const farm = dc > R * 1.4 && f.farming && !sq && rng.chance(0.5);
          const type: BuildingType = farm ? 'farm' : f.ruined && rng.chance(0.3) ? 'ruin' : 'house';
          const rich = town ? dc < R * 0.55 : dc < R * 0.4;
          const poor = town ? ringDist(s.p) > R * 0.72 : dc > R * 1.15 && !farm;
          const bw = rng.int(...((farm ? [8, 10] : rich ? [7, 10] : poor ? [5, 6] : [5, 8]) as [number, number]));
          const bd = rng.int(...((farm ? [6, 7] : rich ? [6, 8] : poor ? [5, 5] : [5, 6]) as [number, number]));
          // (where there isn't room for that, a smaller one: no gaps in a row of houses)
          const b = tryAt(s, sd, r.w, bw, bd, type, { rich, poor }) ?? (type === 'house' && (town || together) ? tryAt(s, sd, r.w, 5, 5, type, { poor: true, turn: 0 }) : null);
          if (!b) {
            d += 1;
            continue;
          }
          // (shoulder to shoulder in the middle, an alley now and then; further apart outside)
          d += b.frame.W + (town ? (ringDist(s.p) < R ? (rng.chance(0.25) ? rng.range(0.9, 1.3) : rng.range(0.05, 0.4)) : rng.range(1, 3)) : dc < R * 1.3 ? (rng.chance(0.3) ? rng.range(0.9, 1.4) : rng.range(0.1, 0.5)) : together ? rng.range(0.8, 2) : rng.range(2, 5));
          // A farm's barn further along the road, a yard between them.
          if (farm && count < max) {
            const gap = rng.range(3, 5);
            const s2 = walk.at(d + gap);
            const bb = tryAt(s2, sd, r.w, rng.int(7, 9), rng.int(5, 7), 'stable', { barn: true, turn: rng.range(-0.2, 0.2) });
            if (bb) d += gap + bb.frame.W + rng.range(1, 3);
          }
          // Villages: now and then a cottage behind, at its own angle (houses in a huddle).
          if (village && type === 'house' && dc < R * 1.2 && rng.chance(0.28) && count < max) {
            const sx = rng.chance(0.5) ? 1 : -1;
            const w2 = rng.int(5, 6);
            const d2 = 5;
            const t = rng.range(0.25, 0.8) * sx;
            const nn = { x: Math.cos(Math.atan2(b.frame.n.y, b.frame.n.x) + t), y: Math.sin(Math.atan2(b.frame.n.y, b.frame.n.x) + t) };
            const at = local(b.frame, sx * (b.frame.W / 2 + rng.range(0, 1.5)), b.frame.D + 2.2 + d2 / 2 + rng.range(0, 1.5));
            build(at, { x: nn.y, y: -nn.x }, nn, w2, d2, 'house', { poor: true });
          }
        }
      }
    }
  }

  // ---- the square: the well with a trough and mud round it, benches, and on market days
  // stalls, carts and heaps of goods (kept off the ways across it) ----
  const doorSpots = entrances.filter((e) => e.kind === 'building').map((e) => ({ x: e.x, y: e.y }));
  const props = new Props(rng, lots, (poly) => openGround(poly, 0.15, true), doorSpots);
  {
    const sq = 'sq';
    // (on the square the ways across it are only kept clear along the main road)
    const mainLine = roads[0].pts;
    const offWays = (poly: Point[]) => poly.every((p) => pointInPoly(p, square)) && probesOf(poly).every((p) => distToPolyline(p, mainLine) > roads[0].w / 2 + 0.6 && (!river || distToPolyline(p, river) > riverW / 2 + 1));
    const onTheSquare = (kind: string, p: Point, wd: number, ht: number, a: number) => {
      return props.put(kind, p, wd, ht, a, sq, 0.12, offWays);
    };
    lots.add(Array.from({ length: 8 }, (_, k) => ({ x: wellAt.x + Math.cos((k / 8) * Math.PI * 2) * 1.3, y: wellAt.y + Math.sin((k / 8) * Math.PI * 2) * 1.3 })), LOT.prop);
    if (!town) {
      // Villages: the square in zones, each filled with pieces: the well corner, a stall row on
      // each side of the cart lane (the main road through), parked carts, and things along the
      // edge in front of the houses.
      const turned = (a: number) => [{ x: Math.cos(a), y: Math.sin(a) }, { x: -Math.sin(a), y: Math.cos(a) }] as const;
      const layOn = (spot: PieceSpot, at: Point, a: number, open = offWays) => {
        const piece = pickPiece(rng, spot);
        if (!piece) return null;
        const [u, n] = turned(a);
        return props.piece(layPiece(rng, piece, at, u, n, rng.chance(0.5)), sq, open) ? piece : null;
      };
      // (turned a little off true, so nothing stands as if set out with a ruler)
      const askew = (u: Point, n: Point, t: number) => {
        const cs = Math.cos(t);
        const sn = Math.sin(t);
        return [{ x: u.x * cs - u.y * sn, y: u.x * sn + u.y * cs }, { x: n.x * cs - n.y * sn, y: n.x * sn + n.y * cs }] as const;
      };
      /** A piece laid at `at`, turned up to `tilt` off its frame (less, then square, if that doesn't fit). */
      const layAskew = (piece: Piece, at: Point, u: Point, n: Point, tilt: number) => {
        const t = rng.range(-tilt, tilt);
        const mirror = rng.chance(0.5);
        for (const k of [1, 0.5, 0]) {
          const [u2, n2] = askew(u, n, t * k);
          if (props.piece(layPiece(rng, piece, at, u2, n2, mirror), sq, offWays)) return true;
        }
        return false;
      };
      const q0 = rng.int(0, 3);
      for (let q = 0; q < 8 && !layOn('well', wellAt, axis + ((q0 + q) * Math.PI) / 2 + (q < 4 ? rng.range(-0.3, 0.3) : 0)); q++);
      props.puddle({ x: wellAt.x + rng.range(-1.8, 1.8), y: wellAt.y + rng.range(-1.8, 1.8) }, 0.7, sq, 'water');
      // (room kept round it for folk drawing water and talking)
      lots.add(Array.from({ length: 10 }, (_, k) => ({ x: wellAt.x + Math.cos((k / 10) * Math.PI * 2) * 2.4, y: wellAt.y + Math.sin((k / 10) * Math.PI * 2) * 2.4 })), LOT.prop);
      const rowAt = roads[0].w / 2 + 1.8;
      let rowCarts = 0;
      for (const side of rng.chance(0.5) ? [1, -1] : [-1, 1]) {
        const end = sqL - 0.5;
        for (let t = -sqL + rng.range(0.6, 1.2); t < end - 2; ) {
          // (whatever still fits before the end of the row)
          const piece = pickPiece(rng, 'stall row', (p) => t + p.size[0] <= end && !(rowCarts && /cart|wagon/.test(p.name)));
          if (!piece) break;
          const half = piece.size[0] / 2;
          const u = side > 0 ? au : { x: -au.x, y: -au.y };
          // (the fronts line up a little way off the cart lane; deeper pieces reach further back)
          // (not in a line: each a little in or out and turned up to 15 degrees; a wagon parked
          // at a slant with its shaft out)
          const cart = /cart|wagon/.test(piece.name);
          const at = onSq(t + half, side * (rowAt - 1 + piece.size[1] + rng.range(0, 0.5)));
          if (layAskew(piece, at, u, { x: -an.x * side, y: -an.y * side }, cart ? 0.5 : 0.26)) {
            t += piece.size[0] + rng.range(0.2, 1.1);
            if (cart) rowCarts++;
          } else t += 0.6;
        }
      }
      // (a second row of stalls back to back with the first, facing the houses across a walk)
      for (const side of [1, -1]) {
        const end = sqL - 0.8;
        for (let t = -sqL + rng.range(0.8, 2); t < end - 2; ) {
          const piece = pickPiece(rng, 'stall row', (p) => t + p.size[0] <= end && /stall/.test(p.name) && p.size[1] <= 2);
          if (!piece) break;
          const u = side > 0 ? { x: -au.x, y: -au.y } : au;
          const at = onSq(-side * (t + piece.size[0] / 2), side * (rowAt + 1.3 + rng.range(0, 0.5)));
          if (layAskew(piece, at, u, { x: an.x * side, y: an.y * side }, 0.26)) t += piece.size[0] + rng.range(0.3, 1.6);
          else t += 0.7;
        }
      }
      for (let k = 0, put = 0; k < 40 && put < 3; k++) {
        const a = rng.range(0, Math.PI * 2);
        const rr = rng.range(0.3, 0.8);
        if (layOn('square', onSq(Math.cos(a) * rr * sqL, Math.sin(a) * rr * sqD), axis + rng.range(-0.4, 0.4) + (rng.chance(0.5) ? Math.PI : 0))) put++;
      }
      // (round the edge, facing in: a few more stalls first, then wares, carts and folk)
      let stalls = props.features.filter((f) => f.t === 'furniture' && f.bid === sq && /stall/.test(f.kind)).length;
      let carts = props.features.some((f) => f.t === 'furniture' && f.bid === sq && /cart|wagon/.test(f.kind));
      for (let k = 0, put = 0; k < 130 && put < 9; k++) {
        const stage = (put < 2 || stalls < 8) && k < 60 ? /stall/ : !carts && k < 85 ? /cart|wagon/ : /./;
        const i = rng.int(0, square.length - 1);
        const a0 = square[i];
        const b0 = square[(i + 1) % square.length];
        const t = rng.range(0.2, 0.8);
        const e = { x: a0.x + (b0.x - a0.x) * t, y: a0.y + (b0.y - a0.y) * t };
        const ang = Math.atan2(b0.y - a0.y, b0.x - a0.x);
        const [u, n0] = turned(ang);
        const n = n0.x * (c.x - e.x) + n0.y * (c.y - e.y) > 0 ? n0 : { x: -n0.x, y: -n0.y };
        const piece = pickPiece(rng, 'square edge', (p) => stage.test(p.name));
        if (piece && layAskew(piece, { x: e.x + n.x * rng.range(0.3, 0.8), y: e.y + n.y * rng.range(0.3, 0.8) }, u, n, /cart|wagon/.test(piece.name) ? 0.45 : 0.2)) {
          put++;
          if (/stall/.test(piece.name)) stalls++;
          if (/cart|wagon/.test(piece.name)) carts = true;
        }
      }
      // (whatever the square's shape: more stalls wherever there's room, each facing the way
      // through, or the middle where that's far, until the market is a market)
      const want = shapeRng.int(7, 9);
      const centroid = { x: square.reduce((a, q) => a + q.x, 0) / square.length, y: square.reduce((a, q) => a + q.y, 0) / square.length };
      for (let k = 0; k < 400 && stalls < want; k++) {
        const piece = pickPiece(rng, 'stall row', (q) => /stall/.test(q.name) && q.size[1] <= 2 && (k < 150 || q.size[0] <= 4.4));
        if (!piece) break;
        // (the front of the stall at a spot on the square, its back further from the way)
        const front = onSq(rng.range(-1, 1) * sqR, rng.range(-1, 1) * sqR);
        if (!pointInPoly(front, square)) continue;
        const near = roadNear(front, roads[0], 9);
        if (near.d < roads[0].w / 2 + 0.8) continue;
        const target = near.d < 8 ? near.q : centroid;
        if (dist(target, front) < 0.5) continue;
        const toward = Math.atan2(target.y - front.y, target.x - front.x);
        const [u, n] = turned(toward - Math.PI / 2);
        const at = { x: front.x - n.x * piece.size[1], y: front.y - n.y * piece.size[1] };
        const hw = piece.size[0] / 2 + 0.1;
        const corners = [-hw, hw].flatMap((x) => [0, piece.size[1]].map((y) => ({ x: at.x + u.x * x + n.x * y, y: at.y + u.y * x + n.y * y })));
        // (and room left round the well for folk drawing water)
        if (distToPolyline(wellAt, [...corners.slice(0, 2), corners[3], corners[2], corners[0]]) < 3 || pointInPoly(wellAt, [corners[0], corners[1], corners[3], corners[2]])) continue;
        if (!offWays(corners) || lots.hits(corners, 0)) continue;
        if (layAskew(piece, at, u, n, 0.26)) stalls += piece.items.filter((it) => it.k?.some((x) => /stall/.test(x)) && it.p === undefined).length;
      }
      // An old tree on the green now and then (an oval, an L's arm, a wedge's point), with a
      // bench in its shade; never on the way through.
      const treeChance = { long: 0.15, rounded: 0.35, oval: 0.7, wedge: 0.6, L: 0.6, widening: 0.45 }[sqShape];
      if (shapeRng.chance(treeChance)) {
        const sqLine = [...square, square[0]];
        for (let k = 0; k < 60; k++) {
          const p = onSq(shapeRng.range(-1, 1) * sqR, shapeRng.range(-1, 1) * sqR);
          if (!pointInPoly(p, square) || distToPolyline(p, sqLine) < 2.4 || distToPolyline(p, roads[0].pts) < roads[0].w / 2 + 2.6 || dist(p, wellAt) < 4.5) continue;
          const disc = Array.from({ length: 8 }, (_, i) => ({ x: p.x + Math.cos((i / 8) * Math.PI * 2) * 1.5, y: p.y + Math.sin((i / 8) * Math.PI * 2) * 1.5 }));
          if (lots.hits(disc, 0.2)) continue;
          features.push({ t: 'tree', x: r2(p.x), y: r2(p.y), r: r2(shapeRng.range(1.4, 1.9)) });
          lots.add(disc, LOT.prop);
          const a = shapeRng.range(0, Math.PI * 2);
          props.put('bench', { x: p.x + Math.cos(a) * 2.4, y: p.y + Math.sin(a) * 2.4 }, 2, 1, a + Math.PI / 2, sq, 0.12, offWays);
          break;
        }
      }
    } else {
    const t0 = rng.range(0, Math.PI * 2);
    for (let k = 0; k < 8; k++) {
      const a = t0 + (k / 8) * Math.PI * 2;
      const p = { x: wellAt.x + Math.cos(a) * 2.4, y: wellAt.y + Math.sin(a) * 2.4 };
      if (onTheSquare('trough', p, 2, 1, a + Math.PI / 2)) {
        props.puddle({ x: p.x + Math.cos(a) * 1.1, y: p.y + Math.sin(a) * 1.1 }, 0.9, sq);
        break;
      }
    }
    props.puddle({ x: wellAt.x + rng.range(-1.8, 1.8), y: wellAt.y + rng.range(-1.8, 1.8) }, 0.7, sq, 'water');
    // A bench by the well, a bucket or barrels.
    for (let k = 0, put = 0; k < 16 && put < (town ? 2 : 1); k++) {
      const a = rng.range(0, Math.PI * 2);
      const rr = k < 8 ? 2.6 : 3.8;
      if (onTheSquare('bench', { x: wellAt.x + Math.cos(a) * rr, y: wellAt.y + Math.sin(a) * rr }, 2, 1, a + Math.PI / 2)) put++;
    }
    for (let k = 0; k < 8; k++) {
      const a = rng.range(0, Math.PI * 2);
      if (props.heap({ x: wellAt.x + Math.cos(a) * 2.2, y: wellAt.y + Math.sin(a) * 2.2 }, a, sq, rng.int(1, 2), ['barrel', 'bucket'], offWays)) break;
    }
    // Market stalls in rows along the main road across the square, facing it (the road is the
    // aisle), a second row behind where there's room; goods heaped by them, the stallholders'
    // carts behind, a covered wagon and a handcart.
    const want = town ? rng.int(11, 15) : f.market ? rng.int(8, 10) : rng.int(5, 7);
    let stalls = 0;
    const placed: { p: Point; small: boolean; facing: number; side: number }[] = [];
    const rowAt = roads[0].w / 2 + 1.8;
    // (towns: a second row back to back with the first, facing the houses)
    for (const [off, back] of town ? ([[rowAt, false], [rowAt + 2.2, true]] as const) : ([[rowAt, false]] as const)) {
      const gap = 3.3;
      for (const side of rng.chance(0.5) ? [1, -1] : [-1, 1]) {
        for (let t = -sqL + rng.range(1.5, 2.5); t < sqL && stalls < want; ) {
          const p = onSq(t, side * off);
          // (small stalls now and then; facing the aisle)
          const small = rng.chance(0.35);
          const facing = axis + ((side > 0) !== back ? 0 : Math.PI) + rng.range(-0.06, 0.06);
          if (!onTheSquare(small ? 'small stall' : 'market stall', p, small ? 2 : 3, 2, facing)) {
            t += 0.8;
            continue;
          }
          stalls++;
          placed.push({ p, small, facing, side });
          t += (small ? 2 : 3) + gap - 3 + rng.range(0.3, 0.9);
        }
      }
    }
    // Goods by each stall: crates and sacks at its side, a heap behind it.
    for (const { p, small, facing, side } of placed) {
      const sx = rng.chance(0.5) ? 1 : -1;
      const sideways = { x: p.x + au.x * (small ? 1.6 : 2.1) * sx, y: p.y + au.y * (small ? 1.6 : 2.1) * sx };
      if (rng.chance(0.75)) props.heap(sideways, facing, sq, rng.int(1, 2), ['crate', 'sack', 'goods'], offWays);
      if (!town && rng.chance(0.5)) props.heap({ x: p.x + an.x * side * 1.7, y: p.y + an.y * side * 1.7 }, facing, sq, rng.int(1, 3), ['barrel', 'crate', 'sack'], offWays);
    }
    // Carts: a covered wagon, a handcart, a farm cart or two, parked among the stalls.
    const parked: [string, number, number, number][] = [['wagon', 3, 6, 1], ['handcart', 2, 3, 1], ['farm cart', 2, 3, town ? 2 : 1]];
    for (const [kind, cw, chh, n] of parked) {
      for (let k = 0, put = 0; k < 30 && put < n; k++) {
        const a = rng.range(0, Math.PI * 2);
        const rr = rng.range(0.35, 0.85);
        const p = onSq(Math.cos(a) * rr * sqL, Math.sin(a) * rr * sqD);
        if (onTheSquare(kind, p, cw, chh, axis + Math.PI / 2 + rng.range(-0.5, 0.5))) put++;
      }
    }
    // And loose goods about the square.
    for (let k = 0, put = 0; k < 40 && put < (town ? 6 : 4); k++) {
      const a = rng.range(0, Math.PI * 2);
      const rr = rng.range(0.3, 0.95);
      if (props.heap(onSq(Math.cos(a) * rr * sqL, Math.sin(a) * rr * sqD), rng.range(0, Math.PI), sq, rng.int(1, 3), ['barrel', 'crate', 'sack', 'goods'], offWays)) put++;
    }
    }
    // A signpost where the main road leaves the square.
    const out0 = walker(roads[0].pts);
    for (let d = 0; d < out0.length; d += 1) {
      const s = out0.at(d);
      if (dist(s.p, c) < sqR * 0.95) continue;
      const nx = -Math.sin(s.dir);
      const ny = Math.cos(s.dir);
      for (const side of [1, -1]) if (props.put('sign', { x: s.p.x + nx * side * (roads[0].w / 2 + 0.9), y: s.p.y + ny * side * (roads[0].w / 2 + 0.9) }, 1, 1, s.dir, sq)) d = Infinity;
    }
  }

  // ---- what stands outside each building, then its yard behind ----
  if (town) for (const b of built) frontOf(props, b.frame, b.barn ? 'stable' : b.type, b.door, b.bid, b.rich);
  // ---- villages: each plot dressed from its spots, with pieces (shared/pieces.ts): by the door,
  // against a side wall, against the back wall and in the yard behind (fenced, or a hedge at
  // the back out at the edge); plots without a house are gardens, orchards or paddocks ----
  // Fences and garden beds bend a little, as hand-made ones do (never into a house, and not
  // where they meet one).
  const nearHouse = (p: Point, m: number) => lots.hits([{ x: p.x - 0.05, y: p.y - 0.05 }, { x: p.x + 0.05, y: p.y - 0.05 }, { x: p.x + 0.05, y: p.y + 0.05 }, { x: p.x - 0.05, y: p.y + 0.05 }], m, [LOT.building]);
  const bendK = (p: Point) => (nearHouse(p, 0.45) ? 0 : nearHouse(p, 1.1) ? 0.5 : 1);
  const bent = (pts: Point[]) => wobbly(pts, false, yardWarp, 2.2, (p) => Math.min(bendK(p), dist(p, pts[0]) / 2, dist(p, pts[pts.length - 1]) / 2));
  /** A garden's outline bent a little, and a fence along it all but a gateway (side 0 from `gateAt` of the way along). */
  const bentPlot = (poly: Point[], gateAt: number) => {
    const sides = poly.map((v, i) => wobbly([v, poly[(i + 1) % poly.length]], false, yardWarp, 2.2, bendK));
    const shape = sides.flatMap((l) => l.slice(0, -1));
    const s0 = sides[0];
    const total = s0.slice(1).reduce((t, q, i) => t + dist(s0[i], q), 0);
    const head: Point[] = [s0[0]];
    for (let i = 1, gone = 0; i < s0.length; i++) {
      const L = dist(s0[i - 1], s0[i]);
      if (gone + L >= total * gateAt) {
        const k = (total * gateAt - gone) / (L || 1);
        head.push({ x: r2(s0[i - 1].x + (s0[i].x - s0[i - 1].x) * k), y: r2(s0[i - 1].y + (s0[i].y - s0[i - 1].y) * k) });
        break;
      }
      head.push(s0[i]);
      gone += L;
    }
    const fence = [...sides.slice(1).flatMap((l, j) => (j ? l.slice(1) : l)), ...head.slice(1)];
    return { shape, fence };
  };
  const yardOut = { features: [] as Feature[], trees: [] as Point[] };
  if (!town) {
    // (the houses round the square have their benches and barrels out on its paving)
    const plotOpen = (poly: Point[]) => openGround(poly, 0.15, true);
    // (fishing gear only by the water)
    const byWater = (p: Point) => !!river && distToPolyline(p, river) < riverW / 2 + 10;
    const lay = (spot: PieceSpot, at: Point, u: Point, n: Point, bid: string, open: (poly: Point[]) => boolean, room: [number, number] = [99, 99]) => {
      const wet = byWater(at);
      const piece = pickPiece(rng, spot, (p) => p.size[0] <= room[0] && p.size[1] <= room[1] && (wet || !/net|fish/.test(p.name)));
      return !!piece && props.piece(layPiece(rng, piece, at, u, n, rng.chance(0.5)), bid, open);
    };
    const P = (p: Point) => ({ x: r2(p.x), y: r2(p.y) });
    /** A fence along a run of corners, with a gate (a gap) in the side `gate` (from corner gate to gate + 1). */
    const fenceRun = (pts: Point[], gate: number, bid: string) => {
      const first = yardOut.features.length;
      const run: Point[] = [P(pts[0])];
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        const L = dist(a, b);
        if (k === gate && L > 3) {
          const t = rng.range(0.25, 0.75);
          const t1 = t - 0.7 / L;
          const t2 = t + 0.7 / L;
          run.push(P({ x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 }));
          if (run.length > 1) yardOut.features.push({ t: 'fence', pts: run.splice(0), bid });
          else run.splice(0);
          run.push(P({ x: a.x + (b.x - a.x) * t2, y: a.y + (b.y - a.y) * t2 }));
        }
        run.push(P(b));
      }
      if (run.length > 1) yardOut.features.push({ t: 'fence', pts: run, bid });
      // (none of it ruler-straight: each run bends a little, but not into a house, and not where it
      // meets one)
      for (const f of yardOut.features.slice(first)) if (f.t === 'fence') Object.assign(f, { pts: bent(f.pts), look: 'rail' });
    };
    const hedgeAlong = (a: Point, b: Point, inward: Point) => {
      const L = dist(a, b);
      for (let t = 0.6; t < L - 0.4; t += 1.25) hedges.push({ x: a.x + ((b.x - a.x) * t) / L + inward.x * 0.6, y: a.y + ((b.y - a.y) * t) / L + inward.y * 0.6 });
    };
    const inside = (poly: Point[], m: number) => (q: Point[]) => q.every((p) => pointInPoly(p, poly) && distToPolyline(p, [...poly, poly[0]]) > m) && plotOpen(q);
    for (const v of vplots) {
      const { plot, b } = v;
      if (b) {
        const fr = b.frame;
        const out = { x: -fr.n.x, y: -fr.n.y };
        // By the door: a piece on one side or both (shops their sign and wares, the smithy its anvil).
        const first = rng.chance(0.5) ? 1 : -1;
        for (const [i, sd] of [first, -first].entries()) {
          const spot: PieceSpot = b.type === 'smithy' && i === 0 ? 'smithy' : b.type === 'shop' && i === 0 ? 'shop door' : 'door';
          if (b.type === 'temple' || !rng.chance(i === 0 ? 1 : b.type === 'house' ? 0.45 : 0.7)) continue;
          for (const x0 of [1.3, 2.2]) {
            const piece = pickPiece(rng, spot, (p) => p.size[1] <= v.setback + (spot === 'smithy' ? 0.9 : -0.05));
            if (!piece) break;
            const x = b.door + sd * (x0 + piece.size[0] / 2);
            if (Math.abs(x) + piece.size[0] / 2 > Math.max(fr.W, plot.W) / 2 + 0.3) continue;
            if (props.piece(layPiece(rng, piece, local(fr, x, -0.02), fr.u, out, rng.chance(0.5)), b.bid, plotOpen)) break;
          }
        }
        // Against a side wall, where there's room between the houses.
        if (rng.chance(0.45)) {
          const sd = rng.chance(0.5) ? 1 : -1;
          lay('side wall', local(fr, sd * (fr.W / 2 + 0.02), fr.D * rng.range(0.35, 0.65)), fr.n, { x: fr.u.x * sd, y: fr.u.y * sd }, b.bid, plotOpen);
        }
        if (b.type === 'temple') continue;
        // The yard behind, from the back of the house to the back of the plot.
        const back = fr.back ?? fr.D;
        const yHouse = (local(fr, 0, back).x - plot.mid.x) * plot.n.x + (local(fr, 0, back).y - plot.mid.y) * plot.n.y;
        let yard: Point[] | null = null;
        for (let y0 = yHouse + 0.25; y0 < plot.D - 3 && !yard; y0 += 1) {
          const q = backPart(plot, y0);
          // (cut short where something stands at the back: a barn, the next road)
          for (let k = 1; q && k >= 0.35 && !yard; k -= 0.15) {
            const t = [q[0], q[1], { x: q[1].x + (q[2].x - q[1].x) * k, y: q[1].y + (q[2].y - q[1].y) * k }, { x: q[0].x + (q[3].x - q[0].x) * k, y: q[0].y + (q[3].y - q[0].y) * k }];
            if (dist(t[0], t[3]) >= 2.5 && (v.kind === 'farm' || !lots.hits(t, 0.05, [LOT.building])) && !lots.hits(t, -0.1, [LOT.yard]) && plotOpen(t)) yard = t;
          }
        }
        if (!yard) continue;
        const [l, r, b1, b0] = yard;
        const hedge = v.zone === 2 && rng.chance(0.4);
        const inward = { x: -plot.n.x, y: -plot.n.y };
        if (hedge) {
          hedgeAlong(b0, b1, inward);
          fenceRun([l, b0], -1, b.bid);
          fenceRun([b1, r], -1, b.bid);
        } else {
          // (down the plot's sides from beside the house where there's a gap beside it, so the
          // yard wraps round it; else from the house's back corners)
          const sideAt = (sd: number) => {
            const edge = sd < 0 ? [plot.poly[0], plot.poly[3]] : [plot.poly[1], plot.poly[2]];
            const wall = local(fr, sd * fr.W / 2, fr.D * 0.5);
            const gapW = distToPolyline(wall, edge);
            if (gapW < 1.2) return null;
            const yAt = v.setback + 1;
            const k = yAt / (dist(edge[0], edge[1]) || 1);
            return { x: edge[0].x + (edge[1].x - edge[0].x) * k, y: edge[0].y + (edge[1].y - edge[0].y) * k };
          };
          const sl = sideAt(-1);
          const sr = sideAt(1);
          fenceRun([...(sl ? [sl] : []), l, b0, b1, r, ...(sr ? [sr] : [])], (sl ? 1 : 0) + rng.int(1, 2), b.bid);
        }
        const open = inside(yard, 0.25);
        // Against the back wall: firewood, a heap of goods.
        if (rng.chance(0.7)) lay('back wall', local(fr, rng.range(-0.25, 0.25) * fr.W, back + 0.02), { x: fr.u.x, y: fr.u.y }, fr.n, b.bid, open);
        // The back of a long yard: vegetables in rows, fruit trees, or a paddock.
        let deep = dist(l, b0);
        if (deep > 9) {
          const cut = Math.max(4.5, deep * rng.range(0.4, 0.55));
          const k = (deep - cut) / deep;
          const m0 = { x: l.x + (b0.x - l.x) * k, y: l.y + (b0.y - l.y) * k };
          const m1 = { x: r.x + (b1.x - r.x) * k, y: r.y + (b1.y - r.y) * k };
          const backYard = [m0, m1, b1, b0];
          const what = v.kind === 'farm' ? 'paddock' : rng.chance(0.55) ? 'veg' : rng.chance(0.6) ? 'orchard' : 'paddock';
          if (what === 'veg') {
            const cc = centreOf(backYard);
            const bed = rect(cc.x, cc.y, Math.min(dist(m0, m1), dist(b0, b1)) - 1.6, cut - 1.6, Math.atan2(plot.u.y, plot.u.x));
            if (!lots.hits(bed, 0.1, [LOT.building, LOT.prop])) {
              const long = dist(bed[0], bed[1]) >= dist(bed[1], bed[2]);
              const [p, q] = long ? [bed[0], bed[1]] : [bed[1], bed[2]];
              yardOut.features.push({ t: 'field', poly: wobbly(bed, true, yardWarp, 2.2, bendK), a: r2(Math.atan2(q.y - p.y, q.x - p.x)), crop: rng.chance(0.8) ? 'green' : 'soil' });
              lots.add(bed, LOT.yard);
              fenceRun([m0, m1], -1, b.bid);
              deep -= cut;
            }
          } else if (what === 'orchard') {
            for (let y = 1.6; y < cut - 1; y += 3) for (let x = -plot.W / 2 + 1.6; x < plot.W / 2 - 1.2; x += 3) yardOut.trees.push({ x: m0.x + (m1.x - m0.x) * ((x + plot.W / 2) / plot.W) + plot.n.x * (y + rng.range(-0.3, 0.3)), y: m0.y + (m1.y - m0.y) * ((x + plot.W / 2) / plot.W) + plot.n.y * (y + rng.range(-0.3, 0.3)) });
            deep -= cut;
          } else {
            fenceRun([m0, m1], 0, b.bid);
            lay('farmyard', centreOf(backYard), plot.u, plot.n, b.bid, inside(backYard, 0.3));
            deep -= cut;
          }
        }
        // In it: a washing line, vegetables in rows, a pen; a farm's farmyard.
        const spots = Math.min(3, Math.floor(deep / 4.5) + (plot.W > 9 ? 1 : 0));
        for (let k = 0, put = 0; k < spots * 4 && put < spots; k++) {
          const at = { x: (l.x + r.x) / 2 + plot.u.x * rng.range(-0.3, 0.3) * plot.W + plot.n.x * rng.range(2.4, Math.max(2.5, deep - 2.2)), y: (l.y + r.y) / 2 + plot.u.y * rng.range(-0.3, 0.3) * plot.W + plot.n.y * rng.range(2.4, Math.max(2.5, deep - 2.2)) };
          const q = rng.int(0, 1) * Math.PI / 2;
          const ang = Math.atan2(plot.u.y, plot.u.x) + q;
          if (lay(v.kind === 'farm' ? 'farmyard' : 'yard', at, { x: Math.cos(ang), y: Math.sin(ang) }, { x: -Math.sin(ang), y: Math.cos(ang) }, b.bid, open)) put++;
        }
        // (a fruit tree or two at the back of a long yard)
        if (deep > 8 && rng.chance(0.4)) for (let k = 0; k < rng.int(1, 2); k++) yardOut.trees.push({ x: (b0.x + b1.x) / 2 + plot.u.x * rng.range(-0.3, 0.3) * plot.W + inward.x * 1.8, y: (b0.y + b1.y) / 2 + plot.u.y * rng.range(-0.3, 0.3) * plot.W + inward.y * 1.8 });
        lots.add(yard, LOT.yard);
        grid.markPoly(yard, 7);
        continue;
      }
      // A plot with no house: a vegetable garden in rows, an orchard or a paddock, fenced all
      // round with a gate on the street.
      const g = plot.poly;
      const what = rng.chance(0.5) ? 'veg' : rng.chance(0.55) ? 'orchard' : 'paddock';
      const inset = (m: number) => g.map((p) => {
        const cc = centreOf(g);
        const d = dist(p, cc) || 1;
        return { x: p.x + ((cc.x - p.x) / d) * m * 1.41, y: p.y + ((cc.y - p.y) / d) * m * 1.41 };
      });
      if (lots.hits(g, 0.05, [LOT.building, LOT.yard, LOT.prop])) continue;
      if (what === 'veg') {
        const cg = centreOf(g);
        const bed = rect(cg.x, cg.y, Math.min(dist(g[0], g[1]), dist(g[2], g[3])) - 1.6, plot.D - 1.6, Math.atan2(plot.u.y, plot.u.x));
        const long = dist(bed[0], bed[1]) >= dist(bed[1], bed[2]);
        const [p, q] = long ? [bed[0], bed[1]] : [bed[1], bed[2]];
        yardOut.features.push({ t: 'field', poly: wobbly(bed, true, yardWarp, 2.2, bendK), a: r2(Math.atan2(q.y - p.y, q.x - p.x)), crop: rng.chance(0.75) ? 'green' : 'soil' });
      } else if (what === 'orchard') {
        for (let y = 2.2; y < plot.D - 1.5; y += 3.2) for (let x = -plot.W / 2 + 1.8; x < plot.W / 2 - 1.5; x += 3.2) yardOut.trees.push(inPlot(plot, x + rng.range(-0.3, 0.3), y + rng.range(-0.3, 0.3)));
      } else {
        lay('farmyard', inPlot(plot, 0, plot.D / 2), plot.u, plot.n, v.bid, inside(g, 0.3));
      }
      fenceRun([g[0], g[3], g[2], g[1], g[0]], 3, v.bid);
      lots.add(g, LOT.yard);
      grid.markPoly(g, 7);
    }
  }
  // Lamp posts along the main streets, now on one side, now the other.
  for (const r of roads) {
    if (r.lane) continue;
    const walk = walker(r.pts);
    let side = rng.chance(0.5) ? 1 : -1;
    for (let d = rng.range(2, 6); d < walk.length; d += rng.range(9, 12)) {
      const s = walk.at(d);
      if (town ? ringDist(s.p) > R - 2 : dist(s.p, c) > R * 1.1 || pointInPoly(s.p, square)) continue;
      const off = r.w / 2 + 0.7;
      for (const sd of [side, -side]) {
        if (props.put('lamp post', { x: s.p.x - Math.sin(s.dir) * sd * off, y: s.p.y + Math.cos(s.dir) * sd * off }, 1, 1, s.dir, 'st')) {
          side = -sd;
          break;
        }
      }
    }
  }
  const yardFits = (poly: Point[]) => !lots.hits(poly, 0.1, [LOT.building]) && !lots.hits(poly, 0.05, [LOT.yard, LOT.prop]) && openGround(poly, 0.3) && dist(centreOf(poly), arrive) > 4;
  if (town) for (const b of built) {
    if (b.type === 'temple' || b.type === 'keep' || b.type === 'tower' || b.type === 'mill') continue;
    // (as deep as there's room for, back to the next row of houses: no bare ground behind them)
    const deep = town ? rng.range(7, 11) : dist(b.frame.c, c) < R * 1.2 ? rng.range(7, 11) : rng.range(4, 7);
    const yard = yardBehind(props, b.frame, deep, b.bid, b.type === 'farm' || !!b.barn || b.type === 'stable', yardFits, yardOut);
    if (yard) grid.markPoly(yard, 7);
  }

  // ---- no big empty gaps inside: gardens, orchards and work yards in what's left ----
  {
    // (inside the town wall; in a village, inside the outline round its houses)
    const settled = town ? null : settledMask(features.flatMap((x) => (x.t === 'building' ? [x.poly] : [])), w, h);
    const within = (p: Point) => (town ? ringDist(p) < R - 3 : !!settled![Math.floor(p.y) * w + Math.floor(p.x)]);
    const dirAt = (p: Point) => {
      let best = { d: Infinity, a: 0 };
      for (const r of roadBoxes) {
        if (p.x < r.box[0] - 14 || p.x > r.box[2] + 14 || p.y < r.box[1] - 14 || p.y > r.box[3] + 14) continue;
        for (let i = 0; i < r.pts.length - 1; i++) {
          const d = distToSegment(p, r.pts[i], r.pts[i + 1]);
          if (d < best.d) best = { d, a: Math.atan2(r.pts[i + 1].y - r.pts[i].y, r.pts[i + 1].x - r.pts[i].x) };
        }
      }
      return best.a;
    };
    let n = 0;
    for (let y = 3; y < h - 3; y += 2.5)
      for (let x = 3 + ((y / 2.5) % 2) * 1.25; x < w - 3; x += 2.5) {
        const p = { x: x + rng.range(-0.6, 0.6), y: y + rng.range(-0.6, 0.6) };
        if (!within(p) || !grid.free([p])) continue;
        const a = dirAt(p);
        // (the biggest plot that fits there)
        let poly: Point[] | null = null;
        let gw = 0;
        let gd = 0;
        for (const [sw, sd] of [[7, 5], [5, 7], [6, 4], [4, 6], [5, 4], [4, 3], [3, 4], [3, 3]]) {
          const q = rect(p.x, p.y, sw, sd, a).map((v) => ({ x: r2(v.x), y: r2(v.y) }));
          if (grid.free(probesOf(q)) && yardFits(q)) {
            poly = q;
            gw = sw;
            gd = sd;
            break;
          }
        }
        if (!poly) continue;
        grid.markPoly(poly, 7);
        const bid = `gp${++n}`;
        const roll = rng();
        const fr = { c: p, u: { x: Math.cos(a), y: Math.sin(a) }, n: { x: -Math.sin(a), y: Math.cos(a) }, W: gw, D: gd };
        const gate = { x: r2((poly[0].x + poly[1].x) / 2 - (poly[1].x - poly[0].x) * 0.15), y: r2((poly[0].y + poly[1].y) / 2 - (poly[1].y - poly[0].y) * 0.15) };
        const plotBent = town ? { shape: poly, fence: [poly[1], poly[2], poly[3], poly[0], gate] } : bentPlot(poly, 0.35);
        if (roll < 0.45) {
          // A vegetable plot in rows behind a low fence, with a gap to get in.
          features.push({ t: 'field', poly: plotBent.shape, a: r2(a + (gw >= gd ? 0 : Math.PI / 2)), crop: rng.chance(0.75) ? 'green' : 'soil' });
          features.push({ t: 'fence', pts: plotBent.fence, bid, ...(town ? {} : { look: lookRng.chance(0.7) ? ('drystone' as const) : lookRng.chance(0.5) ? ('hedge' as const) : ('rail' as const) }) });
        } else if (roll < 0.68 && gw >= 4) {
          // Fruit trees in a row or two, fenced in now and then.
          const rows = gd >= 4 ? 2 : 1;
          const cols = Math.max(1, Math.floor(gw / 2.4));
          for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) gardenTrees.push(local(fr, (i - (cols - 1) / 2) * 2.4 + rng.range(-0.2, 0.2), (j - (rows - 1) / 2) * 2.2 + gd / 2 + rng.range(-0.2, 0.2)));
          features.push({ t: 'fence', pts: plotBent.fence, bid });
        } else if (roll < 0.85) {
          // A work yard: a woodpile, a cart or a barrow, goods, behind a fence.
          features.push({ t: 'fence', pts: plotBent.fence, bid });
          props.put('firewood', local(fr, 0, 0.6), 2, 1, a, bid);
          if (gw >= 5 && rng.chance(0.5)) props.put('farm cart', { x: p.x + Math.cos(a) * 1.2, y: p.y + Math.sin(a) * 1.2 }, 2, 3, a + Math.PI / 2 + rng.range(-0.4, 0.4), bid);
          else props.put('wheelbarrow', { x: p.x + Math.cos(a) * 1.2, y: p.y + Math.sin(a) * 1.2 }, 1, 2, a + Math.PI / 2 + rng.range(-0.4, 0.4), bid);
          props.heap({ x: p.x - Math.cos(a) * 1.5, y: p.y - Math.sin(a) * 1.5 }, a, bid, rng.int(1, 3));
        } else {
          // A paddock: a fenced bit of grass with hay for the animals.
          features.push({ t: 'fence', pts: plotBent.fence, bid });
          props.put('hay', local(fr, rng.range(-gw / 4, gw / 4), gd / 2), 2, 1, a + rng.range(-0.3, 0.3), bid);
          if (gw >= 5) props.put('trough', local(fr, gw / 2 - 1.4, 0.9), 2, 1, a, bid);
        }
        lots.add(poly, LOT.yard);
      }
  }
  features.push(...props.features, ...yardOut.features);
  gardenTrees.push(...yardOut.trees);
  props.features.length = 0;
  yardOut.features.length = 0;
  // ---- villages: no lawns in the core. Whatever open grass is left near the middle gets what
  // villagers put behind their houses: sheds and workshops, garden beds, a few fruit trees, a
  // chicken run or a woodpile; inside a yard or out in the open, never across a fence ----
  if (!town) {
    const coreR = R * 1.25;
    const trees = (): Feature[] => gardenTrees.map((t) => ({ t: 'tree', x: t.x, y: t.y, r: 1.1 }));
    const og = openGrassIn([...features, ...trees()], { w, h }, c, coreR).grid;
    const houses = features.filter((x): x is Extract<Feature, { t: 'building' }> => x.t === 'building');
    // (lined up with the nearest house)
    const lineOf = (p: Point) => {
      let best = { d: Infinity, a: 0 };
      for (const b of houses) {
        const q = b.parts?.[0];
        if (!q) continue;
        const d = dist(p, q);
        if (d < best.d) best = { d, a: q.a };
      }
      return best.a;
    };
    // (all in one yard, or out of them all: never across a fence)
    const fenceOk = (poly: Point[]) => lots.holds(poly, LOT.yard) || !lots.hits(poly, 0.25, [LOT.yard]);
    const treeClear = (poly: Point[], m: number) => {
      const cc = centreOf(poly);
      const rad = Math.max(...poly.map((p) => dist(p, cc)));
      return gardenTrees.every((t) => dist(t, cc) > rad + m);
    };
    const ok = (poly: Point[]) => fits([poly], 0.4) && fenceOk(poly) && !lots.hits(poly, 0.3, [LOT.prop, LOT.field]) && treeClear(poly, 1.2);
    const used = (p: Point, r: number) => {
      for (let y = Math.max(0, Math.floor(p.y - r)); y <= Math.min(h - 1, Math.ceil(p.y + r)); y++)
        for (let x = Math.max(0, Math.floor(p.x - r)); x <= Math.min(w - 1, Math.ceil(p.x + r)); x++) if (Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) < r) og[y * w + x] = 2;
    };
    const openAround = (x: number, y: number, r: number) => {
      let n = 0;
      let all = 0;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          all++;
          if (og[yy * w + xx] === 1) n++;
        }
      return n / Math.max(1, all);
    };
    let g = 0;
    const x0 = rng.int(0, 2);
    for (let y = 2; y < h - 2; y += 2)
      for (let x = 2 + ((x0 + y) % 3); x < w - 2; x += 3) {
        if (og[y * w + x] !== 1 || openAround(x, y, 2) < 0.45) continue;
        const p = { x: x + 0.5 + rng.range(-0.4, 0.4), y: y + 0.5 + rng.range(-0.4, 0.4) };
        const a = lineOf(p) + (rng.chance(0.5) ? 0 : Math.PI / 2) + rng.range(-0.08, 0.08);
        const u = { x: Math.cos(a), y: Math.sin(a) };
        const n = { x: -u.y, y: u.x };
        const fr = { c: p, u, n, W: 4, D: 4 };
        const roll = rng();
        const bid = `og${++g}`;
        let done = false;
        if (roll < 0.4 && count < max) {
          // A shed, a workshop or a privy.
          const sw = rng.int(3, 4);
          const sd = rng.chance(0.7) ? 3 : 4;
          const poly = rect(p.x, p.y, sw + 0.4, sd + 0.4, a);
          // (with room before its door: nothing standing within a step of it)
          if (ok(poly) && !lots.hits(rect(p.x, p.y, sw + 7, sd + 7, a), 0, [LOT.prop])) done = !!build(p, u, n, sw, sd, 'stable', { barn: true });
          // (things put down later keep clear of its door)
          if (done) for (const e of entrances) if (e.kind === 'building' && !doorSpots.some((q) => q.x === e.x && q.y === e.y)) doorSpots.push({ x: e.x, y: e.y });
          if (done) used(p, 3.2);
        }
        if (!done && roll < 0.7) {
          // A garden bed in rows.
          const bw = rng.int(3, 5);
          const bd = rng.int(3, 4);
          const poly = rect(p.x, p.y, bw, bd, a).map((q) => ({ x: r2(q.x), y: r2(q.y) }));
          if (ok(poly)) {
            features.push({ t: 'field', poly: wobbly(poly, true, yardWarp, 2.2, bendK), a: r2(a + (bw >= bd ? 0 : Math.PI / 2)), crop: rng.chance(0.75) ? 'green' : 'soil' });
            lots.add(poly, LOT.field);
            done = true;
            used(p, 2.8);
          }
        }
        if (!done && roll < 0.88) {
          // A work spot: a woodpile, a chicken run, a pen, beehives...
          const piece = pickPiece(rng, 'yard');
          // (inside someone's yard; out on open ground only a fenced pen, a chicken run there
          // would belong to nobody)
          const yardHere = lots.holds(rect(p.x, p.y, 3, 3, a), LOT.yard);
          const pen = yardHere ? piece : pickPiece(rng, 'farmyard', (q) => q.items.some((it) => it.pen));
          if (pen && props.piece(layPiece(rng, pen, p, u, n, rng.chance(0.5)), bid, (poly) => (yardHere ? lots.holds(poly, LOT.yard) : fenceOk(poly)) && fits([poly], 0.2) && treeClear(poly, 0.9))) {
            done = true;
            used(p, 2.8);
          }
        }
        if (!done) {
          // A fruit tree or two.
          const k = rng.int(1, 2);
          const spots = Array.from({ length: k }, (_, i) => local(fr, (i - (k - 1) / 2) * 2.6, 0));
          if (spots.every((q) => ok(rect(q.x, q.y, 1.6, 1.6, a)))) {
            gardenTrees.push(...spots);
            used(p, 2.4);
          }
        }
      }
    features.push(...props.features);
    props.features.length = 0;
  }


  // ---- a palisade (towns: a stone wall with towers), gates where roads and the river go through ----
  if (ring.length) {
    const steps = ring;
    const n = steps.length;
    const ways = [...roads, ...(river ? [{ pts: river, w: riverW + 1 }] : [])];
    const gate = steps.map((a, i) => crossing(ways, a, steps[(i + 1) % n], 1));
    // Start just after a gate, so no run wraps round the start.
    const start = gate.findIndex((g, i) => g && !gate[(i + 1) % n]);
    const runs: Point[][] = [];
    if (start < 0) {
      if (!gate.some(Boolean)) runs.push([...steps, steps[0]]);
    } else {
      let run: Point[] = [];
      for (let k = 1; k <= n; k++) {
        const i = (start + k) % n; // step i runs from steps[i] to steps[i + 1]
        if (gate[i]) {
          if (run.length > 1) runs.push(run);
          run = [];
        } else {
          if (!run.length) run.push(steps[i]);
          run.push(steps[(i + 1) % n]);
        }
      }
      if (run.length > 1) runs.push(run);
    }
    const tower = (p: Point) => {
      features.push({ t: 'tower', x: p.x, y: p.y, r: 2 });
      walls.push(...edges(Array.from({ length: 8 }, (_, k) => ({ x: r2(p.x + Math.cos(((k + 0.5) / 8) * Math.PI * 2) * 2), y: r2(p.y + Math.sin(((k + 0.5) / 8) * Math.PI * 2) * 2) }))));
    };
    for (const pts of runs) {
      features.push({ t: 'fence', pts, ...(town ? { stone: true } : {}) });
      for (let i = 0; i < pts.length - 1; i++) walls.push([pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y]);
      if (!town || pts.length < 7) continue;
      // Towers beside the gates and along long stretches (about every 20 squares).
      const at: number[] = [2, pts.length - 3];
      for (let k = 14; k < pts.length - 9; k += 13) at.push(k);
      for (const k of at) tower(pts[k]);
    }
  }

  // ---- towns: the wards ----
  if (town) {
    // Each ward's name just beside the building it's named after.
    const beside = (type: BuildingType): Point | null => {
      const b = features.find((x): x is Extract<Feature, { t: 'building' }> => x.t === 'building' && x.type === type);
      if (!b) return null;
      const all = (b.parts?.length ? b.parts.map((q) => ({ x: q.x, y: q.y + q.h / 2 })) : b.poly).concat(b.poly);
      return { x: centreOf(b.poly).x, y: Math.max(...all.map((q) => q.y)) + 3 };
    };
    const keepLabel = beside('keep');
    const templeLabel = beside('temple');
    const wards: [string, Point][] = [
      ...(keepLabel ? ([['Castle Ward', keepLabel]] as [string, Point][]) : []),
      [rng.pick(['Old Town', 'Lowtown', "Tanners' Row", 'The Shambles']), { x: c.x - Math.cos(keepDir) * R * 0.75, y: c.y - Math.sin(keepDir) * R * 0.65 }],
      ['Market Square', { x: c.x, y: c.y - sqR * 0.55 }],
      ...(templeLabel ? ([['Temple Ward', templeLabel]] as [string, Point][]) : []),
    ];
    const put: Point[] = [];
    for (const [text, at] of wards) {
      const p = clampIn(at, 6);
      if (put.some((o) => Math.abs(o.x - p.x) < 16 && Math.abs(o.y - p.y) < 5)) continue;
      put.push(p);
      features.push({ t: 'label', ...p, text });
    }
  }

  // ---- farmland on the outskirts: fields of uneven size along the roads, following their
  // bends, one or two deep, with tracks between them; some left fallow as fenced pasture ----
  if (f.farming || rng.chance(0.6)) {
    const land: Farmland = { features: [], hedges: [], tracks: [], fields: [] };
    const outside = (p: Point) => (town ? ringDist(p) > R + 5 : dist(p, c) > R * 1.15);
    const fieldOk = (poly: Point[]) => {
      if (!convex(poly)) return false;
      const probes = probesOf(poly);
      if (probes.some((p) => p.x < 2 || p.y < 2 || p.x > w - 2 || p.y > h - 2 || !outside(p))) return false;
      if (!grid.free(probes) || lots.hits(poly, 0.3) || dist(centreOf(poly), arrive) < 6) return false;
      lots.add(poly, LOT.field);
      return true;
    };
    for (const r of roads) {
      if (r.lane) continue;
      const walk = walker(r.pts);
      // Stretches of the road out in the country, each made into fields on both sides.
      let from = -1;
      for (let d = 0; d <= walk.length; d += 2) {
        const p = walk.at(Math.min(d, walk.length)).p;
        const ok = outside(p) && p.x > 4 && p.y > 4 && p.x < w - 4 && p.y < h - 4;
        if (ok && from < 0) from = d;
        if ((!ok || d + 2 > walk.length) && from >= 0) {
          if (d - from > 14) for (const side of [1, -1]) fieldsAlong(rng, walk.at, from + rng.range(0, 3), d - rng.range(0, 3), side, r.w, fieldOk, land, { tiers: rng.chance(0.55) ? 2 : 1 });
          from = -1;
        }
      }
    }
    for (const poly of land.fields) {
      const crop = pickCrop(rng);
      fieldFeatures(rng, poly, crop, land, warp);
      grid.markPoly(poly, 5);
      // (now and then a scarecrow in a sown field; its own rng, so the layout stays the same)
      if ((crop === 'green' || crop === 'gold') && lookRng.chance(0.3)) {
        const mid = poly.reduce((m, q) => ({ x: m.x + q.x / poly.length, y: m.y + q.y / poly.length }), { x: 0, y: 0 });
        features.push({ t: 'furniture', kind: 'scarecrow', x: r2(mid.x + lookRng.range(-1, 1)), y: r2(mid.y + lookRng.range(-1, 1)), w: 2, h: 1, a: r2(lookRng.range(-0.3, 0.3)), bid: 'field' });
      }
    }
    for (const t of land.tracks) {
      // (a track stays on the map and on its own bank)
      const along = Array.from({ length: 9 }, (_, k) => ({ x: t[0].x + ((t[1].x - t[0].x) * k) / 8, y: t[0].y + ((t[1].y - t[0].y) * k) / 8 }));
      if (along.some((p) => p.x < 2 || p.y < 2 || p.x > w - 2 || p.y > h - 2 || (river && distToPolyline(p, river) < riverW / 2 + 1.5))) continue;
      // (never through a building, a yard or the things in it)
      if (lots.hits(rect((t[0].x + t[1].x) / 2, (t[0].y + t[1].y) / 2, dist(t[0], t[1]), 1, Math.atan2(t[1].y - t[0].y, t[1].x - t[0].x)), 0.3, [LOT.building, LOT.yard, LOT.prop])) continue;
      features.push({ t: 'road', pts: t, w: 1 });
      grid.markLine(t, 0.8, 1);
    }
    features.push(...land.features);
    for (const p of land.hedges) hedges.push(p);
  }

  // ---- a cave or an old mine in a corner, among rocks ----
  if (f.mining || rng.chance(0.5)) {
    for (let tries = 0; tries < 20; tries++) {
      const corner = onSquare({ x: rng.chance(0.5) ? rng.range(7, 16) : rng.range(w - 16, w - 7), y: rng.chance(0.5) ? rng.range(7, 14) : rng.range(h - 14, h - 7) });
      if (!grid.free([corner, { x: corner.x + 4, y: corner.y }, { x: corner.x - 4, y: corner.y }, { x: corner.x, y: corner.y + 4 }, { x: corner.x, y: corner.y - 4 }])) continue;
      const rock = rockOn(rng, corner, rng.range(8, 11), 11);
      features.push({ t: 'rock', poly: rock });
      walls.push(...edges(rock));
      grid.markPoly(rock, 6, 1);
      for (let k = 0; k < 3; k++) {
        const small = rockOn(rng, { x: corner.x + rng.range(-7, 7), y: corner.y + rng.range(-7, 7) }, rng.range(1, 3), 7);
        if (grid.free(small)) {
          features.push({ t: 'rock', poly: small });
          walls.push(...edges(small));
          grid.markPoly(small, 6);
        }
      }
      const towardsCentre = Math.atan2(c.y - corner.y, c.x - corner.x);
      const mouth = onSquare({ x: corner.x + Math.cos(towardsCentre) * 6.5, y: corner.y + Math.sin(towardsCentre) * 6.5 });
      entrances.push({ id: 'cave', name: f.mining ? 'Old mine' : 'Cave mouth', kind: 'cave', x: mouth.x, y: mouth.y, targetId: null });
      break;
    }
  }

  // ---- trees: woods towards the edges, a few on their own, and in gardens ----
  // (in a biome: its trees, and its ground round about: pools and marsh, dunes, drifts...)
  const biome = ctx.biome;
  const wild = biome ? makeRng(seed ^ 0xb10e) : null;
  if (biome && wild)
    for (const patch of villagePatches(wild, biome, w, h, (poly) => grid.free(poly) && !poly.some((q) => dist(q, c) < R))) {
      features.push(patch);
      if (patch.t === 'patch') grid.markPoly(patch.poly, 5);
    }
  const trees: Feature[] = [];
  const tryTree = (p: Point, r: number, garden = false) => {
    // (no woods inside a town's wall: only trees someone planted)
    if (town && !garden && ringDist(p) < R + 3) return;
    const probe = [p, { x: p.x + r * 0.6, y: p.y }, { x: p.x - r * 0.6, y: p.y }, { x: p.x, y: p.y + r * 0.6 }, { x: p.x, y: p.y - r * 0.6 }];
    // (a fruit tree may stand in a yard or a garden, clear of the things in it)
    if (garden && !town ? !probe.every((q) => grid.get(q.x, q.y) === 0 || grid.get(q.x, q.y) === 7) || lots.hits(probe.slice(1), 0.1, [LOT.building, LOT.prop, LOT.field]) : !grid.free(probe)) return;
    // (no crown over a field, a yard or a garden, but for the trees planted in them)
    if (!garden && Array.from({ length: 8 }, (_, k) => grid.get(p.x + Math.cos((k * Math.PI) / 4) * r * 0.95, p.y + Math.sin((k * Math.PI) / 4) * r * 0.95)).some((v) => v === 2 || v === 5 || v === 7)) return;
    // (gardens: fruit trees, or the biome's own where those grow)
    const picked = biome && wild ? pickTree(wild, biome) : 'leafy';
    const kind = garden && ['dead', 'charred', 'cactus', 'crystal', 'mushroom'].includes(picked) ? (picked === 'cactus' ? 'palm' : 'leafy') : picked;
    const size = kind === 'cactus' || kind === 'crystal' ? r * 0.45 : r;
    trees.push({ t: 'tree', x: r2(p.x), y: r2(p.y), r: r2(size), ...(kind === 'leafy' ? {} : { kind }) });
  };
  for (const g of gardenTrees) tryTree(g, rng.range(0.9, 1.4), true);
  for (const g of hedges) tryTree(g, rng.range(0.55, 0.8), true);
  const woods = biome ? NATURE[biome].woods + (f.ruined ? -0.06 : 0) : f.ruined ? 0.5 : 0.56;
  // (towns: their big maps' woods in fewer, bigger crowns, so the map stays small enough to send)
  const step = town ? 3 : 2.5;
  const big = step / 2.5;
  for (let y = step * 0.6; y < h - 1; y += step)
    for (let x = step * 0.6; x < w - 1; x += step) {
      const p = { x: x + rng.range(-step * 0.4, step * 0.4), y: y + rng.range(-step * 0.4, step * 0.4) };
      const edge = Math.min(p.x, p.y, w - p.x, h - p.y);
      const dc = dist(p, c);
      const forest = noise(p.x, p.y, 34) + (edge < 14 ? (14 - edge) / 45 : 0) - (dc < R * 1.3 ? 0.25 : 0);
      if (forest > woods) tryTree(p, rng.range(1.3, 2.1) * big);
      else if (rng.chance(dc > R * 0.7 ? 0.035 : 0.015)) tryTree(p, rng.range(0.9, 1.5));
    }
  features.push(...trees);
  // A few boulders.
  for (let i = 0; i < rng.int(2, 6); i++) {
    const p = { x: rng.range(5, w - 5), y: rng.range(5, h - 5) };
    const poly = rockOn(rng, p, rng.range(1, 3), 6);
    if (dist(p, c) > R && grid.free(poly)) {
      features.push({ t: 'rock', poly });
      walls.push(...edges(poly));
    }
  }

  // ---- villagers without a building of their own ----
  const extra = f.dark ? rng.int(1, 2) : rng.int(2, 4);
  const roles = ['guard', 'farmhand', 'hunter', 'child who knows everything', 'old storyteller', 'traveller passing through', ...(river ? ['fisher', 'ferry keeper'] : []), ...(f.mining ? ['miner'] : [])];
  for (let i = 0; i < extra; i++) npcs.push(makeNpc(rng, rng.pick(roles), f, undefined, npcs));

  // ---- worn ground where roads meet: the narrow wedge of grass between two roads parting at a
  // slant is trodden bare (from where they part until there's a good stride of grass between
  // them); its own rng, so the layout stays the same ----
  {
    const jr = makeRng(seed ^ 0x3c3c);
    const ways = roads.filter((r) => r.w >= 2);
    const boxOf = (pts: Point[]) => [Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y))];
    const boxes = ways.map((r) => boxOf(r.pts));
    const nearest = (p: Point, pts: Point[]) => {
      let best = { d: Infinity, q: p };
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const k = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
        const q = { x: a.x + vx * k, y: a.y + vy * k };
        const d = dist(p, q);
        if (d < best.d) best = { d, q };
      }
      return best;
    };
    for (let i = 0; i < ways.length; i++)
      for (let j = i + 1; j < ways.length; j++) {
        const [r, o] = [ways[i], ways[j]];
        const [ba, bb] = [boxes[i], boxes[j]];
        if (ba[0] > bb[2] + 4 || bb[0] > ba[2] + 4 || ba[1] > bb[3] + 4 || bb[1] > ba[3] + 4) continue;
        const way = walker(r.pts);
        const steps = Math.floor(way.length / 0.5);
        const at = Array.from({ length: steps + 1 }, (_, k) => {
          const p = way.at(k * 0.5).p;
          const n = nearest(p, o.pts);
          return { p, q: n.q, gap: n.d - (r.w + o.w) / 2 };
        });
        const G = jr.range(3.6, 4.6);
        for (let k = 1; k < at.length; k++)
          for (const dir of [1, -1]) {
            // (from the last point where the two still touch, out along r while they part)
            const k0 = dir > 0 ? k - 1 : k;
            const k1 = dir > 0 ? k : k - 1;
            if (!(at[k0].gap <= 0.2 && at[k1].gap > 0.2)) continue;
            const run: typeof at = [];
            let m = k1;
            for (; m >= 0 && m < at.length && at[m].gap < G && run.length < 30; m += dir) run.push(at[m]);
            if (m < 0 || m >= at.length || run.length >= 30 || run.length < 2) continue;
            const side = (t: (typeof at)[number], fromR: boolean) => {
              const d = dist(t.p, t.q) || 1;
              const ux = (t.q.x - t.p.x) / d;
              const uy = (t.q.y - t.p.y) / d;
              return fromR ? { x: t.p.x + ux * (r.w / 2 - 0.25), y: t.p.y + uy * (r.w / 2 - 0.25) } : { x: t.q.x - ux * (o.w / 2 - 0.25), y: t.q.y - uy * (o.w / 2 - 0.25) };
            };
            // (worn as wide as the ground between them, out to where the gap is that wide: a
            // short stretch of road down the middle of the wedge, its round end filling the point)
            const wide = jr.range(1.8, 2.6);
            const upTo = run.findIndex((t) => t.gap >= wide * 0.9);
            if (upTo < 1) continue;
            const mids = run.slice(0, upTo + 1).map((t) => {
              const e1 = side(t, true);
              const e2 = side(t, false);
              return { x: (e1.x + e2.x) / 2, y: (e1.y + e2.y) / 2 };
            });
            // (only where there is grass between them: not where a third road already covers it)
            if (mids.filter((q) => ways.every((x) => distToPolyline(q, x.pts) > x.w / 2)).length < mids.length * 0.5) continue;
            const strip = rect((mids[0].x + mids[mids.length - 1].x) / 2, (mids[0].y + mids[mids.length - 1].y) / 2, dist(mids[0], mids[mids.length - 1]) + wide, wide, Math.atan2(mids[mids.length - 1].y - mids[0].y, mids[mids.length - 1].x - mids[0].x));
            if (lots.hits(strip, 0, [LOT.building]) || (river && mids.some((p) => distToPolyline(p, river) < riverW / 2 + wide / 2 + 0.5))) continue;
            const line = simplifyLine(mids, 0.1).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
            if (line.length >= 2) features.push({ t: 'road', pts: line, w: r2(wide) });
          }
      }
  }

  // ---- no window looking straight into the house next door: a wall right up against another
  // building keeps no window (one would see from room to room across the gap) ----
  {
    const houses = features.filter((x): x is Extract<Feature, { t: 'building' }> => x.t === 'building');
    const byId = new Map(houses.map((b) => [b.id, b]));
    const blind = new Set<Feature>();
    for (const x of features) {
      if (x.t !== 'window' || !x.bid) continue;
      const own = byId.get(x.bid);
      if (!own) continue;
      const nx = -Math.sin(x.a);
      const ny = Math.cos(x.a);
      for (const sd of [1, -1]) {
        const out = (k: number) => ({ x: x.x + nx * sd * k, y: x.y + ny * sd * k });
        if (inBuilding(own, out(0.6))) continue;
        if (houses.some((b) => b !== own && Math.abs(b.poly[0].x - x.x) < 30 && Math.abs(b.poly[0].y - x.y) < 30 && [0.6, 1.2, 1.8, 2.4].some((k) => inBuilding(b, out(k))))) blind.add(x);
      }
    }
    if (blind.size) for (let i = features.length - 1; i >= 0; i--) if (blind.has(features[i])) features.splice(i, 1);
  }

  // ---- villages: where people would stand, townsfolk on some of those spots, and things of a
  // kind side by side made to look different (their own rng: the layout stays the same) ----
  let stands: Stand[] | undefined;
  if (!town) {
    const pr = makeRng(seed ^ 0x57a4d);
    stands = findStands(pr, features, entrances, { w, h });
    features.push(...placeFolk(pr, stands));
    varyLooks(pr, features);
  }
  features.push({ t: 'label', x: w / 2, y: 4, text: villageName });
  return {
    ...(stands ? { stands } : {}),
    name: villageName,
    kind: 'village',
    seed,
    size: { w, h },
    ground: 'grass',
    features,
    walls,
    entrances,
    npcs,
    start: onSquare(clampIn(arrive, 2.5)),
    context: ctx,
  };
}

/**
 * A village square's outline in its own frame: t along the main road, o across it (o > 0 on the
 * fork's side), about 2.5 squares between points. Crisp ones keep a clean edge; loose ones wander.
 */
function villageSquare(rng: Rng, shape: SquareShape, crisp: number, L: number, D: number, road: number, side: number): [number, number][] {
  const superellipse = (e: number) =>
    Array.from({ length: 28 }, (_, i) => {
      const a = ((i + 0.5) / 28) * Math.PI * 2;
      const k = (v: number) => Math.sign(v) * Math.abs(v) ** e;
      return [k(Math.cos(a)) * L, k(Math.sin(a)) * D] as [number, number];
    });
  let pts: [number, number][];
  if (shape === 'long') pts = superellipse(0.1 + (1 - crisp) * 0.2);
  else if (shape === 'oval') pts = superellipse(1);
  else if (shape === 'rounded') pts = superellipse(0.3 + (1 - crisp) * 0.2);
  else if (shape === 'wedge') {
    const apex = rng.range(-0.3, 0.3) * L;
    pts = [[-L, -side * D * 0.9], [L, -side * D * 0.9], [apex + L * 0.2, side * D * 1.9], [apex - L * 0.2, side * D * 1.9]];
  } else if (shape === 'L') {
    const armW = rng.range(6, 7.5);
    const a0 = rng.range(-L, L - armW);
    const d = D * 0.85;
    pts = [[-L, -side * d], [L, -side * d], [L, side * d], [a0 + armW, side * d], [a0 + armW, side * D * 1.7], [a0, side * D * 1.7], [a0, side * d], [-L, side * d]];
  } else {
    // (widening: the road swells into a long lens and narrows again)
    const top: [number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const t = -1.3 * L + (2.6 * L * i) / 12;
      top.push([t, road + 0.6 + (D * 0.8 - road) * Math.max(0, 1 - (t / (1.3 * L)) ** 2) ** 0.8]);
    }
    pts = [...top, ...top.slice(1, -1).reverse().map(([t, o]) => [t, -o] as [number, number])];
  }
  // (corners rounded off: more for a loose one)
  const rounds = shape === 'wedge' || shape === 'L' ? (crisp > 0.6 ? 1 : 2) : 0;
  for (let r = 0; r < rounds; r++)
    pts = pts.flatMap((p, i) => {
      const q = pts[(i + 1) % pts.length];
      return [
        [p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25],
        [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75],
      ] as [number, number][];
    });
  // (points about 2.5 apart, so the edge can wander)
  const fine: [number, number][] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2.5));
    for (let k = 0; k < n; k++) fine.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  }
  // A gentle wobble outwards and in, bigger the looser it is (never across the road through it).
  const amp = 0.15 + (1 - crisp) * 0.9;
  const [f1, f2] = [rng.range(0, Math.PI * 2), rng.range(0, Math.PI * 2)];
  const cx = fine.reduce((a, p) => a + p[0], 0) / fine.length;
  const cy = fine.reduce((a, p) => a + p[1], 0) / fine.length;
  return fine.map(([t, o], i) => {
    const u = i / fine.length;
    const d = Math.hypot(t - cx, o - cy) || 1;
    const k = amp * (0.6 * Math.sin(Math.PI * 2 * 3 * u + f1) + 0.4 * Math.sin(Math.PI * 2 * 7 * u + f2)) + rng.range(-0.1, 0.1) * amp;
    const o2 = o + ((o - cy) / d) * k;
    return [t + ((t - cx) / d) * k, Math.sign(o) * Math.max(Math.abs(o2), Math.abs(o) > road ? road + 0.6 : 0)] as [number, number];
  });
}

/**
 * A wall round a village: an ellipse (radii rx, ry round c) with a gentle wobble, as points
 * about a square and a half apart, kept `m` squares inside the map.
 */
function wallRing(c: Point, rx: number, ry: number, wobble: number[], w: number, h: number, m: number): Point[] {
  const [p1, p2, a1, a2] = wobble;
  const n = Math.max(24, Math.ceil((Math.PI * (rx + ry)) / 1.5));
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + a1 * Math.sin(3 * a + p1) + a2 * Math.sin(5 * a + p2);
    return { x: r2(Math.min(w - m, Math.max(m, c.x + Math.cos(a) * rx * k))), y: r2(Math.min(h - m, Math.max(m, c.y + Math.sin(a) * ry * k))) };
  });
}

// ---------------------------------------------------------------------------
// Building interiors
// ---------------------------------------------------------------------------

export function generateBuilding(seed: number, type: BuildingType, name: string, ctx: PlaceContext): GeneratedPlace {
  const rng = makeRng(seed);
  const [W, D] = (BIG[type] ?? (type === 'farm' ? [9, 6] : [7, 6])).map((v) => Math.round(v * rng.range(0.95, 1.1)));
  const cellar = (type === 'inn' || type === 'hall' || type === 'ruin' || type === 'temple' || type === 'house') && rng.chance(type === 'house' ? 0.25 : 0.6);
  // Made around (0, 0) with its front at the bottom, then moved into the map.
  const upstairs = type !== 'ruin' && hasUpstairs(type, W, D);
  const made = makeBuilding(rng, { id: 'b1', type, c: { x: 0, y: 0 }, u: { x: 1, y: 0 }, n: { x: 0, y: -1 }, W, D, shape: pickShape(rng, type), roof: 'wood', ruined: type === 'ruin', cellar, upstairs, seed: rng.int(1, 1e9) });
  const { size, move, features } = placeAlone(made);
  const out = move(made.door.outside);
  const entrances: Entrance[] = [{ id: 'exit', name: 'Outside', kind: 'exit', x: out.x, y: out.y, targetId: null }];
  if (made.upstairs) entrances.push({ id: 'up', name: 'Stairs up', kind: 'up', ...move(made.upstairs), targetId: null, bid: 'b1' });
  if (made.cellar) entrances.push({ id: 'cellar', name: type === 'temple' ? 'Crypt stairs' : 'Cellar trapdoor', kind: 'deeper', ...move(made.cellar), targetId: null, hidden: true });
  return {
    name,
    kind: 'building',
    seed,
    size,
    ground: 'paper',
    features,
    walls: [],
    entrances,
    npcs: [],
    start: move(made.door.inside),
    context: ctx,
  };
}

/** A building made around (0, 0), moved into a map of its own with a margin around it. */
function placeAlone(made: MadeBuilding) {
  const all = made.footprint.flat();
  const margin = 3;
  // (Moved by whole squares, so what's on the grid stays on it.)
  const dx = Math.ceil(margin - Math.min(...all.map((p) => p.x)));
  const dy = Math.ceil(margin - Math.min(...all.map((p) => p.y)));
  const size = { w: Math.ceil(Math.max(...all.map((p) => p.x)) + dx + margin), h: Math.ceil(Math.max(...all.map((p) => p.y)) + dy + margin + 1) };
  const move = (p: Point) => ({ x: r2(p.x + dx), y: r2(p.y + dy) });
  const features = [made.building, ...made.inside].map((f) => shiftFeature(f, dx, dy));
  return { size, move, features };
}

/** The floor above a building: the same outline, made again from the building's seed. */
export function generateUpperFloor(seed: number, building: Extract<Feature, { t: 'building' }>, name: string, ctx: PlaceContext): GeneratedPlace {
  const spec = building.spec!;
  // Made in the building's own frame (front at the bottom), so the map reads the same way round.
  const made = makeBuilding(makeRng(seed), {
    id: 'b1',
    type: building.type,
    c: { x: 0, y: 0 },
    u: { x: 1, y: 0 },
    n: { x: 0, y: -1 },
    W: spec.W,
    D: spec.D,
    shape: spec.shape as Shape,
    roof: building.roof ?? 'wood',
    seed: spec.seed,
    floor: 'upper',
  });
  const { size, move, features } = placeAlone(made);
  const down = move(made.upstairs!);
  return {
    name,
    kind: 'building',
    seed,
    size,
    ground: 'paper',
    features,
    walls: [],
    entrances: [{ id: 'exit', name: 'Stairs down', kind: 'exit', x: down.x, y: down.y, targetId: null }],
    npcs: [],
    // Beside the stairs, on the side towards the middle.
    start: { x: r2(down.x + (down.x > move(made.building.spec!.c).x ? -1 : 1)), y: r2(down.y) },
    context: ctx,
  };
}

// ---------------------------------------------------------------------------
// Caves and dungeons (see dungeons.ts)
// ---------------------------------------------------------------------------

/** A cave: natural rock (or a mine, a lair... as the context says or the seed picks). */
export function generateCave(seed: number, name: string | undefined, ctx: PlaceContext): GeneratedPlace {
  return generateUnderground(seed, name, ctx, pickUnderground(ctx, true, makeRng(seed ^ 0x6c8e9cf5)));
}

/** Cellars, crypts and deeper halls: built rooms (or what the context asks for). */
export type DungeonTheme = 'cellar' | 'crypt' | 'dungeon';

export function generateDungeon(seed: number, name: string | undefined, ctx: PlaceContext, theme?: DungeonTheme): GeneratedPlace {
  const kind: UndergroundKind = theme === 'cellar' || theme === 'crypt' ? theme : pickUnderground(ctx, false, makeRng(seed ^ 0x6c8e9cf5));
  return generateUnderground(seed, name, ctx, kind);
}

// ---------------------------------------------------------------------------
// Everything else
// ---------------------------------------------------------------------------

/** An empty map to draw on with tokens (like the plain board before step 7). */
export function generateBlank(seed: number, name: string, ctx: PlaceContext): GeneratedPlace {
  const [w, h] = ctx.size === 'small' ? [40, 25] : ctx.size === 'large' ? [90, 60] : [60, 40];
  return { name, kind: 'blank', seed, size: { w, h }, ground: 'paper', features: [], walls: [], entrances: [], npcs: [], start: { x: w / 2 + 0.5, y: h / 2 + 0.5 }, context: ctx };
}

/** A new place of its own (not behind an entrance). */
export function generatePlace(kind: GenerateKind, seed: number, ctx: PlaceContext, name?: string, building: BuildingType = 'house'): GeneratedPlace {
  const rng = makeRng(seed ^ 0x5bd1e995);
  if (kind === 'wild') return generateWild(seed, ctx, name);
  if (kind === 'village') return generateVillage(seed, ctx, name);
  if (kind === 'town') return generateVillage(seed, ctx, name, true);
  if (kind === 'building') return generateBuilding(seed, building, name || (building === 'inn' ? innName(rng) : `The ${building}`), ctx);
  if (kind === 'cave') return generateCave(seed, name, ctx);
  if (kind === 'dungeon') return generateDungeon(seed, name, ctx);
  return generateBlank(seed, name || 'Open ground', ctx);
}

/** The right generator for an entrance (a building, a cave, a cellar...). */
export function generateFor(entrance: Entrance, parent: Pick<Place, 'kind' | 'context' | 'name' | 'features'>, seed: number, ctx?: Partial<PlaceContext>) {
  const context: PlaceContext = { ...parent.context, ...ctx };
  if (entrance.kind === 'building') return generateBuilding(seed, entrance.building ?? 'house', entrance.name, context);
  if (entrance.kind === 'up') {
    const buildings = parent.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building');
    const b = buildings.find((f) => entrance.bid && f.id === entrance.bid) ?? (buildings.length === 1 ? buildings[0] : undefined);
    const name = entrance.name.replace(/: upstairs$/, '') === entrance.name ? `${parent.name}: upstairs` : entrance.name;
    if (b?.spec) return generateUpperFloor(seed, b, name, context);
    // Stairs the DM drew on a map: a plain upper floor.
    return generateBuilding(seed, b?.type ?? 'house', name, context);
  }
  const underHouse = (parent.kind === 'village' || parent.kind === 'wild') && /cellar|crypt/i.test(entrance.name);
  if (entrance.kind === 'deeper' && (parent.kind === 'building' || underHouse)) {
    // Under a building: a cellar, or a crypt under a temple (unless the DM chose a kind).
    const crypt = /crypt/i.test(entrance.name) || (!underHouse && parent.features.some((f) => f.t === 'floor' && f.room === 'nave'));
    const kind: UndergroundKind = ctx?.underground ?? (crypt ? 'crypt' : 'cellar');
    const name = underHouse ? entrance.name : `${parent.name}: ${kind === 'cellar' ? 'cellar' : kind === 'crypt' ? 'crypt' : 'below'}`;
    return generateUnderground(seed, name, { ...context, size: kind === 'cellar' ? 'small' : context.size }, kind);
  }
  if (entrance.kind === 'deeper') {
    // Further down a cave or a dungeon: the same kind of place, unless the DM chose another.
    const kind = context.underground ?? pickUnderground(context, parent.kind === 'cave', makeRng(seed ^ 0x6c8e9cf5));
    return generateUnderground(seed, `${parent.name}: lower level`, context, kind);
  }
  // A cave mouth, a mine, a barrow on open land: what its name says.
  const kind = ctx?.underground ?? undergroundFromText(entrance.name) ?? pickUnderground({ ...context, underground: undefined }, true, makeRng(seed ^ 0x6c8e9cf5));
  return generateUnderground(seed, entrance.name, context, kind);
}

/** One more villager, for the DM's "add a person" button. */
export function randomNpc(seed: number, role: string, ctx: PlaceContext, others: { name: string }[] = []): Npc {
  const rng = makeRng(seed);
  return makeNpc(rng, role, readContext(ctx, rng), undefined, others);
}

export const NPC_ROLES = ['villager', 'guard', 'farmer', 'merchant', 'priest', 'hunter', 'traveller', 'child', 'old storyteller', 'thief', 'noble', 'healer', 'bard', 'miner', 'fisher'];
