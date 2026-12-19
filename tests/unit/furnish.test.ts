// Rooms furnished by purpose (shared/furnish.ts): each room has its anchor and the things that
// go with it close by, storerooms are full along their walls, every doorway can still be
// reached, things outside stand clear of the door, and it all comes from the seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { allWalls, inBuilding, type Feature, type Place } from '../../shared/places.ts';

const ctx = { level: 3, size: 'medium', description: '', mood: '' } as Place['context'];
type Furniture = Extract<Feature, { t: 'furniture' }>;
type Floor = Extract<Feature, { t: 'floor' }>;
const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7919 + 3);

const box = (fl: Floor) => {
  const xs = fl.poly.map((p) => p.x);
  const ys = fl.poly.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};
const inRoom = (fl: Floor, f: { x: number; y: number }) => {
  const b = box(fl);
  return f.x > b.x0 && f.x < b.x1 && f.y > b.y0 && f.y < b.y1;
};
const things = (p: { features: Feature[] }) => p.features.filter((f): f is Furniture => f.t === 'furniture');
// (a room's own floor, its corners on whole or half squares; not the piece of a bay it opens onto)
const onSquares = (v: number) => Math.abs(v * 2 - Math.round(v * 2)) < 0.01;
const rooms = (p: { features: Feature[] }, name: string) => p.features.filter((f): f is Floor => f.t === 'floor' && f.room === name && f.poly.every((q) => onSquares(q.x) && onSquares(q.y)));
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

test('a forge has its bellows, anvil and quench tub close by', () => {
  let forges = 0;
  let full = 0;
  for (const seed of SEEDS) {
    const p = generatePlace('building', seed, ctx, 'x', 'smithy');
    for (const r of rooms(p, 'forge')) {
      const inside = things(p).filter((f) => inRoom(r, f));
      const forge = inside.find((f) => f.kind === 'forge');
      if (!forge) continue;
      forges++;
      const near = (kind: string, d: number) => inside.some((f) => f.kind === kind && dist(f, forge) <= d);
      if (near('anvil', 3.5) && near('bellows', 3) && inside.some((f) => f.kind === 'quench')) full++;
    }
  }
  assert.ok(forges >= SEEDS.length * 0.9, `${forges} forges`);
  assert.ok(full >= forges * 0.8, `${full} of ${forges} forges have their helpers`);
});

test('a common room has a bar with stools, a hearth and tables; a kitchen its oven; bedrooms their beds', () => {
  let bars = 0;
  let commons = 0;
  for (const seed of SEEDS) {
    const p = generatePlace('building', seed, ctx, 'x', 'inn');
    for (const r of rooms(p, 'common room')) {
      commons++;
      const inside = things(p).filter((f) => inRoom(r, f));
      const bar = inside.find((f) => f.kind === 'bar');
      if (bar && inside.some((f) => f.kind === 'stool' && dist(f, bar) < 2.5)) bars++;
      assert.ok(inside.filter((f) => f.kind === 'table' || f.kind === 'long table').length >= 1, `${seed}: tables`);
    }
    for (const r of rooms(p, 'kitchen')) assert.ok(things(p).some((f) => inRoom(r, f) && (f.kind === 'oven' || f.kind === 'hearth')), `${seed}: kitchen fire`);
  }
  assert.ok(bars >= commons * 0.9, `${bars} of ${commons} common rooms have a bar with stools`);
  for (const seed of SEEDS.slice(0, 15)) {
    const p = generatePlace('building', seed, ctx, 'x', 'house');
    for (const r of rooms(p, 'bedroom')) assert.ok(things(p).some((f) => inRoom(r, f) && f.kind === 'bed'), `${seed}: a bed`);
  }
});

test('storerooms are full along their walls', () => {
  let stores = 0;
  let heaped = 0;
  let pieces = 0;
  let area = 0;
  for (const seed of SEEDS) {
    for (const type of ['inn', 'shop'] as const) {
      const p = generatePlace('building', seed, ctx, 'x', type);
      for (const r of rooms(p, 'storeroom')) {
        stores++;
        const b = box(r);
        area += (b.x1 - b.x0) * (b.y1 - b.y0);
        const inside = things(p).filter((f) => inRoom(r, f));
        pieces += inside.reduce((s, f) => s + Math.round(f.w * f.h), 0);
        if (inside.length >= 3) heaped++;
      }
    }
  }
  assert.ok(stores > 20, `${stores} storerooms`);
  assert.ok(heaped >= stores * 0.8, `${heaped} of ${stores} have three things or more`);
  // (squares taken: a busy store, as the references, not a bare one)
  assert.ok(pieces / area > 0.3, `${((pieces / area) * 100).toFixed(0)}% of the floor used`);
});

/** Squares a creature can stand on in a building map (furniture other than seats blocks). */
function reachable(p: ReturnType<typeof generatePlace>, from: { x: number; y: number }) {
  const walls = allWalls(p as Place);
  const solid = new Set<string>();
  for (const f of things(p)) {
    if (f.kind === 'chair' || f.kind === 'stool' || f.kind === 'armchair' || f.kind === 'bench' || f.kind === 'partition') continue;
    const c = Math.abs(Math.cos(f.a)) > 0.5;
    const w = c ? f.w : f.h;
    const h = c ? f.h : f.w;
    for (let y = Math.floor(f.y - h / 2 + 0.2); y < f.y + h / 2 - 0.2; y++) for (let x = Math.floor(f.x - w / 2 + 0.2); x < f.x + w / 2 - 0.2; x++) solid.add(`${x},${y}`);
  }
  // A step between two squares is blocked by a wall crossing the line between their middles.
  const crosses = (ax: number, ay: number, bx: number, by: number) =>
    walls.some(([x1, y1, x2, y2]) => {
      const d = (x2 - x1) * (by - ay) - (y2 - y1) * (bx - ax);
      if (Math.abs(d) < 1e-9) return false;
      const t = ((ax - x1) * (by - ay) - (ay - y1) * (bx - ax)) / d;
      const u = ((ax - x1) * (y2 - y1) - (ay - y1) * (x2 - x1)) / d;
      return t >= 0 && t <= 1 && u >= 0 && u <= 1;
    });
  const seen = new Set([`${Math.floor(from.x)},${Math.floor(from.y)}`]);
  const todo = [[Math.floor(from.x), Math.floor(from.y)]];
  while (todo.length) {
    const [x, y] = todo.pop()!;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      const k = `${nx},${ny}`;
      if (seen.has(k) || solid.has(k) || nx < 0 || ny < 0 || nx >= p.size.w || ny >= p.size.h || crosses(x + 0.5, y + 0.5, nx + 0.5, ny + 0.5)) continue;
      seen.add(k);
      todo.push([nx, ny]);
    }
  }
  return seen;
}

test('every doorway and the stairs can be reached from the way in', () => {
  for (const seed of SEEDS.slice(0, 20)) {
    for (const type of ['inn', 'smithy', 'shop', 'house'] as const) {
      const p = generatePlace('building', seed, ctx, 'x', type);
      const seen = reachable(p, p.start!);
      for (const d of p.features) {
        if (d.t !== 'door') continue;
        const side = Math.abs(Math.cos(d.a)) > 0.5 ? [[0, -0.5], [0, 0.5]] : [[-0.5, 0], [0.5, 0]];
        assert.ok(side.some(([dx, dy]) => seen.has(`${Math.floor(d.x + dx)},${Math.floor(d.y + dy)}`)), `${type} ${seed}: door at ${d.x},${d.y}`);
      }
      for (const e of p.entrances) if (e.kind !== 'exit') assert.ok(seen.has(`${Math.floor(e.x)},${Math.floor(e.y)}`), `${type} ${seed}: ${e.name}`);
    }
  }
});

test('nothing stands in a doorway, nor anything tall in front of a window', () => {
  // (the squares either side of each door and window; tall things: shelves, cupboards, ovens, heaps)
  const TALL = new Set(['shelf', 'cupboard', 'wine rack', 'rack', 'tool rack', 'stores', 'heap', 'oven', 'forge', 'hearth', 'bellows']);
  const covers = (f: Furniture, x: number, y: number) => {
    const u = (x - f.x) * Math.cos(f.a) + (y - f.y) * Math.sin(f.a);
    const v = -(x - f.x) * Math.sin(f.a) + (y - f.y) * Math.cos(f.a);
    return Math.abs(u) < f.w / 2 - 0.05 && Math.abs(v) < f.h / 2 - 0.05;
  };
  const bad: string[] = [];
  for (const type of ['inn', 'house', 'smithy', 'shop', 'temple', 'hall'] as const)
    for (const size of ['small', 'medium', 'large'] as const)
      for (const seed of SEEDS.slice(0, 12)) {
        const p = generatePlace('building', seed, { ...ctx, size }, 'x', type);
        const furniture = things(p).filter((f) => f.kind !== 'partition' && f.kind !== 'townsfolk');
        for (const o of p.features) {
          if (o.t !== 'door' && o.t !== 'window') continue;
          const n = { x: -Math.sin(o.a) * 0.5, y: Math.cos(o.a) * 0.5 };
          for (let t = -(o.w - 1) / 2; t <= (o.w - 1) / 2 + 1e-9; t++)
            for (const side of [-1, 1]) {
              const x = o.x + Math.cos(o.a) * t + n.x * side;
              const y = o.y + Math.sin(o.a) * t + n.y * side;
              const hit = furniture.find((f) => covers(f, x, y) && (o.t === 'door' || TALL.has(f.kind)));
              if (hit && bad.length < 8) bad.push(`${type} ${size} ${seed}: ${hit.kind} in front of a ${o.t}`);
            }
        }
      }
  assert.deepEqual(bad, []);
});

test('things outside stand against the walls, clear of the door', () => {
  let outside = 0;
  for (const seed of SEEDS.slice(0, 20)) {
    for (const type of ['inn', 'smithy', 'house'] as const) {
      const p = generatePlace('building', seed, ctx, 'x', type);
      const b = p.features.find((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building')!;
      const door = p.entrances.find((e) => e.kind === 'exit')!;
      for (const f of things(p)) {
        if (f.bid) continue;
        outside++;
        assert.ok(!inBuilding(b, f), `${type} ${seed}: ${f.kind} outside is inside`);
        assert.ok(dist(f, door) > 1.4, `${type} ${seed}: ${f.kind} in front of the door`);
      }
    }
  }
  assert.ok(outside > 100, `${outside} things outside`);
});

test('furniture comes from the seed: the same every time', () => {
  for (const type of ['inn', 'smithy'] as const) {
    const a = JSON.stringify(generatePlace('building', 42, ctx, 'x', type));
    assert.equal(JSON.stringify(generatePlace('building', 42, ctx, 'x', type)), a);
  }
  const v = JSON.stringify(generatePlace('village', 5, ctx));
  assert.equal(JSON.stringify(generatePlace('village', 5, ctx)), v);
});

test('a large town stays small enough to send', () => {
  const p = generatePlace('town', 3, { ...ctx, size: 'large' });
  const bytes = JSON.stringify(p).length;
  assert.ok(bytes < 700_000, `${bytes} bytes`);
});
