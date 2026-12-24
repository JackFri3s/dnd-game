// What the party remembers of a map stops at the walls: a passage behind a wall nobody has seen
// past never shows (it would give a secret door away), and a walked passage stays remembered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { ensureDoorIds, publicPlace, type Place } from '../../shared/places.ts';
import { REGION, exploredBit, exploredFrom, fromB64, lineOfSight, markExplored, sightBlockers, sightOf } from '../../shared/vision.ts';

type P = { x: number; y: number };
/** The spots the remembered cells were looked at from. */
function looks(explored: Record<string, string>, segs: number[][]): P[] {
  const bits = explored['0,0'] ? fromB64(explored['0,0']) : new Uint8Array(REGION * REGION / 8);
  const isSet = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < REGION && cy < REGION && exploredBit(bits, cy * REGION + cx);
  const out: P[] = [];
  for (let cy = 0; cy < REGION; cy++) for (let cx = 0; cx < REGION; cx++) if (isSet(cx, cy)) out.push(...exploredFrom(cx, cy, segs, isSet));
  return out;
}
const eyes = (x: number, y: number) => [{ x, y, darkvision: 60, light: 0 }];

test('a secret door in a dungeon: nothing behind it is remembered, whichever map is asked', () => {
  const place = generatePlace('dungeon', 4, { description: '', mood: 'peaceful', size: 'medium', level: 1 }) as unknown as Place;
  ensureDoorIds(place.features);
  place.doors = { d1: { secret: true } };
  const explored: Record<string, string> = {};
  markExplored(explored, sightOf(place, eyes(6.5, 13.5), 'day', 'clear'), eyes(6.5, 13.5), 60, sightBlockers(place));
  const seen = looks(explored, sightBlockers(publicPlace(place)));
  assert.ok(seen.length >= 4, 'the room is remembered');
  assert.deepEqual(seen.filter((p) => p.x > 9), []);
  // (as games saved before kept it: the cells with their middle right on the wall are in there too)
  const old: Record<string, string> = {};
  markExplored(old, sightOf(place, eyes(6.5, 13.5), 'day', 'clear'), eyes(6.5, 13.5), 60);
  assert.notDeepEqual(old, explored);
  assert.deepEqual(looks(old, sightBlockers(publicPlace(place))).filter((p) => p.x > 9), []);
});

// Two rooms with a passage two squares wide between them, its walls right on the middles of cells.
const walls = [[1, 1, 21, 1], [21, 1, 21, 15], [21, 15, 1, 15], [1, 15, 1, 1], [9, 1, 9, 15], [11, 1, 11, 15]];
const place = { kind: 'dungeon' as const, walls, features: [], doors: {} };
const walk = (...at: [number, number][]) => {
  const explored: Record<string, string> = {};
  for (const [x, y] of at) markExplored(explored, sightOf(place, eyes(x, y), 'day', 'clear'), eyes(x, y), 60, walls);
  return looks(explored, walls);
};
const between = (l: P[]) => l.filter((p) => p.x > 9 && p.x < 11).length;

test('a passage between two known rooms shows only once someone has been in it', () => {
  assert.equal(between(walk([5, 7.5], [15.5, 7.5])), 0, 'both rooms seen, not the passage');
  const inIt = walk([10, 7.5]);
  assert.ok(between(inIt) >= 6, 'a narrow passage stays remembered');
  assert.equal(inIt.length, between(inIt), 'and the rooms beside it are not given away');
  assert.ok(between(walk([5, 7.5], [10, 7.5], [15.5, 7.5])) >= 6, 'also with both rooms known');
});

test('in any dungeon only what was seen is remembered, and nothing of a room is lost', () => {
  let points = 0;
  let lost = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const p = generatePlace('dungeon', seed, { description: '', mood: '', size: 'small', level: 1 }) as unknown as Place;
    ensureDoorIds(p.features);
    const segs = sightBlockers(p);
    for (const door of [...p.features.filter((f) => f.t === 'door'), p.start]) {
      const at = { x: Math.floor(door.x) + 0.5, y: Math.floor(door.y) + 0.5 };
      const sight = sightOf(p, eyes(at.x, at.y), 'day', 'clear');
      const explored: Record<string, string> = {};
      markExplored(explored, sight, eyes(at.x, at.y), 60, segs);
      const seen = looks(explored, segs).filter((l) => l.x < 60 && l.y < 60);
      for (const l of seen) assert.ok(sight.sees(l), `dungeon ${seed}: ${l.x},${l.y} was never seen`);
      for (let y = 0.5; y < Math.min(60, p.size.h); y++)
        for (let x = 0.5; x < Math.min(60, p.size.w); x++) {
          if (Math.hypot(x - at.x, y - at.y) > 11 || !sight.sees({ x, y })) continue;
          points++;
          if (!seen.some((l) => Math.hypot(l.x - x, l.y - y) < 3.6 && lineOfSight(segs, l, { x, y }))) lost++;
        }
    }
  }
  assert.ok(lost / points < 0.02, `${lost} of ${points} squares seen are forgotten`);
});
