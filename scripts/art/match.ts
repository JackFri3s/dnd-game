// Links the game's things to pictures in the packs and writes scripts/art/mapping.json:
// names and paths only, never pictures. Run after the indexer:
//
//   node --experimental-strip-types scripts/art/match.ts
//
// Map things (trees, furniture…) follow hand-written rules below. Creatures are matched by name
// (a token named like the monster wins), with a short list of hand-picked looks for the people
// and monsters whose pack names differ. Everything is sorted before choosing, so the same packs
// always give the same mapping.

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FURNITURE_KINDS, MAP_THINGS, NPC_GROUPS, furnitureKey, monsterKey, npcKey, playerKey } from '../../shared/art.ts';
import type { PackFile } from './pack.ts';

/** What the builder needs for one thing. */
export interface MappedThing {
  /** Pack files to use, as "<pack>:<path>", most suitable first. */
  files: string[];
  /** How the builder fits them: map objects are cut to what's drawn; tokens keep their space. */
  as: 'object' | 'token';
  /** Map objects: the usual width ÷ depth in the game (the builder keeps the closest pictures). */
  aspect?: number;
  /** How many pictures to keep in the end. */
  keep?: number;
  /** Quarter turns clockwise, so the side that stands against a wall faces up (as in the game). */
  turn?: number;
}

export interface Mapping {
  version: 1;
  things: Record<string, MappedThing>;
}

export const MAPPING_FILE = resolve(import.meta.dirname, 'mapping.json');

const ref = (f: PackFile) => `${f.pack}:${f.path}`;
const byName = (a: PackFile, b: PackFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/**
 * `n` files spread evenly over a sorted list, so variants differ (other woods, colours, poses)
 * instead of being the first few near-identical files. Always the same for the same list.
 */
export function spread<T>(list: T[], n: number): T[] {
  if (list.length <= n) return list.slice();
  return Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]);
}

// ---------------------------------------------------------------------------
// Map things
// ---------------------------------------------------------------------------

interface MapRule {
  /** Folder (category) the files must be in. */
  cat: RegExp;
  /** File name pattern. */
  name: RegExp;
  not?: RegExp;
  /** Candidates handed to the builder (it keeps `keep` with the best shape). */
  take: number;
  keep: number;
  aspect: number;
  turn?: number;
}

const CS = '^!Core_Settlements/';
const c = (path: string) => new RegExp(CS + path + '$');

/** How each map thing finds its pictures. `aspect`: width ÷ depth as the game usually places it. */
export const MAP_RULES: Record<string, MapRule> = {
  tree: { cat: /^Woodlands\/!Wilderness\/Flora\/Trees$/, name: /^Tree_Green_[A-D]\d_[5-8]x[5-8]$/, take: 8, keep: 6, aspect: 1 },
  'tree-small': { cat: /^Woodlands\/!Wilderness\/Flora\/Trees$/, name: /^Tree_Green_[CD][6-8]_3x3$/, take: 6, keep: 4, aspect: 1 },
  rock: { cat: /^(Woodlands|Mountain)\/!Wilderness\/Decor\/Rocks\/Boulders$/, name: /^Boulder_Stone_(Mossy|Earthy)_[A-Z]\d+_(2x2|3x3)$/, take: 12, keep: 6, aspect: 1 },
  well: { cat: c('Structures/Water_Structures/Wells'), name: /^Well_Stone_\w+_[A-D]\d?_2x2$/, take: 6, keep: 3, aspect: 1 },
  column: { cat: c('Structures/Building/Pillars/Stone'), name: /^Pillar_Stone_\w+_[A-Z]1_1x1$/, take: 6, keep: 3, aspect: 1 },
  statue: { cat: c('Structures/Statues'), name: /^Statue_Marble_White_Hooded_Figure_(Bowl|Hands_Cupped|Hands_Out)_2x2$/, take: 3, keep: 3, aspect: 1 },
  rug: { cat: c('Decor/Rugs_and_Carpets/Rugs/Rectangle/Rectangle_(Large|Medium)'), name: /^Rug_Rectangle_\w+_A1_\dx\d$/, not: /Black/, take: 10, keep: 6, aspect: 1.4 },
  debris: { cat: c('Structures/Rubble/Rubble_Piles/Stone'), name: /^Rubble_Pile_Stone_Earthy_A\d+_(1x1|2x2)$/, take: 8, keep: 4, aspect: 1 },
  [furnitureKey('table')]: { cat: c('Furniture/Tables/Rectangle_Tables(/Filled)?'), name: /^Table_Rectangle_Wood_\w+_(Filled_)?[A-D]\d?_(2x2|3x2|2x1)$/, take: 16, keep: 5, aspect: 1.4 },
  [furnitureKey('long table')]: { cat: c('Furniture/Tables/Rectangle_Tables(/Fancy/Filled)?'), name: /^Table_(Rectangle_Wood_\w+_A_4x2|Fancy_Rectangle_Wood_Red_Filled_A1_7x2)$/, take: 6, keep: 3, aspect: 3.5 },
  [furnitureKey('counter')]: { cat: c('Furniture/Tables/Bars_and_Counters'), name: /^Bar_Wood_\w+_A2_3x1$/, take: 5, keep: 3, aspect: 3 },
  [furnitureKey('bar')]: { cat: c('Furniture/Tables/Bars_and_Counters'), name: /^Bar_Wood_\w+_A[12]_[35]x1$/, take: 10, keep: 3, aspect: 4 },
  [furnitureKey('workbench')]: { cat: c('Furniture/Tables/Rectangle_Tables/Filled'), name: /^Table_Rectangle_Wood_\w+_Filled_[A-Z]\d_2x1$/, take: 8, keep: 3, aspect: 2.4 },
  [furnitureKey('desk')]: { cat: c('Furniture/Tables/Desks(/Filled)?'), name: /^(Desk_Rectangle_Wood_\w+|Table_Desk_Wood_\w+_Filled_A1_2x2)$/, take: 6, keep: 3, aspect: 1.8 },
  [furnitureKey('chair')]: { cat: c('Furniture/Seating/Chairs'), name: /^Chair_Wood_\w+_[A-D]_1x1$/, take: 8, keep: 4, aspect: 1 },
  [furnitureKey('bed')]: { cat: c('Furniture/Bedding/Arranged_Bedding'), name: /^Arranged_Bed_Wood_\w+_A\d+_2x2$/, take: 30, keep: 5, aspect: 0.6 },
  [furnitureKey('chest')]: { cat: c('Decor/Storage/Chests'), name: /^Chest_Wood_\w+_[A-D]_1x1$/, take: 8, keep: 4, aspect: 1.6 },
  [furnitureKey('barrel')]: { cat: c('Decor/Storage/Barrels'), name: /^Barrel_Wood_\w+_[A-C]_1x1$/, take: 8, keep: 4, aspect: 1 },
  [furnitureKey('millstone')]: { cat: c('Workplace_Equipment/Farming/Grain_Milling'), name: /^Grain_Mill_Stone_\w+_A1_2x2$/, take: 4, keep: 2, aspect: 1 },
  [furnitureKey('urn')]: { cat: c('Decor/Pottery/Urns'), name: /^Urn_Clay_\w+_Closed_A1_1x1$/, take: 6, keep: 3, aspect: 1 },
  [furnitureKey('crate')]: { cat: c('Decor/Storage/Boxes_and_Crates/Crates(/Filled)?'), name: /^Crate_Wood_\w+_([AB]|Breads_A1|Apples_A1|Potatoes_A1)_1x1$/, take: 10, keep: 5, aspect: 1 },
  [furnitureKey('sack')]: { cat: c('Decor/Storage/Sacks'), name: /^Sack_(Brown|Beige|White|Tan)\w*_[A-D]1_1x1$/, take: 8, keep: 4, aspect: 1.15 },
  [furnitureKey('shelf')]: { cat: c('Furniture/Shelves(/Filled|/Bookshelves)?'), name: /^(Shelf_Wood_\w+_Filled_A\d|Bookshelf_Wood_\w+_[A-D]1?)_2x1$/, take: 12, keep: 5, aspect: 4 },
  [furnitureKey('rack')]: { cat: c('Combat/Weapons/Weapon_Racks'), name: /^Weapon_Rack_\w+_A\d_1x2$/, take: 6, keep: 3, aspect: 4, turn: 1 },
  [furnitureKey('hearth')]: { cat: c('Structures/Building/Fireplaces/Fireplaces_Chimneyless'), name: /^Fireplace_Chimneyless_Stone_\w+_A1_Wood_\w+_1x2$/, take: 6, keep: 3, aspect: 2, turn: 1 },
  [furnitureKey('oven')]: { cat: c('Furniture/Cooking_Appliances'), name: /^Oven_Brick_\w+_A\d_2x2$/, take: 4, keep: 2, aspect: 1.33 },
  [furnitureKey('forge')]: { cat: c('Workplace_Equipment/Smithing/Forges'), name: /^Forge_Lit_Stone_\w+_(Small|Large)_(Square|SemiCircle)_A1_\dx\d$/, take: 6, keep: 3, aspect: 1.25 },
  [furnitureKey('anvil')]: { cat: c('Workplace_Equipment/Smithing/Smithing_Tools/Benchtop_Tools'), name: /^Anvil_Metal_\w+_A1_1x1$/, take: 3, keep: 2, aspect: 1.67, turn: 1 },
  [furnitureKey('altar')]: { cat: c('Furniture/Altars'), name: /^Altar_Stone_\w+_[A-D]_2x1$/, take: 8, keep: 4, aspect: 2 },
  [furnitureKey('pew')]: { cat: c('Furniture/Seating/Benches/Pews'), name: /^Pew_Wood_\w+_A_2x1$/, take: 5, keep: 3, aspect: 5 },
  [furnitureKey('throne')]: { cat: c('Furniture/Seating/Thrones'), name: /^Throne_\w+_[A-D]1_1x[12]$/, not: /Black/, take: 10, keep: 3, aspect: 1.1 },
  [furnitureKey('hay')]: { cat: c('Natural_Decor/Hay'), name: /^Hay_Bale_0\d_A\d_2x1$/, take: 8, keep: 4, aspect: 1.4 },
  [furnitureKey('stall')]: { cat: c('Furniture/Bedding/Hay_Bedding'), name: /^Hay_Bedding_[A-Z]\d?_\w*_?2x3$/, take: 6, keep: 3, aspect: 0.83 },
  [furnitureKey('sarcophagus')]: { cat: c('Burial_and_Graves/Sarcophagi'), name: /^Sarcophagus_Stone_\w+_A1_2x3$/, take: 5, keep: 3, aspect: 0.5 },
  [furnitureKey('bones')]: { cat: /^Horror\/!Wilderness\/Decor\/Bones\/Humanoid_Skeletons$/, name: /^Bones_White_Arranged_A\d_2x2$/, take: 6, keep: 4, aspect: 1.4 },
  [furnitureKey('rubble')]: { cat: c('Structures/Rubble/Rubble_Piles/Stone'), name: /^Rubble_Pile_Stone_Earthy_A\d+_2x2$/, take: 8, keep: 4, aspect: 1.25 },
};

/** Pictures for one map thing, by its rule. */
export function matchMapThing(files: PackFile[], rule: MapRule): MappedThing | null {
  const found = files.filter((f) => f.pack === 'core' && rule.cat.test(f.category) && rule.name.test(f.name) && !rule.not?.test(f.name)).sort(byName);
  if (!found.length) return null;
  return { files: spread(found, rule.take).map(ref), as: 'object', aspect: rule.aspect, keep: rule.keep, ...(rule.turn ? { turn: rule.turn } : {}) };
}

// ---------------------------------------------------------------------------
// Creatures and people
// ---------------------------------------------------------------------------

const SIZE_ORDER = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];

/** The words that name a token, before its variant code ("Goblin_Fighter_B1_Greatsword_01" → goblin fighter). */
export function tokenBase(name: string): string[] {
  const words = name.replace(/^!+/, '').split('_');
  const out: string[] = [];
  for (const w of words) {
    // Variant codes (A1, B12, 001A) end the name; size words and scales are not part of it.
    if (/^[A-Z]\d{1,2}$/.test(w) || /^\d{3}[A-Z]$/.test(w) || /^\d+$/.test(w)) break;
    if (/^(Tiny|Small|Medium|Large|Huge|Gargantuan)$/i.test(w) || /^Scale\d+$/i.test(w) || /^\d+x\d+$/.test(w)) break;
    out.push(w.toLowerCase());
  }
  if (out[0] === 'core') out.shift();
  return out.map(singular);
}

const singular = (w: string) => (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w);
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));
const subset = (a: Set<string>, b: Set<string>) => [...a].every((x) => b.has(x));

export interface Monster {
  index: string;
  name: string;
  size: string;
}

/** Hand-picked looks where the pack's names differ from the game's (pattern on the token's name). */
export const MONSTER_LOOKS: Record<string, RegExp> = {
  'goblin-minion': /^Goblin_(Fighter_[CF]1|Archer_A1|Rogue_A1)/,
  'goblin-warrior': /^Goblin_Fighter_[A-F]1/,
  'goblin-boss': /^Goblin_(Barbarian|Fighter_B1)/,
  'kobold-warrior': /^Kobold_(Minion|Dragonshield)/,
  cultist: /^Cultist_(Acolyte|Robed|Zealot)/,
  guard: /^Guard_(Fighter|Spearman)_A/,
  'guard-captain': /^Guard_(Patrolman|Standard_Bearer)/,
  commoner: /^Human_Commoner_[AFM]_00[1-4]A/,
  noble: /^Human_Noble_[FM]_00\dA/,
  priest: /^Human_Priest_A/,
  'priest-acolyte': /^Humanoid_Acolyte/,
  mage: /^Humanoid_Mage_A[1-3]/,
  archmage: /^(Humanoid|Human)_Archmage_A1/,
  scout: /^(Elf_Scout|Bandit_Archer|Guard_Archer_A2)/,
  druid: /^(!Core_Druid_A[12]|Human_Frost_Druid)/,
  tough: /^Bandit_(Thug|Brute_A1_Club|Bully)/,
  'tough-boss': /^Bandit_(Ranger_A1|Fighter)/,
  'warrior-infantry': /^(Guard_Spearman|Bandit_Spearman)/,
  'warrior-veteran': /^Humanoid_Veteran/,
  berserker: /^Raider_Berserker/,
  assassin: /^Humanoid_Assassin/,
  spy: /^Humanoid_Spy/,
  'vampire-familiar': /^Human_Commoner_[FM]_01[01]A/,
  'merfolk-skirmisher': /^Merfolk_Mermaid_A1/,
  'venomous-snake': /^Poisonous_Snake_/,
  'giant-venomous-snake': /^Giant_Poisonous_Snake_/,
  'swarm-of-venomous-snakes': /^Swarm_of_Poisonous_Snakes_/,
  'swarm-of-insects': /^Insect_Swarm_(Mix|Beetles|Wasps)/,
  'purple-worm': /^Purple_Worm_A\d_Head_Gargantuan_Monstrosity/,
  'minotaur-of-baphomet': /^Minotaur_A/,
  'vampire-mist': /^$/, // a cloud of mist: nothing in the packs looks like it
  pirate: /^Pirate_(Deckhand|Cutthroat|Brawler)/,
  zombie: /^Zombie_(Shambler|Brute_Clothed)/,
  'swarm-of-crawling-claws': /^Zombie_(Crawling_Claw|Swarm_of_Limbs)/,
  'half-dragon': /^Half_Red_Dragon/,
  seahorse: /^Sea_Horse_/,
  'werewolf-human': /^Human_Commoner_M_00[5-6]A/,
  'wererat-human': /^Human_Commoner_M_00[7-8]A/,
  'wereboar-human': /^HalfOrc_Commoner/,
  'werebear-human': /^Human_Commoner_M_009A/,
  'weretiger-human': /^Human_Commoner_F_00[5-6]A/,
  'werewolf-hybrid': /^Werewolf_/,
  'wererat-hybrid': /^Wererat_/,
  'wereboar-hybrid': /^Wereboar_/,
  'werebear-hybrid': /^Werebear_/,
  'weretiger-hybrid': /^Weretiger_/,
  'vampire-vampire': /^Vampire_(A\d|Lord)/,
  'troll-limb': /^Zombie_Severed_Arm/,
  gladiator: /^Humanoid_Gladiator/,
  knight: /^Humanoid_Knight/,
};

/** Monsters shown with another one's look: shapechangers' animal forms, the oldest dragons. */
const SAME_LOOK: Record<string, string> = {
  'ancient-brass-dragon': 'adult-brass-dragon',
  'ancient-bronze-dragon': 'adult-bronze-dragon',
  'ancient-gold-dragon': 'adult-gold-dragon',
  'werewolf-wolf': 'wolf',
  'wererat-rat': 'rat',
  'wereboar-boar': 'boar',
  'werebear-bear': 'brown-bear',
  'weretiger-tiger': 'tiger',
  'vampire-bat': 'bat',
};

/** Token files that are only part of a creature (a worm's tail) or a carried/ridden extra. */
const NOT_A_CREATURE = /(^|_)(Segment|Tail|Head|Burrow|Severed|Remains|Corpse|Dead)(_|$)/i;

/**
 * Tokens for one monster, best first: its hand-picked look, else a token with exactly its name,
 * else a close one (a more specific token of the same kind, or the general kind of a specific
 * monster) of a fitting size. Ties are broken by file name.
 */
export function matchMonster(tokens: PackFile[], m: Monster): PackFile[] {
  const look = MONSTER_LOOKS[m.index];
  if (look) return tokens.filter((t) => look.test(t.name)).sort(byName);
  const want = new Set(m.index.split('-').map(singular));
  // Sizes like "Medium or small": the first one.
  const size = Math.max(0, SIZE_ORDER.findIndex((w) => w.toLowerCase() === m.size.split(' ')[0].toLowerCase()));
  let best = 0;
  let found: PackFile[] = [];
  for (const t of tokens) {
    if (NOT_A_CREATURE.test(t.name) || t.category.startsWith('NPCs')) continue;
    const base = new Set(tokenBase(t.name));
    if (!base.size) continue;
    let score = sameSet(base, want) ? 100 : subset(want, base) ? 50 : subset(base, want) && base.size >= 1 ? 40 : 0;
    if (!score) continue;
    // A token drawn for another size is a different creature (a spider is not a giant spider).
    const tokenSize = SIZE_ORDER.indexOf(t.size ?? 'Medium');
    if (Math.abs(tokenSize - size) > 1 && score < 100) continue;
    if (Math.abs(tokenSize - size) > 1) score -= 20;
    if (t.category.startsWith('Creatures') || t.category.startsWith('Adversaries')) score += 5;
    // Fewer extra words is closer ("skeleton" over "skeleton caster robed hooded").
    score -= Math.abs(base.size - want.size);
    if (score > best) {
      best = score;
      found = [t];
    } else if (score === best) found.push(t);
  }
  return found.sort(byName);
}

/** The pack folders and names for each look group of townsfolk (see NPC_GROUPS). */
export const NPC_LOOKS: Record<string, RegExp> = {
  innkeeper: /^(Barkeep|Server)_/,
  blacksmith: /^Blacksmith_/,
  priest: /^Priest_Human/,
  healer: /^(Plague_Doctor|Human_Herbalist)/,
  merchant: /^Peddler_/,
  noble: /^Human_Noble_/,
  guard: /^Guard_(Fighter|Spearman|Patrolman)/,
  farmer: /^(Farmer|Worker_Human_[FM]_A1)_/,
  stablehand: /^Stablehand_/,
  hunter: /^(Lumberjack_|Human_Archer)/,
  fisher: /^Fisherman_/,
  miner: /^Miner_/,
  bard: /^Minstrel_/,
  traveller: /^Traveler_/,
  thief: /^Bandit_Rogue/,
  child: /^(Human|Elf|Smallfolk)_Commoner_C_/,
  villager: /^(Human|Dwarf|Smallfolk)_Commoner_[AFM]_/,
};

/** Each species' look in the pack (several, for the ones the pack has little of). */
export const SPECIES_LOOKS: Record<string, RegExp> = {
  human: /^(!Core_(?!Smallfolk)|Human_)/,
  dwarf: /^Dwarf_/,
  elf: /^Elf_/,
  gnome: /^(!Core_Smallfolk_|Smallfolk_)/,
  halfling: /^(!Core_Smallfolk_|Smallfolk_)/,
  dragonborn: /^Dragonborn_/,
  goliath: /^Goliath_/,
  orc: /^HalfOrc_/,
  tiefling: /^Tiefling_/,
};

/** Words in adventurer token names that mean each class. */
export const CLASS_WORDS: Record<string, RegExp> = {
  barbarian: /_(Barbarian|Berserker)_/,
  bard: /_Bard_/,
  cleric: /_(Cleric|Priest)_/,
  druid: /_Druid_/,
  fighter: /_(Fighter|Warrior|Knight|Gladiator|Veteran)_/,
  monk: /_(Monk|Pugilist)_/,
  paladin: /_Paladin_/,
  ranger: /_(Ranger|Archer|Scout)_/,
  rogue: /_(Rogue|Thief|Assassin|Spy)_/,
  sorcerer: /_Sorcerer_/,
  warlock: /_Warlock_/,
  wizard: /_(Wizard|Mage|Archmage|Necromancer|Bladesinger)_/,
};

/** Adventurer tokens for a species and class ('*' = any). */
export function matchPlayer(tokens: PackFile[], species: string, cls: string): PackFile[] {
  const sp = species === '*' ? null : SPECIES_LOOKS[species];
  const cl = cls === '*' ? null : CLASS_WORDS[cls];
  return tokens
    .filter((t) => t.category.startsWith('Adventurers') && (!sp || sp.test(t.name)) && (!cl || cl.test(`_${t.name}_`)))
    .sort(byName);
}

/** Everything: map things, monsters, townsfolk and adventurers. */
export function buildMapping(files: PackFile[], monsters: Monster[], species: string[], classes: string[]): Mapping {
  const tokens = files.filter((f) => f.pack === 'tokens');
  const things: Record<string, MappedThing> = {};
  for (const key of [...MAP_THINGS, ...FURNITURE_KINDS.map(furnitureKey)]) {
    const rule = MAP_RULES[key];
    const found = rule && matchMapThing(files, rule);
    if (found) things[key] = found;
  }
  const token = (list: PackFile[], keep: number): MappedThing | null => (list.length ? { files: spread(list, keep).map(ref), as: 'token' } : null);
  const sorted = [...monsters].sort((a, b) => (a.index < b.index ? -1 : 1));
  for (const m of sorted) {
    const form = SAME_LOOK[m.index];
    const found = token(matchMonster(tokens, form ? (monsters.find((x) => x.index === form) ?? m) : m), 3);
    if (found) things[monsterKey(m.index)] = found;
  }
  for (const [group] of NPC_GROUPS) {
    const look = NPC_LOOKS[group];
    const found = look && token(tokens.filter((t) => look.test(t.name)).sort(byName), 4);
    if (found) things[npcKey(group)] = found;
  }
  for (const s of species) {
    for (const cl of classes) {
      const found = token(matchPlayer(tokens, s, cl), 2);
      if (found) things[playerKey(s, cl)] = found;
    }
    const any = token(matchPlayer(tokens, s, '*'), 3);
    if (any) things[playerKey(s, '*')] = any;
  }
  for (const cl of classes) {
    const any = token(matchPlayer(tokens, '*', cl), 2);
    if (any) things[playerKey('*', cl)] = any;
  }
  return { version: 1, things };
}

// Run from the command line (not when imported by the tests).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { PACK_INDEX } = await import('./index.ts');
  const root = resolve(import.meta.dirname, '../..');
  const index = JSON.parse(readFileSync(PACK_INDEX, 'utf8')) as { files: PackFile[] };
  const monsters = (JSON.parse(readFileSync(resolve(root, 'client/src/rules/monsters-2024.json'), 'utf8')) as { monsters: Monster[] }).monsters;
  const rules = JSON.parse(readFileSync(resolve(root, 'client/src/rules/srd-2024.json'), 'utf8')) as { species: { index: string }[]; classes: { index: string }[] };
  const mapping = buildMapping(
    index.files,
    monsters,
    rules.species.map((s) => s.index),
    rules.classes.map((c) => c.index),
  );
  writeFileSync(MAPPING_FILE, JSON.stringify(mapping, null, 1) + '\n');
  const keys = Object.keys(mapping.things);
  const mapKeys = [...MAP_THINGS, ...FURNITURE_KINDS.map(furnitureKey)];
  console.log(`Map things: ${mapKeys.filter((k) => mapping.things[k]).length} of ${mapKeys.length}`);
  console.log(`Monsters: ${monsters.filter((m) => mapping.things[monsterKey(m.index)]).length} of ${monsters.length}`);
  console.log(`Townsfolk groups: ${NPC_GROUPS.filter(([g]) => mapping.things[npcKey(g)]).length} of ${NPC_GROUPS.length}`);
  console.log(`Adventurer looks: ${keys.filter((k) => k.startsWith('player:')).length}`);
  console.log(`→ ${MAPPING_FILE}`);
}
