// The people of a place: what the DM's description says about it (a river, a market, dread...)
// and the folk who live there, with names nobody else in the place has.

import { hashKey, placeSalt } from './art.ts';
import type { Point } from './geometry.ts';
import type { BuildingType, Feature, Npc, Place, PlaceContext, StandWhy } from './places.ts';
import type { TokenStats } from './protocol.ts';
import { LOOK, PERSONALITY, SECRET, makeRng, personName, type Rng } from './random.ts';

/** What the DM's description says about a place (it steers the generators). */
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

/**
 * A name nobody in `others` has, first name or surname (tokens show first names, houses
 * are named after surnames). Gives up after a few tries rather than loop forever.
 */
export function freshName(rng: Rng, others: { name: string }[]): string {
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

// ---------------------------------------------------------------------------
// Townsfolk brought to life: someone standing about in a village (a picture on the map)
// becomes a real person when the DM taps them, with a job that fits where they stand.
// ---------------------------------------------------------------------------

/** How many people a place keeps on its cards (made ones and townsfolk brought to life). */
export const MAX_NPCS = 200;

/** An ordinary person in a fight: the Commoner of the 2024 rules (SRD 5.2.1). */
export const COMMONER_STATS: TokenStats = {
  hp: { current: 4, max: 4, temp: 0 },
  ac: 10,
  saves: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
  initiative: 0,
  resistances: [],
  immunities: [],
  vulnerabilities: [],
  monster: 'commoner',
  mods: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
  skills: {},
  prof: 2,
  cr: 0,
  xp: 10,
  creature: 'humanoid',
  size: 'Medium',
};

/** Jobs of someone out on the street, by why they stand where they do. */
const JOBS_BY_SPOT: Record<StandWhy, string[]> = {
  stall: ['market trader', 'stallholder', 'peddler', 'customer with a full basket'],
  well: ['water carrier', 'neighbour fetching water', 'child playing by the well', 'washer'],
  inn: ['server at the inn', 'traveller resting at the inn', 'regular at the inn', 'storyteller'],
  door: ['villager', 'weaver', 'grandparent sitting out', 'child'],
  work: ['labourer', 'farmhand'],
  square: ['villager', 'town crier', 'beggar', 'child', 'cutpurse', 'guard on patrol', 'pilgrim'],
};

/** Someone at a building's door: what they'd do there. */
const JOBS_BY_BUILDING: Partial<Record<BuildingType, string[]>> = {
  inn: ['server at the inn', "innkeeper's helper"],
  smithy: ["smith's apprentice", 'blacksmith'],
  temple: ['acolyte', 'pilgrim', 'priest'],
  shop: ['shopkeeper', 'shop helper'],
  farm: ['farmer', 'farmhand', 'shepherd'],
  hall: ['town elder', 'clerk', 'guard'],
  ruin: ['scavenger', 'beggar'],
  keep: ['guard', 'soldier', 'captain of the watch'],
  mill: ['miller', "miller's helper"],
  stable: ['stablehand'],
  tower: ['watch guard', 'soldier'],
};

/** Someone at work in a yard: their job, from the thing they work at. */
const JOBS_BY_THING: Record<string, string[]> = {
  anvil: ["smith's apprentice", 'blacksmith'],
  forge: ["smith's apprentice", 'blacksmith'],
  grindstone: ['knife grinder', "smith's apprentice"],
  firewood: ['woodcutter'],
  coop: ['farmer', 'farmhand'],
  trough: ['farmhand', 'farmer'],
  hay: ['farmhand', 'farmer'],
  'milk churn': ['farmer', 'farmhand'],
  beehive: ['farmer keeping bees'],
  'clothes line': ['washer'],
  'fishing net': ['fisher'],
  workbench: ['carpenter'],
  rack: ['tanner'],
  'water butt': ['gardener'],
  wheelbarrow: ['labourer', 'gardener'],
};

type Townsfolk = Extract<Feature, { t: 'furniture' }>;

/** The townsfolk figure standing at (about) `at`, as an index into `features` (-1: nobody there). */
export function folkAt(features: Feature[], at: Point): number {
  let best = -1;
  let near = 0.35;
  features.forEach((f, i) => {
    if (f.t !== 'furniture' || f.kind !== 'townsfolk') return;
    const d = Math.hypot(f.x - at.x, f.y - at.y);
    if (d < near) [best, near] = [i, d];
  });
  return best;
}

/** Someone in the scenery who came to life: where their figure stood, and (for the DM only) their card and token. */
export interface Woken {
  x: number;
  y: number;
  npc?: Npc;
  tokenId?: string;
}

/** The place after that: the figure gone, the card added; everything else the very same objects. */
export function withoutFigure<P extends Pick<Place, 'features' | 'npcs'>>(place: P, woken: Woken): P {
  const i = place.features.findIndex((f) => f.t === 'furniture' && f.kind === 'townsfolk' && f.x === woken.x && f.y === woken.y);
  return {
    ...place,
    features: i < 0 ? place.features : place.features.filter((_, j) => j !== i),
    npcs: woken.npc ? [...place.npcs, woken.npc] : place.npcs,
  };
}

/**
 * The figure brought to life (taken out of `prev` to make `next`) when nothing else that is drawn
 * changed, else null. Several gone at once is the day moving on (they go indoors at night): the
 * map has changed, and they walk there.
 */
export function folkGone<P extends Pick<Place, 'features'>>(prev: P, next: P): string[] | null {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const k of keys) if (k !== 'features' && k !== 'npcs' && (prev as unknown as Record<string, unknown>)[k] !== (next as unknown as Record<string, unknown>)[k]) return null;
  const away: string[] = [];
  let j = 0;
  for (const f of prev.features) {
    if (next.features[j] === f) j++;
    else if (f.t === 'furniture' && f.kind === 'townsfolk') away.push(`${f.x},${f.y}`);
    else return null;
  }
  return j === next.features.length && away.length <= 1 ? away : null;
}

/** A job for someone standing at `f`: from their spot (a stall, a door, a yard…) and what is there. */
function jobFor(rng: Rng, place: Pick<Place, 'features' | 'stands'>, f: Townsfolk): string {
  const stand = (place.stands ?? []).find((s) => Math.hypot(s.x - f.x, s.y - f.y) < 0.2);
  const why = stand?.why ?? 'square';
  const bid = stand?.bid ?? f.bid;
  if (why === 'door' || why === 'inn') {
    const b = place.features.find((x) => x.t === 'building' && x.id === bid);
    const jobs = b?.t === 'building' ? JOBS_BY_BUILDING[b.type] : undefined;
    if (jobs) return rng.pick(jobs);
  }
  if (why === 'work') {
    // (the nearest thing worked at: the anvil, the coop, the washing line…)
    const things = place.features.filter((x): x is Townsfolk => x.t === 'furniture' && x.kind in JOBS_BY_THING && Math.hypot(x.x - f.x, x.y - f.y) < 3);
    const thing = things.sort((a, b) => Math.hypot(a.x - f.x, a.y - f.y) - Math.hypot(b.x - f.x, b.y - f.y))[0];
    if (thing) return rng.pick(JOBS_BY_THING[thing.kind]);
  }
  return rng.pick(JOBS_BY_SPOT[why]);
}

/**
 * The person a townsfolk figure turns into: a name nobody in the place has, a job that fits
 * where they stand, a personality, a look and a secret. The same place and spot always give
 * the same person (from the place's seed and where they stand), so it never depends on luck.
 */
export function wakeFolk(place: Pick<Place, 'seed' | 'features' | 'stands' | 'npcs' | 'entrances' | 'context'>, f: Townsfolk): Npc {
  // (who they are goes by where they began, wherever the day has taken them: shared/daily.ts)
  const at = f.who ?? f;
  const rng = makeRng(hashKey(`folk:${placeSalt(at.x, at.y)}`, place.seed));
  const role = jobFor(rng, place, { ...f, x: at.x, y: at.y });
  const npc = makeNpc(rng, role, readContext(place.context, rng), undefined, place.npcs);
  // At a building's door: that building is where they're usually found.
  const home = f.bid && f.bid !== 'folk' ? place.entrances.find((e) => e.bid === f.bid && e.kind === 'building') : undefined;
  if (home) npc.entranceId = home.id;
  while (place.npcs.some((n) => n.id === npc.id)) npc.id += 'x';
  return npc;
}
