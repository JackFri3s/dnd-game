import type { Ability } from './rules.ts';

// Spells that change rolls and numbers while they last: Bless adds a d4 to attacks and saves,
// Shield of Faith +2 AC, Hunter's Mark extra damage on one creature… The server applies them
// to every roll; they end with the caster's concentration.

export interface Buff {
  spell: string; // the spell's name
  by: string; // the caster's token id
  /** Added to attack rolls / saving throws (dice, e.g. "1d4" or "-1d4"). */
  attack?: string;
  save?: string;
  /** Added to AC. */
  ac?: number;
  /** Speed: extra feet, or doubled/halved. */
  speed?: number;
  speedTimes?: number;
  /** The caster's hits on this creature (by id) deal extra damage. */
  mark?: { targetId: string; dice: string; type: string };
  /** Resistance to a damage type (Potion of Resistance). */
  resist?: string;
  /** Rounds left (potions: no concentration, it just runs out). */
  rounds?: number;
  /**
   * Guiding Bolt: the next attack roll against it has Advantage, until the end of the caster's
   * next turn (the caster's turn ends still to come).
   */
  exposed?: number;
}

export interface SpellEffect {
  name: string;
  /** How many creatures (plus `perSlot` for each slot level above the spell's). */
  targets: number;
  perSlot?: number;
  rangeFt: number;
  /** Enemies get a save to avoid it. */
  save?: Ability;
  buff: Omit<Buff, 'spell' | 'by' | 'mark'>;
  /** Marks a creature: the caster's own hits on it deal extra damage. */
  mark?: { dice: string; type: string };
  /** The help text on the card. */
  text: string;
}

export const SPELL_EFFECTS: Record<string, SpellEffect> = {
  bless: { name: "Bless", targets: 3, perSlot: 1, rangeFt: 30, buff: { attack: '1d4', save: '1d4' }, text: '+1d4 to attack rolls and saving throws' },
  bane: { name: "Bane", targets: 3, perSlot: 1, rangeFt: 30, save: 'cha', buff: { attack: '-1d4', save: '-1d4' }, text: '−1d4 to attack rolls and saving throws (CHA save)' },
  'shield-of-faith': { name: "Shield of Faith", targets: 1, rangeFt: 60, buff: { ac: 2 }, text: '+2 AC' },
  haste: { name: "Haste", targets: 1, rangeFt: 30, buff: { ac: 2, speedTimes: 2 }, text: '+2 AC, double speed' },
  slow: { name: "Slow", targets: 6, rangeFt: 120, save: 'wis', buff: { ac: -2, speedTimes: 0.5 }, text: '−2 AC, half speed (WIS save)' },
  longstrider: { name: "Longstrider", targets: 1, perSlot: 1, rangeFt: 5, buff: { speed: 10 }, text: '+10 ft speed' },
  'hunters-mark': { name: "Hunter's Mark", targets: 1, rangeFt: 90, buff: {}, mark: { dice: '1d6', type: 'force' }, text: 'your hits on it deal +1d6 force' },
  hex: { name: "Hex", targets: 1, rangeFt: 90, buff: {}, mark: { dice: '1d6', type: 'necrotic' }, text: 'your hits on it deal +1d6 necrotic' },
};

/** Rolls "1d4" / "-1d4" (with a random source); returns the total. */
export function rollBuffDice(dice: string, rand: (sides: number) => number): number {
  const m = dice.match(/^(-)?(\d+)d(\d+)$/);
  if (!m) return 0;
  let sum = 0;
  for (let i = 0; i < Number(m[2]); i++) sum += rand(Number(m[3]));
  return m[1] ? -sum : sum;
}

/** Spells that bring someone back from death's door, or from death. */
export interface Revival {
  name: string;
  /** Spare the Dying: a creature at 0 HP becomes Stable. Otherwise the dead come back. */
  stabilize?: boolean;
  /** Hit points they come back with. */
  hp?: 'one' | 'max';
  rangeFt: number;
  /** The costly component the spell uses up. */
  cost?: string;
  text: string;
}

export const REVIVALS: Record<string, Revival> = {
  'spare-the-dying': { name: 'Spare the Dying', stabilize: true, rangeFt: 15, text: 'a creature at 0 HP becomes Stable' },
  revivify: { name: 'Revivify', hp: 'one', rangeFt: 5, cost: 'a diamond worth 300+ GP', text: 'someone who died within the last minute returns with 1 HP' },
  'raise-dead': { name: 'Raise Dead', hp: 'one', rangeFt: 5, cost: 'a diamond worth 500+ GP', text: 'someone dead for no more than 10 days returns with 1 HP (−4 to D20 Tests, less after each Long Rest)' },
  resurrection: { name: 'Resurrection', hp: 'max', rangeFt: 5, cost: 'a diamond worth 1,000+ GP', text: 'someone dead for no more than a century returns with all their HP' },
  'true-resurrection': { name: 'True Resurrection', hp: 'max', rangeFt: 5, cost: 'diamonds worth 25,000+ GP', text: 'someone dead for no more than 200 years returns with all their HP, in a new body if needed' },
};

/** Spells that bring creatures to fight for the caster (they use stat blocks from the rules). */
export interface Summoning {
  name: string;
  /** The creatures to choose from (monster indexes). */
  options: string[];
  /** How many with a slot of `slot`. */
  count: (slot: number) => number;
  rangeFt: number;
  /** Only one at a time (a new casting replaces it). */
  single?: boolean;
  text: string;
}

export const SUMMONINGS: Record<string, Summoning> = {
  'find-familiar': {
    name: 'Find Familiar', options: ['bat', 'cat', 'crab', 'frog', 'hawk', 'lizard', 'owl', 'rat', 'raven', 'spider', 'venomous-snake', 'weasel'],
    count: () => 1, rangeFt: 10, single: true, text: 'a spirit in animal form that obeys you; it can’t attack, but can Help',
  },
  'find-steed': {
    name: 'Find Steed', options: ['warhorse', 'riding-horse', 'pony', 'camel', 'mastiff'],
    count: () => 1, rangeFt: 30, single: true, text: 'a loyal steed that fights beside you',
  },
  'animate-dead': {
    name: 'Animate Dead', options: ['skeleton', 'zombie'],
    count: (slot) => 1 + 2 * Math.max(0, slot - 3), rangeFt: 10, text: 'undead servants that obey your commands (control lasts 24 hours)',
  },
  'giant-insect': {
    name: 'Giant Insect', options: ['giant-centipede', 'giant-spider', 'giant-wasp'],
    count: () => 1, rangeFt: 60, text: 'a giant insect that obeys you while you concentrate',
  },
};
