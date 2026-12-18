import type { CharacterItem } from './rules.ts';
import type { Feature, Place } from './places.ts';
import type { Rng } from './random.ts';

// Treasure: what's in chests, barrels, desks and on fallen foes, and money.
// Money is kept as gold pieces with decimals (1 sp = 0.1 gp, 1 cp = 0.01 gp).

/** "12 gp 5 sp 3 cp" for 12.53 gold pieces. */
export function coinsText(gp: number): string {
  const cp = Math.round(gp * 100);
  if (cp <= 0) return '0 gp';
  const g = Math.floor(cp / 100);
  const s = Math.floor((cp % 100) / 10);
  const c = cp % 10;
  return [g ? `${g.toLocaleString('en')} gp` : '', s ? `${s} sp` : '', c ? `${c} cp` : ''].filter(Boolean).join(' ');
}

/** A price from the rules ("1,500 gp", "5 sp", "2 cp") in gold pieces; 0 if there is none. */
export function priceGp(cost: string | undefined): number {
  const m = (cost ?? '').replace(/,/g, '').match(/([\d.]+)\s*(pp|gp|ep|sp|cp)/i);
  if (!m) return 0;
  const n = Number(m[1]);
  return n * ({ pp: 10, gp: 1, ep: 0.5, sp: 0.1, cp: 0.01 } as Record<string, number>)[m[2].toLowerCase()];
}

/** Money to the cent (copper piece). */
export const roundGp = (gp: number) => Math.round(gp * 100) / 100;

// ---------------------------------------------------------------------------
// What can be searched
// ---------------------------------------------------------------------------

/** Furniture that can hold something, and what it's called. */
const CONTAINERS: Record<string, string> = {
  chest: 'chest',
  barrel: 'barrel',
  crate: 'crate',
  sack: 'sack',
  desk: 'desk',
  shelf: 'shelves',
  bones: 'pile of bones',
  rack: 'rack',
  workbench: 'workbench',
  counter: 'counter',
  cupboard: 'cupboard',
  heap: 'heap of crates and sacks',
  stores: 'stack of stores',
  keg: 'keg',
  body: 'fallen body',
  skeleton: 'skeleton',
  sarcophagus: 'sarcophagus',
  niche: 'burial niche',
  treasure: 'pile of coins',
  hoard: 'treasure hoard',
  cart: 'mine cart',
  nest: 'nest',
  bedroll: 'bedroll',
};

export interface Container {
  key: string;
  kind: string;
  name: string;
  x: number;
  y: number;
  /** Half its size (to tell how close someone is). */
  r: number;
}

/** A piece of furniture's key: the same every time the map is loaded. */
const containerKey = (f: { kind: string; x: number; y: number }) => `${f.kind}@${f.x.toFixed(1)},${f.y.toFixed(1)}`;

/** Every searchable thing in a place. */
export function containersOf(place: Pick<Place, 'features'>): Container[] {
  const out: Container[] = [];
  for (const f of place.features as Feature[]) {
    if (f.t !== 'furniture' || !CONTAINERS[f.kind]) continue;
    out.push({ key: containerKey(f), kind: f.kind, name: CONTAINERS[f.kind], x: f.x, y: f.y, r: Math.max(f.w, f.h) / 2 });
  }
  return out;
}

/** Close enough to search it: within 5 ft of its edge. */
export const canReach = (c: Container, p: { x: number; y: number }) => Math.hypot(c.x - p.x, c.y - p.y) <= c.r + 1.2;

/** The searchable thing nearest a point (within `within` units), e.g. where the DM tapped. */
export function containerNear(place: Pick<Place, 'features'>, p: { x: number; y: number }, within = 1.5): Container | null {
  let best: Container | null = null;
  let bestD = Infinity;
  for (const c of containersOf(place)) {
    const d = Math.hypot(c.x - p.x, c.y - p.y) - c.r;
    if (d < within && d < bestD) [best, bestD] = [c, d];
  }
  return best;
}

/** What a container holds once decided (by the DM, or rolled when it's first searched). */
export interface Loot {
  gold: number;
  items: CharacterItem[];
  /** Found only with a good search (Investigation 15+): a false bottom, a loose board. */
  hidden?: { gold: number; items: CharacterItem[] };
  /** Who searched it, and when (it's empty afterwards). */
  searchedBy?: string;
  /** The DM filled it in (it isn't rolled). */
  set?: boolean;
}

// ---------------------------------------------------------------------------
// Treasure tables (made for this app, in the spirit of the rules' tables)
// ---------------------------------------------------------------------------

const GEMS: [number, string[]][] = [
  [10, ['Azurite', 'Blue quartz', 'Hematite', 'Lapis lazuli', 'Malachite', 'Moss agate', 'Obsidian', 'Tiger eye', 'Turquoise']],
  [50, ['Bloodstone', 'Carnelian', 'Chalcedony', 'Citrine', 'Jasper', 'Moonstone', 'Onyx', 'Zircon']],
  [100, ['Amber', 'Amethyst', 'Coral', 'Garnet', 'Jade', 'Pearl', 'Spinel', 'Tourmaline']],
  [500, ['Alexandrite', 'Aquamarine', 'Black pearl', 'Peridot', 'Topaz']],
  [1000, ['Black opal', 'Blue sapphire', 'Emerald', 'Fire opal', 'Star ruby', 'Yellow sapphire']],
];
const ART: [number, string[]][] = [
  [25, ['Silver ewer', 'Carved bone statuette', 'Small gold bracelet', 'Embroidered silk handkerchief', 'Copper chalice with silver filigree']],
  [250, ['Gold ring set with bloodstones', 'Carved ivory statuette', 'Silver necklace with a gemstone pendant', 'Bronze crown', 'Silk robe with gold embroidery']],
  [750, ['Silver chalice set with moonstones', 'Carved harp of exotic wood', 'Gold idol', 'Gold dragon comb set with red garnets']],
  [2500, ['Fine gold chain set with a fire opal', 'Old masterpiece painting', 'Embroidered silk and velvet mantle']],
];

/** Everyday things found lying about: [rules index, name, how many]. */
const SUPPLIES: [string, string, number][] = [
  ['torch', 'Torch', 3], ['rations', 'Rations', 2], ['rope', 'Rope', 1], ['candle', 'Candle', 4], ['oil', 'Oil', 2],
  ['tinderbox', 'Tinderbox', 1], ['waterskin', 'Waterskin', 1], ['blanket', 'Blanket', 1], ['crowbar', 'Crowbar', 1],
  ['chain', 'Chain', 1], ['spikes-iron', 'Spikes, Iron', 10], ['sack', 'Sack', 2], ['flask', 'Flask', 2], ['jug', 'Jug', 1],
  ['bucket', 'Bucket', 1], ['shovel', 'Shovel', 1], ['pot-iron', 'Pot, Iron', 1], ['hunting-trap', 'Hunting Trap', 1],
];
const WEAPONS: [string, string, number][] = [
  ['dagger', 'Dagger', 1], ['handaxe', 'Handaxe', 1], ['shortsword', 'Shortsword', 1], ['spear', 'Spear', 1],
  ['light-crossbow', 'Light Crossbow', 1], ['arrows', 'Arrows', 20], ['bolts', 'Bolts', 20], ['mace', 'Mace', 1], ['longsword', 'Longsword', 1],
];
const PAPERS: [string, string, number][] = [
  ['parchment', 'Parchment', 3], ['paper', 'Paper', 5], ['ink', 'Ink', 1], ['ink-pen', 'Ink Pen', 1], ['book', 'Book', 1],
  ['map', 'Map', 1], ['candle', 'Candle', 2], ['case-map-or-scroll', 'Case, Map or Scroll', 1], ['magnifying-glass', 'Magnifying Glass', 1],
];
const TOOLS: [string, string, number][] = [
  ['carpenters-tools', "Carpenter's Tools", 1], ['smiths-tools', "Smith's Tools", 1], ['thieves-tools', "Thieves' Tools", 1],
  ['healers-kit', "Healer's Kit", 1], ['herbalism-kit', 'Herbalism Kit', 1], ['tinkers-tools', "Tinker's Tools", 1],
];

const SCROLL_SPELLS: string[][] = [
  ['fire-bolt', 'light', 'guidance', 'mage-hand', 'sacred-flame', 'ray-of-frost'],
  ['cure-wounds', 'magic-missile', 'shield', 'sleep', 'burning-hands', 'healing-word', 'detect-magic', 'thunderwave', 'bless'],
  ['misty-step', 'invisibility', 'scorching-ray', 'hold-person', 'lesser-restoration', 'spiritual-weapon'],
  ['fireball', 'counterspell', 'revivify', 'lightning-bolt', 'fly', 'dispel-magic', 'haste'],
];
const SCROLL_NAMES = ['Spell Scroll, Cantrip', 'Spell Scroll, Level 1', 'Spell Scroll, Level 2', 'Spell Scroll, Level 3'];

/** Magic items by how rare they are (indexes from shared/magic.ts). */
const MAGIC: Record<'common' | 'uncommon' | 'rare', [string, string][]> = {
  common: [['potion-of-healing', 'Potion of Healing'], ['potion-of-climbing', 'Potion of Climbing']],
  uncommon: [
    ['potion-of-greater-healing', 'Potion of Greater Healing'], ['potion-of-resistance', 'Potion of Resistance'], ['potion-of-water-breathing', 'Potion of Water Breathing'],
    ['potion-of-fire-breath', 'Potion of Fire Breath'], ['potion-of-hill-giant-strength', 'Potion of Giant Strength (Hill)'], ['cloak-of-protection', 'Cloak of Protection'],
    ['bag-of-holding', 'Bag of Holding'], ['wand-of-magic-missiles', 'Wand of Magic Missiles'], ['stone-of-good-luck', 'Stone of Good Luck (Luckstone)'],
    ['boots-of-elvenkind', 'Boots of Elvenkind'], ['gauntlets-of-ogre-power', 'Gauntlets of Ogre Power'], ['driftglobe', 'Driftglobe'], ['immovable-rod', 'Immovable Rod'],
  ],
  rare: [
    ['potion-of-superior-healing', 'Potion of Superior Healing'], ['potion-of-heroism', 'Potion of Heroism'], ['ring-of-protection', 'Ring of Protection'],
    ['bracers-of-defense', 'Bracers of Defense'], ['amulet-of-health', 'Amulet of Health'], ['belt-of-hill-giant-strength', 'Belt of Giant Strength (Hill)'],
  ],
};

const tierOf = (level: number) => (level >= 17 ? 3 : level >= 11 ? 2 : level >= 5 ? 1 : 0);
const dice = (rng: Rng, n: number, sides: number) => Array.from({ length: n }, () => rng.int(1, sides)).reduce((a, b) => a + b, 0);

function valuable(rng: Rng, tier: number): CharacterItem {
  const table = rng.chance(0.6) ? GEMS : ART;
  const band = Math.min(table.length - 1, Math.max(0, tier + rng.int(-1, table === GEMS ? 1 : 0)));
  const [value, names] = table[band];
  const name = rng.pick(names);
  return { index: null, name: `${name} (${value.toLocaleString('en')} gp)`, qty: 1, value };
}

function magicItem(rng: Rng, tier: number): CharacterItem {
  // Scrolls are the most common find; then potions and the odd permanent item.
  if (rng.chance(0.35)) {
    const level = Math.min(3, Math.max(0, tier + rng.int(0, 2) - (tier ? 1 : 0)));
    return { index: level ? `spell-scroll-level-${level}` : 'spell-scroll-cantrip', name: SCROLL_NAMES[level], qty: 1, spell: rng.pick(SCROLL_SPELLS[level]) };
  }
  const rarity = tier === 0 ? (rng.chance(0.8) ? 'common' : 'uncommon') : tier === 1 ? (rng.chance(0.7) ? 'uncommon' : rng.chance(0.5) ? 'rare' : 'common') : rng.chance(0.6) ? 'rare' : 'uncommon';
  const [index, name] = rng.pick(MAGIC[rarity]);
  return { index, name, qty: 1 };
}

const supply = (rng: Rng, from: [string, string, number][]): CharacterItem => {
  const [index, name, qty] = rng.pick(from);
  return { index, name, qty: Math.max(1, Math.round(qty * rng.range(0.5, 1.5))) };
};

/** Coins for a level: tier 1 a handful of gold, tier 4 hundreds of platinum (as gold). */
function coins(rng: Rng, tier: number, size: 'few' | 'some' | 'hoard') {
  const base = [[2, 6, 1], [3, 6, 10], [4, 6, 50], [5, 6, 250]][tier];
  const mult = size === 'few' ? 0.2 : size === 'hoard' ? 3 : 1;
  // Small amounts come partly in silver and copper.
  const gp = dice(rng, base[0], base[1]) * base[2] * mult;
  return roundGp(gp < 10 ? gp + rng.int(0, 9) / 10 + rng.int(0, 9) / 100 : Math.round(gp));
}

/** What a container holds, rolled for the party's level. */
export function rollLoot(rng: Rng, kind: string, level: number): Loot {
  const tier = tierOf(level);
  const items: CharacterItem[] = [];
  let gold = 0;
  const hidden: CharacterItem[] = [];
  let hiddenGold = 0;
  switch (kind) {
    case 'chest':
      gold = coins(rng, tier, 'some');
      if (rng.chance(0.5)) items.push(valuable(rng, tier));
      if (rng.chance(0.35)) items.push(supply(rng, rng.chance(0.5) ? SUPPLIES : WEAPONS));
      if (rng.chance([0.15, 0.25, 0.35, 0.45][tier])) items.push(magicItem(rng, tier));
      if (rng.chance(0.3)) hidden.push(valuable(rng, tier));
      break;
    case 'desk':
    case 'shelf':
      if (rng.chance(0.5)) gold = coins(rng, tier, 'few');
      items.push(supply(rng, PAPERS));
      if (rng.chance(0.15)) items.push(magicItem(rng, tier));
      if (rng.chance(0.25)) hiddenGold = coins(rng, tier, 'few');
      break;
    case 'hoard':
      gold = coins(rng, tier, 'hoard');
      for (let k = rng.int(1, 3); k > 0; k--) items.push(valuable(rng, tier));
      if (rng.chance([0.5, 0.6, 0.7, 0.8][tier])) items.push(magicItem(rng, tier));
      break;
    case 'treasure':
      gold = coins(rng, tier, 'some');
      if (rng.chance(0.3)) items.push(valuable(rng, tier));
      break;
    case 'sarcophagus':
    case 'niche':
      if (rng.chance(0.5)) items.push(valuable(rng, tier));
      if (rng.chance(0.3)) gold = coins(rng, tier, 'few');
      if (rng.chance([0.1, 0.15, 0.2, 0.25][tier])) items.push(magicItem(rng, tier));
      break;
    case 'body':
    case 'skeleton':
    case 'nest':
    case 'bones':
      if (rng.chance(0.6)) gold = coins(rng, tier, 'few');
      if (rng.chance(0.4)) items.push(supply(rng, WEAPONS));
      if (rng.chance(0.2)) items.push(valuable(rng, tier));
      if (rng.chance(0.1)) items.push(magicItem(rng, tier));
      break;
    case 'rack':
      if (rng.chance(0.7)) items.push(supply(rng, WEAPONS));
      break;
    case 'workbench':
    case 'counter':
      if (rng.chance(0.5)) items.push(supply(rng, TOOLS));
      if (rng.chance(0.3)) gold = coins(rng, tier, 'few');
      break;
    default:
      // Barrels, crates and sacks: supplies, now and then a few coins.
      if (rng.chance(0.65)) items.push(supply(rng, SUPPLIES));
      if (rng.chance(0.2)) gold = coins(rng, tier, 'few');
      if (rng.chance(0.08)) hidden.push(valuable(rng, Math.max(0, tier - 1)));
  }
  return { gold, items, ...(hidden.length || hiddenGold ? { hidden: { gold: hiddenGold, items: hidden } } : {}) };
}

/** What a fallen creature carries, by challenge rating (beasts and the like carry nothing). */
export function rollCarried(rng: Rng, cr: number, type: string | undefined): Loot {
  if (type && /beast|plant|ooze|elemental|construct|swarm/i.test(type)) return { gold: 0, items: [] };
  const tier = cr >= 17 ? 3 : cr >= 11 ? 2 : cr >= 5 ? 1 : 0;
  const items: CharacterItem[] = [];
  const gold = coins(rng, tier, cr < 1 ? 'few' : 'some');
  if (rng.chance(0.15 + tier * 0.1)) items.push(valuable(rng, tier));
  if (rng.chance(0.05 + tier * 0.08)) items.push(magicItem(rng, tier));
  return { gold, items };
}

/** A short list of what was found: "12 gp, Garnet (100 gp), 3 Torches". */
export function lootText(loot: Pick<Loot, 'gold' | 'items'>): string {
  const parts = [loot.gold > 0 ? coinsText(loot.gold) : '', ...loot.items.map((i) => (i.qty > 1 ? `${i.qty} × ${i.name}` : i.name))].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nothing';
}

/** Adds items to a list, stacking the same plain items. */
/**
 * Puts items in a list, stacking the same ones. `newFirst`: what came in goes to the top
 * (new loot in the party's bag, where people look), in the order given.
 */
export function addItems(list: CharacterItem[], add: CharacterItem[], newFirst = false) {
  let top = 0;
  for (const it of add) {
    const same = list.find((x) => x.index === it.index && x.name === it.name && !x.equipped && !x.attuned && !x.plus && !x.spell && !it.spell && !x.chargesUsed);
    if (same) same.qty += it.qty;
    const entry = same ?? { ...it };
    if (!newFirst) {
      if (!same) list.push(entry);
      continue;
    }
    if (same) list.splice(list.indexOf(same), 1);
    list.splice(Math.min(top++, list.length), 0, entry);
  }
}
