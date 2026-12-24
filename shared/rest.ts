// Resting and recovery (2024 rules): Hit Point Dice, Short and Long Rests, Second Wind, and
// when a character may level up. Pure functions: the server uses them to decide, the
// character sheet to show what's left, the tests to check them.
import { levelForXp } from './encounters.ts';
import type { Character, SlotTable, Tracker } from './rules.ts';

/** One size of Hit Die a character has: how many, and how many are spent. */
export interface HitDiePool {
  sides: number;
  total: number;
  spent: number;
}

/**
 * Hit Dice by size, biggest first ("3d10 + 2d6" → d10s and d6s), with what's spent of each.
 * Older characters only know how many they spent in all: those count as the biggest dice.
 */
export function hitDicePools(hitDice: { sides: number; count: number }[], c: Pick<Character, 'hitDiceSpent' | 'hitDiceSpentBy'>): HitDiePool[] {
  const totals = new Map<number, number>();
  for (const h of hitDice) totals.set(h.sides, (totals.get(h.sides) ?? 0) + h.count);
  const pools = [...totals.entries()].sort((a, b) => b[0] - a[0]).map(([sides, total]) => ({ sides, total, spent: 0 }));
  let left = Math.max(0, c.hitDiceSpent);
  // The ones we know the size of first…
  for (const p of pools) {
    const known = Math.max(0, Math.floor(c.hitDiceSpentBy?.[String(p.sides)] ?? 0));
    p.spent = Math.min(p.total, known, left);
    left -= p.spent;
  }
  // …then the rest from the biggest down.
  for (const p of pools) {
    const more = Math.min(p.total - p.spent, left);
    p.spent += more;
    left -= more;
  }
  return pools;
}

/** What spending one Hit Die heals: the roll plus the Constitution modifier, at least 1 HP. */
export function hitDieHealing(rolled: number, conMod: number) {
  return Math.max(1, rolled + conMod);
}

/**
 * Spends one Hit Die of a size. Returns the new spent counts (total and by size), or why
 * it can't be spent.
 */
export function spendHitDie(pools: HitDiePool[], sides: number): { hitDiceSpent: number; hitDiceSpentBy: Record<string, number> } | string {
  const pool = pools.find((p) => p.sides === sides);
  if (!pool) return `You have no d${sides} Hit Dice.`;
  if (pool.spent >= pool.total) return `All your d${sides} Hit Dice are spent: they come back after a Long Rest.`;
  const by = Object.fromEntries(pools.map((p) => [String(p.sides), p.spent + (p === pool ? 1 : 0)]));
  return { hitDiceSpent: pools.reduce((a, p) => a + p.spent, 0) + 1, hitDiceSpentBy: by };
}

/** Why a character can't rest now (null: they can). Resting needs at least 1 Hit Point and no fight. */
export function restProblem(c: Pick<Character, 'name' | 'hp'>, inFight: boolean): string | null {
  if (inFight) return 'You can’t rest during a fight.';
  if (c.hp.current <= 0) return `${c.name} needs at least 1 Hit Point to rest.`;
  return null;
}

/** Uses of limited features after a Short Rest: short-rest ones all back, some long-rest ones get a use back. */
export function afterShortRest(trackers: Tracker[], used: Record<string, number>): Record<string, number> {
  const out = { ...used };
  for (const t of trackers) {
    if (t.recharge === 'short') out[t.key] = 0;
    else if (t.shortRegain) out[t.key] = Math.max(0, (out[t.key] ?? 0) - t.shortRegain);
  }
  return out;
}

/**
 * How many of the spent slots are Pact Magic. A Warlock with another spellcasting class may
 * have both kinds at the same level: Pact Magic goes first, as it comes back sooner. Never
 * more than there are, nor fewer than the other slots leave over (the sheet can be edited).
 */
export function pactSpent(c: Pick<Character, 'spellSlotsUsed' | 'pactUsed'>, table: SlotTable | null): number {
  if (!table?.pact) return 0;
  const { level, count } = table.pact;
  const used = c.spellSlotsUsed[level - 1] ?? 0;
  const others = (table.slots[level - 1] ?? 0) - count;
  return Math.min(count, used, Math.max(used - others, c.pactUsed ?? used));
}

/** Spends one slot of a level, counting whether it was Pact Magic. */
export function spendSlot(c: Pick<Character, 'spellSlotsUsed' | 'pactUsed'>, level: number, table: SlotTable | null): Pick<Character, 'spellSlotsUsed' | 'pactUsed'> {
  const spellSlotsUsed = Array.from({ length: 9 }, (_, i) => (c.spellSlotsUsed[i] ?? 0) + (i === level - 1 ? 1 : 0));
  if (!table?.pact) return { spellSlotsUsed };
  const spent = pactSpent(c, table);
  return { spellSlotsUsed, pactUsed: table.pact.level === level ? Math.min(table.pact.count, spent + 1) : spent };
}

/**
 * A Short Rest (1 hour): features that recharge come back, and a Warlock's Pact Magic slots
 * (not the slots of other spellcasting classes). Hit Dice are spent one by one, separately.
 */
export function shortRest(c: Character, trackers: Tracker[], table: SlotTable | null): Character {
  const pact = table?.pact;
  const back = pactSpent(c, table);
  return {
    ...c,
    autoUsed: afterShortRest(trackers, c.autoUsed ?? {}),
    // (levels without slots: left over from before the pact slots grew a level)
    ...(pact ? { spellSlotsUsed: c.spellSlotsUsed.map((n, i) => (i === pact.level - 1 ? n - back : table.slots[i] ? n : 0)), pactUsed: 0 } : {}),
  };
}

/**
 * A Long Rest (8 hours): all Hit Points and all spent Hit Dice back, all spell slots and
 * uses of features; temporary Hit Points are gone and death saves reset.
 */
export function longRest(c: Character): Character {
  return {
    ...c,
    hp: { ...c.hp, current: c.hp.max, temp: 0 },
    hitDiceSpent: 0,
    hitDiceSpentBy: {},
    autoUsed: Object.fromEntries(Object.keys(c.autoUsed ?? {}).map((k) => [k, 0])),
    trackers: (c.trackers ?? []).map((t) => ({ ...t, used: 0 })),
    spellSlotsUsed: c.spellSlotsUsed.map(() => 0),
    ...(c.pactUsed ? { pactUsed: 0 } : {}),
    deathSaves: { successes: 0, failures: 0 },
  };
}


/** Second Wind (Fighter): a Bonus Action to regain 1d10 + Fighter level Hit Points. */
export function secondWindHealing(rolled: number, fighterLevel: number) {
  return Math.max(0, rolled) + Math.max(1, fighterLevel);
}

/** Uses of a limited feature left (from the rules' trackers and what's been used). */
export function usesLeft(trackers: Tracker[], used: Record<string, number> | undefined, key: string) {
  const t = trackers.find((x) => x.key === key);
  return t ? Math.max(0, t.max - (used?.[key] ?? 0)) : 0;
}

/**
 * Why a character can't level up now (null: they can). Once the game has started, a new level
 * comes from experience (XP for the next level) or when the DM grants one (milestone levelling).
 * Before that, players set up their characters as they like.
 */
export function levelUpProblem(c: Pick<Character, 'level' | 'xp' | 'levelGranted'>, playing: boolean): string | null {
  if (c.level >= 20) return 'Level 20 is the highest level.';
  if (!playing) return null;
  if (levelForXp(c.xp) > c.level || (c.levelGranted ?? 0) > c.level) return null;
  return 'You level up when you have enough experience, or when the DM says so.';
}

/**
 * A death saving throw: 10 or more (the d20 plus any bonus, e.g. Bless) is a success, less a
 * failure. A natural 20 brings you back with 1 HP; a natural 1 is two failures. Three
 * successes: stable; three failures: dead.
 */
export function deathSaveOutcome(d20: number, bonus: number, saves: { successes: number; failures: number }) {
  const total = d20 + bonus;
  const next = { ...saves };
  let note: string;
  if (d20 === 20) {
    next.successes = 0;
    next.failures = 0;
    note = 'natural 20: back up with 1 HP!';
  } else if (d20 === 1) {
    next.failures = Math.min(3, next.failures + 2);
    note = 'natural 1: two failures';
  } else if (total >= 10) {
    next.successes = Math.min(3, next.successes + 1);
    note = 'success';
  } else {
    next.failures = Math.min(3, next.failures + 1);
    note = 'failure';
  }
  return { saves: next, revived: d20 === 20, saved: d20 === 20 || (d20 !== 1 && total >= 10), stable: d20 !== 20 && next.successes >= 3, dead: next.failures >= 3, note };
}
