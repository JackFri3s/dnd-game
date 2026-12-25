// The wall round towns and walled villages: which villages have one, that every road goes through
// a gate one can walk through, and that one can get up on it everywhere there is a walk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { coverBetween } from '../../shared/cover.ts';
import { reachableSpots, squaresBetween } from '../../shared/grid.ts';
import { planMove } from '../../shared/movement.ts';
import type { Token } from '../../shared/protocol.ts';
import { difficultSquare } from '../../shared/terrain.ts';
import { sightOf } from '../../shared/vision.ts';
import { pushAway } from '../../worker/room/rules.ts';
import type { StoredRoom } from '../../worker/room/types.ts';
import { ensureDoorIds, type Feature, type Place } from '../../shared/places.ts';
import { railFenceLayers } from '../../client/src/map/fences.ts';
import { ditchBridge, gatePoint, squareKey, wallTops, wayBeside, type Rampart } from '../../shared/rampart.ts';
import { pointInPoly } from '../../shared/shapes.ts';

const make = (kind: 'town' | 'village', seed: number, description = '', size: 'small' | 'medium' | 'large' = 'medium', level = 1): Place => {
  const p = generatePlace(kind, seed, { description, mood: '', size, level });
  ensureDoorIds(p.features);
  return p;
};
const wallOf = (p: Place) => p.features.find((f): f is Rampart => f.t === 'rampart');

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
  // Up the stairs and ladders and along the top: everywhere (a corner square or two may hang over an angle).
  const climbed = new Set(reachableSpots({ board: p.size, place: p, tops }, p.start, 1, 5000).flatMap((s) => (s.at.up ? [squareKey(s.at.x, s.at.y)] : [])));
  const cut = [...tops.tops.keys()].filter((k) => !climbed.has(k));
  if (cut.length > tops.tops.size * 0.01) out.push(`${name}: ${cut.length} squares of the walk can't be reached, first ${cut[0] % 65536},${Math.floor(cut[0] / 65536)}`);
  // Nothing but the ways through it stands in the wall.
  const inside = [...tops.solid].filter((k) => reached.has(k));
  if (inside.length) out.push(`${name}: one can walk into the wall at ${inside.length} squares, first ${inside[0] % 65536},${Math.floor(inside[0] / 65536)}`);
  for (const f of p.features as Feature[])
    if (f.t === 'building')
      for (const k of tops.solid) if (pointInPoly({ x: (k % 65536) + 0.5, y: Math.floor(k / 65536) + 0.5 }, f.poly)) { out.push(`${name}: ${f.id} stands in the wall`); break; }
  for (const e of p.entrances) if (tops.solid.has(squareKey(e.x, e.y))) out.push(`${name}: the way in at ${e.x},${e.y} is in the wall`);
  return out;
}

// (WALL_SEEDS=40 WALL_FROM=100 to try many more)
const MANY = Number(process.env.WALL_SEEDS ?? 4);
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

test('a dry ditch is Difficult Terrain, the bridge of boards over it is not', () => {
  const p = seeds.map((s) => make('town', s * 4 + 1, 'a garrison town')).find((x) => wallOf(x)?.ditch)!;
  const wall = wallOf(p)!;
  const hard = difficultSquare(p);
  const over = ditchBridge(wall)!;
  assert.ok(!hard({ x: (over.a.x + over.b.x) / 2, y: (over.a.y + over.b.y) / 2 }));
  const l = wall.ditch![0];
  const [a, b] = [l[Math.floor((l.length - 1) / 2)], l[Math.floor((l.length - 1) / 2) + 1]];
  assert.ok(hard({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }));
});

// ---------------------------------------------------------------------------
// Up on the wall
// ---------------------------------------------------------------------------

/** A straight stone wall from west to east with one gate, the village to the south, stairs and a bend-free walk. */
const WALL: Rampart = {
  t: 'rampart', kind: 'stone', thick: 3, high: 15, walk: true,
  lines: [[{ x: 0, y: 20.5 }, { x: 25, y: 20.5 }], [{ x: 35, y: 20.5 }, { x: 60, y: 20.5 }]],
  towers: [{ x: 50, y: 20.5, w: 5, d: 5, a: 0 }],
  gates: [{ x: 30, y: 20.5, a: 0, w: 4, len: 10, d: 5, over: 'road', top: true }],
  ups: [{ kind: 'stairs', x: 16, y: 22.75, w: 4, d: 1.5, a: 0, path: [{ x: 13.5, y: 22.5 }, { x: 14.5, y: 22.5 }, { x: 15.5, y: 22.5 }, { x: 16.5, y: 22.5 }, { x: 17.5, y: 21.5 }] }],
};
const world = (...tokens: Partial<Token>[]) => {
  const place = { id: 'p1', kind: 'village', seed: 1, name: 'V', size: { w: 60, h: 40 }, walls: [], features: [WALL], entrances: [], npcs: [], start: { x: 5, y: 30 }, context: { description: '', mood: '', size: 'small', level: 1 } } as unknown as Place;
  const list = tokens.map((t, i) => ({ id: `t${i}`, name: `T${i}`, label: 'T', color: '#fff', kind: 'player', ownerId: null, speedFt: 30, x: 5.5, y: 30.5, ...t }) as Token);
  return { board: { w: 60, h: 40 }, place, areas: [], tokens: list };
};

test('one goes up by the stairs, over the gate, and down again; nobody walks through the wall', () => {
  const w = world({ x: 13.5, y: 22.5 });
  const [t] = w.tokens;
  const up = planMove(w, t, { x: 17.5, y: 20.5 });
  assert.ok(!('error' in up));
  assert.equal(up.to.up, 15);
  // (the stairs are Difficult Terrain: 3 steps of 2 squares, then the walk)
  assert.equal(up.route.squares, 8);
  Object.assign(t, up.to);
  const over = planMove(w, t, { x: 30.5, y: 20.5 });
  assert.ok(!('error' in over) && over.to.up === 15 && over.route.squares === 13);
  // From the walk to the ground outside there is only the way round, by the stairs and the gate.
  const down = planMove(w, t, { x: 17.5, y: 15.5 });
  assert.ok(!('error' in down) && !down.to.up && down.route.squares > 30);
  // Someone on the ground walks under the bridge while another stands on it.
  const both = world({ x: 30.5, y: 24.5 }, { x: 30.5, y: 20.5, up: 15, kind: 'monster' });
  const under = planMove(both, both.tokens[0], { x: 30.5, y: 20.5 });
  assert.ok(!('error' in under) && !under.to.up && under.route.squares === 4);
  assert.equal(squaresBetween({ ...both.tokens[0], x: 30.5, y: 20.5 }, both.tokens[1]), 3, '15 ft apart');
  // Two up there can't share a square.
  const full = world({ x: 28.5, y: 20.5, up: 15 }, { x: 30.5, y: 20.5, up: 15 });
  assert.ok('error' in planMove(full, full.tokens[0], { x: 30.5, y: 20.5 }));
});

test('a ladder is climbed: each foot costs 1 extra foot', () => {
  const logs: Rampart = { ...WALL, kind: 'logs', thick: 2.4, high: 10, towers: [], gates: [], lines: [[{ x: 0, y: 20 }, { x: 60, y: 20 }]], ups: [{ kind: 'ladder', x: 10.5, y: 21.4, w: 0.9, d: 0.8, a: -1.571, path: [{ x: 10.5, y: 22.5 }, { x: 10.5, y: 20.5 }] }] };
  const w = world({ x: 10.5, y: 22.5 });
  w.place.features = [logs];
  const up = planMove(w, w.tokens[0], { x: 10.5, y: 20.5 });
  assert.ok(!('error' in up));
  assert.equal(up.route.squares, 4, '10 feet up: 20 feet of movement');
  assert.equal(wayBeside(w.place.features, w.tokens[0])?.going, 'up');
  assert.equal(wayBeside(w.place.features, { x: 11.5, y: 20.5, up: 10 })?.going, 'down');
  assert.equal(wayBeside(w.place.features, { x: 20.5, y: 22.5 }), null);
});

test('sight goes over the wall from the top, both ways; on the ground it stops there', () => {
  const { place } = world();
  const eye = (x: number, y: number, up?: number) => sightOf(place, [{ x, y, up, darkvision: 0, light: 0 }], 'day', 'clear');
  const outside = { x: 10.5, y: 10.5 };
  const inside = { x: 10.5, y: 30.5 };
  const guard = { x: 10.5, y: 20.5, up: 15 };
  assert.ok(!eye(inside.x, inside.y).sees(outside));
  assert.ok(eye(inside.x, inside.y).sees(guard) && eye(outside.x, outside.y).sees(guard));
  assert.ok(eye(guard.x, guard.y, 15).sees(outside) && eye(guard.x, guard.y, 15).sees(inside));
  // The one on the bridge and the one under it don't see each other; from outside both show.
  const bridge = { x: 30.5, y: 20.5, up: 15 };
  const below = { x: 30.5, y: 20.5 };
  assert.ok(!eye(bridge.x, bridge.y, 15).sees(below) && !eye(below.x, below.y).sees(bridge));
  assert.ok(eye(30.5, 8.5).sees(bridge) && eye(30.5, 8.5).sees(below));
});

test('behind the battlements: half cover from those below outside, none from the village side, none for those shot at from the top', () => {
  const { place } = world();
  const guard = { x: 10.5, y: 20.5, up: 15 };
  const cover = (a: Parameters<typeof coverBetween>[2], b: Parameters<typeof coverBetween>[3]) => coverBetween(place, undefined, a, b).level;
  assert.equal(cover({ x: 10.5, y: 8.5 }, guard), 2);
  assert.equal(cover({ x: 10.5, y: 18.5 }, guard), 2, 'right under the wall too');
  assert.equal(cover({ x: 10.5, y: 30.5 }, guard), 0);
  assert.equal(cover(guard, { x: 10.5, y: 8.5 }), 0);
  assert.equal(cover({ x: 10.5, y: 8.5 }, { x: 10.5, y: 30.5 }), 'total');
});

test('pushed off the inner edge one falls and is hurt; the battlements hold one outwards', () => {
  const roomWith = (t: Partial<Token>) => {
    const w = world({ kind: 'monster', stats: { hp: { current: 30, max: 30, temp: 0 } } as Token['stats'], ...t });
    return { room: { tokens: Object.fromEntries(w.tokens.map((x) => [x.id, x])), characters: {}, places: { p1: w.place }, placeId: 'p1', board: w.board, combat: null, areas: [] } as unknown as StoredRoom, token: w.tokens[0] };
  };
  const a = roomWith({ x: 10.5, y: 21.5, up: 15 });
  assert.match(pushAway(a.room, { x: 10.5, y: 20.5 }, a.token, 1), /^falls 15 ft off the wall: [1-6] bludgeoning damage, prone$/);
  assert.ok(!a.token.up && a.token.y > 22, JSON.stringify(a.token));
  assert.ok(a.token.stats!.hp.current < 30 && a.token.conditions!.includes('prone'));
  const b = roomWith({ x: 10.5, y: 20.5, up: 15 });
  assert.equal(pushAway(b.room, { x: 10.5, y: 21.5 }, b.token, 2), '');
  assert.equal(b.token.up, 15);
  const c = roomWith({ x: 10.5, y: 20.5, up: 15 });
  assert.equal(pushAway(c.room, { x: 9.5, y: 20.5 }, c.token, 2), 'pushed 10 ft');
  assert.equal(c.token.up, 15);
});

test("an older village's palisade, a gentle curve of short pieces, is drawn along the curve, not straight across", () => {
  const pts = Array.from({ length: 41 }, (_, i) => ({ x: 30 + Math.cos(i * 0.07) * 20, y: 30 + Math.sin(i * 0.07) * 20 }));
  const rails = railFenceLayers([pts], 3).find((l) => l.className.includes('w-outline'))!.d.split('M').slice(1);
  assert.ok(rails.length > 12, `${rails.length} rails`);
  for (const r of rails) {
    const [x, y] = r.split('L')[2].split(/[ ,]/).map(Number);
    assert.ok(Math.abs(Math.hypot(x - 30, y - 30) - 20) < 1.2, `a rail at ${x},${y} is off the curve`);
  }
});
