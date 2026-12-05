import type { CharacterItem, RulesItem } from './rules.ts';
import { inBuilding, type BuildingType, type Place } from './places.ts';
import type { Point } from './geometry.ts';
import { priceGp, roundGp } from './treasure.ts';

// Shops in villages: what each kind sells, at what price, and haggling.

export type ShopKind = 'smith' | 'general' | 'apothecary' | 'temple' | 'inn' | 'food' | 'tailor';

export const SHOP_LABEL: Record<ShopKind, string> = {
  smith: 'Smithy: weapons and armour',
  general: 'General store',
  apothecary: 'Apothecary: potions and remedies',
  temple: 'Temple: holy water and healing',
  inn: 'Inn: food, drink and lodging',
  food: 'Food',
  tailor: 'Clothes',
};

/** What kind of shop a building is, from its type and name (null: it isn't one). */
export function shopKindOf(type: BuildingType, name: string): ShopKind | null {
  if (type === 'smithy') return 'smith';
  if (type === 'inn') return 'inn';
  if (type === 'temple') return 'temple';
  if (type !== 'shop') return null;
  if (/apothecar|herbal|alchem/i.test(name)) return 'apothecary';
  if (/bake|butcher|food|grocer/i.test(name)) return 'food';
  if (/tailor|cobbler|cloth/i.test(name)) return 'tailor';
  return 'general';
}

export interface Shop {
  /** The building's id in its place. */
  key: string;
  kind: ShopKind;
  name: string;
}

/** The shop someone standing at `p` is in. */
export function shopAt(place: Pick<Place, 'features' | 'entrances' | 'name'>, p: Point): Shop | null {
  for (const f of place.features) {
    if (f.t !== 'building' || !f.id || f.ruined || !inBuilding(f, p)) continue;
    const entrance = place.entrances.find((e) => e.bid === f.id && e.kind === 'building');
    const name = entrance?.name ?? f.label ?? place.name;
    const kind = shopKindOf(f.type, name);
    if (kind) return { key: f.id, kind, name };
  }
  return null;
}

/** What a shop sells (by rules index); a number limits how many it has. */
const STOCK: Record<ShopKind, (string | [string, number, number?])[]> = {
  smith: [
    'club', 'dagger', 'greatclub', 'handaxe', 'javelin', 'light-hammer', 'mace', 'quarterstaff', 'sickle', 'spear', 'dart', 'light-crossbow', 'shortbow', 'sling',
    'battleaxe', 'flail', 'glaive', 'greataxe', 'greatsword', 'halberd', 'lance', 'longsword', 'maul', 'morningstar', 'pike', 'rapier', 'scimitar', 'shortsword',
    'trident', 'warhammer', 'war-pick', 'whip', 'blowgun', 'hand-crossbow', 'heavy-crossbow', 'longbow',
    'padded-armor', 'leather-armor', 'studded-leather-armor', 'hide-armor', 'chain-shirt', 'scale-mail', 'breastplate', 'half-plate-armor', 'ring-mail', 'chain-mail', 'splint-armor', 'plate-armor', 'shield',
    'arrows', 'bolts', 'bullets-sling', 'needles', 'chain', 'crowbar', 'spikes-iron', 'manacles', 'lock', 'pot-iron', 'hunting-trap', 'caltrops', 'ball-bearings', 'grappling-hook', 'smiths-tools',
  ],
  general: [
    'backpack', 'bedroll', 'blanket', 'candle', 'torch', 'tinderbox', 'rope', 'rations', 'waterskin', 'oil', 'lamp', 'lantern-hooded', 'lantern-bullseye', 'chain', 'crowbar', 'grappling-hook',
    'hammer', 'piton', 'spikes-iron', 'tent', 'pole', 'ladder', 'shovel', 'bucket', 'basket', 'sack', 'pouch', 'quiver', 'case-crossbow-bolt', 'case-map-or-scroll', 'flask', 'jug', 'bottle-glass',
    'bell', 'signal-whistle', 'string', 'mirror', 'paper', 'parchment', 'ink', 'ink-pen', 'book', 'map', 'chest', 'barrel', 'climbers-kit', 'healers-kit', 'hunting-trap', 'net', 'lock', 'manacles',
    'arrows', 'bolts', 'bullets-sling', 'component-pouch', 'clothes-travelers', 'dice', 'playing-cards',
    'burglars-pack', 'diplomat-pack', 'dungeoneer-pack', 'entertainers-pack', 'explorers-pack', 'priests-pack', 'scholars-pack',
    'carpenters-tools', 'cartographer-tools', 'cooks-utensils', 'leatherworkers-tools', 'masons-tools', 'thieves-tools', 'tinkers-tools', 'woodcarvers-tools', 'flute', 'drum', 'lute',
  ],
  apothecary: [['potion-of-healing', 4], ['potion-of-greater-healing', 2, 5], ['potion-of-climbing', 1], 'antitoxin', 'healers-kit', 'herbalism-kit', 'acid', 'alchemists-fire', 'perfume', 'oil', 'vial', 'flask', 'bottle-glass', 'alchemists-supplies', 'candle'],
  temple: [['potion-of-healing', 2], 'holy-water', 'healers-kit', 'amulet', 'emblem', 'reliquary', 'candle', 'robe', 'book', 'priests-pack', 'calligraphers-supplies'],
  inn: ['rations', 'waterskin', 'torch', 'candle', 'oil', 'lamp', 'bedroll', 'blanket', 'jug', 'flask', 'dice', 'playing-cards'],
  food: ['rations', 'jug', 'flask', 'sack', 'basket', 'waterskin', 'cooks-utensils'],
  tailor: ['clothes-fine', 'clothes-travelers', 'costume', 'robe', 'blanket', 'bedroll', 'pouch', 'backpack', 'sack', 'string', 'weavers-tools', 'cobblers-tools', 'leatherworkers-tools'],
};

export interface StockLine {
  index: string;
  name: string;
  /** Price in gold pieces, before haggling. */
  price: number;
  /** How many are left (null: plenty). */
  left: number | null;
  /** How many pieces come for the price (20 arrows); 1 for most things. */
  bundle: number;
}

/** A shop's goods: those in the rules with a price, for a party of this level. */
export function stockFor(kind: ShopKind, items: RulesItem[], level: number, sold: Record<string, number> = {}): StockLine[] {
  const out: StockLine[] = [];
  for (const entry of STOCK[kind]) {
    const [index, limit, minLevel] = typeof entry === 'string' ? [entry, null, 0] : [entry[0], entry[1], entry[2] ?? 0];
    if (level < (minLevel ?? 0)) continue;
    const item = items.find((i) => i.index === index);
    const price = priceGp(item?.cost);
    if (!item || !price) continue;
    out.push({ index, name: item.name, price, left: limit === null ? null : Math.max(0, limit - (sold[index] ?? 0)), bundle: item.bundle ?? 1 });
  }
  return out;
}

/** A price after a deal (−0.1 = 10% off). */
export const withDeal = (price: number, deal = 0) => roundGp(Math.max(0.01, price * (1 + deal)));

/** How many pieces are bought or sold together: 20 arrows, 10 iron spikes; 1 for most things. */
export function bundleOf(item: Pick<CharacterItem, 'index'>, items: RulesItem[]): number {
  return (item.index ? items.find((i) => i.index === item.index)?.bundle : undefined) ?? 1;
}

/**
 * What you get for buying `qty` of a rules item: bundles come as single pieces (1 × Arrows
 * is 20 arrows), and a pack comes unpacked, so its contents can be used and weighed.
 */
export function boughtItems(item: RulesItem, qty: number): CharacterItem[] {
  if (item.kind === 'pack' && item.contents?.length) return item.contents.map((c) => ({ index: c.index, name: c.name, qty: c.qty * qty }));
  return [{ index: item.index, name: item.name, qty: qty * (item.bundle ?? 1) }];
}

/**
 * What a shop pays for an item (for a whole bundle, see bundleOf): half its price; gems and
 * art objects their full value. A pack's name on a sheet is worth nothing: its contents are
 * listed (and sold) separately.
 */
export function sellPrice(item: CharacterItem, items: RulesItem[], deal = 0): number {
  if (item.value) return roundGp(item.value);
  const rules = item.index ? items.find((i) => i.index === item.index) : undefined;
  if (rules?.kind === 'pack') return 0;
  const base = priceGp(rules?.cost);
  // A good deal when buying also means a slightly better price when selling.
  return base ? roundGp((base / 2) * (1 - deal / 2)) : 0;
}

/** How a haggle went, from a Persuasion total: a discount (negative) or a mark-up. */
export function haggleResult(total: number): { deal: number; text: string } {
  if (total >= 20) return { deal: -0.2, text: '20% off everything' };
  if (total >= 15) return { deal: -0.1, text: '10% off everything' };
  if (total >= 10) return { deal: 0, text: 'no change: prices stay as they are' };
  return { deal: 0.1, text: 'annoyed: 10% more on everything' };
}

/** Shops are open by day; the inn and the temple are always open. */
export const isOpen = (kind: ShopKind, time: 'day' | 'night') => time === 'day' || kind === 'inn' || kind === 'temple';
