// The regional map's bookkeeping on the server: where places are pinned, which the party
// knows, and what the Main Screen and the players may see of the map (no DM secrets).
// Only shared code here, so it can be tested on its own.

import type { RegionShown } from '../../shared/protocol.ts';
import { defaultPin, milesBetween, planTrip } from '../../shared/travel.ts';
import type { StoredRoom } from './types.ts';

/**
 * The seed of the regional map: the one the DM chose, else the first place's (so a campaign
 * keeps its map). Fixed the first time the DM moves a pin, so deleting that place keeps it.
 */
export const regionSeed = (room: StoredRoom) => room.region ?? Object.values(room.places)[0]?.seed ?? 1;

/** The places with a pin on the regional map (top-level, not a stretch of road). */
const pinned = (room: StoredRoom) => Object.values(room.places).filter((p) => !p.parentId && !p.roadside);

/** Where a place sits on the regional map: where the DM put it, else its default spot. */
export function pinOf(room: StoredRoom, id: string) {
  return room.pins?.[id] ?? defaultPin(Math.max(0, pinned(room).findIndex((p) => p.id === id)));
}

/** Whether the party knows each pinned place: the DM's say, else whether they have been there. */
export function knownPlaces(room: StoredRoom): Record<string, boolean> {
  const visited = new Set(room.visited ?? []);
  visited.add(rootOf(room, room.placeId));
  return Object.fromEntries(pinned(room).map((p) => [p.id, room.known?.[p.id] ?? visited.has(p.id)]));
}

/**
 * The regional map for the Main Screen and the players, while the DM shows it or the party is
 * on the road: the places the party knows (and where a trip on the road is heading), nothing else.
 */
export function regionShown(room: StoredRoom, levels: number[]): RegionShown | null {
  const trip = room.trip && room.places[room.trip.to] && room.places[room.trip.from] ? room.trip : null;
  if (!room.regionShown && !trip) return null;
  const known = knownPlaces(room);
  if (trip) known[trip.from] = known[trip.to] = true;
  const places = pinned(room)
    .filter((p) => known[p.id])
    .map((p) => {
      const at = pinOf(room, p.id);
      return { id: p.id, name: p.name, kind: p.kind, ...(p.kind === 'village' && p.features.some((f) => f.t === 'fence' && f.stone) ? { town: true } : {}), x: at.x, y: at.y };
    });
  let road: RegionShown['road'];
  if (trip) {
    const a = pinOf(room, trip.from);
    const b = pinOf(room, trip.to);
    const plan = planTrip(trip.seed, milesBetween(a, b), trip.pace, trip.ground, levels, trip.encounters);
    const along = plan.encounters[trip.after]?.along ?? 0.5;
    road = { from: trip.from, to: trip.to, x: Math.round((a.x + (b.x - a.x) * along) * 10) / 10, y: Math.round((a.y + (b.y - a.y) * along) * 10) / 10 };
  }
  return { seed: regionSeed(room), places, here: trip ? null : rootOf(room, room.placeId), ...(road ? { road } : {}) };
}

/** The top-level place a place is in (the one with a pin on the regional map). */
export function rootOf(room: StoredRoom, id: string) {
  let p = room.places[id];
  for (let n = 0; p?.parentId && room.places[p.parentId] && n < 50; n++) p = room.places[p.parentId];
  return p?.id ?? id;
}

