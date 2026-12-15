// Open land: a map of the country with edges (a forest clearing, a road through the hills, a
// stretch of coast), joined to other places by the travel map. A road runs through it from edge
// to edge (it leads on to the next place), and there may be a farm along it, a cave among rocks,
// a ruin or a site (a camp, standing stones, a shrine...); the rest is the wild of its biome.
// Everything is made once from the seed, so the DM's preview is exactly what the server makes.

import type { Point } from './geometry.ts';
import type { Entrance, Feature, Npc, Place, PlaceContext } from './places.ts';
import { makeNoise, makeRng, placeName, type Rng } from './random.ts';
import { blob, onSquare, pointInPoly, r2 } from './shapes.ts';
import { makeBuilding, pickShape } from './buildings.ts';
import { chaikin, distToPolyline, makeNpc, readContext, walker, wobblyPath, type GeneratedPlace } from './generate.ts';
import { r1, seaPatches, wildArea } from './biome-land.ts';
import { BEASTS, MONSTERS, makeSite, monstersFor, pickSite, overgrowth } from './sites.ts';
import { biomeOf, type Biome } from './biomes.ts';

/** How big open land is, by size (map units: 1 = 5 ft). */
export const WILD_SIZES = {
  small: { w: 72, h: 48 },
  medium: { w: 110, h: 72 },
  large: { w: 160, h: 104 },
};

type Wall = number[];
type Encounter = NonNullable<Place['encounters']>[number];

interface Content {
  features: Feature[];
  walls: Wall[];
  entrances: Entrance[];
  npcs: Npc[];
  encounters: Encounter[];
}

const edgesOf = (poly: Point[]): Wall[] => poly.map((p, i) => [r2(p.x), r2(p.y), r2(poly[(i + 1) % poly.length].x), r2(poly[(i + 1) % poly.length].y)]);
const blobAt = (rng: Rng, c: Point, r: number, n: number) => blob(rng, c, r, n).map((p) => ({ x: r1(p.x), y: r1(p.y) }));

// ---------------------------------------------------------------------------
// The sea (on a coast) and the roads
// ---------------------------------------------------------------------------

/** The sides of a map: west, north, east, south. */
type Side = 0 | 1 | 2 | 3;

/** On a coast: how far a point is out to sea (positive: in the sea), along one side of the map. */
function seaOf(rng: Rng, seed: number, w: number, h: number): { side: Side; depth: (x: number, y: number) => number } {
  const side = rng.int(0, 3) as Side;
  const across = side % 2 === 0 ? w : h;
  const band = across * rng.range(0.24, 0.32);
  const noise = makeNoise(seed + 53);
  const depth = (x: number, y: number) => {
    // (how far in from that side, and where along it)
    const inward = side === 0 ? x : side === 1 ? y : side === 2 ? w - x : h - y;
    const along = side % 2 === 0 ? y : x;
    const shore = band + (noise(along, 40, 60) - 0.5) * across * 0.22 + (noise(x, y, 9) - 0.5) * 3;
    return shore - inward;
  };
  return { side, depth };
}

/** A point on a side of the map, `t` (0–1) of the way along it, just over the edge. */
function onSide(side: Side, t: number, w: number, h: number): Point {
  if (side === 0) return { x: -2, y: h * t };
  if (side === 1) return { x: w * t, y: -2 };
  if (side === 2) return { x: w + 2, y: h * t };
  return { x: w * t, y: h + 2 };
}

const opposite = (s: Side) => ((s + 2) % 4) as Side;

/**
 * The roads: one through the map from edge to edge (on to other places), sometimes bending to a
 * side edge, now and then with a second road joining it at a crossroads. Keeps off the sea.
 */
function roadsOf(rng: Rng, w: number, h: number, sea: Side | null, crossroads: boolean): Point[][] {
  const sides = ([0, 1, 2, 3] as Side[]).filter((s) => s !== sea);
  // Along the long way of the map, unless the sea is at one end.
  const long: Side[] = w >= h ? [0, 2] : [1, 3];
  const from = long.find((s) => s !== sea && opposite(s) !== sea) ?? rng.pick(sides);
  const across = sides.filter((s) => s !== from && s !== opposite(from));
  const to = opposite(from) !== sea && !rng.chance(0.2) ? opposite(from) : rng.pick(across.length ? across : sides.filter((s) => s !== from));
  // (keep away from the sea's side: start and end in the half of the edge away from it)
  const t = (s: Side) => {
    if (sea === null || s === sea || s === opposite(sea)) return rng.range(0.32, 0.68);
    const nearStart = (sea === 0 && s % 2 === 1) || (sea === 1 && s % 2 === 0);
    return nearStart ? rng.range(0.55, 0.75) : rng.range(0.25, 0.45);
  };
  const wobble = Math.min(w, h) * 0.1;
  const a = onSide(from, t(from), w, h);
  const b = onSide(to, t(to), w, h);
  const main = chaikin(wobblyPath(rng, a, b, wobble, 8), 3).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
  const roads = [main];
  const free = sides.filter((s) => s !== from && s !== to);
  if (crossroads && free.length) {
    const walk = walker(main);
    const mid = walk.at(walk.length * rng.range(0.38, 0.62)).p;
    const side = rng.pick(free);
    const end = onSide(side, rng.range(0.3, 0.7), w, h);
    roads.push(chaikin(wobblyPath(rng, mid, end, wobble * 0.8, 7), 3).map((p) => ({ x: r2(p.x), y: r2(p.y) })));
  }
  return roads;
}

// ---------------------------------------------------------------------------
// What's along a road: a farm
// ---------------------------------------------------------------------------

function farmAlong(rng: Rng, road: Point[], ctx: PlaceContext, dry: (p: Point, m: number) => boolean, open: (p: Point, r: number) => boolean): (Content & { footprint: Point[][] }) | null {
  const walk = walker(road);
  for (let tries = 0; tries < 6; tries++) {
    const s = walk.at(walk.length * rng.range(0.3, 0.7));
    const side = rng.chance(0.5) ? 1 : -1;
    const n = { x: -Math.sin(s.dir) * side, y: Math.cos(s.dir) * side };
    const u = { x: Math.cos(s.dir), y: Math.sin(s.dir) };
    const W = rng.int(8, 10);
    const D = rng.int(6, 7);
    const c = { x: s.p.x + n.x * (D / 2 + 3.5), y: s.p.y + n.y * (D / 2 + 3.5) };
    // (the house and its fields need dry ground clear of the edge of the map, and of the other road)
    const back = { x: c.x + n.x * (D + 16), y: c.y + n.y * (D + 16) };
    const corners = [-1, 1].flatMap((i) => [-1, 1].map((j) => ({ x: c.x + (u.x * i * W) / 2 + (n.x * j * D) / 2, y: c.y + (u.y * i * W) / 2 + (n.y * j * D) / 2 })));
    if (!dry(c, W / 2 + 2) || !dry(back, 4) || !corners.every((q) => dry(q, 2) && (open(q, 0) || distToPolyline(q, road) > 1.6))) continue;
    // The front door faces the road: "n" points away from it.
    const id = 'farm';
    const made = makeBuilding(rng, { id, type: 'farm', c, u, n, W, D, shape: pickShape(rng, 'farm'), roof: 'thatch' });
    const out: Content & { footprint: Point[][] } = { features: [made.building, ...made.inside], walls: [], entrances: [], npcs: [], encounters: [], footprint: made.footprint };
    const owner = makeNpc(rng, 'farmer', readContext(ctx, rng), `${id}e`);
    out.entrances.push({ id: `${id}e`, name: `${owner.name.split(' ')[1]} Farm`, kind: 'building', building: 'farm', x: made.door.front.x, y: made.door.front.y, targetId: null, embedded: true, bid: id });
    out.npcs.push(owner);
    // Fields behind the farmhouse.
    for (let k = 0; k < rng.int(2, 5); k++) {
      const fc = { x: c.x + n.x * (D + 8 + (k % 2) * 11) + u.x * (Math.floor(k / 2) - 0.5) * 13, y: c.y + n.y * (D + 8 + (k % 2) * 11) + u.y * (Math.floor(k / 2) - 0.5) * 13 };
      const poly = [
        { x: fc.x - u.x * 5.5 - n.x * 4.5, y: fc.y - u.y * 5.5 - n.y * 4.5 },
        { x: fc.x + u.x * 5.5 - n.x * 4.5, y: fc.y + u.y * 5.5 - n.y * 4.5 },
        { x: fc.x + u.x * 5.5 + n.x * 4.5, y: fc.y + u.y * 5.5 + n.y * 4.5 },
        { x: fc.x - u.x * 5.5 + n.x * 4.5, y: fc.y - u.y * 5.5 + n.y * 4.5 },
      ].map((p) => ({ x: r2(p.x + rng.range(-0.5, 0.5)), y: r2(p.y + rng.range(-0.5, 0.5)) }));
      if (distToPolyline(fc, road) < 9 || !poly.every((p) => open(p, 0))) continue;
      const roll = rng();
      out.features.push({ t: 'field', poly, a: s.dir + (rng.chance(0.5) ? 0 : Math.PI / 2), crop: roll < 0.55 ? 'soil' : roll < 0.85 ? 'green' : 'gold' });
      out.footprint.push(poly);
    }
    return out;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Caves, ruins and sites
// ---------------------------------------------------------------------------

const CAVE_NAMES = ['Cave mouth', 'Old mine', 'Barrow mound', 'Sinkhole', 'Wolf den', 'Smugglers’ cave'];
const RUINS = ['Ruined farmstead', 'Old watchtower', 'Burned chapel', 'Abandoned mill'];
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

type Sight = 'cave' | 'ruin' | 'site';

interface Spot {
  rng: Rng;
  ctx: PlaceContext;
  biome: Biome;
  w: number;
  h: number;
  /** Free of roads, farms, the sea and the edge; `clear`: of what's been put here too. */
  open: (p: Point, r: number) => boolean;
  clear: (p: Point, r: number) => boolean;
  used: Point[][];
  clearings: { c: Point; r: number }[];
  roads: Point[][];
  /** Shore spots (a shipwreck lies on a beach). */
  shore: Point[];
  out: Content;
  /** Tells the ids of things made here apart. */
  n: number;
}

/** A cave among rocks, with worn ground at its mouth and now and then something living in it. */
function caveAt(s: Spot): boolean {
  const { rng, out, biome } = s;
  for (let tries = 0; tries < 16; tries++) {
    const at = { x: rng.range(12, s.w - 12), y: rng.range(12, s.h - 12) };
    if (!s.clear(at, 8)) continue;
    const rock = blobAt(rng, at, rng.range(4, 5.5), 11);
    out.features.push({ t: 'rock', poly: rock });
    out.walls.push(...edgesOf(rock));
    s.used.push(rock);
    // (the mouth on the side towards the middle of the map, so it can be walked to)
    const a = Math.atan2(s.h / 2 - at.y, s.w / 2 - at.x) + rng.range(-1, 1);
    const mouth = onSquare({ x: at.x + Math.cos(a) * 7, y: at.y + Math.sin(a) * 7 });
    out.entrances.push({ id: `k${s.n}`, name: rng.pick(BIOME_CAVES[biome] ?? CAVE_NAMES), kind: 'cave', ...mouth, targetId: null });
    out.features.push({ t: 'patch', kind: biome === 'snow' ? 'snow' : 'dirt', poly: blobAt(rng, mouth, 2.4, 8) });
    s.clearings.push({ c: mouth, r: 3 });
    if (rng.chance(0.35)) out.encounters.push(monstersFor(rng, BEASTS[biome], s.ctx.level, mouth));
    return true;
  }
  return false;
}

/** A ruin, overgrown, with rubble and fallen stones round it (and maybe a cellar under it). */
function ruinAt(s: Spot): boolean {
  const { rng, out, biome, open, clear } = s;
  const dark = /haunted|abandoned|war|danger/.test(s.ctx.mood);
  for (let tries = 0; tries < 16; tries++) {
    const at = { x: rng.range(14, s.w - 14), y: rng.range(14, s.h - 14) };
    if (!clear(at, 9)) continue;
    const a = rng.range(0, Math.PI * 2);
    const id = `r${s.n}`;
    const name = rng.pick(BIOME_RUINS[biome] ?? RUINS);
    const W = rng.int(7, 10);
    const D = rng.int(5, 7);
    const tower = /tower|lighthouse/i.test(name);
    const made = makeBuilding(rng, { id, type: 'ruin', c: at, u: { x: Math.cos(a), y: Math.sin(a) }, n: { x: -Math.sin(a), y: Math.cos(a) }, W, D, shape: tower ? 'tower' : pickShape(rng, 'ruin'), roof: 'slate', ruined: true, cellar: rng.chance(0.7) });
    // (worn or mossy ground under it all)
    out.features.push({ t: 'patch', kind: biome === 'desert' ? 'sand' : biome === 'snow' ? 'snow' : biome === 'volcanic' ? 'ash' : 'moss', poly: blobAt(rng, at, Math.max(W, D) * 0.85, 11) });
    out.features.push(made.building, ...made.inside);
    s.used.push(...made.footprint);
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
      s.used.push(stone);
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
    s.clearings.push({ c: at, r: reach });
    if (rng.chance(dark ? 0.7 : 0.35)) {
      const table = dark ? MONSTERS.graves! : rng.chance(0.5) ? MONSTERS.camp! : BEASTS[biome];
      out.encounters.push(monstersFor(rng, table, s.ctx.level, { x: at.x + Math.cos(a) * reach, y: at.y + Math.sin(a) * reach }));
    }
    return true;
  }
  return false;
}

/** A site: a camp, standing stones, a shrine, a wrecked cart by the road, a shipwreck... */
function siteAt(s: Spot): boolean {
  const { rng, out } = s;
  const inside = (p: Point) => p.x > 8 && p.x < s.w - 8 && p.y > 8 && p.y < s.h - 8;
  const near = s.roads.find((r) => r.some(inside));
  const kind = pickSite(rng, s.biome, !!near, s.shore.length > 0);
  for (let tries = 0; tries < 10; tries++) {
    let at = kind === 'wreck' ? rng.pick(s.shore) : { x: rng.range(12, s.w - 12), y: rng.range(12, s.h - 12) };
    let road: { p: Point; dir: number } | undefined;
    if (kind === 'cart' && near) {
      const k = near.indexOf(rng.pick(near.filter(inside)));
      const q = near[Math.min(near.length - 1, k + 1)];
      const p = near[Math.max(0, k - 1)];
      road = { p: near[k], dir: Math.atan2(q.y - p.y, q.x - p.x) };
      at = road.p;
    }
    // (a wrecked cart lies by the road: only the road's own edge may be near it)
    const free = (p: Point, r: number) => (kind === 'cart' ? s.open(p, Math.max(0, r - 2.4)) : s.clear(p, r));
    const site = makeSite({ rng, kind, biome: s.biome, at, id: `${s.n}`, ctx: s.ctx, road, free });
    if (!site) continue;
    out.features.push(...site.features);
    out.walls.push(...site.walls);
    out.entrances.push(...site.entrances);
    out.npcs.push(...site.npcs);
    out.encounters.push(...site.encounters);
    s.used.push(...site.footprint);
    s.clearings.push(site.clearing);
    return true;
  }
  return false;
}

/** What the DM's description asks for (in this order), then what the seed picks. */
function sightsFor(rng: Rng, ctx: PlaceContext): Sight[] {
  const text = `${ctx.description} ${ctx.mood}`.toLowerCase();
  const asked: Sight[] = [];
  if (/cave|mine|den|lair|barrow|tomb|tunnel/.test(text)) asked.push('cave');
  if (/ruin|tower|chapel|abandoned|haunted/.test(text)) asked.push('ruin');
  if (/camp|shrine|stones|wreck|grave|hut|battle/.test(text)) asked.push('site');
  const count = { small: 1, medium: 2, large: 3 }[ctx.size];
  const out = asked.slice(0, count);
  while (out.length < count) {
    const roll = rng();
    const pick: Sight = roll < 0.3 ? 'cave' : roll < 0.55 ? 'ruin' : 'site';
    // (one cave and one ruin at most: more sites instead)
    out.push(pick !== 'site' && out.includes(pick) ? 'site' : pick);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The whole map
// ---------------------------------------------------------------------------

/**
 * A new open land. `meet`: a stretch of road made for a fight on a trip, with whoever the party
 * meets waiting ahead on the road (no caves, ruins or farms: it's only for the fight).
 */
export function generateWild(seed: number, ctx: PlaceContext, name?: string, meet?: { monster: string; count: number }): GeneratedPlace {
  const rng = makeRng(seed);
  const biome = biomeOf(ctx);
  const { w, h } = WILD_SIZES[meet ? 'small' : ctx.size];
  const text = `${ctx.description} ${ctx.mood}`.toLowerCase();
  const sea = biome === 'coast' ? seaOf(rng, seed, w, h) : null;
  const wet = (p: Point, margin: number) => !!sea && sea.depth(p.x, p.y) > -margin;
  const pathless = !meet && (/no road|trackless|pathless|untrodden|deep in the/.test(text) || rng.chance(0.12));
  const roads = pathless ? [] : roadsOf(rng, w, h, sea?.side ?? null, !meet && (/crossroad|crossing/.test(text) || (ctx.size !== 'small' && rng.chance(0.35))));
  const out: Content = { features: roads.map((pts): Feature => ({ t: 'road', pts, w: 3 })), walls: [], entrances: [], npcs: [], encounters: [] };
  const used: Point[][] = [];
  const clearings: { c: Point; r: number }[] = [];
  const inMap = (p: Point, m: number) => p.x > m && p.y > m && p.x < w - m && p.y < h - m;

  // The sea and its beach first (roads run on causeways through it).
  if (sea) {
    const water = seaPatches(sea.depth, w, h, roads);
    out.features.push(...water);
    used.push(...water.flatMap((f) => (f.t === 'patch' && f.kind === 'sand' ? [f.poly] : [])));
  }

  // Where the party arrives: on the road a little way in, or near an edge with no road.
  const start = roads.length
    ? onSquare(walker(roads[0]).at(Math.min(8, walker(roads[0]).length / 4)).p)
    : onSquare(sea && sea.side === 0 ? { x: w - 5, y: h / 2 } : { x: 5, y: h / 2 });
  clearings.push({ c: start, r: 3 });
  used.push(blobAt(rng, start, 2.2, 8));

  let farm: Point[][] = [];
  const open = (p: Point, r: number) =>
    inMap(p, 2) && !roads.some((road) => distToPolyline(p, road) < 2.2 + r) && !farm.some((poly) => pointInPoly(p, poly) || poly.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < r + 2)) && !wet(p, 9);
  const clear = (p: Point, r: number) => open(p, r) && !used.some((poly) => pointInPoly(p, poly) || poly.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < r + 1));

  if (!meet && roads.length && (/farm|field/.test(text) || rng.chance(0.3))) {
    const made = farmAlong(rng, roads[0], ctx, (p, m) => inMap(p, m) && !wet(p, 9) && !roads.slice(1).some((r) => distToPolyline(p, r) < 4), open);
    if (made) {
      out.features.push(...made.features);
      out.entrances.push(...made.entrances);
      out.npcs.push(...made.npcs);
      farm = made.footprint;
    }
  }

  if (!meet) {
    const shore: Point[] = [];
    if (sea) for (let y = 8; y < h - 8; y += 4) for (let x = 8; x < w - 8; x += 4) if (sea.depth(x, y) > -14 && sea.depth(x, y) < -8) shore.push({ x, y });
    const spot: Spot = { rng, ctx, biome, w, h, open, clear, used, clearings, roads, shore, out, n: 0 };
    for (const sight of sightsFor(rng, ctx)) {
      spot.n++;
      if (sight === 'cave') caveAt(spot);
      else if (sight === 'ruin') ruinAt(spot);
      else siteAt(spot);
    }
  }

  // The wild, an area of about 50 × 50 at a time (so there's as much of it as anywhere).
  const nx = Math.max(1, Math.round(w / 50));
  const ny = Math.max(1, Math.round(h / 50));
  const stream = /river|stream|brook|creek/.test(text) ? rng.int(0, nx * ny - 1) : -1;
  const ground: Feature[] = [];
  const standing: Feature[] = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const wild = wildArea({ seed, biome, x0: (i * w) / nx, y0: (j * h) / ny, w: w / nx, h: h / ny, rng, clear: open, used, clearings, stream: j * nx + i === stream });
      ground.push(...wild.features.filter((f) => f.t === 'patch'));
      standing.push(...wild.features.filter((f) => f.t !== 'patch'));
      out.walls.push(...wild.walls);
    }

  // Out in the wild, now and then something hunting (more where it's dangerous).
  const dark = /haunted|abandoned|war|danger/.test(ctx.mood);
  if (!meet && !out.encounters.length && rng.chance(dark ? 0.6 : 0.3)) {
    for (let tries = 0; tries < 12; tries++) {
      const at = onSquare({ x: rng.range(8, w - 8), y: rng.range(8, h - 8) });
      if (Math.hypot(at.x - start.x, at.y - start.y) < Math.min(w, h) * 0.4 || !clear(at, 2)) continue;
      out.encounters.push(monstersFor(rng, BEASTS[biome], ctx.level, at));
      break;
    }
  }
  // On a trip: whoever the party meets, ahead on the road.
  if (meet && roads.length) {
    const walk = walker(roads[0]);
    out.encounters.push({ monster: meet.monster, count: meet.count, ...onSquare(walk.at(walk.length * 0.62).p) });
  }

  return {
    name: name || placeName(makeRng(seed + 1)),
    kind: 'wild',
    seed,
    size: { w, h },
    ground: 'grass',
    // (the ground first, so it's drawn under what stands on it)
    features: [...out.features.filter((f) => f.t === 'patch'), ...ground, ...out.features.filter((f) => f.t !== 'patch'), ...standing],
    walls: out.walls,
    entrances: out.entrances,
    npcs: out.npcs,
    start,
    context: ctx,
    // (monsters start on square centres)
    ...(out.encounters.length ? { encounters: out.encounters.map((e) => ({ ...e, ...onSquare(e) })) } : {}),
  };
}
