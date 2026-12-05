import type { Ability, CharacterItem, RulesItem } from './rules.ts';

// Magic items from the SRD 5.2.1 (CC-BY-4.0): potions, spell scrolls and the most common
// permanent items, with what they do worked out for the sheet and the server.
// Weapons, armour and shields can also be +1, +2 or +3 (set on the item in the sheet).

export type Rarity = 'common' | 'uncommon' | 'rare' | 'very rare' | 'legendary';

export interface PotionEffect {
  /** Hit points it restores (dice text, e.g. "2d4+2"). */
  heal?: string;
  /** Temporary hit points. */
  temp?: number;
  /** A spell's effect it gives (see SPELL_EFFECTS), e.g. Bless for a Potion of Heroism. */
  spell?: string;
  /** A condition it gives, e.g. invisible. */
  condition?: string;
  /** How long its effect lasts, in rounds (10 = 1 minute, 600 = 1 hour). */
  rounds?: number;
  /** Damage resistance it gives (Potion of Resistance: the type is picked when it's drunk). */
  resist?: boolean;
}

export interface MagicInfo {
  rarity: Rarity;
  /** It works only while you're attuned to it (at most three items). */
  attune?: boolean;
  /** It works only while worn (rings, cloaks, boots...). */
  worn?: boolean;
  potion?: PotionEffect;
  /** Spell scrolls: the level of the spell on it (0 = cantrip). */
  scrollLevel?: number;
  /** What it adds while it works. */
  bonus?: {
    ac?: number;
    /** Only without armour and shield (Bracers of Defense). */
    acUnarmored?: boolean;
    saves?: number;
    checks?: number;
    /** Sets an ability score to at least this (Gauntlets of Ogre Power: STR 19). */
    score?: Partial<Record<Ability, number>>;
    speedFt?: number;
    /** Speed becomes at least this. */
    minSpeedFt?: number;
  };
  /** Charges it has (Wand of Magic Missiles: 7), shown as a tracker. */
  charges?: number;
  text: string;
}

type MagicItem = RulesItem & { magic: MagicInfo };

const potion = (index: string, name: string, rarity: Rarity, cost: string, effect: PotionEffect, text: string): MagicItem => ({
  index, name, kind: 'gear', cost, weight: 0.5, magic: { rarity, potion: effect, text },
});
const worn = (index: string, name: string, rarity: Rarity, bonus: MagicInfo['bonus'], text: string, attune = true, weight?: number): MagicItem => ({
  index, name, kind: 'other', ...(weight ? { weight } : {}), magic: { rarity, attune, worn: true, bonus, text },
});

const MAGIC_ITEMS: MagicItem[] = [
  // ---- potions (2024: drinking one, or giving it to someone within 5 ft, is a Bonus Action) ----
  potion('potion-of-healing', 'Potion of Healing', 'common', '50 gp', { heal: '2d4+2' }, 'You regain 2d4 + 2 Hit Points when you drink this potion.'),
  potion('potion-of-greater-healing', 'Potion of Greater Healing', 'uncommon', '150 gp', { heal: '4d4+4' }, 'You regain 4d4 + 4 Hit Points when you drink this potion.'),
  potion('potion-of-superior-healing', 'Potion of Superior Healing', 'rare', '500 gp', { heal: '8d4+8' }, 'You regain 8d4 + 8 Hit Points when you drink this potion.'),
  potion('potion-of-supreme-healing', 'Potion of Supreme Healing', 'very rare', '5,000 gp', { heal: '10d4+20' }, 'You regain 10d4 + 20 Hit Points when you drink this potion.'),
  potion('potion-of-heroism', 'Potion of Heroism', 'rare', '', { temp: 10, spell: 'bless', rounds: 600 }, 'For 1 hour after drinking it, you have 10 Temporary Hit Points and are under the effect of the Bless spell (no Concentration required).'),
  potion('potion-of-invisibility', 'Potion of Invisibility', 'very rare', '', { condition: 'invisible', rounds: 600 }, 'You have the Invisible condition for 1 hour. The effect ends early if you make an attack roll, deal damage, or cast a spell.'),
  potion('potion-of-speed', 'Potion of Speed', 'very rare', '', { spell: 'haste', rounds: 10 }, 'You gain the effect of the Haste spell for 1 minute (no Concentration required).'),
  potion('potion-of-resistance', 'Potion of Resistance', 'uncommon', '', { resist: true, rounds: 600 }, 'You have Resistance to one type of damage (chosen when it was made) for 1 hour.'),
  potion('potion-of-climbing', 'Potion of Climbing', 'common', '', { rounds: 600 }, 'For 1 hour you have a Climb Speed equal to your Speed, and Advantage on Strength (Athletics) checks to climb.'),
  potion('potion-of-water-breathing', 'Potion of Water Breathing', 'uncommon', '', { rounds: 600 }, 'You can breathe underwater for 24 hours after drinking this potion.'),
  potion('potion-of-fire-breath', 'Potion of Fire Breath', 'uncommon', '', { rounds: 600 }, 'For 1 hour, you can take a Bonus Action to exhale fire at a target within 30 feet: it makes a DC 13 Dexterity save, taking 4d6 Fire damage on a failure or half on a success. Three times, then the effect ends.'),
  potion('potion-of-hill-giant-strength', 'Potion of Giant Strength (Hill)', 'uncommon', '', { rounds: 600 }, 'Your Strength score becomes 21 for 1 hour (no effect if it is already higher).'),
  potion('potion-of-flying', 'Potion of Flying', 'very rare', '', { rounds: 600 }, 'You gain a Fly Speed equal to your Speed and can hover, for 1 hour.'),

  // ---- worn items ----
  worn('ring-of-protection', 'Ring of Protection', 'rare', { ac: 1, saves: 1 }, 'You gain a +1 bonus to Armor Class and saving throws while wearing this ring.'),
  worn('cloak-of-protection', 'Cloak of Protection', 'uncommon', { ac: 1, saves: 1 }, 'You gain a +1 bonus to Armor Class and saving throws while you wear this cloak.', true, 1),
  worn('bracers-of-defense', 'Bracers of Defense', 'rare', { ac: 2, acUnarmored: true }, 'While wearing these bracers, you gain a +2 bonus to Armor Class if you are wearing no armor and using no Shield.', true, 1),
  worn('gauntlets-of-ogre-power', 'Gauntlets of Ogre Power', 'uncommon', { score: { str: 19 } }, 'Your Strength is 19 while you wear these gauntlets (no effect if it is already 19 or higher).', true, 2),
  worn('headband-of-intellect', 'Headband of Intellect', 'uncommon', { score: { int: 19 } }, 'Your Intelligence is 19 while you wear this headband (no effect if it is already 19 or higher).'),
  worn('amulet-of-health', 'Amulet of Health', 'rare', { score: { con: 19 } }, 'Your Constitution is 19 while you wear this amulet (no effect if it is already 19 or higher).', true, 1),
  worn('belt-of-hill-giant-strength', 'Belt of Giant Strength (Hill)', 'rare', { score: { str: 21 } }, 'Your Strength is 21 while you wear this belt (no effect if it is already higher).', true, 1),
  worn('stone-of-good-luck', 'Stone of Good Luck (Luckstone)', 'uncommon', { checks: 1, saves: 1 }, 'While this polished agate is on your person, you gain a +1 bonus to ability checks and saving throws.', true),
  worn('boots-of-striding-and-springing', 'Boots of Striding and Springing', 'uncommon', { minSpeedFt: 30 }, 'While you wear these boots, your Speed becomes 30 feet unless it is higher, and it isn’t reduced by encumbrance or heavy armor. You can also jump three times the normal distance.', true, 1),
  worn('boots-of-elvenkind', 'Boots of Elvenkind', 'uncommon', {}, 'While you wear these boots, your steps make no sound, and you have Advantage on Dexterity (Stealth) checks.', false, 1),
  worn('cloak-of-elvenkind', 'Cloak of Elvenkind', 'uncommon', {}, 'While you wear this cloak with its hood up, Wisdom (Perception) checks made to perceive you have Disadvantage, and you have Advantage on Dexterity (Stealth) checks.', true, 1),

  // ---- other ----
  { index: 'bag-of-holding', name: 'Bag of Holding', kind: 'other', weight: 5, cost: '', magic: { rarity: 'uncommon', text: 'This bag’s interior is much larger than its outside: it can hold up to 500 pounds, and it always weighs 5 pounds however full it is.' } },
  { index: 'wand-of-magic-missiles', name: 'Wand of Magic Missiles', kind: 'other', weight: 1, magic: { rarity: 'uncommon', charges: 7, text: 'This wand has 7 charges. While holding it, you can expend 1 or more charges to cast Magic Missile (level 1, plus 1 level per extra charge). It regains 1d6 + 1 charges daily at dawn.' } },
  { index: 'immovable-rod', name: 'Immovable Rod', kind: 'other', weight: 2, magic: { rarity: 'uncommon', text: 'A Utilize action on its button fixes the rod in place; it holds up to 8,000 pounds.' } },
  { index: 'driftglobe', name: 'Driftglobe', kind: 'other', weight: 1, magic: { rarity: 'uncommon', text: 'This glass sphere can cast Light or Daylight (once per day), and float beside you.' } },
];

/** Spell scrolls by level (the SRD lists them as gear; this says what's on them). */
const SCROLL_LEVEL: Record<string, number> = {
  'spell-scroll-cantrip': 0,
  'spell-scroll-level-1': 1,
  'spell-scroll-level-2': 2,
  'spell-scroll-level-3': 3,
  'spell-scroll-level-4': 4,
  'spell-scroll-level-5': 5,
  'spell-scroll-level-6': 6,
  'spell-scroll-level-7': 7,
  'spell-scroll-level-8': 8,
  'spell-scroll-level-9': 9,
};

/** A spell scroll's own save DC and attack bonus, by spell level. */
export function scrollNumbers(level: number) {
  return level <= 2 ? { dc: 13, attack: 5 } : level <= 4 ? { dc: 15, attack: 7 } : level <= 6 ? { dc: 17, attack: 9 } : level <= 8 ? { dc: 18, attack: 10 } : { dc: 19, attack: 11 };
}

const SCROLL_COST = ['30 gp', '50 gp', '200 gp', '300 gp', '2,000 gp', '3,000 gp', '20,000 gp', '30,000 gp', '200,000 gp', '250,000 gp'];

/** The rules' items with magic added: magic items, scrolls up to level 9, and what potions do. */
export function withMagic(items: RulesItem[]): RulesItem[] {
  const magic = new Map(MAGIC_ITEMS.map((m) => [m.index, m]));
  const out = items.map((i) => magic.get(i.index) ?? i);
  for (const m of MAGIC_ITEMS) if (!items.some((i) => i.index === m.index)) out.push(m);
  for (const [index, level] of Object.entries(SCROLL_LEVEL)) {
    const text = `A spell scroll with a ${level ? `level ${level} spell` : 'cantrip'} on it. Reading it casts the spell (save DC ${scrollNumbers(level).dc}, +${scrollNumbers(level).attack} to hit) without a spell slot; then the scroll crumbles. If the spell isn’t on your class’s list, you can’t use it.`;
    const item: RulesItem = { index, name: level ? `Spell Scroll, Level ${level}` : 'Spell Scroll, Cantrip', kind: 'gear', cost: SCROLL_COST[level], magic: { rarity: level <= 1 ? 'common' : level <= 3 ? 'uncommon' : level <= 5 ? 'rare' : level <= 8 ? 'very rare' : 'legendary', scrollLevel: level, text } };
    const at = out.findIndex((i) => i.index === index);
    if (at >= 0) out[at] = { ...out[at], magic: item.magic };
    else out.push(item);
  }
  return out;
}

/** A magic item's rules by index (the server uses this: it has no rules data). */
export function magicOf(index: string | null | undefined): MagicInfo | undefined {
  if (!index) return undefined;
  const level = SCROLL_LEVEL[index];
  if (level !== undefined) return { rarity: 'common', scrollLevel: level, text: '' };
  return MAGIC_ITEMS.find((m) => m.index === index)?.magic;
}

/**
 * The spell named in a scroll's name as someone might type it: "Scroll of Fire Bolt",
 * "Spell Scroll (Cure Wounds)", "Spell scroll: Bless", "Fireball scroll". Null if it
 * doesn't look like a scroll.
 */
export function scrollSpellName(name: string): string | null {
  const s = name.trim().replace(/\s+/g, ' ');
  const m =
    /^(?:spell )?scroll of (.+)$/i.exec(s) ??
    /^spell scroll ?[(:,\-–—] ?(.+?)\)?$/i.exec(s) ??
    /^(.+?) (?:spell )?scroll$/i.exec(s);
  if (!m) return null;
  // "Spell Scroll (Level 1: Cure Wounds)": the level is worked out from the spell.
  return m[1].replace(/^(?:level \d|cantrip)\s*[:,\-–—]?\s*/i, '').replace(/^the /i, '').trim() || null;
}

/**
 * A scroll typed in by hand (loot, rewards, a sheet) as a proper spell scroll, so it can be
 * read like one bought or found: the spell is matched by name, the level comes from it.
 * Anything else comes back unchanged.
 */
export function asSpellScroll(item: CharacterItem, spells: { index: string; name: string; level: number }[]): CharacterItem {
  if (item.spell || (item.index && SCROLL_LEVEL[item.index] === undefined)) return item;
  const wanted = scrollSpellName(item.name)?.toLowerCase();
  const spell = wanted ? spells.find((x) => x.name.toLowerCase() === wanted) : undefined;
  if (!spell) return item;
  return { ...item, index: spell.level ? `spell-scroll-level-${spell.level}` : 'spell-scroll-cantrip', spell: spell.index };
}

export const MAX_ATTUNED = 3;

/** Whether an item in a character's pack is working right now. */
export function itemActive(magic: MagicInfo | undefined, item: { equipped?: boolean; attuned?: boolean }) {
  if (!magic?.bonus) return false;
  if (magic.attune) return !!item.attuned;
  return magic.worn ? !!item.equipped : true;
}

// ---------------------------------------------------------------------------
// Carrying capacity (2024: Strength × 15 lb, doubled for Large, halved for Tiny)
// ---------------------------------------------------------------------------

export type EncumbranceRule = 'off' | 'capacity' | 'variant';

/** Speed change and notes from what a creature carries, under the table's encumbrance rule. */
export function encumbrance(rule: EncumbranceRule | undefined, carried: number, str: number, size = 'Medium') {
  const factor = size === 'Tiny' ? 0.5 : size === 'Large' ? 2 : size === 'Huge' ? 4 : size === 'Gargantuan' ? 8 : 1;
  if (!rule || rule === 'off') return { speed: null as number | null, minus: 0, note: '', heavy: false };
  if (rule === 'capacity') {
    const cap = 15 * str * factor;
    if (carried > 2 * cap) return { speed: 0, minus: 0, note: 'carrying too much to move', heavy: true };
    if (carried > cap) return { speed: 5, minus: 0, note: 'over carrying capacity: Speed 5 ft', heavy: true };
    return { speed: null, minus: 0, note: '', heavy: false };
  }
  // The variant from older rules: −10 ft over 5 × STR, −20 ft and disadvantage over 10 × STR.
  if (carried > 10 * str * factor) return { speed: null, minus: 20, note: 'heavily encumbered: −20 ft, disadvantage on attacks and STR/DEX/CON saves', heavy: true };
  if (carried > 5 * str * factor) return { speed: null, minus: 10, note: 'encumbered: −10 ft', heavy: false };
  return { speed: null, minus: 0, note: '', heavy: false };
}

/**
 * A Speed after what the creature carries, under the table's encumbrance rule (the server
 * counts movement the same way, so the screens show what is really left).
 */
export function speedWithLoad(speed: number, rule: EncumbranceRule | undefined, load: { carried: number; str: number; size?: string } | undefined): { speed: number; note: string } {
  if (!load) return { speed, note: '' };
  const e = encumbrance(rule, load.carried, load.str, load.size);
  const less = Math.max(0, speed - e.minus);
  return { speed: e.speed === null ? less : Math.min(less, e.speed), note: e.note };
}
