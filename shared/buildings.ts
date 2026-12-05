// Buildings with real shapes and their insides: a main part with wings, a round tower
// or a rounded chapel end; walls traced around the whole shape with a front doorway;
// rooms in each part, doors between them, windows along the outside, and furniture.
// Used for the buildings in villages (walk straight in) and for single-building places.

import type { Point } from './geometry.ts';
import type { BuildingPart, BuildingType, Feature, FloorMaterial, Roof } from './places.ts';
import { makeRng, type Rng } from './random.ts';
import { cutCorners, r2, simplify, traceOutlines } from './shapes.ts';

export type Shape = 'rect' | 'L' | 'T' | 'U' | 'cross' | 'apse' | 'tower';

/** A piece in the building's own frame: x along the front, y going back (front wall at y = -D/2). */
interface LocalPart {
  x: number;
  y: number;
  w: number;
  h: number;
  round?: boolean;
  rooms: string[];
  /** Open to the main part (no wall between them): transepts, apses, towers. */
  open?: boolean;
}

export interface BuildingSpec {
  id: string;
  type: BuildingType;
  /** Centre of the main part, the direction along the front (u), and away from the street (n). */
  c: Point;
  u: Point;
  n: Point;
  W: number; // main part width (along the front)
  D: number; // main part depth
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
  /** The front doorway: the middle of the door, and a spot just outside it. */
  door: { at: Point; outside: Point; inside: Point };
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
  temple: ['nave', 'vestry'],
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

/** Furniture per room: kind, width, depth, and whether it stands against a wall. */
const FURNITURE: Record<string, [string, number, number, boolean?][]> = {
  'common room': [['bar', 4, 1, true], ['hearth', 2, 0.9, true], ['table', 2, 1.4], ['table', 2, 1.4], ['table', 2, 1.4], ['table', 1.6, 1.2], ['barrel', 0.9, 0.9, true], ['barrel', 0.9, 0.9, true]],
  kitchen: [['oven', 1.6, 1.2, true], ['counter', 2.4, 0.8, true], ['table', 2, 1], ['barrel', 0.8, 0.8, true], ['sack', 0.8, 0.7, true]],
  bedroom: [['bed', 1.2, 2, true], ['chest', 1, 0.6, true], ['bed', 1.2, 2, true]],
  storeroom: [['crate', 1, 1, true], ['crate', 1, 1, true], ['barrel', 0.9, 0.9, true], ['barrel', 0.9, 0.9, true], ['shelf', 2, 0.6, true], ['sack', 0.8, 0.7, true]],
  'main room': [['hearth', 1.6, 0.8, true], ['table', 1.6, 1.2], ['shelf', 1.6, 0.5, true], ['chest', 1, 0.6, true]],
  barn: [['hay', 2, 1.4], ['hay', 2, 1.4], ['stall', 2, 2.4, true], ['stall', 2, 2.4, true], ['barrel', 0.9, 0.9, true]],
  stable: [['stall', 2, 2.4, true], ['stall', 2, 2.4, true], ['hay', 2, 1.4]],
  forge: [['forge', 2, 1.6, true], ['anvil', 1, 0.6], ['barrel', 0.8, 0.8, true], ['rack', 2, 0.5, true]],
  workshop: [['workbench', 2.4, 1, true], ['rack', 2, 0.5, true], ['crate', 1, 1, true]],
  'living room': [['table', 1.6, 1.2], ['bed', 1.2, 2, true], ['hearth', 1.4, 0.7, true]],
  nave: [['altar', 2.4, 1.2, true]],
  vestry: [['chest', 1, 0.6, true], ['shelf', 2, 0.5, true], ['desk', 1.6, 0.9]],
  library: [['shelf', 2.4, 0.5, true], ['shelf', 2.4, 0.5, true], ['desk', 1.6, 0.9]],
  'shop floor': [['counter', 3, 0.9], ['shelf', 2.4, 0.5, true], ['shelf', 2.4, 0.5, true], ['barrel', 0.8, 0.8, true]],
  'great hall': [['long table', 5, 1.4], ['throne', 1.3, 1.2, true], ['hearth', 2, 1, true]],
  office: [['desk', 1.8, 1], ['shelf', 2, 0.5, true], ['chest', 1, 0.6, true]],
  'tower room': [['chest', 1, 0.6, true]],
  landing: [['chest', 1, 0.6, true]],
  'guest room': [['bed', 1.2, 2, true], ['chest', 1, 0.6, true], ['table', 1, 0.8, true]],
  "innkeeper's room": [['bed', 1.4, 2, true], ['desk', 1.4, 0.8, true], ['chest', 1, 0.6, true]],
  gallery: [['shelf', 2.4, 0.5, true], ['table', 2, 1.2]],
  study: [['desk', 1.8, 1], ['shelf', 2.4, 0.5, true], ['chest', 1, 0.6, true]],
  hayloft: [['hay', 2, 1.4], ['hay', 2, 1.4], ['sack', 0.8, 0.7, true]],
  loft: [['chest', 1, 0.6, true], ['shelf', 2, 0.5, true]],
  'ruined room': [['rubble', 2, 1.6], ['rubble', 1.5, 1.2], ['table', 1.6, 1.1]],
  'collapsed room': [['rubble', 2.4, 2], ['rubble', 1.5, 1.2]],
  'guard room': [['table', 1.6, 1.1], ['rack', 2, 0.5, true], ['chest', 1, 0.6, true], ['barrel', 0.8, 0.8, true]],
  armoury: [['rack', 2.4, 0.5, true], ['rack', 2.4, 0.5, true], ['crate', 1, 1, true], ['anvil', 1, 0.6]],
  barracks: [['bed', 1.1, 2, true], ['bed', 1.1, 2, true], ['bed', 1.1, 2, true], ['bed', 1.1, 2, true], ['chest', 1, 0.6, true]],
  'mill floor': [['millstone', 2.4, 2.4], ['sack', 0.8, 0.7, true], ['sack', 0.8, 0.7, true], ['sack', 0.8, 0.7, true], ['barrel', 0.9, 0.9, true]],
  'tack room': [['rack', 2, 0.5, true], ['chest', 1, 0.6, true], ['sack', 0.8, 0.7, true]],
  lookout: [['chest', 1, 0.6, true]],
  "lord's chamber": [['bed', 1.6, 2.2, true], ['desk', 1.6, 0.9], ['chest', 1, 0.6, true]],
};

export const RUG_COLORS = ['#8b3a3a', '#3a5a8b', '#6b4f2a', '#4f6b3a', '#7a4a7a'];

/** Which shape suits a kind of building (some variety, more for richer places). */
export function pickShape(rng: Rng, type: BuildingType): Shape {
  const r = rng();
  switch (type) {
    case 'temple':
      return r < 0.45 ? 'cross' : r < 0.85 ? 'apse' : 'tower';
    case 'inn':
      return r < 0.45 ? 'U' : r < 0.85 ? 'L' : 'T';
    case 'hall':
      return r < 0.35 ? 'tower' : r < 0.7 ? 'T' : 'U';
    case 'farm':
      return r < 0.6 ? 'L' : 'rect';
    case 'smithy':
    case 'shop':
      return r < 0.5 ? 'L' : 'rect';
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
      return r < 0.5 ? 'rect' : r < 0.8 ? 'L' : r < 0.95 ? 'T' : 'tower';
  }
}

/** The pieces of a shape, in the building's own frame. */
function partsFor(rng: Rng, spec: BuildingSpec): LocalPart[] {
  const { W, D, type } = spec;
  const upper = spec.floor === 'upper';
  const names = (upper && UPPER_ROOMS[type]) || ROOMS[type];
  const extra = [...((upper && UPPER_WING_ROOMS[type]) || WING_ROOMS[type])];
  const wingRooms = () => [extra.shift() ?? names[names.length - 1]];
  const main: LocalPart = { x: 0, y: 0, w: W, h: D, rooms: names };
  const side = rng.chance(0.5) ? 1 : -1;
  switch (spec.shape) {
    case 'L': {
      const ww = Math.max(3.5, W * rng.range(0.4, 0.55));
      const wd = Math.max(3.5, D * rng.range(0.6, 0.9));
      return [main, { x: side * (W / 2 - ww / 2), y: D / 2 + wd / 2, w: ww, h: wd, rooms: wingRooms() }];
    }
    case 'T': {
      const ww = Math.max(3.5, W * rng.range(0.35, 0.5));
      const wd = Math.max(3.5, D * rng.range(0.6, 0.9));
      return [main, { x: 0, y: D / 2 + wd / 2, w: ww, h: wd, rooms: wingRooms() }];
    }
    case 'U': {
      const ww = Math.max(3.5, W * 0.3);
      const wd = Math.max(4, D * rng.range(0.7, 1));
      return [main, { x: -(W / 2 - ww / 2), y: D / 2 + wd / 2, w: ww, h: wd, rooms: wingRooms() }, { x: W / 2 - ww / 2, y: D / 2 + wd / 2, w: ww, h: wd, rooms: wingRooms() }];
    }
    case 'cross': {
      // A long nave going back, and a transept across it.
      const tw = W * rng.range(0.45, 0.6);
      return [main, { x: 0, y: D * 0.15, w: W + tw * 2, h: W * 0.75, rooms: ['nave'], open: true }];
    }
    case 'apse':
      return [main, { x: 0, y: D / 2, w: W * 0.85, h: W * 0.85, round: true, rooms: ['nave'], open: true }];
    case 'tower': {
      const d = rng.range(3.6, 4.6);
      return [main, { x: side * (W / 2), y: D / 2 - 0.5, w: d, h: d, round: true, rooms: ['tower room'], open: true }];
    }
    default:
      return [main];
  }
}

const inPart = (p: LocalPart, x: number, y: number) =>
  p.round ? Math.hypot(x - p.x, y - p.y) < p.w / 2 : Math.abs(x - p.x) < p.w / 2 && Math.abs(y - p.y) < p.h / 2;

type Box = { x: number; y: number; w: number; h: number };

/** Splits a box into rooms (the first, biggest, touching the front where it can). */
function splitRooms(rng: Rng, box: Box, count: number): Box[] {
  const rooms: Box[] = [box];
  while (rooms.length < count) {
    rooms.sort((a, b) => b.w * b.h - a.w * a.h);
    const r = rooms.shift()!;
    const vertical = r.w > r.h;
    const size = vertical ? r.w : r.h;
    const a = Math.round(size * rng.range(0.35, 0.65) * 2) / 2;
    if (a < 3 || size - a < 3) {
      rooms.push(r);
      break;
    }
    rooms.push(...(vertical ? [{ ...r, w: a }, { ...r, x: r.x + a, w: r.w - a }] : [{ ...r, h: a }, { ...r, y: r.y + a, h: r.h - a }]));
  }
  rooms.sort((a, b) => a.y - b.y || b.w * b.h - a.w * a.h);
  return rooms;
}

export function makeBuilding(shared: Rng, spec: BuildingSpec): MadeBuilding {
  const rng = spec.seed !== undefined ? makeRng(spec.seed) : shared;
  const upper = spec.floor === 'upper';
  const { u, n, c, W, D, id } = spec;
  const toWorld = (p: Point): Point => ({ x: c.x + p.x * u.x + p.y * n.x, y: c.y + p.x * u.y + p.y * n.y });
  const dirWorld = (a: number) => {
    const v = { x: Math.cos(a) * u.x + Math.sin(a) * n.x, y: Math.cos(a) * u.y + Math.sin(a) * n.y };
    return Math.atan2(v.y, v.x);
  };
  const angleU = Math.atan2(u.y, u.x);
  const parts = partsFor(rng, spec);
  const inside: Feature[] = [];
  const localWalls: number[][] = [];
  const doors: Point[] = []; // local
  const innerEnds: Point[] = []; // local, where inside walls meet the outside
  const tag = <T extends Feature>(f: T): T => ({ ...f, bid: id });
  const doorWidth = spec.type === 'inn' || spec.type === 'hall' || spec.type === 'temple' ? 1.6 : 1.2;

  // ---- the outside walls: the outline of all pieces together ----
  const RES = 0.25;
  const minX = Math.min(...parts.map((p) => p.x - p.w / 2)) - 1;
  const minY = Math.min(...parts.map((p) => p.y - p.h / 2)) - 1;
  const maxX = Math.max(...parts.map((p) => p.x + p.w / 2)) + 1;
  const maxY = Math.max(...parts.map((p) => p.y + p.h / 2)) + 1;
  const GW = Math.ceil((maxX - minX) / RES);
  const GH = Math.ceil((maxY - minY) / RES);
  const open = (gx: number, gy: number) => gx >= 0 && gy >= 0 && gx < GW && gy < GH && parts.some((p) => inPart(p, minX + (gx + 0.5) * RES, minY + (gy + 0.5) * RES));
  const loops = traceOutlines(GW, GH, open).map((l) => simplify(cutCorners(l.map((p) => ({ x: minX + p.x * RES, y: minY + p.y * RES })), 0, RES), 0.02));
  // The front doorway, in the middle of the main part's front (upstairs: none).
  const front = { x: 0, y: -D / 2 };
  if (!upper) doors.push(front);
  // Stairs up, in the main part's back corner (the cellar stairs use the other one);
  // the floor above has its stairs down in the same spot.
  const main0 = parts[0];
  const stairs: Point | undefined = spec.upstairs || upper ? { x: main0.x + main0.w / 2 - 1.2, y: main0.y + main0.h / 2 - 1.5 } : undefined;
  if (stairs) doors.push(stairs); // keeps furniture away
  for (const l of loops) {
    for (let i = 0; i < l.length; i++) {
      const a = l[i];
      const b = l[(i + 1) % l.length];
      const onFront = !upper && Math.abs(a.y - front.y) < 0.01 && Math.abs(b.y - front.y) < 0.01 && Math.min(a.x, b.x) < front.x - doorWidth / 2 && Math.max(a.x, b.x) > front.x + doorWidth / 2;
      if (onFront) {
        const lo = Math.min(a.x, b.x);
        const hi = Math.max(a.x, b.x);
        localWalls.push([lo, a.y, front.x - doorWidth / 2, a.y], [front.x + doorWidth / 2, a.y, hi, a.y]);
      } else localWalls.push([a.x, a.y, b.x, b.y]);
    }
  }
  if (!upper) inside.push(tag({ t: 'door', x: front.x, y: front.y, a: 0, w: doorWidth }));
  if (stairs) inside.push(tag({ t: 'stairs', x: stairs.x, y: stairs.y, w: 1.4, h: 2.2, a: upper ? Math.PI / 2 : -Math.PI / 2 }));

  // ---- rooms in each piece ----
  const main = parts[0];
  parts.forEach((part, pi) => {
    if (part.round) {
      const ring = Array.from({ length: 20 }, (_, k) => ({ x: part.x + Math.cos((k / 20) * Math.PI * 2) * part.w / 2, y: part.y + Math.sin((k / 20) * Math.PI * 2) * part.w / 2 }));
      const room = part.rooms[0];
      inside.push(tag({ t: 'floor', poly: ring, room, material: MATERIAL[room] ?? 'stone' }));
      if (room === 'tower room') inside.push(tag({ t: 'stairs', x: part.x, y: part.y, w: 1.6, h: 1.6, a: Math.PI / 2 }));
      if (room === 'nave' && spec.shape === 'apse') inside.push(tag({ t: 'furniture', kind: 'altar', x: part.x, y: part.y + part.w * 0.18, w: 2.4, h: 1.2, a: 0 }));
      return;
    }
    const box: Box = { x: part.x - part.w / 2, y: part.y - part.h / 2, w: part.w, h: part.h };
    const rooms = part.open ? [box] : splitRooms(rng, box, part.rooms.length);
    // A wall (with a door) between a wing and the main part.
    if (pi > 0 && !part.open) {
      const y = main.y + main.h / 2;
      const x1 = Math.max(box.x, main.x - main.w / 2);
      const x2 = Math.min(box.x + box.w, main.x + main.w / 2);
      if (x2 - x1 > 1.6 && Math.abs(box.y - y) < 0.01) {
        const t = rng.range(0.3, 0.7);
        const d = { x: x1 + (x2 - x1) * t, y };
        localWalls.push([x1, y, d.x - 0.6, y], [d.x + 0.6, y, x2, y]);
        inside.push(tag({ t: 'door', x: d.x, y, a: 0, w: 1.2, ...(rng.chance(0.6) ? { open: true } : {}) }));
        doors.push(d);
        innerEnds.push({ x: x1, y }, { x: x2, y });
      }
    }
    // Walls between rooms, each with a doorway.
    const seen = new Set<string>();
    for (const r of rooms) {
      for (const [ax, ay, bx, by] of [
        [r.x + r.w, r.y, r.x + r.w, r.y + r.h],
        [r.x, r.y + r.h, r.x + r.w, r.y + r.h],
      ] as const) {
        const outer = Math.abs(ax - (box.x + box.w)) < 0.01 && Math.abs(bx - (box.x + box.w)) < 0.01 ? true : Math.abs(ay - (box.y + box.h)) < 0.01 && Math.abs(by - (box.y + box.h)) < 0.01;
        if (outer) continue;
        const key = `${ax},${ay},${bx},${by}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const len = Math.hypot(bx - ax, by - ay);
        const t = rng.range(0.3, 0.7);
        const gap = 0.6 / len;
        localWalls.push([ax, ay, ax + (bx - ax) * (t - gap), ay + (by - ay) * (t - gap)], [ax + (bx - ax) * (t + gap), ay + (by - ay) * (t + gap), bx, by]);
        const d = { x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
        inside.push(tag({ t: 'door', x: d.x, y: d.y, a: Math.atan2(by - ay, bx - ax), w: 1.2, ...(rng.chance(0.5) ? { open: true } : {}) }));
        doors.push(d);
        innerEnds.push({ x: ax, y: ay }, { x: bx, y: by });
      }
    }
    rooms.forEach((r, ri) => {
      const room = part.rooms[ri] ?? part.rooms[part.rooms.length - 1];
      furnish(rng, r, room, doors, inside, localWalls, tag);
    });
  });

  // ---- windows along the outside ----
  if (spec.type !== 'ruin' && spec.type !== 'farm') {
    for (const l of loops) {
      for (let i = 0; i < l.length; i++) {
        const a = l[i];
        const b = l[(i + 1) % l.length];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 2.6) continue;
        for (let s = 1.6; s < len - 1.2; s += rng.range(3.2, 4.4)) {
          const p = { x: a.x + ((b.x - a.x) * s) / len, y: a.y + ((b.y - a.y) * s) / len };
          if (doors.some((d) => Math.hypot(d.x - p.x, d.y - p.y) < 1.8) || innerEnds.some((e) => Math.hypot(e.x - p.x, e.y - p.y) < 1)) continue;
          inside.push(tag({ t: 'window', x: p.x, y: p.y, a: Math.atan2(b.y - a.y, b.x - a.x), w: 1 }));
        }
      }
    }
  }

  // ---- stairs down to a cellar ----
  let cellar: Point | undefined;
  if (spec.cellar && !upper) {
    const back = parts.length > 1 && !parts[parts.length - 1].round ? parts[parts.length - 1] : main;
    cellar = { x: back.x - back.w / 2 + 1.3, y: back.y + back.h / 2 - 1.4 };
    inside.push(tag({ t: 'stairs', x: cellar.x, y: cellar.y, w: 1.6, h: 2, a: Math.PI / 2 }));
  }
  if (spec.ruined) {
    for (let i = 0; i < 6; i++) {
      const p = { x: rng.range(-W / 2 + 1, W / 2 - 1), y: rng.range(-D / 2 + 1, D / 2 - 1) };
      inside.push(tag({ t: 'debris', x: p.x, y: p.y, r: rng.range(0.3, 0.8) }));
    }
  }

  // ---- everything into the world ----
  const world = (f: Feature): Feature => {
    switch (f.t) {
      case 'floor':
      case 'puddle':
        return { ...f, poly: f.poly.map(toWorld) };
      case 'door':
      case 'window':
        return { ...f, ...toWorld(f), a: dirWorld(f.a) };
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
  const worldParts: BuildingPart[] = parts.map((p) => {
    const at = toWorld(p);
    return { x: r2(at.x), y: r2(at.y), w: p.w, h: p.h, a: angleU, ...(p.round ? { round: true } : {}) };
  });
  const corners = (p: LocalPart) =>
    p.round
      ? Array.from({ length: 12 }, (_, k) => toWorld({ x: p.x + Math.cos((k / 12) * Math.PI * 2) * p.w / 2, y: p.y + Math.sin((k / 12) * Math.PI * 2) * p.w / 2 }))
      : [
          { x: p.x - p.w / 2, y: p.y - p.h / 2 },
          { x: p.x + p.w / 2, y: p.y - p.h / 2 },
          { x: p.x + p.w / 2, y: p.y + p.h / 2 },
          { x: p.x - p.w / 2, y: p.y + p.h / 2 },
        ].map(toWorld);
  const walls = localWalls.map(([x1, y1, x2, y2]) => {
    const a = toWorld({ x: x1, y: y1 });
    const b = toWorld({ x: x2, y: y2 });
    return [r2(a.x), r2(a.y), r2(b.x), r2(b.y)];
  });
  const building: Extract<Feature, { t: 'building' }> = {
    t: 'building',
    id,
    poly: corners(main),
    type: spec.type,
    roof: spec.roof,
    parts: worldParts,
    walls,
    ...(spec.label ? { label: spec.label } : {}),
    ...(spec.ruined ? { ruined: true } : {}),
    ...(spec.seed !== undefined ? { spec: { seed: spec.seed, c, u, n, W, D, shape: spec.shape } } : {}),
  };
  return {
    building,
    inside: inside.map(world),
    door: { at: toWorld(front), outside: toWorld({ x: 0, y: -D / 2 - 0.7 }), inside: toWorld({ x: 0, y: -D / 2 + 1.2 }) },
    ...(cellar ? { cellar: toWorld(cellar) } : {}),
    ...(stairs ? { upstairs: toWorld(stairs) } : {}),
    footprint: parts.map(corners),
  };
}

/** Floor, rug, pillars, pews and furniture for one room (in the building's own frame). */
function furnish(rng: Rng, r: Box, room: string, doors: Point[], out: Feature[], walls: number[][], tag: <T extends Feature>(f: T) => T) {
  out.push(tag({ t: 'floor', poly: [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }], room, material: MATERIAL[room] ?? 'wood' }));
  out.push(tag({ t: 'label', x: r.x + r.w / 2, y: r.y + r.h / 2, text: room }));
  const taken: { x: number; y: number; r: number }[] = doors.map((d) => ({ ...d, r: 1.1 }));
  const free = (x: number, y: number, rad: number) => !taken.some((p) => Math.hypot(p.x - x, p.y - y) < p.r + rad + 0.25);
  // Pillars in big halls (they block movement).
  if ((room === 'nave' || room === 'great hall') && r.w >= 7 && r.h >= 6) {
    for (let x = r.x + 2; x <= r.x + r.w - 2; x += 3) {
      for (const y of [r.y + 1.6, r.y + r.h - 1.6]) {
        if (!free(x, y, 0.4)) continue;
        out.push(tag({ t: 'column', x, y, r: 0.4 }));
        walls.push([x - 0.4, y - 0.4, x + 0.4, y - 0.4], [x + 0.4, y - 0.4, x + 0.4, y + 0.4], [x + 0.4, y + 0.4, x - 0.4, y + 0.4], [x - 0.4, y + 0.4, x - 0.4, y - 0.4]);
        taken.push({ x, y, r: 0.6 });
      }
    }
  }
  if (room === 'nave') {
    for (let y = r.y + r.h - 2.2; y > r.y + 2.6; y -= 1.5) {
      for (const x of [r.x + r.w * 0.28, r.x + r.w * 0.72]) {
        if (free(x, y, 0.5)) {
          out.push(tag({ t: 'furniture', kind: 'pew', x, y, w: Math.min(3, r.w * 0.32), h: 0.6, a: 0 }));
          taken.push({ x, y, r: 0.9 });
        }
      }
    }
  }
  if (rng.chance(room.includes('bedroom') || room === 'main room' || room === 'great hall' || room === 'nave' ? 0.6 : 0.15) && r.w > 4 && r.h > 4) {
    out.push(tag({ t: 'rug', x: r.x + r.w / 2 + rng.range(-0.5, 0.5), y: r.y + r.h / 2 + rng.range(-0.5, 0.5), w: Math.min(r.w - 2.2, rng.range(2.4, 4)), h: Math.min(r.h - 2.2, rng.range(1.8, 3)), a: 0, color: rng.pick(RUG_COLORS) }));
  }
  for (const [kind, fw, fh, atWall] of FURNITURE[room] ?? []) {
    for (let tries = 0; tries < 30; tries++) {
      let x: number;
      let y: number;
      let a = 0;
      if (atWall) {
        const side = rng.int(0, 3);
        if ((side % 2 === 0 ? fw + 0.6 > r.w : fw + 0.6 > r.h) || fh + 0.4 > (side % 2 === 0 ? r.h : r.w)) continue;
        if (side === 0) [x, y, a] = [rng.range(r.x + fw / 2 + 0.3, r.x + r.w - fw / 2 - 0.3), r.y + fh / 2 + 0.2, 0];
        else if (side === 2) [x, y, a] = [rng.range(r.x + fw / 2 + 0.3, r.x + r.w - fw / 2 - 0.3), r.y + r.h - fh / 2 - 0.2, Math.PI];
        else if (side === 1) [x, y, a] = [r.x + r.w - fh / 2 - 0.2, rng.range(r.y + fw / 2 + 0.3, r.y + r.h - fw / 2 - 0.3), Math.PI / 2];
        else [x, y, a] = [r.x + fh / 2 + 0.2, rng.range(r.y + fw / 2 + 0.3, r.y + r.h - fw / 2 - 0.3), -Math.PI / 2];
      } else {
        if (fw + 1.6 > r.w || fh + 1.6 > r.h) break;
        x = rng.range(r.x + fw / 2 + 0.8, r.x + r.w - fw / 2 - 0.8);
        y = rng.range(r.y + fh / 2 + 0.8, r.y + r.h - fh / 2 - 0.8);
      }
      const rad = Math.hypot(fw, fh) / 2;
      if (!free(x, y, rad * 0.8)) continue;
      taken.push({ x, y, r: rad });
      out.push(tag({ t: 'furniture', kind, x, y, w: fw, h: fh, a }));
      if (kind === 'table' || kind === 'long table' || kind === 'desk') {
        const seats: Point[] = kind === 'desk' ? [{ x, y: y + fh / 2 + 0.4 }] : [{ x: x - fw / 2 - 0.4, y }, { x: x + fw / 2 + 0.4, y }, ...(fw > 1.8 ? [{ x: x - fw / 4, y: y - fh / 2 - 0.4 }, { x: x + fw / 4, y: y + fh / 2 + 0.4 }] : [{ x, y: y + fh / 2 + 0.4 }])];
        for (const s of seats) {
          if (s.x > r.x + 0.4 && s.x < r.x + r.w - 0.4 && s.y > r.y + 0.4 && s.y < r.y + r.h - 0.4 && rng.chance(0.85)) out.push(tag({ t: 'furniture', kind: 'chair', x: s.x, y: s.y, w: 0.55, h: 0.55, a: rng.range(-0.3, 0.3) }));
        }
      }
      break;
    }
  }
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
      return { ...f, poly: f.poly.map(sp) };
    case 'road':
    case 'water':
    case 'fence':
      return { ...f, pts: f.pts.map(sp) };
    case 'bridge':
      return { ...f, a: sp(f.a), b: sp(f.b) };
    case 'cells':
      return f;
    default:
      return { ...f, ...sp(f) };
  }
}
