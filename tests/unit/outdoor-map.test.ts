// Outdoor maps: walls the DM draws are found (so they can be drawn as low stone walls),
// while the walls that trace rocks, fences, towers and wells are not drawn twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { looseWalls, type Place } from '../../shared/places.ts';

const ctx = (size: Place['context']['size']) => ({ level: 3, size, description: '', mood: '' }) as Place['context'];

test('a made village, town or open land has no loose walls (everything is drawn already)', () => {
  for (const kind of ['village', 'town', 'land'] as const)
    for (const seed of [1, 2, 3, 42]) {
      const p = generatePlace(kind, seed, ctx('medium'));
      assert.ok(p.walls.length > 0, `${kind} ${seed} has walls`);
      assert.deepEqual(looseWalls(p), [], `${kind} ${seed}`);
    }
});

test('a wall the DM draws in open grass is a loose wall', () => {
  const p = generatePlace('village', 7, ctx('small'));
  const drawn = [1, 1, 6, 1];
  const walls = [...p.walls, drawn];
  assert.deepEqual(looseWalls({ walls, features: p.features }), [drawn]);
});

test('a wall drawn on an empty map is loose too', () => {
  const p = generatePlace('blank', 1, ctx('small'));
  assert.deepEqual(looseWalls({ walls: [[2, 2, 2, 8]], features: p.features }), [[2, 2, 2, 8]]);
});
