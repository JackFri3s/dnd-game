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
      // (as full as the reference tavern, its chairs back to back, but walks and room to come in)
      assert.ok(used / area < 0.66, `seed ${seed}: ${Math.round((used / area) * 100)}% of the floor taken`);
    }
});

test('a common room comes out the same every time', () => {
  const a = JSON.stringify(commonRooms(11));
  assert.equal(JSON.stringify(commonRooms(11)), a);
  // (and after other places were made in between)
  generatePlace('village', 777, ctx);
  assert.equal(JSON.stringify(commonRooms(11)), a);
});

test("pieces are as long as the packs' pictures, and the bar has its stores behind it", () => {
  for (const seed of SEEDS)
    for (const { inside } of commonRooms(seed)) {
      for (const f of inside) {
        if (f.kind === 'bar' || f.kind === 'bench') assert.ok(f.h === 1 && (f.w === 2 || f.w === 3), `seed ${seed}: a ${f.kind} ${f.w} × ${f.h}`);
        if (f.kind === 'long table') assert.ok(f.w === 3 && f.h === 1, `seed ${seed}: a long table ${f.w} × ${f.h}`);
        if (f.kind === 'table') assert.ok(f.w * f.h <= 2, `seed ${seed}: a table ${f.w} × ${f.h}`);
        if (f.kind === 'firewood') assert.ok(f.w === 2 && f.h === 1, `seed ${seed}: firewood ${f.w} × ${f.h}`);
      }
      // (the counter, then the keeper's walk, then kegs, racks and shelves against the wall)
      const bars = inside.filter((f) => f.kind === 'bar');
      const back = inside.filter((f) => ['keg', 'wine rack', 'shelf', 'cupboard', 'barrel'].includes(f.kind));
      assert.ok(bars.some((b) => back.some((s) => Math.hypot(s.x - b.x, s.y - b.y) <= 2.6)), `seed ${seed}: stores behind the bar`);
    }
});

test('a village inn seats its guests at a few tables', () => {
  const sizes: number[] = [];
  for (const seed of [1, 5, 9, 42, 777, 1234, 31337, 2024]) {
    const p = generatePlace('village', seed, ctx);
    for (const b of p.features) {
      if (b.t !== 'building' || b.type !== 'inn') continue;
      const fl = p.features.filter((f): f is Floor => f.t === 'floor' && f.room === 'common room' && f.bid === b.id);
      if (!fl.length) continue;
      // (in the common room: the kitchen's work table doesn't count)
      const inPoly = (q: { x: number; y: number }, poly: { x: number; y: number }[]) => {
        let c = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
          if (poly[i].y > q.y !== poly[j].y > q.y && q.x < ((poly[j].x - poly[i].x) * (q.y - poly[i].y)) / (poly[j].y - poly[i].y) + poly[i].x) c = !c;
        return c;
      };
      const tables = p.features.filter((f) => f.t === 'furniture' && (f.kind === 'table' || f.kind === 'long table') && fl.some((r) => inPoly(f, r.poly)));
      sizes.push(tables.length);
    }
  }
  assert.ok(sizes.length >= 5, `${sizes.length} inns`);
  assert.ok(sizes.every((n) => n >= 2), `tables per inn: ${sizes.join(' ')}`);
});
