// Spells in play: how many attack rolls or darts a spell makes, how long it lasts, and time
// running down what's working on creatures. Pure functions: the server uses them to decide,
// the screens to show the same numbers, and the tests check them against the 2024 rules.
import type { Area, Token } from './protocol.ts';
import { durationRounds } from './rules.ts';

/** Rounds in a minute, an hour and 8 hours (a round is 6 seconds). */
export const ROUNDS_PER_MINUTE = 10;

/**
 * Spells that make several attack rolls, one per beam or ray: Eldritch Blast (more beams at
 * character levels 5, 11 and 17) and Scorching Ray (three rays, one more per slot above 2).
 */
export function attackRollsOf(spell: string, slotLevel: number, charLevel: number): number {
  if (spell === 'eldritch-blast') return charLevel >= 17 ? 4 : charLevel >= 11 ? 3 : charLevel >= 5 ? 2 : 1;
  if (spell === 'scorching-ray') return 3 + Math.max(0, slotLevel - 2);
  return 1;
}

/** Spells whose damage dice don't grow with the character's level, because they get more attacks instead. */
export const MORE_ATTACKS_NOT_DICE = ['eldritch-blast'];

/** Magic Missile: three darts of 1d4 + 1 Force, one more dart per slot level above 1. They always hit. */
export function missileDarts(slotLevel: number): number {
  return 3 + Math.max(0, slotLevel - 1);
}

/** Spiritual Weapon: 1d8 + spellcasting modifier Force, +1d8 per slot level above 2. */
export function spiritualWeaponDice(slotLevel: number): string {
  return `${1 + Math.max(0, slotLevel - 2)}d8`;
}
export const SPIRITUAL_WEAPON = 'Spiritual Weapon';
/** It moves up to 20 feet before each later attack, and hits a creature within 5 feet of it. */
export const SPIRITUAL_WEAPON_MOVE_FT = 20;

/** Saving throws where Half and Three-Quarters Cover don't help (Sacred Flame). */
export const IGNORES_COVER = ['sacred-flame'];

/** Thunderwave: a creature that fails its save is pushed this many feet away from the caster. */
export const PUSHES_FT: Record<string, number> = { thunderwave: 10 };

/** Spells that only work on some creatures (by creature type, as in the stat block). */
export const ONLY_ON: Record<string, { type: RegExp; text: string }> = {
  'hold-person': { type: /humanoid/i, text: 'Hold Person only works on Humanoids.' },
};

/**
 * How a spell's condition runs its course, beyond its duration. Sleep: Incapacitated until the
 * end of the creature's next turn, then a new save; failing it means Unconscious for the rest
 * of the spell. Taking damage wakes it.
 */
export const LASTING: Record<string, { repeatSave?: boolean; then?: string; endsOnDamage?: boolean }> = {
  sleep: { repeatSave: true, then: 'unconscious', endsOnDamage: true },
  'hold-person': { repeatSave: true },
};

/** Spells whose area keeps hurting enemies who end their turn in it (and spares the caster's side). */
export const PULSING = ['spirit-guardians'];

/** Spells that teleport the caster, and how far (Misty Step: 30 feet). */
export const TELEPORTS: Record<string, number> = { 'misty-step': 30 };

/** What a failed or successful save means, for spells where it isn't damage (Counterspell). */
export const SAVE_MEANS: Record<string, { failed: string; saved: string }> = {
  counterspell: { failed: 'its spell fails (and a slot it used isn’t spent)', saved: 'its spell goes ahead' },
};

/** Revivify works on a creature that died within the last minute (10 rounds). */
export const REVIVIFY_ROUNDS = 10;

/** Whether two creatures are on the same side: the players' (and what they control), or the DM's. */
export function sameSide(a: Pick<Token, 'kind' | 'ownerId'>, b: Pick<Token, 'kind' | 'ownerId'>) {
  const party = (x: Pick<Token, 'kind' | 'ownerId'>) => x.kind === 'player' || !!x.ownerId;
  return party(a) ? party(b) : !party(b) && b.kind === a.kind;
}

/**
 * How long a spell lasts, in rounds (1 minute = 10): from its duration ("up to 1 hour"), and
 * for Hunter's Mark and Hex the longer durations of higher slots. null: until dispelled, or instant.
 */
export function spellRounds(spell: { index?: string; duration: string; level?: number }, slotLevel = 0): number | null {
  if (spell.index === 'hunters-mark' && slotLevel >= 5) return 24 * 60 * ROUNDS_PER_MINUTE;
  if (spell.index === 'hunters-mark' && slotLevel >= 3) return 8 * 60 * ROUNDS_PER_MINUTE;
  if (spell.index === 'hex' && slotLevel >= 5) return 24 * 60 * ROUNDS_PER_MINUTE;
  if (spell.index === 'hex' && slotLevel >= 3) return 8 * 60 * ROUNDS_PER_MINUTE;
  if (spell.index === 'hex' && slotLevel >= 2) return 4 * 60 * ROUNDS_PER_MINUTE;
  if (/instantaneous/i.test(spell.duration)) return null;
  return durationRounds(spell.duration);
}

/** "This ends Bless. Cast anyway?": the question before a new concentration spell replaces the old one. */
export function concentrationQuestion(current: string | undefined, next: string): string | null {
  if (!current) return null;
  return current === next ? `You're already concentrating on ${current}: casting it again starts it over. Cast anyway?` : `This ends ${current}. Cast anyway?`;
}

/** "8 rounds", "10 minutes", "1 hour": how long something has left, in plain words. */
export function roundsText(rounds: number): string {
  if (rounds < ROUNDS_PER_MINUTE) return `${rounds} round${rounds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(rounds / ROUNDS_PER_MINUTE);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

/** The spells working on a creature, each once (the same spell from two casters doesn't add up). */
export function spellsOn(t: Token, all: Token[]): { spell: string; by: string; rounds?: number }[] {
  const out = new Map<string, { spell: string; by: string; rounds?: number }>();
  const nameOf = (id: string) => all.find((x) => x.id === id)?.name ?? '';
  for (const b of t.buffs ?? []) {
    if (b.mark) continue;
    const caster = all.find((x) => x.id === b.by);
    const rounds = b.rounds ?? caster?.concentration?.rounds;
    if (!out.has(b.spell)) out.set(b.spell, { spell: b.spell, by: b.by === t.id ? '' : nameOf(b.by), ...(rounds ? { rounds } : {}) });
  }
  // Hunter's Mark and Hex sit on the caster but are about the creature marked.
  for (const o of all) {
    for (const b of o.buffs ?? []) {
      if (b.mark?.targetId !== t.id || out.has(b.spell)) continue;
      const rounds = o.concentration?.rounds;
      out.set(b.spell, { spell: b.spell, by: o.name, ...(rounds ? { rounds } : {}) });
    }
  }
  return [...out.values()];
}

/**
 * Time passing (rounds in a fight, or minutes and hours outside one) runs down what has a
 * duration: concentration, spells and potions working on creatures, timed conditions and
 * lasting areas. Changes the tokens; returns the areas still there, the creatures whose
 * concentration ran out (the caller ends it, with all that hangs on it) and what ended.
 */
export function ageEffects(tokens: Token[], areas: Area[], rounds: number): { areas: Area[]; concentrationEnds: string[]; ended: { text: string; tokenId: string | null }[] } {
  const ended: { text: string; tokenId: string | null }[] = [];
  const concentrationEnds: string[] = [];
  for (const t of tokens) {
    if (t.concentration?.rounds !== undefined) {
      t.concentration.rounds -= rounds;
      if (t.concentration.rounds <= 0) {
        concentrationEnds.push(t.id);
        ended.push({ text: `${t.name}'s ${t.concentration.spell} ends`, tokenId: t.id });
      }
    }
    // Guiding Bolt's glow lasts a round at most.
    if (t.buffs?.some((b) => b.exposed)) {
      t.buffs = t.buffs.filter((b) => !b.exposed);
      if (!t.buffs.length) delete t.buffs;
    }
    if (t.deadFor !== undefined) t.deadFor += rounds;
    if (t.buffs?.some((b) => b.rounds !== undefined)) {
      for (const b of t.buffs) if (b.rounds !== undefined && b.rounds - rounds <= 0) ended.push({ text: `${b.spell} on ${t.name} ends`, tokenId: t.id });
      t.buffs = t.buffs.map((b) => (b.rounds !== undefined ? { ...b, rounds: b.rounds - rounds } : b)).filter((b) => b.rounds === undefined || b.rounds > 0);
      if (!t.buffs.length) delete t.buffs;
    }
    if (t.timed?.some((e) => e.rounds !== undefined)) {
      const gone = t.timed.filter((e) => e.rounds !== undefined && e.rounds - rounds <= 0);
      t.timed = t.timed.map((e) => (e.rounds !== undefined ? { ...e, rounds: e.rounds - rounds } : e)).filter((e) => e.rounds === undefined || e.rounds > 0);
      for (const e of gone) {
        t.conditions = (t.conditions ?? []).filter((c) => c !== e.condition);
        ended.push({ text: `${t.name} is no longer ${e.condition}`, tokenId: t.id });
      }
      if (!t.timed.length) delete t.timed;
    }
  }
  const kept = areas.filter((a) => a.rounds === undefined || a.rounds - rounds > 0).map((a) => (a.rounds !== undefined ? { ...a, rounds: a.rounds - rounds } : a));
  for (const a of areas) if (a.rounds !== undefined && a.rounds - rounds <= 0) ended.push({ text: `${a.label} ends`, tokenId: a.tokenId });
  return { areas: kept, concentrationEnds, ended };
}

/** Rounds in some minutes of game time. */
export const minutesToRounds = (minutes: number) => Math.round(minutes * ROUNDS_PER_MINUTE);

const signedPart = (n: number) => (n < 0 ? ` − ${-n}` : ` + ${n}`);

/**
 * The numbers behind a d20 roll, for the result card: "d20 14 + 5 + Bless 3 = 22 vs AC 15".
 * With advantage or disadvantage both dice show ("d20 14 (14, 3)"). `extras`: "Bless +3".
 */
export function rollLine(o: { d20: number; both?: [number, number]; bonus: number; extras?: string[]; total: number; against: string }): string {
  const dice = `d20 ${o.d20}${o.both ? ` (${o.both[0]}, ${o.both[1]})` : ''}`;
  const extras = (o.extras ?? []).map((e) => {
    const m = e.match(/^(.*?)\s*([+-−])\s*(\d+)$/);
    return m ? `${m[2] === '+' ? ' +' : ' −'} ${m[1]} ${m[3]}` : '';
  });
  return `${dice}${o.bonus ? signedPart(o.bonus) : ''}${extras.join('')} = ${o.total} vs ${o.against}`;
}

/** Damage dice as a sum: "4 + 2 + 3 = 9" (the bonus last). */
export function damageLine(rolls: number[], bonus: number, total: number): string {
  if (!rolls.length) return '';
  if (rolls.length === 1 && !bonus) return `${total}`;
  return `${rolls.join(' + ')}${bonus ? signedPart(bonus) : ''} = ${total}`;
}
