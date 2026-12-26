// Builds the sheet of set pieces for rooms (keys `set-…`, `lie-…`, `hang-…` and a few kinds of furniture): several of the packs' pictures laid
// together into one, as they lie about in rooms (a workbench with its vice, tongs and a
// blade half done; an anvil on its block with the hammer on it), each thing with a small shadow
// on what it lies on. The map draws one picture for a whole workbench, however much is on it.
// They come as one more atlas behind the others; the textures named in TEXTURES_AGAIN are made
// again with today's tones. Nothing that is there is overwritten.
//
//   node --experimental-strip-types scripts/art/rooms.ts [picture.png]   (with a file: only one picture of them all, to look at)
//
// Run it after scripts/art/build.ts (or alone, when only these change). Needs the same pack index.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { ART_INDEX, ART_LEVELS, atlasAt, type ArtIndex, type ArtLevel } from '../../shared/art.ts';
import { PACK_INDEX, type PackIndex } from './index.ts';
import { CALM, CONTRAST, CONTRAST_OFFSET, GRADE, OUT_DIR, PPU, QUALITY, loadTexture } from './build.ts';
import { MAPPING_FILE, type Mapping } from './match.ts';
import { PACK_PPS, packShelves } from './pack.ts';

const ATLAS = 4096;
const PAD = 8;
const MARGIN = 0.4; // room round a set for what hangs over its edges, in squares
const LEVELS = Object.keys(ART_LEVELS) as ArtLevel[];

/** One picture in a set: its name in the pack, its middle from the set's middle (squares; the wall is at -y), its turn (degrees), its size, and more: `lit` glows, `flat` throws no shadow, `dark` is its brightness and colour, `tone` each on its own (flour is a sack made pale), `faint` lets what is under it show, `crop` keeps only this much of its middle (squares). */
type Part = [name: string, x: number, y: number, turn?: number, size?: number, more?: { lit?: boolean; flat?: boolean; dark?: number; tone?: [brightness: number, saturation: number]; crop?: [w: number, h: number]; faint?: number }];
interface SetPiece {
  key: string;
  w: number;
  h: number;
  parts: Part[];
}
const SETS: SetPiece[] = [];
const set = (key: string, w: number, h: number, ...looks: Part[][]) => looks.forEach((parts) => SETS.push({ key, w, h, parts }));

// ---- the smithy ----
const hammer = (l: string, x: number, y: number, turn: number, size = 1): Part => [`Blacksmith_Hammer_Wood_Dark_${l}1_1x1`, x, y, turn, size];
set(
  'set-forge', 2, 2,
  [
    ['Forge_Lit_Stone_Slate_Small_Square_A1_2x2', 0, 0.16, 0, 1.3, { lit: true }],
    ['Chimney_Metal_Sut_Hood_Large_A1_2x1', 0, -0.78, 0, 0.74],
    ['Ingot_Rod_Gray_A1_1x1', 0.3, 0.66, 12, 0.9],
    ['Slag_Molten_A3_1x1', 0.22, 0.36, 12, 1.4, { lit: true }],
    ['Tong_Large_Metal_Gray_D1_1x1', -0.42, 0.66, -24, 0.8],
  ],
  [
    ['Forge_Lit_Stone_Earthy_Small_Square_A1_2x2', 0, 0.16, 0, 1.3, { lit: true }],
    ['Chimney_Metal_Sut_Hood_Large_A1_2x1', 0, -0.78, 0, 0.74],
    ['Longsword_Metal_Rusty_A_1x2', -0.2, 0.5, 166, 0.62],
    ['Coal_Shovel_Wood_Dark_A_1x1', 0.55, 0.72, 40, 1.2],
  ],
  [
    ['Forge_Lit_Stone_Slate_Small_Square_B1_2x2', 0, 0.16, 0, 1.3, { lit: true }],
    ['Chimney_Metal_Rusty_Hood_Large_B1_2x1', 0, -0.78, 0, 0.74],
    ['Ingot_Rod_Gray_A2_1x1', -0.3, 0.6, -14, 0.9],
    ['Tong_Large_Metal_Gray_B1_1x1', 0.4, 0.66, 20, 0.8],
  ],
);
set('set-bellows', 3, 2, [['Bellows_Large_Wood_Ashen_A_3x2', 0.34, 0, 0, 0.98]], [['Bellows_Large_Wood_Walnut_A_3x2', 0.34, 0, 0, 0.98]]);
set('set-bellows', 2, 1, [['Bellows_Large_Wood_Walnut_B_3x2', 0.24, 0, 0, 0.76]]);
set(
  'set-anvil', 1, 1,
  [['Fir_Tree_Stump_A2_1x1', 0, 0, 0, 1.22], ['Anvil_Metal_Gray_A1_1x1', 0, 0, 90, 1.06], ['Slag_Molten_A5_1x1', -0.06, 0, 80, 1.7, { lit: true }], hammer('D', 0.26, 0.12, 62, 1.15), ['Tong_Vertical_Metal_Gray_A1_1x1', -0.32, 0.02, 82, 1.1]],
  [['Fir_Tree_Stump_A4_1x1', 0, 0, 40, 1.24], ['Anvil_Metal_Gray_A2_1x1', 0, 0, 90, 1.06], hammer('A', 0.14, -0.03, 70, 1.25), ['Horseshoe_Metal_Gray_A_1x1', -0.12, 0.02, 20, 1.1]],
  [['Fir_Tree_Stump_A3_1x1', 0, 0, 80, 1.22], ['Anvil_Metal_Rusty_A1_1x1', 0, 0, 90, 1.06], hammer('E', 0.2, 0.05, -60, 1.2), ['Slag_Molten_A9_1x1', -0.1, 0, 95, 1.6, { lit: true }]],
);
set(
  'set-quench', 1, 1,
  [['Trough_Metal_Gray_Water_Blue_A1_1x1', 0, 0, 90, 1.0, { dark: 0.72 }], ['Tong_Large_Metal_Gray_E1_1x1', 0.06, 0.05, 62, 0.78]],
  [['Trough_Metal_Gray_Oil_Clear_A1_1x1', 0, 0, 90, 1.0, { dark: 0.8 }], ['Longsword_Metal_Gray_Black_A_1x2', 0.02, 0.02, 74, 0.55]],
);
const coalBin = (more: Part[]): Part[] => [['Box_Base_Wood_Ashen_A11_2x1', 0, 0, 0, 1.0], ['Coal_Fill_01_B1_1x2', -0.02, 0, 90, 1.12, { flat: true }], ...more];
set(
  'set-coal', 2, 1,
  coalBin([['Coal_Shovel_Wood_Dark_A_1x1', 0.45, 0.02, 65, 1.5], ['Coal_Spill_01_A_1x1', -0.7, 0.36, 30, 0.7, { flat: true }]]),
  coalBin([['Bucket_Pail_Metal_Gray_A1_1x1', -0.62, 0.05, 20, 0.85], ['Coal_Shovel_Wood_Dark_A_1x1', 0.3, 0.02, 110, 1.5]]),
);
set('set-coal', 1, 1, [['Basin_Coal_Fire_Unlit_A5_1x1', 0, 0.04, 0, 1.35], ['Coal_Shovel_Wood_Dark_A_1x1', 0.18, 0.1, 35, 1.5]], [['Basin_Coal_Fire_Unlit_A3_1x1', 0.02, 0.05, 40, 1.3], ['Sack_Brown_Open_Coal_A1_1x1', -0.08, -0.1, 0, 0.95]]);
const bench = (wood: string, more: Part[]): Part[] => [[`Table_Rectangle_Wood_${wood}_K_2x1`, 0, 0, 0, 0.98], ...more];
const bench3 = (wood: string, more: Part[]): Part[] => [[`Table_Rectangle_Wood_${wood}_K_2x1`, -0.52, 0, 0, 0.98], [`Table_Rectangle_Wood_${wood}_K_2x1`, 0.52, 0, 180, 0.98, { flat: true }], ...more];
const vice = (x: number, y = 0.12): Part => ['Vice_Metal_Gray_A1_1x1', x, y, 0, 0.8];
set(
  'set-bench', 2, 1,
  bench('Walnut', [vice(-0.68), hammer('B', -0.22, 0.1, 100), ['Longsword_Metal_Rusty_A_1x2', 0.2, -0.12, 86, 0.72], ['File_Wood_Dark_A_1x1', 0.12, 0.14, 80, 1.1], ['Ingot_Pile_Gray_A3_1x1', 0.72, 0.1, 8, 0.7], ['Tongs_Metal_Gray_C_1x1', 0.42, 0.13, 84]]),
  bench('Dark', [['Toolbox_Wood_Dark_Filled_A1_1x1', -0.7, 0, 0, 0.9], ['Horseshoe_Metal_Gray_A_1x1', -0.3, -0.1, 10], ['Horseshoe_Metal_Gray_B_1x1', -0.12, -0.08, -30], ['Horseshoe_Metal_Rusty_A_1x1', -0.2, 0.12, 70], hammer('F', 0.16, 0.05, 130), ['Tong_Vertical_Metal_Gray_B1_1x1', 0.36, -0.08, 80, 1.1], ['Dagger_A_02_1x1', 0.66, 0.02, 74, 0.75]]),
  bench('Ashen', [['Shield_Metal_01_A1_1x1', -0.62, 0, 90, 0.7], ['Armor_Helmet_Metal_Gray_A2_1x1', 0.02, -0.05, 20, 0.9], hammer('C', 0.24, 0.12, 40), ['Pincers_Wood_Dark_A_1x1', 0.46, -0.05, 70, 1.1], ['Rag_Cloth_Black_A_1x1', 0.74, 0.1, 30, 0.6]]),
);
set(
  'set-bench', 3, 1,
  bench3('Walnut', [vice(-1.18), hammer('B', -0.78, 0.1, 100), ['File_Wood_Dark_A_1x1', -0.52, 0.14, 80, 1.1], ['Longsword_Metal_Rusty_A_1x2', -0.3, -0.13, 86, 0.8], ['Tongs_Metal_Gray_C_1x1', -0.12, 0.14, 84], ['Toolbox_Wood_Dark_Filled_A1_1x1', 0.42, 0.0, 88, 0.9], ['Horseshoe_Metal_Gray_A_1x1', 0.8, -0.1, 10], ['Horseshoe_Metal_Gray_B_1x1', 0.84, 0.13, -40], ['Ingot_Pile_Gray_A2_1x1', 1.2, 0, 4, 0.72]]),
  bench3('Dark', [['Arranged_Clutter_A25_1x1', -1.12, 0.02, 0, 0.8], ['Dagger_A_03_1x1', -0.6, -0.12, 82, 0.75], hammer('A', -0.42, 0.13, 40), ['Small_Anvil_Metal_Gray_A_1x1', -0.04, -0.02, 90, 0.9], hammer('E', 0.32, 0.1, 120), ['Shield_Metal_01_A2_1x1', 0.74, -0.01, 80, 0.7], ['Tong_Vertical_Metal_Gray_C1_1x1', 1.14, -0.08, 84, 1.1], ['File_Wood_Dark_B_1x1', 1.2, 0.13, 76, 1.1]]),
);
// (tools hung on the wall)
set(
  'set-tools', 2, 1,
  [['Hammer_Rail_Metal_Gray_A1_Dark_2x1', 0, -0.26, 0, 0.98]],
  [['Hammer_Rail_Metal_Gray_A1_Light_2x1', 0, -0.26, 0, 0.98]],
);
// (what is finished: for the customer)
set(
  'set-ware', 2, 1,
  bench('Dark', [['Arranged_Clutter_A58_2x1', 0, 0, 0, 0.94]]),
  bench('Walnut', [['Arranged_Clutter_A59_2x1', -0.1, 0.02, 0, 0.95], ['Horseshoe_Metal_Gray_A_1x1', 0.78, -0.12, 0, 1.1], ['Horseshoe_Metal_Gray_B_1x1', 0.82, 0.12, 60, 1.1]]),
  bench('Light', [['Arranged_Armor_A3_1x1', -0.45, 0, 0, 0.85], ['Shield_Metal_01_A3_1x1', 0.34, 0, 90, 0.72], ['Armor_Helmet_Metal_Gray_B1_1x1', 0.76, 0, 15]]),
);
// (from here on: what a shop sells and what stands on a table elsewhere, in the order of WARES_ON in shared/rooms.ts)
set(
  'set-ware', 2, 1,
  bench('Light', [['Arranged_Clutter_A84_2x1', 0, 0, 0, 0.95]]),
  bench('Walnut', [['Cloth_Bolt_Red_B_Dark_1x1', -0.62, 0, 84, 0.72], ['Cloth_Bolt_Blue_B_Dark_1x1', -0.12, 0, 92, 0.72], ['Cloth_Bolt_Green_B_Dark_1x1', 0.36, 0, 86, 0.72], ['Cloth_Folded_Olive_A_1x1', 0.78, 0, 6, 0.6]]),
  bench('Dark', [['Arranged_Clutter_A36_1x1', -0.6, 0, 0, 0.9], ['Mortar_A_Stone_1x1', -0.18, 0.04, 0, 1.2], ['Potion_A_Red_1x1', 0.12, -0.12, 0, 1.2], ['Potion_A_Blue_1x1', 0.34, -0.12, 0, 1.2], ['Potion_A_Green_1x1', 0.23, 0.1, 0, 1.2], ['Potion_A_Purple_1x1', 0.46, 0.1, 0, 1.2], ['Arranged_Clutter_A49_1x1', 0.76, 0, 90, 0.6]]),
  bench('Walnut', [['Arranged_Clutter_A83_2x1', 0, 0, 0, 0.95]]),
  bench('Light', [['Butchered_Meat_Beef_Hung_A2_1x1', -0.55, 0, 0, 0.7], ['Meat_Ham_01_A1_1x1', 0.02, 0, 10, 0.95], ['Meat_Ham_02_A1_1x1', 0.24, 0.02, -14, 0.95], ['Hung_Sausages_A1_1x1', 0.52, -0.06, 0, 1.3], ['Dagger_A_02_1x1', 0.78, 0.02, 20, 0.7]]),
  bench('Dark', [['Arranged_Clutter_A68_2x1', -0.1, 0, 0, 0.8], ['Rope_Brown_A1_1x1', 0.72, 0.02, 0, 0.72]]),
  bench('Walnut', [['Arranged_Clutter_Fancy_A66_2x1', 0, 0, 0, 0.92]]),
  bench('Dark', [['Map_World_B_2x1', -0.1, 0.1, 3, 0.95], ['Candle_Holder_Metal_Brass_A1_1x1', -0.8, -0.1, 0, 1.1], ['Dagger_A_03_1x1', 0.5, 0.1, 40, 0.7], ['Scroll_Case_A_Brown_1x1', 0.8, 0.02, 84, 0.8]]),
  bench('Ashen', [['Candles_Yellow_Arranged_A21_1x1', -0.5, -0.02, 0, 0.9], ['Arranged_Flowers_A5_1x1', 0.12, 0, 0, 0.9], ['Chalice_Metal_Silver_A_Red_1x1', 0.42, 0.02, 0, 1.1], ['Arranged_Clutter_A84_2x1', 0.72, 0.02, 0, 0.3]]),
  bench('Walnut', [['Arranged_Clutter_A69_2x1', 0, 0, 0, 0.95]]),
  bench('Light', [['Candles_Yellow_Arranged_A10_1x1', -0.56, 0.02, 0, 0.8, { lit: true }], ['Candles_Yellow_Arranged_A12_1x1', 0.1, -0.02, 0, 0.8, { lit: true }], ['Arranged_Flowers_A5_1x1', 0.68, 0.02, 0, 0.9]]),
);
// (stores as they are set down along a wall: sacks, a crate, jars, a cask)
set('set-stores', 2, 1, ...['A12', 'A14', 'A16', 'A21', 'A27', 'A30', 'A9', 'A24'].map((l): Part[] => [[`Arranged_Decor_${l}_2x1`, 0, 0, 0, 0.92]]));
// (the millstones in their tub, the hopper over them, the tray the flour runs into)
const mill = (stone: string): Part[] => [[`Grain_Mill_Stone_${stone}_B1_2x2`, 0, -0.1, 0, 1.0], ['Grain_Mill_Wood_Walnut_Hopper_A1_1x1', 0.2, -0.16, 180, 0.8], ['Grain_Mill_Wood_Walnut_Tray_A1_1x1', 0, 0.86, 0, 0.52]];
set('set-mill', 2, 2, mill('Slate_Wood_Light'), mill('Sandstone_Wood_Dark'));
set('furniture:saddle stand', 1, 1, ...[['Dark', 'Brown1_A1'], ['Walnut', 'Brown2_C1'], ['Light', 'Brown1_D1']].map(([w, l]): Part[] => [[`Saddle_Stand_Wood_${w}_A1_1x1`, 0, 0, 0, 0.95], [`Saddle_Leather_${l}_1x1`, 0, 0.02, 0, 0.95]]));
set('furniture:armor stand', 1, 1, ...['A2', 'A4', 'A1', 'A8'].map((l): Part[] => [['Armor_Stand_Wood_Dark_A1_1x1', 0, 0, 0, 1], [`Arranged_Armor_${l}_1x1`, 0, 0, 0, 0.9]]));
set('furniture:candle stand', 1, 1, [['Candelabra_Metal_Gray_B_1x1', 0, 0, 0, 1.05, { lit: true }]], [['Candelabra_Metal_Gray_C_1x1', 0, 0, 0, 1.0, { lit: true }]]);
// (a miller's sacks: pale with flour, laid across each other, one open)
const FLOUR = { tone: [2.9, 1.15] as [number, number] };
const lying = (x: number, y: number, turn: number, size = 0.8, l = 'B'): Part => [`Sack_Brown_${l}1_1x1`, x, y, turn, size, FLOUR];
const standing = (x: number, y: number, turn: number, size = 0.85): Part => ['Sack_Brown_D1_1x1', x, y, turn, size, FLOUR];
const openSack = (x: number, y: number, turn: number, size = 0.9): Part => ['Sack_Brown_Open_Grain_A1_1x1', x, y, turn, size, { tone: [1.5, 0.75] }];
set(
  'set-stores', 2, 1,
  [lying(-0.62, 0, 90), lying(0.02, 0.04, 86), lying(0.64, -0.02, 94), lying(-0.3, -0.04, 82, 0.76), lying(0.34, 0, 98, 0.76)],
  [lying(-0.6, 0.02, 4), lying(-0.12, -0.03, -5), lying(-0.36, 0, 84, 0.76), openSack(0.56, 0.04, 20)],
);
set('set-sack', 1, 1, [standing(-0.1, -0.1, 0), standing(0.18, 0.16, 50, 0.75)], [openSack(0, 0, 0, 1.05)], [lying(0, 0.05, 88, 0.9), standing(0.02, -0.04, 30, 0.75)]);
set('set-heap', 2, 2, [['Pallet_Wood_Light_A_2x1', 0, 0, 0, 1.28, { dark: 0.85 }], ...[-0.45, 0.45].flatMap((y) => [lying(-0.52, y, 90), lying(0.04, y + 0.03, 84), lying(0.58, y - 0.02, 95)]), lying(-0.3, -0.1, 2, 0.84), lying(0.26, -0.14, -6, 0.84), lying(-0.02, -0.12, 90, 0.8)]);
// (a trapdoor with its winch and rope, a sack ready to go up)
set('furniture:hoist', 2, 1, [['Trapdoor_Wood_Dark_B1_Closed_1x1', -0.42, 0, 0, 0.92], ['Rope_Brown_A6_1x1', -0.36, 0.14, 40, 0.8], ['Winch_Chain_Metal_Gray_A1_2x1', -0.4, -0.22, 0, 0.72], standing(0.52, 0, 0, 0.95), ['Rope_Brown_A3_1x1', 0.52, -0.06, 0, 0.42]]);
// (a lantern on an upturned crate or a cask; its light is shared/vision.ts)
const lantern = (l: string, x = 0, y = 0): Part => [`Lantern_Metal_Brass_${l}_1x1`, x, y, 14, 1.35, { lit: true }];
set('furniture:lantern', 1, 1, [['Crate_Wood_Light_A_1x1', 0, 0, 0, 0.92], lantern('H2')], [['Barrel_Wood_Dark_A_1x1', 0, 0, 0, 0.8], lantern('C2')]);
// (hay as it is used: bales with one cut open, a loose heap with the fork in it)
set(
  'set-hay', 2, 1,
  [['Hay_Pile_02_F1_3x2', 0, 0.02, 0, 0.62, { flat: true }], ['Pitchfork_Wood_Dark_A1_1x2', 0.2, 0.02, 68, 0.85]],
  [['Hay_Bale_02_A2_2x1', -0.2, -0.08, 0, 1.05], ['Hay_Pile_02_E1_2x2', 0.62, 0.1, 40, 0.42, { flat: true }]],
  [['Hay_Bale_02_B3_1x1', -0.46, 0, 4, 1.05], ['Hay_Bale_02_B2_1x1', 0.46, 0.02, -8, 1.05]],
);
set('set-hay', 2, 2, [['Hay_Bale_02_A3_2x1', -0.1, -0.52, 0, 1.2], ['Hay_Bale_02_A1_2x1', 0.04, 0.02, 3, 1.2], ['Hay_Bale_02_B3_1x1', -0.44, 0.52, 10, 0.95], ['Hay_Bale_02_A5_2x1', -0.05, -0.3, 88, 1.0], ['Hay_Pile_02_E1_2x2', 0.5, 0.55, 0, 0.5, { flat: true }]]);
// (the barrow the stalls are cleaned out with)
set('set-barrow', 1, 2, [['Wheelbarrow_Wood_Dark_A_1x2', 0, 0, 0, 1.1], ['Hay_Pile_01_E1_2x2', 0, -0.12, 0, 0.32, { flat: true, tone: [0.6, 0.9] }], ['Shovel_Wood_Ashen_A1_1x2', 0.06, 0.1, 8, 0.8]]);
// (a font: a stone basin of blessed water, flowers left on its step)
const posy = (n: string, x: number, y: number, size = 0.9): Part => [`Flower_Bouquet_Arrangement_${n}_1x1`, x, y, x * 70, size];
set('furniture:font', 2, 2, [['Basin_Base_Marble_White_Large_Circle_A1_2x2', 0, 0, 0, 0.98], ['Birdbath_Stone_Slate_Filled_A1_1x1', 0, 0, 0, 1.5], posy('C1_White', -0.72, 0.42), posy('B1_Blue', -0.5, 0.68), posy('C1_Yellow', 0.7, 0.46), ['Candles_Yellow_Arranged_A7_1x1', 0.66, -0.52, 0, 0.55, { lit: true }], ['Candles_Yellow_Arranged_A9_1x1', -0.68, -0.5, 0, 0.5, { lit: true }]]);
set('furniture:font', 1, 1, [['Birdbath_Stone_Slate_Filled_A1_1x1', 0, 0, 0, 1.08], posy('C1_White', -0.32, 0.3, 0.7), posy('D1_Red', 0.34, 0.28, 0.7)]);
const tub = (...posies: Part[]): Part[] => [['Basket_Bin_Wicker_Walnut_A1_1x1', 0, 0, 0, 1.35], ...posies];
set('set-flowers', 1, 1, tub(posy('C1_White', -0.14, -0.08), posy('B1_Blue', 0.14, -0.1), posy('C1_Yellow', 0, 0.14)), tub(posy('D1_Red', -0.12, 0), posy('C1_White', 0.12, -0.1), posy('D1_Red', 0.1, 0.14)), tub(posy('B1_Purple', -0.13, -0.06), posy('C1_Yellow', 0.13, -0.08), posy('B1_Blue', 0.02, 0.14)));
// (iron as it comes)
set(
  'set-iron', 2, 1,
  [['Ingot_Pile_Gray_A6_2x1', -0.34, -0.12, 0, 0.95], ['Ingot_Rod_Gray_A1_1x1', 0.5, -0.14, 88, 1.0], ['Ingot_Rod_Gray_A2_1x1', 0.46, -0.04, 93, 1.0], ['Ingot_Rod_Gray_A3_1x1', 0.52, 0.07, 86, 1.0], ['Scrap_Metal_Gray_A3_1x1', -0.6, 0.24, 30, 1.2], ['Scrap_Metal_Soot_A7_1x1', 0.1, 0.26, 70, 1.2]],
  [['Wheel_Wood_Dark_A1_2x2', -0.42, 0, 0, 0.7], ['Wheel_Wood_Dark_A1_2x2', -0.36, 0.03, 25, 0.7], ['Ingot_Pile_Gray_A5_1x1', 0.52, -0.05, 0, 0.9], ['Scrap_Metal_Gray_A5_1x1', 0.3, 0.3, 80, 1.2]],
);

// (a shop's goods as they come in: crates with the lid off, straw about, some of it already out)
const packing = (x: number, y: number, size = 0.4): Part => ['Hay_Pile_02_E1_2x2', x, y, x * 90, size, { flat: true }];
const lid = (x: number, y: number, turn: number): Part => ['Debris_Wood_Dark_Plank_Broken_A13_1x1', x, y, turn, 0.8];
set(
  'set-iron', 2, 1,
  [packing(0.56, 0.12), ['Crate_Wood_Light_Decor_C1_2x1', -0.3, 0, 0, 0.92], ['Jug_Clay_Brown_A1_1x1', 0.56, -0.14, 0, 0.9], ['Jug_Clay_Brown_C1_1x1', 0.72, 0.16, 40, 0.9]],
  [packing(0.6, 0.08), ['Crate_Wood_Light_Decor_C3_2x1', -0.3, 0, 0, 0.92], ['Bucket_Pail_Metal_Gray_A1_1x1', 0.6, -0.08, 20, 0.85], lid(0.6, 0.28, 10)],
  [['Crate_Wood_Light_Decor_D1_2x1', -0.32, 0, 0, 0.9], ['Cloth_Bolt_Red_A_Light_1x1', 0.52, -0.18, 6, 0.85], ['Cloth_Bolt_Blue_A_Light_1x1', 0.56, 0.02, -3, 0.85], ['Cloth_Bolt_Green_A_Light_1x1', 0.5, 0.22, 2, 0.85]],
  [['Crate_Wood_Light_Vegetables_A1_1x1', -0.48, 0, 90, 1.02], ['Crate_Wood_Light_Fruits_A1_1x1', 0.14, 0.02, 90, 1.02], openSack(0.7, 0, 10, 0.75)],
  [packing(0.02, 0.2, 0.5), ['Crate_Wood_Light_Decor_A1_1x1', -0.48, 0, 90, 1.02], ['Crate_Wood_Light_Decor_A2_1x1', 0.2, -0.02, 86, 1.02], ['Jug_A1_Cork_1x1', 0.7, -0.14, 0, 0.9], ['Jug_B1_Cork_1x1', 0.72, 0.16, 0, 0.9]],
  [['Rolled_Rug_Medium_DesignF_Red_Upright_C1_1x1', -0.64, -0.06, 0, 1.0], ['Rolled_Rug_Medium_DesignE_Blue_Upright_C1_1x1', -0.24, 0.05, 40, 1.0], ['Rolled_Rug_Medium_DesignB_Purple_Upright_C1_1x1', 0.14, -0.08, 0, 1.0], ['Crate_Wood_Light_A_1x1', 0.64, 0, 90, 0.92], ['Candle_Holder_Metal_Brass_A1_1x1', 0.64, 0, 0, 1.2]],
);

// ---- homes ----
// (an open fire: stones on three sides, burning logs)
const hearth = (stone: string, more: Part[]): Part[] => [[`Fireplace_Rectangle_Base_Stone_${stone}_2x2`, 0, 0, 90, 0.94], ['Debris_Wood_Burnt_A8_1x1', 0, 0.04, 0, 0.95, { flat: true }], ['Firewood_Wood_Dark_D_1x1', -0.1, 0.02, 74, 1.3], ['Firewood_Wood_Dark_H_1x1', 0.1, 0.06, 112, 1.3], ['Debris_Wood_Embers_A9_1x1', 0.02, 0.03, 40, 0.8, { flat: true, lit: true }], ...more];
set(
  'set-hearth', 2, 1,
  hearth('Earthy_A', [['Fireplace_Grate_Metal_Gray_A_1x1', 0, 0.16, 0, 0.9]]),
  hearth('Slate_A', [['Cauldron_Metal_Gray_A_1x1', 0.16, -0.02, 0, 0.62]]),
  hearth('Sandstone_A', [['Tea_Kettle_Metal_Gray_A1_1x1', -0.18, 0, 30, 0.9]]),
);
const bed = (n: string): Part[] => [[n, 0, 0]];
const made = (frame: string, cloth: string, cut: string, more: Part[] = []): Part[] => [[`Single_Bed_${frame}_1x2`, 0, 0], ['Pillow_White_D_1x1', 0, -0.55, 4, 0.92, { dark: 0.82 }], [`Single_Bed_${cloth}_Blanket_${cut}_1x2`, 0, 0.17, 0, 0.97], ...more];
const madeWide = (frame: string, cloth: string, cut: string, more: Part[] = []): Part[] => [[`Double_Bed_${frame}_2x2`, 0, 0], ['Pillow_White_D_1x1', -0.32, -0.53, -5, 0.86, { dark: 0.82 }], ['Pillow_White_D_1x1', 0.32, -0.53, 6, 0.86, { dark: 0.82 }], [`Double_Bed_${cloth}_Blanket_${cut}_2x2`, 0, 0.13, 0, 0.97], ...more];
set('set-bed', 1, 2, bed('Arranged_Bed_Wood_Dark_A8_2x2'), made('Light_A', 'Brown', 'C'), made('Dark_A', 'Blue', 'D', [['Clothing_Cloth_Tan_A5_1x1', 0.05, 0.55, 10, 0.8]]), made('Light_C', 'Red', 'G'), bed('Arranged_Bed_Wood_Dark_A21_2x2'), bed('Arranged_Bed_Wood_Ashen_A1_1x2'), bed('Arranged_Bed_Wood_Light_A6_1x2'));
set('set-bed', 2, 2, bed('Arranged_Bed_Wood_Dark_A10_2x2'), bed('Arranged_Bed_Wood_Dark_A27_2x2'), madeWide('Light_A', 'Brown', 'B'), madeWide('Dark_A', 'Blue', 'E', [['Clothing_Cloth_Brown_B1_1x1', 0.3, 0.5, 20, 0.7]]), madeWide('Light_C', 'Red', 'C'));
set('furniture:cradle', 1, 1, [['Cot_Wood_Dark_Bedding_White_A1_1x1', 0, 0, 0, 1.05], ['Doll_B3_1x1', 0.02, 0.16, 20, 0.9]]);
const chest = (w: string, l: string): Part[] => [[`Cupboard_Wood_${w}_Filled_${l}_2x1`, 0, 0, 0, 0.98]];
// (cupboards by what is on them: 0-3 crockery and food, 4-5 cloth, 6-7 books and papers, 8-9 meat and vegetables)
set(
  'set-cupboard', 2, 1,
  chest('Dark', 'B1'), chest('Walnut', 'B3'), chest('Dark', 'D3'), chest('Light', 'D2'),
  [['Cupboard_Wood_Dark_D1_2x1', 0, 0, 0, 0.98], ['Cloth_Folded_Olive_A_1x1', -0.5, 0, 0, 0.6], ['Candle_Holder_Metal_Brass_A1_1x1', 0.02, -0.02, 0, 1.1], ['Basket_Bin_Wicker_Walnut_A1_1x1', 0.48, -0.02, 0, 0.7]],
  [['Cupboard_Wood_Walnut_C1_2x1', 0, 0, 0, 0.98], ['Cupboard_Arrangement_A82_1x1', -0.36, -0.02, 0, 0.7], ['Sewing_Box_Closed_Wood_Red_B1_1x1', 0.42, 0, 4, 0.62]],
  [['Cupboard_Wood_Walnut_C1_2x1', 0, 0, 0, 0.98], ['Cupboard_Arrangement_A99_2x1', 0, -0.02, 0, 0.92]],
  [['Cupboard_Wood_Dark_D1_2x1', 0, 0, 0, 0.98], ['Cupboard_Arrangement_A94_2x1', 0, -0.02, 0, 0.92]],
  chest('Walnut', 'B2'), chest('Dark', 'D1'),
);
set('furniture:wardrobe', 2, 1, [['Wardrobe_Wood_Dark_A1_2x1', 0, 0, 0, 0.98], ['Straw_Hat_01_A1_1x1', -0.35, 0, 10, 0.8], ['Cloth_Folded_Brown_E_1x1', 0.4, 0, 0, 0.6]], [['Wardrobe_Wood_Walnut_A1_2x1', 0, 0, 0, 0.98], ['Basket_Bin_Wicker_Walnut_A1_1x1', 0.4, 0, 0, 0.7], ['Cloth_Folded_Olive_E_1x1', -0.4, 0, 6, 0.9]]);
set(
  'furniture:nightstand', 1, 1,
  [['Nightstand_Wood_Dark_A1_1x1', 0, 0, 0, 0.95], ['Candle_Holder_Metal_Brass_A1_1x1', 0.12, -0.04, 0, 1.0], ['Mug_Wood_Dark_A_1x1', -0.14, 0.02, 40, 1.0]],
  [['Nightstand_Wood_Walnut_A1_1x1', 0, 0, 0, 0.95], ['Candle_Holder_Metal_Brass_A1_1x1', -0.14, -0.04, 0, 1.0], ['Arranged_Clutter_A49_1x1', 0.12, 0.02, 10, 0.42]],
);
set('furniture:washstand', 1, 1, [['Wash_Stand_Wood_Dark_A1_2x1', 0, 0, 0, 0.88]]);
set('furniture:spinning wheel', 1, 2, [['Spinning_Wheel_Wood_Dark_A1_1x2', 0, 0.1, 0, 1.0], ['Basket_Bin_Wicker_Walnut_A1_1x1', 0.26, 0.62, 0, 0.8], ['Yarn_Ball_Blue_A_1x1', 0.22, 0.6, 0, 1.2], ['Yarn_Ball_Red_A_1x1', 0.31, 0.66, 0, 1.2]]);
set('furniture:loom', 2, 2, [['Loom_Wood_Dark_Cloth_Patterned_Red_A1_2x2', 0, 0, 0, 0.98]], [['Loom_Wood_Walnut_Cloth_Patterned_Blue_A2_2x2', 0, 0, 0, 0.98]]);

// ---- small things on the floor and on the walls: drawn only, nothing to bump into (client/src/map/lived.ts) ----
set('lie-mat', 2, 1, [['Door_Mat_Rectangle_Brown2_A1_2x1', 0, 0, 0, 1.22]], [['Door_Mat_Rectangle_Brown4_A1_2x1', 0, 0, 0, 1.22]]);
set('lie-boots', 1, 1, [['Boots_Leather_Brown_Dark_A2_1x1', -0.1, 0, -6], ['Boots_Leather_Brown_Dark_A2_1x1', 0.12, 0.03, 10]], [['Boots_Leather_Tan_A2_1x1', -0.1, 0, 4, 0.9], ['Boots_Leather_Tan_A2_1x1', 0.12, 0.05, 24, 0.9]]);
set('lie-clothes', 1, 1, [['Clothing_Cloth_Brown_B1_1x1', 0, 0, 0, 0.8]], [['Clothing_Cloth_Olive_B7_1x1', 0, 0, 20, 0.8]], [['Clothing_Cloth_Blue_B5_1x1', 0, 0, 40, 0.8]]);
set('lie-straw', 2, 2, [['Hay_Pile_01_E1_2x2', 0, 0, 0, 0.8, { flat: true }]], [['Hay_Pile_01_D1_2x2', 0, 0, 0, 0.55, { flat: true }]]);
set('lie-ash', 1, 1, [['Campfire_Ash_A1_1x1', 0, 0, 0, 1.1, { flat: true }]], [['Campfire_Ash_B1_1x1', 0, 0, 0, 1.1, { flat: true }]]);
set('lie-coal', 1, 1, [['Coal_Spill_01_A_1x1', 0, 0, 0, 0.9]], [['Coal_Spill_01_D_1x2', 0, 0, 0, 0.8]], [['Coal_Spill_01_B_1x2', 0, 0, 90, 0.8]]);
const bit = (name: string, x: number, y: number, turn: number, size = 0.6, lit = false): Part => [name, x, y, turn, size, { lit }];
set(
  'lie-scrap', 1, 1,
  [bit('Scrap_Metal_Gray_A3_1x1', -0.12, 0, 20), bit('Slag_Cold_A4_1x1', 0.1, -0.12, 0, 0.45), bit('Horseshoe_Metal_Rusty_B_1x1', 0.14, 0.12, 40, 0.9)],
  [bit('Horseshoe_Metal_Rusty_B_1x1', 0, 0, 30, 0.95), bit('Slag_Cold_A9_1x1', 0.2, 0.1, 0, 0.45)],
  [bit('Slag_Cooling_A3_1x1', 0, 0, 10, 0.5, true), bit('Slag_Cold_A6_1x1', 0.18, 0.14, 0, 0.4), bit('Scrap_Metal_Gray_A9_1x1', -0.18, 0.12, 60)],
  [bit('Tongs_Metal_Gray_C_1x1', 0, 0, 40, 1), bit('Slag_Cold_A6_1x1', 0.2, -0.1, 0, 0.35)],
  [bit('Scrap_Metal_Soot_A7_1x1', -0.05, 0.05, 80, 0.55), bit('Ingot_Rod_Gray_A2_1x1', 0.1, -0.08, 60, 0.6)],
);
set('lie-chips', 1, 1, [bit('Firewood_Wood_Dark_A_1x1', -0.1, 0, 70, 0.9), bit('Firewood_Wood_Dark_F_1x1', 0.12, 0.08, 20, 0.9)], [bit('Firewood_Wood_Dark_C_1x1', 0, 0, 110, 0.9), bit('Debris_Wood_Dark_Plank_Broken_A13_1x1', 0.18, 0.16, 30, 0.5)]);
set('lie-pelt', 2, 2, ...['Fur_Pelt_Short_Gray_Brown_H1_2x2', 'Fur_Pelt_Long_Brown_I1_2x2', 'Fur_Pelt_Long_Tan_J1_2x2', 'Fur_Pelt_Short_Deer_I1_2x2', 'Rug_Circle_Small_Plain_Brown2_A1_2x2', 'Rug_Circle_Small_DesignF_Brown_A1_2x2', 'Rug_Circle_Small_DesignA_Brown_A1_2x2'].map((n): Part[] => [[n, 0, 0, 0, n.startsWith('Rug') ? 0.78 : 0.82, { dark: 0.94 }]]));
// (rugs, in the order of RUG_COLORS, shared/furnish.ts: worn, quiet ones first, the fine ones last)
set(
  'set-rug', 3, 2,
  ...['Medium_DesignD_Brown', 'Medium_DesignB_Red', 'Medium_DesignF_Brown', 'Medium_DesignC_Navy', 'Medium_DesignE_Brown', 'Medium_DesignE_Red', 'Medium_DesignF_Blue', 'Large_DesignB_Orange', 'Large_DesignE_Red', 'Medium_DesignF_Green', 'Medium_DesignC_Red', 'Medium_DesignD_Blue'].map((n): Part[] => [
    [`Rug_Rectangle_${n}_A1_${n.startsWith('Large') ? '4x3' : '2x2'}`, 0, 0, 0, n.startsWith('Large') ? 0.72 : 1.42, { dark: 0.92 }],
  ]),
);
// (a runner of any length: an end, and a stretch of the middle that repeats)
const RUNNERS = [['DesignA_GoldRed', 'Lines_GoldRed'], ['DesignB_BlueSilver', 'Fancy_BlueSilver'], ['DesignB_Purple', 'Floral_Purple']];
const carpet = (n: string, h: number, y = 0): Part => [`Carpet_${n}_A1`, 0, y, 0, 1, { flat: true, crop: [1.5, h] }];
const edge = (n: string, x: number, y: number, turn: number, h: number): Part => [`Carpet_Edge_${n}_Straight_A1_1x1`, x, y, turn, 1, { flat: true, crop: [h, 1] }];
set('runner-end', 2, 1, ...RUNNERS.map(([n, e]): Part[] => [carpet(n, 0.76, 0.12), edge(e, 0, -0.25, 0, 1), edge(e, -0.4, -0.25, 0, 0.75), edge(e, 0.4, -0.25, 0, 0.75), edge(e, -0.75, 0.12, -90, 0.76), edge(e, 0.75, 0.12, 90, 0.76), [`Carpet_Edge_${e}_Corner_A1_1x1`, -0.75, -0.25, 0, 1, { flat: true }], [`Carpet_Edge_${e}_Corner_A1_1x1`, 0.75, -0.25, 90, 1, { flat: true }]]));
set('runner', 2, 2, ...RUNNERS.map(([n, e]): Part[] => [carpet(n, 2), ...[-0.5, 0.5].flatMap((y) => [edge(e, -0.75, y, -90, 1), edge(e, 0.75, y, 90, 1)])]));
const PALE: Part[5] = { flat: true, tone: [0.92, 0.6], faint: 0.55 };
const step = (x: number, y: number, turn: number): Part => ['Tracks_Dirt_02_Foot_A1_1x1', x, y, turn, 0.5, { flat: true, tone: [1.6, 0.4], faint: 0.7 }];
set('lie-flour', 2, 2, [['Chimney_Smoke_C_3x3', -0.2, -0.15, 0, 0.5, PALE], step(0.3, 0.25, 130), step(0.42, 0.5, 124), step(0.66, 0.46, 132)], [['Chimney_Smoke_D_3x3', 0.1, -0.2, 40, 0.55, PALE], step(-0.1, 0.34, 190), step(-0.26, 0.6, 196)], [['Chimney_Smoke_B_2x2', 0, 0, 0, 0.7, PALE]]);
set('lie-flowers', 1, 1, [posy('C1_White', -0.12, 0), posy('D1_Red', 0.14, 0.05)], [posy('B1_Blue', -0.1, 0.05), posy('C1_Yellow', 0.13, -0.03)], [posy('B1_Purple', 0, 0, 1)]);
// (what the beasts leave, trodden into the straw, and their hoofs)
const dung = (x: number, y: number, size: number): Part => ['Hay_Pile_01_E1_2x2', x, y, x * 200, size, { flat: true, tone: [0.5, 1] }];
set('lie-dung', 1, 1, [dung(-0.1, 0, 0.26), dung(0.14, 0.1, 0.2)], [dung(0, 0, 0.28), dung(0.18, -0.14, 0.16)]);
const hoof = (x: number, y: number, turn: number): Part => ['Tracks_Dirt_01_Horse_A1_1x1', x, y, turn, 0.6, { flat: true }];
set('lie-hooves', 2, 1, [hoof(-0.6, -0.14, 84), hoof(-0.22, 0.12, 96), hoof(0.2, -0.12, 86), hoof(0.6, 0.13, 94)]);
set('lie-toys', 1, 1, [['Doll_B3_1x1', -0.12, 0, 30, 0.9], ['Ball_Leather_Brown_A1_1x1', 0.18, 0.1, 0, 0.8]], [['Toy_Boat_Wood_Ashen_A1_1x1', 0, 0, 24, 0.8], ['Skittles_Wood_Walnut_A1_1x1', 0.1, 0.24, 0, 0.7]]);
set('lie-candles', 1, 1, ...['A9', 'A13', 'A7'].map((l): Part[] => [[`Candles_Yellow_Arranged_${l}_1x1`, 0, 0, 0, 0.9, { lit: true }]]));
set('lie-cushion', 1, 1, [['Decorative_Pillow_Purple_A1_1x1', 0, 0, 0, 0.85, { dark: 0.85 }]], [['Decorative_Pillow_Blue_A1_1x1', 0, 0, 0, 0.85, { dark: 0.85 }]], [['Decorative_Pillow_Red_A1_1x1', 0, 0, 0, 0.85, { dark: 0.85 }]]);
set('lie-papers', 1, 1, [['Blank_Paper_White_A1_1x1', -0.06, 0, 12, 0.6, { dark: 0.86 }], ['Blank_Paper_White_D1_1x1', 0.14, 0.06, -30, 0.7, { dark: 0.8 }], ['Quill_A_White_1x1', 0.1, -0.08, 50, 0.7]], [['Arranged_Clutter_A47_1x1', 0, 0, 20, 0.62]]);
set('lie-rope', 1, 1, [['Rope_Brown_A2_1x1', 0, 0, 0, 0.75]], [['Rope_Brown_A6_1x1', 0, 0, 30, 0.9]]);
set('lie-grain', 1, 1, [['Sack_Brown_Leaking_Grain_A1_1x1', 0, 0, 0, 0.85]], [['Sack_Brown_Spilled_Grain_A1_1x2', 0, 0, 0, 0.6]], [['Sack_Brown_Open_Grain_A1_1x1', 0, 0, 0, 1]]);
set('lie-arrows', 1, 1, [['Arrow_Quiver_A_01_1x1', -0.05, 0, 20, 0.7], ['Arrow_Wood_Dark_B_1x1', 0.12, 0.1, 50, 0.8]], [['Arrow_Quiver_A_04_1x1', 0, 0, 0, 0.7]]);
set('lie-greens', 1, 1, [bit('Carrot_A1_1x1', -0.1, 0, 40, 0.9), bit('Carrot_A2_1x1', 0.06, 0.05, -20, 0.9), bit('Carrot_A3_1x1', 0.02, -0.1, 100, 0.9)], [['Arranged_Clutter_A36_1x1', 0, 0, 0, 0.6]]);
set('lie-candle', 1, 1, [['Candelabra_Wood_Dark_A_1x1', 0, 0, 0, 1]]);
set('lie-books', 1, 1, [['Book_A_Red_1x1', -0.06, 0.02, 12, 0.9], ['Book_A_Green_1x1', 0.05, -0.03, -24, 0.85], ['Book_A_Brown_1x1', 0.0, 0.0, 70, 0.7]]);
set('lie-yarn', 1, 1, [['Basket_Bin_Wicker_Walnut_A1_1x1', 0, 0, 0, 0.9], ['Yarn_Ball_Blue_A_1x1', -0.05, -0.03, 0, 1.2], ['Yarn_Ball_Red_A_1x1', 0.05, 0.04, 0, 1.2]]);
set('lie-broom', 1, 2, [['Broom_Wood_Dark_A1_1x2', 0, 0, 0, 0.9]]);
set('hang-clothes', 2, 1, [['Hanging_Rail_Metal_Gray_A1_2x1', 0, 0.24, 0, 0.8], ['Clothing_Cloth_Brown_A2_1x1', -0.5, 0.05, 0, 0.9], ['Clothing_Cloth_Olive_C2_1x1', -0.05, 0.15, 0, 0.85], ['Clothing_Cloth_Blue_A3_1x1', 0.42, 0.05, 0, 0.9]], [['Hanging_Rail_Metal_Gray_A1_2x1', 0, 0.24, 0, 0.8], ['Clothing_Cloth_Black_C2_1x1', -0.42, 0.15, 0, 0.85], ['Clothing_Cloth_Tan_A5_1x1', 0.05, 0.07, 0, 0.9], ['Straw_Hat_01_A1_1x1', 0.48, 0.11, 0, 0.7]]);
const rail = (wood: string): Part => [`Flag_Banner_Rail_Wood_${wood}_Medium_A1_2x1`, 0, 0, 0, 0.98];
set('hang-banner', 2, 1, ...(['Red', 'Blue', 'Green'] as const).flatMap((c) => ['A3', 'A4'].map((l): Part[] => [[`Flag_Banner_Fabric_${c}_Medium_${l}_2x1`, 0, 0, 0, 0.98, { dark: 0.9 }], rail('Dark')])));
set('hang-meat', 2, 1, [['Hanging_Rail_Metal_Gray_A1_2x1', 0, 0.24, 0, 0.8], ['Butchered_Meat_Beef_Hung_A4_1x1', -0.48, 0.04, 0, 0.8], ['Butchered_Meat_Pork_Hung_A1_1x1', -0.12, 0.04, 0, 0.75], ['Hung_Sausages_A1_1x1', 0.18, 0.04, 0, 1.3], ['Garlic_Hanging_A1_1x1', 0.46, 0.04, 0, 0.7]], [['Hanging_Rail_Metal_Gray_A1_2x1', 0, 0.24, 0, 0.8], ['Garlic_Hanging_A1_1x1', -0.5, 0.04, 0, 0.7], ['Butchered_Meat_Pork_Hung_B1_1x1', -0.14, 0.04, 0, 0.8], ['Hung_Sausages_A2_1x1', 0.14, 0.02, 0, 1.4], ['Butchered_Meat_Beef_Hung_A4_1x1', 0.46, 0.04, 0, 0.75]]);
set('hang-tack', 2, 1, [['Hanging_Rail_Metal_Gray_A1_2x1', 0, 0.24, 0, 0.8], ['Rope_Brown_A3_1x1', -0.46, 0.08, 0, 0.5], ['Horseshoe_Metal_Gray_A_1x1', -0.12, 0.02, 0, 1.1], ['Horseshoe_Metal_Rusty_A_1x1', 0.08, 0.02, 10, 1.1], ['Rope_Brown_A1_1x1', 0.46, 0.08, 0, 0.62]]);
const rack = (...on: Part[]): Part[] => [['Hanging_Rail_Metal_Gray_A1_2x1', 0, 0.24, 0, 0.8], ...on];
set('hang-wares', 2, 1, rack(['Basket_Bin_Wicker_Walnut_A1_1x1', -0.5, 0.06, 0, 0.9], ['Cauldron_Metal_Gray_A_1x1', -0.08, 0.06, 0, 0.5], ['Rope_Brown_A2_1x1', 0.42, 0.06, 0, 0.62]), rack(['Coal_Shovel_Wood_Dark_A_1x1', -0.5, 0.04, 0, 1], ['Bucket_Pail_Metal_Gray_A1_1x1', -0.06, 0.06, 0, 0.8], ['Lantern_Metal_Brass_D2_1x1', 0.42, 0.06, 0, 1.1]));
set('hang-herbs', 2, 1, [['Hanging_Herbs_Wood_Light_B1_2x1', 0, 0, 0, 1.35]], [['Hanging_Herbs_Dried_Wood_Ashen_B2_2x1', 0, 0, 0, 1.35]]);

/** Textures whose tone changed since the full build. */
const TEXTURES_AGAIN = ['floor:wood', 'floor:wood2', 'floor:wood3', 'floor:wood4', 'floor:planks', 'floor:earth', 'floor:brick', 'wall:wood', 'wall:beam', 'wall:post'];

const packs = JSON.parse(readFileSync(PACK_INDEX, 'utf8')) as PackIndex;
const root = packs.roots.core!;
const byName = new Map(packs.files.filter((f) => f.pack === 'core').map((f) => [f.name, f]));
const px = (squares: number) => Math.round(squares * PPU);

const loaded = new Map<string, Promise<{ data: Buffer; w: number; h: number }>>();
/** One picture of the pack at its size and turn, the light things' shadow aside. */
function picture([name, , , turn = 0, size = 1, more = {}]: Part) {
  const key = JSON.stringify([name, turn, size, more]);
  if (!loaded.has(key))
    loaded.set(
      key,
      (async () => {
        const f = byName.get(name);
        if (!f) throw new Error(`No picture named ${name}.`);
        const k = (PPU / PACK_PPS.core) * size;
        let img = sharp(await sharp(join(root, f.path)).ensureAlpha().resize(Math.max(1, Math.round(f.px.w * k)), Math.max(1, Math.round(f.px.h * k)), { kernel: 'lanczos3' }).png().toBuffer());
        if (more.dark) img = sharp(await img.modulate({ brightness: more.dark, saturation: more.dark }).png().toBuffer());
        if (more.tone) img = sharp(await img.modulate({ brightness: more.tone[0], saturation: more.tone[1] }).png().toBuffer());
        if (more.faint) img = sharp(await img.linear([1, 1, 1, more.faint], [0, 0, 0, 0]).png().toBuffer());
        if (more.crop) {
          const [w, h] = more.crop.map(px);
          const m = await img.metadata();
          img = sharp(await img.extract({ left: Math.round((m.width - w) / 2), top: Math.round((m.height - h) / 2), width: w, height: h }).png().toBuffer());
        }
        // (what glows is brighter than all the rest: the rest is made calmer in the end)
        if (more.lit) img = sharp(await img.modulate({ brightness: 1.12, saturation: 1.15 }).png().toBuffer());
        if (turn) img = sharp(await img.rotate(turn, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer());
        const { data, info } = await img.png().toBuffer({ resolveWithObject: true });
        return { data, w: info.width, h: info.height };
      })(),
    );
  return loaded.get(key)!;
}

/** The parts laid together, each over its shadow, then in the art's own tone; cut to what is drawn. */
async function lay(s: SetPiece) {
  const [W, H] = [px(s.w + MARGIN * 2), px(s.h + MARGIN * 2)];
  const layers: OverlayOptions[] = [];
  for (const [i, part] of s.parts.entries()) {
    const p = await picture(part);
    const [left, top] = [Math.round(W / 2 + part[1] * PPU - p.w / 2), Math.round(H / 2 + part[2] * PPU - p.h / 2)];
    if (i && !part[5]?.flat) {
      // (a contact shadow, down and to the right, on what it lies on: the floor's own is drawn by the map)
      const pad = 12;
      const wide = await sharp(p.data).extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
      const alpha = await sharp(wide).extractChannel(3).blur(3).linear(0.62, 0).raw().toBuffer({ resolveWithObject: true });
      const { width, height, channels } = alpha.info;
      const dark = Buffer.alloc(width * height * 4);
      for (let q = 0; q < width * height; q++) dark[q * 4 + 3] = alpha.data[q * channels];
      layers.push({ input: await sharp(dark, { raw: { width, height, channels: 4 } }).png().toBuffer(), left: left - pad + 5, top: top - pad + 7 });
    }
    layers.push({ input: p.data, left, top });
  }
  // (a layer may hang over the canvas: laid on a bigger one first)
  const big = 400;
  const all = await sharp({ create: { width: W + big * 2, height: H + big * 2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers.map((l) => ({ ...l, left: l.left! + big, top: l.top! + big }))).png().toBuffer();
  let img = sharp(all).modulate(GRADE).linear([CONTRAST, CONTRAST, CONTRAST, 1], [CONTRAST_OFFSET, CONTRAST_OFFSET, CONTRAST_OFFSET, 0]);
  img = sharp(await img.png().toBuffer()).modulate({ saturation: CALM.thing.saturation }).linear([...CALM.thing.gain, 1], [0, 0, 0, 0]);
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  // Cut to what is drawn (not its faint shadow).
  let [x0, y0, x1, y1] = [info.width, info.height, 0, 0];
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * 4 + 3] > 60) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
  const cut = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).extract({ left: x0, top: y0, width: w, height: h }).png().toBuffer();
  return { ...s, png: cut, sprite: { w, h, u: PPU, fw: s.w, fh: s.h, cx: info.width / 2 - x0, cy: info.height / 2 - y0 } };
}

const pics: Awaited<ReturnType<typeof lay>>[] = [];
for (const s of SETS) pics.push(await lay(s));
const at = packShelves(pics.map((p) => p.sprite), ATLAS, PAD);
if (at.some((p) => p.a)) throw new Error('The sets do not fit in one sheet.');
const height = Math.ceil((Math.max(...at.map((p, i) => p.y + pics[i].sprite.h)) + PAD) / 4) * 4;
const sheet = await sharp({ create: { width: ATLAS, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(pics.map((p, i) => ({ input: p.png, left: at[i].x, top: at[i].y }))).png().toBuffer();
if (process.argv[2]) {
  await sharp(sheet).flatten({ background: '#5a4a38' }).resize(2000).png().toFile(process.argv[2]);
  process.exit();
}

const sizes = Object.fromEntries(LEVELS.map((l) => [l, 0])) as Record<ArtLevel, number>;
/** Writes a picture in every level, named by what is in it. */
async function write(name: string, made: (level: ArtLevel) => Promise<Buffer>) {
  const ultra = await made('ultra');
  const file = `${name}-${createHash('sha256').update(ultra).digest('hex').slice(0, 10)}.webp`;
  for (const l of LEVELS) {
    const b = l === 'ultra' ? ultra : await made(l);
    if (!existsSync(join(OUT_DIR, atlasAt(file, l)))) writeFileSync(join(OUT_DIR, atlasAt(file, l)), b);
    sizes[l] += b.length;
  }
  return file;
}
const atlas = await write('rooms', (l) => sharp(sheet).resize(ATLAS * ART_LEVELS[l].k, height * ART_LEVELS[l].k, { kernel: 'lanczos3' }).webp({ quality: QUALITY[l], alphaQuality: 90, effort: 5 }).toBuffer());

// Into the index: this build's own, or else the newest there is; an earlier run's sets go out of it first.
const number = (f: string) => Number(/^index-(\d+)\.json$/.exec(f)?.[1] ?? -1);
const from = existsSync(join(OUT_DIR, ART_INDEX)) ? ART_INDEX : readdirSync(OUT_DIR).filter((f) => number(f) < number(ART_INDEX)).sort((a, b) => number(b) - number(a))[0];
const index = JSON.parse(readFileSync(join(OUT_DIR, from), 'utf8')) as ArtIndex;
const old = index.atlases.findIndex((a) => a.startsWith('rooms-'));
if (old >= 0) {
  index.sprites = index.sprites.filter((s) => s.a !== old);
  index.atlases.splice(old, 1);
}
for (const s of SETS) delete index.things[s.key];
index.atlases.push(atlas);
pics.forEach((p, i) => {
  (index.things[p.key] ??= []).push(index.sprites.length);
  index.sprites.push({ a: index.atlases.length - 1, x: at[i].x, y: at[i].y, ...p.sprite });
});
const mapping = JSON.parse(readFileSync(MAPPING_FILE, 'utf8')) as Mapping;
const refs = new Map(packs.files.map((f) => [`${f.pack}:${f.path}`, f]));
for (const key of TEXTURES_AGAIN) {
  const t = mapping.textures![key];
  const made = await loadTexture(root, refs.get(t.file)!, t, (t.over ?? []).map((r) => join(root, refs.get(r)!.path)));
  index.textures![key] = { file: await write(`tex-${key.replace(/[^a-z]+/g, '-')}`, async (l) => made.files[l]), ...made.tex };
}
writeFileSync(join(OUT_DIR, ART_INDEX), JSON.stringify(index));
console.log(`${pics.length} set pieces, ${ATLAS} × ${height}: ${atlas}; ${ART_INDEX} (from ${from}); ${LEVELS.map((l) => `${l} ${(sizes[l] / 1024 / 1024).toFixed(2)} MB`).join(', ')}`);
