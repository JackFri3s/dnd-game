// Villagers' errands: now and then one or two walk to the well, a stall or a neighbour's door and
// back. Nothing is decided by the server or saved: every screen works out the same from the map's
// seed and the minute on the server's clock, using only what players are sent too.

import { hashKey } from './art.ts';
import { folkId } from './daily.ts';
import { dist, type Point } from './geometry.ts';
import type { Feature, Place } from './places.ts';
import { makeRng } from './random.ts';
import { pointInPoly } from './shapes.ts';
import { inFurniture } from './solid.ts';

export const MINUTE = 60_000;
/** The longest way there, squares walked: there, a pause and back fit into the minute. */
export const NEAR = 18;

type Figure = Extract<Feature, { t: 'furniture' }>;
export interface Errand {
  f: Figure;
  to: Point;
}

export const indoors = (place: Pick<Place, 'features'>, p: Point) => place.features.some((f) => f.t === 'building' && pointInPoly(p, f.poly));

/**
 * Who might go where in `minute`, best first, and how many of them do (the first that have a
 * way there of at most `NEAR` squares).
 */
export function errandsAt(place: Pick<Place, 'kind' | 'seed' | 'features' | 'entrances'>, minute: number): { count: number; tries: Errand[] } {
  const people = place.features.filter((f): f is Figure => f.t === 'furniture' && f.kind === 'townsfolk').sort((a, b) => (folkId(a) < folkId(b) ? -1 : 1));
  if (place.kind !== 'village' || !people.length) return { count: 0, tries: [] };
  const rng = makeRng(hashKey(`errand:${minute}`, place.seed));
  const count = rng.chance(0.5) ? 2 : 1;
  // (nobody walks into a house, nor stands in a thing)
  const solid = place.features.filter((f) => !(f.t === 'furniture' && f.kind === 'townsfolk'));
  const taken = (p: Point) => indoors(place, p) || inFurniture(solid, p, 0.25);
  const things = [
    ...place.features.flatMap((f) => (f.t === 'well' ? [{ x: f.x, y: f.y, off: 1.9, bid: undefined }] : f.t === 'stall' ? [{ x: f.x, y: f.y, off: Math.max(f.w, f.h) / 2 + 0.9, bid: undefined }] : [])),
    ...place.entrances.filter((e) => e.kind === 'building' && !e.hidden).map((e) => ({ x: e.x, y: e.y, off: 0.9, bid: e.bid })),
  ];
  const tries: Errand[] = [];
  const left = [...people];
  while (left.length && tries.length < 8) {
    const f = left.splice(Math.floor(rng() * left.length), 1)[0];
    // (the middle of a square beside it, on their side)
    const spots = things.flatMap((t) => {
      const d = dist(f, t);
      if (d < 3 || d > NEAR || (t.bid && t.bid === f.bid)) return [];
      const to = { x: Math.floor(t.x + ((f.x - t.x) * t.off) / d) + 0.5, y: Math.floor(t.y + ((f.y - t.y) * t.off) / d) + 0.5 };
      return taken(to) ? [] : [to];
    });
    if (spots.length) tries.push({ f, to: rng.pick(spots) });
  }
  return { count, tries };
}
