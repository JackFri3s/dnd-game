import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { SCHOOL_KINDS, type Feature, type PlaceContext } from '../../shared/places.ts';
import { wayTo } from '../../shared/walk.ts';
import type { Token } from '../../shared/protocol.ts';

const ctx = (size: PlaceContext['size'], more: Partial<PlaceContext> = {}): PlaceContext => ({ description: '', mood: 'peaceful', size, level: 1, ...more });

test('without asking for them a village has no places to learn in', () => {
  for (let seed = 1; seed <= 3; seed++) {
    const plain = generatePlace('village', seed, ctx('medium'));
    const empty = generatePlace('village', seed, ctx('medium', { schools: [] }));
    assert.deepEqual(empty.features, plain.features);
    assert.ok(!plain.entrances.some((e) => e.building === 'library'));
    assert.ok(!plain.features.some((f) => f.bid === 'training-yard' || f.bid === 'archery-range' || f.bid === 'grove' || (f.t === 'furniture' && f.kind === 'stage')));
  }
});

test('asked for, every village has a library, a yard and a range one can walk to', () => {
  for (const size of ['small', 'medium', 'large'] as const)
    for (let seed = 1; seed <= 12; seed++) {
      const place = generatePlace('village', seed, ctx(size, { schools: [...SCHOOL_KINDS] }));
      // (doors stood open: the way to the back room leads through one)
      const features = place.features.map((f) => (f.t === 'door' ? { ...f, open: true, locked: false } : f));
      const door = place.entrances.find((e) => e.building === 'library');
      const circle = features.find((f): f is Extract<Feature, { t: 'furniture' }> => f.t === 'furniture' && f.kind === 'magic circle');
      assert.ok(door && circle, `${size} ${seed}: library with its circle`);
      // (all of it still standing: a village takes away what is crowded)
      const count = (kind: string, bid: string) => features.filter((f) => f.t === 'furniture' && f.kind === kind && f.bid === bid).length;
      assert.deepEqual([count('training dummy', 'training-yard'), count('rack', 'training-yard'), count('armor stand', 'training-yard'), count('archery target', 'archery-range'), count('quiver', 'archery-range'), count('hay', 'archery-range')], [3, 2, 2, 3, 3, 2], `${size} ${seed}`);
      const inn = features.find((f) => f.t === 'furniture' && f.kind === 'stage');
      assert.ok(inn, `${size} ${seed}: a stage at the inn`);
      for (const kind of ['lute', 'harp', 'drum']) assert.ok(features.some((f) => f.t === 'furniture' && f.kind === kind), `${size} ${seed}: a ${kind} at the inn`);
      for (const kind of ['temple', 'inn'] as const) assert.ok(place.entrances.some((e) => e.building === kind), `${size} ${seed}: ${kind}`);
      assert.equal(count('mushrooms', 'grove'), 3, `${size} ${seed}: grove`);
      const spots: [string, { x: number; y: number }, number][] = [['library', door, 1.2], ['circle', circle, 2.2]];
      for (const bid of ['training-yard', 'archery-range']) {
        const fence = features.find((f): f is Extract<Feature, { t: 'fence' }> => f.t === 'fence' && f.bid === bid);
        assert.ok(fence, `${size} ${seed}: ${bid}`);
        const xs = fence.pts.map((p) => p.x);
        const ys = fence.pts.map((p) => p.y);
        spots.push([bid, { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }, 2.5]);
      }
      const me = { id: 'me', x: place.start.x, y: place.start.y, kind: 'player', size: 'Medium' } as unknown as Token;
      for (const [name, at, near] of spots) {
        const plan = wayTo({ board: place.size, place: { ...place, features } as never, areas: [], tokens: [me] }, me, at, { dm: false, fight: false });
        assert.ok(!('error' in plan) && Math.hypot(plan.to.x - at.x, plan.to.y - at.y) <= near, `${size} ${seed}: can't walk to the ${name}`);
      }
    }
});
