import type { DiceRoll, RollOutcome } from '../../shared/protocol.ts';
import { cleanTitle, num } from './clean.ts';
import { GameError, type StoredMember } from './types.ts';

export const DICE = new Set([2, 4, 6, 8, 10, 12, 20, 100]);

/** A fair random number from 1 to `sides`. */
export function randomInt(sides: number) {
  const limit = Math.floor(0x100000000 / sides) * sides;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return (buf[0] % sides) + 1;
}

export function rollDice(req: { label?: unknown; groups?: unknown; modifier?: unknown }, me: StoredMember, rolledDice?: number[][]): DiceRoll {
  const groups = Array.isArray(req.groups) ? req.groups.slice(0, 10) : [];
  if (!groups.length) throw new GameError('Nothing to roll.');
  const modifier = Math.round(num(req.modifier ?? 0, -50, 50));
  const rolled = groups.map((g, gi) => {
      const count = Math.round(num(g?.count, 1, 20));
      const sides = Number(g?.sides);
      if (!DICE.has(sides)) throw new GameError('Unknown die.');
      const drop = Math.round(num(g?.dropLowest ?? 0, 0, count - 1));
      const rolls = Array.from({ length: count }, (_, i) => rolledDice?.[gi]?.[i] ?? randomInt(sides));
      const sorted = rolls.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
      const dropped = new Set(sorted.slice(0, drop).map((x) => x.i));
      const kept = rolls.filter((_, i) => !dropped.has(i));
      return { sides, rolls, kept, total: kept.reduce((a, b) => a + b, 0) };
  });
  return {
    id: crypto.randomUUID(),
    byId: me.id,
    byName: me.name,
    label: cleanTitle(req.label) || 'Roll',
    at: Date.now(),
    groups: rolled,
    modifier,
    total: rolled.reduce((a, g) => a + g.total, 0) + modifier,
  };
}

export function diceList(raw: unknown): { count: number; sides: number }[] {
  return (Array.isArray(raw) ? raw : [])
    .slice(0, 6)
    .map((g) => ({ count: Math.round(num(g?.count, 0, 40)), sides: Number(g?.sides) }))
    .filter((g) => g.count > 0 && DICE.has(g.sides));
}

/** One d20 plus a bonus, as kept in the roll history (checks, attacks on doors, death saves…). */
export function d20Roll(byId: string, byName: string, label: string, d20: number, bonus: number, outcome: RollOutcome): DiceRoll {
  return { id: crypto.randomUUID(), byId, byName, label, groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total: d20 + bonus, at: Date.now(), outcomes: [outcome] };
}
