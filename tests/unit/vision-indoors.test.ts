// Sight inside buildings drawn on a village map (walk-in buildings): an inn is lit at
// night, the weather stays outside, and the DM is told why the party can't see something.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { ensureDoorIds, inBuilding, insideDoor, type Feature } from '../../shared/places.ts';
import { darkness, sightOf } from '../../shared/vision.ts';

// A long hall, 20 units wide, with one wall across it at x = 30.
const building = (type: 'inn' | 'house'): Feature => ({
  t: 'building',
  id: 'b',
  type,
  poly: [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 16 }, { x: 10, y: 16 }],
  parts: [{ x: 25, y: 13, w: 30, h: 6, a: 0 }],
  walls: [[10, 10, 40, 10], [40, 10, 40, 16], [40, 16, 10, 16], [10, 16, 10, 10], [30, 10, 30, 16]],
});
const village = (type: 'inn' | 'house') => ({ kind: 'village' as const, walls: [], features: [building(type)], doors: {} });
const eyes = (x: number, y: number) => [{ x, y, darkvision: 0, light: 0 }];

test('at night an inn is lit inside; a house is dark but for its fires', () => {
  assert.equal(darkness(village('inn'), 'night')({ x: 20, y: 13 }), false);
  assert.equal(darkness(village('house'), 'night')({ x: 20, y: 13 }), true);
  // Outside it's still night either way (moonlight, not darkness).
  assert.equal(darkness(village('inn'), 'night')({ x: 5, y: 5 }), false);
  const inn = sightOf(village('inn'), eyes(12, 13), 'night', 'clear');
  const house = sightOf(village('house'), eyes(12, 13), 'night', 'clear');
  assert.equal(inn.sees({ x: 18, y: 13 }), true, 'a goblin across the lit inn is seen');
  assert.equal(house.sees({ x: 18, y: 13 }), false, 'in a dark house it is not');
  assert.equal(house.why({ x: 18, y: 13 }), 'dark');
});

test("an inn's own map is lit at night too", () => {
  const p = { ...village('inn'), kind: 'building' as const };
  assert.equal(darkness(p, 'night')({ x: 20, y: 13 }), false);
  assert.equal(darkness({ ...p, features: [building('house')] }, 'night')({ x: 20, y: 13 }), true);
});

test('under a roof the weather does not limit sight; outside it does', () => {
  // Thick fog outdoors: about 40 ft (8 units).
  const inside = sightOf(village('inn'), eyes(12, 13), 'day', 'fog');
  assert.equal(inside.sees({ x: 25, y: 13 }), true, '13 units across the room, indoors');
  const outside = sightOf(village('inn'), eyes(5, 30), 'day', 'fog');
  assert.equal(outside.sees({ x: 18, y: 30 }), false, '13 units away in the fog, outdoors');
  assert.equal(outside.why({ x: 18, y: 30 }), 'far');
});

test('walls still hide what is behind them, and the DM is told so', () => {
  const sight = sightOf(village('inn'), eyes(12, 13), 'day', 'clear');
  assert.equal(sight.sees({ x: 35, y: 13 }), false, 'behind the wall across the hall');
  assert.equal(sight.why({ x: 35, y: 13 }), 'wall');
  assert.equal(sight.why({ x: 20, y: 13 }), null, 'seen: nothing to explain');
});

test("in a made village's inn, everything near the party with no wall between is seen, day or night", () => {
  for (const seed of [1, 2, 3]) {
    const p = { ...generatePlace('village', seed, { description: '', mood: 'peaceful', size: 'medium', level: 1 }), doors: {} };
    ensureDoorIds(p.features);
    const inn = p.entrances.find((e) => e.embedded && e.building === 'inn');
    assert.ok(inn, `village ${seed} has an inn`);
    const at = insideDoor(p, inn);
    const b = p.features.find((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && f.id === inn.bid)!;
    for (const time of ['day', 'night'] as const) {
      for (const weather of ['clear', 'fog'] as const) {
        const sight = sightOf(p, eyes(at.x, at.y), time, weather);
        for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2], [3, 3], [-3, 3], [3, -3], [-3, -3]]) {
          const q = { x: at.x + dx, y: at.y + dy };
          // Inside the inn, wherever no wall stands between.
          if (sight.why(q) === 'wall') continue;
          if (!inBuilding(b, q)) continue;
          assert.equal(sight.sees(q), true, `village ${seed}, ${time}, ${weather}: ${dx},${dy} from the door inside the inn`);
        }
      }
    }
  }
});
