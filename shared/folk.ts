// The people of a place: what the DM's description says about it (a river, a market, dread...)
// and the folk who live there, with names nobody else in the place has.

import type { Npc, PlaceContext } from './places.ts';
import { LOOK, PERSONALITY, SECRET, personName, type Rng } from './random.ts';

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
