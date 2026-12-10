// Procedural generators: villages, building interiors, dungeons and caves.
// Everything comes from a seed (same seed + same context = same place), in map
// units (1 = 5 ft = one square of the grid). Things are the grid's size (rooms, furniture,
// doors and corridors in whole squares) but laid out freely: buildings stand at natural
// angles along winding roads, fields, gardens, trees and walls follow the land. Entrances
// and arrival spots are square centres, and every way in can be walked square by square.
// The generators only make the data; how it looks is up to the map renderer (client/src/map/).

import { dist, type Point } from './geometry.ts';
import { LOOK, PERSONALITY, SECRET, innName, makeNoise, makeRng, personName, placeName, type Rng } from './random.ts';
import type { BuildingType, Entrance, Feature, Npc, Place, PlaceContext, Roof, GenerateKind } from './places.ts';
import { blob, cutCorners, distToSegment, onSquare, pointInPoly, r2, rect, rockOn, simplify, traceOutlines } from './shapes.ts';
import { buildingFrame, hasUpstairs, makeBuilding, pickShape, shiftFeature, type MadeBuilding, type Shape } from './buildings.ts';
import { generateLand } from './land.ts';
import { generateUnderground, pickUnderground, undergroundFromText } from './dungeons.ts';
import type { UndergroundKind } from './underground.ts';
import { NATURE, pickTree, villagePatches } from './biome-land.ts';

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

/** For a village in open land: the directions its roads leave in, and the land's noise (local coordinates). */
export interface VillageInLand {
  roads: number[];
  noise: (x: number, y: number, scale?: number) => number;
}

export function generateVillage(seed: number, ctx: PlaceContext, name?: string, land?: VillageInLand, town = false): GeneratedPlace {
  const rng = makeRng(seed);
  const f = readContext(ctx, rng);
  // Towns: a stone wall, a market, a keep; streets packed with houses.
  if (town) {
    f.walled = true;
    f.market = true;
  }
  // In open land the roads go on to other places; rivers and caves are the land's.
  if (land) f.river = false;
  const noise = land?.noise ?? makeNoise(seed);
  const { w, h, R, max } = (town ? TOWN : VILLAGE)[ctx.size];
  const villageName = name || placeName(rng);
  const c = land ? { x: w / 2, y: h / 2 } : { x: w * rng.range(0.42, 0.58), y: h * rng.range(0.42, 0.58) };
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
  const mainA = ways.length ? ways[0] + Math.PI : rng.range(-0.4, 0.4);
  const mainB = ways.length > 1 ? ways[1] : mainA + Math.PI;
  // A road that leads nowhere else stops before the edge of the village.
  const mainEnd = ways.length === 1 ? clampIn({ x: c.x + Math.cos(mainB) * R * 2, y: c.y + Math.sin(mainB) * R * 2 }, 4) : toEdge(c, mainB, w, h);
  const mainPts = [...wobblyPath(rng, ways.length ? toEdge(c, ways[0], w, h) : toEdge(c, mainA + Math.PI, w, h), c, 5, 9), ...wobblyPath(rng, c, ways.length ? mainEnd : toEdge(c, mainA, w, h), 5, 9).slice(1)];
  roads.push({ pts: chaikin(mainPts, 3), w: 3 });
  const usedAngles = ways.length ? [...ways] : [mainA, mainA + Math.PI];
  if (ways.length === 1) usedAngles.push(mainB);
  for (const a of ways.slice(2)) roads.push({ pts: chaikin(wobblyPath(rng, c, toEdge(c, a, w, h), 4, 8), 3), w: 3 });
  const branches = land ? rng.int(0, 1) : town ? rng.int(3, 5) : ctx.size === 'small' ? rng.int(1, 2) : ctx.size === 'medium' ? rng.int(2, 3) : rng.int(3, 4);
  for (let i = 0; i < branches; i++) {
    let a = rng.range(0, Math.PI * 2);
    for (let tries = 0; tries < 30 && !usedAngles.every((u) => angleDiff(a, u) > 0.75); tries++) a = rng.range(0, Math.PI * 2);
    usedAngles.push(a);
    const end = !land && rng.chance(0.7) ? toEdge(c, a, w, h) : clampIn({ x: c.x + Math.cos(a) * R * rng.range(1.8, 2.6), y: c.y + Math.sin(a) * R * rng.range(1.8, 2.6) }, 4);
    roads.push({ pts: chaikin(wobblyPath(rng, c, end, 4, 8), 3), w: 2 });
  }
  const laneTarget = (town ? { small: 14, medium: 22, large: 32 } : { small: 4, medium: 8, large: 13 })[ctx.size];
  for (let tries = 0, lanes = 0; lanes < laneTarget && tries < 80; tries++) {
    const r = rng.pick(roads);
    const walk = walker(r.pts);
    const s = walk.at(rng.range(0, walk.length));
    const dc = dist(s.p, c);
    if (dc > R * 1.4 || dc < R * 0.35) continue;
    const a = s.dir + (rng.chance(0.5) ? 1 : -1) * (Math.PI / 2 + rng.range(-0.45, 0.45));
    const len = rng.range(R * 0.6, R * 1.3);
    const end = clampIn({ x: s.p.x + Math.cos(a) * len, y: s.p.y + Math.sin(a) * len }, 3);
    roads.push({ pts: chaikin(wobblyPath(rng, s.p, end, 2.5, 5), 3), w: town ? 1 : 2, lane: true });
    lanes++;
  }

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
  for (const r of roads) features.push({ t: 'road', pts: r.pts.map((p) => ({ x: r2(p.x), y: r2(p.y) })), w: r.w });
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

  // ---- the square, with a well (and market stalls) ----
  const sqR = Math.max(5, R * 0.3);
  const square: Point[] = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    const rad = sqR * rng.range(0.85, 1.1);
    return { x: c.x + Math.cos(a) * rad, y: c.y + Math.sin(a) * rad * 0.85 };
  });
  features.push({ t: 'square', poly: square });
  grid.markPoly(square, 4, 0.5);
  // The well: about a square and a half across.
  const wellAt = { x: r2(c.x + rng.range(-1.5, 1.5)), y: r2(c.y + rng.range(-1.5, 1.5)) };
  features.push({ t: 'well', x: wellAt.x, y: wellAt.y });
  walls.push(...edges(Array.from({ length: 8 }, (_, k) => ({ x: r2(wellAt.x + Math.cos(((k + 0.5) / 8) * Math.PI * 2) * 0.75), y: r2(wellAt.y + Math.sin(((k + 0.5) / 8) * Math.PI * 2) * 0.75) }))));
  if (f.market) {
    // Stalls two squares by two, turned to face round the square.
    const colors = ['#b5523b', '#3f6fa0', '#c9a23a', '#5d8a4e', '#8b4f8f'];
    const stalls: Point[] = [];
    for (let i = 0; i < (town ? rng.int(10, 16) : rng.int(4, 8)); i++) {
      const a = rng.range(0, Math.PI * 2);
      const at = { x: r2(c.x + Math.cos(a) * sqR * 0.6), y: r2(c.y + Math.sin(a) * sqR * 0.5) };
      const color = rng.pick(colors);
      if (dist(at, wellAt) < 3) continue;
      if (stalls.some((s) => dist(s, at) < 2.9)) continue;
      stalls.push(at);
      features.push({ t: 'stall', x: at.x, y: at.y, w: 2, h: 2, a: r2(a + Math.PI / 2 + rng.range(-0.15, 0.15)), color });
    }
  }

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
  for (let i = 0; i < ringLine.length - 1; i += 8) {
    const pts = ringLine.slice(i, i + 9);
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
  const fits = (polys: Point[][]) =>
    polys.every((poly) => {
      if (poly.some((p) => p.x < 2 || p.y < 2 || p.x > w - 2 || p.y > h - 2)) return false;
      const cc = centreOf(poly);
      const rad = Math.max(...poly.map((p) => dist(p, cc)));
      if (dist(cc, arrive) < rad + ARRIVAL_CLEAR) return false;
      if (near(cc).some((b) => dist(b.c, cc) < b.r + rad + 0.5 && polysOverlap(b.poly, poly, 0.45))) return false;
      const probes = [...poly, cc, ...poly.map((p, i) => ({ x: (p.x + poly[(i + 1) % poly.length].x) / 2, y: (p.y + poly[(i + 1) % poly.length].y) / 2 }))];
      const box = boxOf(probes, 3);
      const own = boxOf(poly, 0);
      if (roadBoxes.some((r) => overlaps(r.box, box) && (probes.some((p) => distToPolyline(p, r.pts) < r.w / 2 + 0.25) || cutsAcross(poly, own, r.pts)))) return false;
      if (river && probes.some((p) => distToPolyline(p, river!) < riverW / 2 + 1.2)) return false;
      if (probes.some((p) => pointInPoly(p, square))) return false;
      if (ringLine.length && Math.abs(Math.hypot((cc.x - c.x) / 1.4, (cc.y - c.y) / 1.25) - R) < rad + ringBand * 1.5 && nearRing(poly)) return false;
      if (piers.some((q) => probes.some((p) => distToPolyline(p, q) < 1.4))) return false;
      return true;
    });
  const roofFor = (type: BuildingType): Roof =>
    type === 'temple' || type === 'hall' ? 'slate' : type === 'farm' ? (rng.chance(0.6) ? 'thatch' : 'wood') : type === 'inn' ? 'wood' : rng.chance(0.62) ? 'wood' : rng.chance(0.6) ? 'slate' : 'thatch';
  const gardenTrees: Point[] = [];
  let farms = 0;
  let count = 0;
  const tryAt = (s: { p: Point; dir: number }, side: number, roadW: number, W: number, D: number, type: BuildingType) => {
    // The front faces the road, give or take a little (now and then a lot, in villages); a
    // building at an angle to the road stands back more, so its near corner keeps off it.
    const away = Math.atan2(Math.cos(s.dir) * side, -Math.sin(s.dir) * side);
    const turn = town ? rng.range(-0.06, 0.06) : rng.chance(0.18) ? rng.range(-0.45, 0.45) : rng.range(-0.12, 0.12);
    const n = { x: Math.cos(away + turn), y: Math.sin(away + turn) };
    const u = { x: n.y, y: -n.x };
    const setback = roadW / 2 + 0.6 + rng.range(0, town ? 0.6 : 1.4) + (W / 2) * Math.abs(Math.sin(turn));
    const cc = { x: s.p.x + n.x * (setback + D / 2), y: s.p.y + n.y * (setback + D / 2) };
    // A quick check of the main part before working out the whole building.
    if (!fits([buildingFrame(cc, u, n, W, D).main])) return false;
    const ruined = type === 'ruin' || (f.ruined && rng.chance(0.2));
    const label = type === 'keep' ? `${villageName} Keep` : type === 'inn' ? innName(rng) : type === 'temple' ? `${town ? 'Temple' : 'Shrine'} of ${rng.pick(['the Dawn', 'the Harvest', 'Saint ' + personName(rng).split(' ')[0], 'the Quiet Moon', 'the Old Oak'])}` : undefined;
    const cellar = (type === 'inn' || type === 'hall' || type === 'temple' || type === 'ruin') && rng.chance(0.55);
    const upstairs = !ruined && hasUpstairs(type, W, D);
    const made = makeBuilding(rng, { id: `b${count + 1}`, type, c: cc, u, n, W, D, shape: pickShape(rng, type), roof: roofFor(type), label, ruined, cellar, upstairs, seed: rng.int(1, 1e9) });
    if (!fits(made.footprint)) return false;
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
    const owner = ROLE[type] && (type !== 'farm' || farms++ < 3) ? makeNpc(rng, ROLE[type]!, f, id, npcs) : null;
    // Houses and farms are named after families who don't live elsewhere in the village.
    const families = [...npcs, ...entrances.map((e) => ({ name: ` ${e.name.split(' ')[0]}` }))];
    const named =
      label ??
      (type === 'smithy'
        ? `${owner?.name.split(' ')[0]}'s Smithy`
        : type === 'shop'
          ? `${owner?.name.split(' ')[0]}'s ${rng.pick(['General Store', 'Bakery', 'Apothecary', 'Tailor', 'Trading Post', 'Butcher', 'Cobbler'])}`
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
    if ((type === 'house' || type === 'farm') && rng.chance(town ? 0.12 : 0.5)) {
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
  const keepDir = rng.range(0, Math.PI * 2);
  const keepAt = { x: c.x + Math.cos(keepDir) * R * 0.85, y: c.y + Math.sin(keepDir) * R * 0.75 };
  const spotsFor = (type: BuildingType) => {
    if (!town) return byCentre;
    const by = (key: (p: Point) => number, keep: (p: Point) => boolean = () => true) =>
      spots.filter((s) => keep(s.p)).sort((a, b) => key(a.p) - key(b.p));
    const inside = (p: Point) => dist(p, c) < R * 1.2;
    switch (type) {
      case 'keep':
        return by((p) => dist(p, keepAt), inside);
      case 'stable':
        return gates.length ? by((p) => Math.min(...gates.map((g) => dist(p, g))), inside) : byCentre;
      case 'mill':
        return river ? by((p) => distToPolyline(p, river!), (p) => dist(p, c) < R * 1.8) : by((p) => Math.abs(dist(p, c) - R * 1.7));
      case 'tower':
        return by((p) => -dist(p, c), inside);
      default:
        return byCentre;
    }
  };
  const important: BuildingType[] = town
    ? ['keep', 'temple', 'inn', 'inn', 'hall', 'smithy', 'smithy', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'stable', 'mill', 'tower']
    : ['inn', 'smithy', ...(f.holy || rng.chance(0.65) ? (['temple'] as const) : []), ...(f.market ? (['shop', 'shop', 'shop'] as const) : (['shop', 'shop'] as const)), ...(ctx.size !== 'small' ? (['hall'] as const) : [])];
  const byCentre = [...spots].sort((a, b) => dist(a.p, c) - dist(b.p, c));
  for (const type of important) {
    const [bw, bd] = BIG[type]!.map((v) => Math.round(v * (town && type === 'temple' ? 1.35 : 1) * rng.range(0.92, 1.1)));
    for (const s of spotsFor(type).slice(0, town ? 2500 : 400)) if (tryAt(s, s.side, s.w, bw, bd, type)) break;
  }
  // Then houses along every road: dense in the middle, farms further out (towns: inside the
  // wall first, then outside it).
  for (const pass of town ? ['in', 'out'] : ['all']) {
    for (const r of roads) {
      const walk = walker(r.pts);
      for (const side of [1, -1]) {
        for (let d = 1.5; d < walk.length - 2 && count < max; ) {
          const s = walk.at(d);
          const dc = dist(s.p, c);
          if ((pass === 'in' && dc >= R * 1.3) || (pass === 'out' && dc < R * 1.3)) {
            d += 2;
            continue;
          }
          const density = town ? (dc < R * 1.3 ? 0.99 : dc < R * 1.9 ? 0.22 : 0.05) : dc < R ? 0.97 : dc < R * 2 ? 0.97 - ((dc - R) / R) * 0.8 : f.farming ? 0.12 : 0.05;
          if (!rng.chance(f.dark ? density * 0.8 : density)) {
            d += 2;
            continue;
          }
          const farm = dc > R * 1.4 && f.farming && rng.chance(0.45);
          const type: BuildingType = farm ? 'farm' : f.ruined && rng.chance(0.3) ? 'ruin' : 'house';
          // In towns: big houses near the keep, small ones packed together on the far side.
          const rich = town && dist(s.p, keepAt) < R * 0.6;
          const poor = town && dist(s.p, keepAt) > R * 1.5;
          const bw = rng.int(...((farm ? [8, 10] : rich ? [8, 11] : poor ? [4, 6] : [5, 8]) as [number, number]));
          const bd = rng.int(...((farm ? [6, 7] : rich ? [6, 8] : poor ? [4, 5] : [5, 6]) as [number, number]));
          d += tryAt(s, side, r.w, bw, bd, type) ? bw + (town && dc < R * 1.3 ? rng.range(0.2, 0.9) : rng.range(0.8, 2)) : 1;
        }
      }
    }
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

  // ---- fields in patchworks on the outskirts, each patch lined up its own way ----
  if (f.farming || rng.chance(0.6)) {
    const blocks = { small: 4, medium: 7, large: 11 }[ctx.size];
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
          features.push({ t: 'field', poly, a: r2(o + (rng.chance(0.5) ? 0 : Math.PI / 2)), crop: roll < 0.6 ? 'soil' : roll < 0.85 ? 'green' : 'gold' });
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
    if (!grid.free([p, { x: p.x + r * 0.6, y: p.y }, { x: p.x - r * 0.6, y: p.y }, { x: p.x, y: p.y + r * 0.6 }, { x: p.x, y: p.y - r * 0.6 }])) return;
    // (gardens: fruit trees, or the biome's own where those grow)
    const picked = biome && wild ? pickTree(wild, biome) : 'leafy';
    const kind = garden && ['dead', 'charred', 'cactus', 'crystal', 'mushroom'].includes(picked) ? (picked === 'cactus' ? 'palm' : 'leafy') : picked;
    const size = kind === 'cactus' || kind === 'crystal' ? r * 0.45 : r;
    trees.push({ t: 'tree', x: r2(p.x), y: r2(p.y), r: r2(size), ...(kind === 'leafy' ? {} : { kind }) });
  };
  for (const g of gardenTrees) tryTree(g, rng.range(0.9, 1.4), true);
  const woods = biome ? NATURE[biome].woods + (f.ruined ? -0.06 : 0) : f.ruined ? 0.5 : 0.56;
  const step = land ? 4.2 : 2.5;
  for (let y = step * 0.6; y < h - 1; y += step)
    for (let x = step * 0.6; x < w - 1; x += step) {
      const p = { x: x + rng.range(-step * 0.4, step * 0.4), y: y + rng.range(-step * 0.4, step * 0.4) };
      const edge = Math.min(p.x, p.y, w - p.x, h - p.y);
      const dc = dist(p, c);
      const forest = noise(p.x, p.y, land ? 60 : 34) + (!land && edge < 14 ? (14 - edge) / 45 : 0) - (dc < R * 1.3 ? 0.25 : 0);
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
  const extra = f.dark ? rng.int(1, 2) : rng.int(2, 4);
  const roles = ['guard', 'farmhand', 'hunter', 'child who knows everything', 'old storyteller', 'traveller passing through', ...(river ? ['fisher', 'ferry keeper'] : []), ...(f.mining ? ['miner'] : [])];
  for (let i = 0; i < extra; i++) npcs.push(makeNpc(rng, rng.pick(roles), f, undefined, npcs));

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
  if (kind === 'land') return generateLand(seed, ctx, name);
  if (kind === 'village') return generateVillage(seed, ctx, name);
  if (kind === 'town') return generateVillage(seed, ctx, name, undefined, true);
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
  const underHouse = (parent.kind === 'village' || parent.kind === 'land') && /cellar|crypt/i.test(entrance.name);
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
