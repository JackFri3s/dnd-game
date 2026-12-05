// Game time. The game doesn't keep a calendar: what matters for the rules is how long things
// last. Spells, potions, timed conditions and lasting areas keep the rounds they have left
// (1 minute = 10 rounds); in a fight they count down turn by turn, and when time moves on
// outside one (travel, a rest, day turning to night, the DM letting time pass) they count
// down by the minutes that went by, and end.
import { ageEffects, minutesToRounds } from '../../shared/spells.ts';
import type { Game } from './game.ts';
import { endConcentration } from './rules.ts';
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

/** One round of a fight for creatures that aren't in it (their spells still run down). */
export function roundPassesOutside(room: StoredRoom) {
  const outside = Object.values(room.tokens).filter((t) => !room.combat?.order.some((e) => e.tokenId === t.id));
  const aged = ageEffects(outside, [], 1);
  for (const id of aged.concentrationEnds) if (room.tokens[id]) endConcentration(room, room.tokens[id]);
}
