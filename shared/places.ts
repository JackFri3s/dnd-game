// Places: the world is a set of maps (a village, a building's interior, a cave...)
// linked by entrances. Each is generated from a seed and can be edited by the DM.

import { place, strip } from './audience.ts';
import type { Biome } from './biomes.ts';
import type { UndergroundKind } from './underground.ts';
import type { Trap } from './traps.ts';
import type { Point } from './geometry.ts';
import type { Loot } from './treasure.ts';
import { inRampart, wallTops } from './rampart.ts';
import { dist, distToPolyline, pointInPoly } from './shapes.ts';

/** 'wild': open land (a forest clearing, a road through the hills, a stretch of coast). */
export type PlaceKind = 'blank' | 'village' | 'building' | 'cave' | 'dungeon' | 'wild';
export type BuildingType = 'house' | 'inn' | 'smithy' | 'temple' | 'shop' | 'farm' | 'hall' | 'ruin' | 'keep' | 'mill' | 'stable' | 'tower' | 'library';
/**
 * Wet or open ground: water and blood are only looks; mud, deep water, ice and sewage are
 * difficult terrain; a pit (sinkhole) or lava has low walls round it (they stop a step, not sight).
 */
export type PuddleKind = 'water' | 'mud' | 'blood' | 'deep' | 'ice' | 'sewage' | 'pit' | 'lava';
export const PUDDLE_KINDS: PuddleKind[] = ['water', 'mud', 'blood', 'deep', 'ice', 'sewage', 'pit', 'lava'];

/** What a floor is made of (interiors, caves and dungeons). */
export type FloorMaterial = 'wood' | 'stone' | 'flag' | 'earth' | 'tile' | 'cave' | 'brick';
/** Wooden floors: rough planks, plain boards, wide boards, herringbone, parquet. */
export type Boards = 'planks' | 'wood' | 'wood2' | 'wood3' | 'wood4';
export type Roof = 'wood' | 'slate' | 'thatch';
/** What a roof is covered with, for drawing it (`roof` is the older, coarser choice). */
export type RoofLook = 'thatch' | 'tile-red' | 'tile-brown' | 'shingle' | 'slate';
export const ROOF_LOOKS: RoofLook[] = ['thatch', 'tile-red', 'tile-brown', 'shingle', 'slate'];
/** Kinds of tree (and tree-sized growths) out in the land; see shared/biome-land.ts. */
export type TreeKind = 'leafy' | 'pine' | 'birch' | 'dead' | 'palm' | 'willow' | 'snowy' | 'jungle' | 'mushroom' | 'charred' | 'fey' | 'cactus' | 'crystal';
/**
 * Patches of ground: 'dirt' worn ground, 'moss', 'sand', 'ash', 'snow' and 'glow'
 * only look different; 'water', 'sea' (and 'deep' sea), 'marsh', 'mud', 'thicket', 'scree', 'dune', 'ice', 'drift' and 'lava'
 * are difficult terrain (wading, swimming, climbing); a 'pit' (sinkhole, chasm) has walls round its edge.
 */
export type SquareShape = 'long' | 'rounded' | 'oval' | 'wedge' | 'L' | 'widening';
/** How a fence is built: a timber rail fence, a hedge, or a low dry-stone wall. */
/**
 * Something in or along a stream, at (x, y), about r squares in size (a log, reeds, mud: r is half
 * its length, lying along a), and why it is there:
 * - rock: in the water. why bend (the outside of a bend, where the current cuts) or run (a fast
 *   narrow stretch).
 * - log: a fallen tree lying out from the bank into the water (why tree: one stood by the bank).
 * - reeds: a reed bed at the edge of slow water (why slow: the inside of a bend, where it pools).
 * - bush: a bush leaning out over the bank (why wood: by a wood; bank: on its own).
 * - mud: a bank trodden bare to the water (why lane: a lane or a path comes down to it; pasture:
 *   beasts drink there; ford: either side of the ford).
 * - ford: the shallows where a track wades across (centre; a: the way across; r: half its length).
 * - stones: a stepping stone at the ford (why ford).
 */
export type StreamBit = {
  k: 'rock' | 'log' | 'reeds' | 'bush' | 'mud' | 'ford' | 'stones';
  x: number;
  y: number;
  r: number;
  a?: number;
  why: 'bend' | 'run' | 'tree' | 'slow' | 'wood' | 'bank' | 'lane' | 'pasture' | 'ford' | 'track';
};
/** How a bridge is built: planks on beams with rails (roads, docks) or logs lashed side by side (footpaths). */
export type BridgeKind = 'plank' | 'log';
export const BRIDGE_KINDS: readonly BridgeKind[] = ['plank', 'log'];

export const STREAM_BITS: readonly StreamBit['k'][] = ['rock', 'log', 'reeds', 'bush', 'mud', 'ford', 'stones'];
export const STREAM_WHYS: readonly StreamBit['why'][] = ['bend', 'run', 'tree', 'slow', 'wood', 'bank', 'lane', 'pasture', 'ford', 'track'];

export type FenceLook = 'rail' | 'hedge' | 'drystone';
export const FENCE_LOOKS: readonly FenceLook[] = ['rail', 'hedge', 'drystone'];
export const SQUARE_SHAPES: readonly SquareShape[] = ['long', 'rounded', 'oval', 'wedge', 'L', 'widening'];
export type PatchKind = 'dirt' | 'moss' | 'sand' | 'ash' | 'snow' | 'glow' | 'water' | 'sea' | 'deep' | 'marsh' | 'mud' | 'thicket' | 'scree' | 'dune' | 'ice' | 'drift' | 'lava' | 'pit';
export const PATCH_KINDS: PatchKind[] = ['dirt', 'moss', 'sand', 'ash', 'snow', 'glow', 'water', 'sea', 'deep', 'marsh', 'mud', 'thicket', 'scree', 'dune', 'ice', 'drift', 'lava', 'pit'];
export const TREE_KINDS: TreeKind[] = ['leafy', 'pine', 'birch', 'dead', 'palm', 'willow', 'snowy', 'jungle', 'mushroom', 'charred', 'fey', 'cactus', 'crystal'];
/** Patches that are difficult terrain. */
export const HARD_PATCHES = new Set<PatchKind>(['water', 'sea', 'deep', 'marsh', 'mud', 'thicket', 'scree', 'dune', 'ice', 'drift', 'lava']);

/** A piece of a building: a rectangle (centre, size, angle) or, when round, a circle (diameter w). */
export interface BuildingPart {
  x: number;
  y: number;
  w: number;
  h: number;
  a: number;
  round?: boolean;
  /**
   * Roof shape for this piece (a round piece always has a cone). lean: a lean-to, one slope down
   * from its first side (corners 0-1 of `rect`, against the building) to the far one.
   */
  roof?: 'hip' | 'gable' | 'lean';
  /** Corners cut off at 45 degrees: how far along the walls from each corner (rect's order), 0 for none. */
  cut?: number[];
}

/**
 * Things drawn on the map (map units: 1 = 5 ft). Angles `a` are in radians.
 * `bid` ties a thing to a building (its rooms, furniture, doors and windows move with it).
 */
export type Feature = (
  /**
   * A road (w: its width in squares). ws: its width at each point of pts, where it varies (worn
   * wider where carts turn or wait, narrower between buildings; none: w all along). path: a
   * footpath trodden across the grass (to a door, a well, a gate, a shortcut), not a cart road.
   */
  | { t: 'road'; pts: Point[]; w: number; ws?: number[]; path?: boolean }
  /**
   * A village's square or market place. shape (villages; older ones have none): long, rounded,
   * oval, wedge (where a road forks off), L, or widening (the road just widens); edge 0–1: how
   * clearly it is a square, 1 = paved to a clear edge with houses tight all round, 0 = the edge
   * fades into the road and the grass. poly is the open ground left between the buildings that
   * face it and the roads that come in; core (villages; older ones have none): the most worn
   * middle inside it, where cobbles or packed earth show (the ground fades from core out to poly).
   */
  | { t: 'square'; poly: Point[]; shape?: SquareShape; edge?: number; core?: Point[] }
  | { t: 'field'; poly: Point[]; a?: number; crop?: 'soil' | 'green' | 'gold' } // a: furrow direction
  /**
   * A river or a stream (w: its width). ws: its width at each point of pts (villages: pools at the
   * bends, narrow runs, wide and shallow at a ford). bits: what is in and along it, each with why.
   */
  | { t: 'water'; pts: Point[]; w: number; ws?: number[]; bits?: StreamBit[] }
  /**
   * A bridge from a to b, w wide. kind: how it is built (older maps have none: planks). Roads
   * cross on plank bridges with rails, a footpath on a narrow bridge of logs (see BRIDGE_KINDS).
   */
  | { t: 'bridge'; a: Point; b: Point; w: number; kind?: BridgeKind }
  | {
      t: 'building';
      poly: Point[]; // the main part's outline (older buildings: the whole building)
      type: BuildingType;
      ruined?: boolean;
      label?: string;
      roof?: Roof;
      id?: string;
      /** The pieces it's made of (main part, wings, towers); older buildings have none. */
      parts?: BuildingPart[];
      /** Its walls: the outline (with doorways) and the walls between rooms. */
      walls?: number[][];
      /** How it was made, so its upper floor can be made later with the same shape. */
      spec?: { seed: number; c: Point; u: Point; n: Point; W: number; D: number; shape: string; wealth?: 'poor' | 'rich' };
      /**
       * For drawing it (villages; older buildings have none): its roof covering, how many storeys
       * tall it stands, where its chimneys come through the roof (map squares) and whether they smoke.
       */
      roofLook?: RoofLook;
      storeys?: number;
      chimneys?: Point[];
      smoke?: boolean;
    }
  | { t: 'tree'; x: number; y: number; r: number; kind?: TreeKind } // no kind: a leafy tree
  | { t: 'patch'; poly: Point[]; kind: PatchKind } // ground that looks (or moves) different: woods, water, marsh, scree...
  | { t: 'cliff'; pts: Point[]; high?: boolean } // a ridge's edge (climbing it is hard going), high: a cliff (blocks); the high side is on the left
  | { t: 'rock'; poly: Point[] }
  | { t: 'fence'; pts: Point[]; stone?: boolean; look?: FenceLook } // stone: a town wall; look: how it's built (else the screens pick)
  | { t: 'tower'; x: number; y: number; r: number } // a round tower on a town wall (older maps: now part of the 'rampart')
  /**
   * The wall round a village, a town or a city, all of it in one (older maps have fences and round
   * towers instead). What the rules make of it is worked out in shared/rampart.ts.
   * kind: 'stone' with battlements, or 'logs', sharpened at the top.
   * lines: the middle of each stretch of wall from gate to gate, the inside always on the same
   *   hand (at (-uy, ux) for a stretch that runs along (ux, uy)). thick: how thick it stands there.
   * walk: people can walk along the top, between the parapet outside and the open inner edge
   *   (none: a bare row of logs, with lookouts). high: how high they stand up there, in feet.
   * towers: square towers (stone; new ones only stand out on the outside, open to the walk) or lookout platforms (logs): middle, w along the wall, d across it.
   * gates: a gatehouse: middle, a the wall's direction, w the way through, len its whole length
   *   along the wall (a block either side of the way through), d how deep it is; top: the walk goes
   *   on over it, `jut` squares further out over the way through, its corners slanting; over: it spans a road or the river; rooms: its blocks are guard rooms.
   * ditch: the middle of a dry ditch out before it, two squares wide (Difficult Terrain); boards go
   *   over it at the first road gate.
   * ups: the ways up: the box it is drawn in (a: the way it climbs) and the squares it takes, from
   *   the foot on the ground, over the steps (stairs), to the first square of the walk.
   */
  | {
      t: 'rampart';
      kind: 'stone' | 'logs';
      thick: number;
      high: number;
      walk?: boolean;
      lines: Point[][];
      towers: { x: number; y: number; w: number; d: number; a: number }[];
      gates: { x: number; y: number; a: number; w: number; len: number; d: number; over: 'road' | 'river'; top?: boolean; jut?: number; rooms?: boolean }[];
      ups: { kind: 'stairs' | 'ladder'; x: number; y: number; w: number; d: number; a: number; path: Point[] }[];
      ditch?: Point[][];
    }
  | { t: 'well'; x: number; y: number }
  | { t: 'stall'; x: number; y: number; w: number; h: number; a: number; color: string } // market stall
  // building interiors; `boards`: how a wooden floor is laid (by the room's use and the building's standing)
  // (`raised`: a platform a step up, `step` its step: middle, width along it, turn)
  | { t: 'floor'; poly: Point[]; room?: string; material?: FloorMaterial; boards?: Boards; raised?: boolean; step?: { x: number; y: number; w: number; a: number } }
  | { t: 'cells'; d: string; material?: FloorMaterial } // cave and dungeon floor, as SVG path data
  /**
   * v: which picture of its kind to draw (the art's variant, taken modulo how many there are;
   * none: picked from where it stands), so things of a kind side by side look different.
   * s: drawn a little bigger or smaller than its squares (0.85–1.15; none: 1), for loose heaps.
   */
  | { t: 'furniture'; kind: string; x: number; y: number; w: number; h: number; a: number; v?: number; s?: number; who?: Point } // who: where a villager began (shared/daily.ts)
  | { t: 'door'; x: number; y: number; a: number; w: number; id?: string; open?: boolean; locked?: boolean; secret?: boolean } // across a doorway, a = direction of the wall; open/locked/secret as made (see Place.doors)
  | { t: 'window'; x: number; y: number; a: number; w: number }
  | { t: 'column'; x: number; y: number; r: number; round?: boolean }
  | { t: 'puddle'; poly: Point[]; kind?: PuddleKind }
  | { t: 'rail'; pts: Point[] } // mine-cart tracks
  | { t: 'rug'; x: number; y: number; w: number; h: number; a: number; color: string }
  | { t: 'stairs'; x: number; y: number; w: number; h: number; a: number } // steps go down towards angle a
  | { t: 'debris'; x: number; y: number; r: number }
) & { bid?: string };

export interface Entrance {
  id: string;
  name: string;
  /** 'up': stairs to the floor above (made from the building's own shape). */
  kind: 'building' | 'cave' | 'deeper' | 'up' | 'exit';
  building?: BuildingType;
  x: number;
  y: number;
  /** Where its place is, once generated. */
  targetId: string | null;
  /** Only the DM sees it (e.g. a trapdoor nobody has found yet). */
  hidden?: boolean;
  /** The building is part of this map (walk straight in): nothing to make behind the door. */
  embedded?: boolean;
  /** The building it belongs to (embedded buildings). */
  bid?: string;
}

export interface Npc {
  id: string;
  name: string;
  role: string;
  personality: string;
  look: string;
  secret: string;
  entranceId?: string; // the building they're usually found in
}

export interface PlaceContext {
  description: string;
  mood: string; // peaceful, haunted, war-torn, festive, abandoned...
  size: 'small' | 'medium' | 'large';
  level: number; // party level, for encounters
  /** The country it lies in (see shared/biomes.ts); missing means woodland. */
  biome?: Biome;
  /** Caves and dungeons: what kind of place under the ground (missing: chosen from the seed). */
  underground?: UndergroundKind;
  /** Villages: the places to learn a craft that were asked for (shared/village/schools.ts); missing or empty: none. */
  schools?: SchoolKind[];
}

export const SCHOOL_KINDS = ['library', 'training-yard', 'archery-range', 'grove', 'temple', 'inn'] as const;
export interface SchoolSpot {
  kind: SchoolKind;
  poly: Point[];
}

export type SchoolKind = (typeof SCHOOL_KINDS)[number];

export interface Place {
  /** Where classes are learnt, if the village has such places (shared/schools.ts). */
  schools?: SchoolSpot[];
  id: string;
  name: string;
  kind: PlaceKind;
  seed: number;
  parentId: string | null;
  parentEntranceId: string | null; // the entrance in the parent that leads here
  size: { w: number; h: number };
  ground: 'grass' | 'floor' | 'rock' | 'paper';
  features: Feature[];
  /** Lines that block movement (and later, sight): [x1, y1, x2, y2]. */
  walls: number[][];
  entrances: Entrance[];
  npcs: Npc[];
  start: Point; // where the party arrives
  context: PlaceContext;
  /** What the party has explored (see shared/vision.ts); sent to screens on its own, not with the map. */
  explored?: Record<string, string>;
  /** Suggested monsters (SRD indexes) for the DM to place. */
  encounters?: { monster: string; count: number; x: number; y: number }[];
  /** A stretch of road made for a fight on a trip (forgotten once the party moves on). */
  roadside?: boolean;
  /** Doors opened, closed, locked or unlocked during play (by door id); the rest are as made. */
  doors?: Record<string, DoorState>;
  /** Traps (the DM's secret until the party finds them). */
  traps?: Trap[];
  /** What's in its chests, barrels and desks, once decided (rolled when first searched, or set by the DM). */
  loot?: Record<string, Loot>;
  /**
   * Where people naturally stand (villages): behind the stalls, at the doors, by the well, at the
   * inn, at work in the yards. For putting townsfolk and NPCs where they look as if they belong;
   * the screens don't draw them. Older places have none.
   */
  stands?: Stand[];
  /** Villagers indoors for the night, off the map (shared/daily.ts). */
  indoors?: Feature[];
  /** The time of day its villagers were last set out for (none: as the map was made). */
  slot?: 'morning' | 'midday' | 'evening' | 'night';
  /** Its shops: haggled deals (character id → −0.1…) and limited goods sold. */
  shops?: Record<string, { deals?: Record<string, number>; sold?: Record<string, number> }>;
}

/** A spot where someone would stand: facing angle a (radians), and why they'd be there. */
export interface Stand {
  x: number;
  y: number;
  a: number;
  why: StandWhy;
  /** The building or stall group it belongs to, if any. */
  bid?: string;
}
export type StandWhy = 'stall' | 'door' | 'well' | 'inn' | 'work' | 'square';

export interface DoorState {
  open?: boolean;
  locked?: boolean;
  /** Smashed or forced off its hinges: open for good. */
  broken?: boolean;
  /** Damage taken so far (it breaks at its hit points). */
  damage?: number;
  /** A secret door looks like wall until someone finds it. */
  secret?: boolean;
  found?: boolean;
}

export type Door = Extract<Feature, { t: 'door' }>;

/** A door's state now: as changed in play, else as it was made. */
export function doorState(doors: Record<string, DoorState> | undefined, d: Door): Required<DoorState> {
  const s = d.id ? doors?.[d.id] : undefined;
  const secret = s?.secret ?? !!d.secret;
  const found = !!s?.found;
  if (s?.broken) return { open: true, locked: false, broken: true, damage: s.damage ?? 0, secret, found };
  return { open: s?.open ?? !!d.open, locked: s?.locked ?? !!d.locked, broken: false, damage: s?.damage ?? 0, secret, found };
}

/** Whether someone standing at `p` can reach the door. */
export const reachesDoor = (p: Point, d: Door) => dist(p, d) <= d.w / 2 + 1.3;

/** The line a closed door blocks: [x1, y1, x2, y2]. */
export const doorLine = (d: Door) => [d.x - (Math.cos(d.a) * d.w) / 2, d.y - (Math.sin(d.a) * d.w) / 2, d.x + (Math.cos(d.a) * d.w) / 2, d.y + (Math.sin(d.a) * d.w) / 2];

export interface PlaceSummary {
  id: string;
  name: string;
  kind: PlaceKind;
  parentId: string | null;
  roadside?: boolean;
  /** A walled town (drawn bigger on the regional map). */
  town?: boolean;
}

/** What the DM can make: a town is a village map, bigger, walled, with a keep. */
export type GenerateKind = PlaceKind | 'town';

export const PLACE_KINDS: { kind: GenerateKind; label: string }[] = [
  { kind: 'wild', label: 'Open land' },
  { kind: 'village', label: 'Village' },
  { kind: 'town', label: 'Town' },
  { kind: 'building', label: 'Building' },
  { kind: 'cave', label: 'Cave' },
  { kind: 'dungeon', label: 'Dungeon' },
  { kind: 'blank', label: 'Empty map' },
];

export const BUILDING_TYPES: { type: BuildingType; label: string }[] = [
  { type: 'house', label: 'House' },
  { type: 'inn', label: 'Inn' },
  { type: 'smithy', label: 'Smithy' },
  { type: 'temple', label: 'Temple' },
  { type: 'shop', label: 'Shop' },
  { type: 'farm', label: 'Farm' },
  { type: 'hall', label: 'Hall' },
  { type: 'ruin', label: 'Ruin' },
  { type: 'keep', label: 'Keep' },
  { type: 'mill', label: 'Mill' },
  { type: 'stable', label: 'Stables' },
  { type: 'tower', label: 'Watchtower' },
];

export const MOODS = ['peaceful', 'festive', 'busy', 'haunted', 'abandoned', 'war-torn', 'mysterious', 'dangerous'];

export const summarize = (p: Place): PlaceSummary => ({
  id: p.id,
  name: p.name,
  kind: p.kind,
  parentId: p.parentId,
  ...(p.roadside ? { roadside: true } : {}),
  ...(isTown(p) ? { town: true } : {}),
});

/** A village map with a stone wall round it (older towns: a stone fence). */
export const isTown = (p: Pick<Place, 'kind' | 'features'>) => p.kind === 'village' && p.features.some((f) => (f.t === 'fence' && f.stone) || (f.t === 'rampart' && f.kind === 'stone'));

/** What players and the Main Screen may see of a place: no secrets, no hidden doors, no planned monsters. */
export function publicPlace(p: Place): Place {
  // Secret doors nobody has found yet are just wall to the players.
  const hiddenDoors = p.features.filter((f): f is Door => f.t === 'door' && isHiddenDoor(p.doors, f));
  // (on whole hundredths, so they lie dead straight in their wall, and part of the building they're
  // in, so they're drawn as the same kind of wall: nothing on the map gives them away)
  const filled = hiddenDoors.map((d) => ({ d, line: doorLine(d).map((v) => Math.round(v * 100) / 100) }));
  const inside = (d: Door) => !!d.bid && p.features.some((f) => f.t === 'building' && f.id === d.bid && !!f.walls);
  const features = !filled.length ? p.features : p.features.filter((f) => !(f.t === 'door' && hiddenDoors.includes(f))).map((f) => {
    if (f.t !== 'building' || !f.walls || !f.id) return f;
    const own = filled.filter(({ d }) => d.bid === f.id);
    return own.length ? { ...f, walls: [...f.walls, ...own.map((o) => o.line)] } : f;
  });
  const loose = filled.filter(({ d }) => !inside(d)).map((o) => o.line);
  return strip({ ...p, features, walls: loose.length ? [...p.walls, ...loose] : p.walls, entrances: p.entrances.filter((e) => !e.hidden) }, place);
}

/** A secret door the party hasn't found. */
export function isHiddenDoor(doors: Record<string, DoorState> | undefined, d: Door) {
  const s = doorState(doors, d);
  return s.secret && !s.found && !s.broken;
}

/** Just inside the front door of a walk-in building (its entrance is just outside). */
export function insideDoor(place: Pick<Place, 'features'>, e: Pick<Entrance, 'x' | 'y' | 'bid'>): Point {
  const b = place.features.find((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && !!e.bid && f.id === e.bid);
  let best: Point | null = null;
  let bestD = 3;
  for (const f of place.features) {
    if (f.t !== 'door' || f.bid !== e.bid) continue;
    const d = Math.hypot(f.x - e.x, f.y - e.y);
    if (d < bestD) {
      bestD = d;
      best = f;
    }
  }
  if (!best) return { x: e.x, y: e.y };
  // Mirror the outside spot through the door, a little further in.
  const vx = best.x - e.x;
  const vy = best.y - e.y;
  const len = Math.hypot(vx, vy) || 1;
  const step = Math.max(len, 0.9);
  const p0 = { x: best.x + (vx / len) * step, y: best.y + (vy / len) * step };
  const p = b && !inBuilding(b, p0) ? { x: best.x + (vx / len) * 0.5, y: best.y + (vy / len) * 0.5 } : p0;
  if (!b) return p;
  // On the grid: the nearest square centre inside, with no wall between it and the doorway.
  const door = best;
  const walls = b.walls ?? [];
  const blocked = (q: Point) =>
    walls.some(([x1, y1, x2, y2]) => {
      const den = (q.x - door.x) * (y2 - y1) - (q.y - door.y) * (x2 - x1);
      if (Math.abs(den) < 1e-12) return false;
      const t = ((x1 - door.x) * (y2 - y1) - (y1 - door.y) * (x2 - x1)) / den;
      const u = ((x1 - door.x) * (q.y - door.y) - (y1 - door.y) * (q.x - door.x)) / den;
      return t > 1e-6 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9;
    });
  // Better a square clear of the walls and the door, so the rest of the party fits round it.
  const lines = [...walls, ...(best && 'a' in best ? [doorLine(best as Door)] : [])];
  const clearance = (q: Point) =>
    Math.min(
      9,
      ...lines.map(([x1, y1, x2, y2]) => {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const t = Math.max(0, Math.min(1, ((q.x - x1) * dx + (q.y - y1) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(q.x - x1 - dx * t, q.y - y1 - dy * t);
      }),
    );
  let spot: Point | null = null;
  let nearest = Infinity;
  for (let j = -2; j <= 2; j++)
    for (let i = -2; i <= 2; i++) {
      const q = { x: Math.floor(p.x) + 0.5 + i, y: Math.floor(p.y) + 0.5 + j };
      const d = Math.hypot(q.x - p.x, q.y - p.y) + (clearance(q) < 0.95 ? 3 : 0);
      if (d < nearest && Math.hypot(q.x - door.x, q.y - door.y) > 0.6 && inBuilding(b, q) && !blocked(q)) {
        nearest = d;
        spot = q;
      }
    }
  return spot ?? p;
}

/** Whether a point is inside a building (any of its pieces). */
export function inBuilding(b: Extract<Feature, { t: 'building' }>, p: Point): boolean {
  const parts = b.parts?.length ? b.parts : null;
  if (!parts) {
    // Older buildings: inside their outline.
    let inside = false;
    for (let i = 0, j = b.poly.length - 1; i < b.poly.length; j = i++) {
      const a = b.poly[i];
      const c = b.poly[j];
      if (a.y > p.y !== c.y > p.y && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  return parts.some((part) => {
    const dx = p.x - part.x;
    const dy = p.y - part.y;
    if (part.round) return Math.hypot(dx, dy) < part.w / 2;
    const lx = dx * Math.cos(part.a) + dy * Math.sin(part.a);
    const ly = -dx * Math.sin(part.a) + dy * Math.cos(part.a);
    if (!(Math.abs(lx) < part.w / 2 && Math.abs(ly) < part.h / 2)) return false;
    // (not in a cut corner)
    return !part.cut?.some((k, i) => k > 0 && part.w / 2 - (i === 1 || i === 2 ? lx : -lx) + part.h / 2 - (i >= 2 ? ly : -ly) < k);
  });
}

const wallCache = new WeakMap<Feature[], number[][]>();

/** Every wall of a place: its own, those of its buildings, and the wall round it. */
export function allWalls(place: Pick<Place, 'walls' | 'features'>): number[][] {
  const features = place.features ?? [];
  let built = wallCache.get(features);
  if (!built) {
    built = [...features.flatMap((f) => (f.t === 'building' && f.walls ? f.walls : [])), ...(wallTops(features)?.walls ?? [])];
    wallCache.set(features, built);
  }
  return built.length ? [...place.walls, ...built] : place.walls;
}

const looseCache = new WeakMap<number[][], { features: Feature[]; loose: number[][] }>();

/**
 * Walls of an outdoor map that nothing drawn stands on: the ones the DM drew with the
 * Wall tool. (A village's other walls trace its rocks, fences, towers and well, which
 * are drawn already.) Outdoors these are drawn as low stone walls, so what stops a
 * player can be seen.
 */
export function looseWalls(place: Pick<Place, 'walls' | 'features'>): number[][] {
  const cached = looseCache.get(place.walls);
  if (cached && cached.features === place.features) return cached.loose;
  // Outlines of the solid things, with a box around each to skip far ones quickly.
  const shapes: { lines: Point[][]; inside: (p: Point) => boolean; x0: number; y0: number; x1: number; y1: number }[] = [];
  const ring = (x: number, y: number, r: number) => Array.from({ length: 13 }, (_, k) => ({ x: x + Math.cos((k / 12) * Math.PI * 2) * r, y: y + Math.sin((k / 12) * Math.PI * 2) * r }));
  const add = (lines: Point[][], inside: (p: Point) => boolean = () => false) => {
    const all = lines.flat();
    if (!all.length) return;
    const xs = all.map((p) => p.x);
    const ys = all.map((p) => p.y);
    shapes.push({ lines, inside, x0: Math.min(...xs) - 1, y0: Math.min(...ys) - 1, x1: Math.max(...xs) + 1, y1: Math.max(...ys) + 1 });
  };
  for (const f of place.features) {
    if (f.t === 'rock') add([[...f.poly, f.poly[0]]], (p) => pointInPoly(p, f.poly));
    else if (f.t === 'fence') add([f.pts]);
    else if (f.t === 'cliff') add([f.pts]);
    else if (f.t === 'patch' && f.kind === 'pit') add([[...f.poly, f.poly[0]]], (p) => pointInPoly(p, f.poly));
    else if (f.t === 'tower' || f.t === 'column') add([ring(f.x, f.y, f.r)], (p) => Math.hypot(p.x - f.x, p.y - f.y) <= f.r);
    else if (f.t === 'well') add([ring(f.x, f.y, 0.85)], (p) => Math.hypot(p.x - f.x, p.y - f.y) <= 0.85);
    else if (f.t === 'building') add([[...f.poly, f.poly[0]]], (p) => inBuilding(f, p) || pointInPoly(p, f.poly));
  }
  const loose = place.walls.filter(([x1, y1, x2, y2]) => {
    // A wall belongs to a shape when its middle lies on (or in) it.
    const m = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    return !shapes.some((s) => m.x >= s.x0 && m.x <= s.x1 && m.y >= s.y0 && m.y <= s.y1 && (s.inside(m) || s.lines.some((l) => distToPolyline(m, l) < 0.45)));
  });
  looseCache.set(place.walls, { features: place.features, loose });
  return loose;
}

const lowCache = new WeakMap<number[][], { features: Feature[]; low: Set<number[]> }>();

/**
 * Outdoors, the walls one can see over: the DM's low stone walls, and the walls along
 * wooden fences and wells. They still stop movement and give half cover, but don't
 * block sight. (Indoors every wall is a full wall.)
 */
export function lowWalls(place: Pick<Place, 'walls' | 'features'> & { kind?: PlaceKind }): Set<number[]> {
  const cached = lowCache.get(place.walls);
  if (cached && cached.features === place.features) return cached.low;
  if (place.kind !== 'village' && place.kind !== 'wild' && place.kind !== 'blank') {
    // Under the ground: the edges of pits and lava (one sees across them, but can't step in).
    const edges = new Set<string>();
    for (const f of place.features) {
      if (f.t !== 'puddle' || (f.kind !== 'pit' && f.kind !== 'lava')) continue;
      f.poly.forEach((p, i) => {
        const q = f.poly[(i + 1) % f.poly.length];
        edges.add(`${p.x},${p.y},${q.x},${q.y}`);
      });
    }
    const low = new Set(edges.size ? place.walls.filter((w) => edges.has(w.join(','))) : []);
    lowCache.set(place.walls, { features: place.features, low });
    return low;
  }
  const low = new Set(looseWalls(place));
  const fences = place.features.filter((f): f is Extract<Feature, { t: 'fence' }> => f.t === 'fence' && !f.stone);
  const wells = place.features.filter((f): f is Extract<Feature, { t: 'well' }> => f.t === 'well');
  // (cliff edges and the rims of pits: one sees across them)
  const edges = place.features.flatMap((f) => (f.t === 'cliff' ? [f.pts] : f.t === 'patch' && f.kind === 'pit' ? [[...f.poly, f.poly[0]]] : []));
  const boxes = edges.map((pts) => [Math.min(...pts.map((p) => p.x)) - 1, Math.min(...pts.map((p) => p.y)) - 1, Math.max(...pts.map((p) => p.x)) + 1, Math.max(...pts.map((p) => p.y)) + 1]);
  for (const w of place.walls) {
    const m = { x: (w[0] + w[2]) / 2, y: (w[1] + w[3]) / 2 };
    if (fences.some((f) => distToPolyline(m, f.pts) < 0.45) || wells.some((f) => Math.abs(Math.hypot(m.x - f.x, m.y - f.y) - 0.85) < 0.45)) low.add(w);
    else if (edges.some((pts, i) => m.x >= boxes[i][0] && m.x <= boxes[i][2] && m.y >= boxes[i][1] && m.y <= boxes[i][3] && distToPolyline(m, pts) < 0.45)) low.add(w);
  }
  lowCache.set(place.walls, { features: place.features, low });
  return low;
}

/**
 * Whether a creature `span` squares across can stand with its middle at `p`: not on
 * furniture, stairs, a stall or a pillar, and on no square a wall or door runs through.
 * Used to put the party down when it arrives (walking into a building, going to a place),
 * so nobody starts the scene on a table or half in a wall.
 */
export function goodFooting(place: Pick<Place, 'walls' | 'features'>, p: Point, span = 1): boolean {
  const half = span / 2;
  // The middle of the square(s), a little either way: the corner of a table may poke in, no more.
  const probes = [p, ...[-1, 1].flatMap((sx) => [-1, 1].map((sy) => ({ x: p.x + sx * half * 0.3, y: p.y + sy * half * 0.3 })))];
  const inRect = (f: { x: number; y: number; w: number; h: number; a: number }, q: Point) => {
    const dx = q.x - f.x;
    const dy = q.y - f.y;
    const lx = dx * Math.cos(f.a) + dy * Math.sin(f.a);
    const ly = -dx * Math.sin(f.a) + dy * Math.cos(f.a);
    return Math.abs(lx) < f.w / 2 && Math.abs(ly) < f.h / 2;
  };
  for (const f of place.features) {
    if (Math.abs(('x' in f ? f.x : p.x) - p.x) > 8 || Math.abs(('y' in f ? f.y : p.y) - p.y) > 8) continue; // far away
    if ((f.t === 'furniture' || f.t === 'stairs' || f.t === 'stall') && probes.some((q) => inRect(f, q))) return false;
    if (f.t === 'column' && Math.hypot(f.x - p.x, f.y - p.y) < f.r + half) return false;
    if (f.t === 'door' && segmentDistance(p, doorLine(f)) < half - 0.001) return false;
  }
  if (inRampart(place.features, p)) return false;
  // A wall through the square (one along its edge is fine).
  return !allWalls(place).some((w) => segmentDistance(p, w) < half - 0.001);
}

function segmentDistance(p: Point, [x1, y1, x2, y2]: number[]) {
  if (Math.min(x1, x2) - p.x > 2 || p.x - Math.max(x1, x2) > 2 || Math.min(y1, y2) - p.y > 2 || p.y - Math.max(y1, y2) > 2) return Infinity;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - x1 - dx * t, p.y - y1 - dy * t);
}

/** Whether moving from a to b crosses a wall or a closed door. */
export function crossesWall(place: Pick<Place, 'walls' | 'features' | 'doors'> | undefined, a: Point, b: Point): boolean {
  return !!blockedBy(place, a, b);
}

/** What stops a move from a to b, if anything. */
export function blockedBy(place: Pick<Place, 'walls' | 'features' | 'doors'> | undefined, a: Point, b: Point): 'wall' | 'door' | null {
  if (!place) return null;
  for (const f of place.features ?? []) {
    if (f.t !== 'door' || doorState(place.doors, f).open) continue;
    const [x1, y1, x2, y2] = doorLine(f);
    if (segmentsIntersect(a.x, a.y, b.x, b.y, x1, y1, x2, y2)) return 'door';
  }
  for (const [x1, y1, x2, y2] of allWalls(place)) {
    if (segmentsIntersect(a.x, a.y, b.x, b.y, x1, y1, x2, y2)) return 'wall';
  }
  return null;
}

/** Gives every door an id (doors made by older versions or drawn in the editor have none). */
export function ensureDoorIds(features: Feature[]) {
  const used = new Set(features.flatMap((f) => (f.t === 'door' && f.id ? [f.id] : [])));
  let n = 1;
  for (const f of features) {
    if (f.t !== 'door' || f.id) continue;
    while (used.has(`d${n}`)) n++;
    f.id = `d${n}`;
    used.add(f.id);
  }
}

function segmentsIntersect(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (Math.abs(d) < 1e-9) return false;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
  return t > 0.001 && t < 0.999 && u >= 0 && u <= 1;
}
