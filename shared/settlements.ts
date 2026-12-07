// Settlements: what their buildings are made of (by the country and by wealth), and the small
// things outside that make a place feel lived in: barrels by the back door, an anvil and coal
// by the smithy, tables outside the inn, hay and a pen by the farm, a stage and awning stalls on
// a market square, a campfire with log seats in a yard. Also the settlements that aren't laid
// out along streets: a camp in the woods, a castle, a fort with a gatehouse.
//
// Outdoor things are furniture without a building (`bid`): whole squares in size (so pack
// pictures named `_2x1` fit), at any angle, never in a doorway, on a road or in the water.
// Everything comes from the seed.

import { dist, type Point } from './geometry.ts';
import { biomeOf, type Biome } from './biomes.ts';
import type { BuildingType, Entrance, Feature, Npc, PlaceContext, Roof, WallMaterial } from './places.ts';
import { innName, makeNoise, makeRng, personName, placeName, type Rng } from './random.ts';
import { distToSegment, onSquare, pointInPoly, r2, rect, rockOn } from './shapes.ts';
import { hasUpstairs, makeBuilding, pickShape, type MadeBuilding } from './buildings.ts';
import { chaikin, makeNpc, readContext, toEdge, wobblyPath, type GeneratedPlace } from './generate.ts';

export type Wealth = 'poor' | 'plain' | 'rich';

// ---------------------------------------------------------------------------
// Materials: roofs and walls by country and wealth
// ---------------------------------------------------------------------------

const ROOFS: Record<Biome, [Roof, number][]> = {
  woodland: [['thatch', 4], ['wood', 4], ['slate', 1.5]],
  grassland: [['thatch', 5], ['wood', 3], ['tile', 1.5]],
  coast: [['slate', 3], ['thatch', 3], ['wood', 3]],
  swamp: [['reed', 7], ['thatch', 3]],
  mountain: [['slate', 6], ['wood', 3]],
  snow: [['wood', 5], ['slate', 4]],
  desert: [['flat', 8], ['tile', 2]],
  jungle: [['reed', 6], ['thatch', 3]],
  volcanic: [['slate', 7], ['flat', 2]],
  feywild: [['thatch', 4], ['reed', 2], ['wood', 3], ['tile', 1]],
  underdark: [['flat', 6], ['slate', 4]],
};
const WALLS: Record<Biome, [WallMaterial, number][]> = {
  woodland: [['wood', 6], ['plaster', 2], ['stone', 1]],
  grassland: [['plaster', 4], ['wood', 4], ['stone', 1]],
  coast: [['stone', 4], ['plaster', 3], ['wood', 3]],
  swamp: [['wood', 5], ['log', 4]],
  mountain: [['stone', 6], ['log', 3]],
  snow: [['log', 6], ['stone', 3]],
  desert: [['adobe', 9], ['stone', 1]],
  jungle: [['wood', 5], ['log', 3]],
  volcanic: [['stone', 9]],
  feywild: [['plaster', 4], ['wood', 4]],
  underdark: [['stone', 9]],
};
/** Poor and rich roofs and walls (the rest pick from the country's usual ones). */
const POOR_ROOF: Partial<Record<Biome, Roof>> = { desert: 'flat', mountain: 'wood', snow: 'wood', volcanic: 'flat', underdark: 'flat', swamp: 'reed', jungle: 'reed' };
const RICH_ROOF: Partial<Record<Biome, Roof>> = { desert: 'tile', swamp: 'thatch', jungle: 'thatch', underdark: 'slate', volcanic: 'slate' };
const POOR_WALL: Partial<Record<Biome, WallMaterial>> = { desert: 'adobe', snow: 'log', mountain: 'log', swamp: 'log', volcanic: 'stone', underdark: 'stone' };

const weighted = <T>(rng: Rng, list: [T, number][]): T => {
  let r = rng() * list.reduce((a, [, w]) => a + w, 0);
  for (const [v, w] of list) if ((r -= w) < 0) return v;
  return list[list.length - 1][0];
};

/**
 * What a building is made of: its roof, its outside walls, and whether it stands on posts.
 * Thatch and timber in the woods, slate and stone in the mountains, logs in the snow, mud
 * brick with flat roofs in the desert, reeds on stilts in the swamp; stone and tile in cities,
 * plain timber and thatch for the poor.
 */
export function materialsFor(rng: Rng, biome: Biome, type: BuildingType, wealth: Wealth, city = false): { roof: Roof; mat?: WallMaterial; stilts?: true } {
  const desert = biome === 'desert';
  const wet = biome === 'swamp' || biome === 'jungle';
  // Temples, halls, keeps and towers: dressed stone, slate (in the desert: mud brick or stone, flat or tiled).
  if (type === 'temple' || type === 'hall' || type === 'keep' || type === 'tower') {
    const roof: Roof = desert ? (rng.chance(0.5) ? 'flat' : 'tile') : wet && type !== 'keep' ? (rng.chance(0.5) ? 'reed' : 'slate') : city && rng.chance(0.3) ? 'tile' : 'slate';
    return { roof, ...(desert && type !== 'keep' && rng.chance(0.6) ? { mat: 'adobe' as const } : {}) };
  }
  let roof: Roof;
  let mat: WallMaterial;
  if (wealth === 'rich') {
    roof = RICH_ROOF[biome] ?? (city ? weighted(rng, [['tile', 4], ['slate', 4], ['wood', 1]]) : weighted(rng, [['slate', 4], ['tile', 2], ['wood', 2]]));
    mat = desert ? (rng.chance(0.4) ? 'stone' : 'adobe') : wet ? 'wood' : weighted(rng, [['stone', 5], ['plaster', 4]]);
  } else if (wealth === 'poor') {
    roof = POOR_ROOF[biome] ?? (rng.chance(0.7) ? 'thatch' : 'wood');
    mat = POOR_WALL[biome] ?? (rng.chance(0.6) ? 'wood' : 'log');
  } else {
    roof = weighted(rng, ROOFS[biome]);
    mat = weighted(rng, WALLS[biome]);
    // Cities build in stone and tile.
    if (city && !desert && !wet) {
      if (rng.chance(0.5)) roof = rng.chance(0.55) ? 'tile' : 'slate';
      if (rng.chance(0.5)) mat = rng.chance(0.5) ? 'stone' : 'plaster';
    }
  }
  // Barns and stables are plain wood (logs in the snow, mud brick in the desert).
  if (type === 'farm' || type === 'stable' || type === 'mill') {
    mat = desert ? 'adobe' : biome === 'snow' || biome === 'mountain' ? (rng.chance(0.5) ? 'log' : 'stone') : 'wood';
    if (roof === 'tile' || roof === 'slate') roof = biome === 'mountain' || biome === 'snow' ? roof : rng.chance(0.6) ? 'thatch' : 'wood';
  }
  const stilts = (biome === 'swamp' && (type === 'house' || type === 'farm' || type === 'shop' || type === 'inn' || type === 'ruin')) || (biome === 'jungle' && type === 'house' && rng.chance(0.4));
  return { roof, ...(mat === 'wood' ? {} : { mat }), ...(stilts ? { stilts: true as const } : {}) };
}

// ---------------------------------------------------------------------------
// Where outdoor things can go (a fine map of what's taken, in half squares)
// ---------------------------------------------------------------------------

export class Yard {
  private readonly cells: Uint8Array;
  private readonly cw: number;
  private readonly ch: number;
  readonly w: number;
  readonly h: number;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.cw = Math.ceil(w * 2);
    this.ch = Math.ceil(h * 2);
    this.cells = new Uint8Array(this.cw * this.ch);
  }
  private fill(x0: number, y0: number, x1: number, y1: number, inside: (p: Point) => boolean) {
    for (let j = Math.max(0, Math.floor(y0 * 2)); j <= Math.min(this.ch - 1, Math.floor(y1 * 2)); j++)
      for (let i = Math.max(0, Math.floor(x0 * 2)); i <= Math.min(this.cw - 1, Math.floor(x1 * 2)); i++) {
        if (this.cells[j * this.cw + i]) continue;
        if (inside({ x: (i + 0.5) / 2, y: (j + 0.5) / 2 })) this.cells[j * this.cw + i] = 1;
      }
  }
  blockPoly(poly: Point[], m = 0) {
    const xs = poly.map((p) => p.x);
    const ys = poly.map((p) => p.y);
    this.fill(Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m, (p) => pointInPoly(p, poly) || (m > 0 && poly.some((a, i) => distToSegment(p, a, poly[(i + 1) % poly.length]) < m)));
  }
  blockLine(pts: Point[], r: number) {
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k];
      const b = pts[k + 1];
      this.fill(Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r, (p) => distToSegment(p, a, b) < r);
    }
  }
  blockDisc(c: Point, r: number) {
    this.fill(c.x - r, c.y - r, c.x + r, c.y + r, (p) => dist(p, c) < r);
  }
  isFree(p: Point) {
    const i = Math.floor(p.x * 2);
    const j = Math.floor(p.y * 2);
    return i >= 2 && j >= 2 && i < this.cw - 2 && j < this.ch - 2 && !this.cells[j * this.cw + i];
  }
  /** Whether a box (centre, size, angle) grown by `pad` is all free. */
  freeRect(c: Point, w: number, h: number, a: number, pad = 0.1) {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const W = w / 2 + pad;
    const H = h / 2 + pad;
    const nx = Math.max(1, Math.ceil((W * 2) / 0.4));
    const ny = Math.max(1, Math.ceil((H * 2) / 0.4));
    for (let j = 0; j <= ny; j++)
      for (let i = 0; i <= nx; i++) {
        const lx = -W + (2 * W * i) / nx;
        const ly = -H + (2 * H * j) / ny;
        if (!this.isFree({ x: c.x + lx * ca - ly * sa, y: c.y + lx * sa + ly * ca })) return false;
      }
    return true;
  }
  takeRect(c: Point, w: number, h: number, a: number, pad = 0) {
    this.blockPoly(rect(c.x, c.y, w + pad * 2, h + pad * 2, a));
  }
}

/** Outdoor things, placed only where the yard is free. */
export class Props {
  readonly out: Feature[] = [];
  readonly yard: Yard;
  constructor(yard: Yard) {
    this.yard = yard;
  }
  /** A thing (whole squares) at c turned by a; false (and nothing placed) if it doesn't fit. */
  put(kind: string, c: Point, w: number, h: number, a: number, pad = 0.1): boolean {
    if (!this.yard.freeRect(c, w, h, a, pad)) return false;
    this.place(kind, c, w, h, a);
    return true;
  }
  /** Placed without asking (a group already checked as a whole). */
  place(kind: string, c: Point, w: number, h: number, a: number) {
    this.yard.takeRect(c, w, h, a, 0.05);
    this.out.push({ t: 'furniture', kind, x: r2(c.x), y: r2(c.y), w, h, a: Math.round(a * 1000) / 1000 });
  }
  /** Several things that go together, all or none. */
  group(items: { kind: string; c: Point; w: number; h: number; a: number }[], pad = 0.1): boolean {
    if (!items.every((it) => this.yard.freeRect(it.c, it.w, it.h, it.a, pad))) return false;
    for (const it of items) this.place(it.kind, it.c, it.w, it.h, it.a);
    return true;
  }
}

// ---------------------------------------------------------------------------
// Things by the buildings that use them
// ---------------------------------------------------------------------------

export interface BuiltInfo {
  type: BuildingType;
  c: Point;
  u: Point;
  n: Point;
  W: number;
  D: number;
  made: MadeBuilding;
}

export interface YardOptions {
  biome: Biome;
  wealth: Wealth;
  fishing?: boolean;
  city?: boolean;
  ruined?: boolean;
}

/** Keeps doorways and the way out of them clear of outdoor things. */
export function keepDoorsClear(yard: Yard, made: MadeBuilding) {
  for (const d of made.inside) if (d.t === 'door') yard.blockDisc(d, 1.35);
  const { at, inside, outside } = made.door;
  const out = { x: outside.x - inside.x, y: outside.y - inside.y };
  const L = Math.hypot(out.x, out.y) || 1;
  yard.blockLine([at, { x: at.x + (out.x / L) * 3.2, y: at.y + (out.y / L) * 3.2 }], 1.05);
}

/**
 * Things kept outside a building, next to it and fitting what it's for: barrels, firewood and a
 * washing line by houses, tables and benches outside the inn, an anvil, coal and a weapon rack
 * by the smithy, hay, a cart, a trough and a pen at farms, goods by a shop door, braziers at a
 * temple or keep. Never in a doorway (see keepDoorsClear) or on a road.
 */
export function furnishYard(P: Props, rng: Rng, b: BuiltInfo, o: YardOptions, extra: Feature[]) {
  const { c, u, n, W, D, type } = b;
  const A = Math.atan2(u.y, u.x);
  const at = (x: number, y: number) => ({ x: c.x + u.x * x + n.x * y, y: c.y + u.y * x + n.y * y });
  const door = b.made.door.at;
  const doorX = (door.x - c.x) * u.x + (door.y - c.y) * u.y;
  const desert = o.biome === 'desert';
  const barrel = desert || o.biome === 'underdark' ? 'urn' : 'barrel';
  // Against the main part's walls: side 0 front, 1 right, 2 back, 3 left; t from -0.5 to 0.5 along it.
  const wallSpot = (side: number, t: number, len: number, d: number, gap = 0.12) => {
    if (side === 0) return { c: at(t * Math.max(0, W - len), -D / 2 - gap - d / 2), a: A };
    if (side === 2) return { c: at(t * Math.max(0, W - len), D / 2 + gap + d / 2), a: A };
    if (side === 1) return { c: at(W / 2 + gap + d / 2, t * Math.max(0, D - len)), a: A + Math.PI / 2 };
    return { c: at(-W / 2 - gap - d / 2, t * Math.max(0, D - len)), a: A + Math.PI / 2 };
  };
  const byWall = (kind: string, len: number, d: number, sides: number[], tries = 5) => {
    for (let k = 0; k < tries; k++) {
      const s = wallSpot(rng.pick(sides), rng.range(-0.5, 0.5), len, d);
      if (P.put(kind, s.c, len, d, s.a)) return true;
    }
    return false;
  };
  // A row of small things (barrels, crates, sacks) along a wall, one or two deep.
  const cluster = (kinds: string[], count: number, sides: number[]) => {
    for (let k = 0; k < 5; k++) {
      const side = rng.pick(sides);
      const t = rng.range(-0.5, 0.5);
      const first = wallSpot(side, t, 1, 1);
      if (!P.put(rng.pick(kinds), first.c, 1, 1, first.a + rng.range(-0.15, 0.15))) continue;
      const along = { x: Math.cos(first.a), y: Math.sin(first.a) };
      const away = { x: -along.y, y: along.x };
      // (outwards from the wall: the front and right walls face the other way round)
      const sign = side <= 1 ? -1 : 1;
      const spots = [
        { x: first.c.x + along.x * 1.02, y: first.c.y + along.y * 1.02 },
        { x: first.c.x - along.x * 1.02, y: first.c.y - along.y * 1.02 },
        { x: first.c.x + away.x * 1.02 * sign, y: first.c.y + away.y * 1.02 * sign },
      ];
      for (let i = 1; i < count; i++) {
        const p = spots[i - 1];
        if (p) P.put(rng.pick(kinds), p, 1, 1, first.a + rng.range(-0.2, 0.2), 0.02);
      }
      return true;
    }
    return false;
  };
  // A free-standing thing in the yard beside or behind the building.
  const inYard = (kind: string, w: number, h: number, where: 'side' | 'back', turn = 0, tries = 6) => {
    for (let k = 0; k < tries; k++) {
      const s = rng.chance(0.5) ? 1 : -1;
      const p = where === 'side' ? at(s * (W / 2 + 0.4 + Math.max(w, h) / 2 + rng.range(0.3, 1.4)), rng.range(-D / 3, D / 3)) : at(rng.range(-W / 3, W / 3), D / 2 + 0.4 + h / 2 + rng.range(0.5, 2));
      const a = (where === 'side' ? A + Math.PI / 2 : A) + turn + rng.range(-0.25, 0.25);
      if (P.put(kind, p, w, h, a, 0.25)) return p;
    }
    return null;
  };
  // Beside the door on the front wall (signs, lanterns, braziers, goods).
  const flankDoor = (kind: string, len: number, d: number, gapFromDoor: number, both: boolean) => {
    let any = false;
    for (const s of both ? [-1, 1] : [rng.chance(0.5) ? -1 : 1]) {
      const x = doorX + s * gapFromDoor;
      if (Math.abs(x) > W / 2 - len / 2) continue;
      const p = at(x, -D / 2 - 0.12 - d / 2);
      any = P.put(kind, p, len, d, A, 0.02) || any;
    }
    return any;
  };
  // Tables with a bench each side, out in the yard (inns and taverns).
  const tables = (count: number) => {
    let made = 0;
    for (let k = 0; k < count * 4 && made < count; k++) {
      const s = rng.chance(0.5) ? 1 : -1;
      const p = at(s * (W / 2 + rng.range(2.4, 3.6)), rng.range(-D / 2 + 1, D / 2 - 1));
      const a = A + Math.PI / 2 + rng.range(-0.3, 0.3);
      const side = { x: -Math.sin(a), y: Math.cos(a) };
      if (P.group([
        { kind: 'table', c: p, w: 2, h: 1, a },
        { kind: 'bench', c: { x: p.x + side.x * 1.05, y: p.y + side.y * 1.05 }, w: 2, h: 1, a },
        { kind: 'bench', c: { x: p.x - side.x * 1.05, y: p.y - side.y * 1.05 }, w: 2, h: 1, a },
      ], 0.15)) made++;
    }
    return made;
  };
  // A fenced pen behind a farm, with a trough and hay in it.
  const pen = () => {
    const pw = rng.int(6, 9);
    const pd = rng.int(4, 6);
    for (let k = 0; k < 4; k++) {
      const off = rng.range(-W / 4, W / 4);
      const pc = at(off, D / 2 + 1.2 + pd / 2 + rng.range(0, 1));
      if (!P.yard.freeRect(pc, pw, pd, A, 0.3)) continue;
      const box = rect(pc.x, pc.y, pw, pd, A).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
      // Open on the side towards the house.
      const gateAt = (k2: number) => ({ x: r2(box[0].x + ((box[1].x - box[0].x) * k2) / pw), y: r2(box[0].y + ((box[1].y - box[0].y) * k2) / pw) });
      const g = rng.int(1, pw - 3);
      extra.push({ t: 'fence', pts: [gateAt(g + 2), box[1], box[2], box[3], box[0], gateAt(g)] });
      P.yard.takeRect(pc, pw, pd, A, 0.2);
      const inside = (x: number, y: number) => ({ x: pc.x + u.x * x + n.x * y, y: pc.y + u.y * x + n.y * y });
      P.out.push({ t: 'furniture', kind: 'trough', ...xy(inside(pw / 2 - 1.6, pd / 2 - 0.9)), w: 2, h: 1, a: r3(A) });
      if (rng.chance(0.7)) P.out.push({ t: 'furniture', kind: 'hay', ...xy(inside(-pw / 2 + 1.5, pd / 2 - 0.9)), w: 2, h: 1, a: r3(A + rng.range(-0.2, 0.2)) });
      return true;
    }
    return false;
  };

  const front = [0];
  const notFront = [1, 2, 3];
  const all = [0, 1, 2, 3];
  if (o.ruined || type === 'ruin') {
    for (let k = 0; k < rng.int(1, 3); k++) byWall('rubble', 1, 1, all);
    if (rng.chance(0.3)) byWall(barrel, 1, 1, notFront);
    return;
  }
  switch (type) {
    case 'house': {
      if (rng.chance(0.45)) cluster([barrel, barrel, 'crate'], rng.int(1, 3), notFront);
      if (rng.chance(o.biome === 'snow' || o.biome === 'mountain' ? 0.75 : 0.4)) byWall('firewood', 2, 1, notFront);
      if (o.wealth !== 'poor' && rng.chance(o.city ? 0.45 : 0.35)) flankDoor('flowers', 1, 1, rng.int(2, 3), rng.chance(0.5));
      if (rng.chance(0.18)) byWall('bench', 2, 1, front);
      if (!o.city && rng.chance(0.22)) inYard('laundry', 3, 1, 'back');
      if (o.city && rng.chance(0.12)) byWall('laundry', 3, 1, [2]);
      if (o.fishing) {
        if (rng.chance(0.55)) byWall('nets', 2, 1, notFront);
        if (rng.chance(0.4)) cluster(['crate', barrel], rng.int(1, 3), notFront);
        if (rng.chance(0.2)) inYard('boat', 2, 4, 'side');
      }
      if (!o.city && rng.chance(0.08)) inYard('cart', 2, 3, 'side');
      if (o.wealth === 'poor' && rng.chance(0.3)) byWall('crate', 1, 1, all);
      break;
    }
    case 'inn': {
      tables(rng.int(2, 3));
      cluster([barrel], rng.int(2, 3), [2, 1, 3]);
      if (rng.chance(0.6)) inYard(rng.chance(0.4) ? 'wagon' : 'cart', rng.chance(0.4) ? 3 : 2, rng.chance(0.4) ? 5 : 3, 'back');
      if (rng.chance(0.6)) byWall('trough', 2, 1, [1, 3]);
      flankDoor('lantern', 1, 1, 2, rng.chance(0.5));
      if (rng.chance(0.5)) byWall('firewood', 2, 1, notFront);
      break;
    }
    case 'smithy': {
      // The anvil out in the yard by a side wall, with coal and a quenching barrel.
      for (let k = 0; k < 6; k++) {
        const s = rng.chance(0.5) ? 1 : -1;
        const p = at(s * (W / 2 + 1.7), rng.range(-D / 4, D / 4));
        const along = { x: n.x, y: n.y };
        if (P.group([
          { kind: 'anvil', c: p, w: 1, h: 1, a: A + rng.range(-0.3, 0.3) },
          { kind: 'coal', c: { x: p.x + along.x * 1.1, y: p.y + along.y * 1.1 }, w: 1, h: 1, a: A },
          { kind: barrel, c: { x: p.x - along.x * 1.1, y: p.y - along.y * 1.1 }, w: 1, h: 1, a: A },
        ], 0.15)) break;
      }
      byWall('weapon rack', 2, 1, front);
      byWall('firewood', 2, 1, notFront);
      if (rng.chance(0.5)) cluster(['crate', 'coal'], 2, notFront);
      break;
    }
    case 'farm': {
      for (let k = rng.int(2, 4); k > 0; k--) byWall('hay', 2, 1, notFront) || inYard('hay', 2, 1, 'side');
      if (rng.chance(0.6)) inYard(rng.chance(0.25) ? 'wagon' : 'cart', rng.chance(0.25) ? 3 : 2, rng.chance(0.25) ? 5 : 3, 'side');
      if (rng.chance(0.5)) pen();
      else if (rng.chance(0.5)) byWall('trough', 2, 1, notFront);
      if (rng.chance(0.5)) cluster(['sack', barrel], rng.int(1, 3), notFront);
      if (rng.chance(0.4)) byWall('firewood', 2, 1, notFront);
      break;
    }
    case 'stable': {
      byWall('trough', 2, 1, [0, 1, 3]);
      for (let k = rng.int(1, 3); k > 0; k--) byWall('hay', 2, 1, notFront);
      if (rng.chance(0.6)) inYard(rng.chance(0.5) ? 'wagon' : 'cart', rng.chance(0.5) ? 3 : 2, rng.chance(0.5) ? 5 : 3, 'side');
      break;
    }
    case 'shop': {
      flankDoor('goods', 1, 1, rng.int(2, 3), true);
      if (rng.chance(0.6)) cluster(['crate', barrel, 'sack'], rng.int(2, 3), notFront);
      if (rng.chance(0.25)) byWall('bench', 2, 1, front);
      if (o.city && rng.chance(0.35)) flankDoor('lantern', 1, 1, 1.5, false);
      if (rng.chance(0.2)) inYard('cart', 2, 3, 'side');
      break;
    }
    case 'temple': {
      if (o.wealth !== 'poor') flankDoor('brazier', 1, 1, 2.5, true);
      for (let k = rng.int(1, 3); k > 0; k--) byWall('flowers', 1, 1, [0, 1, 3]);
      if (rng.chance(0.5)) byWall('bench', 2, 1, [1, 3]);
      break;
    }
    case 'hall': {
      flankDoor(o.wealth === 'rich' || o.city ? 'brazier' : 'lantern', 1, 1, 2.5, true);
      byWall('board', 2, 1, front);
      if (rng.chance(0.5)) byWall('bench', 2, 1, front);
      break;
    }
    case 'keep': {
      flankDoor('brazier', 1, 1, 2.5, true);
      byWall('weapon rack', 2, 1, notFront);
      byWall('weapon rack', 2, 1, notFront);
      cluster(['crate', barrel], 3, notFront);
      if (rng.chance(0.5)) inYard('cart', 2, 3, 'side');
      break;
    }
    case 'mill': {
      cluster(['sack'], 3, notFront);
      if (rng.chance(0.6)) inYard('cart', 2, 3, 'side');
      if (rng.chance(0.4)) cluster(['crate', barrel], 2, notFront);
      break;
    }
    case 'tower': {
      flankDoor('brazier', 1, 1, 1.5, false);
      byWall('weapon rack', 2, 1, notFront);
      if (rng.chance(0.5)) byWall(barrel, 1, 1, notFront);
      break;
    }
  }
}

const xy = (p: Point) => ({ x: r2(p.x), y: r2(p.y) });
const r3 = (a: number) => Math.round(a * 1000) / 1000;

// ---------------------------------------------------------------------------
// Squares: a market with a stage and stalls, or a village yard with a fire
// ---------------------------------------------------------------------------

const AWNINGS = ['#b5523b', '#3f6fa0', '#c9a23a', '#5d8a4e', '#8b4f8f', '#d8cdb0', '#a0634a'];

/**
 * A market square (fc91ba21): an octagonal wooden stage in the middle (towns and cities),
 * stalls with striped awnings round the edge facing in, carts, and crates and sacks of goods
 * behind the stalls. Stalls keep off the roads through the square (the yard has them blocked).
 */
export function furnishMarket(P: Props, rng: Rng, c: Point, sqR: number, opts: { stage: boolean; stalls: number; lanterns: boolean }, out: Feature[]) {
  if (opts.stage) {
    const s = sqR >= 11 ? 6 : 5;
    P.place('stage', c, s, s, r3(rng.range(-0.2, 0.2)));
  }
  let stalls = 0;
  const ring = sqR * 0.78;
  for (let k = 0; k < opts.stalls * 6 && stalls < opts.stalls; k++) {
    const a = rng.range(0, Math.PI * 2);
    const p = { x: c.x + Math.cos(a) * ring, y: c.y + Math.sin(a) * ring * 0.85 };
    const w = rng.chance(0.5) ? 3 : 2;
    const turn = a + Math.PI / 2;
    if (!P.yard.freeRect(p, w, 2, turn, 0.4)) continue;
    P.yard.takeRect(p, w, 2, turn, 0.3);
    out.push({ t: 'stall', x: r2(p.x), y: r2(p.y), w, h: 2, a: r3(turn), color: rng.pick(AWNINGS) });
    stalls++;
    // Goods stacked behind the stall.
    const back = { x: p.x + Math.cos(a) * 1.6, y: p.y + Math.sin(a) * 1.6 };
    if (rng.chance(0.7)) P.put(rng.pick(['crate', 'sack', 'goods', 'barrel']), back, 1, 1, turn + rng.range(-0.3, 0.3), 0.02);
  }
  for (let k = 0, carts = 0; k < 20 && carts < Math.max(1, Math.round(opts.stalls / 4)); k++) {
    const a = rng.range(0, Math.PI * 2);
    const p = { x: c.x + Math.cos(a) * sqR * 0.6, y: c.y + Math.sin(a) * sqR * 0.52 };
    if (P.put('cart', p, 2, 3, a + rng.range(-0.4, 0.4), 0.3)) carts++;
  }
  for (let k = 0; k < 12; k++) {
    const a = rng.range(0, Math.PI * 2);
    const p = { x: c.x + Math.cos(a) * sqR * rng.range(0.4, 0.7), y: c.y + Math.sin(a) * sqR * rng.range(0.35, 0.6) };
    P.put(rng.pick(['crate', 'barrel', 'sack', 'goods']), p, 1, 1, rng.range(0, Math.PI), 0.15);
  }
  if (opts.lanterns)
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      P.put('lantern', { x: c.x + Math.cos(a) * sqR * 0.92, y: c.y + Math.sin(a) * sqR * 0.8 }, 1, 1, 0, 0.05);
    }
}

/** A village's square or a yard (06cd97aa): a campfire with log seats, benches, a cart, a trough by the well. */
export function furnishYardSquare(P: Props, rng: Rng, c: Point, sqR: number, well: Point | null, opts: { fire: boolean }) {
  if (opts.fire) {
    for (let k = 0; k < 10; k++) {
      const a = rng.range(0, Math.PI * 2);
      const at = { x: c.x + Math.cos(a) * sqR * 0.5, y: c.y + Math.sin(a) * sqR * 0.45 };
      if (campfire(P, rng, at)) break;
    }
  }
  if (well && rng.chance(0.6)) {
    const a = rng.range(0, Math.PI * 2);
    P.put('trough', { x: well.x + Math.cos(a) * 2, y: well.y + Math.sin(a) * 2 }, 2, 1, a + Math.PI / 2, 0.1);
  }
  for (let k = 0, benches = 0; k < 12 && benches < 2; k++) {
    const a = rng.range(0, Math.PI * 2);
    if (P.put('bench', { x: c.x + Math.cos(a) * sqR * 0.8, y: c.y + Math.sin(a) * sqR * 0.7 }, 2, 1, a + Math.PI / 2, 0.15)) benches++;
  }
  if (rng.chance(0.6))
    for (let k = 0; k < 8; k++) {
      const a = rng.range(0, Math.PI * 2);
      if (P.put('cart', { x: c.x + Math.cos(a) * sqR * 0.7, y: c.y + Math.sin(a) * sqR * 0.6 }, 2, 3, a + rng.range(-0.5, 0.5), 0.3)) break;
    }
  for (let k = 0; k < 6; k++) {
    const a = rng.range(0, Math.PI * 2);
    P.put(rng.pick(['barrel', 'crate', 'crate', 'sack']), { x: c.x + Math.cos(a) * sqR * 0.75, y: c.y + Math.sin(a) * sqR * 0.65 }, 1, 1, rng.range(0, Math.PI), 0.1);
  }
}

/** A campfire with three or four logs round it to sit on. */
export function campfire(P: Props, rng: Rng, at: Point, logs = rng.int(3, 4)): boolean {
  const start = rng.range(0, Math.PI * 2);
  const items = [{ kind: 'campfire', c: at, w: 1, h: 1, a: 0 }];
  for (let k = 0; k < logs; k++) {
    const a = start + (k / logs) * Math.PI * 2 + rng.range(-0.25, 0.25);
    items.push({ kind: 'log', c: { x: at.x + Math.cos(a) * 1.9, y: at.y + Math.sin(a) * 1.9 }, w: 2, h: 1, a: r3(a + Math.PI / 2) });
  }
  return P.group(items, 0.05);
}

/** Lanterns on posts along a paved street, now and then, at its edge. */
export function streetLamps(P: Props, rng: Rng, pts: Point[], w: number, every: number) {
  let along = rng.range(0, every);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const L = dist(a, b);
    while (along < L) {
      const t = along / L;
      const dir = Math.atan2(b.y - a.y, b.x - a.x);
      const side = rng.chance(0.5) ? 1 : -1;
      const off = w / 2 + 0.75;
      const p = { x: a.x + (b.x - a.x) * t - Math.sin(dir) * off * side, y: a.y + (b.y - a.y) * t + Math.cos(dir) * off * side };
      P.put('lantern', p, 1, 1, 0, 0);
      along += every * rng.range(0.8, 1.2);
    }
    along -= L;
  }
}

// ---------------------------------------------------------------------------
// Monsters for places outside (camps, ruins, castles)
// ---------------------------------------------------------------------------

export const OUTDOOR_MONSTERS: Record<string, [string, number][]> = {
  bandits: [['bandit', 0.125], ['scout', 0.5], ['tough', 0.5], ['bandit-captain', 2], ['berserker', 2], ['tough-boss', 4]],
  goblins: [['goblin-warrior', 0.25], ['goblin-boss', 1], ['hobgoblin-warrior', 0.5], ['bugbear-warrior', 1], ['worg', 0.5], ['hobgoblin-captain', 3]],
  gnolls: [['gnoll-warrior', 0.5], ['hyena', 0], ['ogre', 2]],
  cult: [['cultist', 0.125], ['cultist-fanatic', 2], ['priest', 2]],
  soldiers: [['warrior-infantry', 0.125], ['guard', 0.125], ['scout', 0.5], ['warrior-veteran', 3], ['knight', 3], ['guard-captain', 4]],
  undead: [['skeleton', 0.25], ['zombie', 0.25], ['ghoul', 1], ['specter', 1], ['wight', 3], ['ghost', 4]],
  beasts: [['wolf', 0.25], ['giant-spider', 1], ['dire-wolf', 1], ['brown-bear', 1], ['owlbear', 3]],
  pirates: [['bandit', 0.125], ['pirate', 1], ['tough', 0.5], ['pirate-captain', 6]],
};

/** Monsters suited to the party's level: a few groups at the given spots. */
export function outdoorEncounters(rng: Rng, table: [string, number][], level: number, groups: number, spots: Point[]) {
  const suitable = table.filter(([, cr]) => cr <= Math.max(0.25, level / 2) && cr >= level / 10);
  const list = suitable.length ? suitable : table.slice(0, 2);
  const out: { monster: string; count: number; x: number; y: number }[] = [];
  const free = [...spots];
  for (let g = 0; g < groups && free.length; g++) {
    // The strongest suitable one leads the last group.
    const [monster, cr] = g === groups - 1 && groups > 1 ? list.reduce((a, b) => (b[1] > a[1] ? b : a)) : rng.pick(list);
    const spot = free.splice(rng.int(0, free.length - 1), 1)[0];
    out.push({ monster, count: Math.max(1, Math.min(6, Math.round(level / Math.max(cr, 0.25) / (g === groups - 1 && groups > 1 ? 6 : 3)))), x: r2(spot.x), y: r2(spot.y) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Places with buildings of their own (castles, forts, camps): shared pieces
// ---------------------------------------------------------------------------

type Wall = number[];
const edgesOf = (poly: Point[]): Wall[] => poly.map((p, i) => [p.x, p.y, poly[(i + 1) % poly.length].x, poly[(i + 1) % poly.length].y]);
const ringOf = (c: Point, r: number, n = 8) => Array.from({ length: n }, (_, k) => ({ x: r2(c.x + Math.cos(((k + 0.5) / n) * Math.PI * 2) * r), y: r2(c.y + Math.sin(((k + 0.5) / n) * Math.PI * 2) * r) }));
function distToLine(p: Point, pts: Point[]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) best = Math.min(best, distToSegment(p, pts[i], pts[i + 1]));
  return best;
}

/** What a castle, a fort or a camp is being built into. */
class Site {
  readonly features: Feature[] = [];
  readonly walls: Wall[] = [];
  readonly entrances: Entrance[] = [];
  readonly npcs: Npc[] = [];
  readonly built: (BuiltInfo & { wealth: Wealth })[] = [];
  readonly yard: Yard;
  readonly props: Props;
  readonly flavour: ReturnType<typeof readContext>;
  readonly biome: Biome;
  count = 0;
  readonly rng: Rng;
  readonly prng: Rng;
  readonly ctx: PlaceContext;
  readonly w: number;
  readonly h: number;
  constructor(rng: Rng, prng: Rng, ctx: PlaceContext, w: number, h: number) {
    this.rng = rng;
    this.prng = prng;
    this.ctx = ctx;
    this.w = w;
    this.h = h;
    this.yard = new Yard(w, h);
    this.props = new Props(this.yard);
    this.flavour = readContext(ctx, rng);
    this.biome = biomeOf(ctx);
  }
  /** Whether a footprint (with a margin) is clear. */
  free(poly: Point[], pad: number) {
    const xs = poly.map((p) => p.x);
    const ys = poly.map((p) => p.y);
    for (let y = Math.min(...ys) - pad; y <= Math.max(...ys) + pad; y += 0.45)
      for (let x = Math.min(...xs) - pad; x <= Math.max(...xs) + pad; x += 0.45) {
        const p = { x, y };
        if ((pointInPoly(p, poly) || poly.some((a, i) => distToSegment(p, a, poly[(i + 1) % poly.length]) < pad)) && !this.yard.isFree(p)) return false;
      }
    return true;
  }
  /**
   * A walk-in building with its back towards `n` (its front faces the other way), named and
   * with whoever runs it. Null if it doesn't fit.
   */
  building(type: BuildingType, c: Point, n: Point, W: number, D: number, opts: { label?: string; name: string; role?: string; wealth?: Wealth; ruined?: boolean }) {
    const u = { x: n.y, y: -n.x };
    const rng = this.rng;
    const mats = materialsFor(this.prng, this.biome, type, opts.wealth ?? 'plain');
    const upstairs = !opts.ruined && hasUpstairs(type, W, D);
    const cellar = (type === 'keep' || type === 'hall' || type === 'temple') && rng.chance(0.5);
    const made = makeBuilding(rng, { id: `b${this.count + 1}`, type, c, u, n, W, D, shape: pickShape(rng, type), roof: mats.roof, label: opts.label, ruined: opts.ruined, cellar, upstairs, seed: rng.int(1, 1e9) });
    if (!made.footprint.every((poly) => this.free(poly, 0.6))) return null;
    if (mats.mat) made.building.mat = mats.mat;
    this.count++;
    for (const poly of made.footprint) this.yard.blockPoly(poly, 0.05);
    keepDoorsClear(this.yard, made);
    this.features.push(made.building, ...made.inside);
    this.built.push({ type, c, u, n, W, D, made, wealth: opts.wealth ?? 'plain' });
    const id = `e${this.entrances.length}`;
    this.entrances.push({ id, name: opts.name, kind: 'building', building: type, x: made.door.front.x, y: made.door.front.y, targetId: null, embedded: true, bid: made.building.id });
    if (made.upstairs) this.entrances.push({ id: `u${this.count}`, name: `${opts.name}: upstairs`, kind: 'up', x: made.upstairs.x, y: made.upstairs.y, targetId: null, bid: made.building.id });
    if (made.cellar) this.entrances.push({ id: `c${this.count}`, name: `${opts.name}: ${type === 'temple' ? 'crypt' : 'cellar'}`, kind: 'deeper', x: made.cellar.x, y: made.cellar.y, targetId: null, hidden: true, bid: made.building.id });
    if (opts.role && !opts.ruined) this.npcs.push(makeNpc(rng, opts.role, this.flavour, id, this.npcs));
    return made;
  }
  /** A wall along `pts` (stone, or a wooden palisade), blocking movement. */
  wall(pts: Point[], stone: boolean) {
    this.features.push({ t: 'fence', pts: pts.map(xy), ...(stone ? { stone: true } : {}) });
    for (let i = 0; i < pts.length - 1; i++) this.walls.push([r2(pts[i].x), r2(pts[i].y), r2(pts[i + 1].x), r2(pts[i + 1].y)]);
    this.yard.blockLine(pts, stone ? 2.2 : 1.2);
  }
  tower(p: Point, r: number) {
    this.features.push({ t: 'tower', x: r2(p.x), y: r2(p.y), r });
    this.walls.push(...edgesOf(ringOf(p, r)));
    this.yard.blockDisc(p, r + 0.6);
  }
  well(p: Point) {
    const at = xy(p);
    this.features.push({ t: 'well', ...at });
    this.walls.push(...edgesOf(ringOf(at, 0.75)));
    this.yard.blockDisc(at, 1.3);
  }
  /** Woods: where the noise says (thicker near the edge), not on anything taken. */
  trees(noise: (x: number, y: number, s?: number) => number, keep: (p: Point) => boolean, thick: number, sizes: [number, number]) {
    const rng = this.rng;
    const step = 2.4;
    for (let y = step * 0.5; y < this.h; y += step)
      for (let x = step * 0.5; x < this.w; x += step) {
        const p = { x: x + rng.range(-1, 1), y: y + rng.range(-1, 1) };
        const edge = Math.min(p.x, p.y, this.w - p.x, this.h - p.y);
        const v = noise(p.x, p.y, 26) + (edge < 12 ? (12 - edge) / 30 : 0);
        if (v < thick || !keep(p)) continue;
        const r = rng.range(sizes[0], sizes[1]);
        if (!this.yard.isFree(p) || !this.yard.isFree({ x: p.x + r * 0.5, y: p.y }) || !this.yard.isFree({ x: p.x - r * 0.5, y: p.y })) continue;
        this.features.push({ t: 'tree', x: r2(p.x), y: r2(p.y), r: r2(r) });
      }
  }
  boulders(count: number, keep: (p: Point) => boolean) {
    for (let i = 0; i < count; i++) {
      const p = { x: this.rng.range(4, this.w - 4), y: this.rng.range(4, this.h - 4) };
      const poly = rockOn(this.rng, p, this.rng.range(1, 2.6), 7);
      if (!keep(p) || !this.free(poly, 0.5)) continue;
      this.features.push({ t: 'rock', poly });
      this.walls.push(...edgesOf(poly));
      this.yard.blockPoly(poly, 0.3);
    }
  }
  done(seed: number, name: string, start: Point, encounters: { monster: string; count: number; x: number; y: number }[]): GeneratedPlace {
    // (things outside under the trees and walls: trees were kept off them already)
    this.features.push(...this.props.out);
    this.features.push({ t: 'label', x: this.w / 2, y: 4, text: name });
    return {
      name,
      kind: 'village',
      seed,
      size: { w: this.w, h: this.h },
      ground: 'grass',
      features: this.features,
      walls: this.walls,
      entrances: this.entrances,
      npcs: this.npcs,
      start: onSquare(start),
      context: this.ctx,
      ...(encounters.length ? { encounters } : {}),
    };
  }
}

const hostileMood = (ctx: PlaceContext) => /war|danger|haunt|abandon|besieg|occupied|fallen|ruin/.test(`${ctx.mood} ${ctx.description}`.toLowerCase());

/** Who holds a fort or castle that has fallen to enemies, from the description. */
function occupiers(ctx: PlaceContext, rng: Rng) {
  const text = `${ctx.mood} ${ctx.description}`.toLowerCase();
  if (/haunt|ghost|undead|curse/.test(text)) return 'undead';
  if (/goblin|hobgoblin|bugbear|orc/.test(text)) return 'goblins';
  if (/gnoll/.test(text)) return 'gnolls';
  if (/cult/.test(text)) return 'cult';
  return rng.pick(['bandits', 'goblins']);
}

// ---------------------------------------------------------------------------
// A castle on its own
// ---------------------------------------------------------------------------

const CASTLE = { small: { w: 90, h: 72 }, medium: { w: 110, h: 86 }, large: { w: 130, h: 100 } };

/**
 * A castle: a curtain wall with round towers at its corners and a gatehouse where the road comes
 * in, a cobbled bailey with a great keep facing the gate, and barracks, a chapel, stables, a
 * forge and a storehouse with their backs to the walls. A training yard, braziers, a well; fields
 * and woods outside.
 */
export function generateCastle(seed: number, ctx: PlaceContext, name?: string): GeneratedPlace {
  const rng = makeRng(seed);
  const prng = makeRng(seed ^ 0x51a7e);
  const { w, h } = CASTLE[ctx.size];
  const S = new Site(rng, prng, ctx, w, h);
  const noise = makeNoise(seed);
  const castleName = name || `${rng.pick(['Castle', 'Castle', 'Keep of'])} ${placeName(rng)}`;
  const c = { x: w * rng.range(0.46, 0.54), y: h * rng.range(0.46, 0.54) };
  const R = Math.min(w, h) * 0.32;
  // The curtain wall: a rough polygon, its corners a little in and out.
  const sides = rng.int(5, 8);
  const turn = rng.range(0, Math.PI * 2);
  const corners = Array.from({ length: sides }, (_, k) => {
    const a = turn + (k / sides) * Math.PI * 2;
    const r = R * rng.range(0.9, 1.06);
    return { x: c.x + Math.cos(a) * r * 1.15, y: c.y + Math.sin(a) * r };
  });
  const loopLine = [...corners, corners[0]];
  const inside = (p: Point, m: number) => (pointInPoly(p, corners) ? distToLine(p, loopLine) > m : m < 0 && distToLine(p, loopLine) < -m);
  // The road comes in through the middle of one side.
  const gi = rng.int(0, sides - 1);
  const ga = corners[gi];
  const gb = corners[(gi + 1) % sides];
  const gate = { x: (ga.x + gb.x) / 2, y: (ga.y + gb.y) / 2 };
  const along = { x: (gb.x - ga.x) / dist(ga, gb), y: (gb.y - ga.y) / dist(ga, gb) };
  // (outwards: square to the wall, away from the middle)
  let dir = { x: along.y, y: -along.x };
  if ((gate.x - c.x) * dir.x + (gate.y - c.y) * dir.y < 0) dir = { x: -dir.x, y: -dir.y };
  const road = chaikin(wobblyPath(rng, gate, toEdge(gate, Math.atan2(dir.y, dir.x) + rng.range(-0.3, 0.3), w, h), 3, 8), 3);
  S.features.push({ t: 'road', pts: [xy({ x: gate.x - dir.x * 3, y: gate.y - dir.y * 3 }), ...road.map(xy)], w: 3 });
  // The bailey: cobbles inside the wall.
  S.features.push({ t: 'square', poly: corners.map((p) => xy({ x: c.x + (p.x - c.x) * 0.95, y: c.y + (p.y - c.y) * 0.95 })), paved: true });
  // The wall, leaving the gateway between two gate towers.
  const g1 = { x: gate.x - along.x * 2.6, y: gate.y - along.y * 2.6 };
  const g2 = { x: gate.x + along.x * 2.6, y: gate.y + along.y * 2.6 };
  S.yard.blockLine(road, 2);
  S.yard.blockLine([gate, { x: gate.x - dir.x * 7, y: gate.y - dir.y * 7 }], 2.2);
  S.wall([g2, ...Array.from({ length: sides }, (_, k) => corners[(gi + 1 + k) % sides]), g1], true);
  for (const k of corners) S.tower(k, 2.4);
  S.tower(g1, 2.1);
  S.tower(g2, 2.1);
  // The great keep, facing the gate across the bailey.
  const keepN = { x: -dir.x, y: -dir.y };
  const KW = rng.int(13, 15) + (ctx.size === 'large' ? 2 : 0);
  const KD = rng.int(10, 12);
  let keep: MadeBuilding | null = null;
  for (let back = R * 0.3; back > -R * 0.3 && !keep; back -= 1)
    keep = S.building('keep', { x: c.x + keepN.x * back, y: c.y + keepN.y * back }, keepN, KW, KD, { label: castleName, name: 'The Keep', role: 'lord of the castle', wealth: 'rich' });
  // The way from the gate to the keep's door stays open.
  if (keep) S.yard.blockLine([gate, keep.door.outside], 2);
  // Buildings with their backs to the wall, facing the bailey.
  const ring: { type: BuildingType; W: number; D: number; name: string; role?: string }[] = [
    { type: 'hall', W: rng.int(9, 11), D: 6, name: 'Barracks', role: 'captain of the guard' },
    { type: 'stable', W: rng.int(8, 10), D: 6, name: 'Stables', role: 'stablehand' },
    { type: 'smithy', W: 7, D: 6, name: 'Armoury Forge', role: 'blacksmith' },
    { type: 'temple', W: 6, D: 9, name: 'Chapel', role: 'chaplain' },
    { type: 'shop', W: 7, D: 5, name: 'Storehouse', role: 'quartermaster' },
  ];
  for (const b of ring) {
    for (let k = 0; k < 40; k++) {
      const a = rng.range(0, Math.PI * 2);
      const n = { x: Math.cos(a), y: Math.sin(a) };
      // In from the wall by the building's depth.
      let edge = 0;
      while (edge < R * 1.5 && inside({ x: c.x + n.x * edge, y: c.y + n.y * edge }, 0)) edge += 0.5;
      const back = edge - 3.3 - b.D / 2;
      if (back < 4) continue;
      if (S.building(b.type, { x: c.x + n.x * back, y: c.y + n.y * back }, n, b.W, b.D, { name: b.name, role: b.role })) break;
    }
  }
  for (let k = 0; k < 20; k++) {
    const p = { x: c.x + rng.range(-R, R) * 0.45, y: c.y + rng.range(-R, R) * 0.45 };
    if (S.yard.freeRect(p, 2, 2, 0, 0.6)) {
      S.well(p);
      break;
    }
  }
  for (const b of S.built) furnishYard(S.props, prng, b, { biome: S.biome, wealth: b.wealth }, S.features);
  // A training yard: practice targets in a row, a weapon rack by them.
  for (let k = 0; k < 30; k++) {
    const a = rng.range(0, Math.PI * 2);
    const p = { x: c.x + Math.cos(a) * R * 0.5, y: c.y + Math.sin(a) * R * 0.45 };
    const t = a + Math.PI / 2;
    const step = { x: Math.cos(t) * 1.6, y: Math.sin(t) * 1.6 };
    if (S.props.group([-1, 0, 1].map((i) => ({ kind: 'target', c: { x: p.x + step.x * i, y: p.y + step.y * i }, w: 1, h: 1, a })), 0.3)) {
      S.props.put('weapon rack', { x: p.x - Math.cos(a) * 2.4, y: p.y - Math.sin(a) * 2.4 }, 2, 1, t, 0.1);
      break;
    }
  }
  // Braziers inside the gate; carts, crates and barrels round the bailey.
  for (const s of [-1, 1]) S.props.put('brazier', { x: gate.x - dir.x * 3.4 + along.x * 2.6 * s, y: gate.y - dir.y * 3.4 + along.y * 2.6 * s }, 1, 1, 0, 0);
  for (let k = 0; k < 12; k++) {
    const a = rng.range(0, Math.PI * 2);
    const what = rng.pick(['crate', 'barrel', 'cart', 'crate', 'sack']);
    const big = what === 'cart';
    S.props.put(what, { x: c.x + Math.cos(a) * R * 0.75, y: c.y + Math.sin(a) * R * 0.65 }, big ? 2 : 1, big ? 3 : 1, rng.range(0, 3), 0.3);
  }
  // Outside: fields here and there, woods beyond.
  for (let k = 0; k < 8; k++) {
    const a = rng.range(0, Math.PI * 2);
    const fc = { x: c.x + Math.cos(a) * R * rng.range(1.7, 2.3), y: c.y + Math.sin(a) * R * rng.range(1.5, 2) };
    const poly = rect(fc.x, fc.y, rng.int(8, 12), rng.int(5, 8), a + Math.PI / 2 + rng.range(-0.3, 0.3)).map(xy);
    if (poly.some((p) => p.x < 2 || p.y < 2 || p.x > w - 2 || p.y > h - 2) || !S.free(poly, 0.5) || poly.some((p) => inside(p, -6))) continue;
    S.features.push({ t: 'field', poly, a: r2(a), crop: rng.pick(['soil', 'green', 'gold'] as const) });
    S.yard.blockPoly(poly, 0.3);
  }
  S.boulders(rng.int(2, 5), (p) => !inside(p, -6));
  S.trees(noise, (p) => !inside(p, -7), 0.55, [1.3, 2.1]);
  for (let i = 0; i < 2; i++) S.npcs.push(makeNpc(rng, rng.pick(['guard', 'squire', 'herald', 'cook']), S.flavour, undefined, S.npcs));
  const start = { x: gate.x + dir.x * 6, y: gate.y + dir.y * 6 };
  const encounters = hostileMood(ctx) ? outdoorEncounters(prng, OUTDOOR_MONSTERS[occupiers(ctx, prng)], ctx.level, 3, S.built.map((b) => b.made.door.outside)) : [];
  return S.done(seed, castleName, start, encounters);
}

// ---------------------------------------------------------------------------
// A fort with a gatehouse
// ---------------------------------------------------------------------------

const FORT = { small: { w: 80, h: 60 }, medium: { w: 96, h: 72 }, large: { w: 116, h: 86 } };

/**
 * A border fort (d4e78ad5) on a road: a square of walls with towers at the corners and a
 * gatehouse at each end where the road goes through; inside, a flagstone yard with barracks,
 * the commander's quarters, stables and stores, weapon racks, practice targets and braziers.
 * Wooden palisades in the woods and wetlands (now and then), stone elsewhere.
 */
export function generateFort(seed: number, ctx: PlaceContext, name?: string): GeneratedPlace {
  const rng = makeRng(seed);
  const prng = makeRng(seed ^ 0x51a7e);
  const { w, h } = FORT[ctx.size];
  const S = new Site(rng, prng, ctx, w, h);
  const noise = makeNoise(seed);
  const fortName = name || `${rng.pick(['Fort', 'Fort', 'Gatewatch', 'Bastion'])} ${placeName(rng)}`;
  const stone = !['woodland', 'swamp', 'jungle'].includes(S.biome) || rng.chance(0.4);
  const c = { x: w / 2 + rng.range(-3, 3), y: h / 2 + rng.range(-3, 3) };
  const a = rng.range(-0.3, 0.3);
  const u = { x: Math.cos(a), y: Math.sin(a) };
  const v = { x: -u.y, y: u.x };
  const FW = Math.round(Math.min(w, h) * 0.75);
  const FD = Math.round(Math.min(w, h) * 0.55);
  const at = (x: number, y: number) => ({ x: c.x + u.x * x + v.x * y, y: c.y + u.y * x + v.y * y });
  const corners = [at(-FW / 2, -FD / 2), at(FW / 2, -FD / 2), at(FW / 2, FD / 2), at(-FW / 2, FD / 2)];
  // The road runs through, in at one gate and out at the other.
  const gateA = at(-FW / 2, 0);
  const gateB = at(FW / 2, 0);
  const endA = toEdge(gateA, a + Math.PI + rng.range(-0.25, 0.25), w, h);
  const endB = toEdge(gateB, a + rng.range(-0.25, 0.25), w, h);
  const road = [...chaikin(wobblyPath(rng, endA, gateA, 3, 8), 3), ...chaikin(wobblyPath(rng, gateB, endB, 3, 8), 3)];
  S.features.push({ t: 'road', pts: road.map(xy), w: 3 });
  S.features.push({ t: 'square', poly: [at(-FW / 2 + 1, -FD / 2 + 1), at(FW / 2 - 1, -FD / 2 + 1), at(FW / 2 - 1, FD / 2 - 1), at(-FW / 2 + 1, FD / 2 - 1)].map(xy), paved: stone });
  S.yard.blockLine(road, 2);
  // Walls in two runs, each gateway 3 squares wide between gatehouse towers.
  const gap = 2.4;
  S.wall([at(-FW / 2, -gap), corners[0], corners[1], at(FW / 2, -gap)], stone);
  S.wall([at(FW / 2, gap), corners[2], corners[3], at(-FW / 2, gap)], stone);
  for (const k of corners) S.tower(k, stone ? 2.4 : 1.8);
  for (const g of [at(-FW / 2, -gap), at(-FW / 2, gap), at(FW / 2, -gap), at(FW / 2, gap)]) S.tower(g, stone ? 2 : 1.6);
  const inside = (p: Point, m: number) => {
    const lx = (p.x - c.x) * u.x + (p.y - c.y) * u.y;
    const ly = (p.x - c.x) * v.x + (p.y - c.y) * v.y;
    return Math.abs(lx) < FW / 2 - m && Math.abs(ly) < FD / 2 - m;
  };
  // Buildings with their backs to the long walls, facing the road through the middle.
  const list: { type: BuildingType; W: number; D: number; name: string; role?: string }[] = [
    { type: 'hall', W: rng.int(10, 12), D: 7, name: 'Barracks', role: 'sergeant' },
    { type: 'house', W: 7, D: 6, name: "Commander's Quarters", role: 'fort commander' },
    { type: 'stable', W: 9, D: 6, name: 'Stables', role: 'stablehand' },
    { type: 'shop', W: 7, D: 6, name: 'Stores', role: 'quartermaster' },
    ...(ctx.size !== 'small' ? [{ type: 'smithy' as const, W: 7, D: 6, name: 'Forge', role: 'blacksmith' }] : []),
  ];
  for (const b of list) {
    for (let k = 0; k < 30; k++) {
      const side = rng.chance(0.5) ? 1 : -1;
      const x = rng.range(-FW / 2 + 3 + b.W / 2, FW / 2 - 3 - b.W / 2);
      const p = at(x, side * (FD / 2 - 3.2 - b.D / 2));
      if (S.building(b.type, p, { x: v.x * side, y: v.y * side }, b.W, b.D, { name: b.name, role: b.role })) break;
    }
  }
  for (let k = 0; k < 20; k++) {
    const p = at(rng.range(-FW / 4, FW / 4), (rng.chance(0.5) ? 1 : -1) * rng.range(3.5, 6));
    if (S.yard.freeRect(p, 2, 2, 0, 0.6)) {
      S.well(p);
      break;
    }
  }
  for (const b of S.built) furnishYard(S.props, prng, b, { biome: S.biome, wealth: b.wealth }, S.features);
  // Braziers at both gates (inside and out), weapon racks, practice targets, carts and supplies.
  for (const [g, inward] of [[gateA, 1], [gateB, -1]] as const)
    for (const s of [-1, 1]) {
      S.props.put('brazier', { x: g.x + u.x * 3 * inward + v.x * 3 * s, y: g.y + u.y * 3 * inward + v.y * 3 * s }, 1, 1, 0, 0);
      S.props.put('brazier', { x: g.x - u.x * 3.5 * inward + v.x * 3.5 * s, y: g.y - u.y * 3.5 * inward + v.y * 3.5 * s }, 1, 1, 0, 0);
    }
  for (let k = 0; k < 6; k++) S.props.put('weapon rack', at(rng.range(-FW / 3, FW / 3), (rng.chance(0.5) ? 1 : -1) * rng.range(3, 5)), 2, 1, a, 0.2);
  for (let k = 0; k < 20; k++) {
    const p = at(rng.range(-FW / 3, FW / 3), (rng.chance(0.5) ? 1 : -1) * rng.range(3.5, FD / 2 - 4));
    if (S.props.group([-1, 0, 1].map((i) => ({ kind: 'target', c: { x: p.x + u.x * i * 1.6, y: p.y + u.y * i * 1.6 }, w: 1, h: 1, a })), 0.3)) break;
  }
  for (let k = 0; k < 16; k++) {
    const what = rng.pick(['crate', 'barrel', 'sack', 'cart', 'crate']);
    const big = what === 'cart';
    S.props.put(what, at(rng.range(-FW / 2 + 3, FW / 2 - 3), rng.range(-FD / 2 + 3, FD / 2 - 3)), big ? 2 : 1, big ? 3 : 1, a + rng.range(-0.3, 0.3), 0.3);
  }
  S.boulders(rng.int(3, 6), (p) => !inside(p, -6));
  S.trees(noise, (p) => !inside(p, -8), 0.5, [1.3, 2.2]);
  for (let i = 0; i < 2; i++) S.npcs.push(makeNpc(rng, rng.pick(['guard', 'scout', 'soldier', 'cook']), S.flavour, undefined, S.npcs));
  const start = { x: gateA.x - u.x * 7, y: gateA.y - u.y * 7 };
  const encounters = hostileMood(ctx) ? outdoorEncounters(prng, OUTDOOR_MONSTERS[occupiers(ctx, prng)], ctx.level, 3, S.built.map((b) => b.made.door.outside)) : [];
  return S.done(seed, fortName, start, encounters);
}

// ---------------------------------------------------------------------------
// A camp in the woods
// ---------------------------------------------------------------------------

const CAMP = { small: { w: 50, h: 40 }, medium: { w: 64, h: 50 }, large: { w: 80, h: 62 } };

type CampKind = 'bandits' | 'goblins' | 'gnolls' | 'cult' | 'soldiers' | 'traders' | 'hunters';

/**
 * A camp in a clearing in thick woods (35518247): a trodden dirt patch, tents round one or two
 * campfires with logs to sit on, bedrolls, crates and sacks, a path out. Who camps there comes
 * from the description and the mood: bandits, goblins, gnolls, cultists, soldiers (tents in
 * rows, weapon racks, targets), traders (wagons) or hunters. Hostile camps get monsters to suit
 * the party's level.
 */
export function generateCamp(seed: number, ctx: PlaceContext, name?: string): GeneratedPlace {
  const rng = makeRng(seed);
  const prng = makeRng(seed ^ 0x51a7e);
  const { w, h } = CAMP[ctx.size];
  const S = new Site(rng, prng, ctx, w, h);
  const noise = makeNoise(seed);
  const text = `${ctx.mood} ${ctx.description}`.toLowerCase();
  const kind: CampKind = /goblin|hobgoblin|bugbear/.test(text)
    ? 'goblins'
    : /gnoll/.test(text)
      ? 'gnolls'
      : /cult|ritual/.test(text)
        ? 'cult'
        : /soldier|army|war|legion|knight/.test(text)
          ? 'soldiers'
          : /trade|merchant|caravan|festiv|market|busy/.test(text)
            ? 'traders'
            : /bandit|outlaw|thie|danger|brigand/.test(text)
              ? 'bandits'
              : /hunt|peace|travel/.test(text)
                ? 'hunters'
                : rng.pick(['bandits', 'hunters', 'traders', 'goblins'] as const);
  const campName = name || `${{ bandits: "Bandits'", goblins: 'Goblin', gnolls: 'Gnoll', cult: "Cultists'", soldiers: 'Army', traders: "Traders'", hunters: "Hunters'" }[kind]} Camp`;
  const c = { x: w * rng.range(0.44, 0.56), y: h * rng.range(0.44, 0.56) };
  const R = Math.min(w, h) * 0.3;
  // The clearing (grass) and the trodden patch in it (dirt).
  const clearing = Array.from({ length: 14 }, (_, k) => {
    const a = (k / 14) * Math.PI * 2;
    const r = R * (1.2 + (noise(Math.cos(a) * 9 + 50, Math.sin(a) * 9 + 50, 4) - 0.5) * 0.7);
    return { x: c.x + Math.cos(a) * r * 1.2, y: c.y + Math.sin(a) * r };
  });
  const patch = Array.from({ length: 12 }, (_, k) => {
    const a = (k / 12) * Math.PI * 2;
    const r = R * 0.62 * rng.range(0.8, 1.15);
    return xy({ x: c.x + Math.cos(a) * r * 1.15, y: c.y + Math.sin(a) * r });
  });
  S.features.push({ t: 'square', poly: patch });
  // A path out to the edge.
  const out = rng.range(0, Math.PI * 2);
  const path = chaikin(wobblyPath(rng, c, toEdge(c, out, w, h), 2.5, 6), 3);
  S.features.push({ t: 'road', pts: path.slice(Math.floor(path.length * 0.12)).map(xy), w: 2 });
  S.yard.blockLine(path.slice(Math.floor(path.length * 0.25)), 1.4);
  // Campfires first (they are the middle of things), then tents round them, fronts in.
  const fires: Point[] = [];
  const fireCount = ctx.size === 'small' ? 1 : rng.int(1, 2) + (kind === 'soldiers' ? 1 : 0);
  for (let k = 0; k < 40 && fires.length < fireCount; k++) {
    const a = rng.range(0, Math.PI * 2);
    const p = { x: c.x + Math.cos(a) * R * rng.range(0, 0.45), y: c.y + Math.sin(a) * R * rng.range(0, 0.4) };
    if (fires.some((f) => dist(f, p) < 7)) continue;
    if (campfire(S.props, rng, p)) {
      fires.push(p);
      S.yard.blockDisc(p, 3.2);
    }
  }
  const tents = { small: 4, medium: 6, large: 9 }[ctx.size] + (kind === 'soldiers' ? 3 : 0);
  let made = 0;
  if (kind === 'soldiers') {
    // In rows, all facing the same way, the captain's big tent at one end.
    const ta = rng.range(0, Math.PI);
    const tu = { x: Math.cos(ta), y: Math.sin(ta) };
    const tv = { x: -tu.y, y: tu.x };
    S.props.put('tent', { x: c.x + tv.x * R * 0.8, y: c.y + tv.y * R * 0.8 }, 4, 5, ta, 0.4);
    for (let row = -1; row <= 1; row++)
      for (let col = -3; col <= 3 && made < tents; col++) {
        const p = { x: c.x + tu.x * col * 4.4 + tv.x * row * 6.5, y: c.y + tu.y * col * 4.4 + tv.y * row * 6.5 };
        if (!pointInPoly(p, clearing)) continue;
        if (S.props.put('tent', p, 3, 3, ta, 0.4)) made++;
      }
  } else {
    for (let k = 0; k < 200 && made < tents; k++) {
      const a = rng.range(0, Math.PI * 2);
      const big = made === 0;
      const r = R * rng.range(0.55, 0.95);
      const p = { x: c.x + Math.cos(a) * r * 1.15, y: c.y + Math.sin(a) * r };
      if (!pointInPoly(p, clearing)) continue;
      const size = big ? [4, 4] : rng.chance(0.3) ? [2, 3] : [3, 3];
      // Their fronts face the middle of the camp.
      if (S.props.put('tent', p, size[0], size[1], a + Math.PI / 2 + rng.range(-0.2, 0.2), 0.5)) {
        made++;
        if (rng.chance(0.5)) S.props.put('bedroll', { x: p.x - Math.cos(a) * (size[1] / 2 + 1.3), y: p.y - Math.sin(a) * (size[1] / 2 + 1.3) }, 1, 2, a + Math.PI / 2 + rng.range(-0.4, 0.4), 0.05);
      }
    }
  }
  // Bedrolls by the fires; supplies; and what each kind of camp has.
  for (const f of fires)
    for (let k = rng.int(1, 3); k > 0; k--) {
      const a = rng.range(0, Math.PI * 2);
      S.props.put('bedroll', { x: f.x + Math.cos(a) * 4, y: f.y + Math.sin(a) * 4 }, 1, 2, a, 0.05);
    }
  const things: [string, number, number][] =
    kind === 'traders'
      ? [['wagon', 3, 5], ['wagon', 3, 5], ['cart', 2, 3], ['crate', 1, 1], ['crate', 1, 1], ['barrel', 1, 1], ['sack', 1, 1], ['goods', 1, 1]]
      : kind === 'soldiers'
        ? [['weapon rack', 2, 1], ['weapon rack', 2, 1], ['target', 1, 1], ['target', 1, 1], ['wagon', 3, 5], ['crate', 1, 1], ['barrel', 1, 1], ['brazier', 1, 1]]
        : kind === 'cult'
          ? [['brazier', 1, 1], ['brazier', 1, 1], ['altar', 2, 1], ['crate', 1, 1], ['sack', 1, 1]]
          : kind === 'hunters'
            ? [['rack', 2, 1], ['firewood', 2, 1], ['crate', 1, 1], ['sack', 1, 1], ['barrel', 1, 1]]
            : [['weapon rack', 2, 1], ['crate', 1, 1], ['crate', 1, 1], ['barrel', 1, 1], ['sack', 1, 1], ['chest', 1, 1], ['cart', 2, 3], ['firewood', 2, 1]];
  for (const [k, tw, th] of things)
    for (let tries = 0; tries < 12; tries++) {
      const a = rng.range(0, Math.PI * 2);
      const r = R * rng.range(0.2, 1);
      if (S.props.put(k, { x: c.x + Math.cos(a) * r * 1.15, y: c.y + Math.sin(a) * r }, tw, th, rng.range(0, Math.PI), 0.25)) break;
    }
  // Thick woods all round the clearing, a few young trees at its edge.
  S.boulders(rng.int(1, 4), (p) => !pointInPoly(p, patch));
  S.trees(noise, (p) => !pointInPoly(p, clearing), -1, [1.8, 2.8]);
  S.trees((x, y) => noise(x + 31, y + 17, 9), (p) => pointInPoly(p, clearing) && !pointInPoly(p, patch) && dist(p, c) > R * 0.9, 0.62, [1, 1.5]);
  const hostile = kind === 'bandits' || kind === 'goblins' || kind === 'gnolls' || kind === 'cult';
  const spots = S.props.out.flatMap((f) => (f.t === 'furniture' && (f.kind === 'tent' || f.kind === 'campfire') ? [{ x: f.x + 2, y: f.y + 1.5 }] : []));
  const encounters = hostile ? outdoorEncounters(prng, OUTDOOR_MONSTERS[kind], ctx.level, Math.min(4, 1 + fires.length + Math.floor(made / 4)), spots) : [];
  if (!hostile) {
    const roles = kind === 'traders' ? ['caravan master', 'merchant', 'caravan guard', 'cook'] : kind === 'soldiers' ? ['captain of the guard', 'soldier', 'scout', 'quartermaster'] : ['hunter', 'trapper', 'traveller', 'old storyteller'];
    for (let i = 0; i < rng.int(2, 4); i++) S.npcs.push(makeNpc(rng, roles[Math.min(i, roles.length - 1)], S.flavour, undefined, S.npcs));
  }
  // The party comes in along the path, at the edge of the clearing.
  const walkIn = path.find((p) => !pointInPoly(p, clearing)) ?? path[path.length - 1];
  return S.done(seed, campName, walkIn, encounters);
}
