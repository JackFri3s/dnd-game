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
import { FURNITURE_KINDS, MAP_THINGS, NPC_GROUPS, TEXTURES, furnitureKey, monsterKey, npcKey, playerKey } from '../../shared/art.ts';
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
  /** A colour change for this picture only (none now: every picture gets the same grade, see build.ts). */
  tone?: { brightness?: number; saturation?: number };
  /** Kept this many times as sharp (pictures always drawn smaller than their space: less to download). */
  scale?: number;
  /** Keep `keep` pictures of each size (a 2 × 1 table and a 1 × 1 one), not of the closest shape. */
  perSize?: boolean;
}

/** What the builder needs for one repeating picture (see ArtTexture in shared/art.ts). */
export interface MappedTexture {
  /** The pack file, as "<pack>:<path>". */
  file: string;
  /**
   * 'tile': a whole seamless picture; 'strip': a wall or fence drawn along x (its empty rows are
   * cut away, and its outline rows too, so only the middle repeats across the wall).
   */
  kind: 'tile' | 'strip';
  /** Tiles: one tile's width in 5 ft squares. Strips: the strip's height in squares. */
  units: number;
  /** Quarter turns clockwise first (so boards and furrows run along x). */
  turn?: number;
  /** Strips: keep the whole drawn strip, its outline too (stone blocks with their joints). */
  whole?: boolean;
  /** Tiles: worn-in overlays (pack files with see-through backgrounds: scratches, chips) laid over it first. */
  over?: string[];
  /** A colour change for this texture only (sharp's modulate, then a gamma; the cobbles are lifted a little). */
  tone?: { brightness?: number; saturation?: number; hue?: number; gamma?: number; contrast?: number };
  /**
   * The ground: the picture shifted so its middle colour is this one (0-255, as it shows in the
   * game: no other grade), its light and dark kept `contrast` as strong. Measured from the references.
   */
  middle?: { rgb: [number, number, number]; contrast: number };
  /** Kept this many times as sharp (pictures with only soft grain in them: less to download). */
  scale?: number;
}

export interface Mapping {
  version: 1;
  things: Record<string, MappedThing>;
  textures?: Record<string, MappedTexture>;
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
  tone?: { brightness?: number; saturation?: number };
  scale?: number;
  perSize?: boolean;
  /** Which pack (default the core settlements pack); 'tokens' for animals and people. */
  pack?: 'tokens';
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
  rug: { cat: c('Decor/Rugs_and_Carpets/Rugs/Rectangle/Rectangle_(Large|Medium)'), name: /^Rug_Rectangle_\w+_A1_\dx\d$/, not: /Black/, take: 10, keep: 4, aspect: 1.4 },
  debris: { cat: c('Structures/Rubble/Rubble_Piles/Stone'), name: /^Rubble_Pile_Stone_Earthy_A\d+_(1x1|2x2)$/, take: 8, keep: 4, aspect: 1 },
  // Over the grass: tufts, long grass, ferns, bushes, flowers and old stumps.
  tuft: { cat: /^Woodlands\/!Wilderness\/Flora\/Grass$/, name: /^Grass_Patch_Green[12]_A\d+_1x1$/, take: 10, keep: 8, aspect: 1.6 },
  grass: { cat: /^Woodlands\/!Wilderness\/Flora\/Plants\/Long_Grass$/, name: /^Long_Grass_Green_A([1-9]|1[0-2])_1x1$/, take: 6, keep: 4, aspect: 1 },
  fern: { cat: /^Woodlands\/!Wilderness\/Flora\/Plants\/Ferns$/, name: /^Fern_(Green|Multicolor1)_A\d_2x2$/, take: 6, keep: 4, aspect: 1 },
  bush: { cat: /^Woodlands\/!Wilderness\/Flora\/Bushes$/, name: /^Bush_Green_[A-F]1_\dx\d$/, take: 6, keep: 4, aspect: 1 },
  flowers: { cat: /^Woodlands\/!Wilderness\/Flora\/Flowers$/, name: /^Flowers?_(White|Yellow|Purple|Blue)_A1_1x1$/, take: 6, keep: 4, aspect: 1 },
  // Spiky rosettes for dry country (the packs have no cacti).
  agave: { cat: /^Jungle\/!Wilderness\/Flora\/Plants\/Plants_Large$/, name: /^Plant_Large_Green_C[1256]_2x2$/, take: 4, keep: 2, aspect: 1, scale: 0.75 },
  // Small scattered things (pebbles, leaves, twigs, little flowers, loose stones).
  pebbles: { cat: /^Mountain\/!Wilderness\/Decor\/Rocks\/Pebbles$/, name: /^Pebble_Stone_Earthy_A\d+_1x1$/, take: 8, keep: 5, aspect: 1 },
  leaves: { cat: /^Woodlands\/!Wilderness\/Flora\/Leaves$/, name: /^Fallen_Leaf_\w+_A\d+_1x1$/, take: 10, keep: 6, aspect: 1 },
  twig: { cat: /^Woodlands\/!Wilderness\/Flora\/Sticks_Twigs_Branches\/Twigs$/, name: /^Twig_Wood_Ashen_A\d+_1x1$/, take: 6, keep: 4, aspect: 1 },
  'flower-small': { cat: /^Woodlands\/!Wilderness\/Flora\/Flowers$/, name: /^Flower_(White|Yellow|Purple|Blue|Red)_A\d_1x1$/, take: 10, keep: 6, aspect: 1 },
  // Along streams: cattail heads among the reeds, mossy stones, foam at rocks, a fallen log.
  reeds: { cat: /^Swamp\/!Wilderness\/Flora\/Water_Plants\/Cattails$/, name: /^Cattail_(Brown|Yellow)_A([2-4]|[7-9]|10|12)_1x1$/, take: 8, keep: 5, aspect: 1 },
  stone: { cat: /^Woodlands\/!Wilderness\/Decor\/Rocks\/Stones$/, name: /^Stone_Mossy_B\d+_1x1$/, take: 8, keep: 5, aspect: 1 },
  foam: { cat: /^Aquatic\/!Wilderness\/Water\/Foam$/, name: /^Water_Foam_Medium_[AC]\d_1x1$/, take: 6, keep: 4, aspect: 1 },
  log: { cat: /^Woodlands\/!Wilderness\/Flora\/Trees\/Logs$/, name: /^Log_(Dark|Ashen)_A\d_6x2$/, take: 4, keep: 3, aspect: 3 },
  'rubble-small': { cat: c('Structures/Rubble/Rubble_Pieces/Stone'), name: /^Rubble_Stone_Earthy_A\d+_1x1$/, take: 8, keep: 5, aspect: 1 },
  // Ways in and out.
  'cave-mouth': { cat: /^(Woodlands|Mountain)\/!Wilderness\/Decor\/Rocks\/Stalagmites$/, name: /^Stalagmite_Hole_Rock_(Mossy|Earthy)_A\d+_1x1$/, take: 4, keep: 2, aspect: 1 },
  // Roofs (the textured map): stone chimneys and the smoke drifting from them.
  chimney: { cat: c('Structures/Building/Roofs/Chimneys'), name: /^Chimney_Stone_Earthy_[A-D]_1x1$/, take: 4, keep: 1, aspect: 1 },
  smoke: { cat: /^!Effects\/Smoke$/, name: /^Chimney_Smoke_C_3x3$/, take: 1, keep: 1, aspect: 1 },
  trapdoor: { cat: c('Structures/Building/Doors/Trapdoors'), name: /^Trapdoor_Wood_Ashen_A\d_Open_1x1$/, take: 3, keep: 1, aspect: 1 },
  stump: { cat: /^Woodlands\/!Wilderness\/Flora\/Trees\/Stumps$/, name: /^Stump_Dark_A[1-7]_\dx\d$/, take: 4, keep: 3, aspect: 1 },
  // Trees of other countries (shared/places.ts TreeKind).
  'tree-pine': { cat: /^Mountain\/!Wilderness\/Flora\/Trees$/, name: /^Fir_Tree_Green_Large_A\d_\dx\d$/, take: 5, keep: 4, aspect: 1 },
  'tree-dead': { cat: /^Woodlands\/!Wilderness\/Flora\/Trees\/Bare_Trees$/, name: /^Bare_Tree_Dark_A\d+_\d+x\d+$/, take: 6, keep: 4, aspect: 1, scale: 0.7 },
  'tree-charred': { cat: /^Woodlands\/!Wilderness\/Flora\/Trees\/Bare_Trees$/, name: /^Bare_Tree_Ashen_A\d+_\d+x\d+$/, take: 5, keep: 2, aspect: 1 },
  'tree-palm': { cat: /^Jungle\/!Wilderness\/Flora\/Trees\/Palm_Trees$/, name: /^Palm_Tree_Green1_A[1-4]_\dx\d$/, take: 4, keep: 3, aspect: 1 },
  'tree-fey': { cat: /^Feywilds\/!Wilderness\/Flora\/Trees$/, name: /^Tree_Multicolor2_[AB]\d_[56]x[56]$/, take: 6, keep: 3, aspect: 1 },
  'mushroom-giant': { cat: /^Underdark\/!Wilderness\/Flora\/Mushrooms\/Large$/, name: /^Underdark_Mushroom_(Purple|Blue)_H\d+_4x4$/, take: 6, keep: 4, aspect: 1 },
  // Built things.
  'post-wood': { cat: c('Structures/Building/Pillars/Wood'), name: /^Pillar_Wood_Walnut_[AB]1_1x1$/, take: 2, keep: 2, aspect: 1 },
  'post-stone': { cat: c('Structures/Building/Pillars/Stone'), name: /^Pillar_Stone_Earthy_[A-D]1_1x1$/, take: 4, keep: 2, aspect: 1 },
  'door-wood': { cat: c('Structures/Building/Doors'), name: /^Door_Wood_Dark_[DF]_1x1$/, take: 2, keep: 2, aspect: 4 },
  'door-stone': { cat: c('Structures/Building/Doors'), name: /^Door_Metal_Rusty_[AB]_1x1$/, take: 2, keep: 1, aspect: 8 },
  window: { cat: c('Structures/Building/Windows'), name: /^Window_Wood_Walnut_[AC]_1x1$/, take: 2, keep: 2, aspect: 8 },
  'stairs-wood': { cat: c('Structures/Building/Stairs_and_Ladders/Stairs_Wood'), name: /^Stairs_Wood_Walnut_A_1x[23]$/, take: 2, keep: 1, aspect: 0.5 },
  'stairs-stone': { cat: c('Structures/Building/Stairs_and_Ladders/Stairs_Stone'), name: /^Stairs_Stone_Earthy_A_1x[23]$/, take: 2, keep: 1, aspect: 0.5 },
  crop: { cat: c('Workplace_Equipment/Farming/Crops/(Cabbages|Lettuces)'), name: /^Crops_(Cabbage_0[12]|Lettuce_0[12])_A[1-3]_1x1$/, take: 8, keep: 6, aspect: 1 },
  cart: { cat: c('Vehicles/Carts_and_Wagons'), name: /^Cart_Wood_Walnut_[AB]1_2x3$/, take: 2, keep: 2, aspect: 0.6 },
  wheelbarrow: { cat: c('Workplace_Equipment/Wheelbarrows'), name: /^Wheelbarrow_Wood_Walnut_[ABC]_1x2$/, take: 3, keep: 2, aspect: 0.5 },
  firewood: { cat: c('Lightsources/Coals_and_Firewood/Firewood'), name: /^Firewood_Log_Pile_Wood_A[1256]_[23]x1$/, take: 4, keep: 3, aspect: 2.5 },
  'lean-to': { cat: c('Structures/Shelters/Lean_To'), name: /^Lean_To_Cloth_Olive_Wood_Ashen_[A-C]1_3x2$/, take: 3, keep: 2, aspect: 1.5 },
  hay: { cat: c('Natural_Decor/Hay'), name: /^Hay_Bale_01_A[1-6]_2x1$/, take: 4, keep: 2, aspect: 2 },
  'bridge-plank': { cat: c('Structures/Bridges/Plank_Bridges'), name: /^Plank_Bridge_Walnut_[A-D]_3x1$/, take: 4, keep: 4, aspect: 3 },
  'bridge-plank-ashen': { cat: c('Structures/Bridges/Plank_Bridges'), name: /^Plank_Bridge_Ashen_[A-D]_3x1$/, take: 4, keep: 4, aspect: 3 },
  // (logs, weathered grey: an end with the path's earth trodden over it, clean logs between;
  // footbridges are less than half as wide as the pieces, so they are kept at half size)
  'bridge-log-end': { cat: c('Structures/Bridges/Log_Bridges'), name: /^Log_Bridge_Wood_Ashen_End_A1_2x4$/, take: 1, keep: 1, aspect: 0.5, scale: 0.5 },
  'bridge-log-long': { cat: c('Structures/Bridges/Log_Bridges'), name: /^Log_Bridge_Wood_Ashen_Straight_B1_7x4$/, take: 1, keep: 1, aspect: 1.75, scale: 0.5 },
  'bridge-log-short': { cat: c('Structures/Bridges/Log_Bridges'), name: /^Log_Bridge_Wood_Ashen_Straight_B2_2x4$/, take: 1, keep: 1, aspect: 0.5, scale: 0.5 },
  // The walls round towns and villages (client/src/map/rampart.ts), built piece by piece. Stone:
  // the battlements' long blocks and the short ones between them, whole and broken; steps.
  'wall-merlon': { cat: c('Structures/Building/Walls_and_Curbs/Wall_Stone_J'), name: /^Wall_Stone_Slate_J1_Straight_C_1x1$/, take: 1, keep: 1, aspect: 2 },
  'wall-merlon-worn': { cat: c('Structures/Building/Walls_and_Curbs/Wall_Stone_J'), name: /^Wall_Stone_Slate_J2_Straight_C_1x1$/, take: 1, keep: 1, aspect: 2 },
  'wall-block': { cat: c('Structures/Building/Walls_and_Curbs/Wall_Stone_J'), name: /^Wall_Stone_Slate_J1_Straight_D_1x1$/, take: 1, keep: 1, aspect: 1 },
  'wall-block-worn': { cat: c('Structures/Building/Walls_and_Curbs/Wall_Stone_J'), name: /^Wall_Stone_Slate_J2_Straight_D_1x1$/, take: 1, keep: 1, aspect: 1 },
  'wall-stairs': { cat: c('Structures/Building/Stairs_and_Ladders/Stairs_Stone/Paths'), name: /^Stairs_Stone_Slate_A_Path$/, take: 1, keep: 1, aspect: 3 },
  // (its gate: open door leaves, the portcullis hanging in its slot, the winch that lifts it)
  'wall-door': { cat: c('Structures/Building/Doors/Large_Doors'), name: /^Door_Large_Wood_Dark_C_2x1$/, take: 1, keep: 1, aspect: 7 },
  'wall-portcullis': { cat: c('Structures/Building/Doors/Large_Doors'), name: /^Portcullis_Metal_Gray_A_2x1$/, take: 1, keep: 1, aspect: 7 },
  'wall-winch': { cat: c('Structures/Mechanical_Parts/Winches'), name: /^Winch_Chain_Wood_Dark_Metal_Gray_B1_2x2$/, take: 1, keep: 1, aspect: 1, scale: 0.8 },
  // Logs: sharpened trunks from above, cut trunks (posts), long trunks lying (rails, beams), a gate's leaf, a ladder.
  'wall-spike': { cat: c('Structures/Building/Palisades'), name: /^Palisade_Pillar_Spike_Wood_Dark_A[1-3]_1x1$/, take: 3, keep: 3, aspect: 1 },
  'wall-post': { cat: c('Structures/Building/Palisades'), name: /^Palisade_Pillar_Wood_Dark_B[1-3]_1x1$/, take: 3, keep: 3, aspect: 1 },
  'wall-log': { cat: c('Structures/Building/Palisades'), name: /^Palisade_Plank_Wood_Dark_B[1-4]_2x1$/, take: 4, keep: 3, aspect: 8 },
  'wall-log-gate': { cat: c('Structures/Building/Palisades'), name: /^Palisade_Gate_Wood_Dark_B1_2x1$/, take: 1, keep: 1, aspect: 7 },
  'wall-ladder': { cat: c('Structures/Building/Stairs_and_Ladders/Ladders'), name: /^Ladder_Wood_Dark_Leaned_C3_1x1$/, take: 1, keep: 1, aspect: 1 },
  'wall-stakes': { cat: c('Combat/Barricades'), name: /^Barricade_Spike_Dark_B[12]_2x2$/, take: 2, keep: 2, aspect: 1.8, scale: 0.75 },
  // The guards' things up there.
  'wall-brazier': { cat: /./, name: /^Brazier_Metal_Black_C1_Lit_1x1$/, take: 1, keep: 1, aspect: 1, scale: 1.4 },
  'wall-rack': { cat: c('Combat/Weapons/Weapon_Racks'), name: /^Weapon_Rack_Wood_Dark_(C1|E1|F1|F3)_1x2$/, take: 4, keep: 4, aspect: 3, turn: 1 },
  'wall-ballista': { cat: c('Combat/Siege_Weapons/Ballistas'), name: /^Ballista_Wood_Dark_A1_3x3$/, take: 1, keep: 1, aspect: 1, scale: 0.7 },
  'wall-cauldron': { cat: c('Combat/Siege_Weapons'), name: /^Boiling_Oil_Cauldron_Gray_A_Dark_2x2$/, take: 1, keep: 1, aspect: 1, scale: 0.9 },
  'wall-spear': { cat: c('Combat/Weapons/Polearms'), name: /^Spear_A_0[13]_1x2$/, take: 2, keep: 1, aspect: 0.1 },
  'wall-shield': { cat: c('Combat/Weapons/Shields'), name: /^Shield_Wood_Dark_[AB]1_1x1$/, take: 2, keep: 2, aspect: 1, scale: 0.8 },
  'wall-quiver': { cat: c('Combat/Weapons/Bows'), name: /^Arrow_Quiver_A_01_1x1$/, take: 1, keep: 1, aspect: 1, scale: 0.7 },
  'wall-flag': { cat: /Banners/, name: /^Flag_Angled_Fabric_(Red|Blue|Green|Yellow)_A1_2x1$/, take: 4, keep: 4, aspect: 3, tone: { saturation: 0.85 } },
  // Growing on it and lying at its foot.
  'wall-ivy': { cat: /^Woodlands\/!Wilderness\/Flora\/Vines\/Ivy_Vines$/, name: /^Ivy_Green1_A(4_1x3|7_1x2)$/, take: 2, keep: 2, aspect: 0.4, scale: 0.8 },
  'wall-moss': { cat: /^Woodlands\/!Wilderness\/Flora\/Moss$/, name: /^Moss_Green_B(1|10|13|14|17)_1x1$/, take: 5, keep: 5, aspect: 0.6, scale: 0.9, tone: { brightness: 0.52, saturation: 0.6 } },
  'wall-rubble': { cat: c('Structures/Rubble/Rubble_Piles/Stone'), name: /^Rubble_Pile_Stone_Slate_A(1_1x1|2_1x1|3_2x2|10_2x2)$/, take: 4, keep: 4, aspect: 1, scale: 0.8 },
  // Tables laid with food and drink: 2 × 1 and 1 × 1 (an inn's sets, shared/tavern.ts); long ones
  // with a narrow top (the benches stand close along it).
  // (most laid, two cleared)
  // (as big as the reference tavern's against their chairs: laden tables about 1.85 × 1.15 and
  // 1.1 square, the packs' named 2 × 2; then two bare ones)
  [furnitureKey('table')]: { cat: c('Furniture/Tables/(Rectangle|Square)_Tables(/Filled)?'), name: /^Table_(Rectangle_Wood_(Dark|Light)_Filled_C[23]_2x2|Rectangle_Wood_Walnut_[EG]_2x1|Square_Wood_Dark_Filled_B[1-4]_2x2)$/, take: 16, keep: 7, aspect: 2, perSize: true },
  [furnitureKey('long table')]: { cat: c('Furniture/Tables/Rectangle_Tables/Filled'), name: /^Table_Rectangle_Wood_(Dark|Ashen)_Filled_[HI][12]_[45]x2$/, take: 8, keep: 3, aspect: 5 },
  [furnitureKey('counter')]: { cat: c('Furniture/Tables/Bars_and_Counters'), name: /^Bar_Wood_\w+_A2_3x1$/, take: 5, keep: 3, aspect: 3 },
  [furnitureKey('bar')]: { cat: c('Furniture/Tables/Bars_and_Counters'), name: /^Bar_Wood_(Walnut|Dark)_A[12]_[35]x1$/, take: 4, keep: 4, aspect: 4, perSize: true },
  // (a bare table: its tools are drawn on it from the seed, 'top-tools')
  [furnitureKey('workbench')]: { cat: c('Furniture/Tables/Rectangle_Tables'), name: /^Table_Rectangle_Wood_\w+_[E-K]_2x1$/, take: 8, keep: 3, aspect: 2.4 },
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
  // (and a cooking station, a bread oven with a grill beside it, for a 3-long oven)
  [furnitureKey('oven')]: { cat: c('Furniture/Cooking_Appliances'), name: /^(Oven_Brick_\w+_A\d_2x2|Cooking_Station_A_3x2)$/, take: 5, keep: 2, aspect: 1.33, perSize: true },
  [furnitureKey('forge')]: { cat: c('Workplace_Equipment/Smithing/Forges'), name: /^Forge_Lit_Stone_\w+_(Small|Large)_(Square|SemiCircle)_A1_\dx\d$/, take: 6, keep: 3, aspect: 1.25 },
  [furnitureKey('anvil')]: { cat: c('Workplace_Equipment/Smithing/Smithing_Tools/Benchtop_Tools'), name: /^Anvil_Metal_\w+_A1_1x1$/, take: 3, keep: 2, aspect: 1.67, turn: 1 },
  [furnitureKey('training dummy')]: { cat: c('Combat/Targets_and_Dummies/Training_Dummies'), name: /^Martial_Arts_Training_Dummy_Wood_(Dark|Light)_A[12]_1x1$/, take: 4, keep: 3, aspect: 1 },
  [furnitureKey('archery target')]: { cat: c('Combat/Targets_and_Dummies/Archery_Targets'), name: /^Target_Stand_Wood_(Dark|Light)_B[23]_1x1$/, take: 4, keep: 3, aspect: 1 },
  [furnitureKey('quiver')]: { cat: c('Combat/Weapons/Bows'), name: /^Arrow_Quiver_A_0[1-4]_1x1$/, take: 4, keep: 3, aspect: 1 },
  [furnitureKey('orb')]: { cat: c('Clutter/Magic_Items/Orbs'), name: /^Orb_A_(Blue|Purple|Green)_1x1$/, take: 3, keep: 3, aspect: 1 },
  [furnitureKey('bookshelf')]: { cat: c('Furniture/Shelves/Bookshelves(/Scrollshelves)?'), name: /^(Scroll_Shelf_Wood_(Dark|Red)_Filled_A3|Bookshelf_Wood_Walnut_B)_2x1$/, take: 3, keep: 3, aspect: 4 },
  [furnitureKey('stage')]: { cat: c('Structures/Building/Wooden_Walkway_Tiles'), name: /^Walkway_Wood_(Dark|Walnut|Red)_A_Platform_Small_B1_4x3$/, take: 3, keep: 2, aspect: 1.33 },
  [furnitureKey('lute')]: { cat: c('Decor/Musical_Instruments/Strings'), name: /^Lute_Wood_(Light|Red)_Metal_\w+_A_1x1$/, take: 2, keep: 2, aspect: 1 },
  [furnitureKey('harp')]: { cat: c('Decor/Musical_Instruments/Strings'), name: /^Harp_Wood_(Dark|Light)_A1_2x1$/, take: 2, keep: 2, aspect: 2 },
  [furnitureKey('drum')]: { cat: c('Decor/Musical_Instruments/Percussion'), name: /^Drum_Bodhran_Wood_(Dark|Light)_Metal_\w+_A1_1x1$/, take: 2, keep: 2, aspect: 1 },
  [furnitureKey('mushrooms')]: { cat: c('Clutter/Food/Vegetables'), name: /^Mushroom_(Brown|White)_A[1-3]_1x1$/, take: 4, keep: 3, aspect: 1 },
  [furnitureKey('herbs')]: { cat: c('Workplace_Equipment/Farming/Herbs'), name: /^Herb_(Lavender|Mint|Chamomile)_Plant_A1_1x1$/, take: 4, keep: 3, aspect: 1 },
  [furnitureKey('magic circle')]: { cat: /^!Effects\/Magic\/Magic_Circles$/, name: /^MagicCircle_Arcane_(Purple|Blue)_B_2x2$/, take: 2, keep: 2, aspect: 1 },
  [furnitureKey('altar')]: { cat: c('Furniture/Altars'), name: /^Altar_Stone_\w+_[A-D]_2x1$/, take: 8, keep: 4, aspect: 2 },
  [furnitureKey('pew')]: { cat: c('Furniture/Seating/Benches/Pews'), name: /^Pew_Wood_\w+_A_2x1$/, take: 5, keep: 3, aspect: 5 },
  [furnitureKey('throne')]: { cat: c('Furniture/Seating/Thrones'), name: /^Throne_\w+_[A-D]1_1x[12]$/, not: /Black/, take: 10, keep: 3, aspect: 1.1 },
  [furnitureKey('hay')]: { cat: c('Natural_Decor/Hay'), name: /^Hay_Bale_0\d_A\d_2x1$/, take: 8, keep: 4, aspect: 1.4 },
  [furnitureKey('stall')]: { cat: c('Furniture/Bedding/Hay_Bedding'), name: /^Hay_Bedding_[A-Z]\d?_\w*_?2x3$/, take: 6, keep: 3, aspect: 0.83 },
  // Outdoors: what stands in the streets, yards and markets (shared/settle.ts) and at camps (shared/sites.ts).
  [furnitureKey('market stall')]: { cat: c('Structures/Shelters/Tarps/Arranged_Tarps'), name: /^Arranged_Tarps_B(37|44|45)_3x2$/, take: 3, keep: 2, aspect: 1.5 },
  [furnitureKey('farm cart')]: { cat: c('Vehicles/Carts_and_Wagons/Filled'), name: /^Cart_Wood_(Ashen|Dark)_Filled_A[1-3]_2x3$/, take: 4, keep: 1, aspect: 0.67 },
  // Benches: outside an inn's door and along its tables (2 and 3 squares long).
  [furnitureKey('bench')]: { cat: c('Furniture/Seating/Benches'), name: /^Bench_Wood_(Walnut|Dark)_[AC]1_[23]x1$/, take: 18, keep: 3, aspect: 4, perSize: true },
  [furnitureKey('armchair')]: { cat: c('Furniture/Seating/Armchairs'), name: /^Armchair_Fabric_(Brown|Red|Green)_Wood_Dark_C1_1x1$/, take: 3, keep: 2, aspect: 1 },
  [furnitureKey('trough')]: { cat: c('Workplace_Equipment/Farming/Husbandry/Animal_Feeders'), name: /^Animal_Feeder_Wood_Ashen_B[12]_2x1$/, take: 2, keep: 1, aspect: 2 },
  [furnitureKey('clothes line')]: { cat: c('Clutter/Clothing/Clothes_Lines'), name: /^Clothes_Line_A[1-4]_1x3$/, take: 4, keep: 1, aspect: 3, turn: 1 },
  [furnitureKey('sign')]: { cat: c('Decor/Signs_and_Boards'), name: /^Sign_Post_Wood_(Ashen_G1|Dark_D1|Light_E1)_1x1$/, take: 3, keep: 1, aspect: 1 },
  [furnitureKey('firewood')]: { cat: c('Lightsources/Coals_and_Firewood/Firewood'), name: /^Firewood_Log_Pile_Wood_A[1256]_[23]x1$/, take: 4, keep: 3, aspect: 2.5 },
  [furnitureKey('wheelbarrow')]: { cat: c('Workplace_Equipment/Wheelbarrows'), name: /^Wheelbarrow_Wood_Walnut_[ABC]_1x2$/, take: 3, keep: 2, aspect: 0.5 },
  [furnitureKey('lean-to')]: { cat: c('Structures/Shelters/Lean_To'), name: /^Lean_To_Cloth_Olive_Wood_Ashen_[A-C]1_3x2$/, take: 3, keep: 2, aspect: 1.5 },
  [furnitureKey('campfire')]: { cat: c('Lightsources/Campfires_and_Firepits'), name: /^Campfire_Stone_Earthy_A1_Lit_1x1$/, take: 1, keep: 1, aspect: 1 },
  [furnitureKey('bedroll')]: { cat: c('Furniture/Bedding/Bedrolls_and_Sleeping_Bags'), name: /^Sleeping_Bag_(Brown|Green|Red|Tan)_B1_1x2$/, take: 4, keep: 4, aspect: 0.5 },
  [furnitureKey('log')]: { cat: /^Mountain\/!Wilderness\/Flora\/Trees\/Logs$/, name: /^Fir_Log_(Dark|Mossy)_B[134]_1x4$/, take: 6, keep: 3, aspect: 4, turn: 1 },
  [furnitureKey('cart')]: { cat: c('Vehicles/Carts_and_Wagons'), name: /^Cart_Wood_(Dark|Walnut)_D1_2x3$/, take: 2, keep: 1, aspect: 0.67 },
  [furnitureKey('tent')]: { cat: c('Structures/Shelters/Tents/Arranged_Tents'), name: /^Arranged_Tent_B\d+_2x2$/, take: 12, keep: 3, aspect: 1 },
  [furnitureKey('small stall')]: { cat: c('Structures/Shelters/Tarps/Arranged_Tarps'), name: /^Arranged_Tarps_B(7|17|20)_2x2$/, take: 3, keep: 2, aspect: 1 },
  [furnitureKey('wagon')]: { cat: c('Vehicles/Carts_and_Wagons/Filled'), name: /^Wagon_Wood_Ashen_Filled_D1_3x6$/, take: 1, keep: 1, aspect: 0.5 },
  [furnitureKey('handcart')]: { cat: c('Vehicles/Carts_and_Wagons/Filled'), name: /^Cart_Wood_Dark_Filled_A6_2x3$/, take: 1, keep: 1, aspect: 0.67 },
  [furnitureKey('goods')]: { cat: c('Decor/Storage/Arranged_Storage'), name: /^Storage_Arrangement_A(13|21|28|37)_1x1$/, take: 4, keep: 3, aspect: 1 },
  [furnitureKey('bucket')]: { cat: c('Decor/Storage/Buckets'), name: /^Bucket_Pail_Metal_Gray_A1_1x1$/, take: 1, keep: 1, aspect: 1 },
  [furnitureKey('basket')]: { cat: c('Decor/Storage/Baskets/Filled'), name: /^Basket_Bin_Wicker_\w+_Filled_A\d+_1x1$/, take: 8, keep: 4, aspect: 1 },
  [furnitureKey('ladder')]: { cat: c('Structures/Building/Stairs_and_Ladders/Ladders'), name: /^Ladder_Wood_Ashen_Leaned_[A-D]3_1x2$/, take: 2, keep: 1, aspect: 0.5 },
  [furnitureKey('coop')]: { cat: c('Workplace_Equipment/Farming/Chicken_Coops'), name: /^Coop_Roof_Wood_(Dark|Red)_A1_2x2$/, take: 2, keep: 1, aspect: 1 },
  [furnitureKey('plant pot')]: { cat: c('Decor/Pottery/Plant_Pots'), name: /^Plant_Pot_Clay_\w+_[A-D][12]_1x1$/, take: 6, keep: 3, aspect: 1 },
  [furnitureKey('pottery')]: { cat: c('Workplace_Equipment/Pottery/Clay'), name: /^Pottery_Clay_(Orange|Brown)_A\d_1x1$/, take: 6, keep: 3, aspect: 1 },
  [furnitureKey('sign board')]: { cat: c('Decor/Signs_and_Boards/Sign_Boards'), name: /^Sign_Board_Wood_(Walnut|Ashen)_A1_2x1$/, take: 2, keep: 2, aspect: 2 },
  [furnitureKey('grindstone')]: { cat: c('Workplace_Equipment/Smithing/Smithing_Tools/Benchtop_Tools'), name: /^Grindstone_Wood_\w+_A_1x1$/, take: 2, keep: 1, aspect: 1 },
  [furnitureKey('farm tools')]: { cat: c('Workplace_Equipment/Farming/Farming_Tools'), name: /^(Pitchfork|Hoe)_Wood_\w+_.*_1x2$/, take: 6, keep: 3, aspect: 0.5 },
  [furnitureKey('fishing net')]: { cat: c('Workplace_Equipment/Fishing/Fishing_Nets'), name: /^Fishing_Net_01_Fish_01_A[1-3]_2x2$/, take: 3, keep: 2, aspect: 1 },
  [furnitureKey('fish basket')]: { cat: c('Workplace_Equipment/Fishing'), name: /^Fishing_Basket_Wicker_\w+_A1_1x1$/, take: 3, keep: 2, aspect: 1 },
  [furnitureKey('beehive')]: { cat: c('Workplace_Equipment/Farming/Beekeeping'), name: /^Beehive_Wicker_0[12]_B1_1x1$/, take: 2, keep: 2, aspect: 1 },
  [furnitureKey('milk churn')]: { cat: c('Workplace_Equipment/Farming/Milk_Containers'), name: /^Milk_Churn_Metal_\w+_A1_1x1$/, take: 2, keep: 1, aspect: 1 },
  [furnitureKey('scarecrow')]: { cat: c('Workplace_Equipment/Farming/Scarecrows'), name: /^Scarecrow_\w+_A1_2x1$/, take: 3, keep: 2, aspect: 2 },
  [furnitureKey('water butt')]: { cat: c('Workplace_Equipment/Farming/Reservoirs'), name: /^Reservoir_Clear_Wood_\w+_A1_2x2$/, take: 2, keep: 1, aspect: 1 },
  [furnitureKey('covered barrel')]: { cat: c('Decor/Storage/Covered_Storage'), name: /^Covered_Barrel_Cloth_\w+_A1_2x1$/, take: 3, keep: 2, aspect: 2 },
  [furnitureKey('chicken')]: { pack: 'tokens', cat: /^Creatures\/Beast\/Birds$/, name: /^(Chicken|Duck)_A1_Tiny_Beast_01$/, take: 2, keep: 2, aspect: 1 },
  [furnitureKey('cat')]: { pack: 'tokens', cat: /^Creatures\/Beast\/Mammals$/, name: /^Cat_A1_Tiny_Beast_01$/, take: 1, keep: 1, aspect: 1 },
  [furnitureKey('dog')]: { pack: 'tokens', cat: /^Creatures\/Beast\/Mammals$/, name: /^Mastiff_A1_Medium_Beast_01$/, take: 1, keep: 1, aspect: 1 },
  [furnitureKey('goat')]: { pack: 'tokens', cat: /^Creatures\/Beast\/Mammals$/, name: /^Goat_A1_Medium_Beast_01$/, take: 1, keep: 1, aspect: 1 },
  [furnitureKey('pig')]: { pack: 'tokens', cat: /^Creatures\/Beast\/Mammals$/, name: /^Pig_A1_Medium_Beast_01$/, take: 1, keep: 1, aspect: 1 },
  [furnitureKey('sheep')]: { pack: 'tokens', cat: /^Creatures\/Beast\/Mammals$/, name: /^Sheep_[AB]1_Small_Beast_01$/, take: 2, keep: 2, aspect: 1 },
  [furnitureKey('horse')]: { pack: 'tokens', cat: /^Creatures\/Beast\/Mammals$/, name: /^(Draft|Riding)_Horse_A1_Large_Scale200_Beast_01$/, take: 2, keep: 2, aspect: 1 },
  [furnitureKey('ox')]: { pack: 'tokens', cat: /^Creatures\/Beast\/Mammals$/, name: /^(Ox|Cow)_A1_Large_Scale1[23]0_Beast_01$/, take: 2, keep: 2, aspect: 1 },
  [furnitureKey('townsfolk')]: { pack: 'tokens', cat: /^NPCs\/Commoners\/Human$/, name: /^Human_Commoner_[AFM]_0\d\dA_01$/, take: 10, keep: 8, aspect: 1 },
  [furnitureKey('lamp post')]: { cat: c('Lightsources/Lamps/Lamp_Posts'), name: /^Lamp_Post_Wood_Dark_C_Brass_1x1$/, take: 1, keep: 1, aspect: 1 },
  // Rooms by purpose (shared/furnish.ts).
  [furnitureKey('stool')]: { cat: c('Furniture/Seating/Stools'), name: /^Stool_Wood_\w+_[AB]_1x1$/, take: 4, keep: 3, aspect: 1 },
  [furnitureKey('cupboard')]: { cat: c('Furniture/Cupboards_and_Wardrobes/Filled'), name: /^Cupboard_Wood_\w+_Filled_[A-D]\d_2x1$/, take: 12, keep: 4, aspect: 2.6 },
  [furnitureKey('side table')]: { cat: c('Furniture/Tables/Square_Tables/Filled'), name: /^Table_Square_Wood_\w+_Filled_\w+_1x1$/, take: 6, keep: 3, aspect: 1 },
  [furnitureKey('wine rack')]: { cat: c('Clutter/Glassware/Wine_Racks'), name: /^Wine_Rack_Wood_\w+_[AC]_2x1$/, take: 4, keep: 2, aspect: 4 },
  [furnitureKey('keg')]: { cat: c('Decor/Storage/Barrels'), name: /^Keg_Wood_\w+_[ACEG]_2x1$/, take: 4, keep: 2, aspect: 1.4 },
  [furnitureKey('cauldron')]: { cat: c('Clutter/Food/Prepared_Meals/Cauldrons'), name: /^Cauldron_Metal_Gray_Filled_A[1-4]_1x1$/, take: 4, keep: 2, aspect: 1 },
  [furnitureKey('bellows')]: { cat: c('Workplace_Equipment/Smithing/Bellows'), name: /^Bellows_Large_Wood_\w+_B_3x2$/, take: 4, keep: 1, aspect: 2 },
  [furnitureKey('quench')]: { cat: c('Workplace_Equipment/Smithing/Troughs'), name: /^Trough_Metal_Gray_Water_(Blue|Clear)_A1_1x1$/, take: 2, keep: 2, aspect: 0.8 },
  [furnitureKey('tool rack')]: { cat: c('Workplace_Equipment/Smithing/Smithing_Tools/Hammers'), name: /^Hammer_Rack_Metal_\w+_Filled_A1_\w+_1x1$/, take: 4, keep: 2, aspect: 1 },
  [furnitureKey('coal')]: { cat: /^!Core_Settlements\/(Decor\/Storage\/Sacks|Structures\/Building\/Fireplaces\/Fireplace_Accessories)$/, name: /^(Sack_(Black|Brown)_Open_Coal_[AB]1|Coal_Box_Wood_Dark_Metal_Gray_A[12])_1x1$/, take: 6, keep: 3, aspect: 1 },
  [furnitureKey('heap')]: { cat: c('Decor/Storage/Arranged_Storage'), name: /^Storage_Arrangement_D\d+_2x2$/, take: 20, keep: 3, aspect: 1 },
  [furnitureKey('stores')]: { cat: c('Decor/Storage/Arranged_Storage'), name: /^Storage_Arrangement_B\d+_2x1$/, take: 20, keep: 4, aspect: 2 },
  // A mug left on a bench, one on its side (an inn's lived-in touches).
  'top-mug': { cat: c('Clutter/Kitchenware/Mugs/(Walnut|Dark)'), name: /^Mug_(Wood_(Walnut|Dark)_[CG]_Beer|Side_Wood_Walnut_[AB])_1x1$/, take: 4, keep: 3, aspect: 1 },
  'top-bar': { cat: c('Clutter/!Arranged_Clutter/Table_Arrangements'), name: /^Table_Arrangement_A\d+_1x1$/, take: 16, keep: 5, aspect: 1, scale: 0.75 },
  'top-tools': { cat: /^!Core_Settlements\/Workplace_Equipment\/(Toolboxes\/Filled|Smithing\/Smithing_Tools\/(Hammers|Tongs_and_Clamps))$/, name: /^(Toolbox_(Metal_Gray|Wood_Ashen)_Filled_A[12]|Blacksmith_Hammer_Wood_Ashen_C[12]|Clamp_Metal_Gray_A[12])_1x1$/, take: 8, keep: 5, aspect: 1, scale: 0.6 },
  // Hams and strings of sausages hung from the beams by a kitchen's fire (seen from above).
  // Dropped on an inn's floor by a chair now and then: a cloak, a broom.
  'floor-litter': { cat: /^!Core_Settlements\/(Clutter\/Clothing\/Jackets_and_Cloaks|Workplace_Equipment\/Cleaning\/Brooms)$/, name: /^(Cloak_Cloth_(Brown|Green)_B1|Broom_Wood_Dark_A2)_1x1$/, take: 3, keep: 3, aspect: 1 },
  // A chair knocked over now and then (drawn from the seed in place of a chair).
  'chair-fallen': { cat: c('Furniture/Seating/Chairs/Fallen'), name: /^Chair_Fallen_Wood_(Walnut|Dark)_A[12]_1x1$/, take: 4, keep: 3, aspect: 1 },
  'top-hung': { cat: c('Clutter/Food/Meats/(Butchered_Meats|Sausages)'), name: /^(Butchered_Meat_Pork_Hung_[A-D]1|Hung_Sausages_A[12])_1x1$/, take: 6, keep: 6, aspect: 1 },
  // What's being made on a kitchen's counters: boards of chopped food, a pan of something.
  'top-kitchen': { cat: /^!Core_Settlements\/Clutter\/(Kitchenware\/Kitchen_Accessories\/Filled_Cutting_Boards|Food\/Prepared_Meals\/Pans_and_Pots)$/, name: /^(Cutting_Board_Walnut_Filled_[A-F]\d|Pan_Metal_Gray_Filled_[AB]\d)_1x1$/, take: 8, keep: 6, aspect: 1, scale: 0.8 },
  'coal-bits': { cat: /^!Core_Settlements\/Workplace_Equipment\/(Mining\/Mine_Carts\/Mine_Cart_Fills\/Coal|Smithing\/Smelting\/Slags_and_Chunks)$/, name: /^(Coal_Spill_0[12]_[A-D]|Slag_Cold_A[1-9])_1x1$/, take: 8, keep: 5, aspect: 1, scale: 0.5 },
  [furnitureKey('sarcophagus')]: { cat: c('Burial_and_Graves/Sarcophagi'), name: /^Sarcophagus_Stone_\w+_A1_2x3$/, take: 5, keep: 3, aspect: 0.5 },
  [furnitureKey('bones')]: { cat: /^Horror\/!Wilderness\/Decor\/Bones\/Humanoid_Skeletons$/, name: /^Bones_White_Arranged_A\d_2x2$/, take: 6, keep: 4, aspect: 1.4 },
  [furnitureKey('rubble')]: { cat: c('Structures/Rubble/Rubble_Piles/Stone'), name: /^Rubble_Pile_Stone_Earthy_A\d+_2x2$/, take: 8, keep: 4, aspect: 1.25 },
};

// ---------------------------------------------------------------------------
// Textures
// ---------------------------------------------------------------------------

interface TextureRule extends Omit<MappedTexture, 'file' | 'over'> {
  cat: RegExp;
  name: RegExp;
  /** Overlays by file name (in the same folder). */
  over?: RegExp[];
}

const W = '^Woodlands/!Wilderness/Textures/';
const M = '^Mountain/!Wilderness/Textures/';
const T = (path: string) => new RegExp(`${CS}Textures/${path}$`);
const WALLS = (path: string) => new RegExp(`${CS}Structures/Building/${path}$`);

/**
 * The repeating pictures. The ground, roofs and crops are calmer and darker than the packs' own
 * colours, as the references are (docs/ART.md, "Colour"). The first file (sorted) matching a rule is used.
 */
export const TEXTURE_RULES: Record<string, TextureRule> = {
  // Dark olive grass with brown in it, as the references: short and soft round the houses...
  'ground:grass': { cat: new RegExp(W + 'Grass$'), name: /^Grass_Short_A_01$/, kind: 'tile', units: 6, middle: { rgb: [68, 73, 20], contrast: 1 } },
  // ...and rough blades with earth showing through where nobody lives.
  'ground:wild': { cat: new RegExp(W + 'Grass$'), name: /^Grass_Rough_A_01$/, kind: 'tile', units: 6, middle: { rgb: [58, 57, 17], contrast: 0.72 } },
  'ground:dirt': { cat: new RegExp(W + 'Dirt$'), name: /^Dirt_B_01$/, kind: 'tile', units: 5, middle: { rgb: [116, 95, 54], contrast: 1 } },
  // Drier grass over bare earth in broad patches; the trodden, grassy edge of the dirt; a
  // warmer dirt in patches on the roads.
  'ground:grass2': { cat: new RegExp(W + 'Grass$'), name: /^Grass_A_08$/, kind: 'tile', units: 6, middle: { rgb: [76, 69, 27], contrast: 0.9 } },
  'ground:worn': { cat: new RegExp(W + 'Dirt$'), name: /^Grassy_Dirt_A_01$/, kind: 'tile', units: 5, middle: { rgb: [70, 62, 30], contrast: 1.1 } },
  'ground:dirt2': { cat: new RegExp(W + 'Dirt$'), name: /^Dirt_A_01$/, kind: 'tile', units: 5, middle: { rgb: [104, 86, 52], contrast: 1 } },
  // Indoor boards (as the references' taverns): dark, worn walnut with scratches and chips laid in,
  // big enough tiles that no repeat shows across a room. Staggered boards, wide boards, herringbone.
  'floor:wood': { cat: T('Wooden_Floors'), name: /^Wooden_Flooring_F_Walnut$/, kind: 'tile', units: 6, turn: 1, over: [/^Wood_Floor_Scratches_Overlay_AG1$/, /^Wood_Damage_Overlay_AG2$/], tone: { brightness: 1.56, saturation: 0.66, contrast: 1.14 } },
  'floor:planks': { cat: T('Wooden_Floors'), name: /^Wooden_Flooring_B_Ashen$/, kind: 'tile', units: 9, turn: 1, tone: { brightness: 1.0, saturation: 0.88, contrast: 1.12 } },
  // Brick laid herringbone, a kitchen's floor (warm, easy to scrub).
  'floor:brick': { cat: T('Stone_Floors'), name: /^Herringbone_A_Red$/, kind: 'tile', units: 2.2, tone: { saturation: 0.46, brightness: 0.86, contrast: 1.04 } },
  'floor:stone': { cat: T('Stone_Floors'), name: /^Rectangular_Tiles_A_01$/, kind: 'tile', units: 3 },
  'floor:flag': { cat: T('Stone_Floors'), name: /^Large_Flagstone_A_01$/, kind: 'tile', units: 4 },
  'floor:tile': { cat: T('Stone_Square_Tiles'), name: /^Stone_Square_Tiles_01_A$/, kind: 'tile', units: 5 },
  'floor:earth': { cat: new RegExp(W + 'Dirt$'), name: /^Dirt_C_01$/, kind: 'tile', units: 5, tone: { brightness: 1.45, saturation: 0.95 } },
  'floor:cave': { cat: new RegExp(M + 'Rock$'), name: /^Cave_Floor_01_A$/, kind: 'tile', units: 5 },
  'roof:wood': { cat: T('Roof'), name: /^Roof_Texture_Wood_Dark_Shingle_A1$/, kind: 'tile', units: 4, tone: { saturation: 0.85, brightness: 0.88 } },
  'roof:slate': { cat: T('Roof'), name: /^Roof_Texture_Slate_Black_A1$/, kind: 'tile', units: 4, tone: { saturation: 0.8, brightness: 0.9 } },
  'roof:thatch': { cat: T('Roof'), name: /^Roof_Texture_Hay_02_A2$/, kind: 'tile', units: 4, tone: { saturation: 0.75, brightness: 0.82 } },
  'roof:tile-red': { cat: T('Roof'), name: /^Roof_Texture_Tile_Red_A2$/, kind: 'tile', units: 4, tone: { saturation: 0.68, brightness: 0.82 } },
  'roof:tile-brown': { cat: T('Roof'), name: /^Roof_Texture_Tile_Brown_C2$/, kind: 'tile', units: 4, tone: { saturation: 0.78, brightness: 0.85 } },
  'field:soil': { cat: T('Cultivated_Soil'), name: /^Cultivated_A_01$/, kind: 'tile', units: 5, turn: 1 },
  'field:green': { cat: T('Crops'), name: /^Crops_Wheat_Green_A$/, kind: 'tile', units: 5, tone: { saturation: 0.75, brightness: 0.85 } },
  'field:gold': { cat: T('Crops'), name: /^Crops_Wheat_Yellow_A$/, kind: 'tile', units: 5, tone: { saturation: 0.75, brightness: 0.85 } },
  // Cobbles at the test scene's scale, a little lighter (the earth's colour is multiplied over
  // them, as in the test scene) and with more contrast between stones and joints; a second
  // laying of the same fans for re-laid patches.
  'ground:cobble': { cat: T('Stone_Floors'), name: /^Cobblestone_Square_B_01$/, kind: 'tile', units: 2.2, tone: { brightness: 1.02, saturation: 0.75, contrast: 1.25 } },
  'ground:cobble2': { cat: T('Stone_Floors'), name: /^Cobblestone_Square_B_03$/, kind: 'tile', units: 2.2, tone: { brightness: 1.02, saturation: 0.75, contrast: 1.25 } },
  'wall:wood': { cat: WALLS('Walls_and_Curbs/Wall_Wood_D'), name: /^Wall_Wood_Walnut_D_Straight_Path$/, kind: 'strip', units: 0.3, tone: { brightness: 1.14, saturation: 0.74 } },
  'wall:stone': { cat: WALLS('Walls_and_Curbs/Wall_Stone_C'), name: /^Wall_Stone_Earthy_C_Straight_Path$/, kind: 'strip', units: 0.4 },
  'wall:dungeon': { cat: WALLS('Walls_and_Curbs/Wall_Stone_D'), name: /^Wall_Stone_Earthy_D_Straight_Path$/, kind: 'strip', units: 0.5 },
  'wall:town': { cat: WALLS('Walls_and_Curbs/Wall_Stone_C'), name: /^Wall_Stone_Slate_C_Straight_Path$/, kind: 'strip', units: 0.8 },
  'wall:low': { cat: WALLS('Railings_and_Fences/Fence_Stone_A'), name: /^Fence_Stone_Earthy_A_Straight_A_3x1$/, kind: 'strip', units: 0.35 },
  'wall:fence': { cat: WALLS('Railings_and_Fences/Fence_Wood_A'), name: /^Fence_Wood_Walnut_A_Straight_A_1x3$/, kind: 'strip', units: 0.16, turn: 1 },
  // An inn's outside walls: pale dressed stone with a timber sill along the inside (the strip's top).
  'wall:frame': { cat: WALLS('Walls_and_Curbs/Wall_StoneWood_D'), name: /^Wall_StoneWood_Sandstone_Dark_D_Straight_Path$/, kind: 'strip', units: 0.34, whole: true, tone: { saturation: 0.55, brightness: 1.05 } },
  // Timber walls between rooms and the low partitions between booths: one dark beam.
  'wall:beam': { cat: WALLS('Walls_and_Curbs/Wall_Wood_B'), name: /^Wall_Wood_Walnut_B_Straight_Path$/, kind: 'strip', units: 0.2, whole: true, tone: { brightness: 1.2, saturation: 0.76 } },
  'floor:wood2': { cat: T('Wooden_Floors'), name: /^Wooden_Flooring_E_Walnut$/, kind: 'tile', units: 6, turn: 1, over: [/^Wood_Floor_Scratches_Overlay_AG2$/, /^Wood_Damage_Overlay_AG3$/], tone: { brightness: 1.54, saturation: 0.66, contrast: 1.12 } },
  'floor:wood3': { cat: T('Wooden_Floors'), name: /^Wooden_Flooring_K_Walnut$/, kind: 'tile', units: 2.2, over: [/^Wood_Floor_Scratches_Overlay_H1$/], tone: { brightness: 1.74, saturation: 0.66, contrast: 1.36 } },
  // Parquet: square panels of short boards, each way in turn, about a square each (the reference
  // tavern's main floor: a fine place's common room).
  'floor:wood4': { cat: T('Wooden_Floors'), name: /^Wooden_Flooring_H_Walnut$/, kind: 'tile', units: 5, over: [/^Wood_Floor_Scratches_Overlay_I1$/, /^Wood_Damage_Overlay_I2$/], tone: { brightness: 1.6, saturation: 0.66, contrast: 1.14 } },
  'wall:post': { cat: T('Wood'), name: /^Wood_Texture_A_Walnut$/, kind: 'tile', units: 1.2, tone: { brightness: 1.14, saturation: 0.74 } },
  'rock:cave': { cat: new RegExp(M + 'Rock$'), name: /^Rock_A_01$/, kind: 'tile', units: 6 },
  'rock:dungeon': { cat: new RegExp(M + 'Rock$'), name: /^Rock_Texture_H_01$/, kind: 'tile', units: 5 },
  // Dry country and cold (client/src/board/coat.ts makes snow of the same pictures): bare sand, sand
  // rippled by the wind away from the houses.
  'ground:sand': { cat: /^Volcanic\/!Wilderness\/Textures\/Sand$/, name: /^Sand_06_A$/, kind: 'tile', units: 5, scale: 0.5, middle: { rgb: [148, 122, 80], contrast: 0.7 } },
  'ground:ripple': { cat: /^Volcanic\/!Wilderness\/Textures\/Sand$/, name: /^Sand_06_G$/, kind: 'tile', units: 7, scale: 0.32, middle: { rgb: [146, 119, 77], contrast: 0.5 } },
  'ground:water': { cat: /^Aquatic\/!Wilderness\/Textures\/Water$/, name: /^Water_A_01$/, kind: 'tile', units: 8 },
};

/** The pack file for a texture, by its rule. */
export function matchTexture(files: PackFile[], rule: TextureRule): MappedTexture | null {
  const found = files.filter((f) => f.pack === 'core' && rule.cat.test(f.category) && rule.name.test(f.name)).sort(byName);
  if (!found.length) return null;
  const { cat: _c, name: _n, over, ...rest } = rule;
  const overs = (over ?? []).map((re) => files.filter((f) => f.pack === 'core' && rule.cat.test(f.category) && re.test(f.name)).sort(byName)[0]).filter(Boolean);
  return { file: ref(found[0]), ...rest, ...(overs.length ? { over: overs.map(ref) } : {}) };
}

/** Pictures for one map thing, by its rule. */
export function matchMapThing(files: PackFile[], rule: MapRule): MappedThing | null {
  const found = files.filter((f) => f.pack === (rule.pack ?? 'core') && rule.cat.test(f.category) && rule.name.test(f.name) && !rule.not?.test(f.name)).sort(byName);
  if (!found.length) return null;
  return { files: spread(found, rule.take).map(ref), as: 'object', aspect: rule.aspect, keep: rule.keep, ...(rule.turn ? { turn: rule.turn } : {}), ...(rule.tone ? { tone: rule.tone } : {}), ...(rule.scale ? { scale: rule.scale } : {}), ...(rule.perSize ? { perSize: true } : {}) };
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
  const textures: Record<string, MappedTexture> = {};
  for (const key of TEXTURES) {
    const rule = TEXTURE_RULES[key];
    const found = rule && matchTexture(files, rule);
    if (found) textures[key] = found;
  }
  return { version: 1, things, textures };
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
  console.log(`Textures: ${Object.keys(mapping.textures ?? {}).length} of ${TEXTURES.length}`);
  console.log(`→ ${MAPPING_FILE}`);
}
