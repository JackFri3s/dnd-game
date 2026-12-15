// Campaigns from the time of the endless open land still load (and import from a backup): the big
// map becomes an open land with edges, cut to what had been made, with its buildings, ways in,
// people and monsters where they were (moved with the map), the cave made from it still joined
// to it, and the stretches of road from finished trips forgotten. Pins, the regional map, what's
// known and where the party has been are kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { World } from '../../shared/protocol.ts';
import { CELL, REGION, exploredBit, fromB64 } from '../../shared/vision.ts';
import { containersOf } from '../../shared/treasure.ts';
import { parseExport, withDefaults } from '../../worker/room/world.ts';

const ctx = { description: '', mood: 'peaceful', size: 'medium', level: 2, biome: 'woodland' };

/** One explored cell, as the old land kept it. */
function exploredAt(x: number, y: number): Record<string, string> {
  const cx = Math.floor(x / CELL);
  const cy = Math.floor(y / CELL);
  const bits = new Uint8Array((REGION * REGION) / 8);
  const i = (cy % REGION) * REGION + (cx % REGION);
  bits[i >> 3] |= 1 << (i & 7);
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let s = '';
  for (let k = 0; k < bits.length; k += 3) {
    const n = (bits[k] << 16) | ((bits[k + 1] ?? 0) << 8) | (bits[k + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  return { [`${Math.floor(cx / REGION)},${Math.floor(cy / REGION)}`]: s };
}

/** An old campaign: the party in open land (chunks 20,20 to 21,21 made), a cave made from it, a leftover stretch of road. */
function oldWorld() {
  const land = {
    id: 'p1',
    name: 'Brindlemoor',
    kind: 'land',
    seed: 7,
    parentId: null,
    parentEntranceId: null,
    size: { w: 2000, h: 2000 },
    ground: 'grass',
    land: { chunks: ['20,20', '21,20', '20,21', '21,21'], roads: ['5.5r'], villages: ['5.5'] },
    features: [
      // A road from far away, through the made land and out the other side.
      { t: 'road', pts: [{ x: 700, y: 1030 }, { x: 1000, y: 1030 }, { x: 1150, y: 1040 }, { x: 1500, y: 1040 }], w: 3 },
      { t: 'tree', x: 1010, y: 1080, r: 2 },
      { t: 'tree', x: 300, y: 300, r: 2 }, // out where nothing was made: dropped
      { t: 'rock', poly: [{ x: 1060, y: 1060 }, { x: 1062, y: 1060 }, { x: 1061, y: 1062 }] },
      // A farmhouse with its door and a chest.
      { t: 'building', id: 'fh', type: 'farm', poly: [{ x: 1020, y: 1010 }, { x: 1030, y: 1010 }, { x: 1030, y: 1018 }, { x: 1020, y: 1018 }], parts: [{ x: 1025, y: 1014, w: 10, h: 8, a: 0 }], walls: [[1020, 1010, 1030, 1010]] },
      { t: 'door', x: 1025, y: 1018, a: 0, w: 1, id: 'd1', bid: 'fh' },
      { t: 'furniture', kind: 'chest', x: 1022.5, y: 1011.5, w: 1, h: 1, a: 0, bid: 'fh' },
    ],
    walls: [
      [1060, 1060, 1062, 1060],
      [1062, 1060, 1061, 1062],
      [1061, 1062, 1060, 1060],
      [400, 400, 402, 400], // a rock that was dropped
    ],
    entrances: [
      { id: 'fhe', name: 'Hob Farm', kind: 'building', building: 'farm', x: 1025.5, y: 1019.5, targetId: null, embedded: true, bid: 'fh' },
      { id: 'k20.20', name: 'Wolf den', kind: 'cave', x: 1070.5, y: 1070.5, targetId: 'p2' },
    ],
    npcs: [{ id: 'n1', name: 'Ada Hob', role: 'farmer', personality: '', look: '', secret: '', entranceId: 'fhe' }],
    start: { x: 1050.5, y: 1030.5 },
    context: ctx,
    encounters: [{ monster: 'wolf', count: 3, x: 1072.5, y: 1074.5 }],
    traps: [{ id: 't1', kind: 'pit', x: 1040.5, y: 1050.5, r: 0.5 }],
    loot: { 'chest@1022.5,1011.5': { coins: { gp: 5 }, items: [] } },
    explored: exploredAt(1050.5, 1030.5),
    doors: { d1: { open: true } },
  };
  const cave = {
    id: 'p2',
    name: 'Wolf den',
    kind: 'cave',
    seed: 9,
    parentId: 'p1',
    parentEntranceId: 'k20.20',
    size: { w: 40, h: 30 },
    ground: 'rock',
    features: [],
    walls: [],
    entrances: [{ id: 'out', name: 'Way out', kind: 'exit', x: 2.5, y: 2.5, targetId: 'p1' }],
    npcs: [],
    start: { x: 2.5, y: 2.5 },
    context: ctx,
  };
  // A stretch of road from a finished trip (made then with no chunks), and one more place.
  const road = { ...cave, id: 'p3', name: 'On the road to Hollow', kind: 'land', seed: 3, parentId: null, parentEntranceId: null, ground: 'grass', size: { w: 72, h: 44 }, entrances: [], roadside: true };
  const village = { ...cave, id: 'p4', name: 'Hollow', kind: 'village', parentId: null, parentEntranceId: null, ground: 'grass', entrances: [] };
  return {
    board: { w: 2000, h: 2000 },
    view: { x: 1050, y: 1035 },
    highlight: null,
    nextTokenId: 3,
    tokens: {
      t1: { id: 't1', x: 1050.5, y: 1030.5, name: 'Ana', label: 'A', color: '#f00', kind: 'player', ownerId: null, speedFt: 30 },
      t2: { id: 't2', x: 1072.5, y: 1074.5, name: 'Wolf', label: 'W', color: '#888', kind: 'monster', ownerId: null, speedFt: 40 },
    },
    characters: {},
    areas: [],
    homebrew: {},
    combat: null,
    places: { p1: land, p2: cave, p3: road, p4: village },
    placeId: 'p1',
    pins: { p1: { x: 60, y: 40 }, p3: { x: 70, y: 40 }, p4: { x: 80, y: 30 } },
    region: 12345,
    visited: ['p1', 'p3', 'p4'],
    known: { p1: true, p3: true, p4: true },
    trip: null,
  } as unknown as World;
}

function checkConverted(w: World) {
  const p = w.places.p1;
  assert.equal(p.kind, 'wild');
  assert.equal((p as { land?: unknown }).land, undefined, 'no chunks any more');
  // Cut to the chunks made (1000–1100 both ways), moved to start at 0, 0.
  assert.deepEqual(p.size, { w: 100, h: 100 });
  assert.deepEqual(w.board, { w: 100, h: 100 });
  const road = p.features.find((f) => f.t === 'road');
  assert.ok(road && road.t === 'road');
  assert.deepEqual(road.pts[0], { x: 0, y: 30 }, 'the road is cut at the edge');
  assert.ok(road.pts.every((q) => q.x >= 0 && q.x <= 100), 'and on the map');
  assert.equal(p.features.filter((f) => f.t === 'tree').length, 1, 'what lay outside is gone');
  const house = p.features.find((f) => f.t === 'building');
  assert.ok(house && house.t === 'building');
  assert.deepEqual(house.poly[0], { x: 20, y: 10 });
  assert.deepEqual(house.walls?.[0], [20, 10, 30, 10]);
  assert.deepEqual(p.walls.length, 3, 'walls of what is kept, moved');
  assert.deepEqual(p.walls[0], [60, 60, 62, 60]);
  // Ways in, people, monsters, traps, the start, the doors and the chest's contents, moved along.
  assert.deepEqual(p.entrances.map((e) => [e.id, e.x, e.y, e.targetId]), [['fhe', 25.5, 19.5, null], ['k20.20', 70.5, 70.5, 'p2']]);
  assert.equal(p.npcs[0].entranceId, 'fhe');
  assert.deepEqual(p.encounters, [{ monster: 'wolf', count: 3, x: 72.5, y: 74.5 }]);
  assert.deepEqual([p.traps?.[0].x, p.traps?.[0].y], [40.5, 50.5]);
  assert.deepEqual(p.start, { x: 50.5, y: 30.5 });
  assert.deepEqual(p.doors, { d1: { open: true } });
  const chest = containersOf(p)[0];
  assert.ok(p.loot?.[chest.key], 'the chest keeps what is in it');
  // What the party had explored is where it was.
  const [key, b64] = Object.entries(p.explored ?? {})[0];
  const [rx, ry] = key.split(',').map(Number);
  const bits = fromB64(b64);
  const cx = Math.floor(50.5 / CELL) - rx * REGION;
  const cy = Math.floor(30.5 / CELL) - ry * REGION;
  assert.ok(exploredBit(bits, cy * REGION + cx), 'explored ground moved with the map');
  // The party and the monster moved with the map.
  assert.deepEqual([w.tokens.t1.x, w.tokens.t1.y], [50.5, 30.5]);
  assert.deepEqual([w.tokens.t2.x, w.tokens.t2.y], [72.5, 74.5]);
  assert.deepEqual(w.view, { x: 50, y: 35 });
  // The cave is still joined to it; the leftover road is gone; the rest is kept.
  assert.equal(w.places.p2.parentId, 'p1');
  assert.equal(w.places.p2.parentEntranceId, 'k20.20');
  assert.equal(w.places.p3, undefined);
  assert.deepEqual(w.pins, { p1: { x: 60, y: 40 }, p4: { x: 80, y: 30 } });
  assert.deepEqual(w.visited, ['p1', 'p4']);
  assert.deepEqual(w.known, { p1: true, p4: true });
  assert.equal(w.region, 12345);
}

test('an old open world converts on load', () => {
  const room = withDefaults({ ...(oldWorld() as object), code: 'ABCD', tableId: 't', members: {}, createdAt: 0 } as never);
  checkConverted(room as unknown as World);
  // Converting again changes nothing.
  const again = JSON.stringify(room);
  assert.equal(JSON.stringify(withDefaults(JSON.parse(again))), JSON.stringify(withDefaults(room)));
});

test('an old open world converts when its backup is imported, save points too', () => {
  const data = parseExport({ format: 'dnd-campaign', version: 1, name: 'Old', exportedAt: 0, world: oldWorld(), snapshots: [{ info: { id: 's1', name: 'Before', at: 0, auto: false }, world: oldWorld() }] });
  checkConverted(data.world);
  checkConverted(data.snapshots[0].world as World);
});

test('a trip stopped on the road keeps its stretch of road (the party is on it)', () => {
  const w = oldWorld();
  w.placeId = 'p3';
  w.trip = { to: 'p4', from: 'p1', pace: 'normal', ground: 'road', seed: 1, encounters: true, after: 0 };
  const room = withDefaults({ ...(w as object), code: 'ABCD', tableId: 't', members: {}, createdAt: 0 } as never) as unknown as World;
  assert.equal(room.places.p3.kind, 'wild');
  assert.equal(room.places.p3.roadside, true);
  // (the old land, not the party's place, converts too; nobody on it moves)
  assert.equal(room.places.p1.kind, 'wild');
  assert.deepEqual([room.tokens.t1.x, room.tokens.t1.y], [1050.5, 1030.5]);
});
