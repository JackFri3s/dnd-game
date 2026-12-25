// Builds the sheet of pictures for the fight's effects (client/src/board/fx/): weapons, flames,
// lightning, smoke, blood, magic circles. One WebP in two sizes (sharp for the Main Screen and
// computers, half for phones), downloaded only when a fight starts. It is added to the art index:
// the atlases and textures stay as they are, and nothing that is there is overwritten.
//
//   node --experimental-strip-types scripts/art/effects.ts
//
// Run it after scripts/art/build.ts (or alone, when only the effects change). Needs the same pack index.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { ART_INDEX, atlasAt, type ArtIndex } from '../../shared/art.ts';
import { PACK_INDEX, type PackIndex } from './index.ts';
import { OUT_DIR } from './build.ts';
import { packShelves } from './pack.ts';

const WIDTH = 3072;
const PAD = 6;

interface Pick {
  /** The end of the picture's path in the pack. */
  file: string;
  /** Its longest side in the sheet, in pixels. */
  size: number;
  /** Turned this many degrees (clockwise), so that every weapon points up. */
  turn?: number;
  /** Its dark lines made light (to be tinted). */
  negate?: boolean;
  /** Without colour (to be tinted). */
  grey?: boolean;
}

const W = 'Combat/Weapons/';
const list = (names: string[], pick: (n: string) => [key: string, file: string], size: number, more: Partial<Pick> = {}): [string, Pick][] => names.map((n) => [pick(n)[0], { file: pick(n)[1], size, ...more }]);

/** Every picture by the name the effects use. */
const PICTURES: Record<string, Pick> = Object.fromEntries<Pick>([
  // Weapons, pointing up, the hand at the bottom.
  ['longsword', { file: `${W}Swords/Longswords/Longsword_A_01_1x2`, size: 190 }],
  ['shortsword', { file: 'Shortsword_A_01_1x1', size: 150 }],
  ['greatsword', { file: 'Greatsword_A_01_1x2', size: 220 }],
  ['rapier', { file: 'Rapier_A_01_1x1', size: 180 }],
  ['scimitar', { file: 'Scimitar_A_01_1x1', size: 160 }],
  ['sickle', { file: 'Sickle_A_01_1x1', size: 140 }],
  ['battleaxe', { file: 'Battleaxe_A_01_1x1', size: 190 }],
  ['greataxe', { file: 'Greataxe_A_01_1x2', size: 210 }],
  ['handaxe', { file: 'HandAxe_A_01_1x1', size: 130 }],
  ['club', { file: 'Club_A_01_1x1', size: 140 }],
  ['greatclub', { file: 'Greatclub_A_01_1x2', size: 180 }],
  ['hammer', { file: 'Light_Hammer_A_01_1x1', size: 130 }],
  ['warhammer', { file: 'Warhammer_A_01_1x1', size: 190 }],
  ['maul', { file: 'Maul_A_01_1x2', size: 200 }],
  ['warpick', { file: 'WarPick_A_01_1x1', size: 160 }],
  ['mace', { file: 'Mace_A_01_1x1', size: 160 }],
  ['morningstar', { file: 'Morningstar_A_01_1x1', size: 160 }],
  ['staff', { file: 'Quarterstaff_A_01_1x2', size: 210 }],
  ['spear', { file: 'Spear_A_01_1x2', size: 230 }],
  ['glaive', { file: 'Glaive_A_01_1x2', size: 260 }],
  ['halberd', { file: 'Halberd_A_01_1x2', size: 260 }],
  ['pike', { file: 'Pike_A_01_1x3', size: 270 }],
  ['lance', { file: 'Lance_A_01_1x2', size: 250, turn: 25 }],
  ['trident', { file: 'Trident_A_01_1x2', size: 230 }],
  ['javelin', { file: 'Javelin_A_01_1x2', size: 200 }],
  ['dagger', { file: 'Dagger_A_01_1x1', size: 110 }],
  ['flail', { file: 'Flail_A_01_1x1', size: 170 }],
  ['longbow', { file: 'Longbow_A_01_1x2', size: 200, turn: 90 }],
  ['shortbow', { file: 'Shortbow_A_02_1x1', size: 170, turn: 135 }],
  ['crossbow', { file: 'Crossbow_Light_A_01_1x1', size: 180 }],
  ['crossbow2', { file: 'Crossbow_Heavy_A_01_1x2', size: 200, turn: -28 }],
  ['handbow', { file: 'Hand_Crossbow_A_01_1x1', size: 120, turn: 117 }],
  ['pistol', { file: 'Pistol_Wood_Ashen_A_1x1', size: 110, turn: 90 }],
  ['musket', { file: 'Musket_Wood_Ashen_A_2x1', size: 200, turn: -90 }],
  ['arrow', { file: 'Arrows/Arrow_A_02_1x1', size: 130, turn: 34 }],
  ['bolt', { file: 'Bolts/Crossbow_Bolt_A_01_1x1', size: 80 }],
  ['shield', { file: 'Shield_Metal_01_A2_1x1', size: 140 }],
  ['boulder', { file: 'Mountain/!Wilderness/Decor/Rocks/Stones/Stone_Slate_A1_1x1', size: 120 }],
  // Fire, laid over each other as light.
  ...list(['9', '10', '11', '13', '14', '15', '2', '5', '7', '8'], (n) => [`fire${n}`, `Fire_Red_A${n}_1x1`], 128),
  ...list(['43', '45', '46', '47'], (n) => [`fire${n}`, `Fire_Red_A${n}_2x2`], 200),
  ...list(['4', '12'], (n) => [`solo${n}`, `Fire_Red_Solo_A${n}_1x1`], 128),
  ...list(['3', '8'], (n) => [`small${n}`, `Fire_Red_Small_A${n}_1x1`], 112),
  ...list(['1', '2', '3', '5'], (n) => [`imp${n}`, `Fire_Red_Template_Impact_B${n}_`], 260),
  ...list(['6', '7'], (n) => [`imp${n}`, `Fire_Red_Template_Impact_B${n}_`], 460),
  ['area7', { file: 'Fire_Red_Area_A7_2x2', size: 480 }],
  ['sph20', { file: 'Fire_Red_Template_Sphere_20ft_C1', size: 860 }],
  ['ring15', { file: 'Fire_Red_Template_Circle_15ft_A1', size: 560 }],
  ['cone', { file: 'Fire_Red_Template_Cone_10ft_Thin_A2', size: 150 }],
  ['cone30', { file: 'Fire_Red_Template_Cone_30ft_B1', size: 620 }],
  ['line30', { file: 'Fire_Red_Template_Line_20ft_A1', size: 640 }],
  ['blastA', { file: 'Blast_Mark_A1_2x2', size: 560 }],
  ['blastB', { file: 'Blast_Mark_B1_2x2', size: 240 }],
  ['blastD', { file: 'Blast_Mark_Debris_B1_2x2', size: 420 }],
  // Lightning and magic circles, white: tinted in the game.
  ...list(['1', '3', '4'], (n) => [`zap${n}`, `Lightning_White_Template_Impact_A${n}_`], 340),
  ...list(['1', '4', '5', '12'], (n) => [`spark${n}`, `Lightning_White_Spark_A${n}_`], 200),
  ['bolt1', { file: 'Lightning_White_Template_Line_30ft_A1', size: 620 }],
  ['bolt2', { file: 'Lightning_White_Template_Line_40ft_A1', size: 620 }],
  ['bolt3', { file: 'Lightning_White_Template_Line_30ft_A2', size: 620 }],
  ['zapcone', { file: 'Lightning_White_Template_Cone_30ft_A1', size: 560 }],
  ['zaparea', { file: 'Lightning_White_Template_Area_A1', size: 560 }],
  ...list(['1', '4'], (n) => [`hoop${n}`, `Lightning_White_Ring_A${n}_`], 360),
  ...list(['1', '5', '7'], (n) => [`arc${n}`, `Lightning_White_Arc_A${n}_`], 190),
  ['fork2', { file: 'Lightning_White_Forking_A2', size: 300 }],
  ...list(['A', 'B', 'F', 'G'], (n) => [`circ${n}`, `MagicCircle_Arcane_White_${n}_`], 400),
  // Smoke and dust.
  ...list(['6', '9', '13', '19'], (n) => [`smd${n}`, `Smoke_Large_Dark_A${n}_`], 300),
  ...list(['12', '14', '16'], (n) => [`puff${n}`, `Smoke_Small_Light_A${n}_`], 220, { grey: true }),
  ...list(['12', '15'], (n) => [`cloud${n}`, `Smoke_Large_Light_A${n}_`], 340, { grey: true }),
  // Ice, webs and vines.
  ...list(['1', '2', '3', '5', '8'], (n) => [`ice${n}`, `Crystal_White_Cluster_A${n}_`], 180),
  ['web1', { file: 'Spiderweb_Black_A14_1x1', size: 260, negate: true }],
  ['web2', { file: 'Spiderweb_Black_A15_1x1', size: 260, negate: true }],
  ...list(['10', '16', '20', '21'], (n) => [`vine${n}`, `Tendril_Vine_Green1_Large_Thorny_A${n}_`], 190),
  // Blood, and the marks of what made it.
  ...list(['1', '2', '3', '4', '5', '6', '7'], (n) => [`spl${n}`, `Gore/Blood/Blood_Splatter_A${n}_`], 150),
  ...list(['2', '6', '10'], (n) => [`pud${n}`, `Gore/Blood/Blood_Puddle_A${n}_`], 220),
  ['cut', { file: 'Slash/Body_Slash_Wound_A4_Blood_Red_Overlay_1x1', size: 56 }],
]);

/** One picture, turned, cut to what is drawn and made as big as asked. */
async function load(path: string, p: Pick) {
  let img = sharp(path).ensureAlpha();
  if (p.negate) img = sharp(await img.negate({ alpha: false }).png().toBuffer());
  if (p.grey) img = sharp(await img.greyscale().toColourspace('srgb').png().toBuffer());
  if (p.turn) img = sharp(await img.rotate(p.turn, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer());
  const { data, info } = await sharp(await img.png().toBuffer())
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 6 })
    .png()
    .toBuffer({ resolveWithObject: true });
  const k = Math.min(1, p.size / Math.max(info.width, info.height));
  const [w, h] = [Math.max(2, Math.round((info.width * k) / 2) * 2), Math.max(2, Math.round((info.height * k) / 2) * 2)];
  return { png: await sharp(data).resize(w, h, { kernel: 'lanczos3', fit: 'fill' }).png().toBuffer(), w, h };
}

const packs = JSON.parse(readFileSync(PACK_INDEX, 'utf8')) as PackIndex;
const root = packs.roots.core!;
const pics: { name: string; png: Buffer; w: number; h: number }[] = [];
for (const [name, p] of Object.entries(PICTURES)) {
  // (the plain one, not a copy of it with blood, snow…)
  const file = packs.files.filter((f) => f.pack === 'core' && f.path.includes(p.file)).sort((a, b) => a.path.length - b.path.length || (a.path < b.path ? -1 : 1))[0];
  if (!file) throw new Error(`No picture for ${name} (${p.file}).`);
  pics.push({ name, ...(await load(join(root, file.path), p)) });
}
const at = packShelves(pics, WIDTH, PAD);
if (at.some((p) => p.a)) throw new Error('The effects do not fit in one sheet.');
const height = Math.ceil((Math.max(...at.map((p, i) => p.y + pics[i].h)) + PAD) / 4) * 4;
const png = await sharp({ create: { width: WIDTH, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite(pics.map((p, i) => ({ input: p.png, left: at[i].x, top: at[i].y })))
  .png()
  .toBuffer();
const full = await sharp(png).webp({ quality: 82, alphaQuality: 85, effort: 5 }).toBuffer();
const half = await sharp(png).resize(WIDTH / 2, height / 2, { kernel: 'lanczos3' }).webp({ quality: 78, alphaQuality: 80, effort: 5 }).toBuffer();
const file = `fx-${createHash('sha256').update(full).digest('hex').slice(0, 10)}.webp`;
writeFileSync(join(OUT_DIR, file), full);
writeFileSync(join(OUT_DIR, atlasAt(file, 'medium')), half);

// Into the index: this build's own, or else the newest there is under the new name.
const number = (f: string) => Number(/^index-(\d+)\.json$/.exec(f)?.[1] ?? -1);
const from = existsSync(join(OUT_DIR, ART_INDEX)) ? ART_INDEX : readdirSync(OUT_DIR).sort((a, b) => number(b) - number(a))[0];
const index = JSON.parse(readFileSync(join(OUT_DIR, from), 'utf8')) as ArtIndex;
index.fx = { file, w: WIDTH, h: height, at: Object.fromEntries(pics.map((p, i) => [p.name, [at[i].x, at[i].y, p.w, p.h] as [number, number, number, number]])) };
writeFileSync(join(OUT_DIR, ART_INDEX), JSON.stringify(index));
const mb = (b: Buffer) => `${(b.length / 1024 / 1024).toFixed(2)} MB`;
console.log(`${pics.length} effect pictures, ${WIDTH} × ${height}: ${file} ${mb(full)}, half size ${mb(half)}; ${ART_INDEX} (from ${from})`);
