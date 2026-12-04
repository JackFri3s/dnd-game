// Travel pace (SRD 5.2.1): miles per hour and per day, camps, and encounters on the way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateRoadside, planTrip, tripText } from '../../shared/travel.ts';

test('a short trip at normal pace takes hours, no camp', () => {
  const t = planTrip(1, 9, 'normal', 'road', [3], false);
  assert.equal(t.hours, 3);
  assert.equal(t.days, 1);
  assert.equal(t.nights, 0);
  assert.equal(t.arrive.hour, 11);
  assert.match(tripText(t), /9 miles: 3 hours/);
});
test('a long trip camps at night; fast pace covers 30 miles a day', () => {
  const t = planTrip(1, 60, 'fast', 'road', [3], false);
  assert.equal(t.days, 2);
  assert.equal(t.nights, 1);
  assert.equal(planTrip(1, 61, 'fast', 'road', [3], false).days, 3);
});
test('rough country halves the speed', () => {
  assert.equal(planTrip(1, 9, 'normal', 'rough', [3], false).hours, 6);
});
test('encounters: same seed, same trip; they suit the party', () => {
  let found = 0;
  for (let s = 0; s < 200; s++) {
    const a = planTrip(s, 50, 'normal', 'road', [1, 1, 1]);
    assert.deepEqual(a, planTrip(s, 50, 'normal', 'road', [1, 1, 1]));
    for (const e of a.encounters) {
      found++;
      assert.ok(e.count >= 1 && e.count <= 8);
      assert.ok(!['troll', 'hill-giant', 'wyvern', 'owlbear'].includes(e.monster), `${e.monster} is too much for level 1`);
    }
  }
  assert.ok(found > 20);
});
test('a stretch of road with the encounter waiting ahead', () => {
  const p = generateRoadside(5, 'On the road', { level: 1, size: 'small', description: '', mood: '' } as never, { monster: 'wolf', count: 3 });
  assert.equal(p.encounters?.[0].count, 3);
  assert.ok(p.encounters![0].x > p.start.x + 20);
  assert.ok(p.features.some((f) => f.t === 'road'));
});
