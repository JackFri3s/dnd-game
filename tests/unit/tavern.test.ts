// An inn's common room is planned (shared/tavern.ts): the bar with the keeper's space behind it,
// the hearth, tables in sets with their seats drawn up, open floor left on purpose, and the
// same room from the same seed (however the engine sorts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import type { Feature, Place } from '../../shared/places.ts';

const ctx = { level: 1, size: 'medium', description: '', mood: 'peaceful' } as Place['context'];
type Furniture = Extract<Feature, { t: 'furniture' }>;
type Floor = Extract<Feature, { t: 'floor' }>;
const SEEDS = Array.from({ length: 30 }, (_, i) => i * 7919 + 11);

const commonRooms = (seed: number) => {
  const p = generatePlace('building', seed, ctx, undefined, 'inn');
  return p.features
    .filter((f): f is Floor => f.t === 'floor' && f.room === 'common room')
    .map((fl) => {
      const xs = fl.poly.map((q) => q.x);
      const ys = fl.poly.map((q) => q.y);
      const b = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
      const inside = p.features.filter((f): f is Furniture => f.t === 'furniture' && f.x > b.x0 && f.x < b.x1 && f.y > b.y0 && f.y < b.y1);
      return { b, inside };
    })
    // (the room itself, not a bay off it)
    .sort((a, c) => (c.b.x1 - c.b.x0) * (c.b.y1 - c.b.y0) - (a.b.x1 - a.b.x0) * (a.b.y1 - a.b.y0))
    .slice(0, 1);
};

test('a common room has its bar and hearth, and tables with seats drawn up to them', () => {
  let rooms = 0;
  let withLong = 0;
  for (const seed of SEEDS)
    for (const { inside } of commonRooms(seed)) {
      rooms++;
      assert.ok(inside.some((f) => f.kind === 'bar'), `seed ${seed}: a bar`);
      assert.ok(inside.some((f) => f.kind === 'hearth'), `seed ${seed}: a hearth`);
      const tables = inside.filter((f) => f.kind === 'table' || f.kind === 'long table');
      assert.ok(tables.length >= 1, `seed ${seed}: tables`);
      if (tables.some((t) => t.kind === 'long table')) withLong++;
      // (every table has a seat beside it: none stands alone)
      for (const t of tables) {
        const reach = Math.max(t.w, t.h) / 2 + 1.2;
        assert.ok(
          inside.some((s) => ['chair', 'bench', 'stool', 'armchair'].includes(s.kind) && Math.hypot(s.x - t.x, s.y - t.y) <= reach),
          `seed ${seed}: a seat at the table at ${t.x},${t.y}`,
        );
      }
    }
  assert.ok(rooms >= 20, `${rooms} common rooms`);
  assert.ok(withLong >= rooms * 0.4, `long tables in ${withLong} of ${rooms}`);
});

test('a common room leaves open floor', () => {
  for (const seed of SEEDS)
    for (const { b, inside } of commonRooms(seed)) {
      const area = (b.x1 - b.x0) * (b.y1 - b.y0);
      const used = inside.filter((f) => f.kind !== 'partition').reduce((s, f) => s + f.w * f.h, 0);
      assert.ok(used / area < 0.6, `seed ${seed}: ${Math.round((used / area) * 100)}% of the floor taken`);
    }
});

test('a common room comes out the same every time', () => {
  const a = JSON.stringify(commonRooms(11));
  assert.equal(JSON.stringify(commonRooms(11)), a);
  // (and after other places were made in between)
  generatePlace('village', 777, ctx);
  assert.equal(JSON.stringify(commonRooms(11)), a);
});
