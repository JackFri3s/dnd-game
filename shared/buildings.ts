// Buildings with real shapes and their insides: a main part with wings, a corner tower
// or a chancel; walls traced around the whole shape with a front doorway; rooms in each
// part, doors between them, windows along the outside, and furniture.
// True to the grid's scale (1 square = 5 ft): in the building's own frame its parts, rooms,
// stairs and furniture are whole squares, doors 1 square wide (2 for double doors) and
// windows 1. The building itself can stand at any angle (in villages it roughly faces its
// street); a doorway in a wall that isn't square to the grid is a little wider, so a token
// can always step through it square to square. Used for the buildings in villages (walk
// straight in) and for single-building places.

import type { Point } from './geometry.ts';
import type { BuildingPart, BuildingType, Feature, FloorMaterial, Roof } from './places.ts';
import { makeRng, type Rng } from './random.ts';
import { r2, traceOutlines } from './shapes.ts';

export type Shape = 'rect' | 'L' | 'T' | 'U' | 'cross' | 'apse' | 'tower' | 'bay' | 'round';

/**
 * A piece in the building's own frame, in whole squares: x along the front, y going back,
 * (x, y) its corner nearest the front left. The main part is [0, W] × [0, D], its front wall at y = 0.
 */
interface LocalPart {
  x: number;
  y: number;
  w: number;
  h: number;
  rooms: string[];
  /** Open to the main part (no wall between them): transepts and chancels. */
  open?: boolean;
  /**
   * A bay or round end standing out from one of the main part's walls (no rooms of its own:
   * it adds to the rooms it opens off). (x, y, w, h) is the box round its circle, whose middle
   * is on the wall; `segs` straight walls make its half (4: a five-sided bay, more: round).
   */
  bay?: { side: 'left' | 'right' | 'back'; segs: number };
}

export interface BuildingSpec {
  id: string;
  type: BuildingType;
  /**
   * Centre of the main part, the direction along the front (u), and away from the street (n),
   * at any angle. With u and n along the grid, the building lands on whole squares (the centre
   * is moved to fit).
   */
  c: Point;
  u: Point;
  n: Point;
  W: number; // main part width (along the front), in whole squares
  D: number; // main part depth, in whole squares
  shape: Shape;
  roof: Roof;
  label?: string;
  ruined?: boolean;
  cellar?: boolean;
  /** Its own random numbers: the same seed makes the same shape (for the floor above). */
  seed?: number;
  /** Stairs up to a floor above. */
  upstairs?: boolean;
  /** Make the floor above instead of the ground floor. */
  floor?: 'upper';
}

/** Which buildings have a floor above (no randomness: decided by kind and size). */
export function hasUpstairs(type: BuildingType, W: number, D: number) {
  return type === 'inn' || type === 'hall' || type === 'shop' || type === 'keep' || type === 'tower' || (type === 'house' && W * D >= 45);
}

export interface MadeBuilding {
  building: Extract<Feature, { t: 'building' }>;
  inside: Feature[];
  /**
   * The front doorway: the middle of the door, the squares just outside and just inside it,
   * and the square in front of that (where the way in is marked on a village map, so the
   * party walking in lands as far inside, all of them within the walls).
   */
  door: { at: Point; outside: Point; inside: Point; front: Point };
  /** Where stairs down to a cellar or crypt are, if it has them. */
  cellar?: Point;
  /** Where the stairs up are (on the floor above: the stairs down). */
  upstairs?: Point;
  /** Outlines of the pieces, for keeping other things away. */
  footprint: Point[][];
}

const ROOMS: Record<BuildingType, string[]> = {
  inn: ['common room', 'kitchen', 'bedroom', 'bedroom', 'storeroom'],
  house: ['main room', 'bedroom'],
  farm: ['main room', 'bedroom', 'barn'],
  smithy: ['forge', 'workshop', 'living room'],
  temple: ['nave'],
  shop: ['shop floor', 'storeroom', 'living room'],
  hall: ['great hall', 'office', 'storeroom'],
  ruin: ['ruined room', 'collapsed room'],
  keep: ['great hall', 'guard room', 'kitchen', 'armoury'],
  mill: ['mill floor', 'storeroom'],
  stable: ['stable', 'tack room'],
  tower: ['guard room'],
};

/** Extra rooms for wings, by kind of building. */
const WING_ROOMS: Record<BuildingType, string[]> = {
  inn: ['bedroom', 'bedroom', 'stable'],
  house: ['kitchen', 'storeroom', 'bedroom'],
  farm: ['barn', 'storeroom'],
  smithy: ['storeroom', 'workshop'],
  temple: ['vestry', 'library'],
  shop: ['storeroom', 'workshop'],
  hall: ['office', 'library', 'storeroom'],
  ruin: ['collapsed room'],
  keep: ['barracks', 'storeroom', 'armoury'],
  mill: ['storeroom'],
  stable: ['stable', 'storeroom'],
  tower: ['storeroom'],
};

/** Rooms on the floor above. */
const UPPER_ROOMS: Partial<Record<BuildingType, string[]>> = {
  inn: ['landing', 'guest room', 'guest room', 'guest room', 'guest room', 'innkeeper\'s room'],
  house: ['landing', 'bedroom', 'bedroom'],
  shop: ['landing', 'bedroom', 'storeroom'],
  hall: ['gallery', 'study', 'bedroom', 'bedroom'],
  smithy: ['bedroom', 'storeroom'],
  farm: ['hayloft'],
  temple: ['loft'],
  keep: ['gallery', "lord's chamber", 'study', 'bedroom'],
  mill: ['loft'],
  stable: ['hayloft'],
  tower: ['lookout'],
};
const UPPER_WING_ROOMS: Partial<Record<BuildingType, string[]>> = {
  inn: ['guest room', 'guest room'],
  house: ['bedroom', 'storeroom'],
  shop: ['storeroom'],
  hall: ['library', 'bedroom'],
  keep: ['barracks', 'library'],
};

const MATERIAL: Record<string, FloorMaterial> = {
  'common room': 'wood',
  kitchen: 'tile',
  bedroom: 'wood',
  storeroom: 'earth',
  'main room': 'wood',
  barn: 'earth',
  stable: 'earth',
  forge: 'stone',
  workshop: 'earth',
  'living room': 'wood',
  nave: 'flag',
  vestry: 'wood',
  library: 'wood',
  'shop floor': 'wood',
  'great hall': 'flag',
  office: 'wood',
  'tower room': 'stone',
  landing: 'wood',
  'guest room': 'wood',
  "innkeeper's room": 'wood',
  gallery: 'wood',
  study: 'wood',
  hayloft: 'wood',
  loft: 'wood',
  'ruined room': 'stone',
  'collapsed room': 'earth',
  'guard room': 'stone',
  armoury: 'stone',
  barracks: 'wood',
  'mill floor': 'wood',
  'tack room': 'earth',
  lookout: 'stone',
  "lord's chamber": 'wood',
};

/** Furniture per room: kind, width, depth (whole squares), and whether it stands against a wall. */
const FURNITURE: Record<string, [string, number, number, boolean?][]> = {
  'common room': [['bar', 3, 1, true], ['hearth', 2, 1, true], ['table', 2, 2], ['table', 2, 2], ['table', 2, 1], ['table', 2, 1], ['barrel', 1, 1, true], ['barrel', 1, 1, true]],
  kitchen: [['oven', 2, 1, true], ['counter', 2, 1, true], ['table', 2, 1], ['barrel', 1, 1, true], ['sack', 1, 1, true]],
  bedroom: [['bed', 1, 2, true], ['chest', 1, 1, true], ['bed', 1, 2, true]],
  storeroom: [['crate', 1, 1, true], ['crate', 1, 1, true], ['barrel', 1, 1, true], ['barrel', 1, 1, true], ['shelf', 2, 1, true], ['sack', 1, 1, true]],
  'main room': [['hearth', 2, 1, true], ['table', 2, 1], ['shelf', 2, 1, true], ['chest', 1, 1, true]],
  barn: [['hay', 2, 1], ['hay', 2, 1], ['stall', 2, 3, true], ['stall', 2, 3, true], ['barrel', 1, 1, true]],
  stable: [['stall', 2, 3, true], ['stall', 2, 3, true], ['stall', 2, 3, true], ['hay', 2, 1]],
  forge: [['forge', 2, 2, true], ['anvil', 1, 1], ['barrel', 1, 1, true], ['rack', 2, 1, true]],
  workshop: [['workbench', 2, 1, true], ['rack', 2, 1, true], ['crate', 1, 1, true]],
  'living room': [['table', 2, 1], ['bed', 1, 2, true], ['hearth', 2, 1, true]],
  vestry: [['chest', 1, 1, true], ['shelf', 2, 1, true], ['desk', 2, 1]],
  library: [['shelf', 3, 1, true], ['shelf', 3, 1, true], ['desk', 2, 1]],
  'shop floor': [['counter', 3, 1], ['shelf', 3, 1, true], ['shelf', 2, 1, true], ['barrel', 1, 1, true]],
  'great hall': [['long table', 5, 2], ['throne', 1, 1, true], ['hearth', 2, 1, true]],
  office: [['desk', 2, 1], ['shelf', 2, 1, true], ['chest', 1, 1, true]],
  'tower room': [['chest', 1, 1, true]],
  landing: [['chest', 1, 1, true]],
  'guest room': [['bed', 1, 2, true], ['chest', 1, 1, true], ['table', 1, 1, true]],
  "innkeeper's room": [['bed', 2, 2, true], ['desk', 2, 1, true], ['chest', 1, 1, true]],
  gallery: [['shelf', 3, 1, true], ['table', 2, 1]],
  study: [['desk', 2, 1], ['shelf', 2, 1, true], ['chest', 1, 1, true]],
  hayloft: [['hay', 2, 1], ['hay', 2, 1], ['sack', 1, 1, true]],
  loft: [['chest', 1, 1, true], ['shelf', 2, 1, true]],
  'ruined room': [['rubble', 2, 2], ['rubble', 1, 1], ['table', 2, 1]],
  'collapsed room': [['rubble', 2, 2], ['rubble', 1, 1]],
  'guard room': [['table', 2, 1], ['rack', 2, 1, true], ['chest', 1, 1, true], ['barrel', 1, 1, true]],
  armoury: [['rack', 2, 1, true], ['rack', 2, 1, true], ['crate', 1, 1, true], ['anvil', 1, 1]],
  barracks: [['bed', 1, 2, true], ['bed', 1, 2, true], ['bed', 1, 2, true], ['bed', 1, 2, true], ['chest', 1, 1, true]],
  'mill floor': [['millstone', 3, 3], ['sack', 1, 1, true], ['sack', 1, 1, true], ['sack', 1, 1, true], ['barrel', 1, 1, true]],
  'tack room': [['rack', 2, 1, true], ['chest', 1, 1, true], ['sack', 1, 1, true]],
  lookout: [['chest', 1, 1, true]],
  "lord's chamber": [['bed', 2, 2, true], ['desk', 2, 1], ['chest', 1, 1, true]],
};

/** Rooms that get most of their part (the rest is split between the others). */
const BIG_ROOMS = new Set(['common room', 'nave', 'great hall', 'shop floor', 'forge', 'mill floor', 'stable', 'main room']);

export const RUG_COLORS = ['#8b3a3a', '#3a5a8b', '#6b4f2a', '#4f6b3a', '#7a4a7a'];

/** Which shape suits a kind of building (some variety, more for richer places). */
export function pickShape(rng: Rng, type: BuildingType): Shape {
  const r = rng();
  switch (type) {
    case 'temple':
      return r < 0.45 ? 'cross' : r < 0.85 ? 'apse' : 'tower';
    case 'inn':
      return r < 0.4 ? 'U' : r < 0.7 ? 'L' : r < 0.85 ? 'T' : 'bay';
    case 'hall':
      return r < 0.35 ? 'tower' : r < 0.7 ? 'T' : 'U';
    case 'farm':
      return r < 0.5 ? 'L' : r < 0.8 ? 'rect' : 'bay';
    case 'smithy':
      return r < 0.5 ? 'L' : 'rect';
    case 'shop':
      return r < 0.4 ? 'L' : r < 0.65 ? 'rect' : r < 0.85 ? 'bay' : 'round';
    case 'ruin':
      return r < 0.7 ? 'rect' : 'L';
    case 'keep':
      return r < 0.5 ? 'tower' : r < 0.8 ? 'U' : 'T';
    case 'stable':
      return r < 0.6 ? 'L' : 'rect';
    case 'mill':
    case 'tower':
      return 'rect';
    default:
      return r < 0.3 ? 'rect' : r < 0.55 ? 'L' : r < 0.65 ? 'T' : r < 0.7 ? 'tower' : r < 0.85 ? 'bay' : 'round';
  }
}

/** The pieces of a shape, in the building's own frame (whole squares). Uses the same random numbers on every floor. */
function partsFor(rng: Rng, spec: BuildingSpec, W: number, D: number): LocalPart[] {
  const { type } = spec;
  const upper = spec.floor === 'upper';
  const names = (upper && UPPER_ROOMS[type]) || ROOMS[type];
  const extra = [...((upper && UPPER_WING_ROOMS[type]) || WING_ROOMS[type])];
  const wingRooms = () => [extra.shift() ?? names[names.length - 1]];
  const main: LocalPart = { x: 0, y: 0, w: W, h: D, rooms: names };
  const side = rng.chance(0.5) ? 1 : -1;
  switch (spec.shape) {
    case 'L': {
      const ww = Math.min(W, Math.max(3, Math.round(W * rng.range(0.4, 0.55))));
      const wd = Math.max(3, Math.round(D * rng.range(0.6, 0.9)));
      return [main, { x: side > 0 ? W - ww : 0, y: D, w: ww, h: wd, rooms: wingRooms() }];
    }
    case 'T': {
      let ww = Math.min(W, Math.max(3, Math.round(W * rng.range(0.35, 0.5))));
      if ((W - ww) % 2) ww += ww < W ? 1 : -1;
      const wd = Math.max(3, Math.round(D * rng.range(0.6, 0.9)));
      return [main, { x: (W - ww) / 2, y: D, w: ww, h: wd, rooms: wingRooms() }];
    }
    case 'U': {
      const ww = Math.min(Math.floor((W - 2) / 2), Math.max(3, Math.round(W * 0.3)));
      const wd = Math.max(4, Math.round(D * rng.range(0.7, 1)));
      if (ww < 2) return [main, { x: 0, y: D, w: W, h: wd, rooms: wingRooms() }];
      return [main, { x: 0, y: D, w: ww, h: wd, rooms: wingRooms() }, { x: W - ww, y: D, w: ww, h: wd, rooms: wingRooms() }];
    }
    case 'cross': {
      // A long nave going back, and a transept across it.
      const tw = Math.max(2, Math.round(W * rng.range(0.45, 0.6)));
      const th = Math.min(D, Math.max(3, Math.round(W * 0.75)));
      const y = Math.max(0, Math.min(D - th, Math.round(D * 0.65 - th / 2)));
      return [main, { x: -tw, y, w: W + tw * 2, h: th, rooms: ['nave'], open: true }];
    }
    case 'apse': {
      // A narrower chancel at the back, open to the nave.
      let cw = Math.min(W, Math.max(3, Math.round(W * 0.6)));
      if ((W - cw) % 2) cw += cw < W ? 1 : -1;
      return [main, { x: (W - cw) / 2, y: D, w: cw, h: Math.max(3, Math.round(W * 0.45)), rooms: ['nave'], open: true }];
    }
    case 'tower': {
      // A square tower at a back corner, standing out to the side and a little behind.
      const d = rng.int(4, 5);
      return [main, { x: side > 0 ? W : -d, y: D - d + 1, w: d, h: d, rooms: ['tower room'] }];
    }
    case 'round':
    case 'bay': {
      // A round end (the whole of a short side wall) or a five-sided bay on a side or the back,
      // clear of the back corners (where the stairs go).
      const r0 = spec.shape === 'round' ? D / 2 : rng.pick([1.5, 2]);
      const onBack = spec.shape === 'bay' && rng.chance(0.3) && W >= 2 * r0 + 4;
      const along = onBack ? W : D;
      if (spec.shape === 'round' ? D > 9 : along < 2 * r0 + 3) return [main];
      const r = spec.shape === 'round' ? D / 2 : r0;
      const mid = spec.shape === 'round' ? D / 2 : onBack ? rng.range(r + 1, W - r - 1) : rng.range(r + 0.5, Math.max(r + 0.5, D - r - 2));
      const at = Math.round(mid * 2) / 2;
      const segs = spec.shape === 'round' ? Math.max(5, Math.round((Math.PI * r) / 1.15)) : 4;
      const box = onBack ? { x: at - r, y: D - r } : { x: (side > 0 ? W : 0) - r, y: at - r };
      return [main, { ...box, w: 2 * r, h: 2 * r, rooms: [], bay: { side: onBack ? 'back' : side > 0 ? 'right' : 'left', segs } }];
    }
    default:
      return [main];
  }
}

type Box = { x: number; y: number; w: number; h: number };

/** Splits a box into rooms on whole squares (none narrower than 3), sorted from the front. */
function splitRooms(rng: Rng, box: Box, count: number): Box[] {
  const rooms: Box[] = [box];
  while (rooms.length < count) {
    rooms.sort((a, b) => b.w * b.h - a.w * a.h);
    const r = rooms.shift()!;
    const vertical = r.w > r.h;
    const size = vertical ? r.w : r.h;
    const a = Math.round(size * rng.range(0.35, 0.65));
    if (a < 3 || size - a < 3) {
      rooms.push(r);
      break;
    }
    rooms.push(...(vertical ? [{ ...r, w: a }, { ...r, x: r.x + a, w: r.w - a }] : [{ ...r, h: a }, { ...r, y: r.y + a, h: r.h - a }]));
  }
  rooms.sort((a, b) => a.y - b.y || b.w * b.h - a.w * a.h);
  return rooms;
}

/** The rooms of a part: a big first room (on the right, or at the front) when it has one, the others in the rest. */
function roomsOf(rng: Rng, box: Box, names: string[], big: boolean): Box[] {
  if (!big || names.length < 2) return splitRooms(rng, box, names.length);
  const along = box.w >= box.h;
  const size = along ? box.w : box.h;
  const a = Math.min(size - 3, Math.round(size * rng.range(0.55, 0.7)));
  if (a < 3) return splitRooms(rng, box, names.length);
  const first = along ? { ...box, x: box.x + box.w - a, w: a } : { ...box, h: a };
  const rest = along ? { ...box, w: box.w - a } : { ...box, y: box.y + a, h: box.h - a };
  return [first, ...splitRooms(rng, rest, names.length - 1)];
}

/** A unit vector along x or y, or null when `v` isn't (within about half a degree of) one. */
function axisOf(v: Point): Point | null {
  const x = Math.round(v.x);
  const y = Math.round(v.y);
  return Math.abs(v.x - x) < 0.008 && Math.abs(v.y - y) < 0.008 && Math.abs(x) + Math.abs(y) === 1 ? { x: x || 0, y: y || 0 } : null;
}

/** An angle as a quarter turn: 0, π/2, π or -π/2. */
export function quarter(a: number) {
  const q = ((Math.round(a / (Math.PI / 2)) % 4) + 4) % 4;
  return [0, Math.PI / 2, Math.PI, -Math.PI / 2][q];
}

/**
 * Where a building's main part (W × D squares around `c`) goes. Square to the grid (u and n
 * along x or y), its corners land on grid corners.
 */
export function buildingFrame(c: Point, u0: Point, n0: Point, W: number, D: number) {
  const au = axisOf(u0);
  const an = axisOf(n0);
  const grid = !!(au && an);
  const u = au && an ? au : u0;
  const n = au && an ? an : n0;
  let o = { x: c.x - (W / 2) * u.x - (D / 2) * n.x, y: c.y - (W / 2) * u.y - (D / 2) * n.y };
  if (grid) o = { x: Math.round(o.x), y: Math.round(o.y) };
  const toWorld = (p: Point): Point => ({ x: o.x + p.x * u.x + p.y * n.x, y: o.y + p.x * u.y + p.y * n.y });
  const corners = (b: Box) => [toWorld({ x: b.x, y: b.y }), toWorld({ x: b.x + b.w, y: b.y }), toWorld({ x: b.x + b.w, y: b.y + b.h }), toWorld({ x: b.x, y: b.y + b.h })];
  return { grid, u, n, toWorld, corners, centre: toWorld({ x: W / 2, y: D / 2 }), main: corners({ x: 0, y: 0, w: W, h: D }) };
}

/** Where segments a-b and c-d cross, if they do. */
function segCross(a: Point, b: Point, c: Point, d: Point): Point | null {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  return t >= 0 && t <= 1 && u >= -1e-9 && u <= 1 + 1e-9 ? { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } : null;
}

/** The part of a polygon where (p - at) · n ≥ 0. */
function clipHalf(poly: Point[], at: Point, n: Point): Point[] {
  const side = (p: Point) => (p.x - at.x) * n.x + (p.y - at.y) * n.y;
  const out: Point[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const sa = side(a);
    const sb = side(b);
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) {
      const t = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/** The wall two boxes share, if they touch along a side: [x1, y1, x2, y2]. */
function sharedEdge(a: Box, b: Box): number[] | null {
  for (const [ya, yb] of [[a.y + a.h, b.y], [a.y, b.y + b.h]]) {
    if (ya !== yb) continue;
    const lo = Math.max(a.x, b.x);
    const hi = Math.min(a.x + a.w, b.x + b.w);
    if (hi - lo >= 1) return [lo, ya, hi, ya];
  }
  for (const [xa, xb] of [[a.x + a.w, b.x], [a.x, b.x + b.w]]) {
    if (xa !== xb) continue;
    const lo = Math.max(a.y, b.y);
    const hi = Math.min(a.y + a.h, b.y + b.h);
    if (hi - lo >= 1) return [xa, lo, xa, hi];
  }
  return null;
}

// What a square inside a building holds while it's being furnished.
const FREE = 0;
const SOLID = 1; // furniture, stairs, pillars: nothing else goes here and nobody walks through
const CLEAR = 2; // in front of doors and stairs: kept free
const SEAT = 3; // a chair: taken, but people get past

export function makeBuilding(shared: Rng, spec: BuildingSpec): MadeBuilding {
  const rng = spec.seed !== undefined ? makeRng(spec.seed) : shared;
  const upper = spec.floor === 'upper';
  const W = Math.max(3, Math.round(spec.W));
  const D = Math.max(3, Math.round(spec.D));
  const { id } = spec;
  const frame = buildingFrame(spec.c, spec.u, spec.n, W, D);
  const { u, n } = frame;
  // (A building at an angle may be nudged a little at the end: see below.)
  let shift = { x: 0, y: 0 };
  const toWorld = (p: Point): Point => {
    const q = frame.toWorld(p);
    return { x: q.x + shift.x, y: q.y + shift.y };
  };
  const turn = (a: number) => (frame.grid ? quarter(a) : a);
  const dirWorld = (a: number) => turn(Math.atan2(Math.cos(a) * u.y + Math.sin(a) * n.y, Math.cos(a) * u.x + Math.sin(a) * n.x));
  const angleU = turn(Math.atan2(u.y, u.x));
  const parts = partsFor(rng, spec, W, D);
  const main = parts[0];
  const inside: Feature[] = [];
  const localWalls: number[][] = [];
  const doorsAt: Point[] = []; // local centres of doorways
  const innerEnds: Point[] = []; // local, where inside walls meet the outside
  const tag = <T extends Feature>(f: T): T => ({ ...f, bid: id });
  const doorWidth = spec.type === 'inn' || spec.type === 'hall' || spec.type === 'temple' || spec.type === 'keep' ? 2 : 1;
  // A doorway in a wall at an angle to the grid is a fifth of a square wider: some step from
  // square to square (straight or diagonal) always goes through it.
  const extra = frame.grid ? 0 : 0.2;
  // Its door reaches a little into the walls each side, so it still shuts the doorway once
  // the map's numbers are rounded to two places.
  const overlap = frame.grid ? 0 : 0.06;
  const bayPart = parts.find((p) => p.bay);
  const boxes = parts.filter((p) => !p.bay);

  // ---- the squares it covers, and the outside walls around them ----
  const x0 = Math.min(...boxes.map((p) => p.x));
  const y0 = Math.min(...boxes.map((p) => p.y));
  const x1 = Math.max(...boxes.map((p) => p.x + p.w));
  const y1 = Math.max(...boxes.map((p) => p.y + p.h));
  const GW = x1 - x0 + 2;
  const covered = (X: number, Y: number) => boxes.some((p) => X >= p.x && X < p.x + p.w && Y >= p.y && Y < p.y + p.h);
  const loops = traceOutlines(x1 - x0, y1 - y0, (gx, gy) => covered(gx + x0, gy + y0)).map((l) => l.map((p) => ({ x: p.x + x0, y: p.y + y0 })));
  // A bay: its half-circle (or half-octagon) of walls instead of that stretch of the wall.
  let bay: { pts: Point[]; o: Point; d: Point; c: Point; r: number; lo: number; hi: number } | null = null;
  if (bayPart?.bay) {
    const r = bayPart.w / 2;
    const c = { x: bayPart.x + r, y: bayPart.y + r };
    const side = bayPart.bay.side;
    const o = side === 'right' ? { x: 1, y: 0 } : side === 'left' ? { x: -1, y: 0 } : { x: 0, y: 1 };
    for (const l of loops) {
      for (let i = 0; i < l.length && !bay; i++) {
        const a = l[i];
        const b = l[(i + 1) % l.length];
        const onLine = side === 'back' ? a.y === c.y && b.y === c.y : a.x === c.x && b.x === c.x;
        if (!onLine) continue;
        const ta = side === 'back' ? a.x : a.y;
        const tb = side === 'back' ? b.x : b.y;
        const tc = side === 'back' ? c.x : c.y;
        if (Math.min(ta, tb) > tc - r + 1e-9 || Math.max(ta, tb) < tc + r - 1e-9) continue;
        const d = side === 'back' ? { x: Math.sign(b.x - a.x), y: 0 } : { x: 0, y: Math.sign(b.y - a.y) };
        const segs = bayPart.bay.segs;
        const pts = Array.from({ length: segs + 1 }, (_, k) => {
          const f = (k / segs) * Math.PI;
          return { x: c.x - d.x * r * Math.cos(f) + o.x * r * Math.sin(f), y: c.y - d.y * r * Math.cos(f) + o.y * r * Math.sin(f) };
        });
        pts[0] = { x: c.x - d.x * r, y: c.y - d.y * r };
        pts[segs] = { x: c.x + d.x * r, y: c.y + d.y * r };
        const same = (p: Point, q: Point) => Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9;
        const add = [same(pts[0], a) ? [] : [pts[0]], pts.slice(1, -1), same(pts[segs], b) ? [] : [pts[segs]]].flat();
        l.splice(i + 1, 0, ...add);
        bay = { pts, o, d, c, r, lo: tc - r, hi: tc + r };
      }
    }
  }
  const state = new Uint8Array(GW * (y1 - y0 + 2));
  const cellAt = (X: number, Y: number) => (X < x0 - 1 || Y < y0 - 1 || X > x1 || Y > y1 ? SOLID : state[(Y - y0 + 1) * GW + (X - x0 + 1)]);
  const mark = (X: number, Y: number, w: number, h: number, v: number) => {
    for (let y = Y; y < Y + h; y++) for (let x = X; x < X + w; x++) if (x >= x0 - 1 && y >= y0 - 1 && x <= x1 && y <= y1) state[(y - y0 + 1) * GW + (x - x0 + 1)] = v;
  };

  // ---- stairs: up in the main part's back right corner (the floor above has its stairs down
  // in the same squares), down to a cellar in the back part's back left corner ----
  // (In the back left corner instead when a bay or round end is on the right.)
  const sx = bayPart?.bay?.side === 'right' ? 0 : W - 1;
  const stairs: Point | undefined = spec.upstairs || upper ? { x: sx + 0.5, y: D - 1.5 } : undefined;
  if (stairs) {
    inside.push(tag({ t: 'stairs', x: sx + 0.5, y: D - 1, w: 1, h: 2, a: upper ? Math.PI / 2 : -Math.PI / 2 }));
    mark(sx, D - 2, 1, 2, SOLID);
    mark(sx, D - 3, 1, 1, CLEAR);
  }
  let cellar: Point | undefined;
  if (spec.cellar && !upper) {
    const last = boxes[boxes.length - 1];
    const back = boxes.length > 1 && !last.open && last.rooms[0] !== 'tower room' ? last : main;
    const cx = back === main && stairs && sx === back.x ? back.x + 1 : back.x;
    cellar = { x: cx + 0.5, y: back.y + back.h - 1.5 };
    inside.push(tag({ t: 'stairs', x: cx + 0.5, y: back.y + back.h - 1, w: 1, h: 2, a: Math.PI / 2 }));
    mark(cx, back.y + back.h - 2, 1, 2, SOLID);
    mark(cx, back.y + back.h - 3, 1, 1, CLEAR);
  }
  const tower = boxes.find((p) => p.rooms[0] === 'tower room');
  if (tower) {
    // A spiral stair in the tower's far corner.
    const tx = tower.x < 0 ? tower.x : tower.x + tower.w - 2;
    inside.push(tag({ t: 'stairs', x: tx + 1, y: tower.y + tower.h - 1, w: 2, h: 2, a: Math.PI / 2 }));
    mark(tx, tower.y + tower.h - 2, 2, 2, SOLID);
  }

  // ---- rooms in each part, and the walls between them (each gets a door) ----
  type Room = Box & { name: string; open?: boolean };
  const rooms: Room[] = [];
  const seams: number[][] = [];
  boxes.forEach((part, pi) => {
    const box: Box = { x: part.x, y: part.y, w: part.w, h: part.h };
    const boxes = part.open ? [box] : roomsOf(rng, box, part.rooms, pi === 0 && !upper && BIG_ROOMS.has(part.rooms[0]));
    boxes.forEach((r, ri) => rooms.push({ ...r, name: part.rooms[ri] ?? part.rooms[part.rooms.length - 1], ...(part.open ? { open: true } : {}) }));
    if (pi > 0 && !part.open) {
      const e = sharedEdge(box, main);
      if (e) seams.push(e);
    }
    if (part.open) return;
    const seen = new Set<string>();
    for (const r of boxes) {
      for (const e of [
        [r.x + r.w, r.y, r.x + r.w, r.y + r.h],
        [r.x, r.y + r.h, r.x + r.w, r.y + r.h],
      ]) {
        const outer = (e[0] === box.x + box.w && e[2] === box.x + box.w) || (e[1] === box.y + box.h && e[3] === box.y + box.h);
        const key = e.join(',');
        if (outer || seen.has(key)) continue;
        seen.add(key);
        seams.push(e);
      }
    }
  });

  // The front doorway: as near the middle of the main part's front as it goes, clear of inside walls.
  let frontX = 0;
  if (!upper) {
    const touching = seams.filter((e) => e[0] === e[2] && Math.min(e[1], e[3]) === 0).map((e) => e[0]);
    const lo = W - doorWidth >= 2 ? 1 : 0;
    const hi = W - doorWidth >= 2 ? W - doorWidth - 1 : W - doorWidth;
    const ks = Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i).sort((a, b) => Math.abs(a + doorWidth / 2 - W / 2) - Math.abs(b + doorWidth / 2 - W / 2));
    const k = ks.find((k) => touching.every((x) => x <= k - 1 || x >= k + doorWidth + 1)) ?? ks.find((k) => touching.every((x) => x <= k || x >= k + doorWidth)) ?? lo;
    frontX = k;
    mark(k, 0, doorWidth, 1, CLEAR);
    doorsAt.push({ x: k + doorWidth / 2, y: 0 });
    inside.push(tag({ t: 'door', x: k + doorWidth / 2, y: 0, a: 0, w: doorWidth + extra + overlap }));
  }
  for (const l of loops) {
    for (let i = 0; i < l.length; i++) {
      const a = l[i];
      const b = l[(i + 1) % l.length];
      if (!upper && a.y === 0 && b.y === 0 && Math.min(a.x, b.x) <= frontX && Math.max(a.x, b.x) >= frontX + doorWidth) {
        const lo = Math.min(a.x, b.x);
        const hi = Math.max(a.x, b.x);
        if (frontX - extra / 2 > lo + 1e-9) localWalls.push([lo, 0, frontX - extra / 2, 0]);
        if (hi > frontX + doorWidth + extra / 2 + 1e-9) localWalls.push([frontX + doorWidth + extra / 2, 0, hi, 0]);
      } else if (!bay || !bay.pts.some((p) => p.x === a.x && p.y === a.y) || !bay.pts.some((p) => p.x === b.x && p.y === b.y)) localWalls.push([a.x, a.y, b.x, b.y]);
    }
  }
  // A door in each inside wall, one square wide, away from where other walls meet it and from the stairs.
  const ends = seams.flatMap((e) => [{ x: e[0], y: e[1] }, { x: e[2], y: e[3] }]);
  for (const e of seams) {
    const horizontal = e[1] === e[3];
    const len = horizontal ? e[2] - e[0] : e[3] - e[1];
    const at = (t: number) => (horizontal ? { x: e[0] + t + 0.5, y: e[1] } : { x: e[0], y: e[1] + t + 0.5 });
    const sides = (t: number): [number, number][] => (horizontal ? [[e[0] + t, e[1] - 1], [e[0] + t, e[1]]] : [[e[0] - 1, e[1] + t], [e[0], e[1] + t]]);
    const all = Array.from({ length: len }, (_, t) => t);
    const ok = (t: number, strict: boolean) => {
      if (sides(t).some(([x, y]) => cellAt(x, y) === SOLID)) return false;
      const c = at(t);
      return !strict || ends.every((p) => Math.hypot(p.x - c.x, p.y - c.y) >= 1.4);
    };
    const choices = all.filter((t) => ok(t, true));
    const t = choices.length ? rng.pick(choices) : (all.filter((t) => ok(t, false))[0] ?? Math.floor(len / 2));
    const c = at(t);
    const g = extra / 2;
    if (horizontal) localWalls.push(...[[e[0], e[1], e[0] + t - g, e[1]], [e[0] + t + 1 + g, e[1], e[2], e[3]]].filter((w) => w[2] > w[0] + 1e-9));
    else localWalls.push(...[[e[0], e[1], e[0], e[1] + t - g], [e[0], e[1] + t + 1 + g, e[2], e[3]]].filter((w) => w[3] > w[1] + 1e-9));
    for (const [x, y] of sides(t)) mark(x, y, 1, 1, CLEAR);
    inside.push(tag({ t: 'door', x: c.x, y: c.y, a: horizontal ? 0 : Math.PI / 2, w: 1 + extra + overlap, ...(rng.chance(0.55) ? { open: true } : {}) }));
    doorsAt.push(c);
    innerEnds.push({ x: e[0], y: e[1] }, { x: e[2], y: e[3] });
  }

  // Inside walls meeting the open side of a bay go on across it to its wall.
  const bayCuts: Point[] = [];
  if (bay) {
    const B = bay;
    for (const e of seams) {
      for (const p of [{ x: e[0], y: e[1] }, { x: e[2], y: e[3] }]) {
        const onLine = B.o.y ? p.y === B.c.y : p.x === B.c.x;
        const t = B.d.x ? p.x : p.y;
        if (!onLine || t <= B.lo + 1e-9 || t >= B.hi - 1e-9) continue;
        const far = { x: p.x + B.o.x * (B.r + 1), y: p.y + B.o.y * (B.r + 1) };
        for (let k = 0; k < B.pts.length - 1; k++) {
          const q = segCross(p, far, B.pts[k], B.pts[k + 1]);
          if (!q) continue;
          localWalls.push([p.x, p.y, q.x, q.y]);
          bayCuts.push(p, q);
          break;
        }
      }
    }
    for (let k = 0; k < B.pts.length - 1; k++) localWalls.push([B.pts[k].x, B.pts[k].y, B.pts[k + 1].x, B.pts[k + 1].y]);
  }

  // Which square sides have a wall (for furniture standing against one).
  const wallSides = new Set<string>();
  for (const [ax, ay, bx, by] of localWalls) {
    if (ay === by && Number.isInteger(ay)) for (let x = Math.ceil(Math.min(ax, bx)); x < Math.floor(Math.max(ax, bx)); x++) wallSides.add(`h${x},${ay}`);
    else if (ax === bx && Number.isInteger(ax)) for (let y = Math.ceil(Math.min(ay, by)); y < Math.floor(Math.max(ay, by)); y++) wallSides.add(`v${ax},${y}`);
  }

  /** Puts a piece in squares (X, Y, w × h as it stands), turned by a; false if they aren't free or it would cut the room off. */
  const placeAt = (kind: string, X: number, Y: number, w: number, h: number, a: number, r: Box, fw: number, fh: number) => {
    for (let y = Y; y < Y + h; y++) for (let x = X; x < X + w; x++) if (x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h || cellAt(x, y) !== FREE) return false;
    const before = state.slice();
    mark(X, Y, w, h, SOLID);
    if (!passable(r)) {
      state.set(before);
      return false;
    }
    inside.push(tag({ t: 'furniture', kind, x: X + w / 2, y: Y + h / 2, w: fw, h: fh, a }));
    return true;
  };

  /** Whether everything kept clear in a room (doorways, the foot of the stairs) can still be reached. */
  const passable = (r: Box) => {
    const clear: [number, number][] = [];
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (cellAt(x, y) === CLEAR) clear.push([x, y]);
    if (clear.length < 2) return true;
    const seen = new Set([clear[0].join(',')]);
    const todo = [clear[0]];
    while (todo.length) {
      const [x, y] = todo.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        const k = `${nx},${ny}`;
        if (nx < r.x || ny < r.y || nx >= r.x + r.w || ny >= r.y + r.h || seen.has(k) || cellAt(nx, ny) === SOLID) continue;
        seen.add(k);
        todo.push([nx, ny]);
      }
    }
    return clear.every((c) => seen.has(c.join(',')));
  };

  /** Floor decoration, pillars, pews and furniture for one room. */
  const furnish = (r: Room) => {
    const room = r.name;
    // Pillars in big halls (they block movement), in two lines along the room.
    if ((room === 'nave' || room === 'great hall') && Math.min(r.w, r.h) >= 9 && Math.max(r.w, r.h) >= 7) {
      const long = r.h >= r.w;
      const len = long ? r.h : r.w;
      for (let t = 2; t <= len - 3; t += 3) {
        for (const s of [1, (long ? r.w : r.h) - 2]) {
          const X = long ? r.x + s : r.x + t;
          const Y = long ? r.y + t : r.y + s;
          if (cellAt(X, Y) !== FREE) continue;
          mark(X, Y, 1, 1, SOLID);
          if (!passable(r)) {
            mark(X, Y, 1, 1, FREE);
            continue;
          }
          inside.push(tag({ t: 'column', x: X + 0.5, y: Y + 0.5, r: 0.4 }));
          localWalls.push([X, Y, X + 1, Y], [X + 1, Y, X + 1, Y + 1], [X + 1, Y + 1, X, Y + 1], [X, Y + 1, X, Y]);
        }
      }
    }
    if (room === 'nave') {
      // The altar at the back, pews in rows facing it with an aisle down the middle.
      const aw = Math.min(3, r.w - 2);
      if (aw >= 2 && spec.shape !== 'apse') placeAt('altar', r.x + Math.floor((r.w - aw) / 2), r.y + r.h - 1, aw, 1, Math.PI, r, aw, 1);
      const inset = Math.min(r.w, r.h) >= 9 ? 2 : 1;
      const pw = Math.min(3, Math.floor((r.w - inset * 2 - 1) / 2));
      if (pw >= 2) for (let Y = r.y + 2; Y <= r.y + r.h - 4; Y += 2) for (const X of [r.x + inset, r.x + r.w - inset - pw]) placeAt('pew', X, Y, pw, 1, Math.PI, r, pw, 1);
    }
    if (rng.chance(room.includes('bedroom') || room === 'main room' || room === 'great hall' || room === 'nave' ? 0.6 : 0.15) && r.w > 4 && r.h > 4) {
      const w = Math.min(r.w - 2, rng.int(2, 4));
      const h = Math.min(r.h - 2, rng.int(2, 3));
      const X = rng.int(r.x + 1, r.x + r.w - w - 1);
      const Y = rng.int(r.y + 1, r.y + r.h - h - 1);
      const color = rng.pick(RUG_COLORS);
      // Not under a pillar or the stairs.
      let clear = true;
      for (let y = Y; y < Y + h; y++) for (let x = X; x < X + w; x++) if (cellAt(x, y) === SOLID) clear = false;
      if (clear) inside.push(tag({ t: 'rug', x: X + w / 2, y: Y + h / 2, w, h, a: 0, color }));
    }

    /** Chairs round a table (a desk: one, in front), each facing it. */
    const seats = (kind: string, X: number, Y: number, w: number, h: number, turned: boolean) => {
      const spots: [number, number, number][] = [];
      if (kind === 'desk') spots.push(turned ? [X + w, Y, Math.PI / 2] : [X, Y + h, Math.PI]);
      else {
        for (let x = X; x < X + w; x++) spots.push([x, Y - 1, 0], [x, Y + h, Math.PI]);
        for (let y = Y; y < Y + h; y++) spots.push([X - 1, y, -Math.PI / 2], [X + w, y, Math.PI / 2]);
      }
      for (const [x, y, a] of spots) {
        if (x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h || cellAt(x, y) !== FREE || !rng.chance(kind === 'desk' ? 0.9 : 0.6)) continue;
        mark(x, y, 1, 1, SEAT);
        inside.push(tag({ t: 'furniture', kind: 'chair', x: x + 0.5, y: y + 0.5, w: 1, h: 1, a }));
      }
    };

    const place = (kind: string, fw: number, fh: number, atWall: boolean) => {
      for (let tries = 0; tries < 30; tries++) {
        if (atWall) {
          // Its back to a wall: along the room's near, far, right or left side.
          const side = rng.int(0, 3);
          const along = side % 2 === 0 ? r.w : r.h;
          if (fw > along || fh > (side % 2 === 0 ? r.h : r.w)) continue;
          const s = rng.int(0, along - fw);
          const run = Array.from({ length: fw }, (_, i) => i);
          let spot: [number, number, number, number, number, string[]];
          if (side === 0) spot = [r.x + s, r.y, fw, fh, 0, run.map((i) => `h${r.x + s + i},${r.y}`)];
          else if (side === 2) spot = [r.x + s, r.y + r.h - fh, fw, fh, Math.PI, run.map((i) => `h${r.x + s + i},${r.y + r.h}`)];
          else if (side === 1) spot = [r.x + r.w - fh, r.y + s, fh, fw, Math.PI / 2, run.map((i) => `v${r.x + r.w},${r.y + s + i}`)];
          else spot = [r.x, r.y + s, fh, fw, -Math.PI / 2, run.map((i) => `v${r.x},${r.y + s + i}`)];
          const [X, Y, w, h, a, back] = spot;
          if (!back.every((k) => wallSides.has(k))) continue;
          if (placeAt(kind, X, Y, w, h, a, r, fw, fh)) return true;
        } else {
          // Out in the room, a square from the walls; long pieces may stand either way.
          const turned = fw !== fh && rng.chance(0.35);
          const w = turned ? fh : fw;
          const h = turned ? fw : fh;
          if (w + 2 > r.w || h + 2 > r.h) {
            if (turned) continue;
            return false;
          }
          const X = rng.int(r.x + 1, r.x + r.w - w - 1);
          const Y = rng.int(r.y + 1, r.y + r.h - h - 1);
          if (!placeAt(kind, X, Y, w, h, turned ? Math.PI / 2 : 0, r, fw, fh)) continue;
          if (kind === 'table' || kind === 'long table' || kind === 'desk') seats(kind, X, Y, w, h, turned);
          return true;
        }
      }
      return false;
    };

    for (const [kind, fw0, fh, atWall] of FURNITURE[room] ?? []) {
      // Tables too long for the room are made a square or two shorter.
      for (let fw = fw0; fw >= Math.max(1, fw0 - (kind.includes('table') ? 2 : 0)); fw--) if (place(kind, fw, fh, !!atWall)) break;
    }
  };

  // ---- floors and furniture, room by room ----
  for (const r of rooms) {
    inside.push(tag({ t: 'floor', poly: [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }], room: r.name, material: MATERIAL[r.name] ?? 'wood' }));
    if (bay) {
      // The piece of the bay this room opens onto: the same floor.
      const side = bayPart!.bay!.side;
      const touches = side === 'right' ? r.x + r.w === bay.c.x : side === 'left' ? r.x === bay.c.x : r.y + r.h === bay.c.y;
      const [lo, hi] = side === 'back' ? [r.x, r.x + r.w] : [r.y, r.y + r.h];
      if (touches && hi > bay.lo + 1e-9 && lo < bay.hi - 1e-9) {
        const axis = side === 'back' ? { x: 1, y: 0 } : { x: 0, y: 1 };
        const piece = clipHalf(clipHalf(bay.pts, { x: lo * axis.x, y: lo * axis.y }, axis), { x: hi * axis.x, y: hi * axis.y }, { x: -axis.x, y: -axis.y });
        if (piece.length >= 3) inside.push(tag({ t: 'floor', poly: piece, room: r.name, material: MATERIAL[r.name] ?? 'wood' }));
      }
    }
    if (r.open) {
      // A chancel: the altar against its back wall.
      const aw = Math.min(3, r.w - 2);
      if (r.y >= D && aw >= 2) placeAt('altar', r.x + Math.floor((r.w - aw) / 2), r.y + r.h - 1, aw, 1, Math.PI, r, aw, 1);
      continue;
    }
    inside.push(tag({ t: 'label', x: r.x + r.w / 2, y: r.y + r.h / 2, text: r.name }));
    furnish(r);
  }

  // ---- windows along the outside, one square wide, between the doors and inside walls ----
  if (spec.type !== 'ruin' && spec.type !== 'farm') {
    for (const l of loops) {
      for (let i = 0; i < l.length; i++) {
        const a = l[i];
        const b = l[(i + 1) % l.length];
        const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
        if (len < 3 || (a.x !== b.x && a.y !== b.y)) continue;
        const dx = Math.sign(b.x - a.x);
        const dy = Math.sign(b.y - a.y);
        for (let s = 1.5; s <= len - 1.5; s += rng.int(3, 4)) {
          const p = { x: a.x + dx * s, y: a.y + dy * s };
          if (doorsAt.some((d) => Math.hypot(d.x - p.x, d.y - p.y) < 2) || innerEnds.some((e) => Math.hypot(e.x - p.x, e.y - p.y) < 1)) continue;
          inside.push(tag({ t: 'window', x: p.x, y: p.y, a: dx ? 0 : Math.PI / 2, w: 1 }));
        }
      }
    }
    // Bays have windows all round (round ends: every other stretch of wall).
    if (bay) {
      for (let k = 0; k < bay.pts.length - 1; k++) {
        const a = bay.pts[k];
        const b = bay.pts[k + 1];
        const p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (Math.hypot(b.x - a.x, b.y - a.y) < 1.05 || (bay.pts.length > 5 && k % 2 === 0) || bayCuts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.8)) continue;
        inside.push(tag({ t: 'window', x: p.x, y: p.y, a: Math.atan2(b.y - a.y, b.x - a.x), w: 1 }));
      }
    }
  }

  if (spec.ruined) {
    for (let i = 0; i < 6; i++) inside.push(tag({ t: 'debris', x: rng.int(1, W - 2) + 0.5, y: rng.int(1, D - 2) + 0.5, r: rng.range(0.3, 0.8) }));
  }

  // ---- everything into the world ----
  // At an angle, no wall or door may run (almost) through the middle of a square: a token
  // standing on a wall's line could step off it either side (the map keeps two decimal
  // places). Nudge the building a few hundredths of a square until none does.
  if (!frame.grid) {
    const lines = [
      ...localWalls,
      ...inside.flatMap((f) => (f.t === 'door' ? [[f.x - (Math.cos(f.a) * f.w) / 2, f.y - (Math.sin(f.a) * f.w) / 2, f.x + (Math.cos(f.a) * f.w) / 2, f.y + (Math.sin(f.a) * f.w) / 2]] : [])),
    ];
    const tooNear = () =>
      lines.some(([ax, ay, bx, by]) => {
        const a = toWorld({ x: ax, y: ay });
        const b = toWorld({ x: bx, y: by });
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy || 1;
        for (let y = Math.floor(Math.min(a.y, b.y) - 0.5) + 0.5; y <= Math.max(a.y, b.y) + 0.5; y++)
          for (let x = Math.floor(Math.min(a.x, b.x) - 0.5) + 0.5; x <= Math.max(a.x, b.x) + 0.5; x++) {
            const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2));
            if (Math.hypot(x - a.x - dx * t, y - a.y - dy * t) < 0.015) return true;
          }
        return false;
      });
    const steps = [0, ...Array.from({ length: 10 }, (_, k) => [(k + 1) * 0.03, -(k + 1) * 0.03]).flat()];
    search: for (const sy of steps)
      for (const sx of steps) {
        shift = { x: sx, y: sy };
        if (!tooNear()) break search;
      }
  }
  const world = (f: Feature): Feature => {
    switch (f.t) {
      case 'floor':
        return { ...f, poly: f.poly.map(toWorld) };
      case 'door':
      case 'window':
      case 'furniture':
      case 'rug':
      case 'stairs':
        return { ...f, ...toWorld(f), a: dirWorld(f.a) };
      case 'column':
      case 'debris':
      case 'label':
        return { ...f, ...toWorld(f) };
      default:
        return f;
    }
  };
  const shown = parts.filter((p) => !p.bay || bay);
  const worldParts: BuildingPart[] = shown.map((p) => {
    const at = toWorld({ x: p.x + p.w / 2, y: p.y + p.h / 2 });
    // (A bay's circle is the one inside its straight stretches of wall: what's in it is indoors.)
    const inner = p.bay ? r2(p.w * Math.cos(Math.PI / (2 * p.bay.segs)) - 0.01) : 0;
    return p.bay ? { x: r2(at.x), y: r2(at.y), w: inner, h: inner, a: angleU, round: true } : { x: r2(at.x), y: r2(at.y), w: p.w, h: p.h, a: angleU };
  });
  const walls = localWalls.map(([ax, ay, bx, by]) => {
    const a = toWorld({ x: ax, y: ay });
    const b = toWorld({ x: bx, y: by });
    return [r2(a.x), r2(a.y), r2(b.x), r2(b.y)];
  });
  const building: Extract<Feature, { t: 'building' }> = {
    t: 'building',
    id,
    poly: frame.main.map((p) => ({ x: p.x + shift.x, y: p.y + shift.y })),
    type: spec.type,
    roof: spec.roof,
    parts: worldParts,
    walls,
    ...(spec.label ? { label: spec.label } : {}),
    ...(spec.ruined ? { ruined: true } : {}),
    ...(spec.seed !== undefined ? { spec: { seed: spec.seed, c: toWorld({ x: W / 2, y: D / 2 }), u, n, W, D, shape: spec.shape } } : {}),
  };
  // A spot inside (in the building's own frame) as the nearest square centre still in the
  // same part of the building (where the stairs' way up or down is marked).
  const onSquareInside = (q: Point): Point => {
    const w = toWorld(q);
    if (frame.grid) return w;
    const o0 = toWorld({ x: 0, y: 0 });
    let best = w;
    let bestD = Infinity;
    for (let j = -2; j <= 2; j++)
      for (let i = -2; i <= 2; i++) {
        const p = { x: Math.floor(w.x) + 0.5 + i, y: Math.floor(w.y) + 0.5 + j };
        const lx = (p.x - o0.x) * u.x + (p.y - o0.y) * u.y;
        const ly = (p.x - o0.x) * n.x + (p.y - o0.y) * n.y;
        const d = Math.hypot(p.x - w.x, p.y - w.y);
        if (d < bestD && Math.abs(lx - q.x) <= 1.2 && Math.abs(ly - q.y) <= 1.2 && covered(Math.floor(lx), Math.floor(ly))) {
          bestD = d;
          best = p;
        }
      }
    return best;
  };
  const fx = frontX + 0.5;
  // The way in: the square centre nearest to a square and a half in front of the door (when
  // the building is at an angle, the square centres don't line up with its walls).
  const want = toWorld({ x: frontX + doorWidth / 2, y: -1.5 });
  const o = toWorld({ x: 0, y: 0 });
  let front = toWorld({ x: fx, y: -1.5 });
  if (!frame.grid) {
    let best = Infinity;
    for (let j = -3; j <= 3; j++)
      for (let i = -3; i <= 3; i++) {
        const p = { x: Math.floor(want.x) + 0.5 + i, y: Math.floor(want.y) + 0.5 + j };
        const lx = (p.x - o.x) * u.x + (p.y - o.y) * u.y;
        const ly = (p.x - o.x) * n.x + (p.y - o.y) * n.y;
        const d = Math.hypot(p.x - want.x, p.y - want.y);
        if (ly >= -2.4 && ly <= -0.8 && lx >= frontX - 0.4 && lx <= frontX + doorWidth + 0.4 && d < best) {
          best = d;
          front = p;
        }
      }
  }
  return {
    building,
    inside: inside.map(world),
    door: { at: toWorld({ x: frontX + doorWidth / 2, y: 0 }), outside: toWorld({ x: fx, y: -0.5 }), inside: toWorld({ x: fx, y: 0.5 }), front },
    ...(cellar ? { cellar: onSquareInside(cellar) } : {}),
    ...(stairs ? { upstairs: onSquareInside(stairs) } : {}),
    footprint: shown.map((p) => frame.corners(p).map((q) => ({ x: q.x + shift.x, y: q.y + shift.y }))),
  };
}

/** Moves a feature by (dx, dy). */
export function shiftFeature(f: Feature, dx: number, dy: number): Feature {
  const sp = (p: Point) => ({ x: r2(p.x + dx), y: r2(p.y + dy) });
  switch (f.t) {
    case 'building':
      return { ...f, poly: f.poly.map(sp), ...(f.parts ? { parts: f.parts.map((p) => ({ ...p, ...sp(p) })) } : {}), ...(f.walls ? { walls: f.walls.map(([a, b, c, d]) => [r2(a + dx), r2(b + dy), r2(c + dx), r2(d + dy)]) } : {}) };
    case 'floor':
    case 'puddle':
    case 'field':
    case 'rock':
    case 'square':
    case 'patch':
      return { ...f, poly: f.poly.map(sp) };
    case 'road':
    case 'water':
    case 'fence':
    case 'rail':
    case 'cliff':
      return { ...f, pts: f.pts.map(sp) };
    case 'bridge':
      return { ...f, a: sp(f.a), b: sp(f.b) };
    case 'cells':
      return f;
    default:
      return { ...f, ...sp(f) };
  }
}
