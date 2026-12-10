// Places under the ground: natural caves, mines, crypts, dungeon halls, cult temples, bandit
// hideouts, flooded ruins, sewers, goblin warrens, dragon lairs, the Underdark, lava and ice caves.
//
// One generator makes them all, on the grid (one cell = one 5 ft square):
//  1. rooms: built ones (square or round, tiled floors, straight walls on grid lines) and rough
//     chambers (noisy ellipses of bare rock);
//  2. joined up (a tree of nearest rooms plus a few loops) by built corridors or by rough,
//     wandering tunnels; a tunnel meets a built room through a short built passage, so the
//     room keeps its straight walls and gets a proper doorway;
//  3. rough parts smoothed, only floor where two squares by two fit (every passage lets a
//     creature through), one connected whole;
//  4. the outline traced round the floor: built parts stay on grid lines, rough parts are
//     pushed out into the rock and rounded off (never into the floor, so every square that was
//     open can still be walked square by square). The same outline is drawn and is the walls;
//  5. each room dressed for what it is (tombs, a guard room, a camp, a hoard...), with fights
//     long over, fallen rubble, pools, pits and rocks placed so that nothing gets cut off;
//  6. monsters that suit the place and the party's level.
// Everything comes from the seed: the DM's preview is exactly what the server makes.

import { dist, type Point } from './geometry.ts';
import { biomeOf } from './biomes.ts';
import { makeNoise, makeRng, type Rng } from './random.ts';
import type { Entrance, Feature, FloorMaterial, Place, PlaceContext, PuddleKind } from './places.ts';
import { blob, r2, rockOn, simplify, traceOutlines } from './shapes.ts';
import type { UndergroundKind } from './underground.ts';

export type GeneratedUnderground = Omit<Place, 'id' | 'parentId' | 'parentEntranceId'>;
type Wall = number[];

// ---------------------------------------------------------------------------
// What each kind of place is like
// ---------------------------------------------------------------------------

interface Style {
  /** A cave (rough rock) rather than a dungeon (built), for the rest of the game. */
  natural: boolean;
  /** How many rooms, small / medium / large. */
  rooms: [number, number, number];
  /** Share of the rooms that are built (the rest are rough chambers). */
  built: number;
  round: number;
  roomSize: [number, number];
  chamber: [number, number];
  /** Share of the links between two built rooms that are rough tunnels (natural places: all). */
  roughLinks: number;
  tunnelR: [number, number];
  corridor: number[];
  /** Extra links beyond the tree (loops), as a share of the rooms. */
  loops: number;
  /** The way in: a tunnel from the edge of the map, or stairs in the first room. */
  entry: 'edge' | 'stairs';
  floor: FloorMaterial;
  rough: FloorMaterial;
  doors: number;
  roles: string[];
  first: string;
  deep: string;
  /** Chance a room shows a fight long over (bodies, bones, broken weapons, blood). */
  aftermath: number;
  /** Chance part of a room has fallen in (rubble). */
  collapse: number;
  monsters: [string, number][];
  names: string[];
  /** The deepest room is a great cavern (a dragon's). */
  bigDeep?: boolean;
}

const UNDEAD: [string, number][] = [['skeleton', 0.25], ['zombie', 0.25], ['ghoul', 1], ['shadow', 0.5], ['specter', 1], ['ghast', 2], ['wight', 3], ['wraith', 5]];

const STYLES: Record<UndergroundKind, Style> = {
  dungeon: {
    natural: false, rooms: [5, 8, 12], built: 0.9, round: 0.2, roomSize: [5, 10], chamber: [7, 11], roughLinks: 0.6, tunnelR: [1.15, 1.6], corridor: [2, 2, 1], loops: 0.2,
    entry: 'stairs', floor: 'flag', rough: 'cave', doors: 0.5,
    roles: ['guard', 'cells', 'store', 'battle', 'torture', 'barracks', 'treasury', 'collapsed', 'library'], first: 'entry', deep: 'treasury', aftermath: 0.35, collapse: 0.3,
    monsters: [['kobold-warrior', 0.125], ['goblin-warrior', 0.25], ['bandit', 0.125], ['hobgoblin-warrior', 0.5], ['gnoll-warrior', 0.5], ['bugbear-warrior', 1], ['gargoyle', 2], ['minotaur-of-baphomet', 3], ['hobgoblin-captain', 3], ['troll', 5]],
    names: ['The Sunken Keep', 'Halls of the Iron Gate', 'The Lost Undercroft', 'The Black Cellars', 'The Broken Vaults'],
  },
  crypt: {
    natural: false, rooms: [5, 8, 11], built: 1, round: 0.3, roomSize: [5, 9], chamber: [6, 9], roughLinks: 0.12, tunnelR: [1.1, 1.4], corridor: [1, 2], loops: 0.15,
    entry: 'stairs', floor: 'tile', rough: 'cave', doors: 0.6,
    roles: ['tomb', 'niches', 'tomb', 'niches', 'shrine', 'collapsed'], first: 'niches', deep: 'shrine', aftermath: 0.12, collapse: 0.15,
    monsters: [...UNDEAD, ['mummy', 3]],
    names: ['The Forgotten Crypt', 'Tomb of the Last King', 'The Bone Vaults', 'The Silent Catacombs', 'The Barrow Halls'],
  },
  mine: {
    natural: true, rooms: [4, 6, 9], built: 0.15, round: 0, roomSize: [4, 6], chamber: [6, 11], roughLinks: 1, tunnelR: [1.05, 1.3], corridor: [2], loops: 0.15,
    entry: 'edge', floor: 'wood', rough: 'earth', doors: 0.5,
    roles: ['ore', 'ore', 'store', 'camp', 'battle', 'collapsed'], first: 'store', deep: 'ore', aftermath: 0.25, collapse: 0.35,
    monsters: [['kobold-warrior', 0.125], ['giant-centipede', 0.25], ['goblin-warrior', 0.25], ['swarm-of-bats', 0.25], ['giant-spider', 1], ['grick', 2], ['ochre-jelly', 2], ['rust-monster', 0.5], ['xorn', 5], ['earth-elemental', 5]],
    names: ['The Old Mine', 'Deepvein Diggings', 'The Copper Pits', 'Hollowhill Mine', 'The Abandoned Shafts'],
  },
  cave: {
    natural: true, rooms: [4, 6, 9], built: 0, round: 0, roomSize: [5, 8], chamber: [9, 17], roughLinks: 1, tunnelR: [1.2, 1.9], corridor: [2], loops: 0.25,
    entry: 'edge', floor: 'flag', rough: 'cave', doors: 0,
    roles: ['cave', 'pool', 'sinkhole', 'cave', 'den'], first: 'cave', deep: 'den', aftermath: 0.12, collapse: 0.25,
    monsters: [['giant-rat', 0.125], ['swarm-of-bats', 0.25], ['wolf', 0.25], ['goblin-warrior', 0.25], ['giant-spider', 1], ['bugbear-warrior', 1], ['brown-bear', 1], ['ogre', 2], ['owlbear', 3], ['troll', 5]],
    names: ['The Hollow Deep', 'Whispering Caves', 'Darkwater Grotto', 'The Echoing Caverns', 'Bonefang Hollow'],
  },
  temple: {
    natural: false, rooms: [4, 7, 10], built: 0.8, round: 0.35, roomSize: [5, 9], chamber: [7, 11], roughLinks: 0.35, tunnelR: [1.1, 1.5], corridor: [2], loops: 0.15,
    entry: 'stairs', floor: 'flag', rough: 'cave', doors: 0.5,
    roles: ['dorm', 'library', 'cells', 'torture', 'store', 'shrine'], first: 'entry', deep: 'altar', aftermath: 0.1, collapse: 0.1,
    monsters: [['cultist', 0.125], ['priest-acolyte', 0.25], ['cultist-fanatic', 2], ['shadow', 0.5], ['imp', 1], ['quasit', 1], ['priest', 2], ['animated-armor', 1], ['ghast', 2], ['night-hag', 5]],
    names: ['The Temple Below', 'Shrine of the Hidden Eye', 'The Red Sanctum', 'Halls of the Whispering God'],
  },
  hideout: {
    natural: true, rooms: [4, 6, 8], built: 0.3, round: 0, roomSize: [4, 7], chamber: [7, 12], roughLinks: 1, tunnelR: [1.1, 1.6], corridor: [2], loops: 0.15,
    entry: 'edge', floor: 'wood', rough: 'earth', doors: 0.4,
    roles: ['camp', 'store', 'cells', 'barracks', 'guard'], first: 'guard', deep: 'treasury', aftermath: 0.12, collapse: 0.12,
    monsters: [['bandit', 0.125], ['tough', 0.5], ['scout', 0.5], ['mastiff', 0.125], ['spy', 1], ['bandit-captain', 2], ['berserker', 2], ['warrior-veteran', 3], ['tough-boss', 4]],
    names: ['The Smugglers’ Den', 'Cutthroat Caves', 'The Robbers’ Roost', 'Blackpurse Hollow'],
  },
  ruin: {
    natural: false, rooms: [5, 8, 11], built: 0.75, round: 0.25, roomSize: [5, 10], chamber: [7, 11], roughLinks: 0.55, tunnelR: [1.15, 1.6], corridor: [2, 1], loops: 0.2,
    entry: 'stairs', floor: 'flag', rough: 'cave', doors: 0.2,
    roles: ['flooded', 'collapsed', 'flooded', 'battle', 'store', 'shrine'], first: 'collapsed', deep: 'flooded', aftermath: 0.25, collapse: 0.5,
    monsters: [['giant-frog', 0.25], ['crocodile', 0.5], ['giant-constrictor-snake', 2], ['ghoul', 1], ['gray-ooze', 0.5], ['ochre-jelly', 2], ['merrow', 2], ['giant-toad', 1], ['water-elemental', 5]],
    names: ['The Drowned Halls', 'The Sunken Temple', 'Floodgate Ruins', 'The Fallen Undercroft'],
  },
  sewer: {
    natural: false, rooms: [5, 7, 10], built: 1, round: 0.3, roomSize: [5, 8], chamber: [6, 9], roughLinks: 0.08, tunnelR: [1.1, 1.4], corridor: [3], loops: 0.3,
    entry: 'stairs', floor: 'stone', rough: 'cave', doors: 0,
    roles: ['cistern', 'store', 'den', 'battle', 'cistern'], first: 'store', deep: 'cistern', aftermath: 0.2, collapse: 0.15,
    monsters: [['giant-rat', 0.125], ['swarm-of-rats', 0.25], ['giant-centipede', 0.25], ['gray-ooze', 0.5], ['wererat-human', 2], ['ghoul', 1], ['ochre-jelly', 2], ['otyugh', 5]],
    names: ['The Old Sewers', 'The Undercity Drains', 'The Rat Tunnels', 'The Cistern Ways'],
  },
  warren: {
    natural: true, rooms: [6, 9, 13], built: 0.05, round: 0, roomSize: [4, 6], chamber: [5, 9], roughLinks: 1, tunnelR: [1.0, 1.25], corridor: [2], loops: 0.35,
    entry: 'edge', floor: 'wood', rough: 'earth', doors: 0.3,
    roles: ['den', 'den', 'camp', 'store', 'cells', 'den'], first: 'guard', deep: 'chief', aftermath: 0.2, collapse: 0.15,
    monsters: [['goblin-minion', 0.125], ['goblin-warrior', 0.25], ['worg', 0.5], ['hobgoblin-warrior', 0.5], ['goblin-boss', 1], ['bugbear-warrior', 1], ['bugbear-stalker', 3], ['hobgoblin-captain', 3]],
    names: ['Goblin Warren', 'The Rat-King’s Burrows', 'Gnawbone Tunnels', 'The Mudholes'],
  },
  lair: {
    natural: true, rooms: [3, 5, 7], built: 0, round: 0, roomSize: [5, 8], chamber: [8, 13], roughLinks: 1, tunnelR: [1.5, 2.3], corridor: [2], loops: 0.2,
    entry: 'edge', floor: 'flag', rough: 'cave', doors: 0,
    roles: ['cave', 'den', 'sinkhole', 'battle'], first: 'cave', deep: 'hoard', aftermath: 0.4, collapse: 0.2, bigDeep: true,
    monsters: [['kobold-warrior', 0.125], ['giant-lizard', 0.25], ['pseudodragon', 0.25], ['giant-lizard', 0.25], ['half-dragon', 5]],
    names: ['The Dragon’s Maw', 'Cinderscale Lair', 'The Hoard Below', 'Wyrmrest Hollow'],
  },
  underdark: {
    natural: true, rooms: [4, 7, 10], built: 0, round: 0, roomSize: [5, 8], chamber: [8, 15], roughLinks: 1, tunnelR: [1.3, 2.2], corridor: [2], loops: 0.25,
    entry: 'edge', floor: 'flag', rough: 'cave', doors: 0,
    roles: ['fungus', 'crystals', 'lake', 'sinkhole', 'fungus'], first: 'fungus', deep: 'lake', aftermath: 0.15, collapse: 0.2,
    monsters: [['grimlock', 0.25], ['darkmantle', 0.5], ['violet-fungus', 0.25], ['giant-spider', 1], ['gibbering-mouther', 2], ['phase-spider', 3], ['chuul', 4], ['roper', 5], ['drider', 6], ['cloaker', 8]],
    names: ['The Lightless Deep', 'Glowcap Caverns', 'The Shadowed Reaches', 'Mirrorlake Hollows'],
  },
  lava: {
    natural: true, rooms: [4, 6, 9], built: 0, round: 0, roomSize: [5, 8], chamber: [8, 14], roughLinks: 1, tunnelR: [1.3, 2.0], corridor: [2], loops: 0.2,
    entry: 'edge', floor: 'flag', rough: 'cave', doors: 0,
    roles: ['lava', 'lava', 'cave', 'sinkhole'], first: 'cave', deep: 'lava', aftermath: 0.15, collapse: 0.2,
    monsters: [['steam-mephit', 0.25], ['magma-mephit', 0.5], ['magmin', 0.5], ['hell-hound', 3], ['azer-sentinel', 2], ['salamander', 5], ['fire-elemental', 5], ['fire-giant', 9]],
    names: ['The Burning Deep', 'Cinder Caves', 'The Magma Halls', 'Ashfall Hollow'],
  },
  ice: {
    natural: true, rooms: [4, 6, 9], built: 0, round: 0, roomSize: [5, 8], chamber: [8, 14], roughLinks: 1, tunnelR: [1.3, 2.0], corridor: [2], loops: 0.2,
    entry: 'edge', floor: 'flag', rough: 'cave', doors: 0,
    roles: ['ice', 'ice', 'cave', 'pool'], first: 'cave', deep: 'ice', aftermath: 0.15, collapse: 0.15,
    monsters: [['ice-mephit', 0.5], ['wolf', 0.25], ['winter-wolf', 3], ['polar-bear', 2], ['white-dragon-wyrmling', 2], ['young-white-dragon', 6], ['frost-giant', 8]],
    names: ['The Frozen Halls', 'Rimeglass Caves', 'The Ice Warrens', 'Frostfang Grotto'],
  },
  cellar: {
    natural: false, rooms: [2, 3, 4], built: 1, round: 0, roomSize: [4, 7], chamber: [5, 7], roughLinks: 0, tunnelR: [1.1, 1.3], corridor: [1, 2], loops: 0,
    entry: 'stairs', floor: 'stone', rough: 'cave', doors: 0.4,
    roles: ['store'], first: 'store', deep: 'store', aftermath: 0.05, collapse: 0.1,
    monsters: [['rat', 0], ['giant-rat', 0.125], ['swarm-of-rats', 0.25], ['giant-spider', 1], ['ghoul', 1]],
    names: ['The Cellar'],
  },
};

/** The dragon for a lair, by the land around it and the party's level. */
function dragonFor(ctx: PlaceContext): [string, number] {
  const colour = ({ volcanic: 'red', mountain: 'red', snow: 'white', swamp: 'black', underdark: 'black', desert: 'blue', coast: 'bronze', grassland: 'brass', jungle: 'green', feywild: 'green', woodland: 'green' } as const)[biomeOf(ctx)];
  const age = ctx.level <= 4 ? 'wyrmling' : ctx.level <= 10 ? 'young' : ctx.level <= 16 ? 'adult' : 'ancient';
  const cr = { wyrmling: 2, young: 8, adult: 15, ancient: 22 }[age];
  return [age === 'wyrmling' ? `${colour}-dragon-wyrmling` : `${age}-${colour}-dragon`, cr];
}

// ---------------------------------------------------------------------------
// Choosing the kind
// ---------------------------------------------------------------------------

const WORDS: [RegExp, UndergroundKind][] = [
  [/crypt|tomb|grave|barrow|undead|mausoleum|catacomb|ossuary/, 'crypt'],
  [/\bmine\b|mines|miner|\bore\b|dwar|shaft|quarry/, 'mine'],
  [/cult|ritual|temple|shrine|altar|sanctum/, 'temple'],
  [/bandit|smuggl|thie|outlaw|hideout|robber|brigand/, 'hideout'],
  [/sewer|drain|cistern/, 'sewer'],
  [/goblin|warren|kobold|burrow/, 'warren'],
  [/dragon|wyrm|lair|hoard/, 'lair'],
  [/underdark|drow|fung|mushroom|crystal/, 'underdark'],
  [/lava|volcan|magma|cinder|\bfire\b|smok|fissure/, 'lava'],
  [/\bice\b|frozen|frost|snow|glacier/, 'ice'],
  [/flood|sunken|drowned|ruin|collapsed/, 'ruin'],
  [/prison|dungeon|keep|fort|vault|undercroft/, 'dungeon'],
  [/cave|cavern|grotto|sinkhole|\bden\b|hollow/, 'cave'],
];

/** The kind a name or description speaks of ("Old mine" → a mine), if any. */
export function undergroundFromText(text: string): UndergroundKind | null {
  const t = text.toLowerCase();
  return WORDS.find(([re]) => re.test(t))?.[1] ?? null;
}

/** "Surprise me": from the description, then the land around, then the seed. */
export function pickUnderground(ctx: PlaceContext, natural: boolean, rng: Rng): UndergroundKind {
  if (ctx.underground) return ctx.underground;
  const said = undergroundFromText(`${ctx.description} ${ctx.mood}`);
  if (said) return said;
  const biome = biomeOf(ctx);
  if (biome === 'underdark') return 'underdark';
  if (natural && biome === 'volcanic' && rng.chance(0.7)) return 'lava';
  if (natural && biome === 'snow' && rng.chance(0.7)) return 'ice';
  return natural
    ? rng.pick(['cave', 'cave', 'cave', 'mine', 'mine', 'warren', 'hideout', 'lair', biome === 'mountain' ? 'mine' : 'cave'] as UndergroundKind[])
    : rng.pick(['dungeon', 'dungeon', 'dungeon', 'crypt', 'crypt', 'temple', 'ruin', 'sewer'] as UndergroundKind[]);
}

/** Whether a kind is a cave (rough rock) or a dungeon (built) for the rest of the game. */
export const isNatural = (kind: UndergroundKind) => STYLES[kind].natural;

// ---------------------------------------------------------------------------
// The generator
// ---------------------------------------------------------------------------

interface Room {
  i: number;
  x: number;
  y: number;
  w: number;
  h: number;
  built: boolean;
  round: boolean;
  role: string;
  cells: number[];
  anchor: Point | null;
}

const SIZES = { small: [48, 34], medium: [64, 44], large: [84, 58] } as const;
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const; // up, right, down, left
/** Angles (to two places, as stored) that turn a piece's back to the wall on side 0..3. */
const FACING = [0, 1.57, 3.14, -1.57];

export function generateUnderground(seed: number, name: string | undefined, ctx: PlaceContext, kind: UndergroundKind): GeneratedUnderground {
  const rng = makeRng(seed);
  const noise = makeNoise(seed ^ 0x2c1b);
  const st = STYLES[kind];
  const sizeI = ctx.size === 'small' ? 0 : ctx.size === 'large' ? 2 : 1;
  let [W, H]: number[] = kind === 'cellar' ? [30, 24] : [...SIZES[ctx.size]];
  let mat = new Uint8Array(W * H); // 0 rock, 1 built floor, 2 rough floor
  let owner = new Int16Array(W * H).fill(-1); // a room's number; -2 built passages, -3 tunnels
  const at = (x: number, y: number) => y * W + x;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
  const open = (x: number, y: number) => inside(x, y) && mat[at(x, y)] > 0;
  const builtRoom = (x: number, y: number) => inside(x, y) && mat[at(x, y)] === 1 && owner[at(x, y)] >= 0;
  /** Rough floor keeps a square away from built rooms, so their walls stay straight. */
  const nearBuilt = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (builtRoom(x + dx, y + dy)) return true;
    return false;
  };

  // 1. Rooms.
  const rooms: Room[] = [];
  const target = st.rooms[sizeI];
  for (let tries = 0; tries < 800 && rooms.length < target; tries++) {
    const first = rooms.length === 0;
    const built = first && st.entry === 'stairs' ? st.built > 0 : rng.chance(st.built);
    const round = built && rng.chance(st.round);
    let w: number;
    let h: number;
    if (built) {
      w = round ? rng.pick([6, 8]) : rng.int(st.roomSize[0], st.roomSize[1]);
      h = round ? w : rng.int(st.roomSize[0], st.roomSize[1]);
    } else {
      w = rng.int(st.chamber[0], st.chamber[1]) + (st.bigDeep && rooms.length === 1 ? 6 : 0);
      h = Math.max(5, Math.round(w * rng.range(0.6, 1.05)));
    }
    if (w > W - 8 || h > H - 8) continue;
    const x = first && st.entry === 'edge' ? rng.int(5, 9) : rng.int(3, W - 3 - w);
    const y = first && st.entry === 'edge' ? Math.max(3, Math.min(H - 3 - h, Math.round(H / 2 - h / 2) + rng.int(-4, 4))) : rng.int(3, H - 3 - h);
    const clash = rooms.some((r) => {
      const gap = built || r.built ? 3 : st.natural ? -2 : 2;
      return x < r.x + r.w + gap && r.x < x + w + gap && y < r.y + r.h + gap && r.y < y + h + gap;
    });
    if (clash) continue;
    rooms.push({ i: rooms.length, x, y, w, h, built, round, role: '', cells: [], anchor: null });
  }
  const centre = (r: Room): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  for (const r of rooms.filter((r) => r.built)) {
    const c = centre(r);
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) {
        if (r.round && Math.hypot(x + 0.5 - c.x, y + 0.5 - c.y) >= r.w / 2) continue;
        mat[at(x, y)] = 1;
        owner[at(x, y)] = r.i;
      }
  }
  // Rough chambers: a noisy ellipse, and in natural caves a few lobes round it.
  const carveBlob = (c: Point, rx: number, ry: number, id: number) => {
    for (let y = Math.max(1, Math.floor(c.y - ry * 1.3)); y < Math.min(H - 1, c.y + ry * 1.3); y++)
      for (let x = Math.max(1, Math.floor(c.x - rx * 1.3)); x < Math.min(W - 1, c.x + rx * 1.3); x++) {
        if (mat[at(x, y)] || nearBuilt(x, y)) continue;
        const d = ((x + 0.5 - c.x) / rx) ** 2 + ((y + 0.5 - c.y) / ry) ** 2;
        if (d < 0.5 + noise(x + 17, y + 31, 4) * 1.0) {
          mat[at(x, y)] = 2;
          owner[at(x, y)] = id;
        }
      }
  };
  for (const r of rooms.filter((r) => !r.built)) {
    const c = centre(r);
    carveBlob(c, r.w / 2, r.h / 2, r.i);
    if (st.natural)
      for (let k = rng.int(1, 4); k > 0; k--) {
        const a = rng.range(0, Math.PI * 2);
        const l = { x: c.x + Math.cos(a) * r.w * 0.42, y: c.y + Math.sin(a) * r.h * 0.42 };
        if (l.x < 4 || l.y < 4 || l.x > W - 4 || l.y > H - 4) continue;
        carveBlob(l, r.w * rng.range(0.2, 0.34), r.h * rng.range(0.2, 0.34), r.i);
      }
  }

  // 2. Links: built corridors, short built passages out of built rooms, rough tunnels.
  const strips: { x0: number; y0: number; x1: number; y1: number; across: boolean }[] = [];
  const tunnels: Point[][] = [];
  const carveBuilt = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.max(1, y0); y <= Math.min(H - 2, y1); y++)
      for (let x = Math.max(1, x0); x <= Math.min(W - 2, x1); x++) {
        if (mat[at(x, y)]) continue;
        mat[at(x, y)] = 1;
        owner[at(x, y)] = -2;
      }
  };
  const corridor = (a: Room, b: Room, cw: number) => {
    const ca = centre(a);
    const cb = centre(b);
    const [ax, ay, bx, by] = [Math.floor(ca.x), Math.floor(ca.y), Math.floor(cb.x), Math.floor(cb.y)];
    const off = Math.floor((cw - 1) / 2);
    const options = [
      [{ x0: Math.min(ax, bx) - off, x1: Math.max(ax, bx) - off + cw - 1, y0: ay - off, y1: ay - off + cw - 1, across: true }, { x0: bx - off, x1: bx - off + cw - 1, y0: Math.min(ay, by) - off, y1: Math.max(ay, by) - off + cw - 1, across: false }],
      [{ x0: ax - off, x1: ax - off + cw - 1, y0: Math.min(ay, by) - off, y1: Math.max(ay, by) - off + cw - 1, across: false }, { x0: Math.min(ax, bx) - off, x1: Math.max(ax, bx) - off + cw - 1, y0: by - off, y1: by - off + cw - 1, across: true }],
    ];
    // The way that brushes past fewer other rooms.
    const touches = (s: (typeof options)[number]) => {
      let n = 0;
      for (const q of s)
        for (let y = q.y0 - 1; y <= q.y1 + 1; y++)
          for (let x = q.x0 - 1; x <= q.x1 + 1; x++) {
            const o = inside(x, y) ? owner[at(x, y)] : -1;
            if (o >= 0 && o !== a.i && o !== b.i) n++;
          }
      return n;
    };
    const best = touches(options[0]) <= touches(options[1]) ? options[0] : options[1];
    for (const s of best) {
      carveBuilt(s.x0, s.y0, s.x1, s.y1);
      strips.push(s);
    }
  };
  /** A short built passage out of a built room towards a point; returns its far end. */
  const stub = (r: Room, toward: Point): Point => {
    const c = centre(r);
    const dx = toward.x - c.x;
    const dy = toward.y - c.y;
    const side = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0;
    const along = side === 0 || side === 2;
    const k = r.round ? (along ? r.x + r.w / 2 - 1 : r.y + r.h / 2 - 1) : along ? Math.max(r.x + 1, Math.min(r.x + r.w - 3, Math.round(toward.x) - 1)) : Math.max(r.y + 1, Math.min(r.y + r.h - 3, Math.round(toward.y) - 1));
    const len = 3;
    if (side === 1) carveBuilt(r.x + r.w, k, r.x + r.w + len - 1, k + 1);
    if (side === 3) carveBuilt(r.x - len, k, r.x - 1, k + 1);
    if (side === 0) carveBuilt(k, r.y - len, k + 1, r.y - 1);
    if (side === 2) carveBuilt(k, r.y + r.h, k + 1, r.y + r.h + len - 1);
    return side === 1 ? { x: r.x + r.w + len - 0.5, y: k + 1 } : side === 3 ? { x: r.x - len + 0.5, y: k + 1 } : side === 0 ? { x: k + 1, y: r.y - len + 0.5 } : { x: k + 1, y: r.y + r.h + len - 0.5 };
  };
  // Tunnels find their way through the rock (cheapest path: wandering by noise, glad to
  // follow tunnels already dug, never brushing a built room).
  const offRoom = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!builtRoom(x, y)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (inside(x + dx, y + dy)) offRoom[at(x + dx, y + dy)] = 1;
    }
  const route = (a: Point, b: Point, wander: number): Point[] => {
    const s0 = at(Math.floor(a.x), Math.floor(a.y));
    const t0 = at(Math.floor(b.x), Math.floor(b.y));
    const [tx, ty] = [t0 % W, Math.floor(t0 / W)];
    const g = new Float32Array(W * H).fill(Infinity);
    const from = new Int32Array(W * H).fill(-1);
    const done = new Uint8Array(W * H);
    const heap: [number, number][] = [];
    const push = (f: number, i: number) => {
      heap.push([f, i]);
      let k = heap.length - 1;
      while (k > 0) {
        const up = (k - 1) >> 1;
        if (heap[up][0] <= heap[k][0]) break;
        [heap[up], heap[k]] = [heap[k], heap[up]];
        k = up;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let k = 0;
        for (;;) {
          const l = 2 * k + 1;
          const r = l + 1;
          let m = k;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]];
          k = m;
        }
      }
      return top;
    };
    const shift = rng.range(0, 500);
    g[s0] = 0;
    push(0, s0);
    while (heap.length) {
      const [, c] = pop();
      if (c === t0) break;
      if (done[c]) continue;
      done[c] = 1;
      const cx = c % W;
      const cy = (c - cx) / W;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 1 || ny < 1 || nx > W - 2 || ny > H - 2) continue;
          const n = at(nx, ny);
          const nearEnd = Math.max(Math.abs(nx - tx), Math.abs(ny - ty)) <= 1 || Math.max(Math.abs(nx - (s0 % W)), Math.abs(ny - Math.floor(s0 / W))) <= 1;
          if (offRoom[n] && !nearEnd) continue;
          const cost = (dx && dy ? 1.414 : 1) * (mat[n] ? 0.45 : 1 + wander * noise(nx + shift, ny + shift, 3));
          if (g[c] + cost >= g[n]) continue;
          g[n] = g[c] + cost;
          from[n] = c;
          push(g[n] + Math.hypot(nx - tx, ny - ty) * 0.45, n);
        }
    }
    if (from[t0] < 0) return [a, b];
    const cells: number[] = [];
    for (let c = t0; c !== s0 && c >= 0; c = from[c]) cells.push(c);
    cells.reverse();
    const pts = [a, ...cells.filter((_, i) => i % 3 === 1).map(centreOf0), b];
    return pts;
  };
  const centreOf0 = (i: number): Point => ({ x: (i % W) + 0.5, y: Math.floor(i / W) + 0.5 });
  const tunnel = (a: Point, b: Point, wander = st.natural ? 5 : 1.5) => {
    let pts = route(a, b, wander);
    for (let k = 0; k < 2; k++) {
      const next = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) next.push({ x: pts[i].x * 0.75 + pts[i + 1].x * 0.25, y: pts[i].y * 0.75 + pts[i + 1].y * 0.25 }, { x: pts[i].x * 0.25 + pts[i + 1].x * 0.75, y: pts[i].y * 0.25 + pts[i + 1].y * 0.75 });
      next.push(pts[pts.length - 1]);
      pts = next;
    }
    const r0 = rng.range(st.tunnelR[0], st.tunnelR[1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const steps = Math.ceil(dist(pts[i], pts[i + 1]) / 0.4);
      for (let s = 0; s < steps; s++) {
        const p = { x: pts[i].x + ((pts[i + 1].x - pts[i].x) * s) / steps, y: pts[i].y + ((pts[i + 1].y - pts[i].y) * s) / steps };
        const r = Math.max(1.1, r0 + (noise(p.x, p.y, st.natural ? 4 : 6) - 0.5) * (st.natural ? 2.2 : 0.7));
        for (let y = Math.floor(p.y - r); y <= Math.ceil(p.y + r); y++)
          for (let x = Math.floor(p.x - r); x <= Math.ceil(p.x + r); x++) {
            if (x < 1 || y < 1 || x > W - 2 || y > H - 2 || mat[at(x, y)] || Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) > r || nearBuilt(x, y)) continue;
            mat[at(x, y)] = 2;
            owner[at(x, y)] = -3;
          }
      }
    }
    tunnels.push(pts);
    return pts;
  };
  const link = (a: Room, b: Room) => {
    if (a.built && b.built && !rng.chance(st.roughLinks)) return corridor(a, b, rng.pick(st.corridor));
    const pa = a.built ? stub(a, centre(b)) : centre(a);
    const pb = b.built ? stub(b, centre(a)) : centre(b);
    tunnel(pa, pb);
  };
  // A tree of nearest rooms (Prim), then a few loops.
  const linked = new Set<string>();
  const inTree = [0];
  while (inTree.length < rooms.length) {
    let best: [number, number, number] = [-1, -1, Infinity];
    for (const i of inTree)
      for (const r of rooms) {
        if (inTree.includes(r.i)) continue;
        const d = dist(centre(rooms[i]), centre(r));
        if (d < best[2]) best = [i, r.i, d];
      }
    inTree.push(best[1]);
    linked.add(`${Math.min(best[0], best[1])},${Math.max(best[0], best[1])}`);
    link(rooms[best[0]], rooms[best[1]]);
  }
  for (let k = 0; k < Math.round(rooms.length * st.loops); k++) {
    const a = rng.pick(rooms);
    const others = rooms.filter((r) => r !== a && !linked.has(`${Math.min(a.i, r.i)},${Math.max(a.i, r.i)}`)).sort((p, q) => dist(centre(a), centre(p)) - dist(centre(a), centre(q)));
    if (!others.length || dist(centre(a), centre(others[0])) > W / 2) continue;
    linked.add(`${Math.min(a.i, others[0].i)},${Math.max(a.i, others[0].i)}`);
    link(a, others[0]);
  }
  // The way in from the edge of the map.
  let mouth = -1;
  if (st.entry === 'edge' && rooms.length) {
    const r = rooms[0];
    mouth = Math.max(3, Math.min(H - 5, Math.floor(centre(r).y)));
    const to = r.built ? stub(r, { x: 0, y: mouth }) : centre(r);
    tunnel({ x: 1.5, y: mouth + 0.5 }, to);
    for (let y = mouth - 1; y <= mouth + 1; y++)
      for (let x = 0; x <= 2; x++) {
        if (mat[at(x, y)] === 1) continue;
        mat[at(x, y)] = 2;
        owner[at(x, y)] = -3;
      }
  }

  // 3. Natural rock bulges and bays (grown where a coarse noise is high), then smoothed; floor
  // only where two squares by two fit; one connected whole.
  if (st.natural)
    for (let it = 0; it < 4; it++) {
      const grow: number[] = [];
      const wear: number[] = [];
      for (let y = 2; y < H - 2; y++)
        for (let x = 2; x < W - 2; x++) {
          const i = at(x, y);
          if (mat[i] === 1 || nearBuilt(x, y)) continue;
          const v = noise(x * 0.8 + 101, y * 0.8 + 57, 3);
          let n = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && mat[at(x + dx, y + dy)]) n++;
          if (!mat[i] && n >= 2 && DIRS.some(([dx, dy]) => mat[at(x + dx, y + dy)] === 2) && v > 0.58) grow.push(i);
          // Floor worn back into rock only at the edge of wide places (never closing a passage).
          else if (mat[i] === 2 && n >= 4 && n <= 6 && v < 0.36 && owner[i] < 0 && !(x <= 3 && mouth >= 0 && Math.abs(y - mouth) <= 2)) wear.push(i);
        }
      for (const i of grow) {
        mat[i] = 2;
        owner[i] = -3;
      }
      for (const i of wear) mat[i] = 0;
    }
  const protectedCell = (x: number, y: number) => x <= 2 && mouth >= 0 && Math.abs(y - mouth) <= 1;
  for (let it = 0; it < 2; it++) {
    const next = mat.slice();
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = at(x, y);
        if (mat[i] === 1 || protectedCell(x, y)) continue;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && mat[at(x + dx, y + dy)]) n++;
        if (!mat[i] && n >= 6 && !nearBuilt(x, y)) {
          next[i] = 2;
          owner[i] = -3;
        } else if (mat[i] === 2 && n <= 2) next[i] = 0;
      }
    mat = next;
  }
  const roomy = () => {
    const keep = new Uint8Array(W * H);
    for (let y = 0; y < H - 1; y++)
      for (let x = 0; x < W - 1; x++)
        if (mat[at(x, y)] && mat[at(x + 1, y)] && mat[at(x, y + 1)] && mat[at(x + 1, y + 1)]) keep[at(x, y)] = keep[at(x + 1, y)] = keep[at(x, y + 1)] = keep[at(x + 1, y + 1)] = 1;
    for (let i = 0; i < W * H; i++) if (mat[i] === 2 && !keep[i]) mat[i] = 0;
  };
  roomy();
  const regions = () => {
    const id = new Int32Array(W * H).fill(-1);
    const sizes: number[] = [];
    for (let s = 0; s < W * H; s++) {
      if (!mat[s] || id[s] >= 0) continue;
      const n = sizes.length;
      let size = 0;
      const stack = [s];
      id[s] = n;
      while (stack.length) {
        const c = stack.pop()!;
        size++;
        const cx = c % W;
        const cy = (c - cx) / W;
        for (const [dx, dy] of DIRS) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (open(nx, ny) && id[at(nx, ny)] < 0) {
            id[at(nx, ny)] = n;
            stack.push(at(nx, ny));
          }
        }
      }
      sizes.push(size);
    }
    return { id, sizes };
  };
  // Join stray parts to the biggest (through their nearest rough squares), then drop what's left.
  for (let pass = 0; pass < 3; pass++) {
    const { id, sizes } = regions();
    if (sizes.length <= 1) break;
    const main = sizes.indexOf(Math.max(...sizes));
    let joined = false;
    // Every square's nearest square of the main part (not inside a built room), by a spreading search.
    const near = new Int32Array(W * H).fill(-1);
    const gap = new Int32Array(W * H).fill(-1);
    const q: number[] = [];
    for (let j = 0; j < W * H; j++) if (id[j] === main && !(mat[j] === 1 && owner[j] >= 0)) (near[j] = j), (gap[j] = 0), q.push(j);
    for (let h = 0; h < q.length; h++) {
      const [x, y] = [q[h] % W, Math.floor(q[h] / W)];
      for (const [dx, dy] of DIRS) {
        if (!inside(x + dx, y + dy) || gap[at(x + dx, y + dy)] >= 0) continue;
        gap[at(x + dx, y + dy)] = gap[q[h]] + 1;
        near[at(x + dx, y + dy)] = near[q[h]];
        q.push(at(x + dx, y + dy));
      }
    }
    for (let g = 0; g < sizes.length; g++) {
      if (g === main || sizes[g] < 8) continue;
      let best: [number, number, number] = [-1, -1, Infinity];
      for (let i = 0; i < W * H; i++) if (id[i] === g && gap[i] >= 0 && gap[i] < best[2]) best = [i, near[i], gap[i]];
      if (best[0] < 0) continue;
      tunnel({ x: (best[0] % W) + 0.5, y: Math.floor(best[0] / W) + 0.5 }, { x: (best[1] % W) + 0.5, y: Math.floor(best[1] / W) + 0.5 }, 0.2);
      joined = true;
    }
    if (!joined) break;
    roomy();
  }
  {
    const { id, sizes } = regions();
    const main = sizes.indexOf(Math.max(...sizes));
    for (let i = 0; i < W * H; i++) if (mat[i] && id[i] !== main) mat[i] = 0;
  }

  // Crop to what's there (a margin of rock all round; the way in stays on the edge).
  {
    let [x0, y0, x1, y1] = [W, H, 0, 0];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (mat[at(x, y)]) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
    const ox = Math.max(0, x0 - 3);
    const oy = Math.max(0, y0 - 3);
    const W2 = Math.min(W, x1 + 4) - ox;
    const H2 = Math.min(H, y1 + 4) - oy;
    const m2 = new Uint8Array(W2 * H2);
    const o2 = new Int16Array(W2 * H2).fill(-1);
    for (let y = 0; y < H2; y++)
      for (let x = 0; x < W2; x++) {
        m2[y * W2 + x] = mat[at(x + ox, y + oy)];
        o2[y * W2 + x] = owner[at(x + ox, y + oy)];
      }
    W = W2;
    H = H2;
    mat = m2;
    owner = o2;
    for (const r of rooms) {
      r.x -= ox;
      r.y -= oy;
    }
    for (const s of strips) {
      s.x0 -= ox;
      s.x1 -= ox;
      s.y0 -= oy;
      s.y1 -= oy;
    }
    for (const t of tunnels) for (const p of t) (p.x -= ox), (p.y -= oy);
    if (mouth >= 0) mouth -= oy;
  }
  for (let i = 0; i < W * H; i++) if (!mat[i]) owner[i] = -1;
  for (const r of rooms) r.cells = [];
  for (let i = 0; i < W * H; i++) if (owner[i] >= 0) rooms[owner[i]].cells.push(i);
  const live = rooms.filter((r) => r.cells.length >= 6);

  // 4. The outline: straight on grid lines round built floor, rough round the rest.
  const fixed = (x: number, y: number) => {
    if (x <= 0 || y <= 0 || x >= W || y >= H) return true;
    const a = open(x - 1, y - 1);
    const b = open(x, y - 1);
    const c = open(x - 1, y);
    const d = open(x, y);
    if ((a && d && !b && !c) || (b && c && !a && !d)) return true;
    return [[x - 1, y - 1], [x, y - 1], [x - 1, y], [x, y]].some(([cx, cy]) => open(cx, cy) && mat[at(cx, cy)] === 1);
  };
  // How deep each rock square is (squares to the nearest floor): rough walls can be pushed
  // further into thick rock.
  const depthOf = new Int16Array(W * H).fill(-1);
  {
    const q: number[] = [];
    for (let i = 0; i < W * H; i++) if (mat[i]) (depthOf[i] = 0), q.push(i);
    for (let h = 0; h < q.length; h++) {
      const [x, y] = [q[h] % W, Math.floor(q[h] / W)];
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!inside(x + dx, y + dy) || depthOf[at(x + dx, y + dy)] >= 0) continue;
          depthOf[at(x + dx, y + dy)] = depthOf[q[h]] + 1;
          q.push(at(x + dx, y + dy));
        }
    }
  }
  const deepRock = (p: Point, d: number) => {
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    return !inside(x, y) || depthOf[at(x, y)] >= d;
  };
  const outline = (loop: Point[]): Point[] => {
    type Q = Point & { rough: boolean };
    let pts: Q[] = [];
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      const steps = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      for (let s = 0; s < steps; s++) {
        const p = { x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps };
        pts.push({ ...p, rough: !fixed(p.x, p.y) });
      }
    }
    if (!pts.some((p) => p.rough)) return loop;
    // Smoothed first: each rough point drawn towards its neighbours, but only through rock, so
    // the steps of a slanting wall and blocky hollows round off without eating into the floor.
    const rockAt = (x: number, y: number) => !open(Math.floor(x), Math.floor(y));
    const orig = pts.map((p) => ({ x: p.x, y: p.y }));
    for (let k = 0; k < 3; k++) {
      pts = pts.map((p, i) => {
        if (!p.rough) return p;
        const a = pts[(i + pts.length - 1) % pts.length];
        const b = pts[(i + 1) % pts.length];
        for (const f of [0.5, 0.25]) {
          const q = { x: p.x + ((a.x + b.x) / 2 - p.x) * f, y: p.y + ((a.y + b.y) / 2 - p.y) * f };
          if (Math.hypot(q.x - orig[i].x, q.y - orig[i].y) > 0.75) continue;
          if (!rockAt(q.x, q.y) && Math.hypot(q.x - orig[i].x, q.y - orig[i].y) > 0.02) continue;
          return { ...q, rough: true };
        }
        return p;
      });
    }
    // Then pushed out into the rock (never into the floor), by a smooth noise.
    pts = pts.map((p, i) => {
      if (!p.rough) return p;
      const a = pts[(i + pts.length - 1) % pts.length];
      const b = pts[(i + 1) % pts.length];
      const n1 = { x: p.y - a.y, y: -(p.x - a.x) };
      const n2 = { x: b.y - p.y, y: -(b.x - p.x) };
      let n = { x: n1.x + n2.x, y: n1.y + n2.y };
      const l = Math.hypot(n.x, n.y);
      n = l < 0.01 ? n1 : { x: n.x / l, y: n.y / l };
      const room = 0.42 + (deepRock({ x: p.x + n.x * 1.5, y: p.y + n.y * 1.5 }, 2) ? 0.45 : 0) + (deepRock({ x: p.x + n.x * 2.5, y: p.y + n.y * 2.5 }, 3) ? 0.45 : 0);
      const j = 0.05 + (noise(p.x * 1.3, p.y * 1.3, 3) * 0.65 + noise(p.x * 3.1 + 40, p.y * 3.1, 1) * 0.35) * room + noise(p.x * 6.7 + 9, p.y * 6.7, 5) * 0.18;
      for (const f of [1, 0.5, 0.25]) {
        const q = { x: p.x + n.x * j * f, y: p.y + n.y * j * f };
        if (rockAt(q.x, q.y)) return { ...q, rough: true };
      }
      return p;
    });
    // Rounded off (rough points only).
    for (let k = 0; k < 2; k++) {
      pts = pts.flatMap((p, i) => {
        if (!p.rough) return [p];
        const a = pts[(i + pts.length - 1) % pts.length];
        const b = pts[(i + 1) % pts.length];
        return [
          { x: p.x * 0.75 + a.x * 0.25, y: p.y * 0.75 + a.y * 0.25, rough: true },
          { x: p.x * 0.75 + b.x * 0.25, y: p.y * 0.75 + b.y * 0.25, rough: true },
        ];
      });
    }
    return simplify(pts.map((p) => ({ x: r2(p.x), y: r2(p.y) })), 0.06);
  };
  const loops = traceOutlines(W, H, open).map(outline);
  const walls: Wall[] = [];
  const mouthRows = (y: number) => mouth >= 0 && y >= mouth - 1 - 0.01 && y <= mouth + 2 + 0.01;
  for (const l of loops)
    for (let i = 0; i < l.length; i++) {
      const a = l[i];
      const b = l[(i + 1) % l.length];
      if (a.x < 0.01 && b.x < 0.01 && mouthRows(a.y) && mouthRows(b.y)) continue;
      walls.push([a.x, a.y, b.x, b.y]);
    }
  const features: Feature[] = [];
  const hasRough = mat.some((m) => m === 2);
  const hasBuilt = mat.some((m) => m === 1);
  const pathOf = (ls: Point[][]) => ls.map((l) => `M${l.map((p) => `${r2(p.x)},${r2(p.y)}`).join('L')}Z`).join('');
  if (hasRough) features.push({ t: 'cells', d: pathOf(loops), material: st.rough });
  if (hasBuilt) features.push({ t: 'cells', d: hasRough ? pathOf(traceOutlines(W, H, (x, y) => inside(x, y) && mat[at(x, y)] === 1)) : pathOf(loops), material: st.floor });

  // 5. Doors, stairs, things.
  const used = new Uint8Array(W * H); // furniture, rubble, water...
  const clear = new Uint8Array(W * H); // kept free: doorways, stairs, the way in
  const solid = new Uint8Array(W * H); // rocks, pits, pillars
  const free = (x: number, y: number) => open(x, y) && !used[at(x, y)] && !clear[at(x, y)] && !solid[at(x, y)];
  const cellXY = (i: number): [number, number] => [i % W, Math.floor(i / W)];
  const centreOf = (i: number): Point => ({ x: (i % W) + 0.5, y: Math.floor(i / W) + 0.5 });
  const markClear = (x: number, y: number, r = 0) => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (inside(x + dx, y + dy)) clear[at(x + dx, y + dy)] = 1;
  };

  // Doors where a passage one or two squares wide meets a built room square on.
  for (const r of live) {
    if (!r.built) continue;
    const runs = new Map<string, number[]>();
    for (const i of r.cells) {
      const [x, y] = cellXY(i);
      DIRS.forEach(([dx, dy], d) => {
        const nx = x + dx;
        const ny = y + dy;
        if (!open(nx, ny) || owner[at(nx, ny)] === r.i) return;
        const key = `${d}:${d % 2 ? x : y}`;
        if (!runs.has(key)) runs.set(key, []);
        runs.get(key)!.push(d % 2 ? y : x);
      });
    }
    for (const [key, list] of runs) {
      const [d, line] = key.split(':').map(Number);
      list.sort((a, b) => a - b);
      let s = 0;
      while (s < list.length) {
        let e = s;
        while (e + 1 < list.length && list[e + 1] === list[e] + 1) e++;
        const lo = list[s];
        const hi = list[e];
        const L = hi - lo + 1;
        s = e + 1;
        const [dx, dy] = DIRS[d];
        const out = (k: number): [number, number] => (d % 2 ? [line + dx, k] : [k, line + dy]);
        const beyond = (k: number): [number, number] => (d % 2 ? [line + 2 * dx, k] : [k, line + 2 * dy]);
        if (L > 2 || open(...out(lo - 1)) || open(...out(hi + 1))) continue;
        if (![lo, hi].every((k) => open(...beyond(k)))) continue;
        for (let k = lo; k <= hi; k++) {
          markClear(...out(k));
          markClear(...(d % 2 ? ([line, k] as [number, number]) : ([k, line] as [number, number])));
        }
        if (!rng.chance(st.doors)) continue;
        const mid = (lo + hi + 1) / 2;
        const door = d % 2 ? { x: d === 1 ? line + 1 : line, y: mid, a: 1.57, w: L } : { x: mid, y: d === 2 ? line + 1 : line, a: 0, w: L };
        features.push({ t: 'door', ...door, ...(rng.chance(0.3) ? { open: true } : rng.chance(0.15) ? { locked: true } : {}) });
      }
    }
  }

  // Squares of a room against a wall (side: where the wall is) and well inside it.
  const againstWall = (r: Room) => {
    const out: { x: number; y: number; side: number }[] = [];
    for (const i of r.cells) {
      const [x, y] = cellXY(i);
      DIRS.forEach(([dx, dy], side) => {
        if (!open(x + dx, y + dy) && open(x - dx, y - dy)) out.push({ x, y, side });
      });
    }
    return rng.shuffle(out);
  };
  const roomyCell = (x: number, y: number, k = 1) => {
    for (let dy = -k; dy <= k; dy++) for (let dx = -k; dx <= k; dx++) if (!open(x + dx, y + dy)) return false;
    return true;
  };
  const middleOf = (r: Room) => {
    const c = r.cells.reduce((a, i) => ({ x: a.x + (i % W) + 0.5, y: a.y + Math.floor(i / W) + 0.5 }), { x: 0, y: 0 });
    return { x: c.x / Math.max(1, r.cells.length), y: c.y / Math.max(1, r.cells.length) };
  };
  const byMiddle = (r: Room, cells = r.cells) => {
    const m = middleOf(r);
    return [...cells].sort((a, b) => dist(centreOf(a), m) - dist(centreOf(b), m));
  };

  // Stairs: two squares by two against a wall, with two free squares in front.
  const stairsIn = (r: Room) => {
    const m = middleOf(r);
    let best: { x: number; y: number; side: number; front: number[]; d: number } | null = null;
    for (const i of r.cells) {
      const [X, Y] = cellXY(i);
      const sq = [at(X, Y), at(X + 1, Y), at(X, Y + 1), at(X + 1, Y + 1)];
      if (!free(X + 1, Y) || !free(X, Y + 1) || !free(X + 1, Y + 1) || !free(X, Y) || sq.some((c) => owner[c] !== r.i)) continue;
      for (let side = 0; side < 4; side++) {
        const back = side === 0 ? [[X, Y - 1], [X + 1, Y - 1]] : side === 1 ? [[X + 2, Y], [X + 2, Y + 1]] : side === 2 ? [[X, Y + 2], [X + 1, Y + 2]] : [[X - 1, Y], [X - 1, Y + 1]];
        const front = side === 0 ? [[X, Y + 2], [X + 1, Y + 2]] : side === 1 ? [[X - 1, Y], [X - 1, Y + 1]] : side === 2 ? [[X, Y - 1], [X + 1, Y - 1]] : [[X + 2, Y], [X + 2, Y + 1]];
        if (back.some(([x, y]) => open(x, y)) || !front.every(([x, y]) => free(x, y))) continue;
        const d = dist({ x: X + 1, y: Y + 1 }, m);
        if (!best || d < best.d) best = { x: X, y: Y, side, front: front.map(([x, y]) => at(x, y)), d };
      }
    }
    if (!best) return null;
    for (const c of [at(best.x, best.y), at(best.x + 1, best.y), at(best.x, best.y + 1), at(best.x + 1, best.y + 1), ...best.front]) clear[c] = 1;
    return { x: best.x + 1, y: best.y + 1, a: [-1.57, 0, 1.57, 3.14][best.side], top: { x: best.x + 0.5, y: best.y + 0.5 }, foot: centreOf(best.front[0]) };
  };

  const first = live[0] ?? rooms[0];
  let start: Point;
  const entrances: Entrance[] = [];
  if (mouth >= 0) {
    entrances.push({ id: 'exit', name: 'Way out', kind: 'exit', x: 0.5, y: mouth + 0.5, targetId: null });
    start = { x: 2.5, y: mouth + 0.5 };
    for (let y = mouth - 1; y <= mouth + 1; y++) for (let x = 0; x <= 3; x++) if (inside(x, y)) clear[at(x, y)] = 1;
  } else {
    const up = stairsIn(first);
    if (up) {
      features.push({ t: 'stairs', x: up.x, y: up.y, w: 2, h: 2, a: up.a });
      entrances.push({ id: 'exit', name: 'Stairs up', kind: 'exit', ...up.top, targetId: null });
      start = up.foot;
    } else {
      const c = centreOf(byMiddle(first)[0]);
      entrances.push({ id: 'exit', name: 'Stairs up', kind: 'exit', ...c, targetId: null });
      start = c;
    }
  }
  const startCell = at(Math.floor(start.x), Math.floor(start.y));
  markClear(Math.floor(start.x), Math.floor(start.y), 1);

  // How far each square is from the start (walking), to find the deepest room.
  const far = new Int32Array(W * H).fill(-1);
  {
    const q = [startCell];
    far[startCell] = 0;
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      const [x, y] = cellXY(c);
      for (const [dx, dy] of DIRS) {
        if (!open(x + dx, y + dy) || far[at(x + dx, y + dy)] >= 0) continue;
        far[at(x + dx, y + dy)] = far[c] + 1;
        q.push(at(x + dx, y + dy));
      }
    }
  }
  const depth = (r: Room) => Math.min(...r.cells.map((c) => (far[c] < 0 ? 1e9 : far[c])));
  const order = [...live].sort((a, b) => depth(a) - depth(b));
  const deep = st.bigDeep && rooms[1] && live.includes(rooms[1]) ? rooms[1] : order[order.length - 1];
  // Roles: the first room, the deepest, the rest from the kind's list.
  const roles = rng.shuffle([...st.roles]);
  order.forEach((r, k) => (r.role = r === first ? st.first : r === deep && r !== first ? st.deep : roles[k % roles.length]));

  // The way deeper.
  if (kind !== 'cellar' && deep && deep !== first) {
    const stairs = !st.natural || kind === 'mine' ? stairsIn(deep) : null;
    if (stairs) {
      features.push({ t: 'stairs', x: stairs.x, y: stairs.y, w: 2, h: 2, a: stairs.a });
      entrances.push({ id: 'deeper', name: kind === 'mine' ? 'Shaft down' : 'Stairs down', kind: 'deeper', ...stairs.top, targetId: null });
    } else {
      const c = deep.cells.filter((i) => free(...cellXY(i))).sort((a, b) => far[b] - far[a])[0];
      if (c !== undefined) {
        entrances.push({ id: 'deeper', name: 'Tunnel deeper', kind: 'deeper', ...centreOf(c), targetId: null });
        markClear(...cellXY(c), 1);
      }
    }
  }

  // Anchors: a free square near the middle of each room (monsters, labels), kept reachable.
  for (const r of live) {
    const c = byMiddle(r).find((i) => free(...cellXY(i)) && roomyCell(...cellXY(i)));
    r.anchor = c !== undefined ? centreOf(c) : null;
    if (c !== undefined) clear[c] = 1;
  }
  const keys = [startCell, ...entrances.map((e) => at(Math.floor(e.x), Math.floor(e.y))), ...live.flatMap((r) => (r.anchor ? [at(Math.floor(r.anchor.x), Math.floor(r.anchor.y))] : []))];
  /** Makes squares solid if everything that matters can still be walked to. */
  const block = (cells: number[]) => {
    if (cells.some((c) => c < 0 || !mat[c] || used[c] || clear[c] || solid[c])) return false;
    for (const c of cells) solid[c] = 1;
    const seen = new Uint8Array(W * H);
    const q = [startCell];
    seen[startCell] = 1;
    for (let h = 0; h < q.length; h++) {
      const [x, y] = cellXY(q[h]);
      for (const [dx, dy] of DIRS) {
        const n = at(x + dx, y + dy);
        if (!open(x + dx, y + dy) || solid[n] || seen[n]) continue;
        seen[n] = 1;
        q.push(n);
      }
    }
    if (keys.every((k) => seen[k])) return true;
    for (const c of cells) solid[c] = 0;
    return false;
  };
  const blockAt = (x: number, y: number, n: number) => {
    const cells: number[] = [];
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) cells.push(inside(x + dx, y + dy) ? at(x + dx, y + dy) : -1);
    // Room round it too (no rock jammed against a wall or another rock).
    for (let dy = -1; dy <= n; dy++) for (let dx = -1; dx <= n; dx++) if (!open(x + dx, y + dy) || solid[at(x + dx, y + dy)]) return false;
    return block(cells);
  };
  const edgesOf = (poly: Point[]): Wall[] => poly.map((p, i) => [p.x, p.y, poly[(i + 1) % poly.length].x, poly[(i + 1) % poly.length].y]);
  const roundPoly = (poly: Point[]) => poly.map((p) => ({ x: r2(p.x), y: r2(p.y) }));

  // Things that block: rocks and stalagmites, pits, lava, pillars.
  const rock = (x: number, y: number, n: number) => {
    if (!blockAt(x, y, n)) return false;
    const poly = rockOn(rng, { x: x + n / 2, y: y + n / 2 }, n, n === 1 ? 6 : 9);
    features.push({ t: 'rock', poly });
    walls.push(...edgesOf(poly));
    return true;
  };
  const hole = (x: number, y: number, n: number, k: 'pit' | 'lava') => {
    if (!blockAt(x, y, n)) return false;
    const poly = roundPoly(blob(rng, { x: x + n / 2, y: y + n / 2 }, (n / 2) * 0.8, 12));
    features.push({ t: 'puddle', poly, kind: k });
    walls.push(...edgesOf(poly));
    return true;
  };
  const pillar = (x: number, y: number) => {
    if (!inside(x, y) || !block([at(x, y)])) return false;
    features.push({ t: 'column', x: x + 0.5, y: y + 0.5, r: 0.4 });
    walls.push([x, y, x + 1, y], [x + 1, y, x + 1, y + 1], [x + 1, y + 1, x, y + 1], [x, y + 1, x, y]);
    return true;
  };
  // Things that don't block.
  const pool = (c: Point, r0: number, k: PuddleKind) => {
    // As big as fits on the floor (water doesn't run up the walls).
    const fits = (r: number) => {
      for (let y = Math.floor(c.y - r - 0.3); y <= c.y + r + 0.3; y++)
        for (let x = Math.floor(c.x - r - 0.3); x <= c.x + r + 0.3; x++) if (dist({ x: Math.max(x, Math.min(x + 1, c.x)), y: Math.max(y, Math.min(y + 1, c.y)) }, c) < r * 1.15 + 0.15 && !open(x, y)) return false;
      return true;
    };
    let r = r0;
    while (r > 0.5 && !fits(r)) r -= 0.2;
    if (r <= 0.5) return;
    const poly = roundPoly(blob(rng, c, r, 12).map((p) => ({ x: Math.max(0.2, Math.min(W - 0.2, p.x)), y: Math.max(0.2, Math.min(H - 0.2, p.y)) })));
    features.push({ t: 'puddle', poly, kind: k });
    for (let y = Math.floor(c.y - r); y <= c.y + r; y++) for (let x = Math.floor(c.x - r); x <= c.x + r; x++) if (inside(x, y) && dist({ x: x + 0.5, y: y + 0.5 }, c) < r * 0.8) used[at(x, y)] = 1;
  };
  const put = (kind: string, x: number, y: number, fw = 1, fh = 1, a = 0, any = false) => {
    for (let dy = 0; dy < fh; dy++) for (let dx = 0; dx < fw; dx++) if (!free(x + dx, y + dy) || (!any && owner[at(x + dx, y + dy)] < 0 && st.natural === false)) return false;
    for (let dy = 0; dy < fh; dy++) for (let dx = 0; dx < fw; dx++) used[at(x + dx, y + dy)] = 1;
    const upright = Math.abs(a) < 0.01 || Math.abs(Math.abs(a) - 3.14) < 0.01;
    features.push({ t: 'furniture', kind, x: x + fw / 2, y: y + fh / 2, w: upright ? fw : fh, h: upright ? fh : fw, a });
    return true;
  };
  /** Against a wall, its back to it. */
  const byWall = (r: Room, kind: string, count: number, long = false) => {
    let n = 0;
    for (const s of againstWall(r)) {
      if (n >= count) break;
      const across = s.side % 2 === 0; // wall above or below: the piece runs along x
      const [fw, fh] = long ? (across ? [2, 1] : [1, 2]) : [1, 1];
      const x = s.side === 3 || across ? s.x : s.x - fw + 1;
      const y = s.side === 0 || !across ? s.y : s.y - fh + 1;
      // A long piece needs the wall all along it.
      if (long && !(across ? !open(x + 1 + DIRS[s.side][0], y + DIRS[s.side][1]) : !open(x + DIRS[s.side][0], y + 1 + DIRS[s.side][1]))) continue;
      if (put(kind, x, y, fw, fh, FACING[s.side])) n++;
    }
    return n;
  };
  const scatter = (r: Room | null, kinds: string[], count: number, any = true) => {
    const cells = r ? r.cells : Array.from({ length: W * H }, (_, i) => i).filter((i) => mat[i]);
    let n = 0;
    for (let t = 0; t < count * 6 && n < count && cells.length; t++) {
      const [x, y] = cellXY(rng.pick(cells));
      if (put(rng.pick(kinds), x, y, 1, 1, rng.pick(FACING), any)) n++;
    }
    return n;
  };
  const middle = (r: Room, fw: number, fh: number, k = 0) => byMiddle(r).find((i) => {
    const [x, y] = cellXY(i);
    for (let dy = -k; dy < fh + k; dy++) for (let dx = -k; dx < fw + k; dx++) if (!free(x + dx, y + dy)) return false;
    return true;
  });

  // A fight long over: bodies, bones, broken weapons and shields, blood.
  const aftermath = (r: Room, n: number) => {
    const cells = rng.shuffle([...r.cells]);
    let made = 0;
    for (const c of cells) {
      if (made >= n) break;
      const [x, y] = cellXY(c);
      const kind = rng.pick(kindForUndead(['body', 'body', 'skeleton', 'weapons', 'shield', 'bones']));
      if (!put(kind, x, y, 1, 1, rng.pick(FACING), true)) continue;
      made++;
      if (kind === 'body' && rng.chance(0.6)) features.push({ t: 'puddle', poly: roundPoly(blob(rng, { x: x + 0.5 + rng.range(-0.3, 0.3), y: y + 0.5 + rng.range(-0.3, 0.3) }, rng.range(0.35, 0.7), 9)), kind: 'blood' });
    }
  };
  const kindForUndead = (list: string[]) => (kind === 'crypt' ? list.map((k) => (k === 'body' ? 'skeleton' : k)) : list);
  // Part of a room fallen in: a field of rubble (difficult terrain) from a wall, and a boulder.
  const collapse = (r: Room, size: number) => {
    const walls0 = againstWall(r);
    if (!walls0.length) return;
    const s = walls0[0];
    const q = [at(s.x, s.y)];
    const seen = new Set(q);
    const field: number[] = [];
    for (let h = 0; h < q.length && field.length < size; h++) {
      const [x, y] = cellXY(q[h]);
      if (free(x, y)) field.push(q[h]);
      for (const [dx, dy] of rng.shuffle([...DIRS])) {
        const n = at(x + dx, y + dy);
        if (open(x + dx, y + dy) && !seen.has(n) && (owner[n] === r.i || rng.chance(0.3))) {
          seen.add(n);
          q.push(n);
        }
      }
    }
    // A boulder or two where it fell, then rubble over the rest.
    for (const c of field.slice(0, 3)) if (rng.chance(0.5)) rock(...cellXY(c), 1);
    for (const c of field) {
      if (solid[c] || used[c] || clear[c]) continue;
      const p = centreOf(c);
      features.push({ t: 'debris', x: r2(p.x + rng.range(-0.1, 0.1)), y: r2(p.y + rng.range(-0.1, 0.1)), r: r2(rng.range(0.55, 0.72)) });
      used[c] = 1;
    }
  };
  const ring = (r: Room, kind: string, c: Point, rad: number, n: number) => {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + 0.3;
      put(kind, Math.floor(c.x + Math.cos(a) * rad), Math.floor(c.y + Math.sin(a) * rad), 1, 1, 0, true);
    }
  };

  const dress: Record<string, (r: Room) => void> = {
    entry: (r) => scatter(r, ['crate', 'barrel', 'sack'], rng.int(0, 2), false),
    guard: (r) => {
      const m = middle(r, 2, 1, 1);
      if (m !== undefined) {
        const [x, y] = cellXY(m);
        put('table', x, y, 2, 1);
        put('chair', x, y - 1, 1, 1, 0);
        put('chair', x + 1, y + 1, 1, 1, 3.14);
      }
      byWall(r, 'rack', 1, true);
      byWall(r, rng.pick(['barrel', 'crate']), rng.int(1, 2));
      if (st.natural) put('campfire', ...cellXY(middle(r, 1, 1, 1) ?? r.cells[0]));
    },
    cells: (r) => {
      byWall(r, 'cage', rng.int(2, 4));
      scatter(r, ['skeleton', 'bones'], rng.int(1, 2), false);
      if (rng.chance(0.5)) byWall(r, 'torture rack', 1, true);
      if (r.anchor) pool({ x: r.anchor.x + rng.range(-1, 1), y: r.anchor.y + rng.range(-1, 1) }, 0.6, 'blood');
    },
    torture: (r) => {
      const m = middle(r, 1, 2, 1);
      if (m !== undefined) put('torture rack', ...cellXY(m), 1, 2);
      byWall(r, 'brazier', 1);
      byWall(r, 'cage', rng.int(1, 2));
      byWall(r, 'workbench', 1, true);
      for (let k = 0; k < rng.int(1, 3); k++) pool(centreOf(rng.pick(r.cells)), rng.range(0.4, 0.8), 'blood');
    },
    store: (r) => {
      byWall(r, 'shelf', rng.int(0, 1), true);
      for (let k = 0; k < rng.int(4, 8); k++) byWall(r, rng.pick(['barrel', 'barrel', 'crate', 'crate', 'sack']), 1);
    },
    treasury: (r) => {
      byWall(r, 'chest', rng.int(2, 3));
      scatter(r, ['treasure'], rng.int(1, 3), false);
      byWall(r, 'urn', rng.int(0, 2));
    },
    battle: (r) => aftermath(r, rng.int(5, 9)),
    barracks: (r) => {
      byWall(r, 'bedroll', rng.int(3, 6), true);
      byWall(r, 'chest', 1);
      const m = middle(r, 2, 1, 1);
      if (m !== undefined) put('table', ...cellXY(m), 2, 1);
    },
    library: (r) => {
      byWall(r, 'shelf', rng.int(3, 5), true);
      const m = middle(r, 2, 1, 1);
      if (m !== undefined) put('desk', ...cellXY(m), 2, 1);
      scatter(r, ['candles'], 2, false);
    },
    collapsed: (r) => collapse(r, rng.int(8, 16)),
    tomb: (r) => {
      // Sarcophagi in rows across the room, an aisle down the middle.
      const xs = r.cells.map((i) => i % W);
      const ys = r.cells.map((i) => Math.floor(i / W));
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const wide = x1 - x0 >= y1 - y0;
      for (let k = (wide ? x0 : y0) + 1; k <= (wide ? x1 : y1) - 1; k += 2)
        for (const near of [true, false]) {
          const x = wide ? k : near ? x0 + 1 : x1 - 2;
          const y = wide ? (near ? y0 + 1 : y1 - 2) : k;
          if (wide ? y1 - y0 < 5 && !near : x1 - x0 < 5 && !near) continue;
          if (wide) put('sarcophagus', x, y, 1, 2);
          else put('sarcophagus', x, y, 2, 1, 1.57);
        }
      byWall(r, 'urn', rng.int(1, 3));
      scatter(r, ['candles'], rng.int(1, 3), false);
    },
    niches: (r) => {
      // Burial niches all along the walls, every other square.
      let k = 0;
      for (const s of againstWall(r).sort((a, b) => a.x + a.y - b.x - b.y)) if ((s.x + s.y) % 2 === 0 && k++ < 14) put('niche', s.x, s.y, 1, 1, FACING[s.side]);
      scatter(r, ['bones', 'urn'], rng.int(1, 3), false);
    },
    shrine: (r) => {
      const m = middle(r, 2, 2, 1);
      if (m !== undefined) {
        const [x, y] = cellXY(m);
        if (rng.chance(0.5) && block([at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)])) {
          features.push({ t: 'column', x: x + 1, y: y + 1, r: 1, round: true });
          walls.push([x, y, x + 2, y], [x + 2, y, x + 2, y + 2], [x + 2, y + 2, x, y + 2], [x, y + 2, x, y]);
        } else put('sarcophagus', x, y, 1, 2);
        ring(r, 'candles', { x: x + 1, y: y + 1 }, 2.2, 4);
      }
      byWall(r, 'brazier', 2);
      byWall(r, 'urn', rng.int(1, 2));
    },
    altar: (r) => {
      // The altar against the far wall, a ritual circle before it, candles, braziers, pillars.
      const deepest = againstWall(r).sort((a, b) => far[at(b.x, b.y)] - far[at(a.x, a.y)]);
      for (const s of deepest) {
        const across = s.side % 2 === 0;
        const x = s.x;
        if (put('altar', x, s.y, across ? 2 : 1, across ? 1 : 2, FACING[s.side])) {
          put('brazier', x + (across ? -1 : 0), s.y + (across ? 0 : -1));
          put('brazier', x + (across ? 2 : 0), s.y + (across ? 0 : 2));
          break;
        }
      }
      const m = middle(r, 3, 3);
      if (m !== undefined) {
        const [x, y] = cellXY(m);
        put('circle', x, y, 3, 3);
        ring(r, 'candles', { x: x + 1.5, y: y + 1.5 }, 2.4, 6);
      }
      if (r.built) {
        const xs = r.cells.map((i) => i % W);
        const ys = r.cells.map((i) => Math.floor(i / W));
        if (Math.max(...xs) - Math.min(...xs) >= 7 && Math.max(...ys) - Math.min(...ys) >= 6)
          for (const x of [Math.min(...xs) + 1, Math.max(...xs) - 1]) for (let y = Math.min(...ys) + 1; y < Math.max(...ys); y += 2) pillar(x, y);
      }
      if (r.anchor) pool({ x: r.anchor.x + 0.6, y: r.anchor.y + 0.4 }, 0.5, 'blood');
    },
    dorm: (r) => {
      byWall(r, 'bedroll', rng.int(3, 6), true);
      byWall(r, 'chest', 1);
      scatter(r, ['candles'], 1, false);
    },
    camp: (r) => {
      const m = middle(r, 1, 1, 1);
      if (m === undefined) return;
      const [x, y] = cellXY(m);
      put('campfire', x, y);
      // Bedrolls round the fire, logs to sit on, packs.
      const around = [[-2, 0, 1, 2], [2, 0, 1, 2], [0, -2, 2, 1], [0, 2, 2, 1], [-2, -2, 1, 1], [2, 2, 1, 1]];
      for (const [dx, dy, fw, fh] of rng.shuffle(around).slice(0, rng.int(3, 5))) put(fw === 1 && fh === 1 ? 'log' : 'bedroll', x + dx, y + dy, fw, fh, fw === 2 ? 1.57 : 0, true);
      byWall(r, rng.pick(['crate', 'barrel', 'sack']), rng.int(2, 4));
      if (rng.chance(0.4)) byWall(r, 'tent', 1);
    },
    den: (r) => {
      scatter(r, ['nest'], rng.int(2, 4), false);
      scatter(r, ['bones', 'bones', 'junk'], rng.int(2, 5), false);
    },
    chief: (r) => {
      byWall(r, 'throne', 1);
      byWall(r, 'chest', 1);
      scatter(r, ['treasure', 'nest', 'bones'], rng.int(2, 4), false);
      byWall(r, 'brazier', 2);
    },
    cave: (r) => {
      for (let k = 0; k < Math.round(r.cells.length / 22); k++) rock(...cellXY(rng.pick(r.cells)), 1);
      for (let k = 0; k < Math.round(r.cells.length / 30); k++) {
        const c = centreOf(rng.pick(r.cells));
        if (!used[at(Math.floor(c.x), Math.floor(c.y))]) features.push({ t: 'debris', x: c.x, y: c.y, r: r2(rng.range(0.25, 0.45)) });
      }
      if (rng.chance(0.4)) scatter(r, ['bones'], rng.int(1, 2), false);
    },
    pool: (r) => {
      const m = middle(r, 3, 3);
      if (m !== undefined) pool({ x: (m % W) + 1.5, y: Math.floor(m / W) + 1.5 }, rng.range(1.6, 2.4), kind === 'ice' ? 'ice' : 'deep');
      dress.cave(r);
    },
    sinkhole: (r) => {
      for (let k = 0, made = 0; k < 20 && made < rng.int(1, 3); k++) {
        const [x, y] = cellXY(rng.pick(r.cells));
        if (hole(x, y, rng.pick([2, 2, 3]), 'pit')) made++;
      }
      dress.cave(r);
    },
    fungus: (r) => {
      for (let k = 0; k < Math.round(r.cells.length / 9); k++) {
        const [x, y] = cellXY(rng.pick(r.cells));
        if (rng.chance(0.25)) put('mushroom', x, y, 2, 2);
        else put(rng.pick(['mushroom', 'mushroom', 'fungus']), x, y);
      }
      scatter(r, ['crystal'], rng.int(0, 2), false);
    },
    crystals: (r) => {
      for (let k = 0; k < Math.round(r.cells.length / 12); k++) put('crystal', ...cellXY(rng.pick(r.cells)));
      for (let k = 0; k < Math.round(r.cells.length / 40); k++) rock(...cellXY(rng.pick(r.cells)), rng.pick([1, 2]));
    },
    lake: (r) => {
      const m = middle(r, 4, 4);
      if (m !== undefined) pool({ x: (m % W) + 2, y: Math.floor(m / W) + 2 }, rng.range(2.4, Math.max(2.6, Math.sqrt(r.cells.length) / 2.4)), 'deep');
      scatter(r, ['mushroom', 'fungus'], rng.int(3, 6), false);
    },
    lava: (r) => {
      for (let k = 0, made = 0; k < 30 && made < Math.max(1, Math.round(r.cells.length / 45)); k++) {
        const [x, y] = cellXY(rng.pick(r.cells));
        if (hole(x, y, rng.pick([2, 3, 3, 4]), 'lava')) made++;
      }
      for (let k = 0; k < Math.round(r.cells.length / 30); k++) rock(...cellXY(rng.pick(r.cells)), 1);
    },
    ice: (r) => {
      for (let k = 0; k < Math.max(1, Math.round(r.cells.length / 50)); k++) {
        const c = centreOf(rng.pick(r.cells));
        pool(c, rng.range(1.2, 2.4), 'ice');
      }
      for (let k = 0; k < Math.round(r.cells.length / 25); k++) rock(...cellXY(rng.pick(r.cells)), 1);
    },
    ore: (r) => {
      byWall(r, 'ore', rng.int(2, 4));
      byWall(r, rng.pick(['crate', 'tools']), rng.int(1, 2));
      if (rng.chance(0.5)) scatter(r, ['cart'], 1, false);
      dress.cave(r);
    },
    hoard: (r) => {
      const m = middle(r, 3, 3, 1);
      if (m !== undefined) put('hoard', ...cellXY(m), 3, 3);
      scatter(r, ['treasure', 'treasure', 'skeleton', 'bones', 'shield', 'weapons'], rng.int(5, 9), false);
      dress.cave(r);
    },
    cistern: (r) => {
      const m = middle(r, 3, 3);
      if (m !== undefined) pool({ x: (m % W) + 1.5, y: Math.floor(m / W) + 1.5 }, rng.range(1.5, 2.2), 'sewage');
      byWall(r, 'grate', rng.int(1, 3));
      scatter(r, ['junk', 'bones'], rng.int(1, 3), false);
    },
    flooded: (r) => {
      const m = middle(r, 2, 2);
      if (m !== undefined) pool({ x: (m % W) + 1, y: Math.floor(m / W) + 1 }, Math.max(1.6, Math.sqrt(r.cells.length) / 2.3), 'deep');
      collapse(r, rng.int(4, 9));
      if (r.built) for (let k = 0; k < 2; k++) rock(...cellXY(rng.pick(r.cells)), 1);
    },
  };

  // Sewers: a channel of filth down the middle of every passage.
  if (kind === 'sewer')
    for (const s of strips) {
      if (s.x1 - s.x0 < 2 && s.y1 - s.y0 < 2) continue;
      const cells: number[] = [];
      if (s.across) for (let x = s.x0; x <= s.x1; x++) cells.push(at(x, s.y0 + 1));
      else for (let y = s.y0; y <= s.y1; y++) cells.push(at(s.x0 + 1, y));
      // Runs of passage squares (not inside rooms).
      let run: number[] = [];
      const flush = () => {
        if (run.length >= 2) {
          const [ax, ay] = cellXY(run[0]);
          const [bx, by] = cellXY(run[run.length - 1]);
          features.push({ t: 'puddle', kind: 'sewage', poly: [{ x: ax + 0.15, y: ay + 0.15 }, { x: bx + 0.85, y: ay + 0.15 }, { x: bx + 0.85, y: by + 0.85 }, { x: ax + 0.15, y: by + 0.85 }] });
          for (const c of run) used[c] = 1;
        }
        run = [];
      };
      for (const c of cells) {
        if (c >= 0 && c < W * H && mat[c] && owner[c] === -2) run.push(c);
        else flush();
      }
      flush();
    }

  // Mines: rails along the tunnels, carts on them, timber props holding up the roof.
  if (kind === 'mine')
    for (const t of tunnels) {
      if (!rng.chance(0.75)) continue;
      // Only where the tunnel is roomy (rails don't run along the wall).
      const ok = (p: Point) => roomyCell(Math.floor(p.x), Math.floor(p.y), 1) && owner[at(Math.floor(p.x), Math.floor(p.y))] !== undefined;
      let run: Point[] = [];
      const flush = () => {
        // Every square or so along it.
        const pts: Point[] = [];
        let d = 0;
        for (let i = 0; i < run.length; i++) {
          if (i > 0) d += dist(run[i - 1], run[i]);
          if (i === 0 || d >= 1 || i === run.length - 1) {
            pts.push({ x: r2(run[i].x), y: r2(run[i].y) });
            d = 0;
          }
        }
        if (pts.length >= 5) {
          features.push({ t: 'rail', pts });
          for (const p of pts) used[at(Math.floor(p.x), Math.floor(p.y))] = 1;
          if (rng.chance(0.5)) {
            const k = rng.int(1, pts.length - 2);
            const a = Math.atan2(-(pts[k + 1].x - pts[k - 1].x), pts[k + 1].y - pts[k - 1].y);
            features.push({ t: 'furniture', kind: 'cart', x: pts[k].x, y: pts[k].y, w: 1, h: 2, a: r2(a) });
          }
        }
        run = [];
      };
      for (const p of t) {
        if (inside(Math.floor(p.x), Math.floor(p.y)) && ok(p)) run.push(p);
        else flush();
      }
      flush();
    }
  if (kind === 'mine' || kind === 'hideout')
    for (const t of tunnels) {
      let d = rng.range(2, 6);
      for (let i = 1; i < t.length - 1; i++) {
        d += dist(t[i - 1], t[i]);
        if (d < 7) continue;
        const p = t[i];
        if (!open(Math.floor(p.x), Math.floor(p.y))) continue;
        const u = { x: t[i + 1].x - t[i - 1].x, y: t[i + 1].y - t[i - 1].y };
        const l = Math.hypot(u.x, u.y) || 1;
        const n = { x: -u.y / l, y: u.x / l };
        const reach = (s: number) => {
          let k = 0;
          while (k < 4 && open(Math.floor(p.x + n.x * s * (k + 0.25)), Math.floor(p.y + n.y * s * (k + 0.25)))) k += 0.25;
          return k;
        };
        const [l1, l2] = [reach(1), reach(-1)];
        const span = Math.round(l1 + l2);
        if (span < 2 || span > 4) continue;
        const c = { x: p.x + (n.x * (l1 - l2)) / 2, y: p.y + (n.y * (l1 - l2)) / 2 };
        features.push({ t: 'furniture', kind: 'beam', x: r2(c.x), y: r2(c.y), w: span, h: 1, a: r2(Math.atan2(n.y, n.x)) });
        d = 0;
      }
    }

  // Dress the rooms, then now and then a fight long over or a fall of rock.
  for (const r of order) {
    dress[r.role]?.(r);
    if (r.role !== 'battle' && rng.chance(st.aftermath)) aftermath(r, rng.int(2, 5));
    if (r.role !== 'collapsed' && r.role !== 'flooded' && rng.chance(st.collapse)) collapse(r, rng.int(4, 9));
  }
  // Built rooms: a few have pillars.
  for (const r of order) {
    if (!r.built || r.role === 'altar' || r.round) continue;
    if (r.w >= 7 && r.h >= 7 && rng.chance(0.35)) for (const x of [r.x + 2, r.x + r.w - 3]) for (const y of [r.y + 2, r.y + r.h - 3]) pillar(x, y);
  }
  // Rough places: rubble and a few stalagmites in the tunnels too.
  if (hasRough)
    for (let k = 0; k < Math.round(W * H / 220); k++) {
      const c = rng.int(0, W * H - 1);
      if (!mat[c] || owner[c] !== -3 || used[c] || clear[c] || solid[c]) continue;
      const p = centreOf(c);
      features.push({ t: 'debris', x: r2(p.x + rng.range(-0.2, 0.2)), y: r2(p.y + rng.range(-0.2, 0.2)), r: r2(rng.range(0.2, 0.4)) });
    }
  if (kind === 'ice' || kind === 'cave' || kind === 'underdark') for (let k = 0; k < Math.round(W * H / 400); k++) rock(...cellXY(rng.int(0, W * H - 1)), 1);

  // Small things lying about (none of them in the way): bones, broken planks, sacks and junk,
  // torches on the walls where someone lives, cobwebs in the corners of old stone, puddles.
  const LITTER: Partial<Record<UndergroundKind, string[]>> = {
    dungeon: ['bones', 'planks', 'sack', 'junk', 'bones'],
    crypt: ['bones', 'bones', 'urn', 'junk'],
    mine: ['planks', 'planks', 'sack', 'tools', 'ore'],
    cave: ['bones'],
    temple: ['bones', 'candles', 'junk', 'sack'],
    hideout: ['sack', 'planks', 'junk', 'bones'],
    ruin: ['planks', 'planks', 'bones', 'junk'],
    sewer: ['junk', 'junk', 'bones', 'planks'],
    warren: ['bones', 'bones', 'junk', 'planks', 'sack'],
    lair: ['bones', 'bones', 'weapons', 'shield'],
    underdark: ['mushroom', 'mushroom', 'bones'],
    lava: ['bones'],
    ice: ['bones'],
    cellar: ['sack', 'planks', 'junk'],
  };
  const lit = ['dungeon', 'temple', 'hideout', 'warren', 'mine', 'cellar'].includes(kind);
  const webs = ['dungeon', 'crypt', 'ruin', 'temple', 'cellar', 'sewer'].includes(kind);
  const wet = ['cave', 'sewer', 'ruin', 'underdark', 'mine', 'dungeon', 'crypt'].includes(kind);
  for (const r of order) {
    const litter = LITTER[kind] ?? ['bones', 'junk'];
    // (Fewer in caves no one lives in.)
    scatter(r, litter, st.natural && !lit ? Math.round(r.cells.length / 80) : Math.max(1, Math.round(r.cells.length / 14)), true);
    const sides = againstWall(r);
    if (lit && (r.built || kind !== 'dungeon')) {
      let n = 0;
      for (const s of sides) {
        if (n >= Math.min(2, 1 + Math.floor(r.cells.length / 30))) break;
        if (!free(s.x, s.y)) continue;
        features.push({ t: 'furniture', kind: 'sconce', x: s.x + 0.5, y: s.y + 0.5, w: 1, h: 1, a: FACING[s.side] });
        used[at(s.x, s.y)] = 1;
        n++;
      }
    }
    if (webs) {
      let n = 0;
      for (const s of sides) {
        if (n >= 2) break;
        const next = (s.side + 1) % 4;
        const [dx, dy] = DIRS[next];
        if (open(s.x + dx, s.y + dy) || !free(s.x, s.y) || !rng.chance(0.6)) continue;
        features.push({ t: 'furniture', kind: 'cobweb', x: s.x + 0.5, y: s.y + 0.5, w: 1, h: 1, a: FACING[next] });
        used[at(s.x, s.y)] = 1;
        n++;
      }
    }
    if (wet && rng.chance(kind === 'sewer' || kind === 'cave' || kind === 'ruin' ? 0.7 : 0.35)) {
      const c = rng.pick(r.cells);
      const [x, y] = cellXY(c);
      if (free(x, y)) pool({ x: x + 0.5 + rng.range(-0.3, 0.3), y: y + 0.5 + rng.range(-0.3, 0.3) }, rng.range(0.7, 1.1), 'water');
    }
  }
  // Loose rubble in the tunnels and passages too (small: not hard going).
  for (let k = 0; k < Math.round((W * H) / 160); k++) {
    const c = rng.int(0, W * H - 1);
    if (!mat[c] || owner[c] >= 0 || used[c] || clear[c] || solid[c]) continue;
    const p = centreOf(c);
    features.push({ t: 'debris', x: r2(p.x + rng.range(-0.25, 0.25)), y: r2(p.y + rng.range(-0.25, 0.25)), r: r2(rng.range(0.15, 0.32)) });
  }

  // Room numbers (the DM's notes).
  order.forEach((r, k) => {
    const m = middleOf(r);
    features.push({ t: 'label', x: r2(m.x), y: r2(m.y), text: String(k + 1) });
  });

  // 6. Monsters suited to the party's level and the place.
  const text = `${ctx.description} ${ctx.mood}`.toLowerCase();
  let table = st.monsters;
  if (kind !== 'crypt' && /haunt|undead|ghost|cursed/.test(text)) table = [...table, ...UNDEAD];
  if (kind !== 'temple' && /cult/.test(text)) table = [...table, ...STYLES.temple.monsters.slice(0, 4)];
  const groups = (ctx.size === 'small' ? 1 : ctx.size === 'large' ? 3 : 2) + (kind === 'warren' ? 1 : 0);
  const spots = order
    .slice(1)
    .reverse()
    .flatMap((r) => (r.anchor ? [{ ...r.anchor, deep: r === deep }] : []));
  const encounters: NonNullable<Place['encounters']> = [];
  if (kind === 'lair' && spots.length) {
    const [monster] = dragonFor(ctx);
    const s = spots.find((p) => p.deep) ?? spots[0];
    encounters.push({ monster, count: 1, x: s.x, y: s.y });
    spots.splice(spots.indexOf(s), 1);
  }
  const suitable = table.filter(([, cr]) => cr <= Math.max(0.25, ctx.level / 2) && cr >= ctx.level / 8);
  for (let g = 0, n = Math.min(groups, rooms.length - 1); g < n && spots.length; g++) {
    const [monster, cr] = rng.pick(suitable.length ? suitable : table.slice(0, 2));
    const spot = spots.splice(rng.int(0, Math.min(spots.length - 1, 2)), 1)[0];
    encounters.push({ monster, count: Math.max(1, Math.min(6, Math.round(ctx.level / Math.max(cr, 0.25) / 3))), x: spot.x, y: spot.y });
  }

  return {
    name: name || rng.pick(st.names),
    kind: st.natural ? 'cave' : 'dungeon',
    seed,
    size: { w: W, h: H },
    ground: 'paper',
    features,
    walls: walls.map((w) => w.map(r2)),
    entrances,
    npcs: [],
    start,
    context: { ...ctx, underground: kind },
    encounters,
  };
}
