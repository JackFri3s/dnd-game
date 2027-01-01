// Villagers on their way (client/src/board/living/walks.ts): round what stands in the village,
// never through it, and not started over when the map is sent again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeFor, walksBetween, FAR } from '../../client/src/board/living/walks.ts';
import { dist, type Point } from '../../shared/geometry.ts';
import { folkGone } from '../../shared/folk.ts';
import type { Feature, Place } from '../../shared/places.ts';

const place = (features: Feature[]) => ({ id: 'p1', seed: 1, size: { w: 60, h: 40 }, walls: [], features, entrances: [] }) as unknown as Place;
const stall: Feature = { t: 'stall', x: 10.5, y: 10.5, w: 3, h: 3, a: 0, color: 'red' };
const fence: Feature = { t: 'fence', pts: [{ x: 20, y: 2 }, { x: 20, y: 18 }] };
const who = (x: number, y: number): Extract<Feature, { t: 'furniture' }> => ({ t: 'furniture', kind: 'townsfolk', x, y, w: 1, h: 1, a: 0, who: { x: 1, y: 1 } });
const along = (way: Point[]) => way.slice(1).flatMap((b, i) => Array.from({ length: 50 }, (_, q) => ({ x: way[i].x + ((b.x - way[i].x) * q) / 50, y: way[i].y + ((b.y - way[i].y) * q) / 50 })));
const length = (way: Point[]) => way.slice(1).reduce((sum, p, i) => sum + dist(way[i], p), 0);

test('a villager goes round a stall and a fence', () => {
  const round = routeFor(place([stall]), { x: 6.5, y: 10.5 }, { x: 14.5, y: 10.5 });
  assert.ok(round.way && !round.jump);
  assert.ok(along(round.way).every((p) => Math.abs(p.x - 10.5) > 1.5 || Math.abs(p.y - 10.5) > 1.5), 'not through the stall');
  const over = routeFor(place([fence]), { x: 17.5, y: 10.5 }, { x: 22.5, y: 10.5 });
  assert.ok(over.way && over.way.some((p) => p.y < 2 || p.y > 18), 'round the end of the fence');
});

test('they may stand at what they work at', () => {
  const r = routeFor(place([stall]), { x: 5.5, y: 10.5 }, { x: 9.5, y: 10.5 });
  assert.ok(r.way);
});

test('a long way is only begun, and they turn up at the end', () => {
  const r = routeFor(place([]), { x: 2.5, y: 2.5 }, { x: 55.5, y: 30.5 });
  assert.ok(r.jump && r.way && length(r.way) < FAR);
});

test('a map sent again leaves those on the way walking; a new day takes them on from where they are', () => {
  const [a, b, c] = [place([who(5.5, 5.5)]), place([who(9.5, 5.5)]), place([who(9.5, 9.5)])];
  const [walk] = walksBetween(a, b, new Set());
  walk.t = 2;
  walk.at = { x: 7, y: 5.5 };
  const same = walksBetween(b, { ...b }, new Set(), [walk]);
  assert.equal(same[0], walk);
  assert.deepEqual(walksBetween(b, c, new Set(), [walk])[0].from, { x: 7, y: 5.5 });
  assert.deepEqual(walksBetween(b, place([]), new Set(['9.5,5.5']), [walk]), [], 'brought to life: gone');
  walk.done = true;
  assert.deepEqual(walksBetween(b, { ...b }, new Set(), [walk]), []);
});

test('they go round the party', () => {
  const me = { x: 10.5, y: 10.5 };
  const r = routeFor(place([]), { x: 6.5, y: 10.5 }, { x: 14.5, y: 10.5 }, [me]);
  assert.ok(r.way && along(r.way).every((p) => Math.abs(p.x - me.x) > 0.45 || Math.abs(p.y - me.y) > 0.45));
});

test('one brought to life needs no new map; everyone going in at night does', () => {
  const [a, b] = [who(5.5, 5.5), who(9.5, 5.5)];
  const was = place([a, b, stall]);
  assert.deepEqual(folkGone(was, { ...was, features: [a, stall] }), ['9.5,5.5']);
  assert.equal(folkGone(was, { ...was, features: [stall] }), null);
});
