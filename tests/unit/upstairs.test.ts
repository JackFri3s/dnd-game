// Upper floors: bigger buildings have stairs up; the floor above is made from the
// building's own seed, so it has the same outline and its stairs down are where the
// stairs up were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateFor, generatePlace } from '../../shared/generate.ts';
import type { Feature, Place } from '../../shared/places.ts';

const ctx = { level: 3, size: 'medium' } as Place['context'];
type Building = Extract<Feature, { t: 'building' }>;
const partsOf = (p: { features: Feature[] }) => (p.features.find((f) => f.t === 'building') as Building).parts!;
// (the same outline, cut corners and all (which corner is which depends on how the map is turned); a lean-to is one storey, so it has no floor above)
const span = (parts: { w: number; h: number; roof?: string; cut?: number[] }[]) =>
  parts
    .filter((q) => q.roof !== 'lean')
    .map((q) => `${q.w.toFixed(1)}x${q.h.toFixed(1)}${q.cut ? `/${[...q.cut].sort().join(',')}` : ''}`)
    .join(' ');

test('an inn on its own map has stairs up, and the floor above matches it', () => {
  const inn = generatePlace('building', 7, ctx, 'The Wet Dog', 'inn');
  const up = inn.entrances.find((e) => e.kind === 'up');
  assert.ok(up, 'stairs up');
  const upper = generateFor(up!, inn, 99, {});
  assert.equal(upper.kind, 'building');
  assert.equal(upper.name, 'The Wet Dog: upstairs');
  assert.equal(span(partsOf(upper)), span(partsOf(inn)));
  const down = upper.entrances.find((e) => e.kind === 'exit')!;
  // Same spot in the building: the same distance from the building's corner.
  const corner = (p: { features: Feature[] }) => {
    const b = p.features.find((f) => f.t === 'building') as Building;
    return { x: Math.min(...b.poly.map((q) => q.x)), y: Math.min(...b.poly.map((q) => q.y)) };
  };
  const a = corner(inn);
  const b = corner(upper);
  assert.ok(Math.abs(up!.x - a.x - (down.x - b.x)) < 0.05 && Math.abs(up!.y - a.y - (down.y - b.y)) < 0.05, 'stairs line up');
  // Guest rooms upstairs, no front door.
  assert.ok(upper.features.some((f) => f.t === 'floor' && f.room === 'guest room'));
  assert.ok(!upper.entrances.some((e) => e.name === 'Outside'));
});

test('a village: big buildings have stairs up, and each leads to its own floor', () => {
  let found = 0;
  for (const seed of [1, 2, 3]) {
    const v = generatePlace('village', seed, ctx);
    for (const e of v.entrances.filter((x) => x.kind === 'up')) {
      found++;
      const b = v.features.find((f) => f.t === 'building' && f.id === e.bid) as Building;
      assert.ok(b?.spec, 'the building keeps how it was made');
      assert.ok(['inn', 'hall', 'shop', 'house'].includes(b.type));
      const upper = generateFor(e, v, seed, {});
      assert.equal(span(partsOf(upper)), span(b.parts!));
    }
  }
  assert.ok(found > 0, 'some stairs up');
});
