import { ABILITIES, type Ability } from './rules.ts';

// Ability checks the table rolls often: which ability each skill uses, and how to read a
// monster's skill list ("Stealth +6").

export const SKILLS: Record<string, Ability> = {
  acrobatics: 'dex',
  'animal-handling': 'wis',
  arcana: 'int',
  athletics: 'str',
  deception: 'cha',
  history: 'int',
  insight: 'wis',
  intimidation: 'cha',
  investigation: 'int',
  medicine: 'wis',
  nature: 'int',
  perception: 'wis',
  performance: 'cha',
  persuasion: 'cha',
  religion: 'int',
  'sleight-of-hand': 'dex',
  stealth: 'dex',
  survival: 'wis',
};

export const skillName = (s: string) =>
  s
    .split('-')
    .map((w) => (w === 'of' ? w : w[0].toUpperCase() + w.slice(1)))
    .join(' ');

export const ABILITY_NAMES: Record<Ability, string> = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };

/** Everything the DM can ask someone to roll: a skill ("stealth"), a save ("save-dex"), a bare ability ("str") or "attack". */
export const isCheck = (key: unknown): key is string =>
  typeof key === 'string' && (Object.hasOwn(SKILLS, key) || key === 'attack' || (ABILITIES as string[]).includes(key.replace(/^save-/, '')));

/** What such a roll is called: "Stealth", "Dexterity save", "Strength", "An attack". */
export function checkLabel(key: string): string {
  if (key === 'attack') return 'An attack';
  if (key in SKILLS) return skillName(key);
  return key.startsWith('save-') ? `${ABILITY_NAMES[key.slice(5) as Ability]} save` : ABILITY_NAMES[key as Ability];
}

/** "Stealth +6" -> { stealth: 6 } */
export function monsterSkills(list: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of list) {
    const m = s.match(/^([A-Za-z' ]+?)\s*([+-−]\s*\d+)$/);
    if (!m) continue;
    const key = m[1].trim().toLowerCase().replace(/\s+/g, '-');
    if (key in SKILLS) out[key] = Number(m[2].replace('−', '-').replace(/\s/g, ''));
  }
  return out;
}

/** What a door is made of, by the kind of place it's in. */
export function doorStrength(kind: string | undefined) {
  return kind === 'dungeon' || kind === 'cave'
    ? { name: 'iron-bound door', ac: 19, hp: 27, forceDc: 20, pickDc: 15 }
    : { name: 'wooden door', ac: 15, hp: 18, forceDc: 15, pickDc: 15 };
}
