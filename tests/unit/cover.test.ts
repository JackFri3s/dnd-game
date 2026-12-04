// Cover: walls, furniture, creatures, windows and pillars between an attacker and a target.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverBetween } from '../../shared/cover.ts';
import type { Feature } from '../../shared/places.ts';

const place = (walls: number[][] = [], features: Feature[] = []) => ({ walls, features, doors: {} });
const from = { x: 0, y: 0 };
const to = { x: 10, y: 0 };
const level = (p: ReturnType<typeof place>, others: { id: string; x: number; y: number; name: string }[] = []) => coverBetween(p, undefined, from, to, others).level;

test('nothing in the way: no cover', () => assert.equal(level(place()), 0));
test('a wall in the way: total cover', () => assert.equal(level(place([[5, -5, 5, 5]])), 'total'));
test('a closed door is like a wall, an open one is not', () => {
  const door: Feature = { t: 'door', x: 5, y: 0, a: Math.PI / 2, w: 2, id: 'd1' };
  const p = place([[5, -5, 5, -1], [5, 1, 5, 5]], [door]);
  assert.equal(coverBetween(p, { d1: { open: false } }, from, to).level, 'total');
  assert.equal(coverBetween(p, { d1: { open: true } }, from, to).level, 0);
});
test('peeking round a corner: the attacker leans out', () => assert.equal(level(place([[5, 0, 5, 5]])), 0));
test('a table near the target: half cover', () =>
  assert.equal(level(place([], [{ t: 'furniture', kind: 'table', x: 9, y: 0, w: 1, h: 2, a: 0 }])), 2));
test("a table the attacker stands behind doesn't count", () =>
  assert.equal(level(place([], [{ t: 'furniture', kind: 'table', x: 1, y: 0, w: 1, h: 2, a: 0 }])), 0));
test('a tall shelf: three-quarters cover', () =>
  assert.equal(level(place([], [{ t: 'furniture', kind: 'shelf', x: 9, y: 0, w: 0.6, h: 2, a: 0 }])), 5));
test('a chair is too small to hide behind', () =>
  assert.equal(level(place([], [{ t: 'furniture', kind: 'chair', x: 9, y: 0, w: 0.6, h: 0.6, a: 0 }])), 0));
test('a creature in the way: half cover', () => {
  const c = coverBetween(place(), undefined, from, to, [{ id: 'g', x: 5, y: 0.1, name: 'Goblin' }]);
  assert.equal(c.level, 2);
  assert.deepEqual(c.by, ['Goblin']);
});
test('through a window: three-quarters cover', () =>
  assert.equal(level(place([[5, -5, 5, 5]], [{ t: 'window', x: 5, y: 0, a: Math.PI / 2, w: 1.2 }])), 5));
test('a pillar: three-quarters cover', () => assert.equal(level(place([], [{ t: 'column', x: 6, y: 0, r: 0.5 }])), 5));
test('a thin tree: half; a thick old tree: three-quarters', () => {
  assert.equal(level(place([], [{ t: 'tree', x: 6, y: 0, r: 1.5 }])), 2);
  assert.equal(level(place([], [{ t: 'tree', x: 6, y: 0, r: 2.8 }])), 5);
});
