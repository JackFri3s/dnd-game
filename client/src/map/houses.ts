// How a building stands for drawing: its roof covering, how high its eaves and ridge are, its
// chimneys and whether they smoke. Villages made now carry these (shared/generate.ts: roofLook,
// storeys, chimneys, smoke); older places and towns don't, so they are worked out here from the
// building and the map's seed, the same on every screen.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature, RoofLook } from '../../../shared/places.ts';
import { hashKey } from '../../../shared/art.ts';
import { partOutline, rect } from '../../../shared/shapes.ts';

import type { Climate } from './climate.ts';

type Building = Extract<Feature, { t: 'building' }>;
export type Part = { x: number; y: number; w: number; h: number; a: number; round?: boolean; roof?: 'hip' | 'gable' | 'lean'; cut?: number[] };

export interface HouseLook {
  roof: RoofLook | 'flat';
  /** Heights above the ground in map units (5 ft): the eaves and the ridge. */
  eave: number;
  ridge: number;
  chimneys: Point[];
  smoke: boolean;
}

const STONE = new Set(['temple', 'keep', 'tower', 'hall']);
/** Buildings that have a hearth and so a chimney (older maps). */
const HEARTH = new Set(['house', 'inn', 'shop', 'smithy', 'farm', 'hall', 'bakery', 'tavern']);

/** A building's pieces (older buildings are one rectangle: their outline). */
export function partsOf(b: Building): Part[] {
  if (b.parts?.length) return b.parts;
  const [p0, p1, p2] = b.poly;
  const c = b.poly.reduce((a, p) => ({ x: a.x + p.x / b.poly.length, y: a.y + p.y / b.poly.length }), { x: 0, y: 0 });
  return [{ x: c.x, y: c.y, w: Math.hypot(p1.x - p0.x, p1.y - p0.y), h: Math.hypot(p2.x - p1.x, p2.y - p1.y), a: Math.atan2(p1.y - p0.y, p1.x - p0.x) }];
}

export const partCorners = (p: Part) => rect(p.x, p.y, p.w, p.h, p.a);
/** A piece's outline: its rectangle with any cut corners. */
export const partShape = (p: Part) => partOutline(p);

const cache = new WeakMap<Building, HouseLook>();

/** The look of a building (`seed`: the map's; `climate`: desert houses are flat-roofed, with no hearth). */
export function houseLook(b: Building, seed: number, climate: Climate = null): HouseLook {
  const had = cache.get(b);
  if (had) return had;
  const salt = b.id ?? `${Math.round(b.poly[0]?.x ?? 0)},${Math.round(b.poly[0]?.y ?? 0)}`;
  const roll = (k: string) => hashKey(salt + k, seed) / 4294967296;
  const pick = <T,>(k: string, list: T[]) => list[Math.floor(roll(k) * list.length) % list.length];
  const old = b.roof ?? 'wood';
  const roof: RoofLook =
    b.roofLook ?? (old === 'thatch' ? 'thatch' : old === 'slate' ? (STONE.has(b.type) ? 'slate' : pick('r', ['slate', 'tile-brown'] as RoofLook[])) : pick('r', ['tile-red', 'tile-brown', 'tile-brown', 'shingle'] as RoofLook[]));
  const storeys = b.storeys ?? (b.type === 'inn' || b.type === 'hall' ? 2 : 1);
  const extra = b.type === 'keep' ? 2.5 : b.type === 'tower' ? 3 : b.type === 'temple' ? 1.4 : 0;
  const eave = 1.7 + (storeys - 1) * 1.1 + extra + roll('e') * 0.3;
  if (climate === 'desert') {
    const flat: HouseLook = { roof: 'flat', eave, ridge: eave, chimneys: [], smoke: false };
    cache.set(b, flat);
    return flat;
  }
  const main = partsOf(b)[0];
  const half = Math.min(main.w, main.h) / 2;
  const ridge = eave + Math.min(3.5, half) * (roof === 'thatch' ? 0.75 : 0.62);
  let chimneys = b.chimneys;
  if (!chimneys) {
    chimneys = [];
    if (!b.ruined && HEARTH.has(b.type) && !main.round) {
      // One near an end of the main part's ridge, a little off it.
      const long = main.w >= main.h;
      const L = long ? main.w : main.h;
      const u = long ? { x: Math.cos(main.a), y: Math.sin(main.a) } : { x: -Math.sin(main.a), y: Math.cos(main.a) };
      const n = { x: -u.y, y: u.x };
      const side = roll('c') < 0.5 ? -1 : 1;
      const along = side * Math.max(0.5, L / 2 - 1 - roll('a') * 0.5);
      const across = (roll('x') - 0.5) * 0.5 * (long ? main.h : main.w);
      chimneys.push({ x: main.x + u.x * along + n.x * across, y: main.y + u.y * along + n.y * across });
    }
  }
  const smoke = b.smoke ?? (chimneys.length > 0 && (b.type === 'smithy' || b.type === 'inn' || roll('s') < 0.5));
  const look = { roof, eave, ridge, chimneys, smoke };
  cache.set(b, look);
  return look;
}

/** The texture for a roof covering (shared/art.ts TEXTURES), then the one to use if the art has none. */
export const ROOF_TEX: Record<RoofLook, [string, string]> = {
  thatch: ['roof:thatch', 'roof:thatch'],
  'tile-red': ['roof:tile-red', 'roof:wood'],
  'tile-brown': ['roof:tile-brown', 'roof:wood'],
  shingle: ['roof:wood', 'roof:wood'],
  slate: ['roof:slate', 'roof:slate'],
};
