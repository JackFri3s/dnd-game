// Procedural generators: villages, building interiors, dungeons and caves.
// Everything comes from a seed (same seed + same context = same place), in map
// units (1 = 5 ft = one square of the grid). Things are the grid's size (rooms, furniture,
// doors and corridors in whole squares) but laid out freely: buildings stand at natural
// angles along winding roads, fields, gardens, trees and walls follow the land. Entrances
// and arrival spots are square centres, and every way in can be walked square by square.
// The generators only make the data; how it looks is up to the map renderer (client/src/map/).

import type { Point } from './geometry.ts';
import { innName, makeRng } from './random.ts';
import { makeNpc, readContext } from './folk.ts';
import type { BuildingType, Entrance, Feature, Npc, Place, PlaceContext, GenerateKind } from './places.ts';
import { r2 } from './shapes.ts';
import { hasUpstairs, makeBuilding, pickShape, shiftFeature, type MadeBuilding, type Shape } from './buildings.ts';
import { generateWild } from './land.ts';
import { generateUnderground, pickUnderground, undergroundFromText } from './dungeons.ts';
import type { UndergroundKind } from './underground.ts';
import { start } from './village/start.ts';
import { layRoads } from './village/roads.ts';
import { planWall } from './village/walls.ts';
import { bridgeRiver } from './village/river.ts';
import { laySquare } from './village/square.ts';
import { BIG, builders, innScale } from './village/builders.ts';
import { placeSchools } from './village/schools.ts';
import { schoolSpots } from './schools.ts';
import { linePlots } from './village/frontage.ts';
import { fillStreets } from './village/streets.ts';
import { dressSquare } from './village/market.ts';
import { dressYards } from './village/yards.ts';
import { fillGaps } from './village/infill.ts';
import { outskirts } from './village/outskirts.ts';
import { finish } from './village/finish.ts';
import { wear } from './village/wear.ts';
import { stream } from './village/stream.ts';

export type GeneratedPlace = Omit<Place, 'id' | 'parentId' | 'parentEntranceId'>;

// ---------------------------------------------------------------------------
// Village (the stages are in shared/village/, in the order they run)
// ---------------------------------------------------------------------------

function generateVillage(seed: number, ctx: PlaceContext, name?: string, town = false): GeneratedPlace {
  // One object carries the village as it is built: each stage adds what it made for the stages
  // after it. The order matters: they all draw from the same rng.
  const v0 = start(seed, ctx, name, town);
  const v1 = Object.assign(v0, layRoads(v0));
  const vw = Object.assign(v1, planWall(v1));
  const v2 = Object.assign(vw, bridgeRiver(vw));
  const v3 = Object.assign(v2, laySquare(v2));
  const v4 = Object.assign(v3, builders(v3));
  if (!town && ctx.schools?.length) placeSchools(v4, ctx.schools);
  const v5 = Object.assign(v4, linePlots(v4));
  fillStreets(v5);
  const v6 = Object.assign(v5, dressSquare(v5));
  const v7 = Object.assign(v6, dressYards(v6));
  fillGaps(v7);
  outskirts(v7);
  stream(v7);
  wear(v7);
  const place = finish(v7);
  // (numbers to hundredths, angles to thousandths: the same map, a third smaller to send)
  place.features = place.features.map((x) => tidy(x));
  place.walls = place.walls.map((wl) => wl.map(r2));
  if (!town && ctx.schools?.length) place.schools = schoolSpots(ctx.schools, place.features, place.entrances);
  return place;
}

/** A copy with its numbers rounded: to hundredths, angles (a) to thousandths. */
function tidy<T>(v: T, key = ''): T {
  if (typeof v === 'number') return (key === 'a' ? Math.round(v * 1000) / 1000 : r2(v)) as T;
  if (Array.isArray(v)) return v.map((x) => tidy(x, key)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tidy(x, k)])) as T;
  return v;
}

// ---------------------------------------------------------------------------
// Building interiors
// ---------------------------------------------------------------------------

function generateBuilding(seed: number, type: BuildingType, name: string, ctx: PlaceContext): GeneratedPlace {
  const rng = makeRng(seed);
  // (an inn as big as the place asks for: a large one a town's tavern)
  const inn = type === 'inn' ? innScale(seed, ctx.size === 'large' ? 'town' : ctx.size === 'small' ? 'small' : 'medium') : 1;
  const [W, D] = (BIG[type] ?? (type === 'farm' ? [9, 6] : [7, 6])).map((v) => Math.round(v * rng.range(0.95, 1.1) * inn));
  const cellar = (type === 'inn' || type === 'hall' || type === 'ruin' || type === 'temple' || type === 'house') && rng.chance(type === 'house' ? 0.25 : 0.6);
  // Made around (0, 0) with its front at the bottom, then moved into the map.
  const upstairs = type !== 'ruin' && hasUpstairs(type, W, D);
  const made = makeBuilding(rng, { id: 'b1', type, c: { x: 0, y: 0 }, u: { x: 1, y: 0 }, n: { x: 0, y: -1 }, W, D, shape: pickShape(rng, type), roof: 'wood', ruined: type === 'ruin', cellar, upstairs, seed: rng.int(1, 1e9), yard: true });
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
  const features = [made.building, ...made.inside, ...(made.outside ?? [])].map((f) => shiftFeature(f, dx, dy));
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
    wealth: spec.wealth,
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
function generateCave(seed: number, name: string | undefined, ctx: PlaceContext): GeneratedPlace {
  return generateUnderground(seed, name, ctx, pickUnderground(ctx, true, makeRng(seed ^ 0x6c8e9cf5)));
}

/** Cellars, crypts and deeper halls: built rooms (or what the context asks for). */
type DungeonTheme = 'cellar' | 'crypt' | 'dungeon';

function generateDungeon(seed: number, name: string | undefined, ctx: PlaceContext, theme?: DungeonTheme): GeneratedPlace {
  const kind: UndergroundKind = theme === 'cellar' || theme === 'crypt' ? theme : pickUnderground(ctx, false, makeRng(seed ^ 0x6c8e9cf5));
  return generateUnderground(seed, name, ctx, kind);
}

// ---------------------------------------------------------------------------
// Everything else
// ---------------------------------------------------------------------------

/** An empty map to draw on with tokens (like the plain board before step 7). */
function generateBlank(seed: number, name: string, ctx: PlaceContext): GeneratedPlace {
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
