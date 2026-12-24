// Game time. The game doesn't keep a calendar: what matters for the rules is how long things
// last. Spells, potions, timed conditions and lasting areas keep the rounds they have left
// (1 minute = 10 rounds); in a fight they count down turn by turn, and when time moves on
// outside one (travel, a rest, day turning to night, the DM letting time pass) they count
// down by the minutes that went by, and end.
import { ageEffects, minutesToRounds } from '../../shared/spells.ts';
import { campMornings } from '../../shared/travel.ts';
import type { Game } from './game.ts';
import { longRest } from '../../shared/rest.ts';
import { endConcentration, hasCondition, heal, tokenOf } from './rules.ts';
import type { StoredRoom } from './types.ts';

/** Day turning to night (or back) is at least several hours: we count 8. */
export const DAY_NIGHT_MINUTES = 8 * 60;

/**
 * Time passes outside a fight: everything with a duration runs down, and what runs out ends
 * (concentration with all that hangs on it). Tells everyone what ended (the DM also hears
 * about hidden creatures). Rests and other agents of time can call this too.
 */
export function passTime(game: Game | null, room: StoredRoom, minutes: number) {
  if (minutes <= 0) return;
  room.clock = (room.clock ?? 0) + minutes;
  const rounds = minutesToRounds(minutes);
  const tokens = Object.values(room.tokens);
  const aged = ageEffects(tokens, room.areas, rounds);
  room.areas = aged.areas;
  for (const id of aged.concentrationEnds) if (room.tokens[id]) endConcentration(room, room.tokens[id]);
  // Shield and the like last a round at most.
  for (const t of tokens) delete t.shielded;
  if (!game || !aged.ended.length) return;
  const seen = aged.ended.filter((e) => !e.tokenId || !room.tokens[e.tokenId]?.hidden);
  game.notifyRole(room, 'dm', `Time passes: ${aged.ended.map((e) => e.text).join('; ')}.`);
  if (seen.length) {
    game.notifyRole(room, 'player', `Time passes: ${seen.map((e) => e.text).join('; ')}.`);
    game.notifyRole(room, 'table', `Time passes: ${seen.map((e) => e.text).join('; ')}.`);
  }
}

const LONG_REST_MINUTES = 8 * 60;

/**
 * A Long Rest for these characters: each gets back what they can, and 8 hours go by (if anyone
 * could rest). Returns the names of who rested, and why the others couldn't.
 */
export function longRestFor(game: Game, room: StoredRoom, ids: string[]): { rested: string[]; notes: string[] } {
  const rested: string[] = [];
  const restedIds: string[] = [];
  const notes: string[] = [];
  for (const id of ids) {
    const c = room.characters[id];
    const token = tokenOf(room, c);
    if (c.deathSaves.failures >= 3 || (token && hasCondition(token, 'dead'))) {
      notes.push(`${c.name} is dead`);
      continue;
    }
    // A Long Rest needs at least 1 Hit Point at the start; a stable character wakes up with 1 HP on the way.
    if (c.hp.current <= 0) {
      if (token && hasCondition(token, 'stable')) {
        heal(room, token, 1);
        token.conditions = (token.conditions ?? []).filter((x) => x !== 'stable');
        notes.push(`${c.name} woke up with 1 HP but couldn't rest properly`);
      } else notes.push(`${c.name} is dying and can't rest`);
      continue;
    }
    // One Long Rest in 24 hours: the next can start 16 hours after the last one ended.
    const last = room.longRests?.[id];
    if (last !== undefined && (room.clock ?? 0) - last < 16 * 60) {
      notes.push(`${c.name} already had a Long Rest today (let time pass first)`);
      continue;
    }
    Object.assign(c, longRest(c));
    if (token) {
      // A Long Rest lowers Exhaustion by 1; a Rage doesn't last 8 hours.
      token.exhaustion = Math.max(0, (token.exhaustion ?? 0) - 1);
      if (!token.exhaustion) token.conditions = (token.conditions ?? []).filter((x) => x !== 'exhaustion');
      token.raging = false;
    }
    rested.push(c.name);
    restedIds.push(id);
  }
  room.restAsks = (room.restAsks ?? []).filter((a) => !ids.includes(a.characterId));
  if (rested.length) {
    // Eight hours go by: spells and effects that run out end.
    passTime(game, room, LONG_REST_MINUTES);
    delete room.shortRest;
    room.longRests = { ...room.longRests, ...Object.fromEntries(restedIds.map((id) => [id, room.clock ?? 0])) };
  }
  return { rested, notes };
}

/**
 * Time on the road between two moments of a trip (minutes since setting off): the party camps
 * each night, which is a Long Rest that ends as the next day's walk begins. A night broken by
 * an encounter still counts: they sleep once it's over.
 */
export function timeOnTheRoad(game: Game, room: StoredRoom, ids: string[], from: number, to: number) {
  let at = from;
  let last: ReturnType<typeof longRestFor> | null = null;
  for (const morning of campMornings(from, to)) {
    const bedtime = Math.max(at, morning - LONG_REST_MINUTES);
    passTime(game, room, bedtime - at);
    last = longRestFor(game, room, ids);
    if (!last.rested.length) passTime(game, room, morning - bedtime);
    at = morning;
  }
  passTime(game, room, to - at);
  if (!last?.rested.length) return;
  const others = last.notes.length ? ` ${last.notes.join('; ')}.` : '';
  game.notify(room, `The party camped on the way and had a Long Rest: all Hit Points, Hit Dice, spell slots and features are back.${others}`);
}

/** One round of a fight for creatures that aren't in it (their spells still run down). */
export function roundPassesOutside(room: StoredRoom) {
  const outside = Object.values(room.tokens).filter((t) => !room.combat?.order.some((e) => e.tokenId === t.id));
  const aged = ageEffects(outside, [], 1);
  for (const id of aged.concentrationEnds) if (room.tokens[id]) endConcentration(room, room.tokens[id]);
}
