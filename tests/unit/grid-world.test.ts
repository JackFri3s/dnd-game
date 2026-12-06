// The generators lay everything out on the square grid (1 square = 5 ft, squares 1 × 1 with
// corners on whole numbers): buildings, rooms, walls, doors, windows, stairs, furniture,
// fields, fences and town walls on grid lines and whole squares, turned only in quarter
// turns; trees and towers covering whole squares; entrances, arrival spots and monsters
// on square centres. Old places (made before the grid) still load and draw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateFor, generatePlace, generateUpperFloor } from '../../shared/generate.ts';
import { generateRoadside } from '../../shared/travel.ts';
import { growLand } from '../../shared/land.ts';
import { makeBuilding } from '../../shared/buildings.ts';
import { makeRng } from '../../shared/random.ts';
import { allWalls, ensureDoorIds, inBuilding, insideDoor, looseWalls, type Feature, type Place } from '../../shared/places.ts';
import { drawPlace } from '../../client/src/map/art.ts';
import { stepBlocked } from '../../shared/grid.ts';

type Ctx = Place['context'];
const ctx = (size: Ctx['size'], description = ''): Ctx => ({ description, mood: '', size, level: 3 });
const EPS = 1e-6;
const whole = (v: number) => Math.abs(v - Math.round(v)) < EPS;
const half = (v: number) => Math.abs(v - Math.floor(v) - 0.5) < EPS;
const quarterTurn = (a: number) => whole(a / (Math.PI / 2));
const upright = (a: number) => whole(a / Math.PI); // 0 or 180 degrees: not turned sideways

/** The problems with a place's grid alignment (empty: all on the grid). */
function offGrid(place: Pick<Place, 'features' | 'walls' | 'entrances' | 'start' | 'encounters' | 'kind'> & Partial<Pick<Place, 'size'>>): string[] {
  const bad: string[] = [];
  const say = (what: string, f: unknown) => bad.length < 12 && bad.push(`${what}: ${JSON.stringify(f).slice(0, 160)}`);
  const onLines = (w: number[]) => w.every(whole) && (w[0] === w[2] || w[1] === w[3]);
  /** A box w × h at (x, y) turned by a quarter turn: its sides on grid lines. */
  const box = (x: number, y: number, w: number, h: number, a: number) => {
    if (!quarterTurn(a) || !whole(w) || !whole(h)) return false;
    const [bw, bh] = upright(a) ? [w, h] : [h, w];
    return whole(x - bw / 2) && whole(y - bh / 2);
  };
  const square = (p: { x: number; y: number }) => half(p.x) && half(p.y);
  const rectOnGrid = (poly: { x: number; y: number }[]) => poly.every((p) => whole(p.x) && whole(p.y)) && poly.every((p, i) => {
    const q = poly[(i + 1) % poly.length];
    return p.x === q.x || p.y === q.y;
  });
  for (const f of place.features as Feature[]) {
    switch (f.t) {
      case 'building':
        if (!rectOnGrid(f.poly)) say('building outline', f.poly);
        for (const p of f.parts ?? []) if (p.round || !box(p.x, p.y, p.w, p.h, p.a)) say('building part', p);
        for (const w of f.walls ?? []) if (!onLines(w)) say('building wall', w);
        break;
      case 'floor':
      case 'field':
        if (!rectOnGrid(f.poly)) say(f.t, f.poly);
        if (f.t === 'field' && f.a !== undefined && !quarterTurn(f.a)) say('field furrows', f.a);
        break;
      case 'door':
      case 'window': {
        // Across a doorway on a grid line, one square wide (doors: two for double doors).
        const along = upright(f.a);
        const ok = quarterTurn(f.a) && (f.w === 1 || (f.t === 'door' && f.w === 2)) && (along ? whole(f.y) && whole(f.x - f.w / 2) : whole(f.x) && whole(f.y - f.w / 2));
        if (!ok) say(f.t, f);
        break;
      }
      case 'stairs':
      case 'furniture':
      case 'rug':
      case 'stall':
        // Stairs: w across, h deep along a (turned a quarter turn: deep along x).
        if (f.t === 'stairs' ? !box(f.x, f.y, f.h, f.w, f.a) : !box(f.x, f.y, f.w, f.h, f.a)) say(f.t, f);
        break;
      case 'column':
        if (!(f.round ? whole(f.x) && whole(f.y) && f.r === 1 : square(f) && f.r <= 0.5)) say('column', f);
        break;
      case 'tree':
      case 'tower': {
        const d = f.r * 2;
        if (!whole(d) || !(d % 2 ? half(f.x) && half(f.y) : whole(f.x) && whole(f.y))) say(f.t, f);
        break;
      }
      case 'well':
        if (!square(f)) say('well', f);
        break;
      case 'fence':
        if (!f.pts.every((p) => whole(p.x) && whole(p.y)) || !f.pts.every((p, i) => i === 0 || p.x === f.pts[i - 1].x || p.y === f.pts[i - 1].y)) say('fence', f.pts);
        break;
      case 'road':
        if (!whole(f.w) || f.w < 1) say('road width', f.w);
        break;
      case 'rock': {
        // Inside the squares round a square centre.
        const xs = f.poly.map((p) => p.x);
        const ys = f.poly.map((p) => p.y);
        const c = { x: Math.floor((Math.min(...xs) + Math.max(...xs)) / 2) + 0.5, y: Math.floor((Math.min(...ys) + Math.max(...ys)) / 2) + 0.5 };
        const r = Math.max(...f.poly.map((p) => Math.hypot(p.x - c.x, p.y - c.y)));
        const d = Math.ceil(r * 2 - 0.05) | 1;
        if (f.poly.some((p) => Math.abs(p.x - c.x) > d / 2 + 0.3 || Math.abs(p.y - c.y) > d / 2 + 0.3)) say('rock', f.poly);
        break;
      }
    }
  }
  for (const e of place.entrances) if (!square(e)) say('entrance', e);
  if (!square(place.start)) say('start', place.start);
  if (place.size && !(whole(place.size.w) && whole(place.size.h))) say('board size', place.size);
  for (const e of place.encounters ?? []) if (!square(e)) say('monsters', e);
  if (place.kind === 'dungeon') for (const w of place.walls) if (!onLines(w)) say('wall', w);
  return bad;
}

const seeds = Array.from({ length: 12 }, (_, i) => i * 7919 + 3);

test('villages and towns of every size are on the grid', () => {
  for (const kind of ['village', 'town'] as const)
    for (const size of ['small', 'medium', 'large'] as const)
      for (const seed of seeds.slice(0, kind === 'town' ? 3 : 6)) {
        const place = generatePlace(kind, seed, ctx(size, seed % 2 ? 'a walled farming village on a river with a market' : ''));
        assert.deepEqual(offGrid(place), [], `${kind} ${size} ${seed}`);
      }
});

test('walking into a building in a village: from a square in front of the door to a square as far inside', () => {
  for (const seed of seeds.slice(0, 6)) {
    for (const v of [generatePlace('village', seed, ctx('medium')), generatePlace('town', seed, ctx('small'))]) {
      const buildings = v.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building');
      for (const e of v.entrances.filter((x) => x.kind === 'building')) {
        const b = buildings.find((f) => f.id === e.bid)!;
        const at = insideDoor(v, e);
        assert.ok(half(e.x) && half(e.y), `${e.name}: the way in is on a square centre`);
        assert.ok(!buildings.some((o) => inBuilding(o, e)), `${e.name}: the way in is outside every building`);
        assert.ok(half(at.x) && half(at.y) && inBuilding(b, at), `${e.name}: walking in lands on a square inside, ${JSON.stringify(at)}`);
        // The party standing round that square (a step away) is inside too.
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const p = { x: at.x + dx, y: at.y + dy };
          if (!stepBlocked(v, at, p)) assert.ok(inBuilding(b, p), `${e.name}: a step from where the party lands is still inside`);
        }
      }
    }
  }
});

test('every kind of building, alone and its floor above, is on the grid', () => {
  for (const type of ['house', 'inn', 'smithy', 'temple', 'shop', 'farm', 'hall', 'ruin', 'keep', 'mill', 'stable', 'tower'] as const)
    for (const seed of seeds) {
      const place = generatePlace('building', seed, ctx('medium'), 'X', type);
      assert.deepEqual(offGrid(place), [], `${type} ${seed}`);
      const up = place.entrances.find((e) => e.kind === 'up');
      if (up) assert.deepEqual(offGrid(generateFor(up, { ...place, id: 'p', parentId: null, parentEntranceId: null } as Place, seed, {})), [], `${type} ${seed} upstairs`);
    }
});

test('caves, dungeons, cellars and crypts are on the grid', () => {
  for (const size of ['small', 'medium', 'large'] as const)
    for (const seed of seeds) {
      assert.deepEqual(offGrid(generatePlace('cave', seed, ctx(size))), [], `cave ${size} ${seed}`);
      assert.deepEqual(offGrid(generatePlace('dungeon', seed, ctx(size))), [], `dungeon ${size} ${seed}`);
      assert.deepEqual(offGrid(generatePlace('dungeon', seed, ctx(size, 'a haunted crypt'))), [], `crypt ${size} ${seed}`);
    }
});

test('open land and a stretch of road are on the grid, also after the land grows', () => {
  for (const seed of seeds.slice(0, 3)) {
    const land = generatePlace('land', seed, ctx('medium')) as Place;
    growLand(land, [{ x: 1100 + 260, y: 1100 }, { x: 1100, y: 1100 + 260 }], 2);
    assert.deepEqual(offGrid(land), [], `land ${seed}`);
    assert.deepEqual(offGrid(generateRoadside(seed, 'Road', ctx('medium'), { monster: 'wolf', count: 3 })), [], `road ${seed}`);
  }
});

test('the same seed makes the same place (the preview is what the server makes)', () => {
  for (const kind of ['village', 'town', 'building', 'cave', 'dungeon', 'land'] as const) {
    const a = JSON.stringify(generatePlace(kind, 42, ctx('medium')));
    assert.equal(JSON.stringify(generatePlace(kind, 42, ctx('medium'))), a, kind);
  }
});

test('sizes feel right: a cottage, an inn common room, a 30 ft move across a room', () => {
  // Square feet of floor per room kind, over many inns and houses.
  const rooms = (type: 'inn' | 'house') =>
    seeds.flatMap((seed) => (generatePlace('building', seed, ctx('medium'), 'X', type).features as Feature[]).filter((f): f is Extract<Feature, { t: 'floor' }> => f.t === 'floor'));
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
    assert.ok(a >= 3, `no room narrower than 3 squares (${f.room})`);
  }
  const house = generatePlace('building', 5, ctx('medium'), 'X', 'house');
  const b = house.features.find((f) => f.t === 'building') as Extract<Feature, { t: 'building' }>;
  assert.ok(b.parts![0].w * b.parts![0].h <= 8 * 7, 'a house is a few squares across');
});

test('doors and stairs are never blocked by furniture', () => {
  for (const type of ['inn', 'house', 'hall', 'keep', 'shop', 'temple'] as const)
    for (const seed of seeds) {
      const place = generatePlace('building', seed, ctx('medium'), 'X', type);
      const solid = new Set<string>();
      for (const f of place.features) {
        if (f.t !== 'furniture' || f.kind === 'chair') continue;
        const [w, h] = upright(f.a) ? [f.w, f.h] : [f.h, f.w];
        for (let x = f.x - w / 2; x < f.x + w / 2; x++) for (let y = f.y - h / 2; y < f.y + h / 2; y++) solid.add(`${x},${y}`);
      }
      for (const d of place.features) {
        if (d.t !== 'door') continue;
        // The squares on both sides of each door square.
        const along = upright(d.a);
        for (let k = 0; k < d.w; k++) {
          const sq = along ? [[d.x - d.w / 2 + k, d.y - 1], [d.x - d.w / 2 + k, d.y]] : [[d.x - 1, d.y - d.w / 2 + k], [d.x, d.y - d.w / 2 + k]];
          for (const [x, y] of sq) assert.ok(!solid.has(`${x},${y}`), `${type} ${seed}: furniture in a doorway at ${x},${y}`);
        }
      }
    }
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
  // (The check above would catch it: it's off the grid.)
  assert.ok(offGrid(old).length > 3);
  const drawn = drawPlace(old);
  assert.ok(drawn.layers.length > 0 && drawn.roofs?.length === 1);
  assert.ok(inBuilding(old.features[1] as Extract<Feature, { t: 'building' }>, { x: 20.4, y: 16.3 }));
  assert.ok(allWalls(old).length >= 3);
  assert.equal(looseWalls(old).length, 1);
  // Its floor above is made now, on the grid, with the same number of pieces.
  const upper = generateUpperFloor(9, old.features[1] as Extract<Feature, { t: 'building' }>, 'Old house: upstairs', old.context);
  assert.deepEqual(offGrid(upper), []);
  // A building the DM draws turned keeps working (the editor decides how it's turned).
  const turned = makeBuilding(makeRng(3), { id: 'd1', type: 'house', c: { x: 20, y: 20 }, u, n, W: 7.4, D: 5.2, shape: 'L', roof: 'wood' });
  assert.ok(turned.inside.some((f) => f.t === 'door') && turned.building.walls!.length > 4);
});

/** The square centres that can be walked to from `from` (8 ways, walls and doors as they are). */
function walkable(place: Place, from: { x: number; y: number }, limit: number) {
  const seen = new Set([`${from.x},${from.y}`]);
  const todo = [from];
  const out: { x: number; y: number }[] = [];
  while (todo.length && seen.size < limit) {
    const a = todo.pop()!;
    out.push(a);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const b = { x: a.x + dx, y: a.y + dy };
      const k = `${b.x},${b.y}`;
      if (seen.has(k) || stepBlocked(place, a, b)) continue;
      seen.add(k);
      todo.push(b);
    }
  }
  return out;
}

test('with its doors closed a building has no way out; open, every door is walked through straight on', () => {
  let checked = 0;
  const doorsAll = (place: Place, open: boolean) =>
    ({ ...place, doors: Object.fromEntries(place.features.flatMap((f) => (f.t === 'door' && f.id ? [[f.id, { open }]] : []))) }) as Place;
  for (const seed of seeds.slice(0, 6)) {
    const places = [generatePlace('village', seed, ctx('medium')), generatePlace('town', seed, ctx('small'))];
    for (const type of ['house', 'inn', 'temple', 'keep', 'hall', 'tower', 'stable', 'mill'] as const) places.push(generatePlace('building', seed, ctx('medium'), 'X', type));
    for (const place of places) {
      ensureDoorIds(place.features); // as the server does
      const closed = doorsAll(place, false);
      const open = doorsAll(place, true);
      for (const b of place.features) {
        if (b.t !== 'building' || !b.walls?.length) continue;
        const xs = b.poly.map((p) => p.x);
        const ys = b.poly.map((p) => p.y);
        let inside: { x: number; y: number } | null = null;
        for (let y = Math.floor(Math.min(...ys)) + 0.5; y < Math.max(...ys) && !inside; y++)
          for (let x = Math.floor(Math.min(...xs)) + 0.5; x < Math.max(...xs) && !inside; x++) if (inBuilding(b, { x, y })) inside = { x, y };
        assert.ok(inside, `${place.kind} ${seed}: a square inside ${b.type}`);
        const reach = walkable(closed, inside, 4000);
        const out = reach.find((p) => !inBuilding(b, p));
        assert.ok(!out, `${place.kind} ${seed}: out of a closed ${b.type} at ${JSON.stringify(out)}`);
        checked++;
        for (const d of place.features) {
          if (d.t !== 'door' || d.bid !== b.id) continue;
          // Straight through: from the square on one side of it to the one on the other.
          const nx = -Math.sin(d.a);
          const ny = Math.cos(d.a);
          const off = d.w === 2 ? 0.5 : 0;
          const cx = d.x + Math.cos(d.a) * off;
          const cy = d.y + Math.sin(d.a) * off;
          const a = { x: Math.round((cx + nx * 0.5) * 2) / 2, y: Math.round((cy + ny * 0.5) * 2) / 2 };
          const c = { x: Math.round((cx - nx * 0.5) * 2) / 2, y: Math.round((cy - ny * 0.5) * 2) / 2 };
          assert.ok(half(a.x) && half(a.y) && half(c.x) && half(c.y), `${place.kind} ${seed}: door ${JSON.stringify(d)} centred on a square side`);
          assert.equal(stepBlocked(open, a, c), null, `${place.kind} ${seed}: through ${JSON.stringify(d)}`);
          assert.equal(stepBlocked(closed, a, c), 'door', `${place.kind} ${seed}: shut ${JSON.stringify(d)}`);
        }
      }
    }
  }
  assert.ok(checked >= 40, `checked ${checked} buildings`);
});

test('in caves and dungeons every way in or out and every group of monsters can be walked to from the start', () => {
  for (const seed of seeds)
    for (const [kind, size, description] of [['cave', 'small', ''], ['cave', 'large', ''], ['dungeon', 'medium', ''], ['dungeon', 'large', 'a haunted crypt']] as const) {
      const place = generatePlace(kind, seed, ctx(size, description));
      ensureDoorIds(place.features);
      const open = { ...place, doors: Object.fromEntries(place.features.flatMap((f) => (f.t === 'door' && f.id ? [[f.id, { open: true }]] : []))) } as Place;
      const reach = new Set(walkable(open, place.start, 1e6).map((p) => `${p.x},${p.y}`));
      for (const p of [...place.entrances, ...(place.encounters ?? [])]) assert.ok(reach.has(`${p.x},${p.y}`), `${kind} ${size} ${seed}: ${JSON.stringify(p).slice(0, 80)} can't be reached`);
    }
});
