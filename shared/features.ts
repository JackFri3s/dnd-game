// Class and species features that give spells or change numbers (2024 rules, SRD 5.2.1).
// Plain tables and small functions: derive() in shared/rules.ts uses them for the sheet,
// the server uses them in fights (Disciple of Life, Improved Critical).

/** Who has which classes at which levels (see classLevels in shared/rules.ts). */
type Levels = { classIndex: string; subclassIndex: string | null; level: number }[];

/**
 * Subclass spells: always prepared from the class level shown, and they don't count
 * against the number of spells you prepare.
 */
export const SUBCLASS_SPELLS: Record<string, { name: string; spells: Record<number, string[]> }> = {
  'life-domain': {
    name: 'Life Domain',
    spells: {
      3: ['aid', 'bless', 'cure-wounds', 'lesser-restoration'],
      5: ['mass-healing-word', 'revivify'],
      7: ['aura-of-life', 'death-ward'],
      9: ['greater-restoration', 'mass-cure-wounds'],
    },
  },
  'oath-of-devotion': {
    name: 'Oath of Devotion',
    spells: {
      3: ['protection-from-evil-and-good', 'shield-of-faith'],
      5: ['aid', 'zone-of-truth'],
      9: ['beacon-of-hope', 'dispel-magic'],
      13: ['freedom-of-movement', 'guardian-of-faith'],
      17: ['commune', 'flame-strike'],
    },
  },
  'fiend-patron': {
    name: 'Fiend Patron',
    spells: {
      3: ['burning-hands', 'command', 'scorching-ray', 'suggestion'],
      5: ['fireball', 'stinking-cloud'],
      7: ['fire-shield', 'wall-of-fire'],
      9: ['geas', 'insect-plague'],
    },
  },
  'draconic-sorcery': {
    name: 'Draconic Sorcery',
    spells: {
      3: ['alter-self', 'chromatic-orb', 'command', 'dragons-breath'],
      5: ['fear', 'fly'],
      7: ['arcane-eye', 'charm-monster'],
      9: ['legend-lore', 'summon-dragon'],
    },
  },
};

/** Spells a class feature keeps prepared: Druidic, Favored Enemy, Paladin's Smite. */
export const CLASS_SPELLS: { classIndex: string; level: number; spell: string; source: string }[] = [
  { classIndex: 'druid', level: 1, spell: 'speak-with-animals', source: 'Druidic' },
  { classIndex: 'ranger', level: 1, spell: 'hunters-mark', source: 'Favored Enemy' },
  { classIndex: 'paladin', level: 2, spell: 'divine-smite', source: "Paladin's Smite" },
];

/** Always-prepared spells from the character's classes and subclasses, at their levels. */
export function featureSpells(levels: Levels): { index: string; source: string; classIndex: string }[] {
  const out: { index: string; source: string; classIndex: string }[] = [];
  for (const x of levels) {
    for (const f of CLASS_SPELLS) if (f.classIndex === x.classIndex && x.level >= f.level) out.push({ index: f.spell, source: f.source, classIndex: x.classIndex });
    const sub = x.subclassIndex ? SUBCLASS_SPELLS[x.subclassIndex] : undefined;
    if (!sub) continue;
    for (const [at, spells] of Object.entries(sub.spells)) {
      if (x.level >= Number(at)) for (const s of spells) out.push({ index: s, source: sub.name, classIndex: x.classIndex });
    }
  }
  return out;
}

/**
 * Cantrips and spells species traits give that aren't written as "lineage-spell-…" in the
 * rules data: High Elf (Prestidigitation, or the Wizard cantrip chosen instead), Wood Elf
 * (Druidcraft), Forest Gnome (Speak with Animals), Rock Gnome (Prestidigitation) and the
 * Tiefling's Otherworldly Presence (Thaumaturgy).
 */
export function speciesTraitSpells(traitIds: string[], highElfCantrip?: string): string[] {
  const out: string[] = [];
  if (traitIds.includes('high-elf-cantrip-versatility')) out.push(highElfCantrip || 'prestidigitation');
  if (traitIds.includes('wood-elf-speed-increase')) out.push('druidcraft');
  if (traitIds.includes('gnomish-lineage-forest-gnome')) out.push('speak-with-animals');
  if (traitIds.includes('gnomish-lineage-rock-gnome')) out.push('prestidigitation');
  if (traitIds.includes('otherworldly-presence')) out.push('thaumaturgy');
  return out;
}

/** The level a class reaches in this character (0: none). */
export const levelIn = (levels: Levels, classIndex: string) => levels.find((x) => x.classIndex === classIndex)?.level ?? 0;

/** A subclass the character has at (at least) a class level. */
export const hasSubclass = (levels: Levels, subclassIndex: string, from: number) => levels.some((x) => x.subclassIndex === subclassIndex && x.level >= from);

/** The lowest d20 roll that is a critical hit with weapons: 19 for a Champion (Improved Critical). */
export function critRange(levels: Levels): number {
  return hasSubclass(levels, 'champion', 3) ? 19 : 20;
}

/**
 * Disciple of Life (Life Domain, Cleric 3): a spell cast with a spell slot that restores hit
 * points heals 2 + the slot's level more. 0 when it doesn't apply.
 */
export function discipleOfLife(levels: Levels, slotLevel: number): number {
  return slotLevel >= 1 && hasSubclass(levels, 'life-domain', 3) ? 2 + slotLevel : 0;
}

/** Spells in a wizard's spellbook: six level 1 spells at level 1, and two more each level. */
export function spellbookSize(wizardLevel: number): number {
  return wizardLevel >= 1 ? 6 + 2 * (wizardLevel - 1) : 0;
}

/** Highest spell level a class level has slots for (from its table row). */
export function maxSpellLevel(slots: number[] | undefined): number {
  return (slots ?? []).reduce((m, n, i) => (n > 0 ? i + 1 : m), 0);
}

/** Extra cantrips from Divine Order (Thaumaturge) and Primal Order (Magician). */
export function orderCantrips(choices: { divineOrder?: string; primalOrder?: string }, levels: Levels): number {
  return (choices.divineOrder === 'thaumaturge' && levelIn(levels, 'cleric') ? 1 : 0) + (choices.primalOrder === 'magician' && levelIn(levels, 'druid') ? 1 : 0);
}

/** What Divine Order and Primal Order options do, for the choice on screen. */
export const ORDERS = {
  divineOrder: [
    { index: 'protector', name: 'Protector', description: 'Trained for battle: proficiency with Martial weapons and training with Heavy armor.' },
    { index: 'thaumaturge', name: 'Thaumaturge', description: 'One extra Cleric cantrip, and your Wisdom modifier (at least +1) added to Intelligence (Arcana or Religion) checks.' },
  ],
  primalOrder: [
    { index: 'magician', name: 'Magician', description: 'One extra Druid cantrip, and your Wisdom modifier (at least +1) added to Intelligence (Arcana or Nature) checks.' },
    { index: 'warden', name: 'Warden', description: 'Trained for battle: proficiency with Martial weapons and training with Medium armor.' },
  ],
} as const;
