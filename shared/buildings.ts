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
import type { BuildingPart, BuildingType, Feature, Boards, FloorMaterial, Roof } from './places.ts';
import { makeRng, type Rng } from './random.ts';
import { pointInPoly, r2, traceOutlines } from './shapes.ts';
import { CLEAR, Kit, SOLID, TALL, yard, type Grid, type OuterEdge } from './furnish.ts';
import { altar, chapel, furnishBay, furnishRoom, homeOf } from './rooms.ts';
import { hashKey } from './art.ts';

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
  /** A lean-to (an outshot built against a wall later: a store, a woodshed), on that side of the main part; one storey. */
  lean?: 'left' | 'right' | 'back';
}

/**
 * A corner cut off at 45 degrees (local): the corner p, the walls' directions from it (e1 along
 * the wall before it, e2 the one after), and how far along each the cut starts. Cuts are a square
 * and a half or two and a half long, so the cut wall runs between square centres, never through one.
 */
interface Cut {
  p: Point;
  e1: Point;
  e2: Point;
  c: number;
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
  /** How well off the people in it are (else from its size and its random numbers). */
  wealth?: 'poor' | 'rich';
  /** Its own random numbers: the same seed makes the same shape (for the floor above). */
  seed?: number;
  /** Stairs up to a floor above. */
  upstairs?: boolean;
  /** Things against its outside walls (a building standing alone: villages dress their own yards). */
  yard?: boolean;
  /** Make the floor above instead of the ground floor. */
  floor?: 'upper';
  /** An inn where bards and rogues learn: a stage and a back room. */
  school?: boolean;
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
  /** What the people in it live by (a shop: what it sells). */
  trade: string;
  /** Where its fires are, for the chimneys over them. */
  fires: Point[];
  /** Outlines of the pieces, for keeping other things away. */
  footprint: Point[][];
  /** Those of them that are lean-tos (one storey, built into the yard behind). */
  leans?: Point[][];
  /** With `yard`: what stands against its outside walls (not tied to the building). */
  outside?: Feature[];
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
  library: ['library', 'circle room'],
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
  library: ['study'],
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

/**
 * A building's standing, from its kind and size: a roadside alehouse or a cottage is rough, a
 * town's big tavern, a hall or a keep fine; floors follow it (see floorOf).
 */
function standingOf(type: BuildingType, W: number, D: number): 'rough' | 'plain' | 'fine' {
  const a = W * D;
  if (type === 'farm' || type === 'stable' || type === 'ruin' || type === 'mill') return 'rough';
  if (type === 'hall' || type === 'keep' || type === 'temple' || type === 'library') return 'fine';
  if (type === 'inn') return a < 110 ? 'rough' : a >= 180 ? 'fine' : 'plain';
  return a < 45 ? 'rough' : a >= 90 ? 'fine' : 'plain';
}

/**
 * A room's floor by what happens there and the building's standing, never just for variety:
 * flagstones where barrels and wet work are (kitchens of plain places, stores, cellars), a tiled
 * kitchen in a fine place, packed earth in barns and stables; rough planks in a rough place,
 * boards in a plain one, parquet in a fine one's main rooms and wide boards in its others.
 */
function floorOf(type: BuildingType, room: string, standing: 'rough' | 'plain' | 'fine'): { material: FloorMaterial; boards?: Boards } {
  let material = MATERIAL[room] ?? 'wood';
  // (a kitchen: brick laid herringbone, warm and easy to scrub; flagstones in a rough place)
  if (room === 'kitchen') material = standing === 'rough' ? 'flag' : 'brick';
  if (room === 'storeroom' && standing !== 'rough') material = 'flag';
  // (round a smithy's open fire: square slabs, black with soot: client/src/board/indoor.ts)
  if (type === 'smithy' && room === 'forge') material = 'tile';
  if (material !== 'wood') return { material };
  const main = room === 'common room' || room === 'great hall' || room === 'shop floor' || room === 'main room' || room === "lord's chamber";
  // (a home's bedroom has other boards than the room one lives in)
  if (type === 'house' && !main) return { material, boards: standing === 'plain' ? 'planks' : 'wood2' };
  return { material, boards: standing === 'rough' ? 'planks' : standing === 'fine' ? (main ? 'wood4' : 'wood2') : 'wood' };
}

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
  pantry: 'flag',
  woodshed: 'earth',
};

/** Rooms that get most of their part (the rest is split between the others). */
const BIG_ROOMS = new Set(['common room', 'nave', 'great hall', 'shop floor', 'forge', 'mill floor', 'stable', 'main room', 'library']);

/**
 * Which shape suits a kind of building (some variety, more for richer places). No courtyard U
 * any more (it read as a drawn box, not a building); old maps may still have one.
 */
export function pickShape(rng: Rng, type: BuildingType): Shape {
  const r = rng();
  switch (type) {
    case 'temple':
      return r < 0.45 ? 'cross' : r < 0.85 ? 'apse' : 'tower';
    case 'inn':
      return r < 0.45 ? 'L' : r < 0.7 ? 'T' : r < 0.9 ? 'bay' : 'rect';
    case 'hall':
      return r < 0.35 ? 'tower' : r < 0.7 ? 'T' : 'L';
    case 'farm':
      return r < 0.5 ? 'L' : r < 0.8 ? 'rect' : 'bay';
    case 'smithy':
      return r < 0.5 ? 'L' : 'rect';
    case 'shop':
      return r < 0.4 ? 'L' : r < 0.65 ? 'rect' : r < 0.85 ? 'bay' : 'round';
    case 'ruin':
      return r < 0.7 ? 'rect' : 'L';
    case 'keep':
      return r < 0.5 ? 'tower' : r < 0.8 ? 'T' : 'L';
    case 'stable':
      return r < 0.6 ? 'L' : 'rect';
    case 'mill':
    case 'tower':
    case 'library':
      return 'rect';
    default:
      return r < 0.3 ? 'rect' : r < 0.55 ? 'L' : r < 0.65 ? 'T' : r < 0.7 ? 'tower' : r < 0.85 ? 'bay' : 'round';
  }
}

/** The pieces of a shape, in the building's own frame (whole squares). Uses the same random numbers on every floor. */
function partsFor(rng: Rng, spec: BuildingSpec, W: number, D: number): LocalPart[] {
  const { type } = spec;
  const upper = spec.floor === 'upper';
  const names = (upper && UPPER_ROOMS[type]) || (spec.school && !upper ? ['common room', 'kitchen', 'back room', 'bedroom', 'storeroom'] : ROOMS[type]);
  const extra = [...((upper && UPPER_WING_ROOMS[type]) || WING_ROOMS[type])];
  const wingRooms = () => [extra.shift() ?? names[names.length - 1]];
  const main: LocalPart = { x: 0, y: 0, w: W, h: D, rooms: names };
  const side = rng.chance(0.5) ? 1 : -1;
  switch (spec.shape) {
    case 'L': {
      // A wing out the back, built on later: narrower than the house, flush with a side or a
      // square or two in from it, a room or two deep.
      const ww = Math.max(3, Math.min(W - 2, Math.round(W * rng.range(0.4, 0.7))));
      const wd = Math.max(3, Math.round(D * rng.range(0.4, 0.85)));
      const inset = W - ww >= 3 && rng.chance(0.35) ? rng.int(1, Math.min(2, W - ww - 2)) : 0;
      return [main, { x: side > 0 ? W - ww - inset : inset, y: D, w: ww, h: wd, rooms: wingRooms() }];
    }
    case 'T': {
      // A back wing off the middle, never quite centred.
      const ww = Math.max(3, Math.min(W - 2, Math.round(W * rng.range(0.3, 0.5))));
      const slack = W - ww;
      let x = Math.round(slack / 2 + rng.range(0.15, 0.4) * slack * side);
      if (slack >= 4) x = Math.max(1, Math.min(slack - 1, x));
      else x = Math.max(0, Math.min(slack, x));
      const wd = Math.max(3, Math.round(D * rng.range(0.4, 0.8)));
      return [main, { x, y: D, w: ww, h: wd, rooms: wingRooms() }];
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
      const bayPart: LocalPart = { ...box, w: 2 * r, h: 2 * r, rooms: [], bay: { side: onBack ? 'back' : side > 0 ? 'right' : 'left', segs } };
      // (a bay on a side often has a short back wing on the other side)
      if (!onBack && spec.shape === 'bay' && type !== 'temple' && W >= 7 && rng.chance(0.5)) {
        const ww = Math.max(3, Math.min(W - 3, Math.round(W * rng.range(0.35, 0.6))));
        const wd = Math.max(3, Math.round(D * rng.range(0.35, 0.7)));
        return [main, { x: side > 0 ? 0 : W - ww, y: D, w: ww, h: wd, rooms: wingRooms() }, bayPart];
      }
      return [main, bayPart];
    }
    default:
      return [main];
  }
}

type Box = { x: number; y: number; w: number; h: number };

/** How often a kind of building has corners cut (the chance of any, and at most how many). */
const CUTS: Partial<Record<BuildingType, [number, number]>> = {
  inn: [0.85, 2],
  house: [0.55, 2],
  shop: [0.6, 2],
  hall: [0.6, 2],
  smithy: [0.45, 1],
  farm: [0.35, 1],
  stable: [0.25, 1],
  temple: [0.7, 2],
  ruin: [0.3, 1],
};
/** How often a kind of building has a lean-to, and what goes in one (the first ones fit a narrow one). */
const LEANS: Partial<Record<BuildingType, [number, string[]]>> = {
  inn: [0.65, ['woodshed', 'pantry', 'storeroom']],
  house: [0.45, ['woodshed', 'pantry', 'storeroom']],
  shop: [0.5, ['woodshed', 'storeroom']],
  smithy: [0.55, ['woodshed', 'storeroom']],
  farm: [0.5, ['woodshed', 'storeroom']],
  hall: [0.3, ['woodshed', 'storeroom']],
  stable: [0.35, ['woodshed', 'tack room']],
};
/** Kinds that usually stand apart, so a lean-to may go on a side wall too (not only the back). */
const LEAN_SIDES = new Set<BuildingType>(['inn', 'smithy', 'farm', 'stable', 'hall']);

const overlapsBox = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * What makes a building less of a box, decided from the shape alone (the same on every floor):
 * corners cut off at 45 degrees (the front corners of an inn as often as not, an apse's back
 * corners), away from the stairs, a bay and the doorway, and lean-tos against the main part's back
 * or side walls (ground floor only: `leans` are left off the floor above by the caller).
 */
function trimsFor(rng: Rng, spec: BuildingSpec, parts: LocalPart[], W: number, D: number, doorWidth: number): { cuts: Cut[]; leans: LocalPart[] } {
  const { type } = spec;
  const boxes = parts.filter((p) => !p.bay);
  const bayPart = parts.find((p) => p.bay);
  const main = boxes[0];
  const covered = (X: number, Y: number) => boxes.some((p) => X >= p.x && X < p.x + p.w && Y >= p.y && Y < p.y + p.h);
  const x0 = Math.min(...boxes.map((p) => p.x));
  const y0 = Math.min(...boxes.map((p) => p.y));
  const x1 = Math.max(...boxes.map((p) => p.x + p.w));
  const y1 = Math.max(...boxes.map((p) => p.y + p.h));
  const loops = traceOutlines(x1 - x0, y1 - y0, (gx, gy) => covered(gx + x0, gy + y0)).map((l) => l.map((p) => ({ x: p.x + x0, y: p.y + y0 })));
  // (where stairs may go on any floor: up in the main part's back corner, down to a cellar)
  const sx = bayPart?.bay?.side === 'right' ? 0 : W - 1;
  const back = boxes.length > 1 && !boxes[boxes.length - 1].open && boxes[boxes.length - 1].rooms[0] !== 'tower room' ? boxes[boxes.length - 1] : main;
  const keep: Point[] = [
    { x: sx + 0.5, y: D - 1 },
    { x: (back === main && sx === back.x ? back.x + 1 : back.x) + 0.5, y: back.y + back.h - 1 },
  ];
  const bayC = bayPart ? { x: bayPart.x + bayPart.w / 2, y: bayPart.y + bayPart.h / 2, r: bayPart.w / 2 } : null;
  const tower = boxes.find((p) => p.rooms[0] === 'tower room');
  const cuts: Cut[] = [];
  const [chance, most] = CUTS[type] ?? [0, 0];
  if (spec.shape !== 'cross' && rng.chance(chance)) {
    type Corner = { p: Point; a: Point; b: Point; la: number; lb: number };
    const corners: Corner[] = [];
    for (const l of loops) {
      for (let i = 0; i < l.length; i++) {
        const a = l[(i + l.length - 1) % l.length];
        const p = l[i];
        const b = l[(i + 1) % l.length];
        if ((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x) <= 0) continue; // not a corner that sticks out
        const near = (q: Point, d: number) => Math.hypot(q.x - p.x, q.y - p.y) < d;
        if (keep.some((q) => near(q, 3.6)) || (bayC && near(bayC, bayC.r + 3.5))) continue;
        if (tower && p.x >= tower.x - 1 && p.x <= tower.x + tower.w + 1 && p.y >= tower.y - 1 && p.y <= tower.y + tower.h + 1) continue;
        // (a church's only at the back of its apse)
        if (type === 'temple' && !(spec.shape === 'apse' && p.y > D)) continue;
        corners.push({ p, a, b, la: Math.hypot(a.x - p.x, a.y - p.y), lb: Math.hypot(b.x - p.x, b.y - p.y) });
      }
    }
    // (what's left of each wall once its corners are cut: at least two squares; the front, room for the door)
    const used = new Map<string, number>();
    const key = (p: Point, q: Point) => (p.x < q.x || (p.x === q.x && p.y < q.y) ? `${p.x},${p.y},${q.x},${q.y}` : `${q.x},${q.y},${p.x},${p.y}`);
    const need = (p: Point, q: Point) => (p.y === 0 && q.y === 0 ? doorWidth + 4 : 2);
    // (an inn or a shop has one of its front corners cut first, as often as not; then any corner)
    const shuffled = rng.shuffle(corners);
    const front = type === 'inn' || type === 'shop' ? shuffled.find((k) => k.p.y === 0) : undefined;
    const order = front ? [front, ...shuffled.filter((k) => k !== front)] : shuffled;
    const n = rng.int(1, most);
    for (const k of order) {
      if (cuts.length >= n) break;
      // (a long cut only where the big room is, at the main part's front right, so small rooms keep their floor)
      const big = Math.min(k.la, k.lb) >= 9 && k.p.x === W && k.p.y === 0 && W >= D && BIG_ROOMS.has(ROOMS[type][0]);
      const c = big && rng.chance(0.7) ? 2.5 : 1.5;
      const ka = key(k.a, k.p);
      const kb = key(k.p, k.b);
      if (k.la - (used.get(ka) ?? 0) - c < need(k.a, k.p) || k.lb - (used.get(kb) ?? 0) - c < need(k.p, k.b)) continue;
      used.set(ka, (used.get(ka) ?? 0) + c);
      used.set(kb, (used.get(kb) ?? 0) + c);
      const unit = (q: Point) => ({ x: Math.sign(q.x - k.p.x), y: Math.sign(q.y - k.p.y) });
      cuts.push({ p: k.p, e1: unit(k.a), e2: unit(k.b), c });
    }
  }
  // Lean-tos: against a free stretch of the main part's back wall (or a side, for a building that
  // stands apart), flush with a corner or the wing, or well clear of them; never on a cut corner.
  const leans: LocalPart[] = [];
  const [lchance, rooms] = LEANS[type] ?? [0, []];
  const cutAt = (x: number, y: number) => cuts.some((c) => c.p.x === x && c.p.y === y);
  const count = rng.chance(lchance) ? (type === 'inn' && rng.chance(0.35) ? 2 : 1) : 0;
  for (let i = 0; i < count; i++) {
    const deep = rng.pick([2, 3, 3]);
    const sides = LEAN_SIDES.has(type) && rng.chance(0.45) ? rng.shuffle(['left', 'right', 'back'] as const) : (['back'] as const);
    let done = false;
    for (const s of sides) {
      if (done) break;
      // The wall's free stretches (in t along it), not covered by any part or the bay.
      const len = s === 'back' ? W : D;
      const at = (t: number, depth: number, L: number): Box => (s === 'back' ? { x: t, y: D, w: L, h: depth } : s === 'right' ? { x: W, y: t, w: depth, h: L } : { x: -depth, y: t, w: depth, h: L });
      const free: number[] = [];
      for (let t = 0; t < len; t++) {
        const cell = at(t, 1, 1);
        free.push(boxes.some((p) => overlapsBox(p, cell)) || leans.some((p) => overlapsBox(p, cell)) || (bayPart && overlapsBox(bayPart, { x: cell.x - 0.5, y: cell.y - 0.5, w: 2, h: 2 })) ? 0 : 1);
      }
      const runs: [number, number][] = [];
      for (let t = 0; t < len; t++) if (free[t] && (t === 0 || !free[t - 1])) runs.push([t, free.indexOf(0, t) < 0 ? len : free.indexOf(0, t)]);
      const options: Box[] = [];
      for (let [lo, hi] of runs) {
        // (the ends of the wall: a cut corner there keeps it clear; on a side, clear of the front)
        const end = (t: number) => (s === 'back' ? { x: t, y: D } : { x: s === 'right' ? W : 0, y: t });
        if (cutAt(end(lo).x, end(lo).y)) lo += 3;
        if (cutAt(end(hi).x, end(hi).y)) hi -= 3;
        if (s !== 'back') lo = Math.max(lo, 2);
        for (let L = Math.min(5, hi - lo); L >= 3; L--) {
          const starts = Array.from({ length: hi - lo - L + 1 }, (_, k) => lo + k).filter((t) => t === lo || t === hi - L || (t >= lo + 2 && t + L <= hi - 2));
          for (const t of starts) {
            const b = at(t, deep, L);
            if (![...boxes, ...leans].some((p) => overlapsBox(p, b)) && !(bayPart && overlapsBox(bayPart, b))) options.push(b);
          }
          if (options.length) break;
        }
      }
      if (!options.length) continue;
      const b = rng.pick(options);
      const room = deep === 2 ? rooms[0] : rng.pick(rooms);
      leans.push({ ...b, rooms: [room], lean: s });
      done = true;
    }
  }
  return { cuts, leans };
}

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
function quarter(a: number) {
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
  // A piece turned by a has its back towards (sin a, -cos a): the world angle with its back the same way.
  const mirrored = u.x * n.y - u.y * n.x < 0;
  const backWorld = (a: number, keep = false) => {
    const bx = Math.sin(a);
    const by = -Math.cos(a);
    const w = Math.atan2(bx * u.x + by * n.x, -(bx * u.y + by * n.y));
    return keep ? Math.round(w * 1000) / 1000 : turn(w);
  };
  // (Its shape has random numbers of its own, from its seed, the same on every floor: changing
  // the rooms or the furniture never moves a wall.)
  const base = `${spec.seed ?? `${id}@${Math.round(spec.c.x * 10)},${Math.round(spec.c.y * 10)}`}`;
  const srng = makeRng(hashKey(`${base}:shape`));
  const doorWidth = spec.type === 'inn' || spec.type === 'hall' || spec.type === 'temple' || spec.type === 'keep' ? 2 : 1;
  const parts = partsFor(srng, spec, W, D);
  const { cuts, leans } = trimsFor(srng, spec, parts, W, D, doorWidth);
  // (a lean-to is one storey: none on the floor above, nor on a ruin)
  if (!upper && !spec.ruined) parts.push(...leans);
  const main = parts[0];
  const inside: Feature[] = [];
  const localWalls: number[][] = [];
  const doorsAt: Point[] = []; // local centres of doorways
  const innerEnds: Point[] = []; // local, where inside walls meet the outside
  const tag = <T extends Feature>(f: T): T => ({ ...f, bid: id });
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

  // ---- cut corners: the corner of the outline replaced by a wall at 45 degrees; the squares it
  // cuts into hold nothing (nothing stands against a wall at an angle) ----
  const sq = (k: Cut, i: number, j: number) => ({ X: Math.min(k.p.x + k.e1.x * i + k.e2.x * j, k.p.x + k.e1.x * (i + 1) + k.e2.x * (j + 1)), Y: Math.min(k.p.y + k.e1.y * i + k.e2.y * j, k.p.y + k.e1.y * (i + 1) + k.e2.y * (j + 1)) });
  for (const k of cuts) {
    for (const l of loops) {
      const i = l.findIndex((q) => q.x === k.p.x && q.y === k.p.y);
      if (i < 0) continue;
      l.splice(i, 1, { x: k.p.x + k.e1.x * k.c, y: k.p.y + k.e1.y * k.c }, { x: k.p.x + k.e2.x * k.c, y: k.p.y + k.e2.y * k.c });
    }
    for (let i = 0; i < 3; i++) for (let j = 0; i + j < k.c; j++) mark(sq(k, i, j).X, sq(k, i, j).Y, 1, 1, SOLID);
  }
  /** The part of an inside wall (axis-aligned) that isn't cut off with a corner; null when none is left. */
  const clipCuts = (w: number[]): number[] | null => {
    let [ax, ay, bx, by] = w;
    for (const k of cuts) {
      const nx = k.e1.x + k.e2.x;
      const ny = k.e1.y + k.e2.y;
      const off = (x: number, y: number) => {
        const dx = x - k.p.x;
        const dy = y - k.p.y;
        return dx * k.e1.x + dy * k.e1.y >= -1e-9 && dx * k.e2.x + dy * k.e2.y >= -1e-9 ? dx * nx + dy * ny - k.c : 1;
      };
      const sa = off(ax, ay);
      const sb = off(bx, by);
      if (sa < 0 && sb < 0) return null;
      if (sa < 0 || sb < 0) {
        // (where it meets the cut wall)
        const t = Math.abs(bx - ax) + Math.abs(by - ay);
        const dirx = Math.sign(bx - ax);
        const diry = Math.sign(by - ay);
        const along = (k.c - ((ax - k.p.x) * nx + (ay - k.p.y) * ny)) / (dirx * nx + diry * ny || 1);
        const q = { x: ax + dirx * Math.max(0, Math.min(t, along)), y: ay + diry * Math.max(0, Math.min(t, along)) };
        if (sa < 0) [ax, ay] = [q.x, q.y];
        else [bx, by] = [q.x, q.y];
      }
    }
    return [ax, ay, bx, by];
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
    const core = boxes.filter((p) => !p.lean);
    const last = core[core.length - 1];
    const back = core.length > 1 && !last.open && last.rooms[0] !== 'tower room' ? last : main;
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
    const ks = Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i)
      .filter((k) => Array.from({ length: doorWidth }, (_, i) => cellAt(k + i, 0)).every((c) => c !== SOLID))
      .sort((a, b) => Math.abs(a + doorWidth / 2 - W / 2) - Math.abs(b + doorWidth / 2 - W / 2));
    const k = ks.find((k) => touching.every((x) => x <= k - 1 || x >= k + doorWidth + 1)) ?? ks.find((k) => touching.every((x) => x <= k || x >= k + doorWidth)) ?? lo;
    frontX = k;
    mark(k, 0, doorWidth, 1, CLEAR);
    // (and room to come in: the squares round the inside of the door stay free of furniture)
    for (let y = 0; y <= 1; y++) for (let x = k - 1; x <= k + doorWidth; x++) if (covered(x, y) && cellAt(x, y) === 0) mark(x, y, 1, 1, CLEAR);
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
    const pieces = horizontal ? [[e[0], e[1], e[0] + t - g, e[1]], [e[0] + t + 1 + g, e[1], e[2], e[3]]].filter((w) => w[2] > w[0] + 1e-9) : [[e[0], e[1], e[0], e[1] + t - g], [e[0], e[1] + t + 1 + g, e[2], e[3]]].filter((w) => w[3] > w[1] + 1e-9);
    for (const w of pieces) {
      const kept = clipCuts(w);
      if (kept && Math.abs(kept[2] - kept[0]) + Math.abs(kept[3] - kept[1]) > 1e-6) localWalls.push(kept);
    }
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

  // ---- where windows would go along the outside, one square wide, between the doors and inside
  // walls: rooms are furnished round them ----
  const outer = new Set<string>();
  const wanted: { a: Point; dx: number; dy: number; s: number; ok: (t: number) => boolean }[] = [];
  const windows = new Set<string>();
  for (const l of loops) {
    for (let i = 0; i < l.length; i++) {
      const a = l[i];
      const b = l[(i + 1) % l.length];
      if (a.x !== b.x && a.y !== b.y) continue;
      const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      const dx = Math.sign(b.x - a.x);
      const dy = Math.sign(b.y - a.y);
      const at = (t: number) => ({ x: a.x + dx * t, y: a.y + dy * t });
      const side = (t: number) => (dx ? `h${Math.floor(at(t).x)},${a.y}` : `v${a.x},${Math.floor(at(t).y)}`);
      for (let t = 0.5; t < len; t++) outer.add(side(t));
      if (spec.type === 'ruin' || spec.type === 'farm' || len < 3) continue;
      const ok = (t: number) => {
        const p = at(t);
        return t >= 1.5 && t <= len - 1.5 && !doorsAt.some((d) => Math.hypot(d.x - p.x, d.y - p.y) < 2) && !innerEnds.some((e) => Math.hypot(e.x - p.x, e.y - p.y) < 1);
      };
      // (a wall that ends at a cut corner starts half way along a square: windows stay in the middle of one)
      const s0 = Number.isInteger(dx ? a.x : a.y) ? 1.5 : 2;
      for (let s = s0; s <= len - 1.5; s += rng.int(3, 4)) {
        if (!ok(s)) continue;
        wanted.push({ a, dx, dy, s, ok });
        windows.add(side(s));
      }
    }
  }

  // ---- floors and furniture, room by room ----
  // (Furniture has random numbers of its own, one stream per room: changing what goes in a
  // room never moves a wall, a window, the next room's things or the village around.)
  const tilts = new WeakMap<Feature, number>();
  const grid: Grid = {
    cellAt,
    mark,
    wallSides,
    outer,
    windows,
    mirrored,
    add: (f, tilt) => {
      const t = tag(f);
      inside.push(t);
      if (tilt) tilts.set(t, tilt);
      return t;
    },
    setTilt: (f, tilt) => tilts.set(f, tilt),
    column: (X, Y) => {
      inside.push(tag({ t: 'column', x: X + 0.5, y: Y + 0.5, r: 0.4 }));
      localWalls.push([X, Y, X + 1, Y], [X + 1, Y, X + 1, Y + 1], [X + 1, Y + 1, X, Y + 1], [X, Y + 1, X, Y]);
    },
  };
  const home = homeOf(makeRng(hashKey(`${base}:home`)), spec.type, W * D, spec.wealth, rooms.map((r) => r.name));
  if (spec.school) home.school = true;
  // (upstairs not the same rugs again)
  if (upper) home.rugs.reverse();
  const standing = spec.type === 'house' ? (['rough', 'plain', 'fine'] as const)[home.wealth] : standingOf(spec.type, W, D);
  const furnishSeed = `${base}:${upper ? 'up' : 'down'}`;
  // (each doorway of a room, and the room beyond it)
  const onEdge = (d: Point, b: Box) => d.x >= b.x && d.x <= b.x + b.w && d.y >= b.y && d.y <= b.y + b.h;
  const kitFor = (r: Room, i: number) =>
    new Kit(
      grid,
      r,
      makeRng(hashKey(`${furnishSeed}:${i}`)),
      doorsAt.filter((d) => onEdge(d, r)).map((at) => ({ at, to: rooms.find((o) => o !== r && onEdge(at, o))?.name ?? 'outside' })),
      home,
    );
  // (a bay's own squares: those wholly inside its walls, reached over its open side from the room
  // it opens off; `way`: the square one steps in on, `before` the one in the room)
  const nookOf = () => {
    if (!bay || !bayPart?.bay) return null;
    const { c, o, r, lo, hi, pts } = bay;
    const back = bayPart.bay.side === 'back';
    const opens = (q: Room) => (back ? q.y + q.h === c.y : o.x > 0 ? q.x + q.w === c.x : q.x === c.x);
    const share = (q: Room) => Math.min(hi, back ? q.x + q.w : q.y + q.h) - Math.max(lo, back ? q.x : q.y);
    const room = rooms.filter(opens).sort((p, q) => share(q) - share(p))[0];
    if (!room || share(room) < 1) return null;
    const t0 = Math.max(Math.ceil(lo), back ? room.x : room.y);
    const t1 = Math.min(Math.floor(hi), back ? room.x + room.w : room.y + room.h);
    const deep = Math.ceil(r);
    const box: Box = back ? { x: t0, y: c.y, w: t1 - t0, h: deep } : { x: o.x > 0 ? c.x : c.x - deep, y: t0, w: deep, h: t1 - t0 };
    // (a little in from its walls; its open side moved out, to count the squares right at it)
    const within = pts.map((q) => ({ x: q.x - o.x * 0.12 + (q.x === c.x ? -o.x : 0), y: q.y - o.y * 0.12 + (q.y === c.y ? -o.y : 0) }));
    const cells = new Map<string, number>();
    for (let y = box.y; y < box.y + box.h; y++)
      for (let x = box.x; x < box.x + box.w; x++) cells.set(`${x},${y}`, [[0.06, 0.06], [0.94, 0.06], [0.94, 0.94], [0.06, 0.94]].every(([i, j]) => pointInPoly({ x: x + i, y: y + j }, within)) ? 0 : SOLID);
    const ways = Array.from({ length: t1 - t0 }, (_, i): [number, number] => (back ? [t0 + i, c.y] : [o.x > 0 ? c.x : c.x - 1, t0 + i])).filter(([x, y]) => cells.get(`${x},${y}`) === 0 && cellAt(x - o.x, y - o.y) !== SOLID);
    if (!ways.length) return null;
    const way = ways[Math.floor(ways.length / 2)];
    const before: [number, number] = [way[0] - o.x, way[1] - o.y];
    return { room, box, cells, way, before };
  };
  const nook = nookOf();
  rooms.forEach((r, ri) => {
    const floor = floorOf(spec.type, r.name, standing);
    let poly: Point[] = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
    for (const k of cuts) {
      const q = { x: k.p.x + (k.e1.x + k.e2.x) * 0.25, y: k.p.y + (k.e1.y + k.e2.y) * 0.25 };
      if (q.x > r.x && q.x < r.x + r.w && q.y > r.y && q.y < r.y + r.h) poly = clipHalf(poly, { x: k.p.x + k.e1.x * k.c, y: k.p.y + k.e1.y * k.c }, { x: k.e1.x + k.e2.x, y: k.e1.y + k.e2.y });
    }
    inside.push(tag({ t: 'floor', poly, room: r.name, ...floor }));
    if (bay) {
      // The piece of the bay this room opens onto: the same floor.
      const side = bayPart!.bay!.side;
      const touches = side === 'right' ? r.x + r.w === bay.c.x : side === 'left' ? r.x === bay.c.x : r.y + r.h === bay.c.y;
      const [lo, hi] = side === 'back' ? [r.x, r.x + r.w] : [r.y, r.y + r.h];
      if (touches && hi > bay.lo + 1e-9 && lo < bay.hi - 1e-9) {
        const axis = side === 'back' ? { x: 1, y: 0 } : { x: 0, y: 1 };
        const piece = clipHalf(clipHalf(bay.pts, { x: lo * axis.x, y: lo * axis.y }, axis), { x: hi * axis.x, y: hi * axis.y }, { x: -axis.x, y: -axis.y });
        if (piece.length >= 3) inside.push(tag({ t: 'floor', poly: piece, room: r.name, ...floor }));
      }
    }
    if (r.open) {
      // A chancel: the altar against its back wall.
      if (r.y >= D) altar(kitFor(r, ri));
      // A transept: a chapel in each arm, beside the nave.
      else {
        const nave = rooms.find((q) => !q.open && q.name === r.name);
        const mid = r.y + Math.floor(r.h / 2);
        const arms: [Box, number][] = nave ? [[{ ...r, w: nave.x - r.x }, nave.x - 1], [{ ...r, x: nave.x + nave.w, w: r.x + r.w - nave.x - nave.w }, nave.x + nave.w]] : [];
        arms.forEach(([arm, x], i) => {
          if (arm.w < 2) return;
          const k = new Kit(grid, arm, makeRng(hashKey(`${furnishSeed}:${ri}:${i}`)), [], home);
          chapel(k, [x, mid]);
          k.layRugs();
        });
      }
      return;
    }
    if (!upper && r.name !== 'common room' && r.w * r.h < 45 && onEdge(doorsAt[0], r)) {
      // (a small room: only the way straight in from the front door stays free, not the squares beside it)
      for (const x of [frontX - 1, frontX + doorWidth]) for (const y of [0, 1]) if (cellAt(x, y) === CLEAR && !doorsAt.some((d) => Math.abs(d.x - x - 0.5) + Math.abs(d.y - y - 0.5) < 0.6)) mark(x, y, 1, 1, 0);
    }
    // (a square kept open before a bay, to step into it)
    if (nook && r === nook.room && r.name !== 'common room' && cellAt(...nook.before) === 0) mark(...nook.before, 1, 1, CLEAR);
    furnishRoom(kitFor(r, ri), grid, r.name, { apse: spec.shape === 'apse' });
  });

  // ---- a bay, by the room it opens off ----
  if (nook && cellAt(...nook.before) !== SOLID) {
    const { cells, way, box, room } = nook;
    if ([...cells.values()].filter((v) => v === 0).length > 2) cells.set(`${way[0]},${way[1]}`, CLEAR);
    const own: Grid = {
      ...grid,
      wallSides: new Set(),
      cellAt: (X, Y) => cells.get(`${X},${Y}`) ?? SOLID,
      mark: (X, Y, w, h, v) => {
        for (let j = Y; j < Y + h; j++) for (let i = X; i < X + w; i++) cells.set(`${i},${j}`, v);
      },
    };
    furnishBay(new Kit(own, box, makeRng(hashKey(`${furnishSeed}:bay`)), [{ at: { x: way[0] + 0.5, y: way[1] + 0.5 }, to: room.name }], home), room.name);
  }

  // ---- the windows ----
  // (never behind something tall against the wall, a shelf, a cupboard, an oven: then the next
  // square along, or none)
  const tall = inside.filter((f): f is Extract<Feature, { t: 'furniture' }> => f.t === 'furniture' && TALL.has(f.kind));
  const hides = (x: number, y: number) =>
    tall.some((f) => {
      const c = Math.cos(f.a);
      const sn = Math.sin(f.a);
      const u = (x - f.x) * c + (y - f.y) * sn;
      const v = -(x - f.x) * sn + (y - f.y) * c;
      return Math.abs(u) < f.w / 2 + 0.3 && Math.abs(v) < f.h / 2 + 0.05;
    });
  // (the squares either side of a window at p in a wall along (dx, dy))
  const hidden = (p: Point, dx: number, dy: number) => hides(p.x - dy * 0.5, p.y + dx * 0.5) || hides(p.x + dy * 0.5, p.y - dx * 0.5);
  if (spec.type !== 'ruin' && spec.type !== 'farm') {
    for (const { a, dx, dy, s, ok } of wanted) {
      const at = (t: number) => ({ x: a.x + dx * t, y: a.y + dy * t });
      const t = [s, s + 1, s - 1].find((t) => ok(t) && !hidden(at(t), dx, dy));
      if (t === undefined) continue;
      const p = at(t);
      inside.push(tag({ t: 'window', x: p.x, y: p.y, a: dx ? 0 : Math.PI / 2, w: 1 }));
    }
    // A long cut corner has a window in its middle.
    for (const k of cuts) {
      if (k.c < 2.5) continue;
      const a = { x: k.p.x + k.e1.x * k.c, y: k.p.y + k.e1.y * k.c };
      const b = { x: k.p.x + k.e2.x * k.c, y: k.p.y + k.e2.y * k.c };
      const p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (!doorsAt.some((d) => Math.hypot(d.x - p.x, d.y - p.y) < 2)) inside.push(tag({ t: 'window', x: p.x, y: p.y, a: Math.atan2(b.y - a.y, b.x - a.x), w: 1 }));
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

  // ---- against the outside walls (alone only), with random numbers of their own ----
  const outside: Feature[] = [];
  if (spec.yard && !upper && !spec.ruined) {
    // A porch along the front of an inn, a shop or a house standing alone: planks a step up, two
    // squares deep, round the door and along part of the front, with a step down from the door.
    // (In a village the screens draw a doorstep instead.)
    const prng = makeRng(hashKey(`${furnishSeed}:porch`));
    const porchChance = spec.type === 'inn' ? 0.75 : spec.type === 'shop' ? 0.5 : spec.type === 'house' || spec.type === 'farm' ? 0.3 : 0;
    if (prng.chance(porchChance)) {
      const lo = Math.ceil(cuts.find((k) => k.p.x === 0 && k.p.y === 0)?.c ?? 0);
      const hi = W - Math.ceil(cuts.find((k) => k.p.x === W && k.p.y === 0)?.c ?? 0);
      const L = Math.max(doorWidth + 2, Math.min(hi - lo, Math.round((hi - lo) * prng.range(0.45, 0.85))));
      const first = Math.max(lo, frontX + doorWidth + 1 - L);
      const last = Math.min(hi - L, frontX - 1);
      if (last >= first && L <= hi - lo) {
        const x = prng.int(first, last);
        const dx = frontX + doorWidth / 2;
        inside.push(
          tag({
            t: 'floor',
            poly: [{ x, y: -2 }, { x: x + L, y: -2 }, { x: x + L, y: 0 }, { x, y: 0 }],
            room: 'porch',
            material: 'wood',
            boards: 'planks',
            raised: true,
            step: { x: dx, y: -2.18, w: doorWidth + 0.6, a: 0 },
          }),
        );
      }
    }
    const edges: OuterEdge[] = [];
    for (const l of loops)
      for (let i = 0; i < l.length; i++) {
        const a0 = l[i];
        const b0 = l[(i + 1) % l.length];
        if (a0.x !== b0.x && a0.y !== b0.y) continue;
        if (bay && bay.pts.some((p) => p.x === a0.x && p.y === a0.y) && bay.pts.some((p) => p.x === b0.x && p.y === b0.y)) continue;
        // (the stretch of whole squares: a cut corner ends a wall half way along one)
        const [a, b] = [a0, b0].map((p, j, ab) => {
          const o = ab[1 - j];
          return { x: o.x > p.x ? Math.ceil(p.x) : o.x < p.x ? Math.floor(p.x) : p.x, y: o.y > p.y ? Math.ceil(p.y) : o.y < p.y ? Math.floor(p.y) : p.y };
        });
        if (Math.abs(b.x - a.x) + Math.abs(b.y - a.y) < 1) continue;
        // (the square on one side of the wall is inside: the way out is to the other)
        const inFirst = a.y === b.y ? covered(Math.floor(Math.min(a.x, b.x)), a.y - 1) : covered(a.x - 1, Math.floor(Math.min(a.y, b.y)));
        edges.push({ a, b, out: a.y === b.y ? { x: 0, y: inFirst ? 1 : -1 } : { x: inFirst ? 1 : -1, y: 0 } });
      }
    const near = (p: Point, X: number, Y: number, d: number) => Math.hypot(X + 0.5 - p.x, Y + 0.5 - p.y) < d;
    const windows = inside.filter((f) => f.t === 'window') as Point[];
    const blocked = (X: number, Y: number) =>
      covered(X, Y) ||
      doorsAt.some((d) => near(d, X, Y, 2.3)) ||
      // (nor in front of a window)
      windows.some((w) => near(w, X, Y, 0.8)) ||
      (Y < 0 && Y >= -3 && X >= frontX - 1 && X <= frontX + doorWidth) ||
      (!!bay && X + 1 > bay.c.x - bay.r - 0.5 && X < bay.c.x + bay.r + 0.5 && Y + 1 > bay.c.y - bay.r - 0.5 && Y < bay.c.y + bay.r + 0.5);
    const fires = inside.filter((f): f is Extract<Feature, { t: 'furniture' }> => f.t === 'furniture' && (f.kind === 'hearth' || f.kind === 'forge' || f.kind === 'oven'));
    const tilt = new Map<Feature, number>();
    yard(makeRng(hashKey(`${furnishSeed}:yard`)), spec.type, edges, blocked, fires, (f, t) => {
      outside.push(f);
      if (t) tilt.set(f, t);
    });
    for (const [f, t] of tilt) tilts.set(f, t);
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
        // (a raised floor's step too)
        return { ...f, poly: f.poly.map(toWorld), ...(f.step ? { step: { ...f.step, ...toWorld(f.step), a: dirWorld(f.step.a) } } : {}) };
      case 'door':
      case 'window':
      case 'furniture': {
        // (turned so its back stays against its wall, also where the frame is mirrored, as for
        // a building alone with its front at the bottom; a tilt the other way there too)
        const t = (tilts.get(f) ?? 0) * (mirrored ? -1 : 1);
        // (a window in a wall at 45 degrees keeps its angle)
        const a = backWorld(f.a, f.t === 'window' && Math.abs(Math.sin(2 * f.a)) > 0.9);
        return { ...f, ...toWorld(f), a: t ? Math.round((a + t) * 1000) / 1000 : a };
      }
      case 'rug':
      case 'stairs':
        return { ...f, ...toWorld(f), a: dirWorld(f.a) };
      case 'column':
      case 'debris':
        return { ...f, ...toWorld(f) };
      default:
        return f;
    }
  };
  const shown = parts.filter((p) => !p.bay || bay);
  // (the cut corners of a part: the cut whose corner is its own corner, on its inside)
  const cutsOf = (p: LocalPart) =>
    p.bay
      ? []
      : cuts.filter((k) => {
          const q = { x: k.p.x + (k.e1.x + k.e2.x) * 0.25, y: k.p.y + (k.e1.y + k.e2.y) * 0.25 };
          return (k.p.x === p.x || k.p.x === p.x + p.w) && (k.p.y === p.y || k.p.y === p.y + p.h) && q.x > p.x && q.x < p.x + p.w && q.y > p.y && q.y < p.y + p.h;
        });
  const localOutline = (p: LocalPart): Point[] => {
    const own = cutsOf(p);
    return [{ x: p.x, y: p.y }, { x: p.x + p.w, y: p.y }, { x: p.x + p.w, y: p.y + p.h }, { x: p.x, y: p.y + p.h }].flatMap((q, i, all) => {
      const k = own.find((k) => k.p.x === q.x && k.p.y === q.y);
      if (!k) return [q];
      const toward = (o: Point) => ({ x: q.x + Math.sign(o.x - q.x) * k.c, y: q.y + Math.sign(o.y - q.y) * k.c });
      return [toward(all[(i + 3) % 4]), toward(all[(i + 1) % 4])];
    });
  };
  // (which of rect's corners, 0 to 3, a part's local corner is in the world: its y may be flipped)
  const flipY = -Math.sin(angleU) * n.x + Math.cos(angleU) * n.y < 0;
  const worldParts: BuildingPart[] = shown.map((p) => {
    const at = toWorld({ x: p.x + p.w / 2, y: p.y + p.h / 2 });
    // (A bay's circle is the one inside its straight stretches of wall: what's in it is indoors.)
    const inner = p.bay ? r2(p.w * Math.cos(Math.PI / (2 * p.bay.segs)) - 0.01) : 0;
    if (p.bay) return { x: r2(at.x), y: r2(at.y), w: inner, h: inner, a: angleU, round: true };
    if (p.lean) {
      // (its roof slopes away from the wall it leans on: rect's first side against it)
      const o = p.lean === 'back' ? n : p.lean === 'right' ? u : { x: -u.x, y: -u.y };
      const back = p.lean === 'back';
      return { x: r2(at.x), y: r2(at.y), w: back ? p.w : p.h, h: back ? p.h : p.w, a: Math.atan2(o.y, o.x) - Math.PI / 2, roof: 'lean' };
    }
    const own = cutsOf(p);
    if (!own.length) return { x: r2(at.x), y: r2(at.y), w: p.w, h: p.h, a: angleU };
    const cut = [0, 0, 0, 0];
    for (const k of own) {
      const sx = k.p.x > p.x ? 1 : -1;
      const sy = (k.p.y > p.y ? 1 : -1) * (flipY ? -1 : 1);
      cut[sy < 0 ? (sx < 0 ? 0 : 1) : sx > 0 ? 2 : 3] = k.c;
    }
    return { x: r2(at.x), y: r2(at.y), w: p.w, h: p.h, a: angleU, cut };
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
    ...(spec.seed !== undefined ? { spec: { seed: spec.seed, c: toWorld({ x: W / 2, y: D / 2 }), u, n, W, D, shape: spec.shape, ...(spec.wealth ? { wealth: spec.wealth } : {}) } } : {}),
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
  const footprint = shown.map((p) => localOutline(p).map(toWorld));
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
  const fires = inside.filter((f): f is Extract<Feature, { t: 'furniture' }> => f.t === 'furniture' && (f.kind === 'hearth' || f.kind === 'oven' || f.kind === 'forge'));
  return {
    building,
    trade: home.trade,
    fires: fires.map(toWorld),
    inside: inside.map(world),
    door: { at: toWorld({ x: frontX + doorWidth / 2, y: 0 }), outside: toWorld({ x: fx, y: -0.5 }), inside: toWorld({ x: fx, y: 0.5 }), front },
    ...(cellar ? { cellar: onSquareInside(cellar) } : {}),
    ...(stairs ? { upstairs: onSquareInside(stairs) } : {}),
    footprint,
    ...(footprint.some((_, i) => shown[i].lean) ? { leans: footprint.filter((_, i) => shown[i].lean) } : {}),
    ...(outside.length ? { outside: outside.map(world) } : {}),
  };
}

/** Moves a feature by (dx, dy). */
export function shiftFeature(f: Feature, dx: number, dy: number): Feature {
  const sp = (p: Point) => ({ x: r2(p.x + dx), y: r2(p.y + dy) });
  switch (f.t) {
    case 'building':
      return { ...f, poly: f.poly.map(sp), ...(f.parts ? { parts: f.parts.map((p) => ({ ...p, ...sp(p) })) } : {}), ...(f.walls ? { walls: f.walls.map(([a, b, c, d]) => [r2(a + dx), r2(b + dy), r2(c + dx), r2(d + dy)]) } : {}) };
    case 'floor':
      return { ...f, poly: f.poly.map(sp), ...(f.step ? { step: { ...f.step, ...sp(f.step) } } : {}) };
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
    case 'rampart': {
      const moved = <T extends Point>(list: T[]) => list.map((b) => ({ ...b, ...sp(b) }));
      return { ...f, lines: f.lines.map((l) => l.map(sp)), towers: moved(f.towers), gates: moved(f.gates), ups: f.ups.map((u) => ({ ...u, ...sp(u), path: u.path.map(sp) })) };
    }
    default:
      return { ...f, ...sp(f) };
  }
}
