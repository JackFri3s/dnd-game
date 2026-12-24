// Snowy and desert country on the map: what the packs' pictures and textures turn into there
// (coats, board/coat.ts), which small plants grow, and the snow lying on roofs, fences and walls.
// Only the drawing: the place itself is the same, and other countries aren't touched.

import type { Coat } from '../board/coat.ts';
import type { Biome } from '../../../shared/biomes.ts';
import { hashOf } from '../../../shared/biome-land.ts';
import type { Layer, Spot } from './art.ts';

export type Climate = 'snow' | 'desert' | null;

/** The climate of a place out of doors, where it changes how things look. */
export const climateOf = (place: { kind: string; context?: { biome?: Biome } }): Climate => {
  const b = place.context?.biome;
  return (place.kind === 'village' || place.kind === 'wild') && (b === 'snow' || b === 'desert') ? b : null;
};

/** Things with no snow or sand on them: alive, burning, or only drawn as air and water. */
const BARE = new Set(['smoke', 'foam', 'lily', 'trapdoor', 'cave-mouth', ...['townsfolk', 'campfire', 'forge', 'brazier', 'lamp post', 'horse', 'ox', 'goat', 'sheep', 'pig', 'dog', 'cat', 'chicken'].map((k) => `furniture:${k}`)]);
const GRASSY = new Set(['tuft', 'grass', 'fern', 'reeds', 'crop']);
/** Things snow lies thick on. */
const LADEN = new Set(['bush', 'rock', 'stone', 'log', 'stump', 'hay', 'firewood', 'lean-to', 'furniture:hay', 'furniture:firewood', 'furniture:lean-to', 'furniture:tent', 'furniture:log', 'furniture:coop']);
const STONY = new Set(['rock', 'stone', 'pebbles', 'rubble-small', 'debris', 'well']);

/** The coat of a picture (by its thing's key) out of doors. */
export function spriteCoat(climate: Climate, key: string): Coat | undefined {
  if (!climate || BARE.has(key)) return undefined;
  if (climate === 'snow') {
    if (GRASSY.has(key)) return 'withered';
    if (key.startsWith('tree') || LADEN.has(key)) return 'snow';
    return key === 'pebbles' || key === 'twig' ? undefined : 'dusted';
  }
  if (key === 'tree-palm' || key === 'agave' || key === 'rug') return 'faded';
  if (GRASSY.has(key) || key === 'bush' || key === 'tree' || key === 'tree-small') return 'dry';
  return STONY.has(key) ? 'sandy' : undefined;
}

/** What the ground's textures are there: another picture, a coat, or both. */
const GROUND: Record<'snow' | 'desert', Record<string, [string, Coat?]>> = {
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
    'ground:grass': ['ground:sand'],
    'ground:wild': ['ground:ripple'],
    'ground:grass2': ['ground:cracked'],
    'ground:worn': ['ground:sand'],
    'ground:dirt': ['ground:cracked'],
    'ground:cobble': ['ground:cobble', 'sandy'],
    'ground:cobble2': ['ground:cobble2', 'sandy'],
    'field:soil': ['field:soil', 'sandy'],
    'field:green': ['field:green', 'dry'],
  },
};

export function dressTexture(climate: Climate, key: string): [string, Coat?] {
  if (!climate) return [key];
  const as = GROUND[climate][key];
  if (as) return as;
  if (climate === 'desert') return key === 'wall:low' || key === 'wall:town' ? [key, 'sandy'] : [key];
  if (key.startsWith('roof:')) return [key, 'snowroof'];
  // (furrows and stubble under the snow, porches, walls and rails)
  if (key.startsWith('field:')) return [key, 'furrow'];
  // (rails and walls: the snow along their tops is drawn, snowCaps)
  return key === 'ground:water' || key.startsWith('wall:') ? [key] : [key, 'dusted'];
}

/** Layers out of doors as they are in this climate (their textures; snow on fences and walls). */
export function dressLayers(climate: Climate, layers: Layer[]): Layer[] {
  if (!climate) return layers;
  return layers.map((l) => {
    if (!l.tex) return l;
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
  const out: Spot[] = [];
  for (const s of spots) {
    const key = s.keys[0];
    const roll = hashOf(seed ^ 0xc11a, Math.round(s.x * 20), Math.round(s.y * 20));
    if (key === 'flowers' || key === 'flower-small' || key === 'leaves') continue;
    if (climate === 'snow') {
      if (key === 'crop' || (key === 'tuft' && roll > 0.3) || (key === 'grass' && roll > 0.55) || (key === 'fern' && roll > 0.2)) continue;
      if (key === 'fern') out.push({ ...s, keys: ['grass'], w: s.w * 0.7, h: s.h * 0.7 });
      else if (key === 'pebbles' && roll > 0.4) continue;
      else out.push(s);
    } else {
      if ((key === 'tuft' && roll > 0.34) || (key === 'grass' && roll > 0.45) || (key === 'bush' && roll > 0.5) || (key === 'stump')) continue;
      if (key === 'fern') {
        if (roll < 0.5) out.push({ ...s, keys: ['agave', 'grass'], w: s.w * 0.95, h: s.h * 0.95 });
      } else if (key === 'bush') out.push({ ...s, w: s.w * 0.75, h: s.h * 0.75 });
      else out.push(s);
    }
  }
  return out;
}
