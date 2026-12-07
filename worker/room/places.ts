import { type Point, clampToBoard, freeSpotNear } from '../../shared/geometry.ts';
import { growLand } from '../../shared/land.ts';
import { crossesWall, ensureDoorIds, insideDoor } from '../../shared/places.ts';
import type { PendingTrip, StoredPlace } from '../../shared/protocol.ts';
import { defaultPin, generateRoadside, milesBetween, planTrip, tripText } from '../../shared/travel.ts';
import { roundNumbers } from './clean.ts';
import type { Game } from './game.ts';
import { partyLevel, partyLevels } from './tokens.ts';
import { GameError, type StoredRoom } from './types.ts';
import { addLog } from './world.ts';
import { passTime } from './time.ts';

export const MAX_PLACES = 300;

/** The next free place id (p1, p2…). */
export function newPlaceId(room: StoredRoom) {
  for (let n = Object.keys(room.places).length + 1; ; n++) if (!room.places[`p${n}`]) return `p${n}`;
}

/**
 * The seed of the regional map: the one the DM chose, else the first place's (so a campaign
 * keeps its map). Fixed the first time the DM moves a pin, so deleting that place keeps it.
 */
export const regionSeed = (room: StoredRoom) => room.region ?? Object.values(room.places)[0]?.seed ?? 1;

/** The top-level place a place is in (the one with a pin on the regional map). */
export function rootOf(room: StoredRoom, id: string) {
  let p = room.places[id];
  for (let n = 0; p?.parentId && room.places[p.parentId] && n < 50; n++) p = room.places[p.parentId];
  return p?.id ?? id;
}

/** The party moves to another place; monsters and NPCs stay behind in theirs. */
export function goTo(game: Game, room: StoredRoom, destId: string) {
  if (destId === room.placeId) return;
  game.undoLog = [];
  if (room.combat) throw new GameError('End the fight before moving on.');
  const here = room.places[room.placeId];
  const dest = room.places[destId];
  // Arrive by the way you came: going back out puts you at the door you went in by.
  const door = here.parentId === dest.id ? dest.entrances.find((e) => e.id === here.parentEntranceId) : undefined;
  const at: Point = door ? { x: door.x, y: door.y } : dest.start;
  const party = Object.values(room.tokens).filter((t) => t.kind === 'player');
  here.parked = {
    tokens: Object.fromEntries(Object.values(room.tokens).filter((t) => t.kind !== 'player').map((t) => [t.id, t])),
    areas: room.areas,
  };
  room.tokens = { ...(dest.parked?.tokens ?? {}) };
  room.areas = dest.parked?.areas ?? [];
  delete dest.parked;
  room.placeId = dest.id;
  room.board = { ...dest.size };
  room.highlight = null;
  for (const t of party) {
    const spot = freeSpotNear(at, Object.values(room.tokens), room.board, (p) => crossesWall(dest, at, p));
    Object.assign(t, spot);
    room.tokens[t.id] = t;
  }
  room.view = clampToBoard(at, room.board);
  game.touchPlace(room, here.id);
  game.touchPlace(room, dest.id);
  room.placeRev++;
  addLog(room, `The party went to ${dest.name}.`);
  growLandNear(game, room, party);
}

/**
 * Travels on the regional map: the whole way, or up to an encounter (stopAt), which is
 * played on a stretch of road made for it; carrying on afterwards goes the rest of the way.
 */
export function travel(game: Game, room: StoredRoom, trip: PendingTrip, stopAt?: number) {
  if (room.combat) throw new GameError('End the fight before moving on.');
  const pins = room.pins ?? {};
  const tops = Object.values(room.places).filter((p) => !p.parentId && !p.roadside);
  const pinOf = (id: string) => pins[id] ?? defaultPin(Math.max(0, tops.findIndex((p) => p.id === id)));
  const plan = planTrip(trip.seed, milesBetween(pinOf(trip.from), pinOf(rootOf(room, trip.to))), trip.pace, trip.ground, partyLevels(room), trip.encounters);
  const dest = room.places[trip.to];
  if (stopAt !== undefined) {
    const e = plan.encounters[stopAt];
    if (!e || stopAt <= trip.after) throw new GameError('That encounter is not on this trip.');
    if (Object.keys(room.places).length >= MAX_PLACES) throw new GameError(`A campaign can have up to ${MAX_PLACES} places. Delete some first.`);
    const id = newPlaceId(room);
    const made = generateRoadside(trip.seed + stopAt, `On the road to ${dest.name}`, { ...dest.context, level: partyLevel(room) }, e);
    const roadside: StoredPlace = { ...made, id, parentId: null, parentEntranceId: null, roadside: true };
    ensureDoorIds(roadside.features);
    room.places[id] = roundNumbers(roadside);
    game.touchPlace(room, id);
    // Roadside stretches from earlier trips aren't kept.
    for (const p of Object.values(room.places)) if (p.roadside && p.id !== id && p.id !== room.placeId) removePlace(game, room, p.id);
    room.settings.time = e.when === 'night' ? 'night' : 'day';
    // Time on the road (from 8 in the morning of day 1) runs down spells with a duration.
    passTime(game, room, ((e.day - 1) * 24 + (e.when === 'morning' ? 2 : e.when === 'afternoon' ? 6 : 14)) * 60);
    goTo(game, room, id);
    room.trip = { ...trip, after: stopAt };
    addLog(room, `On the way to ${dest.name} (day ${e.day}, ${e.when === 'night' ? 'in the night' : `in the ${e.when}`}), the party met ${e.text}.`);
    return;
  }
  const hour = plan.arrive.hour;
  passTime(game, room, Math.max(1, (plan.arrive.day - 1) * 24 + hour - 8) * 60);
  room.settings.time = hour >= 6 && hour < 20 ? 'day' : 'night';
  const left = room.placeId;
  goTo(game, room, trip.to);
  if (room.places[left]?.roadside) removePlace(game, room, left);
  room.trip = null;
  addLog(room, `The party travelled to ${dest.name}: ${tripText(plan)}`);
}

/** Forgets a stretch of road made for a fight on the way (nothing else leads there). */
function removePlace(game: Game, room: StoredRoom, id: string) {
  if (id === room.placeId || !room.places[id]) return;
  game.forgetPlace(room, id);
  if (room.pins?.[id]) delete room.pins[id];
}

/** Open land grows around where the party goes (and where the DM looks). */
export function growLandNear(game: Game, room: StoredRoom, points: Point[]) {
  const place = room.places[room.placeId];
  if (place?.kind !== 'land' || !place.land) return;
  if (!growLand(place, points, 1)) return;
  ensureDoorIds(place.features);
  room.places[place.id] = roundNumbers(place);
  game.touchPlace(room, place.id);
}

/** Prices by how each shopkeeper here feels about each character: shop key → character → change. */
export function shopMoods(room: StoredRoom): Record<string, Record<string, number>> {
  const place = room.places[room.placeId];
  const out: Record<string, Record<string, number>> = {};
  for (const n of place?.npcs ?? []) {
    const home = place.entrances.find((e) => e.id === n.entranceId);
    const conv = room.talks?.[n.id];
    if (!home?.bid || !conv) continue;
    for (const [cid, a] of Object.entries(conv.attitude)) {
      const mod = a === 'friendly' ? -0.1 : a === 'hostile' ? 0.2 : 0;
      if (mod) (out[home.bid] ??= {})[cid] = mod;
    }
  }
  return out;
}

/** Day and night: shopkeepers go home (or to the inn) at night and come back in the morning. */
export function dailyLife(room: StoredRoom) {
  const place = room.places[room.placeId];
  const night = room.settings.time === 'night';
  const inn = place.entrances.find((e) => e.building === 'inn' && e.embedded);
  const taken = () => Object.values(room.tokens).map((t) => ({ x: t.x, y: t.y }));
  for (const t of Object.values(room.tokens)) {
    if (!t.npcId) continue;
    const npc = place.npcs.find((n) => n.id === t.npcId);
    const home = npc && place.entrances.find((e) => e.id === npc.entranceId);
    if (!home || !(home.building === 'shop' || home.building === 'smithy')) continue;
    if (night && !t.away) {
      t.away = true;
      if (inn) Object.assign(t, freeSpotNear(insideDoor(place, inn), taken(), room.board));
      else t.hidden = true;
    } else if (!night && t.away) {
      delete t.away;
      if (!inn) delete t.hidden;
      Object.assign(t, freeSpotNear(insideDoor(place, home), taken(), room.board));
    }
  }
}
