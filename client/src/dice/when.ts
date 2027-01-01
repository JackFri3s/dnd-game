// Which rolls are thrown as dice, how long they roll and how long what they say stays. Kept
// apart from the drawing, so the fight (fx/when.ts) can go by it without loading that.

import type { DiceRoll } from '../../../shared/protocol.ts';
import { getSettings } from '../settings.ts';
import type { Kind } from './solids.ts';

/** From the throw until the dice lie still (ms): at the table, and in a fight, where the blow waits for it. */
const ROLLS = { table: 1550, fight: 900 };
/** The last bit of it is only a wobble: the number can be read already. */
export const READABLE = 140;
/** More dice than this in one throw aren't thrown (the total counts them all). */
const MOST = 24;

export interface DieThrown {
  kind: Kind;
  /** 1 to its highest number (on a `100`: 1 to 9 for the tens, 10 for "00"). */
  value: number;
  /** Rolled but not counted (Advantage, "drop the lowest"). */
  dropped: boolean;
}

/** No dice rolling about for those who asked for calm: they lie there at once. */
export const diceStill = () => getSettings().effects === 'calm' || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

/** What players aren't told who did (see rollSeen on the server): no dice come from there. */
const fromNobody = (roll: DiceRoll) => roll.label === 'Something attacks';

const KINDS: Kind[] = [4, 6, 8, 10, 12, 20];

/** The dice to throw for a roll. None: nothing was rolled, or it isn't for these eyes. */
export function diceOf(roll: DiceRoll): DieThrown[] {
  if (roll.unseen?.by || fromNobody(roll)) return [];
  const groups = [...roll.groups, ...(roll.damageDice ?? []).map((g) => ({ ...g, kept: g.rolls }))];
  const all = groups.flatMap((g) => {
    const kept = [...g.kept];
    return g.rolls.flatMap((v): DieThrown[] => {
      const at = kept.indexOf(v);
      if (at >= 0) kept.splice(at, 1);
      const dropped = at < 0;
      // (dice of several kinds can stand in one group, under the first one's sides)
      const kind = KINDS.find((k) => k >= g.sides && k >= v);
      if (v < 1 || v > 100) return [];
      if (kind) return [{ kind, value: v, dropped }];
      return [{ kind: 100, value: Math.floor((v % 100) / 10) || 10, dropped }, { kind: 10, value: v % 10 || 10, dropped }];
    });
  });
  return all.slice(0, MOST);
}

/** How long a roll's dice roll here (ms; 0: they don't). */
export const rollsFor = (roll: DiceRoll, fight: boolean) => (diceStill() || !diceOf(roll).length ? 0 : fight ? ROLLS.fight : ROLLS.table);

/** How long something stays to be read, for its length (ms): short things 3.2 s, at most 7. */
export const readingTime = (text: string) => Math.min(7000, 3200 + Math.max(0, text.length - 40) * 30);

// A roll whose dice can't be drawn (not ready yet, or the browser lost its graphics) gets its card
// after all, so no roll goes unseen.
let missed: ReadonlySet<string> = new Set();
const waiting = new Set<() => void>();
export const missedRolls = () => missed;
export function onMissed(tell: () => void) {
  waiting.add(tell);
  return () => void waiting.delete(tell);
}

/** Whether to throw the dice of a roll on this view. If not, and nothing else tells it (`told`), its card shows. */
export function canThrow(id: string, view: { works: boolean } | null, told: ReadonlySet<string>): boolean {
  if (view?.works) return true;
  if (!told.has(id)) {
    missed = new Set(missed).add(id);
    waiting.forEach((tell) => tell());
  }
  return false;
}
