// Open land: one big map that grows as the party explores it. The land is cut
// into square chunks; each is made from the seed the first time someone comes
// near, so the same campaign always gets the same land. Roads run between
// crossroads on a coarse lattice; some crossroads have a village (with walk-in
// buildings), some roads have a farm, and the wild has woods, boulders, caves
// and ruins.

import type { Point } from './geometry.ts';
import { CHUNK, LAND_CHUNKS, chunkOf, type Entrance, type Feature, type Npc, type Place, type PlaceContext } from './places.ts';
import { makeNoise, makeRng, placeName } from './random.ts';
import { blob, onSquare, pointInPoly, r2 } from './shapes.ts';
import { makeBuilding, pickShape, shiftFeature } from './buildings.ts';
import { chaikin, distToPolyline, generateVillage, makeNpc, readContext, toEdge, walker, wobblyPath, type GeneratedPlace } from './generate.ts';
import { biomeAt, r1, seaDepth, wildChunk } from './biome-land.ts';
import { BEASTS, MONSTERS, makeSite, monstersFor, pickSite, overgrowth } from './sites.ts';
import type { Biome } from './biomes.ts';

/** Crossroads are this many chunks apart. */
const CELL = 4;
const LAND_SIZE = CHUNK * LAND_CHUNKS;
const NODES = LAND_CHUNKS / CELL;
/** The crossroads where the party starts (with a village). */
const HOME = { i: 5, j: 5 };
/** At most this many chunks are made in one land (to keep the map a sensible size). */
const MAX_CHUNKS = 160;

const VILLAGE_BOX = {
  small: { w: 110, h: 76 },
  medium: { w: 150, h: 104 },
};

export interface LandState {
  chunks: string[];
  roads: string[];
  villages: string[];
}

type Wall = number[];

type Encounter = NonNullable<Place['encounters']>[number];

interface Content {
  features: Feature[];
  walls: Wall[];
  entrances: Entrance[];
  npcs: Npc[];
  encounters?: Encounter[];
}

const empty = (): Content => ({ features: [], walls: [], entrances: [], npcs: [] });

/** On a coast, crossroads out at sea (or on the beach) have no road and no village. */
const wet = (seed: number, ctx: PlaceContext | undefined, p: Point, margin: number) => seaDepth(seed, ctx, p.x, p.y) > -margin;

/** A number from 0 to 1 for a seed and a few integers (the same every time). */
function hash(seed: number, ...xs: number[]) {
  let h = Math.imul(seed | 0, 0x27d4eb2d) ^ 0x165667b1;
  for (const x of xs) {
    h = Math.imul(h ^ (x | 0), 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return (h >>> 0) / 4294967296;
}

const edgesOf = (poly: Point[]): Wall[] => poly.map((p, i) => [r2(p.x), r2(p.y), r2(poly[(i + 1) % poly.length].x), r2(poly[(i + 1) % poly.length].y)]);

// ---------------------------------------------------------------------------
// The lattice of crossroads, villages and roads
// ---------------------------------------------------------------------------

function nodeAt(seed: number, i: number, j: number): Point {
  const home = i === HOME.i && j === HOME.j;
  return {
    x: (i + 0.5) * CELL * CHUNK + (home ? 0 : (hash(seed, i, j, 1) - 0.5) * 50),
    y: (j + 0.5) * CELL * CHUNK + (home ? 0 : (hash(seed, i, j, 2) - 0.5) * 50),
  };
}

const inLattice = (i: number, j: number) => i >= 0 && j >= 0 && i < NODES && j < NODES;

/** Whether a road joins two neighbouring crossroads (right: to i + 1; down: to j + 1). */
function roadBetween(seed: number, i: number, j: number, dir: 'right' | 'down', ctx?: PlaceContext) {
  const [i2, j2] = dir === 'right' ? [i + 1, j] : [i, j + 1];
  if (!inLattice(i, j) || !inLattice(i2, j2)) return false;
  if (wet(seed, ctx, nodeAt(seed, i, j), 30) || wet(seed, ctx, nodeAt(seed, i2, j2), 30)) return false;
  const home = (i === HOME.i && j === HOME.j) || (i2 === HOME.i && j2 === HOME.j);
  if (home && dir === 'right') return true;
  return hash(seed, i, j, dir === 'right' ? 3 : 4) < (home ? 0.8 : 0.62);
}

/** The village at a crossroads, if there is one (never two next to each other). */
function villageSize(seed: number, i: number, j: number, ctx: PlaceContext): 'small' | 'medium' | null {
  if (i === HOME.i && j === HOME.j) return ctx.size === 'small' ? 'small' : 'medium';
  if ((i + j) % 2 !== (HOME.i + HOME.j) % 2) return null;
  if (wet(seed, ctx, nodeAt(seed, i, j), 90)) return null;
  const h = hash(seed, i, j, 5);
  return h < 0.16 ? 'small' : h < 0.3 ? 'medium' : null;
}

function villageBox(seed: number, i: number, j: number, ctx: PlaceContext) {
  const size = villageSize(seed, i, j, ctx);
  if (!size) return null;
  const c = nodeAt(seed, i, j);
  const { w, h } = VILLAGE_BOX[size];
  // Its corner on a grid corner, so the square centres of the village (its ways in, where the
  // party arrives) are square centres of the land too.
  const x0 = Math.round(c.x - w / 2);
  const y0 = Math.round(c.y - h / 2);
  return { x0, y0, x1: x0 + w, y1: y0 + h, w, h, c, size };
}

/** The roads leaving a crossroads: the neighbour each goes to, and its direction. */
function roadsFrom(seed: number, i: number, j: number, ctx?: PlaceContext) {
  const out: { i: number; j: number; a: number }[] = [];
  const here = nodeAt(seed, i, j);
  const add = (i2: number, j2: number) => {
    const there = nodeAt(seed, i2, j2);
    out.push({ i: i2, j: j2, a: Math.atan2(there.y - here.y, there.x - here.x) });
  };
  if (roadBetween(seed, i, j, 'right', ctx)) add(i + 1, j);
  if (roadBetween(seed, i - 1, j, 'right', ctx)) add(i - 1, j);
  if (roadBetween(seed, i, j, 'down', ctx)) add(i, j + 1);
  if (roadBetween(seed, i, j - 1, 'down', ctx)) add(i, j - 1);
  return out;
}

/** Where a road leaves a crossroads: the edge of its village, or the crossroads itself. */
function roadEnd(seed: number, i: number, j: number, a: number, ctx: PlaceContext): Point {
  const box = villageBox(seed, i, j, ctx);
  const c = nodeAt(seed, i, j);
  if (!box) return c;
  const e = toEdge({ x: box.w / 2, y: box.h / 2 }, a, box.w, box.h);
  return { x: box.x0 + e.x, y: box.y0 + e.y };
}

interface Road {
  key: string;
  pts: Point[];
  box: { x0: number; y0: number; x1: number; y1: number };
}

const cache = new Map<string, unknown>();
function memo<T>(key: string, make: () => T): T {
  if (cache.has(key)) return cache.get(key) as T;
  if (cache.size > 400) cache.clear();
  const v = make();
  cache.set(key, v);
  return v;
}

function roadOf(seed: number, i: number, j: number, dir: 'right' | 'down', ctx: PlaceContext): Road {
  const key = `${i}.${j}${dir === 'right' ? 'r' : 'd'}`;
  return memo(`road:${seed}:${ctx.size}:${ctx.biome}:${key}`, () => {
    const [i2, j2] = dir === 'right' ? [i + 1, j] : [i, j + 1];
    const a = nodeAt(seed, i, j);
    const b = nodeAt(seed, i2, j2);
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const from = roadEnd(seed, i, j, ang, ctx);
    const to = roadEnd(seed, i2, j2, ang + Math.PI, ctx);
    const rng = makeRng(Math.floor(hash(seed, i, j, dir === 'right' ? 6 : 7) * 2 ** 31));
    const pts = chaikin(wobblyPath(rng, from, to, 9, 12), 3).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    return { key, pts, box: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } };
  });
}

/** Every road with a part within `margin` of a rectangle. */
function roadsNear(seed: number, x0: number, y0: number, x1: number, y1: number, margin: number, ctx: PlaceContext): Road[] {
  const out: Road[] = [];
  const i0 = Math.floor((x0 - margin) / (CELL * CHUNK)) - 1;
  const i1 = Math.floor((x1 + margin) / (CELL * CHUNK)) + 1;
  const j0 = Math.floor((y0 - margin) / (CELL * CHUNK)) - 1;
  const j1 = Math.floor((y1 + margin) / (CELL * CHUNK)) + 1;
  for (let i = i0; i <= i1; i++)
    for (let j = j0; j <= j1; j++)
      for (const dir of ['right', 'down'] as const) {
        if (!roadBetween(seed, i, j, dir, ctx)) continue;
        const r = roadOf(seed, i, j, dir, ctx);
        if (r.box.x1 >= x0 - margin && r.box.x0 <= x1 + margin && r.box.y1 >= y0 - margin && r.box.y0 <= y1 + margin) out.push(r);
      }
  return out;
}

/** Villages whose ground overlaps a rectangle. */
function villagesNear(seed: number, x0: number, y0: number, x1: number, y1: number, ctx: PlaceContext) {
  const out: { i: number; j: number; box: NonNullable<ReturnType<typeof villageBox>> }[] = [];
  const i0 = Math.floor(x0 / (CELL * CHUNK)) - 1;
  const i1 = Math.floor(x1 / (CELL * CHUNK)) + 1;
  const j0 = Math.floor(y0 / (CELL * CHUNK)) - 1;
  const j1 = Math.floor(y1 / (CELL * CHUNK)) + 1;
  for (let i = i0; i <= i1; i++)
    for (let j = j0; j <= j1; j++) {
      if (!inLattice(i, j)) continue;
      const box = villageBox(seed, i, j, ctx);
      if (box && box.x1 >= x0 && box.x0 <= x1 && box.y1 >= y0 && box.y0 <= y1) out.push({ i, j, box });
    }
  return out;
}

// ---------------------------------------------------------------------------
// What's along a road: a farm now and then
// ---------------------------------------------------------------------------

function farmAlong(seed: number, road: Road, ctx: PlaceContext): (Content & { footprint: Point[][] }) | null {
  return memo(`farm:${seed}:${ctx.size}:${ctx.biome}:${road.key}`, () => {
    const rng = makeRng(Math.floor(hash(seed, road.pts.length, Math.round(road.pts[0].x), Math.round(road.pts[0].y), 8) * 2 ** 31));
    if (!rng.chance(0.55)) return null;
    const walk = walker(road.pts);
    if (walk.length < 90) return null;
    const s = walk.at(walk.length * rng.range(0.35, 0.65));
    const side = rng.chance(0.5) ? 1 : -1;
    if (wet(seed, ctx, s.p, 25)) return null;
    const n = { x: -Math.sin(s.dir) * side, y: Math.cos(s.dir) * side };
    const u = { x: Math.cos(s.dir), y: Math.sin(s.dir) };
    const W = rng.int(8, 10);
    const D = rng.int(6, 7);
    const c = { x: s.p.x + n.x * (D / 2 + 3.5), y: s.p.y + n.y * (D / 2 + 3.5) };
    // The front door faces the road: "n" points away from it.
    const id = `f${road.key}`;
    const made = makeBuilding(rng, { id, type: 'farm', c, u, n, W, D, shape: pickShape(rng, 'farm'), roof: 'thatch' });
    const out: Content & { footprint: Point[][] } = { ...empty(), footprint: made.footprint };
    out.features.push(made.building, ...made.inside);
    const flavour = readContext(ctx, rng);
    const owner = makeNpc(rng, 'farmer', flavour, `${id}e`);
    out.entrances.push({ id: `${id}e`, name: `${owner.name.split(' ')[1]} Farm`, kind: 'building', building: 'farm', x: made.door.front.x, y: made.door.front.y, targetId: null, embedded: true, bid: id });
    out.npcs.push(owner);
    // Fields behind the farmhouse.
    for (let k = 0; k < rng.int(2, 5); k++) {
      const fc = { x: c.x + n.x * (D + 8 + (k % 2) * 11) + u.x * (Math.floor(k / 2) - 0.5) * 13, y: c.y + n.y * (D + 8 + (k % 2) * 11) + u.y * (Math.floor(k / 2) - 0.5) * 13 };
      const a = s.dir;
      const poly = [
        { x: fc.x - u.x * 5.5 - n.x * 4.5, y: fc.y - u.y * 5.5 - n.y * 4.5 },
        { x: fc.x + u.x * 5.5 - n.x * 4.5, y: fc.y + u.y * 5.5 - n.y * 4.5 },
        { x: fc.x + u.x * 5.5 + n.x * 4.5, y: fc.y + u.y * 5.5 + n.y * 4.5 },
        { x: fc.x - u.x * 5.5 + n.x * 4.5, y: fc.y - u.y * 5.5 + n.y * 4.5 },
      ].map((p) => ({ x: r2(p.x + rng.range(-0.5, 0.5)), y: r2(p.y + rng.range(-0.5, 0.5)) }));
      if (distToPolyline(fc, road.pts) < 9) continue;
      const roll = rng();
      out.features.push({ t: 'field', poly, a: a + (rng.chance(0.5) ? 0 : Math.PI / 2), crop: roll < 0.55 ? 'soil' : roll < 0.85 ? 'green' : 'gold' });
      out.footprint.push(poly);
    }
    return out;
  });
}

// ---------------------------------------------------------------------------
// A village at a crossroads
// ---------------------------------------------------------------------------

function villageAt(seed: number, i: number, j: number, ctx: PlaceContext, name?: string): Content & { name: string; start: Point } {
  const box = villageBox(seed, i, j, ctx)!;
  const vseed = Math.floor(hash(seed, i, j, 9) * 2 ** 31);
  const noise = makeNoise(seed);
  // (in the biome of where it stands)
  const vctx: PlaceContext = { ...ctx, size: box.size, ...(ctx.biome ? { biome: biomeAt(seed, ctx, box.c.x, box.c.y) } : {}) };
  const made: GeneratedPlace = generateVillage(vseed, vctx, name ?? placeName(makeRng(vseed + 1)), {
    roads: roadsFrom(seed, i, j, ctx).map((r) => r.a),
    noise: (x, y, s) => noise(x + box.x0, y + box.y0, s),
  });
  const p = `v${i}.${j}`;
  const id = (s: string) => `${p}${s}`;
  const features = made.features.map((f) => {
    const g = shiftFeature(f, box.x0, box.y0);
    if (g.t === 'building' && g.id) g.id = id(g.id);
    if (g.bid) g.bid = id(g.bid);
    return g;
  });
  return {
    name: made.name,
    start: { x: made.start.x + box.x0, y: made.start.y + box.y0 },
    features,
    walls: made.walls.map(([x1, y1, x2, y2]) => [r2(x1 + box.x0), r2(y1 + box.y0), r2(x2 + box.x0), r2(y2 + box.y0)]),
    entrances: made.entrances.map((e) => ({ ...e, id: id(e.id), x: r2(e.x + box.x0), y: r2(e.y + box.y0), ...(e.bid ? { bid: id(e.bid) } : {}) })),
    npcs: made.npcs.map((n) => ({ ...n, ...(n.entranceId ? { entranceId: id(n.entranceId) } : {}) })),
  };
}

// ---------------------------------------------------------------------------
// The wild: woods, boulders, caves and ruins in one chunk
// ---------------------------------------------------------------------------

const CAVE_NAMES = ['Cave mouth', 'Old mine', 'Barrow mound', 'Sinkhole', 'Wolf den', 'Smugglers’ cave'];
const RUINS = ['Ruined farmstead', 'Old watchtower', 'Burned chapel', 'Abandoned mill'];

function chunkContent(seed: number, cx: number, cy: number, ctx: PlaceContext): Content {
  if (ctx.biome) return biomeChunk(seed, cx, cy, ctx);
  const out = empty();
  const rng = makeRng(Math.floor(hash(seed, cx, cy, 10) * 2 ** 31));
  const noise = makeNoise(seed);
  const x0 = cx * CHUNK;
  const y0 = cy * CHUNK;
  const x1 = x0 + CHUNK;
  const y1 = y0 + CHUNK;
  const roads = roadsNear(seed, x0, y0, x1, y1, 12, ctx);
  const villages = villagesNear(seed, x0 - 4, y0 - 4, x1 + 4, y1 + 4, ctx);
  const farms = roads.flatMap((r) => farmAlong(seed, r, ctx)?.footprint ?? []);
  const used: Point[][] = [];
  const clear = (p: Point, r: number) =>
    !roads.some((road) => distToPolyline(p, road.pts) < 2.2 + r) &&
    !villages.some((v) => p.x > v.box.x0 - 1 && p.x < v.box.x1 + 1 && p.y > v.box.y0 - 1 && p.y < v.box.y1 + 1) &&
    !farms.some((poly) => pointInPoly(p, poly) || poly.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < r + 2)) &&
    !used.some((poly) => pointInPoly(p, poly) || poly.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < r + 1));
  const inChunk = (p: Point) => p.x >= x0 && p.x < x1 && p.y >= y0 && p.y < y1;

  // A cave among rocks, or a ruin: now and then.
  const roll = rng();
  if (roll < 0.08) {
    for (let tries = 0; tries < 10; tries++) {
      const at = { x: rng.range(x0 + 10, x1 - 10), y: rng.range(y0 + 10, y1 - 10) };
      if (!clear(at, 7)) continue;
      const rock = blob(rng, at, rng.range(4, 5.5), 11).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
      out.features.push({ t: 'rock', poly: rock });
      out.walls.push(...edgesOf(rock));
      used.push(rock);
      const a = rng.range(0, Math.PI * 2);
      out.entrances.push({ id: `k${cx}.${cy}`, name: rng.pick(CAVE_NAMES), kind: 'cave', ...onSquare({ x: at.x + Math.cos(a) * 7, y: at.y + Math.sin(a) * 7 }), targetId: null });
      break;
    }
  } else if (roll < 0.12) {
    for (let tries = 0; tries < 10; tries++) {
      const at = { x: rng.range(x0 + 12, x1 - 12), y: rng.range(y0 + 12, y1 - 12) };
      if (!clear(at, 9)) continue;
      const a = rng.range(0, Math.PI * 2);
      const id = `r${cx}.${cy}`;
      const name = rng.pick(RUINS);
      const made = makeBuilding(rng, { id, type: 'ruin', c: at, u: { x: Math.cos(a), y: Math.sin(a) }, n: { x: -Math.sin(a), y: Math.cos(a) }, W: rng.int(7, 10), D: rng.int(5, 7), shape: name === 'Old watchtower' ? 'tower' : pickShape(rng, 'ruin'), roof: 'slate', ruined: true, cellar: rng.chance(0.7) });
      out.features.push(made.building, ...made.inside);
      used.push(...made.footprint);
      out.entrances.push({ id: `${id}e`, name, kind: 'building', building: 'ruin', x: made.door.front.x, y: made.door.front.y, targetId: null, embedded: true, bid: id });
      if (made.cellar) out.entrances.push({ id: `${id}c`, name: `${name}: cellar`, kind: 'deeper', x: made.cellar.x, y: made.cellar.y, targetId: null, hidden: true, bid: id });
      break;
    }
  }

  // A few boulders.
  for (let k = 0; k < rng.int(0, 3); k++) {
    const at = { x: rng.range(x0 + 3, x1 - 3), y: rng.range(y0 + 3, y1 - 3) };
    const r = rng.range(0.7, 1.5);
    if (!clear(at, r + 1)) continue;
    const poly = blob(rng, at, r, 7).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
    out.features.push({ t: 'rock', poly });
    out.walls.push(...edgesOf(poly));
    used.push(poly);
  }

  // Woods where the land's noise is high, the odd tree elsewhere.
  for (let y = y0 + 2.1; y < y1; y += 4.2)
    for (let x = x0 + 2.1; x < x1; x += 4.2) {
      const p = { x: x + rng.range(-1.6, 1.6), y: y + rng.range(-1.6, 1.6) };
      if (!inChunk(p)) continue;
      const forest = noise(p.x, p.y, 60);
      const big = forest > 0.56;
      if (!big && !rng.chance(0.025)) continue;
      const r = big ? rng.range(1.9, 2.9) : rng.range(1.1, 1.7);
      if (!clear(p, r * 0.6)) continue;
      out.features.push({ t: 'tree', x: r2(p.x), y: r2(p.y), r: r2(r) });
    }
  return out;
}

/** Ways down, by biome. */
const BIOME_CAVES: Partial<Record<Biome, string[]>> = {
  coast: ['Sea cave', 'Smugglers’ cave', 'Cave mouth'],
  swamp: ['Sunken barrow', 'Flooded cave', 'Hollow under the roots'],
  mountain: ['Cave mouth', 'Old mine', 'Dwarven door', 'Wolf den'],
  snow: ['Ice cave', 'Frozen cave', 'Bear den'],
  desert: ['Buried tomb', 'Rock tomb', 'Cave mouth'],
  jungle: ['Overgrown temple steps', 'Cave behind the vines', 'Hollow under the roots'],
  volcanic: ['Lava tube', 'Smoking cave', 'Fissure'],
  feywild: ['Hollow hill', 'Root cave', 'Mushroom hollow'],
  underdark: ['Tunnel down', 'Chasm', 'Fungus cave'],
};
const BIOME_RUINS: Partial<Record<Biome, string[]>> = {
  desert: ['Sand-buried temple', 'Old watchtower', 'Ruined waystation'],
  snow: ['Frozen watchtower', 'Abandoned lodge', 'Ruined farmstead'],
  swamp: ['Sunken chapel', 'Abandoned mill', 'Ruined stilt house'],
  jungle: ['Overgrown temple', 'Old watchtower', 'Ruined outpost'],
  volcanic: ['Scorched watchtower', 'Burned chapel', 'Ruined forge'],
  feywild: ['Ivy-choked tower', 'Ruined farmstead', 'Forgotten chapel'],
  underdark: ['Ruined outpost', 'Old watchtower', 'Fallen shrine'],
  coast: ['Old lighthouse', 'Ruined farmstead', 'Burned chapel'],
};

const blobAt = (rng: ReturnType<typeof makeRng>, c: Point, r: number, n: number) => blob(rng, c, r, n).map((p) => ({ x: r1(p.x), y: r1(p.y) }));

/** One chunk of land in a biome: maybe a cave, a ruin or a site, then the wild round it. */
function biomeChunk(seed: number, cx: number, cy: number, ctx: PlaceContext): Content {
  const out: Content = { ...empty(), encounters: [] };
  const encounters = out.encounters!;
  const rng = makeRng(Math.floor(hash(seed, cx, cy, 10) * 2 ** 31));
  const x0 = cx * CHUNK;
  const y0 = cy * CHUNK;
  const x1 = x0 + CHUNK;
  const y1 = y0 + CHUNK;
  const roads = roadsNear(seed, x0, y0, x1, y1, 12, ctx);
  const villages = villagesNear(seed, x0 - 4, y0 - 4, x1 + 4, y1 + 4, ctx);
  const farms = roads.flatMap((r) => farmAlong(seed, r, ctx)?.footprint ?? []);
  const used: Point[][] = [];
  // Free of roads, villages, farms and the sea; `clear`: of what's been put here too.
  const open = (p: Point, r: number) =>
    !roads.some((road) => distToPolyline(p, road.pts) < 2.2 + r) &&
    !villages.some((v) => p.x > v.box.x0 - 1 && p.x < v.box.x1 + 1 && p.y > v.box.y0 - 1 && p.y < v.box.y1 + 1) &&
    !farms.some((poly) => pointInPoly(p, poly) || poly.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < r + 2)) &&
    !wet(seed, ctx, p, 9);
  const clear = (p: Point, r: number) => open(p, r) && !used.some((poly) => pointInPoly(p, poly) || poly.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < r + 1));
  const biome = biomeAt(seed, ctx, x0 + CHUNK / 2, y0 + CHUNK / 2);
  const dark = /haunted|abandoned|war|danger/.test(ctx.mood);
  const clearings: { c: Point; r: number }[] = [];

  const roll = rng();
  if (roll < 0.07) {
    // A cave among rocks.
    for (let tries = 0; tries < 10; tries++) {
      const at = { x: rng.range(x0 + 10, x1 - 10), y: rng.range(y0 + 10, y1 - 10) };
      if (!clear(at, 7)) continue;
      const rock = blobAt(rng, at, rng.range(4, 5.5), 11);
      out.features.push({ t: 'rock', poly: rock });
      out.walls.push(...edgesOf(rock));
      used.push(rock);
      const a = rng.range(0, Math.PI * 2);
      const mouth = onSquare({ x: at.x + Math.cos(a) * 7, y: at.y + Math.sin(a) * 7 });
      out.entrances.push({ id: `k${cx}.${cy}`, name: rng.pick(BIOME_CAVES[biome] ?? CAVE_NAMES), kind: 'cave', ...mouth, targetId: null });
      // Worn ground at its mouth; now and then something living in it.
      out.features.push({ t: 'patch', kind: biome === 'snow' ? 'snow' : 'dirt', poly: blobAt(rng, mouth, 2.4, 8) });
      clearings.push({ c: mouth, r: 3 });
      if (rng.chance(0.35)) encounters.push(monstersFor(rng, BEASTS[biome], ctx.level, mouth));
      break;
    }
  } else if (roll < 0.11) {
    // A ruin, overgrown, with rubble and fallen stones round it.
    for (let tries = 0; tries < 10; tries++) {
      const at = { x: rng.range(x0 + 12, x1 - 12), y: rng.range(y0 + 12, y1 - 12) };
      if (!clear(at, 9)) continue;
      const a = rng.range(0, Math.PI * 2);
      const id = `r${cx}.${cy}`;
      const name = rng.pick(BIOME_RUINS[biome] ?? RUINS);
      const W = rng.int(7, 10);
      const D = rng.int(5, 7);
      const tower = /tower|lighthouse/i.test(name);
      const made = makeBuilding(rng, { id, type: 'ruin', c: at, u: { x: Math.cos(a), y: Math.sin(a) }, n: { x: -Math.sin(a), y: Math.cos(a) }, W, D, shape: tower ? 'tower' : pickShape(rng, 'ruin'), roof: 'slate', ruined: true, cellar: rng.chance(0.7) });
      // (worn or mossy ground under it all)
      out.features.push({ t: 'patch', kind: biome === 'desert' ? 'sand' : biome === 'snow' ? 'snow' : biome === 'volcanic' ? 'ash' : 'moss', poly: blobAt(rng, at, Math.max(W, D) * 0.85, 11) });
      out.features.push(made.building, ...made.inside);
      used.push(...made.footprint);
      out.entrances.push({ id: `${id}e`, name, kind: 'building', building: 'ruin', x: made.door.front.x, y: made.door.front.y, targetId: null, embedded: true, bid: id });
      if (made.cellar) out.entrances.push({ id: `${id}c`, name: `${name}: cellar`, kind: 'deeper', x: made.cellar.x, y: made.cellar.y, targetId: null, hidden: true, bid: id });
      const reach = Math.max(W, D) / 2 + 2.5;
      const front = made.door.front;
      const away = (p: Point) => Math.hypot(p.x - front.x, p.y - front.y) > 2.5;
      // Rubble round the walls (hard going) and fallen stones (they block).
      for (let k = 0; k < rng.int(2, 4); k++) {
        const g = rng.range(0, Math.PI * 2);
        const p = { x: at.x + Math.cos(g) * reach, y: at.y + Math.sin(g) * reach };
        if (!away(p) || !open(p, 1)) continue;
        out.features.push({ t: 'debris', x: r1(p.x), y: r1(p.y), r: r1(rng.range(0.8, 1.4)), bid: id });
      }
      for (let k = 0; k < rng.int(1, 3); k++) {
        const g = rng.range(0, Math.PI * 2);
        const p = { x: at.x + Math.cos(g) * (reach + 1.5), y: at.y + Math.sin(g) * (reach + 1.5) };
        if (!away(p) || !clear(p, 1)) continue;
        const stone = blobAt(rng, p, rng.range(0.5, 0.8), 6);
        out.features.push({ t: 'rock', poly: stone });
        out.walls.push(...edgesOf(stone));
        used.push(stone);
      }
      // A tree or two growing up against it.
      for (let k = 0; k < rng.int(1, 2); k++) {
        const g = rng.range(0, Math.PI * 2);
        const p = { x: at.x + Math.cos(g) * (reach + 0.5), y: at.y + Math.sin(g) * (reach + 0.5) };
        if (!away(p) || !clear(p, 1)) continue;
        const t = overgrowth(rng, biome);
        out.features.push({ t: 'tree', x: r1(p.x), y: r1(p.y), r: r1(t.r), ...(t.kind === 'leafy' ? {} : { kind: t.kind }) });
      }
      // A chapel's graves; a farmstead's broken fence.
      if (/chapel|shrine|temple/i.test(name))
        for (let k = 0; k < rng.int(2, 5); k++) {
          const p = { x: at.x - Math.sin(a) * (reach + 2) + Math.cos(a) * (k - 2) * 1.6, y: at.y + Math.cos(a) * (reach + 2) + Math.sin(a) * (k - 2) * 1.6 };
          if (open(p, 0.5) && away(p)) out.features.push({ t: 'furniture', kind: 'grave', x: r1(p.x), y: r1(p.y), w: 1, h: 2, a: Math.round(a * 100) / 100, bid: id });
        }
      if (/farm|lodge|stilt/i.test(name)) {
        const back = { x: at.x + Math.sin(a) * (reach + 3), y: at.y - Math.cos(a) * (reach + 3) };
        const pts = [-6, -3, 0, 3].map((k) => ({ x: r1(back.x + Math.cos(a) * k), y: r1(back.y + Math.sin(a) * k) }));
        if (pts.every((p) => clear(p, 0.5))) {
          // (two stretches still standing, with a gap where it fell)
          out.features.push({ t: 'fence', pts: pts.slice(0, 2), bid: id }, { t: 'fence', pts: pts.slice(2), bid: id });
          out.walls.push([pts[0].x, pts[0].y, pts[1].x, pts[1].y], [pts[2].x, pts[2].y, pts[3].x, pts[3].y]);
        }
      }
      clearings.push({ c: at, r: reach });
      if (rng.chance(dark ? 0.7 : 0.35)) {
        const table = dark ? MONSTERS.graves! : rng.chance(0.5) ? MONSTERS.camp! : BEASTS[biome];
        encounters.push(monstersFor(rng, table, ctx.level, { x: at.x + Math.cos(a) * reach, y: at.y + Math.sin(a) * reach }));
      }
      break;
    }
  } else if (roll < 0.21) {
    // A site: a camp, standing stones, a shrine, a wrecked cart by the road...
    const inside = (p: Point) => p.x > x0 + 6 && p.x < x1 - 6 && p.y > y0 + 6 && p.y < y1 - 6;
    const near = roads.find((r) => r.pts.some(inside));
    // (a shipwreck lies on a beach)
    const shore: Point[] = [];
    for (let y = y0 + 8; y < y1 - 8; y += 4) for (let x = x0 + 8; x < x1 - 8; x += 4) if (seaDepth(seed, ctx, x, y) > -22 && seaDepth(seed, ctx, x, y) < -12) shore.push({ x, y });
    const kind = pickSite(rng, biome, !!near, shore.length > 0);
    for (let tries = 0; tries < 8; tries++) {
      let at = kind === 'wreck' ? rng.pick(shore) : { x: rng.range(x0 + 12, x1 - 12), y: rng.range(y0 + 12, y1 - 12) };
      let road: { p: Point; dir: number } | undefined;
      if (kind === 'cart' && near) {
        const k = near.pts.indexOf(rng.pick(near.pts.filter(inside)));
        const q = near.pts[Math.min(near.pts.length - 1, k + 1)];
        const p = near.pts[Math.max(0, k - 1)];
        road = { p: near.pts[k], dir: Math.atan2(q.y - p.y, q.x - p.x) };
        at = road.p;
      }
      // (a wrecked cart lies by the road: only the road's own edge may be near it)
      const free = (p: Point, r: number) => (kind === 'cart' ? open(p, Math.max(0, r - 2.4)) : clear(p, r));
      const site = makeSite({ rng, kind, biome, at, id: `${cx}.${cy}`, ctx, road, free });
      if (!site) continue;
      out.features.push(...site.features);
      out.walls.push(...site.walls);
      out.entrances.push(...site.entrances);
      out.npcs.push(...site.npcs);
      encounters.push(...site.encounters);
      used.push(...site.footprint);
      clearings.push(site.clearing);
      break;
    }
  }

  const wild = wildChunk({ seed, ctx, x0, y0, size: CHUNK, rng, clear: open, used, roads: roads.map((r) => r.pts), clearings });
  // (the ground first, so it's drawn under what stands on it)
  out.features.unshift(...wild.features.filter((f) => f.t === 'patch'));
  out.features.push(...wild.features.filter((f) => f.t !== 'patch'));
  out.walls.push(...wild.walls);
  return out;
}

// ---------------------------------------------------------------------------
// Growing the land
// ---------------------------------------------------------------------------

const chunkKey = (cx: number, cy: number) => `${cx},${cy}`;

/**
 * Makes the chunks within `radius` chunks of each point (and the roads and villages
 * that reach into them), adding them to the place. Returns whether anything was added.
 */
export function growLand(place: Pick<Place, 'seed' | 'context' | 'features' | 'walls' | 'entrances' | 'npcs' | 'encounters'> & { land?: LandState }, points: Point[], radius = 1): boolean {
  const land = place.land;
  if (!land) return false;
  const seed = place.seed;
  const ctx = place.context;
  const have = new Set(land.chunks);
  const todo: [number, number][] = [];
  for (const p of points) {
    const { cx, cy } = chunkOf(p);
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= LAND_CHUNKS || y >= LAND_CHUNKS || have.has(chunkKey(x, y))) continue;
        have.add(chunkKey(x, y));
        todo.push([x, y]);
      }
  }
  if (!todo.length) return false;
  const add = (c: Content) => {
    place.features.push(...c.features);
    place.walls.push(...c.walls);
    place.entrances.push(...c.entrances);
    place.npcs.push(...c.npcs);
    if (c.encounters?.length) (place.encounters ??= []).push(...c.encounters);
  };
  for (const [cx, cy] of todo) {
    if (land.chunks.length >= MAX_CHUNKS) break;
    land.chunks.push(chunkKey(cx, cy));
    const x0 = cx * CHUNK;
    const y0 = cy * CHUNK;
    // Roads and villages first, so the order of the map stays the same.
    for (const r of roadsNear(seed, x0, y0, x0 + CHUNK, y0 + CHUNK, 0, ctx)) {
      if (land.roads.includes(r.key)) continue;
      land.roads.push(r.key);
      place.features.unshift({ t: 'road', pts: r.pts, w: 3 });
      const farm = farmAlong(seed, r, ctx);
      if (farm) add(farm);
    }
    for (const v of villagesNear(seed, x0, y0, x0 + CHUNK, y0 + CHUNK, ctx)) {
      const key = `${v.i}.${v.j}`;
      if (land.villages.includes(key)) continue;
      land.villages.push(key);
      add(villageAt(seed, v.i, v.j, ctx));
    }
    add(chunkContent(seed, cx, cy, ctx));
  }
  return true;
}

/** A new open land, starting in a village at its middle. */
export function generateLand(seed: number, ctx: PlaceContext, name?: string): GeneratedPlace & { land: LandState } {
  const home = villageAt(seed, HOME.i, HOME.j, ctx, name);
  const place: GeneratedPlace & { land: LandState } = {
    name: home.name,
    kind: 'land',
    seed,
    size: { w: LAND_SIZE, h: LAND_SIZE },
    ground: 'grass',
    features: [],
    walls: [],
    entrances: [],
    npcs: [],
    start: home.start,
    context: ctx,
    land: { chunks: [], roads: [], villages: [] },
  };
  // The whole home village and a ring of land around it.
  const box = villageBox(seed, HOME.i, HOME.j, ctx)!;
  const pts: Point[] = [];
  for (let y = box.y0; y <= box.y1 + CHUNK; y += CHUNK) for (let x = box.x0; x <= box.x1 + CHUNK; x += CHUNK) pts.push({ x: Math.min(x, box.x1), y: Math.min(y, box.y1) });
  growLand(place, pts, 1);
  return place;
}
