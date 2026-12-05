// Outdoor maps: walls the DM draws are found (so they can be drawn as low stone walls),
// while the walls that trace rocks, fences, towers and wells are not drawn twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { looseWalls, type Feature, type Place } from '../../shared/places.ts';
import { knownRoofs, markExplored, roofedBuildings, seenRoofs, sightBlockers, sightOf } from '../../shared/vision.ts';
import { coverBetween } from '../../shared/cover.ts';

test('low walls outdoors: seen over (half cover), but a full wall indoors', () => {
  const blank = generatePlace('blank', 1, ctx('small'));
  const outside = { ...blank, walls: [[5, 2, 5, 8]] };
  assert.equal(sightBlockers(outside).length, 0, 'a low wall outdoors does not block sight');
  assert.equal(coverBetween(outside, undefined, { x: 2, y: 5 }, { x: 5.6, y: 5 }).level, 2, 'right behind it: half cover');
  const inside = { ...outside, kind: 'cave' as const, features: [...outside.features] };
  assert.equal(sightBlockers(inside).length, 1, 'indoors a wall is a wall');
});

const ctx = (size: Place['context']['size']) => ({ level: 3, size, description: '', mood: '' }) as Place['context'];

test('no two people (first names) or places in a village or town share a name', () => {
  for (const kind of ['village', 'town'] as const)
    for (let seed = 1; seed <= 12; seed++) {
      const p = generatePlace(kind, seed, ctx('medium'));
      const firsts = p.npcs.map((n) => n.name.split(' ')[0]);
      assert.equal(new Set(firsts).size, firsts.length, `${kind} ${seed}: ${firsts.join(', ')}`);
      const ways = p.entrances.map((e) => e.name);
      assert.equal(new Set(ways).size, ways.length, `${kind} ${seed}: ${ways.join(', ')}`);
    }
});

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

// Roofs and the fog: standing outside a house, its roof is seen (its own walls don't hide
// it), but what's inside stays hidden.
const house: Feature = {
  t: 'building',
  id: 'h',
  type: 'house',
  poly: [{ x: 17, y: 18 }, { x: 23, y: 18 }, { x: 23, y: 22 }, { x: 17, y: 22 }],
  parts: [{ x: 20, y: 20, w: 6, h: 4, a: 0 }],
  walls: [[17, 18, 23, 18], [23, 18, 23, 22], [23, 22, 17, 22], [17, 22, 17, 18]],
};
const village = (walls: number[][] = []) => ({ kind: 'village' as const, walls, features: [house], doors: {} });
const eyes = (x: number, y: number) => [{ x, y, darkvision: 0, light: 0 }];

test('the roof of a house right next to the party is seen; its inside is not', () => {
  const sight = sightOf(village(), eyes(20, 23.5), 'day', 'clear');
  assert.deepEqual(seenRoofs(roofedBuildings(village()), sight, eyes(20, 23.5)).map((b) => b.id), ['h']);
  assert.equal(sight.sees({ x: 20, y: 20 }), false, 'the inside stays hidden');
});

test('a roof hidden behind a wall is not seen', () => {
  // (a town wall: a low wall drawn by the DM is seen over)
  const p = { ...village([[0, 26, 40, 26]]), features: [house, { t: 'fence', stone: true, pts: [{ x: 0, y: 26 }, { x: 40, y: 26 }] } as Feature] };
  const sight = sightOf(p, eyes(20, 30), 'day', 'clear');
  assert.deepEqual(seenRoofs(roofedBuildings(p), sight, eyes(20, 30)), []);
});

test('a roof is remembered once the ground beside it has been explored', () => {
  const p = village();
  assert.deepEqual(knownRoofs(roofedBuildings(p), {}), []);
  const explored: Record<string, string> = {};
  markExplored(explored, sightOf(p, eyes(20, 24), 'day', 'clear'), eyes(20, 24), 6);
  assert.deepEqual(knownRoofs(roofedBuildings(p), explored).map((b) => b.id), ['h']);
});

test('indoors and in caves, roofs play no part', () => assert.deepEqual(roofedBuildings({ kind: 'cave', features: [house] }), []));
