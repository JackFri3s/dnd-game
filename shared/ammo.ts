// Ammunition (2024 rules): a bow, crossbow, sling, blowgun or firearm uses up one piece for
// every attack roll, and can't be fired without. After a fight, a minute's search finds half
// of what was used in it (rounded down); the rest is lost.
import type { CharacterItem, RulesItem } from './rules.ts';

/** One kind of ammunition: the rules item, and how it reads in a sentence. */
export interface AmmoKind {
  index: string;
  name: string;
  one: string;
  many: string;
}

const KINDS: { fires: RegExp; kind: AmmoKind }[] = [
  // (a crossbow is not a bow, a blowgun not a gun: those come first)
  { fires: /crossbow/i, kind: { index: 'bolts', name: 'Bolts', one: 'bolt', many: 'bolts' } },
  { fires: /bow/i, kind: { index: 'arrows', name: 'Arrows', one: 'arrow', many: 'arrows' } },
  { fires: /blowgun/i, kind: { index: 'needles', name: 'Needles', one: 'needle', many: 'needles' } },
  { fires: /sling/i, kind: { index: 'bullets-sling', name: 'Bullets, Sling', one: 'sling bullet', many: 'sling bullets' } },
  { fires: /musket|pistol|rifle|gun/i, kind: { index: 'bullets-firearm', name: 'Bullets, Firearm', one: 'firearm bullet', many: 'firearm bullets' } },
];

/**
 * What a weapon fires (null: nothing to count). The table's own weapons are told by their name
 * ("Elven Bow"); one whose name doesn't say what it fires isn't counted.
 */
export function ammoFor(weapon: RulesItem | undefined): AmmoKind | null {
  if (!weapon?.weapon?.ranged || !weapon.weapon.properties.includes('Ammunition')) return null;
  return KINDS.find((k) => k.fires.test(weapon.name))?.kind ?? null;
}

/** Pieces of this ammunition: the rules item, or something typed in by hand as "Arrows". */
const isAmmo = (i: CharacterItem, kind: AmmoKind) => i.index === kind.index || (!i.index && [kind.one, kind.many].includes(i.name.trim().toLowerCase()));

/** How many pieces a character carries. */
export const ammoLeft = (items: CharacterItem[], kind: AmmoKind) => items.reduce((a, i) => a + (isAmmo(i, kind) ? i.qty : 0), 0);

/** The items with one piece less (the same list when there's none). */
export function withoutOne(items: CharacterItem[], kind: AmmoKind): CharacterItem[] {
  const at = items.findIndex((i) => isAmmo(i, kind) && i.qty > 0);
  return at < 0 ? items : items.map((i, k) => (k === at ? { ...i, qty: i.qty - 1 } : i)).filter((i) => i.qty > 0);
}

/** "1 arrow", "19 arrows". */
export const ammoText = (n: number, kind: AmmoKind) => `${n} ${n === 1 ? kind.one : kind.many}`;

/** Why a weapon can't be fired, and what to do about it. */
export const noAmmoText = (kind: AmmoKind) => `You have no ${kind.many} left. Buy some in a shop, or ask the DM.`;

/** What a character can pick up after a fight: half of each kind used in it, rounded down. */
export function toPickUp(used: Record<string, number> | undefined): { kind: AmmoKind; qty: number }[] {
  return KINDS.map(({ kind }) => ({ kind, qty: Math.floor((used?.[kind.index] ?? 0) / 2) })).filter((x) => x.qty > 0);
}
