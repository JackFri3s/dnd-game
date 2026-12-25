// The textured map's helpers in client/src/map/art.ts that don't need a browser: the doors in
// outside walls (where yards, paths and porches go) and the porches drawn at front doors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { inBuilding, type Feature, type Place } from '../../shared/places.ts';
import { drawPlace, outerDoors } from '../../client/src/map/art.ts';
import { centreOf, pointInPoly } from '../../shared/shapes.ts';

const village = (seed: number) => generatePlace('village', seed, { description: '', mood: '', size: 'medium', level: 3 }) as unknown as Place;

test('outside doors lead out of their building, each building has one front door at most', () => {
  for (const seed of [1, 2, 3, 7]) {
    const place = village(seed);
    const buildings = place.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building');
    const doors = outerDoors(place);
    assert.ok(doors.length > 0, `seed ${seed}: some outside doors`);
    for (const o of doors) {
      const outside = { x: o.x + o.out.x * 0.6, y: o.y + o.out.y * 0.6 };
      const inside = { x: o.x - o.out.x * 0.6, y: o.y - o.out.y * 0.6 };
      assert.ok(inBuilding(o.building, inside), 'the inside side is in its building');
      assert.ok(!buildings.some((b) => inBuilding(b, outside)), 'the outside side is in no building');
      assert.ok(Math.abs(Math.hypot(o.out.x, o.out.y) - 1) < 1e-9);
    }
    const fronts = new Map<unknown, number>();
    for (const o of doors) if (o.front) fronts.set(o.building, (fronts.get(o.building) ?? 0) + 1);
    for (const n of fronts.values()) assert.equal(n, 1);
  }
});

test('porches are textured-only drawing, the same every time', () => {
  const [a, b] = [village(2), village(2)].map((p) => {
    const d = drawPlace(p);
    return { layers: d.layers.filter((l) => l.className.startsWith('v-porch')), spots: d.spots.filter((s) => s.group.startsWith('porch')), decks: d.porches };
  });
  assert.deepEqual(a, b);
  assert.ok(a.layers.some((l) => l.d.length > 0), 'some porches');
  assert.ok(a.layers.every((l) => l.when === 'tex'), 'never on the plain map');
});

test('every front door has its step, clear of other houses, with nothing standing in the way out', () => {
  for (const seed of [2, 3, 7]) {
    const place = village(seed);
    const before = JSON.stringify(place.features);
    const { porches, spots } = drawPlace(place);
    assert.equal(JSON.stringify(place.features), before, 'drawing changes nothing in the place');
    const buildings = place.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && !f.ruined);
    for (const o of outerDoors(place)) {
      if (!o.front) continue;
      const at = (v: number) => ({ x: o.x + o.out.x * v, y: o.y + o.out.y * v });
      assert.ok(porches!.some((d) => pointInPoly(at(0.4), d.poly)), 'a step at the door');
      for (const s of spots) if (s.group === 'porch-thing') for (const v of [0.4, 0.9]) assert.ok(Math.hypot(s.x - at(v).x, s.y - at(v).y) > o.w / 2, `${s.keys[0]} in the way (seed ${seed})`);
    }
    for (const d of porches!) assert.ok(!buildings.some((b) => inBuilding(b, centreOf(d.poly))), 'no porch in a house');
  }
});
