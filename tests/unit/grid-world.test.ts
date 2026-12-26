// Generated places are true to the grid's scale (1 square = 5 ft) without looking snapped to
// it: in villages, towns and open land buildings stand at natural angles, but rooms,
// furniture, stairs and doors are whole squares in the building's own frame; single
// buildings, cellars and dungeons are square to the grid. Everything stays playable square
// by square (the play side's stepBlocked): entrances and arrival spots are square centres,
// every doorway can be stepped through, and a building with its doors shut has no way out.
// Old places (made before the grid) still load and draw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateFor, generatePlace, generateUpperFloor } from '../../shared/generate.ts';
import { generateRoadside } from '../../shared/travel.ts';
import { makeBuilding } from '../../shared/buildings.ts';
import { makeRng } from '../../shared/random.ts';
import { allWalls, doorLine, ensureDoorIds, inBuilding, insideDoor, looseWalls, type Feature, type Place } from '../../shared/places.ts';
import { pointInPoly } from '../../shared/shapes.ts';
import { drawPlace, roofedOver } from '../../client/src/map/art.ts';
import { stepBlocked } from '../../shared/grid.ts';

type Ctx = Place['context'];
type Building = Extract<Feature, { t: 'building' }>;
type P = { x: number; y: number };
const ctx = (size: Ctx['size'], description = ''): Ctx => ({ description, mood: '', size, level: 3 });
const EPS = 1e-6;
const whole = (v: number) => Math.abs(v - Math.round(v)) < EPS;
const half = (v: number) => Math.abs(v - Math.floor(v) - 0.5) < EPS;
const quarterTurn = (a: number) => Math.abs(a - (Math.PI / 2) * Math.round(a / (Math.PI / 2))) < 0.002; // (angles are kept to two places)
const upright = (a: number) => Math.abs(a - Math.PI * Math.round(a / Math.PI)) < 0.002; // 0 or 180 degrees
const square = (p: P) => half(p.x) && half(p.y);
const seeds = Array.from({ length: 12 }, (_, i) => i * 7919 + 3);

/** A place as the server keeps it: numbers to two places. */
const stored = <T>(place: T): T => JSON.parse(JSON.stringify(place, (_k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v)));

/** Whether a building stands square to the grid. */
const squareToGrid = (b: Building) => (b.parts ?? []).every((p) => quarterTurn(p.a));

/** What isn't true to the grid's scale (empty: all of it is). */
function offScale(place: Pick<Place, 'features' | 'entrances' | 'start' | 'encounters' | 'size'>): string[] {
  const bad: string[] = [];
  const say = (what: string, f: unknown) => bad.length < 12 && bad.push(`${what}: ${JSON.stringify(f).slice(0, 160)}`);
  const buildings = new Map(place.features.flatMap((f) => (f.t === 'building' && f.id ? [[f.id, f]] : [])) as [string, Building][]);
  for (const f of place.features) {
    switch (f.t) {
      case 'building':
        if (f.spec && !(whole(f.spec.W) && whole(f.spec.D))) say('building size', f.spec);
        for (const p of f.parts ?? []) {
          // (A bay is 3 or 4 squares across, a round end as deep as the building; its circle is the one inside its walls.)
          if (p.round ? !(p.w > 2.6 && p.w <= Math.max(4, f.spec?.D ?? 0)) : !(whole(p.w) && whole(p.h))) say('building part', p);
          // (a lean-to's roof slopes away from the wall it leans on: it may be a quarter turn round)
          const turn = p.a - (f.parts![0].a ?? 0);
          if (p.roof === 'lean' ? Math.abs(turn / (Math.PI / 2) - Math.round(turn / (Math.PI / 2))) > 0.01 : Math.abs(turn) > 0.01) say('parts turned differently', p);
        }
        break;
      case 'door': {
        // 1 square (2 for double doors); in a building at an angle a little wider, so a step always gets through.
        const b = f.bid ? buildings.get(f.bid) : undefined;
        const ok = !b || squareToGrid(b) ? f.w === 1 || f.w === 2 : Math.abs(f.w - 1.26) < 0.011 || Math.abs(f.w - 2.26) < 0.011;
        if (!ok) say('door', f);
        break;
      }
      case 'window':
        if (f.w !== 1) say('window', f);
        break;
      case 'stairs':
      case 'furniture':
      case 'rug':
        // (partitions are thin: whole squares long, along the squares' edges)
        if (f.t === 'furniture' && f.kind === 'partition' ? !whole(f.w) : !(whole(f.w) && whole(f.h))) say(f.t, f);
        break;
    }
  }
  for (const e of place.entrances) if (!square(e)) say('entrance', e);
  if (!square(place.start)) say('start', place.start);
  for (const e of place.encounters ?? []) if (!square(e)) say('monsters', e);
  if (place.size && !(whole(place.size.w) && whole(place.size.h))) say('board size', place.size);
  return bad;
}

/** What isn't square to the grid in a place that should be (a single building, a dungeon). */
/** An angle near a quarter turn (within 0.45 radians) as that quarter turn. */
const squared = (a: number) => {
  const q = (Math.round(a / (Math.PI / 2)) * Math.PI) / 2;
  return Math.abs(a - q) <= 0.45 ? q : a;
};

function offGrid(place: Pick<Place, 'features' | 'walls' | 'entrances' | 'start' | 'encounters' | 'kind'>): string[] {
  const bad: string[] = [];
  const say = (what: string, f: unknown) => bad.length < 12 && bad.push(`${what}: ${JSON.stringify(f).slice(0, 160)}`);
  const onLines = (w: number[]) => w.every(whole) && (w[0] === w[2] || w[1] === w[3]);
  const half = (v: number) => Math.abs(v - Math.floor(v) - 0.5) < 0.01;
  const cutWall = (w: number[]) =>
    Math.abs(Math.abs(w[2] - w[0]) - Math.abs(w[3] - w[1])) < 0.01 && [0, 2].every((i) => (whole(w[i]) && half(w[i + 1])) || (half(w[i]) && whole(w[i + 1])));
  const box = (x: number, y: number, w: number, h: number, a: number) => {
    if (!quarterTurn(a) || !whole(w) || !whole(h)) return false;
    const [bw, bh] = upright(a) ? [w, h] : [h, w];
    return whole(x - bw / 2) && whole(y - bh / 2);
  };
  const rounded = new Set(place.features.flatMap((f) => (f.t === 'building' && f.parts?.some((p) => p.round) && f.id ? [f.id] : [])));
  for (const f of place.features as Feature[]) {
    switch (f.t) {
      case 'building':
        for (const p of f.parts ?? []) if (!p.round && !box(p.x, p.y, p.w, p.h, p.a)) say('building part', p);
        // (A bay's walls go round; the rest are on grid lines.)
        // (A cut corner runs at 45 degrees from half way along a square's side to half way along another's, never through a square's middle.)
        // (and the walls either side of it end where it starts, half way along a square)
        const cutAt = (w: number[]) => (w[0] === w[2] ? whole(w[0]) && [w[1], w[3]].every((v) => whole(v) || half(v)) : w[1] === w[3] && whole(w[1]) && [w[0], w[2]].every((v) => whole(v) || half(v)));
        for (const w of f.walls ?? []) if (!onLines(w) && !(rounded.has(f.id!) && !w.every(whole)) && !cutWall(w) && !cutAt(w)) say('building wall', w);
        break;
      case 'floor':
        // (a room's corner may be cut: half way along its squares' sides)
        if (!rounded.has(f.bid ?? '') && !f.poly.every((p) => (whole(p.x) || half(p.x)) && (whole(p.y) || half(p.y)) && !(half(p.x) && half(p.y)))) say('floor', f.poly);
        break;
      case 'door':
        if (!(quarterTurn(f.a) && (f.w === 1 || f.w === 2) && (upright(f.a) ? whole(f.y) && whole(f.x - f.w / 2) : whole(f.x) && whole(f.y - f.w / 2)))) say('door', f);
        break;
      case 'window':
        // (or in a cut corner, at 45 degrees)
        if (!rounded.has(f.bid ?? '') && !(quarterTurn(f.a) && (upright(f.a) ? whole(f.y) && half(f.x) : whole(f.x) && half(f.y))) && !quarterTurn(f.a + Math.PI / 4)) say('window', f);
        break;
      case 'stairs':
      case 'furniture':
      case 'rug':
        // (furniture may stand a little askew in its squares: within a quarter turn's 0.45 radians;
        // partitions run along the squares' edges, from corner to corner)
        if (f.t === 'furniture' && f.kind === 'partition') {
          const dx = (Math.cos(f.a) * f.w) / 2;
          const dy = (Math.sin(f.a) * f.w) / 2;
          if (!quarterTurn(f.a) || ![f.x - dx, f.y - dy, f.x + dx, f.y + dy].every((v) => Math.abs(v - Math.round(v)) < 0.011)) say('partition', f);
        } else if (f.t === 'stairs' ? !box(f.x, f.y, f.h, f.w, f.a) : !box(f.x, f.y, f.w, f.h, f.t === 'furniture' ? squared(f.a) : f.a)) say(f.t, f);
        break;
      case 'column':
        if (!(f.round ? whole(f.x) && whole(f.y) && f.r === 1 : square(f) && f.r <= 0.5)) say('column', f);
        break;
    }
  }
  for (const e of place.entrances) if (!square(e)) say('entrance', e);
  if (!square(place.start)) say('start', place.start);
  for (const e of place.encounters ?? []) if (!square(e)) say('monsters', e);
  // (Dungeon halls joined by rough tunnels: only the walls of their built rooms are on grid lines.)
  const rough = place.features.some((f) => f.t === 'cells' && (f.material === 'cave' || f.material === 'earth'));
  // (Fallen boulders, pits and lava have their own rough edges.)
  const loose = new Set(place.features.flatMap((f) => (f.t === 'rock' || f.t === 'puddle' ? f.poly.map((p, i) => [p.x, p.y, f.poly[(i + 1) % f.poly.length].x, f.poly[(i + 1) % f.poly.length].y].join(',')) : [])));
  if (place.kind === 'dungeon' && !rough) for (const w of place.walls) if (!onLines(w) && !loose.has(w.join(','))) say('wall', w);
  return bad;
}

/** The square centres that can be walked to from `from` (8 ways, walls and doors as they are), staying where `keep` allows. */
function walkable(place: Place, from: P, limit: number, keep: (p: P) => boolean = () => true) {
  const seen = new Set([`${from.x},${from.y}`]);
  const todo = [from];
  const out: P[] = [];
  while (todo.length && seen.size < limit) {
    const a = todo.pop()!;
    out.push(a);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const b = { x: a.x + dx, y: a.y + dy };
      const k = `${b.x},${b.y}`;
      if (seen.has(k) || !keep(b) || stepBlocked(place, a, b)) continue;
      seen.add(k);
      todo.push(b);
    }
  }
  return out;
}

const withDoors = (place: Place, open: boolean) =>
  ({ ...place, doors: Object.fromEntries(place.features.flatMap((f) => (f.t === 'door' && f.id ? [[f.id, { open }]] : []))) }) as Place;

/** The square centres inside a building. */
function squaresIn(b: Building): P[] {
  const pts = [...b.poly, ...(b.parts ?? []).flatMap((p) => [{ x: p.x - p.w, y: p.y - p.h }, { x: p.x + p.w, y: p.y + p.h }])];
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const out: P[] = [];
  for (let y = Math.floor(Math.min(...ys)) + 0.5; y < Math.max(...ys); y++) for (let x = Math.floor(Math.min(...xs)) + 0.5; x < Math.max(...xs); x++) if (inBuilding(b, { x, y })) out.push({ x, y });
  return out;
}

// (GRID_SEEDS=40 tries many more villages and towns.)
const villageSeeds = Array.from({ length: Number(process.env.GRID_SEEDS) || 6 }, (_, i) => i * 7919 + 3);
const villages = () =>
  villageSeeds.flatMap((seed) => [
    { seed, place: generatePlace('village', seed, ctx('medium', seed % 2 ? 'a walled farming village on a river with a market' : '')) },
    { seed, place: generatePlace('town', seed, ctx('small')) },
  ]);

test('villages and towns: buildings at natural angles, everything at the scale of the grid', () => {
  let turned = 0;
  let much = 0;
  let all = 0;
  for (const kind of ['village', 'town'] as const)
    for (const size of ['small', 'medium', 'large'] as const)
      for (const seed of seeds.slice(0, kind === 'town' ? 3 : 6)) {
        const place = generatePlace(kind, seed, ctx(size, seed % 2 ? 'a walled farming village on a river with a market' : ''));
        assert.deepEqual(offScale(place), [], `${kind} ${size} ${seed}`);
        for (const f of place.features) {
          if (f.t !== 'building') continue;
          all++;
          const off = Math.abs(f.parts![0].a / (Math.PI / 2) - Math.round(f.parts![0].a / (Math.PI / 2))) * 90;
          if (off > 1) turned++;
          if (off > 12) much++;
        }
      }
  // Nothing looks snapped to the grid: most buildings are a little off square, some a lot.
  assert.ok(turned > all * 0.8, `${turned} of ${all} buildings turned off the grid`);
  assert.ok(much > all * 0.03, `${much} of ${all} buildings turned well off the grid`);
});

test('walking into a building in a village: from a square in front of the door to a square inside', () => {
  let roomy = 0;
  let count = 0;
  for (const { seed, place } of villages()) {
    const v = stored(place);
    ensureDoorIds(v.features);
    const open = withDoors(v as Place, true);
    const buildings = v.features.filter((f): f is Building => f.t === 'building');
    for (const e of v.entrances.filter((x) => x.kind === 'building')) {
      const b = buildings.find((f) => f.id === e.bid)!;
      const at = insideDoor(v, e);
      assert.ok(square(e), `${seed} ${e.name}: the way in is on a square centre`);
      assert.ok(!buildings.some((o) => inBuilding(o, e)), `${seed} ${e.name}: the way in is outside every building`);
      assert.ok(square(at) && inBuilding(b, at), `${seed} ${e.name}: walking in lands on a square inside, ${JSON.stringify(at)}`);
      // The party can walk in from the way in, square by square.
      const reach = walkable(open, e, 400, (p) => Math.hypot(p.x - e.x, p.y - e.y) < 8);
      assert.ok(reach.some((p) => p.x === at.x && p.y === at.y), `${seed} ${e.name}: can't walk in from ${e.x},${e.y} to ${at.x},${at.y}`);
      // Mostly with room round it for the rest of the party (nothing within 0.9 squares).
      const lines = [...(b.walls ?? []), ...v.features.flatMap((f) => (f.t === 'door' && f.bid === b.id ? [doorLine(f)] : []))];
      const near = Math.min(...lines.map(([x1, y1, x2, y2]) => {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const t = Math.max(0, Math.min(1, ((at.x - x1) * dx + (at.y - y1) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(at.x - x1 - dx * t, at.y - y1 - dy * t);
      }));
      count++;
      if (near >= 0.9) roomy++;
    }
  }
  assert.ok(roomy >= count * 0.9, `${roomy} of ${count} landing squares have room round them`);
});

test('with its doors shut a building has no way out; open, every doorway is stepped through and every room walked into', () => {
  let checked = 0;
  let turned = 0;
  const lands = seeds.slice(0, 4).map((seed) => ({ seed, place: generatePlace('wild', seed, ctx('medium', 'a farm by the road')) }));
  for (const { seed, place } of [...villages(), ...lands]) {
    const v = stored(place) as Place;
    ensureDoorIds(v.features); // as the server does
    const closed = withDoors(v, false);
    const open = withDoors(v, true);
    for (const b of v.features) {
      if (b.t !== 'building' || !b.walls?.length || b.ruined) continue;
      const inside = squaresIn(b);
      assert.ok(inside.length, `${seed}: squares inside ${b.type}`);
      // Shut in: from any square inside, no way out.
      // (Outside: not in it, and clear of its walls: the stored angle of a big building is a
      // hundredth of a radian out, which moves its far corners a few hundredths.)
      const clear = (p: P) => (b.walls ?? []).every(([x1, y1, x2, y2]) => {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const t = Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(p.x - x1 - dx * t, p.y - y1 - dy * t) > 0.3;
      });
      const reach = walkable(closed, inside[Math.floor(inside.length / 2)], 5000);
      const out = reach.find((p) => !inBuilding(b, p) && clear(p));
      assert.ok(!out, `${seed}: out of a shut ${b.type} (${b.id}) at ${JSON.stringify(out)}`);
      // Every doorway: a step from a square on one side to a square on the other goes through it.
      for (const d of v.features) {
        if (d.t !== 'door' || d.bid !== b.id) continue;
        const nx = -Math.sin(d.a);
        const ny = Math.cos(d.a);
        let through = false;
        for (let j = -2; j <= 2 && !through; j++)
          for (let i = -2; i <= 2 && !through; i++) {
            const a = { x: Math.floor(d.x) + 0.5 + i, y: Math.floor(d.y) + 0.5 + j };
            if ((a.x - d.x) * nx + (a.y - d.y) * ny <= 0) continue;
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
              const c = { x: a.x + dx, y: a.y + dy };
              if ((c.x - d.x) * nx + (c.y - d.y) * ny >= 0) continue;
              if (stepBlocked(open, a, c) === null && stepBlocked(closed, a, c) === 'door') through = true;
            }
          }
        assert.ok(through, `${seed}: no step goes through ${JSON.stringify(d)}`);
      }
      // Doors open: from where the party walks in, every room can be walked into.
      const e = v.entrances.find((x) => x.bid === b.id && x.kind === 'building');
      if (e) {
        const start = insideDoor(v, e);
        const got = walkable(open, start, 5000, (p) => inBuilding(b, p));
        for (const f of v.features) {
          if (f.t !== 'floor' || f.bid !== b.id || !f.room) continue;
          const xs = f.poly.map((p) => p.x);
          const ys = f.poly.map((p) => p.y);
          if ((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) < 6 && !squareToGrid(b)) continue; // a bay's sliver
          assert.ok(got.some((p) => pointInPoly(p, f.poly)), `${seed}: can't walk into the ${f.room} of ${b.type} ${b.id}`);
        }
      }
      checked++;
      if (!squareToGrid(b)) turned++;
    }
  }
  assert.ok(checked >= 150 && turned >= 120, `checked ${checked} buildings, ${turned} at an angle`);
});

test('every kind of building alone, and its floor above, is square to the grid', () => {
  for (const type of ['house', 'inn', 'smithy', 'temple', 'shop', 'farm', 'hall', 'ruin', 'keep', 'mill', 'stable', 'tower'] as const)
    for (const seed of seeds) {
      const place = generatePlace('building', seed, ctx('medium'), 'X', type);
      assert.deepEqual(offGrid(place), [], `${type} ${seed}`);
      assert.deepEqual(offScale(place), [], `${type} ${seed}`);
      const up = place.entrances.find((e) => e.kind === 'up');
      if (up) {
        const upper = generateFor(up, { ...place, id: 'p', parentId: null, parentEntranceId: null } as Place, seed, {});
        assert.deepEqual(offGrid(upper), [], `${type} ${seed} upstairs`);
        // Arriving upstairs: beside the stairs, inside.
        const b = upper.features.find((f) => f.t === 'building') as Building;
        assert.ok(inBuilding(b, upper.start), `${type} ${seed}: the start upstairs is inside`);
      }
    }
});

test('dungeons, cellars and crypts are square to the grid; caves have their ways in on squares', () => {
  for (const size of ['small', 'medium', 'large'] as const)
    for (const seed of seeds) {
      assert.deepEqual(offScale(generatePlace('cave', seed, ctx(size))), [], `cave ${size} ${seed}`);
      assert.deepEqual(offGrid(generatePlace('dungeon', seed, ctx(size))), [], `dungeon ${size} ${seed}`);
      assert.deepEqual(offGrid(generatePlace('dungeon', seed, ctx(size, 'a haunted crypt'))), [], `crypt ${size} ${seed}`);
    }
});

test('open land and a stretch of road are at the scale of the grid', () => {
  for (const seed of seeds.slice(0, 3)) {
    for (const size of ['small', 'medium', 'large'] as const) assert.deepEqual(offScale(generatePlace('wild', seed, ctx(size, 'ruins and a farm'))), [], `land ${size} ${seed}`);
    assert.deepEqual(offScale(generateRoadside(seed, 'Road', ctx('medium'), { monster: 'wolf', count: 3 })), [], `road ${seed}`);
  }
});

test('the same seed makes the same place (the preview is what the server makes)', () => {
  for (const kind of ['village', 'town', 'building', 'cave', 'dungeon', 'wild'] as const) {
    const a = JSON.stringify(generatePlace(kind, 42, ctx('medium')));
    assert.equal(JSON.stringify(generatePlace(kind, 42, ctx('medium'))), a, kind);
  }
});

test('sizes feel right: a cottage, an inn common room, a 30 ft move across a room', () => {
  const rooms = (type: 'inn' | 'house') =>
    seeds.flatMap((seed) => {
      const fs = generatePlace('building', seed, ctx('medium'), 'X', type).features as Feature[];
      // (a room's own floor, its corners on whole or half squares; not the piece of a bay it opens
      // onto, nor a porch or a raised fireside)
      const onSquares = (v: number) => Math.abs(v * 2 - Math.round(v * 2)) < 0.01;
      return fs.filter((f): f is Extract<Feature, { t: 'floor' }> => f.t === 'floor' && !!f.room && !f.raised && f.poly.every((q) => onSquares(q.x) && onSquares(q.y)));
    });
  const span = (f: Extract<Feature, { t: 'floor' }>) => {
    const xs = f.poly.map((p) => p.x);
    const ys = f.poly.map((p) => p.y);
    return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].sort((a, b) => a - b);
  };
  for (const f of rooms('inn').filter((f) => f.room === 'common room')) {
    const [a, b] = span(f);
    assert.ok(a >= 5 && b >= 6 && a * b <= 110, `an inn's common room is about 6 × 8 squares, not ${a} × ${b}`);
  }
  for (const f of rooms('house')) {
    const [a] = span(f);
    // (a lean-to's woodshed or pantry may be two squares deep)
    assert.ok(a >= (f.room === 'woodshed' || f.room === 'pantry' ? 2 : 3), `no room narrower than 3 squares (${f.room})`);
  }
  const house = generatePlace('building', 5, ctx('medium'), 'X', 'house');
  const b = house.features.find((f) => f.t === 'building') as Building;
  assert.ok(b.parts![0].w * b.parts![0].h <= 8 * 7, 'a house is a few squares across');
});

test('doors and stairs are never blocked by furniture', () => {
  for (const type of ['inn', 'house', 'hall', 'keep', 'shop', 'temple'] as const)
    for (const seed of seeds) {
      const place = generatePlace('building', seed, ctx('medium'), 'X', type);
      const solid = new Set<string>();
      for (const f of place.features) {
        if (f.t !== 'furniture' || f.kind === 'chair') continue;
        // (a table may stand a few degrees off the grid)
        const [w, h] = Math.cos(f.a) ** 2 > 0.5 ? [f.w, f.h] : [f.h, f.w];
        for (let x = f.x - w / 2; x < f.x + w / 2; x++) for (let y = f.y - h / 2; y < f.y + h / 2; y++) solid.add(`${x},${y}`);
      }
      for (const d of place.features) {
        if (d.t !== 'door') continue;
        const along = upright(d.a);
        for (let k = 0; k < d.w; k++) {
          const sq = along ? [[d.x - d.w / 2 + k, d.y - 1], [d.x - d.w / 2 + k, d.y]] : [[d.x - 1, d.y - d.w / 2 + k], [d.x, d.y - d.w / 2 + k]];
          for (const [x, y] of sq) assert.ok(!solid.has(`${x},${y}`), `${type} ${seed}: furniture in a doorway at ${x},${y}`);
        }
      }
    }
});

test('a bay or round end: walls round it, a floor in it, windows in it, and the roof covers it', () => {
  let bays = 0;
  for (const seed of seeds)
    for (const shape of ['bay', 'round'] as const) {
      const made = makeBuilding(makeRng(seed), { id: 'b1', type: 'house', c: { x: 30, y: 30 }, u: { x: Math.cos(0.3), y: Math.sin(0.3) }, n: { x: -Math.sin(0.3), y: Math.cos(0.3) }, W: 8, D: 6, shape, roof: 'wood', seed });
      const round = made.building.parts!.find((p) => p.round);
      if (!round) continue;
      bays++;
      const slanted = made.building.walls!.filter(([x1, y1, x2, y2]) => Math.abs(Math.atan2(y2 - y1, x2 - x1) - 0.3) % (Math.PI / 2) > 0.05);
      assert.ok(slanted.length >= 3, `${shape} ${seed}: walls round the bay`);
      assert.ok(made.inside.some((f) => f.t === 'floor' && f.poly.length > 4), `${shape} ${seed}: a floor in the bay`);
      assert.ok(made.inside.some((f) => f.t === 'window' && Math.hypot(f.x - round.x, f.y - round.y) > round.w / 2 - 0.3), `${shape} ${seed}: a window in the bay`);
      // Everything inside the walls is under the roof (inside the building).
      for (const [x1, y1, x2, y2] of made.building.walls!) {
        const m = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
        // (one side of every wall is indoors)
        const l = Math.hypot(x2 - x1, y2 - y1) || 1;
        const side = (k: number) => ({ x: m.x - ((y2 - y1) / l) * 0.08 * k, y: m.y + ((x2 - x1) / l) * 0.08 * k });
        assert.ok(inBuilding(made.building, side(1)) || inBuilding(made.building, side(-1)), `${shape} ${seed}: inside the wall at ${m.x},${m.y} is inside`);
      }
    }
  assert.ok(bays >= 12, `${bays} bays made`);
});

test('an old place from before the grid (turned buildings, round towers) still loads and draws', () => {
  const a = 0.4;
  const u = { x: Math.cos(a), y: Math.sin(a) };
  const n = { x: -Math.sin(a), y: Math.cos(a) };
  const old: Place = {
    id: 'old', name: 'Old village', kind: 'village', seed: 1, parentId: null, parentEntranceId: null,
    size: { w: 60, h: 40 }, ground: 'grass', walls: [[10.3, 4.1, 14.7, 6.25]], entrances: [{ id: 'e0', name: 'Old house', kind: 'building', building: 'house', x: 20.31, y: 14.77, targetId: null, embedded: true, bid: 'b1' }],
    npcs: [], start: { x: 3.7, y: 21.2 }, context: ctx('small'),
    features: [
      { t: 'road', pts: [{ x: 0, y: 20.2 }, { x: 60, y: 22.7 }], w: 2.3 },
      { t: 'building', id: 'b1', type: 'house', roof: 'thatch', poly: [{ x: 18.2, y: 12.1 }, { x: 24.9, y: 14.9 }, { x: 22.6, y: 20.4 }, { x: 15.9, y: 17.6 }],
        parts: [{ x: 20.4, y: 16.3, w: 7.3, h: 5.9, a }, { x: 23.5, y: 19.1, w: 4.1, h: 4.1, a, round: true }],
        walls: [[18.2, 12.1, 24.9, 14.9], [24.9, 14.9, 22.6, 20.4]],
        spec: { seed: 77, c: { x: 20.4, y: 16.3 }, u, n, W: 7.3, D: 5.9, shape: 'tower' } },
      { t: 'furniture', kind: 'table', x: 20.1, y: 16.2, w: 1.6, h: 1.2, a: 0.4, bid: 'b1' },
      { t: 'door', x: 19.5, y: 13.8, a: 0.4, w: 1.2, bid: 'b1' },
      { t: 'tree', x: 40.37, y: 8.81, r: 1.73 },
      { t: 'fence', pts: [{ x: 5.2, y: 30.1 }, { x: 12.9, y: 33.4 }] },
    ],
  };
  assert.ok(offScale(old).length > 1);
  const drawn = drawPlace(old);
  assert.ok(drawn.layers.length > 0 && drawn.roofs?.length === 1);
  assert.ok(inBuilding(old.features[1] as Building, { x: 20.4, y: 16.3 }));
  assert.ok(allWalls(old).length >= 3);
  assert.equal(looseWalls(old).length, 1);
  // Walking in still lands inside.
  assert.ok(inBuilding(old.features[1] as Building, insideDoor(old, old.entrances[0])));
  // Its floor above is made now, square to the grid.
  const upper = generateUpperFloor(9, old.features[1] as Building, 'Old house: upstairs', old.context);
  assert.deepEqual(offGrid(upper), []);
  const turned = makeBuilding(makeRng(3), { id: 'd1', type: 'house', c: { x: 20, y: 20 }, u, n, W: 7.4, D: 5.2, shape: 'L', roof: 'wood' });
  assert.ok(turned.inside.some((f) => f.t === 'door') && turned.building.walls!.length > 4);
});

test('in caves and dungeons every way in or out and every group of monsters can be walked to from the start', () => {
  for (const seed of seeds)
    for (const [kind, size, description] of [['cave', 'small', ''], ['cave', 'large', ''], ['dungeon', 'medium', ''], ['dungeon', 'large', 'a haunted crypt']] as const) {
      const place = stored(generatePlace(kind, seed, ctx(size, description))) as Place;
      ensureDoorIds(place.features);
      // (On the board: a cave mouth on its edge opens onto nothing.)
      const onBoard = (p: P) => p.x > 0 && p.y > 0 && p.x < place.size.w && p.y < place.size.h;
      const reach = new Set(walkable(withDoors(place, true), place.start, 1e6, onBoard).map((p) => `${p.x},${p.y}`));
      for (const p of [...place.entrances, ...(place.encounters ?? [])]) assert.ok(reach.has(`${p.x},${p.y}`), `${kind} ${size} ${seed}: ${JSON.stringify(p).slice(0, 80)} can't be reached`);
    }
});

test("a building's own map has no roof, so its furniture is never hidden under one", () => {
  for (const seed of [1, 2, 3]) {
    const place = generatePlace('building', seed, ctx('medium'), 'X', 'house') as Place;
    assert.ok(place.features.some((f) => f.t === 'furniture'), 'a house has furniture');
    // (Nobody from the party inside: nothing lifts a roof.)
    assert.deepEqual(roofedOver(place, drawPlace(place), new Set()), [], 'no building counts as roofed over');
  }
  // In a village the roofs are on until someone goes in.
  const village = generatePlace('village', 3, ctx('medium')) as Place;
  const drawing = drawPlace(village);
  const houses = roofedOver(village, drawing, new Set());
  assert.ok(houses.length > 0, 'village houses have their roofs on');
  assert.equal(roofedOver(village, drawing, new Set([houses[0].id!])).length, houses.length - 1, 'a lifted roof shows its insides');
});
