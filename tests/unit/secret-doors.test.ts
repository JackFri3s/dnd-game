// A secret door nobody has found must look like plain wall to the players: the same line in the
// same wall, with nothing on the map to give it away.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generatePlace } from '../../shared/generate.ts';
import { ensureDoorIds, publicPlace, type Door, type Place } from '../../shared/places.ts';

const ctx = { description: '', mood: 'peaceful', size: 'medium', level: 1 } as Parameters<typeof generatePlace>[2];
const make = (...args: Parameters<typeof generatePlace>): Place => {
  const place = generatePlace(...args) as unknown as Place;
  ensureDoorIds(place.features);
  return place;
};
const doorsOf = (p: Place) => p.features.filter((f): f is Door => f.t === 'door');

test('a secret door in a dungeon is filled in with straight wall', () => {
  const place = make('dungeon', 4, ctx);
  for (const door of doorsOf(place)) {
    const seen = publicPlace({ ...place, doors: { [door.id!]: { secret: true } } });
    assert.ok(!doorsOf(seen).some((d) => d.id === door.id), 'the door itself is not sent');
    const [x1, y1, x2, y2] = seen.walls.at(-1)!;
    assert.ok(x1 === x2 || y1 === y2, `the wall is crooked: ${[x1, y1, x2, y2]}`);
    assert.equal(Math.hypot(x2 - x1, y2 - y1), door.w);
  }
});

test('a secret door in a building becomes part of that building’s own walls', () => {
  const place = make('building', 42, ctx, undefined, 'inn');
  const door = doorsOf(place)[0];
  const seen = publicPlace({ ...place, doors: { [door.id!]: { secret: true } } });
  const walls = (p: Place) => p.features.flatMap((f) => (f.t === 'building' && f.id === door.bid ? (f.walls ?? []) : [])).length;
  assert.equal(walls(seen), walls(place) + 1);
  assert.equal(seen.walls.length, place.walls.length, 'no loose wall');
});

test('once found, a secret door is a door again', () => {
  const place = make('dungeon', 4, ctx);
  const door = doorsOf(place)[0];
  const seen = publicPlace({ ...place, doors: { [door.id!]: { secret: true, found: true } } });
  assert.ok(doorsOf(seen).some((d) => d.id === door.id));
  assert.equal(seen.walls.length, place.walls.length);
});
