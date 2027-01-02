// What each place teaches, and where on a village it is: a newcomer without a class walks up to
// one and learns there.

import { distToPolyline, pointInPoly, rect } from './shapes.ts';
import type { Point } from './geometry.ts';
import type { Entrance, Feature, Place, SchoolKind, SchoolSpot } from './places.ts';

export const SCHOOL_CLASSES: Record<SchoolKind, string[]> = {
  library: ['wizard', 'sorcerer', 'warlock'],
  'training-yard': ['fighter', 'barbarian', 'monk'],
  'archery-range': ['ranger'],
  grove: ['druid'],
  temple: ['cleric', 'paladin'],
  inn: ['bard', 'rogue'],
};

/** Where each of them stands: the buildings' own outlines, the yards' fences, round the grove's things. */
export function schoolSpots(wanted: SchoolKind[], features: Feature[], entrances: Entrance[]): SchoolSpot[] {
  return wanted.flatMap((kind): SchoolSpot[] => {
    if (kind === 'library' || kind === 'temple' || kind === 'inn') {
      const ids = new Set(entrances.filter((e) => e.building === kind).map((e) => e.bid));
      return features.flatMap((f) => (f.t === 'building' && ids.has(f.id) ? [{ kind, poly: f.poly }] : []));
    }
    const points = features.flatMap((f): Point[] => (f.t === 'fence' && f.bid === kind ? f.pts : f.t === 'furniture' && f.bid === kind ? [f] : []));
    if (!points.length) return [];
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const pad = kind === 'grove' ? 2 : 0;
    const [x0, x1, y0, y1] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...ys) - pad, Math.max(...ys) + pad];
    return [{ kind, poly: rect((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, 0) }];
  });
}

/** The place to learn at that someone standing here is at: on it, or a step from its walls. */
export function schoolAt(place: Pick<Place, 'schools'>, p: Point): SchoolKind | null {
  return place.schools?.find((s) => pointInPoly(p, s.poly) || distToPolyline(p, [...s.poly, s.poly[0]]) <= 2)?.kind ?? null;
}
