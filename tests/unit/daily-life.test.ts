// Shopkeepers go to the inn for the night and back in the morning: always on a free square
// indoors, never on a table or half in a wall.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { ensureDoorIds, goodFooting, inBuilding, isTown, summarize, type Place } from '../../shared/places.ts';
import type { StoredRoom } from '../../worker/room/types.ts';
import { dailyLife } from '../../worker/room/places.ts';
import type { Game } from '../../worker/room/game.ts';

const make = (kind: 'village' | 'town', seed: number) => {
  const place = { ...generatePlace(kind, seed, { description: '', mood: '', size: 'medium', level: 1 }), id: 'p1', parentId: null } as unknown as Place;
  ensureDoorIds(place.features);
  return place;
};

test('going home at night and coming back, nobody lands on the furniture', () => {
  let moved = 0;
  for (const seed of [3, 7, 11, 42, 777]) {
    const place = make('village', seed);
    const inn = place.entrances.find((e) => e.building === 'inn' && e.embedded);
    const shops = place.entrances.filter((e) => e.building === 'shop' || e.building === 'smithy');
    if (!inn || !shops.length) continue;
    // (several to a shop, so they need more than the one square by the door)
    place.npcs = [0, 1, 2, 3, 4, 5].map((i) => ({ id: `n${i}`, entranceId: shops[i % shops.length].id })) as unknown as Place['npcs'];
    const tokens = Object.fromEntries(place.npcs.map((n) => [n.id, { id: n.id, npcId: n.id, kind: 'npc', name: n.id, x: 1.5, y: 1.5 }]));
    const room = { places: { p1: place }, placeId: 'p1', board: place.size, tokens, settings: { time: 'night' } } as unknown as StoredRoom;
    const inside = (bid?: string) => place.features.find((f) => f.t === 'building' && f.id === bid) as Parameters<typeof inBuilding>[0];
    for (const time of ['night', 'day'] as const) {
      room.settings.time = time;
      dailyLife({ clearUndo() {}, touchPlace() {} } as unknown as Game, room);
      for (const t of Object.values(room.tokens)) {
        assert.ok(goodFooting(place, t), `${seed}: ${t.name} stands badly by ${time}, at ${t.x},${t.y}`);
        if (time === 'night') assert.ok(inBuilding(inside(inn.bid), t), `${seed}: ${t.name} is in the inn`);
        moved++;
      }
      assert.equal(new Set(Object.values(room.tokens).map((t) => `${t.x},${t.y}`)).size, 6, 'each on a square of their own');
    }
  }
  assert.ok(moved > 0);
});

test('a town is told apart from a village', () => {
  assert.equal(isTown(make('town', 7)), true);
  assert.equal(isTown(make('village', 7)), false);
  assert.equal(summarize(make('town', 7)).town, true);
});
