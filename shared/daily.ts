// A villager's day, by the DM's time-of-day button: at work and by the well in the morning, at
// the market and on the square by day, home or at the inn in the evening, indoors at night.
// Only those who stand where the generator put somebody take part (and keep doing so); whoever
// the DM placed by hand stays put. Who someone is goes by the spot they began at (`who`).

import { hashKey, placeSalt } from './art.ts';
import { dist, type Point } from './geometry.ts';
import type { Feature, Place, StandWhy } from './places.ts';
import { makeRng } from './random.ts';
import type { TimeOfDay } from './vision.ts';

export type Slot = 'morning' | 'midday' | 'evening' | 'night';
export const slotOf = (time: TimeOfDay, daylight: 'morning' | 'midday' | 'evening' | undefined): Slot => (time === 'night' ? 'night' : (daylight ?? 'midday'));

const WANTS: Record<Exclude<Slot, 'night'>, StandWhy[]> = { morning: ['work', 'well'], midday: ['stall', 'square'], evening: ['door', 'inn'] };
/** Two people never stand closer than this. */
const ROOM = 0.9;
/** Spots this near (as the crow flies) come first, so nobody has far to walk. */
const NEAR = 18;

type Figure = Extract<Feature, { t: 'furniture' }>;
const isFolk = (f: Feature): f is Figure => f.t === 'furniture' && f.kind === 'townsfolk';
/** The same person wherever they are. */
export const folkId = (f: Figure) => `${(f.who ?? f).x},${(f.who ?? f).y}`;

/**
 * The map's people as they are at `slot` (`taken`: where creatures stand, which nobody moves
 * onto). Null when this map has no day to follow.
 */
export function dayAt(place: Pick<Place, 'seed' | 'stands' | 'features' | 'indoors'>, slot: Slot, taken: Point[]): { features: Feature[]; indoors: Feature[] } | null {
  const stands = place.stands ?? [];
  const onStand = (f: Figure) => stands.some((s) => dist(s, f) < 0.2);
  const here = place.features.filter(isFolk);
  const theirs = (f: Figure) => !!f.who || onStand(f);
  const people = [...here.filter(theirs), ...(place.indoors ?? []).filter(isFolk)].sort((a, b) => (folkId(a) < folkId(b) ? -1 : 1));
  if (!people.length) return null;
  const rest = place.features.filter((f) => !isFolk(f) || !theirs(f));
  const marked = (f: Figure): Figure => ({ ...f, who: f.who ?? { x: f.x, y: f.y } });
  if (slot === 'night') return { features: rest, indoors: people.map(marked) };
  const filled: Point[] = [...taken, ...rest.filter(isFolk)];
  const free = (p: Point) => !filled.some((q) => dist(p, q) < ROOM);
  const out = people.map((f) => {
    const me = marked(f);
    const home = me.who!;
    const open = stands.filter((s) => WANTS[slot].includes(s.why) && free(s));
    // (where they are now: indoors, that is about where they began)
    const now = (place.indoors ?? []).includes(f) ? home : f;
    const close = open.filter((s) => dist(s, now) <= NEAR);
    const spots = close.length ? close : open;
    // (in the evening their own door, if they have one; else each keeps to their part of the village)
    const own = slot === 'evening' ? spots.filter((s) => s.bid && s.bid === me.bid) : [];
    const near = (own.length ? own : spots).sort((a, b) => dist(a, home) - dist(b, home)).slice(0, 4);
    const to = near.length ? makeRng(hashKey(`day:${slot}:${placeSalt(home.x, home.y)}`, place.seed)).pick(near) : null;
    // (nowhere to go: where they began, or the nearest free stand to it)
    const at = to ?? (free(home) ? { ...home, a: me.a } : (stands.filter(free).sort((a, b) => dist(a, home) - dist(b, home))[0] ?? me));
    filled.push(at);
    return { ...me, x: at.x, y: at.y, a: at.a };
  });
  return { features: [...rest, ...out], indoors: [] };
}
