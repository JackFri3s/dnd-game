// Snowy and desert country on the map: what the packs' pictures and textures turn into there
// (coats, board/coat.ts), which small plants grow, and the snow lying on roofs, fences and walls.
// Only the drawing: the place itself is the same, and other countries aren't touched.

import type { Coat, CoatRef } from '../board/coat.ts';
import type { Biome } from '../../../shared/biomes.ts';
import { hashOf } from '../../../shared/biome-land.ts';
import { dyeAt } from './desert-colour.ts';
import type { Layer, Spot } from './art.ts';

export type Climate = 'snow' | 'desert' | 'green' | null;

/** The green countries (a place with no biome is woodland). */
const GREEN = new Set<Biome>(['woodland', 'grassland', 'coast', 'swamp', 'mountain', 'jungle', 'feywild']);

/** The climate of a place out of doors: how its light, ground and plants look (null: indoors, underground, fire and ash). */
export const climateOf = (place: { kind: string; context?: { biome?: Biome } }): Climate => {
  const b = place.context?.biome ?? 'woodland';
  if (place.kind !== 'village' && place.kind !== 'wild') return null;
  return b === 'snow' || b === 'desert' ? b : GREEN.has(b) ? 'green' : null;
};

/** How far shadows fall there (map units a unit of height): the sun stands lower at midday than the hour says, so every shadow shows. */
export function castOf(shadow: { dx: number; dy: number }, climate: Climate): { x: number; y: number } {
  const k = !climate ? 1 : Math.hypot(shadow.dx, shadow.dy) < 0.8 ? 1.7 : 1.05;
  return { x: shadow.dx * k, y: shadow.dy * k };
}

/** Things with no snow or sand on them: burning, or only drawn as air and water. */
const BARE = new Set(['smoke', 'foam', 'lily', 'trapdoor', 'cave-mouth', 'wall-brazier', 'wall-cauldron', 'wall-flag', 'wall-portcullis', ...['campfire', 'forge', 'brazier', 'lamp post'].map((k) => `furniture:${k}`)]);
/** And the living, wherever they are. */
const ALIVE = new Set(['townsfolk', 'horse', 'ox', 'goat', 'sheep', 'pig', 'dog', 'cat', 'chicken'].map((k) => `furniture:${k}`));
/** Things people put down (besides all furniture), lifted out of the packs' dark by `daylit`. */
const PUT_DOWN = new Set(['cart', 'wheelbarrow', 'firewood', 'hay', 'lean-to', 'log', 'stump', 'well']);
const GRASSY = new Set(['tuft', 'grass', 'fern', 'reeds', 'crop', 'wall-ivy', 'wall-moss']);
/** Things snow lies thick on. */
const LADEN = new Set(['bush', 'rock', 'stone', 'log', 'stump', 'hay', 'firewood', 'lean-to', 'furniture:hay', 'furniture:firewood', 'furniture:lean-to', 'furniture:tent', 'furniture:log', 'furniture:coop']);
const STONY = new Set(['rock', 'stone', 'pebbles', 'rubble-small', 'debris', 'well', 'wall-merlon', 'wall-merlon-worn', 'wall-block', 'wall-block-worn', 'wall-stairs', 'wall-rubble']);

/** The coat of a picture (by its thing's key) out of doors. */
export function spriteCoat(climate: Climate, key: string): Coat | undefined {
  if (!climate || BARE.has(key)) return undefined;
  const lifted = key.startsWith('furniture:') || PUT_DOWN.has(key) ? 'daylit' : undefined;
  if (ALIVE.has(key)) return lifted;
  if (climate === 'green') return key === 'bush' || (key.startsWith('tree') && key !== 'tree-dead' && key !== 'tree-charred') ? 'leafy' : lifted;
  if (climate === 'snow') {
    if (key.startsWith('wall-') && key !== 'wall-ivy' && key !== 'wall-rubble') return undefined;
    if (GRASSY.has(key)) return 'withered';
    if (key === 'tree-pine') return 'fir';
    if (key === 'tree-dead') return 'rime';
    if (key.startsWith('tree') || LADEN.has(key)) return 'snow';
    return key === 'pebbles' || key === 'twig' ? undefined : 'dusted';
  }
  if (key === 'tree-palm' || key === 'agave' || key === 'rug') return 'faded';
  if (GRASSY.has(key) || key === 'bush' || key === 'tree' || key === 'tree-small') return 'dry';
  return STONY.has(key) ? 'sandy' : lifted;
}

/** The same for a thing at a place: the cloth of a desert town's stalls is dyed, each its own colour. */
export function coatAt(climate: Climate, key: string, seed: number, at: { x: number; y: number }): Coat | undefined {
  const dye = climate === 'desert' && STALLS.has(key) ? dyeAt(seed, at.x, at.y) : null;
  return dye ? `dye-${dye}` : spriteCoat(climate, key);
}
const STALLS = new Set(['furniture:market stall', 'furniture:small stall']);

/** A tree there: in the snow the leafy ones stand bare, and so does one in five of the firs, each turned its own way; in the desert some are palms. */
export function dressTree(climate: Climate, seed: number, s: Spot): Spot {
  const roll = hashOf(seed ^ 0x51f7, Math.round(s.x * 10), Math.round(s.y * 10));
  if (climate === 'desert') return s.keys.includes('tree-dead') || roll > 0.45 ? s : { ...s, keys: ['tree-palm', ...s.keys], a: roll * 13 };
  if (climate !== 'snow') return s;
  const fir = s.keys.includes('tree-pine') && roll > 0.2;
  const k = fir ? 1 : 1.12;
  return { ...s, keys: fir ? s.keys : ['tree-dead'], w: s.w * k, h: s.h * k };
}

/** Rounded things (crowns, bushes), lit from the sun's side: their coat with the way to the sun, in eighths of a turn (from the picture's own top, if it's turned by `a`). */
export const litCoat = (coat: Coat | undefined, key: string, sun: { x: number; y: number }, a = 0): CoatRef | undefined =>
  coat && coat !== 'daylit' && (key.startsWith('tree') || key === 'bush' || key === 'agave' || key === 'hay') ? `${coat}~${((Math.round(((Math.atan2(sun.y, sun.x) - a) / Math.PI) * 4) % 8) + 8) % 8}` : coat;

/** What the ground's textures are there: another picture, a coat, or both. */
const GROUND: Record<'snow' | 'desert' | 'green', Record<string, [string, Coat?]>> = {
  // (the same pictures in full light, with more between their light and dark: the lie of the land darkens them again)
  green: {
    ...Object.fromEntries(['grass', 'grass2', 'wild', 'worn', 'dirt', 'cobble', 'cobble2'].map((k) => [`ground:${k}`, [`ground:${k}`, 'meadow']])),
    ...Object.fromEntries(['soil', 'green', 'gold'].map((k) => [`field:${k}`, [`field:${k}`, 'tilled']])),
  },
  snow: {
    'ground:grass': ['ground:sand', 'snowfield'],
    'ground:wild': ['ground:ripple', 'snowfield'],
    'ground:grass2': ['ground:grass2', 'withered'],
    'ground:worn': ['ground:worn', 'frost'],
    'ground:dirt': ['ground:dirt', 'frost'],
    'ground:cobble': ['ground:cobble', 'frost'],
    'ground:cobble2': ['ground:cobble2', 'frost'],
  },
  desert: {
    'ground:grass': ['ground:sand', 'sunlit'],
    'ground:wild': ['ground:ripple', 'sunlit'],
    'ground:grass2': ['ground:dirt', 'trodden'],
    'ground:worn': ['ground:sand', 'sunlit'],
    'ground:dirt': ['ground:dirt', 'trodden'],
    'ground:cobble': ['ground:cobble', 'sandy'],
    'ground:cobble2': ['ground:cobble2', 'sandy'],
    'field:soil': ['field:soil', 'trodden'],
    'field:green': ['field:green', 'crop'],
    'field:gold': ['field:gold', 'ripe'],
  },
};

export function dressTexture(climate: Climate, key: string): [string, Coat?] {
  if (!climate) return [key];
  const as = GROUND[climate][key];
  if (as) return as;
  if (climate === 'green') return [key];
  if (climate === 'desert') return ['wall:low', 'wall:town', 'floor:tile', 'floor:flag'].includes(key) ? [key, 'sandy'] : [key];
  if (key.startsWith('roof:')) return [key, 'snowroof'];
  // (furrows and stubble under the snow, porches, walls and rails)
  if (key.startsWith('field:')) return [key, 'furrow'];
  // (rails and walls: the snow along their tops is drawn, snowCaps)
  if (key === 'ground:water') return [key, 'icy'];
  return key.startsWith('wall:') ? [key] : [key, 'dusted'];
}

/** Layers out of doors as they are in this climate (their textures; snow on fences and walls). */
export function dressLayers(climate: Climate, layers: Layer[]): Layer[] {
  if (!climate) return layers;
  return layers.map((l) => {
    // (snow on a town's wall is drawn on it, map/rampart.ts: it lies in drifts, not in spots)
    if (!l.tex || l.coat || (climate === 'snow' && l.className.startsWith('v-rp-') && !l.className.includes('apron'))) return l;
    const [tex, coat] = dressTexture(climate, l.tex);
    return tex === l.tex && !coat ? l : { ...l, tex, coat };
  });
}

/** The insides of houses: sunbaked plaster walls in the desert, instead of timber (their edge shows round the roof). */
export function dressWalls(climate: Climate, layers: Layer[]): Layer[] {
  if (climate !== 'desert') return layers;
  return layers.map((l) => (/^w-(band|post) w-(post-)?(wood|stone|frame|inner)$/.test(l.className) ? { ...l, tex: 'ground:sand', coat: 'clay', org: undefined } : l));
}

/** Snow lying along the tops of rails and walls, in broken stretches (laid over their layers). */
export function snowCaps(climate: Climate, layers: Layer[]): Layer[] {
  if (climate !== 'snow') return [];
  return layers.flatMap((l): Layer[] => {
    const kind = /^w-outline w-(fence|low|town)$/.exec(l.className)?.[1];
    if (!kind || !l.d) return [];
    const width = { fence: 0.07, low: 0.16, town: 0.34 }[kind]!;
    return [
      { d: l.d, className: 'v-snowcap v-snowcap-shade', width: width + 0.035, when: 'tex' },
      { d: l.d, className: 'v-snowcap', width, when: 'tex' },
    ];
  });
}

/**
 * The small plants and clutter as they are there. In the snow: no flowers, leaves or crops, few
 * withered tufts, bare bushes under snow. In the desert: dry scrub, sparse, and spiky agaves
 * where ferns would grow. Which stay is worked out from where each one is.
 */
export function dressDecor(climate: Climate, seed: number, spots: Spot[]): Spot[] {
  if (!climate) return spots;
  // (bushes by quarter turns, so few pictures have to be lit from each side)
  if (climate === 'green') return spots.map((s) => (s.keys[0] === 'bush' ? { ...s, a: Math.round(s.a / (Math.PI / 2)) * (Math.PI / 2) } : s));
  const out: Spot[] = [];
  for (const spot of spots) {
    const key = spot.keys[0];
    // (rounded plants all stand one way: their light side is part of the picture)
    const s = key === 'bush' || key === 'fern' ? { ...spot, a: 0 } : spot;
    const roll = hashOf(seed ^ 0xc11a, Math.round(s.x * 20), Math.round(s.y * 20));
    if (key === 'flowers' || key === 'flower-small' || key === 'leaves') continue;
    if (climate === 'snow') {
      if (key === 'crop' || (key === 'tuft' && roll > 0.3) || (key === 'grass' && roll > 0.55) || (key === 'fern' && roll > 0.2)) continue;
      if (key === 'fern') out.push({ ...s, keys: ['grass'], w: s.w * 0.7, h: s.h * 0.7 });
      else if (key === 'pebbles' && roll > 0.4) continue;
      else out.push(s);
    } else {
      if (key === 'wall-ivy' || key === 'wall-moss') continue;
      if ((key === 'tuft' && roll > 0.34) || (key === 'grass' && roll > 0.45) || (key === 'bush' && roll > 0.5) || (key === 'stump')) continue;
      if (key === 'fern') {
        if (roll < 0.5) out.push({ ...s, keys: ['agave', 'grass'], w: s.w * 0.95, h: s.h * 0.95 });
      } else if (key === 'bush') out.push({ ...s, w: s.w * 0.75, h: s.h * 0.75 });
      else out.push(s);
    }
  }
  return out;
}
