// Every door the server puts on a map has an id of its own: without one it can't be tapped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { ensureDoorIds, type GenerateKind } from '../../shared/places.ts';

test('every door has an id of its own, in villages, towns, buildings and dungeons', () => {
  for (const kind of ['village', 'town', 'building', 'dungeon'] as GenerateKind[]) {
    let doors = 0;
    for (const seed of [1, 7, 777]) {
      const { features } = generatePlace(kind, seed, { description: '', mood: '', size: 'medium', level: 1 });
      ensureDoorIds(features); // as the server does
      const ids = features.flatMap((f) => (f.t === 'door' ? [f.id] : []));
      assert.ok(ids.every(Boolean), `${kind} ${seed}: a door without an id`);
      assert.equal(new Set(ids).size, ids.length, `${kind} ${seed}: two doors with one id`);
      doors += ids.length;
    }
    assert.ok(doors > 0, `${kind}: no doors at all`);
  }
});
