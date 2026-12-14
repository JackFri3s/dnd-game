// The map for the speed test (/speedtest): the same Large Town on every device, made in the
// browser from the town generator with a fixed seed, with four tokens in the market square.
// Nothing comes from a server: no game, no sign-in.

import { generatePlace } from '../../../shared/generate.ts';
import { ensureDoorIds, type Place } from '../../../shared/places.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { emptyHomebrew } from '../../../shared/homebrew.ts';

/** The seed of the town used to compare maps (the one the first PixiJS trial used). */
export const TOWN_SEED = 424242;

/** The Large Town, as the server would store it (door ids, numbers rounded to two places). */
export function speedTestPlace(): Place {
  const made = generatePlace('town', TOWN_SEED, { description: '', mood: 'peaceful', size: 'large', level: 1, biome: 'woodland' });
  const place: Place = { ...made, id: 'speedtest', parentId: null, parentEntranceId: null };
  ensureDoorIds(place.features);
  // Same rounding as the server's roundNumbers (worker/room/clean.ts): the paths drawn are the same length.
  return JSON.parse(JSON.stringify(place, (_k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v)));
}

/** The middle of the market square, on a square's centre. */
export function marketMiddle(place: Place): { x: number; y: number } {
  const sq = place.features.find((f) => f.t === 'square');
  if (!sq || sq.t !== 'square') return place.start;
  const mid = sq.poly.reduce((a, p) => ({ x: a.x + p.x / sq.poly.length, y: a.y + p.y / sq.poly.length }), { x: 0, y: 0 });
  return { x: Math.floor(mid.x) + 0.5, y: Math.floor(mid.y) + 0.5 };
}

/** Two players and two monsters standing together in the market square. */
export function speedTestTokens(place: Place): Token[] {
  const { x, y } = marketMiddle(place);
  const one = (id: string, name: string, label: string, kind: Token['kind'], color: string, dx: number, dy: number): Token => ({
    id,
    name,
    label,
    kind,
    color,
    ownerId: kind === 'player' ? id : null,
    speedFt: 30,
    x: x + dx,
    y: y + dy,
  });
  return [
    one('t1', 'Ana', 'AN', 'player', '#a8574f', 0, 0),
    one('t2', 'Bo', 'BO', 'player', '#4f6fa8', 1, 0),
    one('t3', 'Goblin Warrior', 'GW', 'monster', '#4d4d4d', -1, -1),
    one('t4', 'Wolf', 'WO', 'monster', '#4d4d4d', -1, 1),
  ];
}

/**
 * A whole game state around the town, for the real map component. Fog of war is off: the test
 * compares drawing the map, and the PixiJS map has no fog.
 */
export function speedTestState(place: Place): RoomState {
  return {
    code: 'TEST',
    members: [],
    phase: 'playing',
    campaign: null,
    table: { pxPerMm: 96 / 25.4, hexMm: 25.4, calibrated: false, calibrating: false, viewport: null },
    view: marketMiddle(place),
    board: { ...place.size },
    tokens: speedTestTokens(place),
    highlight: null,
    characters: [],
    rolls: [],
    areas: [],
    homebrew: emptyHomebrew(),
    combat: null,
    placeId: place.id,
    placeRev: 1,
    place,
    places: [],
    settings: { miniatures: false, fog: false, time: 'day', weather: 'clear' },
    doors: {},
    traps: [],
    party: { gold: 0, items: [] },
    xpPending: null,
    restAsks: [],
    quests: [],
    talks: [],
    recap: null,
    handouts: [],
    showing: null,
    messages: [],
  };
}
