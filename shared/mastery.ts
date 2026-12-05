// Weapon Mastery (2024 rules, SRD 5.2.1): Barbarians, Fighters, Paladins, Rangers and Rogues
// choose kinds of weapons whose mastery property they can use. The properties themselves
// are worked out on the server when an attack is made (worker/room/handlers/attacks.ts).
// Pure data and functions, so the screens, the server and the tests agree.

import type { Ability, RulesItem } from './rules.ts';

export type Mastery = 'cleave' | 'graze' | 'nick' | 'push' | 'sap' | 'slow' | 'topple' | 'vex';

/** Each weapon's mastery property, from the weapon table of the free rules. */
export const WEAPON_MASTERY: Record<string, Mastery> = {
  // Simple melee
  club: 'slow',
  dagger: 'nick',
  greatclub: 'push',
  handaxe: 'vex',
  javelin: 'slow',
  'light-hammer': 'nick',
  mace: 'sap',
  quarterstaff: 'topple',
  sickle: 'nick',
  spear: 'sap',
  // Simple ranged
  dart: 'vex',
  'light-crossbow': 'slow',
  shortbow: 'vex',
  sling: 'slow',
  // Martial melee
  battleaxe: 'topple',
  flail: 'sap',
  glaive: 'graze',
  greataxe: 'cleave',
  greatsword: 'graze',
  halberd: 'cleave',
  lance: 'topple',
  longsword: 'sap',
  maul: 'topple',
  morningstar: 'sap',
  pike: 'push',
  rapier: 'vex',
  scimitar: 'nick',
  shortsword: 'vex',
  trident: 'topple',
  warhammer: 'push',
  'war-pick': 'sap',
  whip: 'slow',
  // Martial ranged
  blowgun: 'vex',
  'hand-crossbow': 'vex',
  'heavy-crossbow': 'push',
  longbow: 'slow',
  musket: 'slow',
  pistol: 'vex',
};

/** The name of each property and what it does, in plain words. */
export const MASTERY_TEXT: Record<Mastery, { name: string; text: string }> = {
  cleave: { name: 'Cleave', text: 'On a hit, attack a second creature within 5 ft of the first (once per turn; no ability bonus to its damage).' },
  graze: { name: 'Graze', text: 'On a miss, the target still takes damage equal to your ability modifier.' },
  nick: { name: 'Nick', text: 'The extra attack of a Light weapon is part of your Attack action instead of a Bonus Action (once per turn).' },
  push: { name: 'Push', text: 'On a hit, push the target (Large or smaller) up to 10 ft away from you.' },
  sap: { name: 'Sap', text: 'On a hit, the target has disadvantage on its next attack roll before your next turn.' },
  slow: { name: 'Slow', text: 'On a hit that deals damage, the target’s speed drops by 10 ft until your next turn.' },
  topple: { name: 'Topple', text: 'On a hit, the target makes a Constitution save or falls prone.' },
  vex: { name: 'Vex', text: 'On a hit that deals damage, you have advantage on your next attack against that target before the end of your next turn.' },
};

/** How many kinds of weapons a class level lets you master (the class tables). */
export function masteryCountFor(classIndex: string, level: number): number {
  if (level < 1) return 0;
  switch (classIndex) {
    case 'barbarian':
      return level >= 10 ? 4 : level >= 4 ? 3 : 2;
    case 'fighter':
      return level >= 16 ? 6 : level >= 10 ? 5 : level >= 4 ? 4 : 3;
    case 'paladin':
    case 'ranger':
    case 'rogue':
      return 2;
    default:
      return 0;
  }
}

/** Weapon kinds a character can master: the best of its classes (they don't add up). */
export function masteryCount(levels: { classIndex: string; level: number }[]): number {
  return Math.max(0, ...levels.map((x) => masteryCountFor(x.classIndex, x.level)));
}

/**
 * Weapons whose mastery can be chosen: ones you're proficient with. Barbarians only get
 * melee weapons, unless another class of theirs allows any weapon.
 */
export function masteryOptions(levels: { classIndex: string; level: number }[], items: RulesItem[], proficient: (r: RulesItem) => boolean): string[] {
  const any = levels.some((x) => x.classIndex !== 'barbarian' && masteryCountFor(x.classIndex, x.level) > 0);
  const melee = levels.some((x) => x.classIndex === 'barbarian');
  if (!any && !melee) return [];
  return items
    .filter((r) => r.weapon && WEAPON_MASTERY[r.index] && !r.magic && proficient(r) && (any || !r.weapon.ranged))
    .map((r) => r.index);
}

/** The mastered weapon kinds that count (extra ones from a lower level are ignored). */
export function masteredWeapons(chosen: string[] | undefined, levels: { classIndex: string; level: number }[]): string[] {
  return (chosen ?? []).filter((w) => WEAPON_MASTERY[w]).slice(0, masteryCount(levels));
}

/**
 * The ability an attack with this weapon uses: Dexterity for ranged weapons, the better of
 * Strength and Dexterity for Finesse weapons, otherwise Strength.
 */
export function weaponAbility(r: RulesItem, mods: Record<Ability, number>): Ability {
  if (r.weapon?.ranged) return 'dex';
  if (r.weapon?.properties.includes('Finesse') && mods.dex > mods.str) return 'dex';
  return 'str';
}
