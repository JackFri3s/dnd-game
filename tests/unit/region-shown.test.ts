// The regional map on the Main Screen: only places the party knows, nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import type { StoredPlace } from '../../shared/protocol.ts';
import { knownPlaces, regionShown as shownRegion } from '../../worker/room/region.ts';
import type { StoredRoom } from '../../worker/room/types.ts';

const regionShown = (r: StoredRoom) => shownRegion(r, [1]);
const ctx = { description: '', mood: 'peaceful', size: 'small' as const, level: 1 };
const place = (id: string, kind: 'village' | 'cave', seed: number, parentId: string | null = null): StoredPlace => ({
  ...generatePlace(kind, seed, ctx, `Place ${id}`),
  id,
  parentId,
  parentEntranceId: null,
});

function room(): StoredRoom {
  return {
    places: { a: place('a', 'village', 1), b: place('b', 'village', 2), c: place('c', 'cave', 3), d: place('d', 'cave', 4, 'a') },
    placeId: 'a',
    pins: { b: { x: 70, y: 30 } },
    tokens: {},
    characters: {},
  } as unknown as StoredRoom;
}

test('the party knows where it is and where it has been; the DM can say otherwise', () => {
  const r = room();
  assert.deepEqual(knownPlaces(r), { a: true, b: false, c: false });
  r.visited = ['b'];
  assert.deepEqual(knownPlaces(r), { a: true, b: true, c: false });
  r.known = { b: false, c: true };
  assert.deepEqual(knownPlaces(r), { a: true, b: false, c: true });
  // Inside a building of a place, the party is still at that place.
  r.placeId = 'd';
  assert.equal(knownPlaces(r).a, true);
});

test('the Main Screen gets the map only when shown, with only the known places', () => {
  const r = room();
  assert.equal(regionShown(r), null);
  r.regionShown = true;
  r.region = 77;
  const shown = regionShown(r)!;
  assert.equal(shown.seed, 77);
  assert.deepEqual(shown.places.map((p) => p.id), ['a']);
  assert.equal(shown.here, 'a');
  // Nothing about unknown places leaks: not their names, not their pins.
  const text = JSON.stringify(shown);
  assert.ok(!text.includes('Place b') && !text.includes('Place c') && !text.includes('70'));
  r.known = { c: true };
  assert.deepEqual(regionShown(r)!.places.map((p) => p.id), ['a', 'c']);
});

test('on the road, the map shows by itself, with the party between the two places', () => {
  const r = room();
  r.trip = { from: 'a', to: 'b', pace: 'normal', ground: 'road', seed: 5, encounters: true, after: -1 };
  const shown = regionShown(r)!;
  assert.ok(shown);
  assert.deepEqual(shown.places.map((p) => p.id).sort(), ['a', 'b']);
  assert.equal(shown.here, null);
  assert.equal(shown.road?.to, 'b');
  const a = shown.places.find((p) => p.id === 'a')!;
  assert.ok(shown.road!.x >= Math.min(a.x, 70) - 0.1 && shown.road!.x <= Math.max(a.x, 70) + 0.1);
});
