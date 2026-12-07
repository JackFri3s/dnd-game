// Procedural generators: villages, building interiors, dungeons and caves.
// Everything comes from a seed (same seed + same context = same place), in map
// units (1 = 5 ft = one square of the grid). Things are the grid's size (rooms, furniture,
// doors and corridors in whole squares) but laid out freely: buildings stand at natural
// angles along winding roads, fields, gardens, trees and walls follow the land. Entrances
// and arrival spots are square centres, and every way in can be walked square by square.
// The generators only make the data; how it looks is up to the map renderer (client/src/map/).

import { dist, type Point } from './geometry.ts';
import { LOOK, PERSONALITY, SECRET, innName, makeNoise, makeRng, personName, placeName, type Rng } from './random.ts';
import type { BuildingType, Entrance, Feature, Npc, Place, PlaceContext, GenerateKind, SettlementKind } from './places.ts';
import { blob, cutCorners, distToSegment, onSquare, pointInPoly, r2, rect, rockOn, simplify, traceOutlines } from './shapes.ts';
import { buildingFrame, hasUpstairs, makeBuilding, pickShape, shiftFeature, type MadeBuilding, type Shape } from './buildings.ts';
import { generateLand } from './land.ts';
import { biomeOf } from './biomes.ts';
import { Props, Yard, furnishMarket, furnishYard, furnishYardSquare, generateCamp, generateCastle, generateFort, keepDoorsClear, materialsFor, outdoorEncounters, OUTDOOR_MONSTERS, streetLamps, type BuiltInfo, type Wealth } from './settlements.ts';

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

/** Whether two convex polygons come closer than `margin` (separating axis test). */
function polysOverlap(a: Point[], b: Point[], margin: number) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const nx = -(q.y - p.y);
      const ny = q.x - p.x;
      const len = Math.hypot(nx, ny) || 1;
      const proj = (pts: Point[]) => pts.map((v) => (v.x * nx + v.y * ny) / len);
      const pa = proj(a);
      const pb = proj(b);
      if (Math.min(...pa) - Math.max(...pb) > margin || Math.min(...pb) - Math.max(...pa) > margin) return false;
    }
  }
  return true;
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
  small: { w: 190, h: 140, R: 32, max: 55 },
  medium: { w: 240, h: 175, R: 42, max: 85 },
  large: { w: 300, h: 215, R: 54, max: 100 },
};

const VILLAGE = {
  small: { w: 110, h: 76, R: 19, max: 60 },
  medium: { w: 150, h: 104, R: 26, max: 120 },
  large: { w: 200, h: 140, R: 35, max: 220 },
};

// Cities: packed inside their walls (terraced rows of narrow houses), few trees. Capped so the
// biggest stays well under what one message can carry.
const CITY = {
  small: { w: 200, h: 150, R: 40, max: 130 },
  medium: { w: 240, h: 180, R: 49, max: 170 },
  large: { w: 280, h: 210, R: 58, max: 210 },
};

// A hamlet: a few farms and houses where two tracks meet.
const HAMLET = {
  small: { w: 80, h: 60, R: 9, max: 5 },
  medium: { w: 96, h: 70, R: 11, max: 8 },
  large: { w: 112, h: 82, R: 13, max: 12 },
};

/** For a village in open land: the directions its roads leave in, and the land's noise (local coordinates). */
export interface VillageInLand {
  roads: number[];
  noise: (x: number, y: number, scale?: number) => number;
}

export function generateVillage(seed: number, ctx: PlaceContext, name?: string, land?: VillageInLand, kind: SettlementKind = 'village'): GeneratedPlace {
  const rng = makeRng(seed);
  const f = readContext(ctx, rng);
  const town = kind === 'town' || kind === 'city' || kind === 'capital';
  const city = kind === 'city' || kind === 'capital';
  const capital = kind === 'capital';
  const hamlet = kind === 'hamlet';
  const fishing = kind === 'fishing';
  const ruins = kind === 'ruins';
  const biome = biomeOf(ctx);
  // Materials and outdoor things have their own random numbers (the layout stays the same).
  const prng = makeRng(seed ^ 0x51a7e);
  // Towns: a stone wall, a market, a keep; streets packed with houses.
  if (town) {
    f.walled = true;
    f.market = true;
  }
  if (hamlet) {
    f.walled = false;
    f.market = false;
    f.farming = true;
  }
  if (ruins) {
    f.ruined = true;
    f.dark = true;
  }
  // In open land the roads go on to other places; rivers and caves are the land's. A fishing
  // village has the sea instead of a river.
  if (land || fishing) f.river = false;
  const noise = land?.noise ?? makeNoise(seed);
  const { w, h, R, max } = (city ? CITY : town ? TOWN : hamlet ? HAMLET : VILLAGE)[ctx.size];
  const villageName = name || placeName(rng);
  // The sea (fishing villages): along one side of the map, the village a little way inland.
  const seaSide = fishing ? rng.int(0, 3) : -1; // 0 left, 1 right, 2 top, 3 bottom
  const across = seaSide < 2 ? w : h; // how far from the sea's side to the other
  const alongLen = seaSide < 2 ? h : w;
  const fromSea = (a: number, b: number): Point => (seaSide === 0 ? { x: a, y: b } : seaSide === 1 ? { x: w - a, y: b } : seaSide === 2 ? { x: b, y: a } : { x: b, y: h - a });
  const coastAt = across * rng.range(0.17, 0.23);
  const c = land ? { x: w / 2, y: h / 2 } : fishing ? fromSea(coastAt + R * 1.25, alongLen * rng.range(0.4, 0.6)) : { x: w * rng.range(0.42, 0.58), y: h * rng.range(0.42, 0.58) };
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

  // ---- roads: a main road through the village, branches, and lanes (whole squares wide) ----
  type Way = { pts: Point[]; w: number; lane?: boolean };
  const roads: Way[] = [];
  const ways = land?.roads ?? [];
  const seaDir = [Math.PI, 0, -Math.PI / 2, Math.PI / 2][seaSide] ?? 0;
  const mainA = ways.length ? ways[0] + Math.PI : fishing ? seaDir + rng.range(-0.3, 0.3) : rng.range(-0.4, 0.4);
  const mainB = ways.length > 1 ? ways[1] : mainA + Math.PI;
  // A road that leads nowhere else stops before the edge of the village.
  const mainEnd = ways.length === 1 ? clampIn({ x: c.x + Math.cos(mainB) * R * 2, y: c.y + Math.sin(mainB) * R * 2 }, 4) : toEdge(c, mainB, w, h);
  const mainPts = [...wobblyPath(rng, ways.length ? toEdge(c, ways[0], w, h) : toEdge(c, mainA + Math.PI, w, h), c, 5, 9), ...wobblyPath(rng, c, ways.length ? mainEnd : toEdge(c, mainA, w, h), 5, 9).slice(1)];
  roads.push({ pts: chaikin(mainPts, 3), w: 3 });
  const usedAngles = ways.length ? [...ways] : [mainA, mainA + Math.PI];
  if (ways.length === 1) usedAngles.push(mainB);
  for (const a of ways.slice(2)) roads.push({ pts: chaikin(wobblyPath(rng, c, toEdge(c, a, w, h), 4, 8), 3), w: 3 });
  const branches = land || hamlet ? rng.int(0, 1) : city ? rng.int(4, 6) : town ? rng.int(3, 5) : ctx.size === 'small' ? rng.int(1, 2) : ctx.size === 'medium' ? rng.int(2, 3) : rng.int(3, 4);
  for (let i = 0; i < branches; i++) {
    let a = rng.range(0, Math.PI * 2);
    for (let tries = 0; tries < 30 && !usedAngles.every((u) => angleDiff(a, u) > 0.75); tries++) a = rng.range(0, Math.PI * 2);
    usedAngles.push(a);
    const end = !land && rng.chance(0.7) ? toEdge(c, a, w, h) : clampIn({ x: c.x + Math.cos(a) * R * rng.range(1.8, 2.6), y: c.y + Math.sin(a) * R * rng.range(1.8, 2.6) }, 4);
    roads.push({ pts: chaikin(wobblyPath(rng, c, end, 4, 8), 3), w: 2 });
  }
  const laneTarget = (city ? { small: 26, medium: 34, large: 44 } : town ? { small: 14, medium: 22, large: 32 } : hamlet ? { small: 0, medium: 1, large: 2 } : { small: 4, medium: 8, large: 13 })[ctx.size];
  for (let tries = 0, lanes = 0; lanes < laneTarget && tries < 80; tries++) {
    const r = rng.pick(roads);
    const walk = walker(r.pts);
    const s = walk.at(rng.range(0, walk.length));
    const dc = dist(s.p, c);
    if (dc > R * 1.4 || dc < R * 0.35) continue;
    const a = s.dir + (rng.chance(0.5) ? 1 : -1) * (Math.PI / 2 + rng.range(-0.45, 0.45));
    const len = rng.range(R * 0.6, R * 1.3);
    const end = clampIn({ x: s.p.x + Math.cos(a) * len, y: s.p.y + Math.sin(a) * len }, 3);
    roads.push({ pts: chaikin(wobblyPath(rng, s.p, end, 2.5, 5), 3), w: town && !city ? 1 : 2, lane: true });
    lanes++;
  }

  // ---- the sea (fishing villages): roads stop at the shore ----
  let sea: Point[] | null = null;
  let seaW = 0;
  if (fishing) {
    seaW = 2 * (coastAt + 10);
    sea = chaikin(wobblyPath(rng, fromSea(coastAt - seaW / 2, -4), fromSea(coastAt - seaW / 2, alongLen + 4), 7, 10), 3);
    features.push({ t: 'water', pts: sea.map((p) => ({ x: r2(p.x), y: r2(p.y) })), w: r2(seaW) });
    grid.markLine(sea, seaW / 2 + 1.6, 3);
    for (let i = roads.length - 1; i >= 0; i--) {
      const r = roads[i];
      const k = r.pts.findIndex((p) => distToPolyline(p, sea!) < seaW / 2 + 1);
      if (k < 0) continue;
      if (k < 3 && i > 0) roads.splice(i, 1);
      else r.pts = r.pts.slice(0, Math.max(2, k));
    }
  }
  const inSea = (p: Point, m: number) => !!sea && distToPolyline(p, sea) < seaW / 2 + m;

  // Towns: lanes stay inside the wall (only roads get gates), and one runs round just inside
  // it (in pieces, so it can stop at a river).
  if (town) {
    for (let i = roads.length - 1; i >= 0; i--) {
      const r = roads[i];
      if (!r.lane) continue;
      const k = r.pts.findIndex((p) => !insideRing(p, 5));
      if (k < 0) continue;
      if (k < 4) roads.splice(i, 1);
      else r.pts = r.pts.slice(0, k);
    }
    const inner = ringOf(R * 1.4 - 5, R * 1.25 - 5, 8);
    if (inner.length) {
      const n = inner.length;
      for (let k = 0; k < 6; k++) {
        const from = Math.floor((k / 6) * n + n * 0.01);
        const to = Math.floor(((k + 1) / 6) * n - n * 0.01);
        roads.push({ pts: Array.from({ length: to - from + 1 }, (_, i) => inner[(from + i) % n]), w: 2, lane: true });
      }
    }
  }

  // A capital's castle: on one side of the city, behind a wall of its own, an avenue up to its gate.
  const castleDir = mainA + (prng.chance(0.5) ? 1 : -1) * (Math.PI / 2 + prng.range(-0.35, 0.35));
  const castleAt = { x: c.x + Math.cos(castleDir) * R * 0.78, y: c.y + Math.sin(castleDir) * R * 0.7 };
  const castleR = R * 0.36;
  const castleRing = capital ? wallRing(castleAt, castleR * 1.15, castleR, [prng.range(0, 6), prng.range(0, 6), 0.03, 0.02], w, h, 4) : [];
  const castleLine = castleRing.length ? [...castleRing, castleRing[0]] : [];
  const inCastle = (p: Point, m: number) => castleRing.length > 0 && pointInPoly(p, castleRing) && distToPolyline(p, castleLine) > m;
  if (capital) {
    // Lanes keep out of the castle; the avenue goes in to its middle.
    for (let i = roads.length - 1; i >= 0; i--) {
      const r = roads[i];
      const k = r.pts.findIndex((p) => dist(p, castleAt) < castleR * 1.3);
      if (k < 0 || i === 0) continue;
      if (k === 0) {
        // (a piece of the road round inside the town wall: cut where it meets the castle)
        const back = r.pts.findIndex((p) => dist(p, castleAt) >= castleR * 1.3);
        if (back < 0 || r.pts.length - back < 4) roads.splice(i, 1);
        else r.pts = r.pts.slice(back);
        continue;
      }
      if (k < 4) roads.splice(i, 1);
      else r.pts = r.pts.slice(0, k);
    }
    roads.push({ pts: chaikin(wobblyPath(rng, c, castleAt, 2, 8), 3), w: 3 });
  }

  // ---- a river, with bridges where roads cross it ----
  let river: Point[] | null = null;
  let riverW = 0;
  if (f.river) {
    riverW = rng.range(4.5, 6.5);
    const rx = c.x + (rng.chance(0.5) ? 1 : -1) * R * rng.range(0.45, 1.1);
    river = chaikin(wobblyPath(rng, { x: rx + rng.range(-12, 12), y: -2 }, { x: rx + rng.range(-12, 12), y: h + 2 }, 9, 11), 3);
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
  // Cities are cobbled throughout.
  for (const r of roads) features.push({ t: 'road', pts: r.pts.map((p) => ({ x: r2(p.x), y: r2(p.y) })), w: r.w, ...(city ? { paved: true } : {}) });
  for (const b of bridges) features.push({ t: 'bridge', ...b });
  for (const r of roads) grid.markLine(r.pts, r.w / 2 + 0.5, 1);

  // The party arrives along the main road, a little way in (in open land: where the village
  // begins; towns: outside the gate), on open ground with the first houses ahead: no building
  // is put up right round that spot.
  const arrive = (() => {
    const way = walker(roads[0].pts);
    let along = Math.min(land ? 4 : 14, way.length / 3);
    if (town) for (along = 4; along < way.length / 2 && dist(way.at(along).p, c) > R * 1.6; ) along += 1;
    return way.at(along).p;
  })();
  const ARRIVAL_CLEAR = 9;

  // ---- the square, with a well (and market stalls: see the outdoor things below) ----
  const sqR = hamlet ? 3.5 : city ? Math.max(9, R * 0.27) : Math.max(5, R * 0.3);
  const square: Point[] = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    const rad = sqR * rng.range(0.85, 1.1);
    return { x: c.x + Math.cos(a) * rad, y: c.y + Math.sin(a) * rad * 0.85 };
  });
  // Towns and cities pave their market square.
  features.push({ t: 'square', poly: square, ...(town ? { paved: true } : {}) });
  grid.markPoly(square, 4, 0.5);
  // The well: about a square and a half across (off to one side where a stage takes the middle).
  const stage = town || (f.market && ctx.mood === 'festive');
  const wellDir = rng.range(0, Math.PI * 2);
  const wellAt = stage
    ? { x: r2(c.x + Math.cos(wellDir) * sqR * 0.55), y: r2(c.y + Math.sin(wellDir) * sqR * 0.45) }
    : { x: r2(c.x + rng.range(-1.5, 1.5)), y: r2(c.y + rng.range(-1.5, 1.5)) };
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
  // Fishing villages: wooden jetties out into the sea, one where the main road meets the shore.
  if (sea) {
    const water = sea;
    const towards = (p: Point) => {
      let best = { d: Infinity, q: p };
      for (let j = 0; j < water.length - 1; j++) {
        const a = water[j];
        const b = water[j + 1];
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
        const q = { x: a.x + vx * t, y: a.y + vy * t };
        const d = dist(p, q);
        if (d < best.d) best = { d, q };
      }
      return { x: (best.q.x - p.x) / best.d, y: (best.q.y - p.y) / best.d, d: best.d };
    };
    const mainEnd = roads[0].pts[roads[0].pts.length - 1];
    const starts = [mainEnd, ...Array.from({ length: 10 }, () => fromSea(coastAt + 2, alongLen * rng.range(0.15, 0.85)))];
    for (const s0 of starts) {
      if (piers.length >= (ctx.size === 'small' ? 2 : ctx.size === 'medium' ? 3 : 4)) break;
      const t = towards(s0);
      const shore = { x: s0.x + t.x * (t.d - seaW / 2 - 1.2), y: s0.y + t.y * (t.d - seaW / 2 - 1.2) };
      const len = rng.range(7, 11);
      const a = { x: r2(shore.x), y: r2(shore.y) };
      const b = { x: r2(shore.x + t.x * len), y: r2(shore.y + t.y * len) };
      if (piers.some((q) => dist(q[0], a) < 9)) continue;
      if (a.x < 3 || a.y < 3 || a.x > w - 3 || a.y > h - 3) continue;
      piers.push([a, b]);
      bridges.push({ a, b, w: 2 });
      features.push({ t: 'bridge', a, b, w: 2 });
    }
    if (piers.length) {
      const t = towards(piers[0][0]);
      features.push({ t: 'label', x: r2(piers[0][0].x - t.x * 4), y: r2(piers[0][0].y - t.y * 4), text: 'The Harbour' });
    }
  }
  if (ringLine.length) grid.markLine(ringLine, 2.5, 1);
  if (castleLine.length) grid.markLine(castleLine, 2.5, 1);

  // ---- buildings along the roads, roughly facing them (with their insides: walk straight in) ----
  type Placed = { poly: Point[]; c: Point; r: number };
  const placed: Placed[] = [];
  const bucket = new Map<string, Placed[]>();
  const keyOf = (p: Point) => `${Math.floor(p.x / 12)},${Math.floor(p.y / 12)}`;
  const near = (p: Point) => {
    const out: Placed[] = [];
    const bx = Math.floor(p.x / 12);
    const by = Math.floor(p.y / 12);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push(...(bucket.get(`${bx + dx},${by + dy}`) ?? []));
    return out;
  };
  const centreOf = (poly: Point[]) => poly.reduce((a, p) => ({ x: a.x + p.x / poly.length, y: a.y + p.y / poly.length }), { x: 0, y: 0 });
  // Road outlines in short pieces with their boxes, so a check only looks at the roads nearby.
  const roadBoxes = roads.flatMap((r) => {
    const out: { pts: Point[]; w: number; box: number[] }[] = [];
    for (let i = 0; i < r.pts.length - 1; i += 6) {
      const pts = r.pts.slice(i, i + 7);
      out.push({ pts, w: r.w, box: boxOf(pts, r.w) });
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
  for (const line of [ringLine, castleLine])
    for (let i = 0; i < line.length - 1; i += 8) {
      const pts = line.slice(i, i + 9);
      ringPieces.push({ pts, box: boxOf(pts, 2.5) });
    }
  const nearRing = (poly: Point[]) => {
    const own = boxOf(poly, 0);
    const pieces = ringPieces.filter((r) => overlaps(r.box, own));
    if (!pieces.length) return false;
    const pts = alongEdges(poly);
    return pieces.some((r) => cutsAcross(poly, own, r.pts) || pts.some((p) => distToPolyline(p, r.pts) < 2.2));
  };
  // Points every square round an outline.
  const alongEdges = (poly: Point[]) =>
    poly.flatMap((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const n = Math.max(1, Math.ceil(dist(a, b)));
      return Array.from({ length: n }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }));
    });
  // Terraced rows (cities): houses wall to wall. In a capital only the castle's own buildings
  // stand inside its wall.
  let touching = false;
  let forCastle = false;
  const fits = (polys: Point[][]) =>
    polys.every((poly) => {
      if (poly.some((p) => p.x < 2 || p.y < 2 || p.x > w - 2 || p.y > h - 2)) return false;
      const cc = centreOf(poly);
      const rad = Math.max(...poly.map((p) => dist(p, cc)));
      if (dist(cc, arrive) < rad + ARRIVAL_CLEAR) return false;
      if (near(cc).some((b) => dist(b.c, cc) < b.r + rad + 0.5 && polysOverlap(b.poly, poly, touching ? -0.02 : 0.45))) return false;
      if (castleRing.length && (forCastle ? !inCastle(cc, rad) : dist(cc, castleAt) < castleR * 1.2 + rad)) return false;
      const probes = [...poly, cc, ...poly.map((p, i) => ({ x: (p.x + poly[(i + 1) % poly.length].x) / 2, y: (p.y + poly[(i + 1) % poly.length].y) / 2 }))];
      const box = boxOf(probes, 3);
      const own = boxOf(poly, 0);
      if (roadBoxes.some((r) => overlaps(r.box, box) && (probes.some((p) => distToPolyline(p, r.pts) < r.w / 2 + 0.25) || cutsAcross(poly, own, r.pts)))) return false;
      if (river && probes.some((p) => distToPolyline(p, river!) < riverW / 2 + 1.2)) return false;
      if (probes.some((p) => pointInPoly(p, square))) return false;
      if (ringLine.length && Math.abs(Math.hypot((cc.x - c.x) / 1.4, (cc.y - c.y) / 1.25) - R) < rad + ringBand * 1.5 && nearRing(poly)) return false;
      if (castleLine.length && Math.abs(dist(cc, castleAt) - castleR * 1.07) < rad + 8 && nearRing(poly)) return false;
      if (sea && probes.some((p) => inSea(p, 1.4))) return false;
      if (piers.some((q) => probes.some((p) => distToPolyline(p, q) < 1.4))) return false;
      return true;
    });
  // What each building stood for, for the things put outside it afterwards.
  const built: (BuiltInfo & { wealth: Wealth })[] = [];
  const gardenTrees: Point[] = [];
  let farms = 0;
  let count = 0;
  /** `name`: what it's called, from its owner's first name (craftsmen's workshops, warehouses…). */
  const tryAt = (s: { p: Point; dir: number }, side: number, roadW: number, W: number, D: number, type: BuildingType, wealth: Wealth = 'plain', name?: (first: string) => string) => {
    // The front faces the road, give or take a little (now and then a lot, in villages); a
    // building at an angle to the road stands back more, so its near corner keeps off it.
    const away = Math.atan2(Math.cos(s.dir) * side, -Math.sin(s.dir) * side);
    const turn = touching ? rng.range(-0.02, 0.02) : town ? rng.range(-0.06, 0.06) : rng.chance(0.18) ? rng.range(-0.45, 0.45) : rng.range(-0.12, 0.12);
    const n = { x: Math.cos(away + turn), y: Math.sin(away + turn) };
    const u = { x: n.y, y: -n.x };
    const setback = touching ? roadW / 2 + 0.35 + rng.range(0, 0.25) : roadW / 2 + 0.6 + rng.range(0, town ? 0.6 : 1.4) + (W / 2) * Math.abs(Math.sin(turn));
    const cc = { x: s.p.x + n.x * (setback + D / 2), y: s.p.y + n.y * (setback + D / 2) };
    // A quick check of the main part before working out the whole building.
    if (!fits([buildingFrame(cc, u, n, W, D).main])) return false;
    const ruined = type === 'ruin' || (f.ruined && rng.chance(ruins ? 0.75 : 0.2));
    const label = type === 'keep' ? `${villageName} ${capital ? 'Castle' : 'Keep'}` : type === 'inn' ? innName(rng) : type === 'temple' ? `${forCastle ? 'Chapel' : town ? 'Temple' : 'Shrine'} of ${rng.pick(['the Dawn', 'the Harvest', 'Saint ' + personName(rng).split(' ')[0], 'the Quiet Moon', 'the Old Oak'])}` : undefined;
    const mats = materialsFor(prng, biome, type, wealth, city);
    const cellar = (type === 'inn' || type === 'hall' || type === 'temple' || type === 'ruin') && rng.chance(0.55);
    const upstairs = !ruined && hasUpstairs(type, W, D);
    const made = makeBuilding(rng, { id: `b${count + 1}`, type, c: cc, u, n, W, D, shape: touching && type === 'house' ? 'rect' : pickShape(rng, type), roof: mats.roof, label, ruined, cellar, upstairs, seed: rng.int(1, 1e9) });
    if (!fits(made.footprint)) return false;
    if (mats.mat) made.building.mat = mats.mat;
    if (mats.stilts) made.building.stilts = true;
    built.push({ type, c: cc, u, n, W, D, made, wealth });
    count++;
    for (const poly of made.footprint) {
      const pc = centreOf(poly);
      const b = { poly, c: pc, r: Math.max(...poly.map((p) => dist(p, pc))) };
      placed.push(b);
      bucket.set(keyOf(pc), [...(bucket.get(keyOf(pc)) ?? []), b]);
      grid.markPoly(poly, 2, 0.6);
    }
    features.push(made.building, ...made.inside);
    const id = `e${entrances.length}`;
    const owner = ROLE[type] && !ruins && (type !== 'farm' || farms++ < 3) ? makeNpc(rng, ROLE[type]!, f, id, npcs) : null;
    // Houses and farms are named after families who don't live elsewhere in the village.
    const families = [...npcs, ...entrances.map((e) => ({ name: ` ${e.name.split(' ')[0]}` }))];
    const first = (owner?.name ?? personName(rng)).split(' ')[0];
    const named =
      label ??
      (name ? name(first) : null) ??
      (type === 'smithy'
        ? `${first}'s Smithy`
        : type === 'shop'
          ? `${first}'s ${rng.pick(fishing ? ['Fishmonger', 'Chandlery', 'Net Loft', 'Smokehouse'] : ['General Store', 'Bakery', 'Apothecary', 'Tailor', 'Trading Post', 'Butcher', 'Cobbler'])}`
          : type === 'hall'
            ? town
              ? 'Guildhall'
              : 'Village Hall'
            : type === 'mill'
              ? river ? 'Watermill' : 'Windmill'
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
    // A vegetable garden beside or behind houses and farms, square to the house, with a low wall round it.
    if ((type === 'house' || type === 'farm') && rng.chance(city ? (wealth === 'rich' ? 0.3 : 0) : town ? 0.12 : 0.5)) {
      const gw = rng.int(3, 6);
      const gd = rng.int(3, 5);
      const where = rng.int(0, 2);
      const along = where === 2 ? 0 : (where === 0 ? 1 : -1) * (W / 2 + 0.8 + gw / 2);
      const back = where === 2 ? D / 2 + 0.8 + gd / 2 : rng.range(0, D / 2);
      const gc = { x: cc.x + u.x * along + n.x * back, y: cc.y + u.y * along + n.y * back };
      const ga = Math.atan2(u.y, u.x);
      const plot = rect(gc.x, gc.y, gw, gd, ga).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
      if (fits([plot])) {
        features.push({ t: 'field', poly: plot, a: r2(ga + (rng.chance(0.5) ? 0 : Math.PI / 2)), crop: rng.chance(0.7) ? 'green' : 'soil' });
        // A gap in the wall on the side nearest the house.
        const edge = where === 2 ? 0 : where === 0 ? 3 : 1;
        const ring4 = [0, 1, 2, 3].map((k) => plot[(edge + 1 + k) % 4]);
        const along3 = (k: number) => ({ x: r2(plot[edge].x + ((plot[(edge + 1) % 4].x - plot[edge].x) * k) / 3), y: r2(plot[edge].y + ((plot[(edge + 1) % 4].y - plot[edge].y) * k) / 3) });
        features.push({ t: 'fence', pts: [along3(2), ...ring4, along3(1)] });
        const b = { poly: plot, c: gc, r: Math.hypot(gw, gd) / 2 };
        placed.push(b);
        bucket.set(keyOf(gc), [...(bucket.get(keyOf(gc)) ?? []), b]);
        grid.markPoly(plot, 2, 0.4);
      }
    } else if (rng.chance(0.3)) gardenTrees.push({ x: cc.x + n.x * (D + 2.5) + rng.range(-1.5, 1.5), y: cc.y + n.y * (D + 2.5) + rng.range(-1.5, 1.5) });
    return true;
  };
  const spots = roads.flatMap((r) => {
    const walk = walker(r.pts);
    const out: { p: Point; dir: number; side: number; w: number }[] = [];
    for (let d = 2; d < walk.length - 2; d += 1.5) for (const side of [1, -1]) out.push({ ...walk.at(d), side, w: r.w });
    return out;
  });
  // The important buildings first, as close to the square as they fit.
  const keepDir = capital ? castleDir : rng.range(0, Math.PI * 2);
  const keepAt = capital ? castleAt : { x: c.x + Math.cos(keepDir) * R * 0.85, y: c.y + Math.sin(keepDir) * R * 0.75 };
  // Cities: quarters round the market, each with its own kind of buildings. The rich live by the
  // keep, the poor on the far side; temples on one hand, craftsmen on the other; docks by the river.
  type District = 'market' | 'rich' | 'temple' | 'slums' | 'crafts' | 'docks';
  const districtAt = (k: number) => ({ x: c.x + Math.cos(keepDir + (k * Math.PI) / 2) * R * 0.85, y: c.y + Math.sin(keepDir + (k * Math.PI) / 2) * R * 0.75 });
  const districtOf = (p: Point): District => {
    if (river && distToPolyline(p, river) < riverW / 2 + 9) return 'docks';
    if (dist(p, c) < R * 0.45) return 'market';
    const a = Math.atan2(Math.sin(Math.atan2(p.y - c.y, p.x - c.x) - keepDir), Math.cos(Math.atan2(p.y - c.y, p.x - c.x) - keepDir));
    return Math.abs(a) < Math.PI / 4 ? 'rich' : Math.abs(a) > (Math.PI * 3) / 4 ? 'slums' : a > 0 ? 'temple' : 'crafts';
  };
  const spotsFor = (type: BuildingType) => {
    if (!town) return byCentre;
    const by = (key: (p: Point) => number, keep: (p: Point) => boolean = () => true) =>
      spots.filter((s) => keep(s.p)).sort((a, b) => key(a.p) - key(b.p));
    const inside = (p: Point) => dist(p, c) < R * 1.2;
    if (forCastle) return by((p) => dist(p, castleAt), (p) => inCastle(p, 1));
    switch (type) {
      case 'keep':
        return by((p) => dist(p, keepAt), inside);
      case 'stable':
        return gates.length ? by((p) => Math.min(...gates.map((g) => dist(p, g))), inside) : byCentre;
      case 'mill':
        return river ? by((p) => distToPolyline(p, river!), (p) => dist(p, c) < R * 1.8) : by((p) => Math.abs(dist(p, c) - R * 1.7));
      case 'tower':
        return by((p) => -dist(p, c), inside);
      case 'temple':
        return city ? by((p) => dist(p, districtAt(1)), inside) : byCentre;
      case 'smithy':
        return city ? by((p) => dist(p, districtAt(-1)), inside) : byCentre;
      default:
        return byCentre;
    }
  };
  const important: BuildingType[] = city
    ? [...(capital ? [] : (['keep'] as const)), 'temple', 'temple', 'inn', 'inn', 'inn', 'hall', 'hall', 'smithy', 'smithy', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'stable', 'stable', 'mill', 'tower', 'tower']
    : town
      ? ['keep', 'temple', 'inn', 'inn', 'hall', 'smithy', 'smithy', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'stable', 'mill', 'tower']
      : hamlet
        ? [...(rng.chance(0.35) ? (['inn'] as const) : []), ...(ctx.size === 'large' ? (['smithy'] as const) : [])]
        : ['inn', 'smithy', ...(f.holy || rng.chance(0.65) ? (['temple'] as const) : []), ...(f.market || fishing ? (['shop', 'shop', 'shop'] as const) : (['shop', 'shop'] as const)), ...(ctx.size !== 'small' ? (['hall'] as const) : [])];
  const byCentre = [...spots].sort((a, b) => dist(a.p, c) - dist(b.p, c));
  const hallNames = ['Guildhall', 'Town Hall', 'Courthouse'];
  const place = (type: BuildingType, scale: number, name?: (first: string) => string) => {
    const [bw, bd] = BIG[type]!.map((v) => Math.round(v * scale * rng.range(0.92, 1.1)));
    for (const s of spotsFor(type).slice(0, town ? 2500 : 400)) if (tryAt(s, s.side, s.w, bw, bd, type, type === 'keep' || type === 'hall' ? 'rich' : 'plain', name)) return true;
    return false;
  };
  // A capital's castle: the great keep, barracks, a chapel, stables and towers inside its own wall.
  if (capital) {
    forCastle = true;
    place('keep', 1.3);
    place('hall', 1, () => 'Barracks');
    place('temple', 0.9);
    place('stable', 1, () => 'Royal Stables');
    place('tower', 1, () => 'Castle Tower');
    forCastle = false;
  }
  for (const type of important) place(type, town && type === 'temple' ? 1.35 : 1, city && type === 'hall' ? () => hallNames.shift() ?? 'Guildhall' : undefined);
  // Then houses along every road: dense in the middle, farms further out (towns: inside the
  // wall first, then outside it). Cities: terraced rows wall to wall, with an alley now and then.
  const CRAFTS = ['Carpentry', 'Pottery', 'Tannery', 'Weavery', 'Cooperage', 'Workshop', 'Glassworks', 'Dyeworks'];
  const DOCKS = ['Warehouse', 'Fish Market', 'Ropewalk', 'Customs House', 'Warehouse'];
  for (const pass of town ? ['in', 'out'] : ['all']) {
    for (const r of roads) {
      const walk = walker(r.pts);
      for (const side of [1, -1]) {
        let row = 0;
        for (let d = 1.5; d < walk.length - 2 && count < max; ) {
          const s = walk.at(d);
          const dc = dist(s.p, c);
          if ((pass === 'in' && dc >= R * 1.3) || (pass === 'out' && dc < R * 1.3)) {
            d += 2;
            continue;
          }
          const density = town ? (dc < R * 1.3 ? 0.99 : dc < R * (city ? 1.6 : 1.9) ? 0.22 : 0.05) : dc < R ? 0.97 : dc < R * 2 ? 0.97 - ((dc - R) / R) * 0.8 : f.farming ? 0.12 : 0.05;
          if (!rng.chance(f.dark ? density * 0.8 : density)) {
            d += 2;
            continue;
          }
          const farm = hamlet ? rng.chance(0.55) : dc > R * 1.4 && f.farming && rng.chance(0.45);
          let type: BuildingType = farm ? 'farm' : f.ruined && rng.chance(ruins ? 0.45 : 0.3) ? 'ruin' : 'house';
          let name: ((first: string) => string) | undefined;
          // In towns: big houses near the keep, small ones packed together on the far side.
          let rich = town && dist(s.p, keepAt) < R * 0.6;
          let poor = (town && dist(s.p, keepAt) > R * 1.5) || ruins;
          let bw = rng.int(...((farm ? [8, 10] : rich ? [8, 11] : poor ? [4, 6] : [5, 8]) as [number, number]));
          let bd = rng.int(...((farm ? [6, 7] : rich ? [6, 8] : poor ? [4, 5] : [5, 6]) as [number, number]));
          touching = false;
          if (city && dc < R * 1.3) {
            const q = districtOf(s.p);
            rich = q === 'rich';
            poor = q === 'slums';
            touching = !rich;
            type = poor && rng.chance(0.08) ? 'ruin' : 'house';
            const roll = rng();
            if (q === 'crafts' && roll < 0.2) type = 'smithy';
            else if (q === 'crafts' && roll < 0.45) {
              type = 'shop';
              const craft = rng.pick(CRAFTS);
              name = (first) => `${first}'s ${craft}`;
            } else if (q === 'docks' && roll < 0.3) {
              type = 'shop';
              const what = rng.pick(DOCKS);
              name = () => what;
            } else if ((q === 'market' || q === 'temple') && roll < 0.15) type = 'shop';
            [bw, bd] = rich ? [rng.int(8, 11), rng.int(6, 8)] : poor ? [rng.int(4, 5), rng.int(4, 5)] : type === 'shop' && q === 'docks' ? [rng.int(8, 10), rng.int(6, 7)] : type === 'smithy' ? [rng.int(6, 7), 6] : [rng.int(4, 6), rng.int(5, 7)];
          }
          const ok = tryAt(s, side, r.w, bw, bd, type, rich ? 'rich' : poor ? 'poor' : 'plain', name);
          const gap = touching ? (++row % rng.int(3, 6) === 0 ? rng.range(1.4, 2) : 0) : town && dc < R * 1.3 ? rng.range(0.2, 0.9) : rng.range(0.8, 2);
          d += ok ? bw + gap : 1;
        }
      }
    }
  }
  touching = false;

  // ---- a palisade (towns: a stone wall with towers), gates where roads and the river go through ----
  const gatesMade: Point[] = [];
  const buildWall = (steps: Point[], stone: boolean, every: number) => {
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
      features.push({ t: 'fence', pts, ...(stone ? { stone: true } : {}) });
      for (let i = 0; i < pts.length - 1; i++) walls.push([pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y]);
      if (runs.length > 1 || start >= 0) gatesMade.push(pts[0], pts[pts.length - 1]);
      if (!stone || pts.length < 7) continue;
      // Towers beside the gates and along long stretches (about every 20 squares).
      const at: number[] = [2, pts.length - 3];
      for (let k = every + 1; k < pts.length - 9; k += every) at.push(k);
      for (const k of at) tower(pts[k]);
    }
  };
  if (ring.length) buildWall(ring, town, 13);
  if (castleRing.length) buildWall(castleRing, true, 7);

  // ---- towns: the wards (cities: their quarters) ----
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
    const wards: [string, Point][] = city
      ? [
          [capital ? 'The Royal Castle' : 'Castle Ward', keepLabel ?? districtAt(0)],
          ['Market Square', { x: c.x, y: c.y - sqR * 0.55 }],
          [rng.pick(["Nobles' Quarter", 'Highgate', 'The Gilded Ward']), { x: (c.x + districtAt(0).x) / 2, y: (c.y + districtAt(0).y) / 2 }],
          ['Temple Ward', templeLabel ?? districtAt(1)],
          [rng.pick(['The Warrens', 'Rag Row', 'Mudside', 'The Shambles']), districtAt(2)],
          [rng.pick(["Craftsmen's Quarter", "Smiths' Row", "Tanners' Row"]), districtAt(3)],
        ]
      : [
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

  // ---- fields in patchworks on the outskirts, each patch lined up its own way ----
  if (f.farming || rng.chance(0.6)) {
    const blocks = (hamlet ? { small: 6, medium: 8, large: 10 } : ruins ? { small: 2, medium: 3, large: 5 } : { small: 4, medium: 7, large: 11 })[ctx.size];
    for (let b = 0; b < blocks; b++) {
      const a = rng.range(0, Math.PI * 2);
      const at = { x: c.x + Math.cos(a) * R * rng.range(town ? 1.7 : 1.1, town ? 2.4 : 1.9), y: c.y + Math.sin(a) * R * rng.range(town ? 1.7 : 1.1, town ? 2.4 : 1.9) };
      if (at.x < 8 || at.y < 8 || at.x > w - 8 || at.y > h - 8) continue;
      const o = a + Math.PI / 2 + rng.range(-0.35, 0.35);
      const ou = { x: Math.cos(o), y: Math.sin(o) };
      const ov = { x: -ou.y, y: ou.x };
      const cw = rng.int(7, 12);
      const ch = rng.int(5, 9);
      const gap = rng.range(0.8, 2);
      for (let i = -3; i <= 3; i++)
        for (let j = -2; j <= 2; j++) {
          if (rng.chance(0.12)) continue;
          const di = i * (cw + gap) + rng.range(-0.4, 0.4);
          const dj = j * (ch + gap);
          const fc = { x: at.x + ou.x * di + ov.x * dj, y: at.y + ou.y * di + ov.y * dj };
          if (dist(fc, c) < R * (town ? 1.6 : 1.05)) continue;
          const poly = rect(fc.x, fc.y, cw, ch, o + rng.range(-0.04, 0.04)).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
          const probes = [...poly, fc, ...poly.map((p, k) => ({ x: (p.x + poly[(k + 1) % 4].x) / 2, y: (p.y + poly[(k + 1) % 4].y) / 2 }))];
          if (probes.some((p) => p.x < 1 || p.y < 1 || p.x > w - 1 || p.y > h - 1)) continue;
          if (!grid.free(probes)) continue;
          const roll = rng();
          // (Abandoned fields have gone back to weeds.)
          features.push({ t: 'field', poly, a: r2(o + (rng.chance(0.5) ? 0 : Math.PI / 2)), crop: ruins ? 'green' : roll < 0.6 ? 'soil' : roll < 0.85 ? 'green' : 'gold' });
          grid.markPoly(poly, 5);
          // Hedgerows along some field edges.
          if (rng.chance(0.18)) {
            const k = rng.int(0, 3);
            const p = poly[k];
            const q = poly[(k + 1) % 4];
            const len = dist(p, q);
            const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
            const md = dist(fc, mid) || 1;
            const nx = (fc.x - mid.x) / md;
            const ny = (fc.y - mid.y) / md;
            for (let s = 0.5; s < len; s += 1) gardenTrees.push({ x: p.x + ((q.x - p.x) * s) / len - nx * 0.5, y: p.y + ((q.y - p.y) * s) / len - ny * 0.5 });
          }
        }
    }
  }

  // ---- a cave or an old mine in a corner, among rocks ----
  if (!land && (f.mining || rng.chance(0.5))) {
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

  // ---- things outside: by the buildings that use them, on the square, by the gates ----
  const yard = new Yard(w, h);
  for (const r of roads) yard.blockLine(r.pts, r.w / 2 + 0.3);
  if (river) yard.blockLine(river, riverW / 2 + 0.9);
  if (sea) yard.blockLine(sea, seaW / 2 + 0.9);
  for (const b of bridges) yard.blockLine([b.a, b.b], b.w / 2 + 0.8);
  for (const line of [ringLine, castleLine]) if (line.length) yard.blockLine(line, 2.6);
  for (const x of features) {
    if (x.t === 'field' || x.t === 'rock') yard.blockPoly(x.poly, 0.25);
    else if (x.t === 'fence') yard.blockLine(x.pts, 0.45);
    else if (x.t === 'tower') yard.blockDisc(x, x.r + 0.5);
  }
  for (const b of built) {
    for (const poly of b.made.footprint) yard.blockPoly(poly, 0.05);
    keepDoorsClear(yard, b.made);
  }
  for (const e of entrances) yard.blockDisc(e, 1.4);
  yard.blockDisc(arrive, 2.5);
  yard.blockDisc(wellAt, 1.3);
  const P = new Props(yard);
  const extraFeatures: Feature[] = [];
  if (f.market && !ruins) furnishMarket(P, prng, c, sqR, { stage, stalls: city ? prng.int(14, 20) : town ? prng.int(10, 16) : prng.int(4, 8), lanterns: town }, extraFeatures);
  else if (!hamlet) furnishYardSquare(P, prng, c, sqR, wellAt, { fire: ruins || prng.chance(0.45) });
  else furnishYardSquare(P, prng, c, sqR + 3, wellAt, { fire: prng.chance(0.3) });
  for (const b of built) furnishYard(P, prng, b, { biome, wealth: b.wealth, fishing, city, ruined: !!b.made.building.ruined }, extraFeatures);
  // Signposts where the roads leave the village.
  for (const r of roads.filter((x) => !x.lane).slice(0, 3)) {
    const way = walker(r.pts);
    for (let along = 0; along < way.length; along += 1) {
      const s0 = way.at(along);
      if (dist(s0.p, c) > (hamlet ? R + 4 : R * (town ? 1.55 : 1.2))) continue;
      const side = prng.chance(0.5) ? 1 : -1;
      const off = r.w / 2 + 0.8;
      P.put('signpost', { x: s0.p.x - Math.sin(s0.dir) * off * side, y: s0.p.y + Math.cos(s0.dir) * off * side }, 1, 1, s0.dir, 0.05);
      break;
    }
  }
  // Braziers inside the gates; a weapon rack by the guards.
  for (const g of gatesMade) {
    const to = { x: c.x - g.x, y: c.y - g.y };
    const L = Math.hypot(to.x, to.y) || 1;
    P.put('brazier', { x: g.x + (to.x / L) * 3, y: g.y + (to.y / L) * 3 }, 1, 1, 0, 0.05);
    if (prng.chance(0.35)) P.put('weapon rack', { x: g.x + (to.x / L) * 4.5, y: g.y + (to.y / L) * 4.5 }, 2, 1, Math.atan2(to.y, to.x) + Math.PI / 2, 0.1);
  }
  if (city) for (const r of roads) if (r.w >= 2) streetLamps(P, prng, r.pts.filter((p) => insideRing(p, 3)), r.w, r.lane ? 18 : 12);
  // Boats tied up by the jetties (and pulled up on the beach), crates and nets on the shore.
  for (const [a, b] of piers) {
    const L = dist(a, b);
    const ux = (b.x - a.x) / L;
    const uy = (b.y - a.y) / L;
    for (const side of [1, -1]) {
      if (!prng.chance(sea ? 0.7 : 0.45)) continue;
      const t = prng.range(L * 0.45, L * 0.8);
      const p = { x: a.x + ux * t - uy * 2.3 * side, y: a.y + uy * t + ux * 2.3 * side };
      if ((sea && inSea(p, -1.5)) || (river && distToPolyline(p, river) < riverW / 2 - 1)) P.place('boat', p, 2, 4, Math.atan2(uy, ux) + Math.PI / 2 + prng.range(-0.15, 0.15));
    }
    P.put(prng.pick(['crate', 'barrel', 'nets']), { x: a.x - ux * 1.8 + uy * 1.8, y: a.y - uy * 1.8 - ux * 1.8 }, 1, 1, Math.atan2(uy, ux), 0.05);
  }
  if (sea)
    for (let k = 0, boats = 0; k < 30 && boats < 3; k++) {
      const p = fromSea(coastAt + prng.range(2, 3.5), alongLen * prng.range(0.1, 0.9));
      if (P.put('boat', p, 2, 4, seaSide < 2 ? prng.range(-0.4, 0.4) : Math.PI / 2 + prng.range(-0.4, 0.4), 0.2)) boats++;
    }
  // An abandoned village: fallen beams and stones round the ruins.
  if (ruins)
    for (const b of built) {
      if (!b.made.building.ruined) continue;
      for (let k = prng.int(1, 3); k > 0; k--) {
        const p = { x: b.c.x + b.u.x * prng.range(-b.W, b.W) * 0.6 + b.n.x * prng.range(-b.D, b.D) * 0.7, y: b.c.y + b.u.y * prng.range(-b.W, b.W) * 0.6 + b.n.y * prng.range(-b.D, b.D) * 0.7 };
        if (yard.isFree(p)) extraFeatures.push({ t: 'debris', x: r2(p.x), y: r2(p.y), r: r2(prng.range(0.6, 1.2)) });
      }
    }
  for (const x of P.out) if (x.t === 'furniture') grid.markPoly(rect(x.x, x.y, x.w, x.h, x.a), 7);
  features.push(...extraFeatures, ...P.out);

  // ---- trees: woods towards the edges, a few on their own, and in gardens ----
  const trees: Feature[] = [];
  const tryTree = (p: Point, r: number) => {
    if (!grid.free([p, { x: p.x + r * 0.6, y: p.y }, { x: p.x - r * 0.6, y: p.y }, { x: p.x, y: p.y + r * 0.6 }, { x: p.x, y: p.y - r * 0.6 }])) return;
    trees.push({ t: 'tree', x: r2(p.x), y: r2(p.y), r: r2(r) });
  };
  for (const g of gardenTrees) tryTree(g, rng.range(0.9, 1.4));
  // Abandoned villages are overgrown: saplings in the ruins and the yards.
  if (ruins)
    for (const b of built) {
      if (!b.made.building.ruined || !prng.chance(0.6)) continue;
      const p = { x: b.c.x + b.u.x * prng.range(-0.3, 0.3) * b.W + b.n.x * prng.range(-0.3, 0.3) * b.D, y: b.c.y + b.u.y * prng.range(-0.3, 0.3) * b.W + b.n.y * prng.range(-0.3, 0.3) * b.D };
      trees.push({ t: 'tree', x: r2(p.x), y: r2(p.y), r: r2(prng.range(0.9, 1.4)) });
    }
  const woods = ruins ? 0.47 : f.ruined ? 0.5 : 0.56;
  const step = land ? 4.2 : 2.5;
  for (let y = step * 0.6; y < h - 1; y += step)
    for (let x = step * 0.6; x < w - 1; x += step) {
      const p = { x: x + rng.range(-step * 0.4, step * 0.4), y: y + rng.range(-step * 0.4, step * 0.4) };
      const edge = Math.min(p.x, p.y, w - p.x, h - p.y);
      const dc = dist(p, c);
      // (no woods inside a city's walls: only the odd tree in a garden)
      if (city && insideRing(p, -2)) continue;
      const forest = noise(p.x, p.y, land ? 60 : 34) + (!land && edge < 14 ? (14 - edge) / 45 : 0) - (dc < R * (ruins ? 0.8 : 1.3) ? 0.25 : 0);
      if (forest > woods) tryTree(p, land ? rng.range(1.9, 2.9) : rng.range(1.3, 2.1));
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
  const extra = ruins ? rng.int(0, 1) : f.dark ? rng.int(1, 2) : city ? rng.int(4, 6) : rng.int(2, 4);
  const roles = ruins
    ? ['scavenger', 'hermit', 'lost traveller', 'grave robber']
    : [
        'guard',
        'farmhand',
        'hunter',
        'child who knows everything',
        'old storyteller',
        'traveller passing through',
        ...(river || fishing ? ['fisher', 'ferry keeper'] : []),
        ...(fishing ? ['net mender', 'boatwright', 'old sailor'] : []),
        ...(f.mining ? ['miner'] : []),
        ...(city ? ['watch sergeant', 'beggar', 'noble', 'pickpocket', 'street vendor', 'town crier'] : []),
      ];
  for (let i = 0; i < extra; i++) npcs.push(makeNpc(rng, rng.pick(roles), f, undefined, npcs));
  // Something has moved into an abandoned village (as strong as the party can take).
  const text = `${ctx.description} ${ctx.mood}`.toLowerCase();
  const encounters = ruins
    ? outdoorEncounters(
        prng,
        OUTDOOR_MONSTERS[/haunt|ghost|undead|curse|plague|grave/.test(text) || ctx.mood === 'haunted' ? 'undead' : /goblin|orc/.test(text) ? 'goblins' : /bandit|thie|outlaw/.test(text) ? 'bandits' : prng.chance(0.5) ? 'beasts' : 'bandits'],
        ctx.level,
        prng.int(2, 3),
        built.filter((b) => b.made.building.ruined).map((b) => b.made.door.outside),
      )
    : [];

  features.push({ t: 'label', x: w / 2, y: 4, text: villageName });
  return {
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
    ...(encounters.length ? { encounters } : {}),
  };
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

/** Points along a polyline at most `step` apart. */
function densify(pts: Point[], step: number): Point[] {
  const out: Point[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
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
// Outlines of open cells (caves and dungeons)
// ---------------------------------------------------------------------------

const loopsToPath = (loops: Point[][]) => loops.map((l) => `M${l.map((p) => `${r2(p.x)},${r2(p.y)}`).join('L')}Z`).join('');

function pickEncounters(rng: Rng, table: [string, number][], level: number, groups: number, spots: Point[]): NonNullable<Place['encounters']> {
  const suitable = table.filter(([, cr]) => cr <= Math.max(0.25, level / 2) && cr >= level / 8);
  const out: NonNullable<Place['encounters']> = [];
  for (let g = 0; g < groups && spots.length; g++) {
    const [monster, cr] = rng.pick(suitable.length ? suitable : table.slice(0, 2));
    const spot = spots.splice(rng.int(0, spots.length - 1), 1)[0];
    out.push({ monster, count: Math.max(1, Math.min(6, Math.round(level / Math.max(cr, 0.25) / 3))), x: spot.x, y: spot.y });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Caves
// ---------------------------------------------------------------------------

const CAVE_MONSTERS: { mood: string; list: [string, number][] }[] = [
  { mood: 'default', list: [['goblin-warrior', 0.25], ['giant-rat', 0.125], ['wolf', 0.25], ['giant-spider', 1], ['swarm-of-bats', 0.25], ['bugbear-warrior', 1], ['ogre', 2], ['owlbear', 3], ['troll', 5]] },
  { mood: 'haunted', list: [['skeleton', 0.25], ['zombie', 0.25], ['ghoul', 1], ['specter', 1], ['wight', 3], ['ghost', 4]] },
  { mood: 'cult', list: [['cultist', 0.125], ['priest', 2], ['animated-armor', 1]] },
];

export function generateCave(seed: number, name: string, ctx: PlaceContext): GeneratedPlace {
  const rng = makeRng(seed);
  const f = readContext(ctx, rng);
  // One cell is one square of the grid.
  const W = ctx.size === 'small' ? 40 : ctx.size === 'large' ? 70 : 54;
  const H = Math.round(W * 0.68);
  let grid = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => x === 0 || y === 0 || x === W - 1 || y === H - 1 || rng() < 0.46));
  // Cellular automaton: smooth the noise into caverns.
  for (let it = 0; it < 5; it++) {
    grid = grid.map((row, y) =>
      row.map((_, x) => {
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) return true;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && grid[y + dy][x + dx]) n++;
        return n >= 5 || (n <= 1 && it < 2);
      }),
    );
  }
  // Floor only where two squares by two fit: every passage is at least two squares wide, so
  // after rounding the rock off it still lets a creature through.
  const rock = (x: number, y: number) => grid[y]?.[x] ?? true;
  const roomy = (x: number, y: number) => !rock(x, y) && !rock(x + 1, y) && !rock(x, y + 1) && !rock(x + 1, y + 1);
  grid = grid.map((row, y) => row.map((_, x) => !(roomy(x, y) || roomy(x - 1, y) || roomy(x, y - 1) || roomy(x - 1, y - 1))));
  // Keep only the biggest open area.
  const region = new Int32Array(W * H).fill(-1);
  let best = { id: -1, size: 0 };
  let id = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (grid[y][x] || region[y * W + x] >= 0) continue;
      let size = 0;
      const stack = [[x, y]];
      region[y * W + x] = id;
      while (stack.length) {
        const [cx, cy] = stack.pop()!;
        size++;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (grid[ny]?.[nx] === false && region[ny * W + nx] < 0) {
            region[ny * W + nx] = id;
            stack.push([nx, ny]);
          }
        }
      }
      if (size > best.size) best = { id, size };
      id++;
    }
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && region[y * W + x] === best.id && !grid[y][x];

  // The entrance: a tunnel two squares wide from the left edge to the nearest open square.
  const my = Math.floor(H / 2);
  let ex = 1;
  while (ex < W - 1 && !open(ex, my) && !open(ex, my + 1)) ex++;
  for (let x = 0; x <= ex; x++) {
    for (const yy of [my, my + 1]) {
      grid[yy][x] = false;
      region[yy * W + x] = best.id;
    }
  }

  // Trace the outline of the open area, then round off the square corners so it reads as
  // natural rock. The same outline is drawn and used as the walls.
  const loops = traceOutlines(W, H, open).map((l) => simplify(cutCorners(cutCorners(cutCorners(l, 0.5), 0.25), 0.12), 0.05));
  const walls: Wall[] = [];
  for (const l of loops) {
    for (let i = 0; i < l.length; i++) {
      const a = l[i];
      const b = l[(i + 1) % l.length];
      // Leave the tunnel mouth at the map's left edge open.
      if (a.x < 0.01 && b.x < 0.01 && a.y >= my - 0.01 && b.y >= my - 0.01 && a.y <= my + 2.01 && b.y <= my + 2.01) continue;
      walls.push([r2(a.x), r2(a.y), r2(b.x), r2(b.y)]);
    }
  }
  const features: Feature[] = [{ t: 'cells', d: loopsToPath(loops), material: 'cave' }];
  // Roomy spots: open squares with open squares all round them.
  const cells: Point[] = [];
  for (let y = 2; y < H - 2; y++)
    for (let x = 2; x < W - 2; x++) {
      let ok = true;
      for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1 && ok; dx++) ok = open(x + dx, y + dy);
      if (ok) cells.push({ x: x + 0.5, y: y + 0.5 });
    }
  const entry = { x: 0.5, y: my + 0.5 };
  const far = cells.reduce((a, b) => (dist(b, entry) > dist(a, entry) ? b : a), cells[0] ?? entry);
  const used = new Set<string>([`${far.x},${far.y}`]);
  const pick = () => (cells.length ? cells[rng.int(0, cells.length - 1)] : entry);
  // Stalagmites (one square each; they block movement), rubble, and pools of water.
  for (let i = 0; i < Math.round(cells.length / 70); i++) {
    const c = pick();
    if (dist(c, entry) < 4 || used.has(`${c.x},${c.y}`)) continue;
    used.add(`${c.x},${c.y}`);
    const poly = rockOn(rng, c, 1, 6);
    features.push({ t: 'rock', poly });
    walls.push(...edges(poly));
  }
  for (let i = 0; i < Math.round(cells.length / 45); i++) {
    const c = pick();
    features.push({ t: 'debris', x: c.x, y: c.y, r: r2(rng.range(0.25, 0.5)) });
  }
  for (let i = 0; i < rng.int(1, 4); i++) {
    const c = pick();
    if (dist(c, entry) < 5) continue;
    features.push({ t: 'puddle', poly: blob(rng, c, rng.range(0.9, 2), 10).map((p) => ({ x: r2(p.x), y: r2(p.y) })), kind: 'water' });
  }

  // Encounters suited to the party's level and the mood.
  const table = CAVE_MONSTERS.find((m) => (f.dark && m.mood === 'haunted') || (f.holy && m.mood === 'cult'))?.list ?? CAVE_MONSTERS[0].list;
  const groups = ctx.size === 'small' ? 1 : ctx.size === 'large' ? 3 : 2;
  const encounters = pickEncounters(rng, table, ctx.level, groups, cells.filter((c) => dist(c, entry) > W / 3 && !used.has(`${c.x},${c.y}`)));

  return {
    name,
    kind: 'cave',
    seed,
    size: { w: W, h: H },
    ground: 'paper',
    features,
    walls,
    entrances: [
      { id: 'exit', name: 'Way out', kind: 'exit', x: entry.x, y: entry.y, targetId: null },
      { id: 'deeper', name: 'Tunnel deeper', kind: 'deeper', x: far.x, y: far.y, targetId: null },
    ],
    npcs: [],
    start: { x: 2.5, y: my + 0.5 },
    context: ctx,
    encounters,
  };
}

// ---------------------------------------------------------------------------
// Dungeons: cellars, crypts and deeper halls (rooms and corridors)
// ---------------------------------------------------------------------------

export type DungeonTheme = 'cellar' | 'crypt' | 'dungeon';

const DUNGEON_MONSTERS: Record<DungeonTheme, [string, number][]> = {
  cellar: [['rat', 0], ['giant-rat', 0.125], ['swarm-of-rats', 0.25], ['giant-spider', 1], ['ghoul', 1]],
  crypt: [['skeleton', 0.25], ['zombie', 0.25], ['ghoul', 1], ['shadow', 0.5], ['specter', 1], ['ghast', 2], ['mummy', 3], ['wight', 3]],
  dungeon: [['kobold-warrior', 0.125], ['goblin-warrior', 0.25], ['bandit', 0.125], ['hobgoblin-warrior', 0.5], ['gnoll-warrior', 0.5], ['bugbear-warrior', 1], ['gargoyle', 2], ['minotaur-of-baphomet', 3], ['cultist', 0.125]],
};

export function generateDungeon(seed: number, name: string, ctx: PlaceContext, theme: DungeonTheme = 'dungeon'): GeneratedPlace {
  const rng = makeRng(seed);
  // Everything in whole squares: rooms, corridors one or two squares wide, round rooms as
  // stepped circles.
  type Box = { x: number; y: number; w: number; h: number; round?: boolean };
  type Corridor = Box & { horizontal: boolean };
  const target = theme === 'cellar' ? rng.int(3, 5) : ctx.size === 'small' ? 5 : ctx.size === 'large' ? 12 : 8;
  const rooms: Box[] = [{ x: 0, y: 0, w: rng.int(6, 8), h: rng.int(6, 8) }];
  const corridors: Corridor[] = [];
  const overlaps = (a: Box, b: Box, m: number) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;
  /** Where along a side of `len` squares a corridor `cw` wide meets it: at least a square from the corners (round rooms: the middle). */
  const offset = (len: number, cw: number, round?: boolean) => (round || len - cw - 1 < 1 ? Math.floor((len - cw) / 2) : rng.int(1, len - cw - 1));
  for (let tries = 0; tries < 500 && rooms.length < target; tries++) {
    const fromIndex = rng.int(0, rooms.length - 1);
    const from = rooms[fromIndex];
    const side = rng.int(0, 3);
    const len = rng.int(2, 6);
    const round = rng.chance(0.3);
    const cw = round || from.round || rng.chance(0.6) ? 2 : 1;
    const rw = round ? rng.pick([6, 8]) : rng.int(4, 9);
    const rh = round ? rw : rng.int(4, 9);
    const horizontal = side < 2;
    const at = horizontal ? from.y + offset(from.h, cw, from.round) : from.x + offset(from.w, cw, from.round);
    const back = horizontal ? offset(rh, cw, round) : offset(rw, cw, round);
    let corr: Box;
    let room: Box;
    if (side === 0) {
      corr = { x: from.x + from.w, y: at, w: len, h: cw };
      room = { x: corr.x + len, y: at - back, w: rw, h: rh };
    } else if (side === 1) {
      corr = { x: from.x - len, y: at, w: len, h: cw };
      room = { x: corr.x - rw, y: at - back, w: rw, h: rh };
    } else if (side === 2) {
      corr = { x: at, y: from.y + from.h, w: cw, h: len };
      room = { x: at - back, y: corr.y + len, w: rw, h: rh };
    } else {
      corr = { x: at, y: from.y - len, w: cw, h: len };
      room = { x: at - back, y: corr.y - rh, w: rw, h: rh };
    }
    if (round) room.round = true;
    if (rooms.some((r) => overlaps(r, room, 1))) continue;
    if (rooms.some((r, i) => i !== fromIndex && overlaps(r, corr, 0.5))) continue;
    if (corridors.some((c) => overlaps(c, corr, 0.5) || overlaps(c, room, 0.5))) continue;
    rooms.push(room);
    corridors.push({ ...corr, horizontal });
  }
  // Move everything so the map starts at (3, 3).
  const all: Box[] = [...rooms, ...corridors];
  const minX = Math.min(...all.map((b) => b.x)) - 3;
  const minY = Math.min(...all.map((b) => b.y)) - 3;
  for (const b of all) {
    b.x -= minX;
    b.y -= minY;
  }
  const W = Math.max(...all.map((b) => b.x + b.w)) + 3;
  const H = Math.max(...all.map((b) => b.y + b.h)) + 3;

  // Which squares are floor, then the outline round them (on grid lines).
  const inRoom = (b: Box, x: number, y: number) =>
    b.round ? Math.hypot(x + 0.5 - (b.x + b.w / 2), y + 0.5 - (b.y + b.h / 2)) < b.w / 2 : x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
  const floor = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (all.some((b) => inRoom(b, x, y))) floor[y * W + x] = 1;
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && floor[y * W + x] === 1;
  const loops = traceOutlines(W, H, open);
  const walls: Wall[] = [];
  for (const l of loops) for (let i = 0; i < l.length; i++) walls.push([l[i].x, l[i].y, l[(i + 1) % l.length].x, l[(i + 1) % l.length].y]);
  const features: Feature[] = [{ t: 'cells', d: loopsToPath(loops), material: theme === 'cellar' ? 'stone' : 'flag' }];

  // Squares kept free: in the mouths of corridors (and later stairs, pillars, furniture).
  const taken = new Set<string>();
  const take = (x: number, y: number) => taken.add(`${x},${y}`);
  const free = (x: number, y: number) => open(x, y) && !taken.has(`${x},${y}`);
  const mouths = (c: Corridor, end: 'from' | 'to') => {
    const out: [number, number][] = [];
    for (let k = 0; k < (c.horizontal ? c.h : c.w); k++) {
      if (c.horizontal) out.push([end === 'from' ? c.x - 1 : c.x + c.w, c.y + k]);
      else out.push([c.x + k, end === 'from' ? c.y - 1 : c.y + c.h]);
    }
    return out;
  };
  for (const c of corridors) for (const end of ['from', 'to'] as const) for (const [x, y] of mouths(c, end)) take(x, y);

  // Doors where corridors meet rooms, as wide as the corridor (two squares: double doors).
  for (const c of corridors) {
    if (!rng.chance(0.55)) continue;
    const atStart = rng.chance(0.5);
    const d = c.horizontal ? { x: atStart ? c.x : c.x + c.w, y: c.y + c.h / 2, a: Math.PI / 2, w: c.h } : { x: c.x + c.w / 2, y: atStart ? c.y : c.y + c.h, a: 0, w: c.w };
    features.push({ t: 'door', ...d, ...(rng.chance(0.3) ? { open: true } : {}) });
  }

  // Stairs: two squares by two against a wall, as near the middle of the side as they fit.
  const stairsIn = (r: Box, sides: number[]) => {
    for (const side of sides) {
      const along = side < 2 ? r.w : r.h;
      const ks = Array.from({ length: Math.max(0, along - 1) }, (_, k) => k).sort((a, b) => Math.abs(a + 1 - along / 2) - Math.abs(b + 1 - along / 2));
      for (const k of ks) {
        // The squares nearest the side (round rooms: the first row that's all floor).
        for (let inset = 0; inset < 3; inset++) {
          const X = side < 2 ? r.x + k : side === 2 ? r.x + inset : r.x + r.w - 2 - inset;
          const Y = side < 2 ? (side === 0 ? r.y + inset : r.y + r.h - 2 - inset) : r.y + k;
          const sq: [number, number][] = [[X, Y], [X + 1, Y], [X, Y + 1], [X + 1, Y + 1]];
          if (!sq.every(([x, y]) => free(x, y))) continue;
          // Keep a square free in front, towards the middle of the room.
          const front: [number, number][] = side === 0 ? [[X, Y + 2], [X + 1, Y + 2]] : side === 1 ? [[X, Y - 1], [X + 1, Y - 1]] : side === 2 ? [[X + 2, Y], [X + 2, Y + 1]] : [[X - 1, Y], [X - 1, Y + 1]];
          if (!front.every(([x, y]) => free(x, y))) continue;
          for (const [x, y] of [...sq, ...front]) take(x, y);
          return { x: X + 1, y: Y + 1, a: [-Math.PI / 2, Math.PI / 2, Math.PI, 0][side], foot: { x: front[0][0] + 0.5, y: front[0][1] + 0.5 } };
        }
      }
    }
    return null;
  };
  // Up (the way out) in the first room; down in the furthest one.
  const first = rooms[0];
  const centres = rooms.map((r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 }));
  const up = stairsIn(first, [0, 1, 2, 3]) ?? { x: first.x + 1, y: first.y + 1, a: -Math.PI / 2, foot: { x: first.x + 0.5, y: first.y + 2.5 } };
  features.push({ t: 'stairs', x: up.x, y: up.y, w: 2, h: 2, a: up.a });
  const lastIndex = rooms.reduce((bi, _, i) => (dist(centres[i], centres[0]) > dist(centres[bi], centres[0]) ? i : bi), 0);
  const down = lastIndex > 0 && theme !== 'cellar' ? stairsIn(rooms[lastIndex], [1, 0, 3, 2]) : null;
  if (down) features.push({ t: 'stairs', x: down.x, y: down.y, w: 2, h: 2, a: down.a });

  // Decoration per room.
  const spots: Point[] = [];
  const pillar = (x: number, y: number) => {
    if (!free(x, y)) return;
    take(x, y);
    features.push({ t: 'column', x: x + 0.5, y: y + 0.5, r: 0.4 });
    walls.push([x, y, x + 1, y], [x + 1, y, x + 1, y + 1], [x + 1, y + 1, x, y + 1], [x, y + 1, x, y]);
  };
  rooms.forEach((r, i) => {
    const c = centres[i];
    if (i > 0) spots.push(onSquare(c));
    if (r.round && r.w >= 8 && rng.chance(0.6)) {
      // A ring of pillars.
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
        pillar(Math.floor(c.x + Math.cos(a) * (r.w / 2 - 1.6)), Math.floor(c.y + Math.sin(a) * (r.w / 2 - 1.6)));
      }
    } else if (r.round && rng.chance(0.5)) {
      // A statue or a well in the middle, two squares by two.
      const sq: [number, number][] = [[c.x - 1, c.y - 1], [c.x, c.y - 1], [c.x - 1, c.y], [c.x, c.y]];
      if (sq.every(([x, y]) => free(x, y))) {
        for (const [x, y] of sq) take(x, y);
        features.push({ t: 'column', x: c.x, y: c.y, r: 1, round: true });
        walls.push(...edges(rect(c.x, c.y, 2, 2, 0)));
      }
    } else if (!r.round && r.w >= 7 && r.h >= 7 && rng.chance(0.4)) {
      for (const x of [r.x + 2, r.x + r.w - 3]) for (const y of [r.y + 2, r.y + r.h - 3]) pillar(x, y);
    }
    if (!r.round) {
      const stuff: [string, number, number][] =
        theme === 'crypt'
          ? [['sarcophagus', 1, 2], ['sarcophagus', 1, 2], ['urn', 1, 1]]
          : theme === 'cellar'
            ? [['barrel', 1, 1], ['barrel', 1, 1], ['crate', 1, 1], ['rack', 1, 2], ['sack', 1, 1]]
            : [['crate', 1, 1], ['chest', 1, 1], ['table', 2, 1], ['bones', 1, 1]];
      for (const [kind, fw, fh] of stuff) {
        if (!rng.chance(0.6) || fh + 2 > r.h) continue;
        // Against the left or the right wall.
        const left = rng.chance(0.5);
        const X = left ? r.x : r.x + r.w - fw;
        const Y = rng.int(r.y + 1, r.y + r.h - fh - 1);
        const sq: [number, number][] = [];
        for (let y = Y; y < Y + fh; y++) for (let x = X; x < X + fw; x++) sq.push([x, y]);
        if (!sq.every(([x, y]) => free(x, y))) continue;
        for (const [x, y] of sq) take(x, y);
        features.push({ t: 'furniture', kind, x: X + fw / 2, y: Y + fh / 2, w: fw, h: fh, a: 0 });
      }
    }
    if (rng.chance(0.4)) {
      // A puddle (or mud, or blood) seeping from a wall.
      const edge = { x: r.x + (rng.chance(0.5) ? 1 : r.w - 1), y: rng.range(r.y + 1, r.y + r.h - 1) };
      features.push({ t: 'puddle', poly: blob(rng, edge, rng.range(0.8, 1.6), 10).map((p) => ({ x: r2(p.x), y: r2(p.y) })), kind: theme === 'crypt' && rng.chance(0.25) ? 'blood' : rng.chance(0.7) ? 'water' : 'mud' });
    }
    for (let k = 0; k < rng.int(0, 3); k++) features.push({ t: 'debris', x: rng.int(r.x + 1, r.x + r.w - 2) + 0.5, y: rng.int(r.y + 1, r.y + r.h - 2) + 0.5, r: r2(rng.range(0.2, 0.45)) });
    features.push({ t: 'label', x: c.x, y: c.y, text: String(i + 1) });
  });

  const exitAt = onSquare({ x: up.x - 0.5, y: up.y - 0.5 });
  const encounters = pickEncounters(rng, DUNGEON_MONSTERS[theme], ctx.level, Math.min(rooms.length - 1, theme === 'cellar' ? 1 : ctx.size === 'small' ? 2 : ctx.size === 'large' ? 4 : 3), spots.filter((s) => !taken.has(`${s.x - 0.5},${s.y - 0.5}`)));
  const entrances: Entrance[] = [{ id: 'exit', name: 'Stairs up', kind: 'exit', x: exitAt.x, y: exitAt.y, targetId: null }];
  if (down) entrances.push({ id: 'deeper', name: 'Stairs down', kind: 'deeper', ...onSquare({ x: down.x - 0.5, y: down.y - 0.5 }), targetId: null });
  return {
    name,
    kind: 'dungeon',
    seed,
    size: { w: W, h: H },
    ground: 'paper',
    features,
    walls,
    entrances,
    npcs: [],
    start: up.foot,
    context: ctx,
    encounters,
  };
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
  if (kind === 'land') return generateLand(seed, ctx, name);
  if (kind === 'camp') return generateCamp(seed, ctx, name);
  if (kind === 'castle') return generateCastle(seed, ctx, name);
  if (kind === 'fort') return generateFort(seed, ctx, name);
  if (kind === 'village' || kind === 'town' || kind === 'hamlet' || kind === 'fishing' || kind === 'ruins' || kind === 'city' || kind === 'capital') return generateVillage(seed, ctx, name, undefined, kind);
  if (kind === 'building') return generateBuilding(seed, building, name || (building === 'inn' ? innName(rng) : `The ${building}`), ctx);
  if (kind === 'cave') return generateCave(seed, name || rng.pick(['The Hollow Deep', 'Whispering Caves', 'The Old Mine', 'Darkwater Grotto', 'Goblin Warren', 'The Sunken Halls']), ctx);
  if (kind === 'dungeon') {
    const theme: DungeonTheme = /crypt|tomb|grave|undead|haunted/.test(`${ctx.description} ${ctx.mood}`.toLowerCase()) ? 'crypt' : 'dungeon';
    return generateDungeon(seed, name || rng.pick(theme === 'crypt' ? ['The Forgotten Crypt', 'Tomb of the Last King', 'The Bone Vaults'] : ['The Sunken Keep', 'Halls of the Iron Gate', 'The Lost Undercroft', 'The Black Cellars']), ctx, theme);
  }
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
  const underHouse = (parent.kind === 'village' || parent.kind === 'land') && /cellar|crypt/i.test(entrance.name);
  if (entrance.kind === 'deeper' && (parent.kind === 'building' || parent.kind === 'dungeon' || underHouse)) {
    const crypt = /crypt/i.test(entrance.name) || (!underHouse && parent.features.some((f) => f.t === 'floor' && f.room === 'nave'));
    const theme: DungeonTheme = parent.kind === 'dungeon' ? 'dungeon' : crypt ? 'crypt' : 'cellar';
    const name = underHouse ? entrance.name : parent.kind === 'dungeon' ? `${parent.name}: lower level` : `${parent.name}: ${theme}`;
    return generateDungeon(seed, name, { ...context, size: theme === 'cellar' ? 'small' : context.size }, theme);
  }
  const name = entrance.kind === 'deeper' ? `${parent.name}: lower level` : entrance.name;
  return generateCave(seed, name, context);
}

/** One more villager, for the DM's "add a person" button. */
export function randomNpc(seed: number, role: string, ctx: PlaceContext, others: { name: string }[] = []): Npc {
  const rng = makeRng(seed);
  return makeNpc(rng, role, readContext(ctx, rng), undefined, others);
}

export const NPC_ROLES = ['villager', 'guard', 'farmer', 'merchant', 'priest', 'hunter', 'traveller', 'child', 'old storyteller', 'thief', 'noble', 'healer', 'bard', 'miner', 'fisher'];
