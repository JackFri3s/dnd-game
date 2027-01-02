// Pictures from the art packs: what the game asks for and how the built art is described.
//
// The pictures themselves are never in the repository: scripts/art/ builds them into a few
// atlases (big images holding many pictures) plus an index (this file's `ArtIndex`), which are
// served only to people in a game (see docs/ART.md). Without them the map keeps its drawn shapes.
//
// Everything here is shared by the build scripts and the screens, so both agree on names.

/** One picture inside an atlas. */
export interface ArtSprite {
  /** Which atlas (index into `ArtIndex.atlases`). */
  a: number;
  /** Where it is in the sharpest atlas, in pixels (the other levels are scaled by their `k`). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its own pixels per 5 ft square in the sharp atlas (the index's `ppu`, less for very big creatures). */
  u: number;
  /** The space it stands for, in 5 ft squares (a Large token: 2 × 2; a bed: 1 × 2). */
  fw: number;
  fh: number;
  /** The middle of that space inside the picture, in sharp-atlas pixels (tokens: weapons stick out). */
  cx: number;
  cy: number;
}

/**
 * A repeating picture (grass, floorboards, roof shingles, a wall's planks), in a small file of
 * its own: drawn as a pattern, so it covers any shape at any size. Laid with its rows along x
 * (roof shingles: the eave's row at the bottom; walls: the wall running along x).
 */
export interface ArtTexture {
  /** The sharpest file; the other levels are next to it (see `atlasAt`). */
  file: string;
  /** One tile's size in map units (5 ft squares). */
  w: number;
  h: number;
}

/** The art index: atlases, pictures, and which pictures can show each thing. */
export interface ArtIndex {
  version: 1;
  /** Shown in the game whenever the art is used (the packs ask for it). */
  credit: string;
  /** Pixels per 5 ft square in the sharpest atlases (the other levels: times their `k`). */
  ppu: number;
  /** Atlas file names at the sharpest level (the other levels: see `atlasAt`). */
  atlases: string[];
  sprites: ArtSprite[];
  /** Thing key (see below) → the pictures it can use (variants), by sprite number. */
  things: Record<string, number[]>;
  /** Texture key (see TEXTURES) → its repeating picture. Older indexes have none. */
  textures?: Record<string, ArtTexture>;
  /** The pictures of the fight's effects, on one sheet of their own. Older indexes have none. */
  fx?: ArtEffects;
}

/** The effects' sheet (scripts/art/effects.ts): downloaded when a fight starts, half its size on phones ('medium'). */
interface ArtEffects {
  file: string;
  w: number;
  h: number;
  /** Each picture's place on the sharp sheet: x, y, width, height. */
  at: Record<string, [number, number, number, number]>;
}

/** Squares a creature of each size takes (Tiny and Small creatures still get one square). */
export const SIZE_SQUARES: Record<string, number> = { Tiny: 1, Small: 1, Medium: 1, Large: 2, Huge: 3, Gargantuan: 4 };

/**
 * The name of the art index this build of the game reads. A new art build that looks different
 * gets a new name, so screens still running the old game keep reading the old index and atlases.
 */
export const ART_INDEX = 'index-23.json';

export const ART_CREDIT = 'Map art and tokens from Forgotten Adventures, www.forgotten-adventures.net';

/**
 * Graphics quality: each device downloads the art at one level (chosen in Settings, or picked
 * automatically from the device). The index describes the sharpest level ('ultra'); the others
 * are the same atlases and textures scaled down by `k`, saved next to them with a suffix.
 */
export type ArtLevel = 'low' | 'medium' | 'high' | 'ultra';
export const ART_LEVELS: Record<ArtLevel, { suffix: string; k: number }> = {
  ultra: { suffix: '', k: 1 },
  high: { suffix: '.hi', k: 0.75 },
  medium: { suffix: '.sd', k: 0.5 },
  low: { suffix: '.lo', k: 0.25 },
};
/** The next lighter level (null: there is none). */
export const lighterLevel = (level: ArtLevel): ArtLevel | null => (({ ultra: 'high', high: 'medium', medium: 'low', low: null }) as const)[level];
/** Whether this is the browser built into a TV (or a stick or box in it), by what it says it is. */
export const isTvBrowser = (agent: string) => /\b(smart-?tv|smarttv|tizen(?!.*mobile)|web0s|webos|netcast|hbbtv|bravia|google ?tv|android ?tv|apple ?tv|crkey|aft[a-z]{1,4}\d?|roku|viera|aquos|philipstv|vidaa|hisense)\b/i.test(agent);
export const isArtLevel = (v: unknown): v is ArtLevel => typeof v === 'string' && v in ART_LEVELS;

/** The file of an atlas or texture at a level (`x.webp` → `x.hi.webp`…). */
export const atlasAt = (file: string, level: ArtLevel) => (ART_LEVELS[level].suffix ? file.replace(/\.webp$/, `${ART_LEVELS[level].suffix}.webp`) : file);

/** The light (medium) atlas file for a sharp one. */
export const lightAtlas = (file: string) => atlasAt(file, 'medium');

/**
 * The level a device gets when its owner leaves Settings on Automatic. The Main Screen, tablets
 * and computers with sharp screens get the sharpest art; phones by how sharp their screen is and,
 * where the browser tells, how much memory they have (`memory` in GB, undefined if unknown).
 * The sharpest art takes about 500 MB unpacked, more than the browser in a TV can spare.
 */
export function autoArtLevel(d: { mainScreen: boolean; minSide: number; dpr: number; memory?: number; tv?: boolean }): ArtLevel {
  if (d.tv) return (d.memory ?? 2) >= 4 ? 'high' : 'medium';
  if (d.mainScreen) return d.memory !== undefined && d.memory <= 2 ? 'medium' : 'ultra';
  if (d.memory !== undefined && d.memory <= 2) return 'low';
  if (d.minSide >= 700) return d.dpr >= 2 ? 'ultra' : 'high';
  if (d.dpr >= 3 && (d.memory === undefined || d.memory >= 4)) return 'high';
  return 'medium';
}

// ---------------------------------------------------------------------------
// Thing keys: how the game names what it wants a picture for
// ---------------------------------------------------------------------------

/** Furniture kinds the generators and the editor place (see shared/buildings.ts, generate.ts). */
export const FURNITURE_KINDS = [
  'table', 'long table', 'counter', 'bar', 'workbench', 'desk', 'chair', 'bed', 'chest', 'barrel', 'millstone', 'urn',
  'crate', 'sack', 'shelf', 'rack', 'hearth', 'oven', 'forge', 'anvil', 'altar', 'pew', 'throne', 'hay', 'stall',
  'sarcophagus', 'bones', 'rubble',
  // Under the ground (shared/dungeons.ts).
  'body', 'skeleton', 'weapons', 'shield', 'cage', 'torture rack', 'treasure', 'hoard', 'bedroll', 'campfire', 'brazier',
  'candles', 'log', 'tent', 'cart', 'ore', 'tools', 'beam', 'circle', 'mushroom', 'fungus', 'crystal', 'nest', 'niche', 'grate', 'junk',
  'sconce', 'cobweb', 'planks',
  // Outdoors (shared/settle.ts): in the streets, yards and markets.
  'market stall', 'farm cart', 'bench', 'trough', 'clothes line', 'sign', 'firewood', 'wheelbarrow', 'lean-to',
  'small stall', 'wagon', 'handcart', 'goods', 'bucket', 'lamp post',
  // More of what stands about a village (shared/pieces.ts).
  'basket', 'ladder', 'coop', 'plant pot', 'pottery', 'sign board', 'grindstone', 'farm tools', 'fishing net', 'fish basket',
  'beehive', 'milk churn', 'scarecrow', 'water butt', 'covered barrel',
  // Rooms furnished by purpose (shared/rooms.ts): seats at the bar, cupboards and side tables
  // with things on them, the forge's helpers, and heaps of stores (a 2×2 corner heap, a 2×1 run).
  // ('barrels' and 'crates', rows of them, are drawn one picture a square.)
  'stool', 'cupboard', 'side table', 'wine rack', 'keg', 'cauldron', 'bellows', 'quench', 'tool rack', 'coal', 'heap', 'stores',
  // An inn's common room (shared/tavern.ts): chairs by the fire, low partitions between booths.
  'armchair', 'partition',
  // In homes (shared/rooms.ts): what one sleeps, dresses, washes and spins by.
  'wardrobe', 'nightstand', 'washstand', 'cradle', 'spinning wheel', 'loom',
  // Saddles on their stands, armour on its stand, tall candles in a temple or a hall.
  'saddle stand', 'armor stand', 'candle stand',
  // Where people learn a craft (shared/village/schools.ts, the library's rooms).
  'training dummy', 'archery target', 'quiver', 'orb', 'magic circle', 'bookshelf', 'stage', 'lute', 'harp', 'drum', 'mushrooms', 'herbs',
  // A lantern on a crate, a mill's hoist over its trapdoor, a temple's font.
  'lantern', 'hoist', 'font',
  // Life: animals and townsfolk standing about (pictures only: they don't block anyone).
  'chicken', 'cat', 'dog', 'goat', 'pig', 'sheep', 'horse', 'ox', 'townsfolk',
] as const;

/** Map things outside furniture. */
export const MAP_THINGS = [
  'tree', 'tree-small', 'rock', 'well', 'market-stall', 'column', 'statue', 'rug', 'debris',
  // Scattered over the grass (drawing only: they never block anything).
  'tuft', 'grass', 'fern', 'bush', 'flowers', 'stump', 'agave',
  // Small things scattered thick over the ground: pebbles, fallen leaves, twigs, little flowers,
  // and loose stones on dungeon floors.
  'pebbles', 'leaves', 'twig', 'flower-small', 'rubble-small',
  // Ways in and out drawn as things: a hole in the rock, a trapdoor.
  'cave-mouth', 'trapdoor',
  // Trees of other countries (TreeKind in shared/places.ts; the rest fall back to these or 'tree').
  'tree-pine', 'tree-dead', 'tree-charred', 'tree-palm', 'tree-fey', 'mushroom-giant',
  // Built things: posts at the corners and joins of wooden walls, doors and windows in the walls.
  'post-wood', 'post-stone', 'door-wood', 'door-stone', 'window', 'stairs-wood', 'stairs-stone',
  // Gardens and yards: crops, carts, and things kept against outside walls.
  'crop', 'cart', 'wheelbarrow', 'firewood', 'lean-to', 'hay',
  // Bridges (map/bridges.ts): plank pieces laid one after another (3 squares across, 1 along) in
  // walnut or weathered grey (ashen) wood; log pieces for footbridges: an end (the path's earth spilling off it to
  // the left, turned for the far end), long and short middles (4 squares across).
  'bridge-plank', 'bridge-plank-ashen', 'bridge-log-end', 'bridge-log-long', 'bridge-log-short',
  // Roofs: stone chimneys and their smoke.
  'chimney', 'smoke',
  // Along streams (client/src/map/stream.ts): cattails among the reeds, mossy stones, foam, a fallen log.
  'reeds', 'stone', 'foam', 'log',
  // Small things drawn on furniture from the seed, never stored (client/src/map/clutter.ts):
  // mugs, plates and food along a bar or counter, tools on a workbench, coal and slag on the
  // floor round a forge.
  'top-bar', 'top-tools', 'coal-bits', 'top-mug',
  // Hams and sausages hung from the beams by a kitchen's oven; what's being made on its counters.
  'top-hung', 'top-kitchen',
  // A chair knocked over, now and then in place of one (drawn only).
  'chair-fallen', 'floor-litter',
  // The walls round towns and villages (client/src/map/rampart.ts): blocks of the battlements, steps,
  // the gate's parts; trunks of a log wall; what the guards keep up there; what grows and lies at its foot.
  'wall-merlon', 'wall-merlon-worn', 'wall-block', 'wall-block-worn', 'wall-stairs', 'wall-door', 'wall-portcullis', 'wall-winch',
  'wall-spike', 'wall-post', 'wall-log', 'wall-log-gate', 'wall-ladder', 'wall-stakes',
  'wall-brazier', 'wall-rack', 'wall-ballista', 'wall-cauldron', 'wall-spear', 'wall-shield', 'wall-quiver', 'wall-flag',
  'wall-ivy', 'wall-moss', 'wall-rubble',
] as const;

/**
 * Repeating pictures (see ArtTexture). `ground:*` cover open land, `floor:*` the floor materials
 * (shared/places.ts FloorMaterial), `roof:*` the roof kinds, `field:*` the crops, `wall:*` the
 * walls (laid along each wall line), `rock:*` the solid rock around caves and dungeons.
 */
export const TEXTURES = [
  'ground:grass', 'ground:wild', 'ground:dirt', 'ground:water', 'ground:cobble',
  // Rough wild grass (`ground:wild`) away from the houses; patches of drier grass; the trodden edge of the dirt; a second dirt in patches.
  'ground:grass2', 'ground:worn', 'ground:dirt2',
  // A second laying of cobbles, for re-laid patches in the squares.
  'ground:cobble2',
  // Dry country: sand and wind-rippled sand (they are also the snow, see client/src/board/coat.ts).
  'ground:sand', 'ground:ripple',
  'floor:wood', 'floor:stone', 'floor:flag', 'floor:earth', 'floor:tile', 'floor:cave', 'floor:planks',
  // Wide boards (a second wooden floor, so rooms side by side read apart).
  'floor:wood2',
  // Herringbone boards (now and then a room, as the references' alcoves).
  'floor:wood3',
  // Parquet, square panels of short boards (a fine place's common room).
  'floor:wood4',
  // Brick laid herringbone (kitchens).
  'floor:brick',
  'roof:wood', 'roof:slate', 'roof:thatch', 'roof:tile-red', 'roof:tile-brown',
  'field:soil', 'field:green', 'field:gold',
  'wall:wood', 'wall:stone', 'wall:dungeon', 'wall:low', 'wall:fence', 'wall:town', 'wall:post',
  // Thick stone outside walls with timber posts (inns), stones whole, outline and all.
  'wall:frame',
  // One dark timber beam: walls between rooms and booths' partitions.
  'wall:beam',
  'rock:cave', 'rock:dungeon',
] as const;

export const furnitureKey = (kind: string) => `furniture:${kind}`;
export const monsterKey = (index: string) => `monster:${index}`;
export const npcKey = (group: string) => `npc:${group}`;
/** An adventurer: species and class, either may be '*' (any). */
export const playerKey = (species: string, cls: string) => `player:${species}:${cls}`;


/** Groups of townsfolk with their own look, from the jobs the generators give people. */
export const NPC_GROUPS: [group: string, role: RegExp][] = [
  ['innkeeper', /innkeeper|barkeep|tavern|server/],
  ['blacksmith', /smith/],
  ['priest', /priest|acolyte|cleric|monk|nun/],
  ['healer', /healer|herbalist|doctor/],
  ['merchant', /merchant|trader|peddler|shop/],
  ['noble', /noble|lord|lady|elder|mayor/],
  ['guard', /guard|captain|soldier|watch/],
  ['farmer', /farm|shepherd|miller/],
  ['stablehand', /stable/],
  ['hunter', /hunter|woodcutter|lumberjack|trapper/],
  ['fisher', /fish|ferry/],
  ['miner', /miner/],
  ['bard', /bard|minstrel|singer/],
  ['traveller', /travel|pilgrim|storyteller/],
  ['thief', /thief|cutpurse|smuggler/],
  ['child', /child|kid|orphan/],
  ['villager', /./],
];

/** The look group for a person's job ("captain of the guard" → guard). */
export function npcGroup(role: string): string {
  const r = role.toLowerCase();
  return NPC_GROUPS.find(([, re]) => re.test(r))?.[0] ?? 'villager';
}

// ---------------------------------------------------------------------------
// Choosing a variant: the same on every screen
// ---------------------------------------------------------------------------

/** A 32-bit hash of a text and a number (FNV-1a, then mixed). */
export function hashKey(text: string, seed = 0): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x45d9f3b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Which of `n` variants a thing uses: worked out from the map's seed and something that stays put
 * (where the thing is, or a token's id), so every screen and every visit shows the same picture.
 */
export function pickVariant(n: number, seed: number, salt: string): number {
  if (n <= 1) return 0;
  return hashKey(salt, seed) % n;
}

/** Where a thing is, as a salt for `pickVariant` (rounded, so tiny float noise doesn't change it). */
export const placeSalt = (x: number, y: number) => `${Math.round(x * 10)},${Math.round(y * 10)}`;

// ---------------------------------------------------------------------------
// Checking an index (it comes from storage: never trust its shape)
// ---------------------------------------------------------------------------

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Picture files are plain file names (they are put into URLs). */
const isFile = (a: unknown): a is string => typeof a === 'string' && /^[\w.-]{1,80}\.webp$/.test(a) && !a.startsWith('.');

/** The index if it has the right shape (bad sprites and links are dropped), else null. */
export function parseArtIndex(data: unknown): ArtIndex | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Partial<ArtIndex>;
  if (d.version !== 1 || !isNum(d.ppu) || d.ppu <= 0 || !Array.isArray(d.atlases) || !Array.isArray(d.sprites) || !d.things || typeof d.things !== 'object') return null;
  // Atlas names are plain file names (they are put into URLs).
  if (!d.atlases.every(isFile)) return null;
  const sprites = d.sprites.map((s) =>
    s && isNum(s.a) && s.a >= 0 && s.a < d.atlases!.length && [s.x, s.y, s.w, s.h, s.u, s.fw, s.fh, s.cx, s.cy].every(isNum) && s.w > 0 && s.h > 0 && s.u > 0 && s.fw > 0 && s.fh > 0 ? s : null,
  );
  const things: Record<string, number[]> = {};
  for (const [key, list] of Object.entries(d.things)) {
    if (!Array.isArray(list)) continue;
    const ok = list.filter((i) => Number.isInteger(i) && i >= 0 && i < sprites.length && sprites[i]);
    if (ok.length) things[key] = ok;
  }
  // Textures: a bad one is left out (the map draws that kind of thing as before).
  const textures: Record<string, ArtTexture> = {};
  if (d.textures && typeof d.textures === 'object') {
    for (const [key, t] of Object.entries(d.textures)) {
      if (t && isFile(t.file) && isNum(t.w) && isNum(t.h) && t.w > 0 && t.h > 0 && t.w <= 100 && t.h <= 100) textures[key] = { file: t.file, w: t.w, h: t.h };
    }
  }
  // The effects: a bad picture is left out (the game paints its own).
  const f = d.fx;
  const fx: ArtEffects | null = f && isFile(f.file) && isNum(f.w) && isNum(f.h) && f.w > 0 && f.h > 0 && f.at && typeof f.at === 'object'
    ? { file: f.file, w: f.w, h: f.h, at: Object.fromEntries(Object.entries(f.at).filter(([, p]) => Array.isArray(p) && p.length === 4 && p.every(isNum) && p[0] >= 0 && p[1] >= 0 && p[2] > 0 && p[3] > 0 && p[0] + p[2] <= f.w && p[1] + p[3] <= f.h)) }
    : null;
  return {
    version: 1,
    credit: typeof d.credit === 'string' ? d.credit.slice(0, 200) : ART_CREDIT,
    ppu: d.ppu,
    atlases: d.atlases,
    // Bad sprites are kept as empty slots so the numbers in `things` still line up.
    sprites: sprites.map((s) => s ?? { a: 0, x: 0, y: 0, w: 0, h: 0, u: 1, fw: 1, fh: 1, cx: 0, cy: 0 }),
    things,
    ...(Object.keys(textures).length ? { textures } : {}),
    ...(fx ? { fx } : {}),
  };
}
