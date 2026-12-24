// The wall round towns and walled villages: which villages have one, that every road goes through
// a gate one can walk through, and that one can get up on it everywhere there is a walk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { reachableSpots } from '../../shared/grid.ts';
import { ensureDoorIds, type Feature, type Place } from '../../shared/places.ts';
import { gatePoint, squareKey, wallTops, type Rampart } from '../../shared/rampart.ts';
import { pointInPoly } from '../../shared/shapes.ts';

const make = (kind: 'town' | 'village', seed: number, description = '', size: 'small' | 'medium' | 'large' = 'medium', level = 1): Place => {
  const p = generatePlace(kind, seed, { description, mood: '', size, level });
  ensureDoorIds(p.features);
  return p;
};
const wallOf = (p: Place) => p.features.find((f): f is Rampart => f.t === 'rampart');

/** The squares up there that hang together, as groups of keys. */
function groups(p: Place): Set<number>[] {
  const { tops } = wallTops(p.features)!;
  const left = new Set(tops.keys());
  const out: Set<number>[] = [];
  while (left.size) {
    const [first] = left;
    const group = new Set([first]);
    left.delete(first);
    for (const k of group)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = k + dy * 65536 + dx;
        if (left.has(n) && Math.abs(tops.get(n)! - tops.get(k)!) <= 5) {
          left.delete(n);
          group.add(n);
        }
      }
    out.push(group);
  }
  return out;
}

/** Everything that must hold for one walled place; returns what is wrong. */
function faults(name: string, p: Place): string[] {
  const out: string[] = [];
  const wall = wallOf(p);
  if (!wall) return [`${name}: no wall`];
  const reached = new Set(reachableSpots({ board: p.size, place: p }, p.start, 1, 5000).map((s) => squareKey(s.at.x, s.at.y)));
  const at = (q: { x: number; y: number }) => reached.has(squareKey(q.x, q.y));
  const roads = wall.gates.filter((g) => g.over === 'road');
  if (!roads.length) out.push(`${name}: no gate`);
  for (const g of roads) {
    if (!at(gatePoint(g, 0, 0))) out.push(`${name}: the gate at ${g.x},${g.y} can't be walked through`);
    if (!at(gatePoint(g, 0, g.d / 2 + 1.5)) || !at(gatePoint(g, 0, -g.d / 2 - 1.5))) out.push(`${name}: one side of the gate at ${g.x},${g.y} can't be reached`);
  }
  const tops = wallTops(p.features)!;
  for (const u of wall.ups) {
    if (!at(u.path[0])) out.push(`${name}: the foot of the ${u.kind} at ${u.x},${u.y} can't be reached`);
    if (u.path.slice(1).some((q) => !tops.tops.has(squareKey(q.x, q.y)))) out.push(`${name}: the ${u.kind} at ${u.x},${u.y} lead nowhere`);
    if (tops.solid.has(squareKey(u.path[0].x, u.path[0].y))) out.push(`${name}: the foot of the ${u.kind} at ${u.x},${u.y} is in the wall`);
  }
  const ends = new Set(wall.ups.map((u) => squareKey(u.path[u.path.length - 1].x, u.path[u.path.length - 1].y)));
  // (a corner square or two may hang over an angle, never a stretch of the walk)
  for (const g of groups(p)) if (g.size > 4 && ![...ends].some((k) => g.has(k))) out.push(`${name}: ${g.size} squares of the walk have no way up`);
  // Nothing but the ways through it stands in the wall.
  const inside = [...tops.solid].filter((k) => reached.has(k));
  if (inside.length) out.push(`${name}: one can walk into the wall at ${inside.length} squares, first ${inside[0] % 65536},${Math.floor(inside[0] / 65536)}`);
  for (const f of p.features as Feature[])
    if (f.t === 'building')
      for (const k of tops.solid) if (pointInPoly({ x: (k % 65536) + 0.5, y: Math.floor(k / 65536) + 0.5 }, f.poly)) { out.push(`${name}: ${f.id} stands in the wall`); break; }
  for (const e of p.entrances) if (tops.solid.has(squareKey(e.x, e.y))) out.push(`${name}: the way in at ${e.x},${e.y} is in the wall`);
  return out;
}

const MANY = Number(process.env.WALL_SEEDS ?? 8);
const FROM = Number(process.env.WALL_FROM ?? 1);
const seeds = Array.from({ length: MANY }, (_, i) => FROM + i);

test('towns and cities: every gate can be walked through, every stair reached, the whole walk has a way up', () => {
  const bad = seeds.flatMap((s) => [
    ...faults(`town ${s}`, make('town', s, s % 2 ? 'a river town' : '', (['small', 'medium', 'large'] as const)[s % 3])),
    ...(s % 2 ? faults(`city ${s}`, make('town', s, 'a city')) : []),
  ]);
  assert.deepEqual(bad, []);
});

test('walled villages: the same, with a log walk or lookouts on ladders', () => {
  const kinds = new Set<string>();
  const bad = seeds.flatMap((s) =>
    (['small', 'medium', 'large'] as const).flatMap((size) => {
      const p = make('village', s * 31, s % 2 ? 'a village with a palisade by a river' : 'a village with a palisade', size);
      const wall = wallOf(p);
      kinds.add(wall?.walk ? 'walk' : 'lookouts');
      if (wall) assert.equal(wall.kind, 'logs');
      return faults(`village ${size} ${s * 31}`, p);
    }),
  );
  assert.deepEqual(bad, []);
  assert.equal(kinds.size, 2);
});

test('one village in four has a wall, more in dangerous country, always when asked, never when told not to', () => {
  const share = (description: string, level = 1) => Array.from({ length: 60 }, (_, i) => make('village', i + 1, description, 'small', level)).filter(wallOf).length / 60;
  const calm = share('');
  assert.ok(calm > 0.12 && calm < 0.38, `${calm} of quiet villages are walled`);
  const wild = share('bandits raid the farms');
  assert.ok(wild > calm && wild > 0.35 && wild < 0.65, `${wild} of the endangered ones`);
  assert.equal(share('a walled village'), 1);
  assert.equal(share('a village without walls'), 0);
});

test('a city is thicker than a town, with guard rooms one can walk into', () => {
  const town = wallOf(make('town', 5))!;
  const p = make('town', 5, 'a city');
  const city = wallOf(p)!;
  assert.ok(city.thick > town.thick && city.high > town.high);
  assert.ok(!town.gates.some((g) => g.rooms));
  const reached = new Set(reachableSpots({ board: p.size, place: p }, p.start, 1, 5000).map((s) => squareKey(s.at.x, s.at.y)));
  for (const g of city.gates.filter((x) => x.over === 'road')) {
    assert.ok(g.rooms);
    for (const side of [-1, 1]) {
      const c = gatePoint(g, side * (g.w / 2 + (g.len - g.w) / 4), 0);
      assert.ok(reached.has(squareKey(c.x, c.y)), `the guard room at ${c.x},${c.y} can be entered`);
    }
  }
});

test("a DM's edit and a saved map keep the wall as it is", async () => {
  const { sanitizeFeatures } = await import('../../worker/room/clean.ts');
  for (const p of [make('town', 5, 'a river city'), make('village', 31, 'a village with a palisade')]) {
    const saved = JSON.parse(JSON.stringify(p.features)) as Feature[];
    const kept = sanitizeFeatures(saved, p.size).find((f) => f.t === 'rampart');
    assert.deepEqual(kept, saved.find((f) => f.t === 'rampart'));
  }
});
