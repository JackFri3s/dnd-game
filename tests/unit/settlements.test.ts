// Villages, towns and farmland feel lived in and make sense: houses face the street with yards
// behind them, the inn is on the main road, the temple on the square, the smithy where the road
// comes in; things stand about where people would leave them (never on a road, a doorway, a
// building or each other); fields are of uneven size, follow the roads and have tracks between
// them. Every building can be walked to; the same seed makes the same place; a big town stays
// small enough to send and quick to make.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { ensureDoorIds, inBuilding, publicPlace, ROOF_LOOKS, type Feature, type Place } from '../../shared/places.ts';
import { propReasons } from '../../shared/stands.ts';
import { stepBlocked } from '../../shared/grid.ts';
import { distToPolyline, partOutline, pointInPoly, rect, walker } from '../../shared/shapes.ts';
import { area, fieldsAlong, pickCrop, polysOverlap, type Farmland } from '../../shared/settle.ts';
import { makeRng } from '../../shared/random.ts';
import { coverageOf, openGrassIn } from '../../shared/coverage.ts';

type Ctx = Place['context'];
type P = { x: number; y: number };
type Building = Extract<Feature, { t: 'building' }>;
type Furniture = Extract<Feature, { t: 'furniture' }>;
const ctx = (size: Ctx['size'], description = '', biome?: Ctx['biome']): Ctx => ({ description, mood: '', size, level: 3, ...(biome ? { biome } : {}) });
// (as saved: numbers to hundredths, angles to thousandths)
const stored = <T>(place: T): T => JSON.parse(JSON.stringify(place, (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? (k === 'a' ? Math.round(v * 1000) / 1000 : Math.round(v * 100) / 100) : v)));
const seeds = [3, 7922, 15841, 23760];
const of = <T extends Feature['t']>(p: Pick<Place, 'features'>, t: T) => p.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
// (each piece's real outline: a cut corner is outside)
const partsOf = (b: Building) => (b.parts?.length ? b.parts.map((q) => partOutline(q)) : [b.poly]);
/** With a wall round it there is less room for yards and houses, and open ground along it to get to the walk. */
const walled = (p: Place) => of(p, 'rampart').length > 0;
/** Furniture standing outdoors (not inside any building). */
const outdoors = (p: Place) => {
  const buildings = of(p, 'building');
  return of(p, 'furniture').filter((f) => !buildings.some((b) => inBuilding(b, f)));
};

const places = (() => {
  const out: { name: string; place: Place }[] = [];
  for (const seed of seeds) {
    out.push({ name: `village medium ${seed}`, place: stored(generatePlace('village', seed, ctx('medium'))) as Place });
    out.push({ name: `village large ${seed}`, place: stored(generatePlace('village', seed, ctx('large', 'a farming village with a market'))) as Place });
    out.push({ name: `town medium ${seed}`, place: stored(generatePlace('town', seed, ctx('medium'))) as Place });
  }
  return out;
})();

test('the same seed makes the same village, town and farmland (the preview is what the server makes)', () => {
  for (const [kind, size, description] of [['village', 'large', 'farms'], ['town', 'large', 'a river town'], ['wild', 'large', 'a farm by a crossroads']] as const) {
    const a = JSON.stringify(generatePlace(kind, 4242, ctx(size, description, 'grassland')));
    const b = JSON.stringify(generatePlace(kind, 4242, ctx(size, description, 'grassland')));
    assert.equal(a, b, `${kind} ${size}`);
  }
});

test('nothing stands on anything else: buildings apart; things outdoors off buildings, roads, doorways and each other', () => {
  for (const { name, place } of places) {
    const buildings = of(place, 'building');
    const parts = buildings.map(partsOf);
    // Buildings never overlap.
    for (let i = 0; i < parts.length; i++)
      for (let j = i + 1; j < parts.length; j++)
        assert.ok(!parts[i].some((a) => parts[j].some((b) => polysOverlap(a, b, -0.05))), `${name}: ${buildings[i].id} and ${buildings[j].id} overlap`);
    const things = outdoors(place);
    assert.ok(things.length > 10, `${name}: only ${things.length} things outdoors`);
    const box = (f: Furniture) => rect(f.x, f.y, f.w * 0.85, f.h * 0.85, f.a);
    const roads = of(place, 'road').filter((r) => r.w >= 2);
    const ways = place.entrances.filter((e) => e.kind === 'building');
    for (const [i, f] of things.entries()) {
      const r = box(f);
      assert.ok(!parts.some((ps) => ps.some((q) => polysOverlap(q, r, -0.05))), `${name}: a ${f.kind} at ${f.x},${f.y} stands in a building`);
      // (on the square they may stand on the ways across it, but never in a road elsewhere)
      if (f.bid !== 'sq') assert.ok(!roads.some((rd) => distToPolyline(f, rd.pts) < rd.w / 2 - 0.1), `${name}: a ${f.kind} at ${f.x},${f.y} stands in a road`);
      assert.ok(!ways.some((e) => Math.hypot(e.x - f.x, e.y - f.y) < 1.2), `${name}: a ${f.kind} at ${f.x},${f.y} blocks a doorway`);
      // (small things in a heap may lean on each other: only their middles must stay apart)
      const small = (x: Furniture) => x.w === 1 && x.h === 1;
      const middle = (x: Furniture) => rect(x.x, x.y, 0.55, 0.55, x.a);
      for (const g of things.slice(i + 1)) assert.ok(small(f) && small(g) ? !polysOverlap(middle(f), middle(g), -0.05) : !polysOverlap(r, box(g), -0.05), `${name}: a ${f.kind} and a ${g.kind} at ${f.x},${f.y} overlap`);
    }
  }
});

test('every building can be walked to from where the party arrives', () => {
  for (const { name, place } of places) {
    ensureDoorIds(place.features);
    const open = { ...place, doors: Object.fromEntries(place.features.flatMap((f) => (f.t === 'door' && f.id ? [[f.id, { open: true }]] : []))) } as Place;
    const seen = new Set([`${place.start.x},${place.start.y}`]);
    const todo: P[] = [place.start];
    while (todo.length) {
      const a = todo.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const b = { x: a.x + dx, y: a.y + dy };
        const k = `${b.x},${b.y}`;
        if (seen.has(k) || b.x < 0 || b.y < 0 || b.x > place.size.w || b.y > place.size.h || stepBlocked(open, a, b)) continue;
        seen.add(k);
        todo.push(b);
      }
    }
    for (const e of place.entrances.filter((x) => x.kind === 'building')) assert.ok(seen.has(`${e.x},${e.y}`), `${name}: can't walk to ${e.name}`);
  }
});

test('the inn is on the main road near the middle, the temple and the hall face the square, the smithy is where travellers come in', () => {
  let inns = 0;
  let onMain = 0;
  let squareFronts = 0;
  let squareBuildings = 0;
  let smithies = 0;
  let smithiesOut = 0;
  for (const { place } of places) {
    const roads = of(place, 'road');
    // (the main road: in pieces in a village, ending where it meets the square)
    const ways = roads.filter((r) => r.w === roads[0].w && !r.path);
    const toMain = (p: { x: number; y: number }) => Math.min(...ways.map((r) => distToPolyline(p, r.pts)));
    const square = of(place, 'square')[0].poly;
    const mid = square.reduce((m, q) => ({ x: m.x + q.x / square.length, y: m.y + q.y / square.length }), { x: 0, y: 0 });
    const loop = [...square, square[0]];
    for (const e of place.entrances.filter((x) => x.kind === 'building')) {
      if (e.building === 'inn' && !/^(East|West|North|South|Old|New) /.test(e.name)) {
        inns++;
        if (toMain(e) < 4 || distToPolyline(e, [...square, square[0]]) < 3) onMain++;
      }
      if (e.building === 'smithy') {
        smithies++;
        // (out from the middle, where carts and horses come in: on the main road or by a gate)
        const gates = of(place, 'rampart').flatMap((f) => f.gates);
        if ((toMain(e) < 5 || gates.some((g) => Math.hypot(e.x - g.x, e.y - g.y) < 18)) && Math.hypot(e.x - mid.x, e.y - mid.y) > 10) smithiesOut++;
      }
      if (e.building === 'temple' || e.building === 'hall') {
        squareBuildings++;
        if (distToPolyline(e, loop) < 4 || Math.hypot(e.x - mid.x, e.y - mid.y) < 30) squareFronts++;
      }
    }
  }
  assert.ok(inns >= places.length * 0.8 && smithies >= places.length * 0.5 && squareBuildings >= places.length * 0.5, `${inns} inns, ${smithies} smithies, ${squareBuildings} temples and halls`);
  assert.ok(smithiesOut >= smithies * 0.7, `${smithiesOut} of ${smithies} smithies on the road in`);
  assert.ok(onMain >= inns * 0.8, `${onMain} of ${inns} inns on the main road`);
  assert.ok(squareFronts >= squareBuildings * 0.8, `${squareFronts} of ${squareBuildings} temples and halls by the square`);
});

test('houses face the street with fenced yards behind them, and things stand about outside', () => {
  for (const { name, place } of places) {
    // (sheds and outbuildings stand in someone's yard: they have none of their own)
    const outbuilding = (b: Building) => b.type === 'stable' && area(b.poly) <= 16.5;
    const buildings = of(place, 'building').filter((b) => !b.ruined && b.type !== 'temple' && b.type !== 'keep' && b.type !== 'tower' && b.type !== 'mill' && !outbuilding(b));
    const fenced = new Set(of(place, 'fence').map((f) => f.bid));
    const withYard = buildings.filter((b) => fenced.has(b.id));
    assert.ok(withYard.length >= buildings.length * (walled(place) ? 0.3 : 0.4), `${name}: only ${withYard.length} of ${buildings.length} buildings have a yard`);
    // Their ways in are by a road or the square (paths lead there).
    const ways = [...of(place, 'road').map((r) => r.pts), ...of(place, 'square').map((s) => [...s.poly, s.poly[0]])];
    // (a farm's barn opens onto its farmyard)
    const doors = place.entrances.filter((e) => e.kind === 'building' && !e.name.endsWith(' Barn'));
    const near = doors.filter((e) => ways.some((pts) => distToPolyline(e, pts) < 7));
    assert.ok(near.length >= doors.length * 0.85, `${name}: ${near.length} of ${doors.length} doors by a road`);
    const kinds = new Set(outdoors(place).map((f) => f.kind));
    for (const k of ['bench', 'firewood']) assert.ok(kinds.has(k), `${name}: no ${k} outdoors`);
  }
  // A market square has stalls, carts and goods; every town has one.
  let troughs = 0;
  for (const { name, place } of places.filter((p) => p.name.startsWith('town'))) {
    const onSquare = outdoors(place).filter((f) => f.bid === 'sq');
    assert.ok(onSquare.filter((f) => f.kind === 'market stall' || f.kind === 'small stall').length >= 6, `${name}: a market with stalls`);
    if (onSquare.some((f) => f.kind === 'trough')) troughs++;
  }
  assert.ok(troughs >= 2, `${troughs} town squares with a trough by the well`);
});

test('fields are a patchwork divided over time: strips and wedges of uneven size from the roads and the stream, sharing their edges, few square corners, tracks between them', () => {
  const sizes: number[] = [];
  let corners = 0;
  let square = 0;
  let many = 0;
  let wedges = 0;
  let strips = 0;
  let tracks = 0;
  let perim = 0;
  let shared = 0;
  const angles = new Set<number>();
  for (const seed of seeds) {
    const p = generatePlace('village', seed, ctx('large', 'a farming village'));
    const fields = of(p, 'field').filter((f) => area(f.poly) >= 30);
    for (const [fi, f] of fields.entries()) {
      sizes.push(area(f.poly));
      // Its corners (where the edge turns more than 30 degrees): seldom square.
      const n = f.poly.length;
      const inner: number[] = [];
      for (let i = 0; i < n; i++) {
        const [q0, q1, q2] = [f.poly[(i + n - 1) % n], f.poly[i], f.poly[(i + 1) % n]];
        const turn = Math.abs(Math.atan2((q1.x - q0.x) * (q2.y - q1.y) - (q1.y - q0.y) * (q2.x - q1.x), (q1.x - q0.x) * (q2.x - q1.x) + (q1.y - q0.y) * (q2.y - q1.y)));
        if (turn > 0.52) inner.push(180 - (turn * 180) / Math.PI);
      }
      corners += inner.length;
      square += inner.filter((x) => Math.abs(x - 90) < 10).length;
      if (inner.length >= 5) many++;
      if (inner.some((x) => x < 62)) wedges++;
      // Long strips, lying every which way (as their road or stream runs).
      const a = f.a ?? 0;
      const xs = f.poly.map((q) => q.x * Math.cos(a) + q.y * Math.sin(a));
      const ys = f.poly.map((q) => -q.x * Math.sin(a) + q.y * Math.cos(a));
      const [along, across] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
      if (Math.max(along, across) > Math.min(along, across) * 2.5) strips++;
      angles.add(Math.round(((a + Math.PI) % (Math.PI / 2)) * 10));
      // Neighbours share their edges (a verge apart).
      for (let i = 0; i < n; i++) {
        const [q0, q1] = [f.poly[i], f.poly[(i + 1) % n]];
        const L = Math.hypot(q1.x - q0.x, q1.y - q0.y);
        for (let t = 0; t < L; t += 0.5) {
          const q = { x: q0.x + ((q1.x - q0.x) * t) / L, y: q0.y + ((q1.y - q0.y) * t) / L };
          perim++;
          if (fields.some((g, gi) => gi !== fi && distToPolyline(q, [...g.poly, g.poly[0]]) < 1.5)) shared++;
        }
      }
    }
    // (fields never overlap)
    for (let i = 0; i < fields.length; i++) for (let j = i + 1; j < fields.length; j++) assert.ok(!fields[i].poly.some((q) => pointInPoly(q, fields[j].poly) && distToPolyline(q, [...fields[j].poly, fields[j].poly[0]]) > 0.3), `${seed}: fields overlap`);
    tracks += of(p, 'road').filter((r) => r.path && r.w > 1).length;
  }
  const mean = sizes.reduce((a, b) => a + b, 0) / sizes.length;
  const spread = Math.sqrt(sizes.reduce((a, b) => a + (b - mean) ** 2, 0) / sizes.length) / mean;
  assert.ok(sizes.length > 20, `${sizes.length} fields`);
  assert.ok(spread > 0.25, `field sizes vary (spread ${spread.toFixed(2)})`);
  assert.ok(square < corners * 0.6, `${square} of ${corners} field corners are square`);
  assert.ok(many > sizes.length * 0.2 && wedges > 0, `${many} fields with five sides or more, ${wedges} wedges, of ${sizes.length}`);
  assert.ok(shared > perim * 0.15, `${((shared / perim) * 100).toFixed(0)}% of the fields' edges shared with a neighbour`);
  assert.ok(strips > sizes.length * 0.1, `${strips} of ${sizes.length} fields are long strips`);
  assert.ok(angles.size >= 5, `fields lie at ${angles.size} different angles`);
  assert.ok(tracks > 0, 'tracks run between the fields');
  // Crops of every kind, and fallow land.
  const rng = makeRng(5);
  const crops = new Set(Array.from({ length: 100 }, () => pickCrop(rng)));
  assert.deepEqual([...crops].sort(), ['fallow', 'gold', 'green', 'soil']);
  // Along a bending road the fields follow it, side by side without overlapping.
  const road = Array.from({ length: 40 }, (_, i) => ({ x: 10 + i * 2, y: 50 + Math.sin(i / 6) * 10 }));
  const land: Farmland = { features: [], hedges: [], tracks: [], fields: [] };
  const walk = walker(road);
  // (the caller keeps fields apart, as the generators do with their lots)
  const clear = (poly: P[]) => !land.fields.some((f) => polysOverlap(f, poly, 0.2));
  fieldsAlong(makeRng(9), walk.at, 4, walk.length - 4, 1, 3, clear, land, { tiers: 2 });
  fieldsAlong(makeRng(10), walk.at, 4, walk.length - 4, -1, 3, clear, land, { tiers: 2 });
  assert.ok(land.fields.length >= 8, `${land.fields.length} fields along the road`);
  for (let i = 0; i < land.fields.length; i++) for (let j = i + 1; j < land.fields.length; j++) assert.ok(!polysOverlap(land.fields[i], land.fields[j], -0.05), 'fields overlap');
  for (const f of land.fields) assert.ok(distToPolyline(f[0], road) < 25, 'fields lie along the road');
});

test('open land: a lone farm has its barn, yard and fields; a signpost where roads meet; a camp when asked for', () => {
  let barns = 0;
  let farms = 0;
  let signs = 0;
  let crossings = 0;
  let camps = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const p = generatePlace('wild', seed, ctx('medium', 'a farm by a crossroads and a campsite', 'grassland'));
    if (p.entrances.some((e) => e.name.endsWith(' Farm'))) {
      farms++;
      if (p.entrances.some((e) => e.name.endsWith(' Barn'))) barns++;
      assert.ok(of(p, 'field').length + of(p, 'fence').length >= 3, `${seed}: the farm has fields`);
    }
    if (of(p, 'road').filter((r) => r.w > 1).length > 1) {
      crossings++;
      if (of(p, 'furniture').some((f) => f.kind === 'sign')) signs++;
    }
    if (of(p, 'furniture').some((f) => f.kind === 'campfire' || f.kind === 'tent')) camps++;
  }
  assert.ok(farms >= 4 && barns >= farms * 0.6, `${barns} barns at ${farms} farms`);
  assert.ok(signs >= crossings * 0.8, `${signs} signposts at ${crossings} crossroads`);
  assert.ok(camps >= 4, `${camps} camps`);
});

test('a large town stays well under what one message carries, and is quick to make', () => {
  let worst = 0;
  let slowest = 0;
  for (const seed of [3, 7922, 15841, 23760, 424242]) {
    const t0 = performance.now();
    const p = generatePlace('town', seed, ctx('large', 'a walled market town by a river'));
    slowest = Math.max(slowest, performance.now() - t0);
    worst = Math.max(worst, JSON.stringify(stored(p)).length);
    assert.ok(of(p, 'building').length >= 85, `${seed}: a big town has many buildings (${of(p, 'building').length})`);
  }
  assert.ok(worst < 750 * 1024, `the biggest is ${(worst / 1024).toFixed(0)} KiB`);
  assert.ok(slowest < 2500, `the slowest took ${slowest.toFixed(0)} ms`);
});

test('villages and towns are packed: hardly any of the settled ground is left with nothing on it', () => {
  // (building, street or square, yard or garden; "nothing" is bare ground between them)
  for (const { name, place } of places) {
    const c = coverageOf(place.features, place.size);
    const nothing = c.nothing / c.inside;
    assert.ok(nothing < (walled(place) ? 0.17 : 0.14), `${name}: ${(nothing * 100).toFixed(1)}% of it is empty ground`);
  }
});

test('villages are cut into plots: the houses stand on their street line, with fenced yards behind', () => {
  for (const { name, place } of places.filter((p) => p.name.startsWith('village'))) {
    const ways = [...of(place, 'road').filter((r) => r.w > 1).map((r) => ({ pts: r.pts, w: r.w })), ...of(place, 'square').map((s) => ({ pts: [...s.poly, s.poly[0]], w: 0 }))];
    const doors = place.entrances.filter((e) => e.kind === 'building' && (e.building === 'house' || e.building === 'shop' || e.building === 'inn'));
    // (the door a step or two from the street's edge)
    const onLine = doors.filter((e) => ways.some((r) => distToPolyline(e, r.pts) - r.w / 2 < 3.6));
    assert.ok(onLine.length >= doors.length * 0.8, `${name}: ${onLine.length} of ${doors.length} houses on their street line`);
    // Things by most doors.
    const things = outdoors(place);
    const busy = doors.filter((e) => things.some((f) => Math.hypot(f.x - e.x, f.y - e.y) < 4.5));
    assert.ok(busy.length >= doors.length * 0.55, `${name}: things by ${busy.length} of ${doors.length} doors`);
  }
});

const villages = (size: Ctx['size']) => Array.from({ length: 6 }, (_, i) => generatePlace('village', 1000 + i * 7919, ctx(size)) as Place);

test('villages are dense: enough houses for their size, and house fronts round the square', () => {
  const least = { small: 9, medium: 25, large: 55 } as const;
  const mean = { small: 14, medium: 30, large: 66 } as const;
  for (const size of ['small', 'medium', 'large'] as const) {
    const places = villages(size);
    const counts = places.map((p) => of(p, 'building').length);
    for (const [i, n] of counts.entries()) assert.ok(n >= least[size] * (walled(places[i]) ? 0.85 : 1), `${size} village: only ${n} buildings (${counts.join(' ')})`);
    assert.ok(counts.reduce((a, n) => a + n, 0) / counts.length >= mean[size], `${size} villages: ${counts.join(' ')} buildings`);
    // (walking round the square's edge, away from the streets, a house is right behind it)
    const lined = places.map((p) => {
      const sq = of(p, 'square')[0].poly;
      const c = sq.reduce((m, q) => ({ x: m.x + q.x / sq.length, y: m.y + q.y / sq.length }), { x: 0, y: 0 });
      const roads = of(p, 'road').filter((r) => r.w > 1);
      const parts = of(p, 'building').flatMap((b) => (b.parts?.length ? b.parts.map((q) => rect(q.x, q.y, q.w, q.h, q.a)) : [b.poly]));
      let n = 0;
      let hit = 0;
      for (let i = 0; i < sq.length; i++) {
        const a = sq[i];
        const b = sq[(i + 1) % sq.length];
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        for (let t = 0.25; t < L; t += 0.5) {
          const q = { x: a.x + ((b.x - a.x) * t) / L, y: a.y + ((b.y - a.y) * t) / L };
          const d = Math.hypot(q.x - c.x, q.y - c.y);
          const at = (k: number) => ({ x: q.x + ((q.x - c.x) / d) * k, y: q.y + ((q.y - c.y) / d) * k });
          if (roads.some((r) => distToPolyline(at(1.5), r.pts) < r.w / 2 + 0.3)) continue;
          n++;
          if ([0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].some((k) => parts.some((poly) => pointInPoly(at(k), poly)))) hit++;
        }
      }
      return hit / Math.max(1, n);
    });
    for (const v of lined) assert.ok(v >= 0.35, `${size} village: only ${Math.round(v * 100)}% of the square lined (${lined.map((x) => Math.round(x * 100)).join(' ')})`);
    assert.ok(lined.reduce((a, v) => a + v, 0) / lined.length >= 0.55, `${size} villages: squares lined ${lined.map((x) => Math.round(x * 100)).join(' ')}%`);
  }
});

test('villages are varied: many kinds of things about, a busy market, animals and folk', () => {
  for (const size of ['small', 'medium', 'large'] as const) {
    const allStalls: number[] = [];
    for (const [i, p] of villages(size).entries()) {
      const name = `${size} village ${i}`;
      const out = outdoors(p);
      const kinds = new Set(out.map((f) => f.kind));
      assert.ok(kinds.size >= (size === 'small' ? 16 : 24), `${name}: only ${kinds.size} kinds of things outdoors`);
      const market = out.filter((f) => f.bid === 'sq');
      const stalls = market.filter((f) => /stall/.test(f.kind)).length;
      assert.ok(stalls >= 3 && stalls <= 14, `${name}: ${stalls} stalls`);
      allStalls.push(stalls);
      assert.ok(market.some((f) => f.kind === 'bench'), `${name}: a bench by the well`);
      assert.ok(out.some((f) => ['chicken', 'cat', 'dog', 'goat', 'pig', 'sheep', 'horse', 'ox'].includes(f.kind)), `${name}: no animals`);
      assert.ok(out.some((f) => f.kind === 'townsfolk'), `${name}: nobody about`);
    }
    assert.ok(allStalls.reduce((a, n) => a + n, 0) / allStalls.length >= 6, `${size} villages: stalls ${allStalls.join(' ')}`);
  }
});

test('village houses say how to draw them: roof material, storeys, chimneys and smoke', () => {
  for (const p of [...villages('small'), ...villages('large')]) {
    const houses = of(p, 'building');
    const looks = new Set<string>();
    for (const b of houses) {
      assert.ok(b.roofLook && ROOF_LOOKS.includes(b.roofLook), `roof ${b.roofLook}`);
      looks.add(b.roofLook);
      assert.ok(b.storeys === 1 || b.storeys === 2, `storeys ${b.storeys}`);
      for (const ch of b.chimneys ?? []) assert.ok(inBuilding(b, ch), 'a chimney stands on its own roof');
      if (b.smoke) assert.ok(b.chimneys?.length, 'smoke comes out of a chimney');
    }
    assert.ok(looks.size >= 2, `roofs all alike: ${[...looks].join(' ')}`);
  }
});

test('a village core is built up: hardly any open lawn near the middle, and the square lined by houses', () => {
  const RAD = { small: 18, medium: 25, large: 33 } as const;
  for (const size of ['small', 'medium', 'large'] as const) {
    const shares: number[] = [];
    for (const p of villages(size)) {
      const sq = of(p, 'square')[0].poly;
      const c = sq.reduce((m, q) => ({ x: m.x + q.x / sq.length, y: m.y + q.y / sq.length }), { x: 0, y: 0 });
      shares.push(openGrassIn(p.features, p.size, c, RAD[size] * 1.2).share);
    }
    const shown = shares.map((v) => (v * 100).toFixed(1)).join(' ');
    for (const [i, v] of shares.entries()) assert.ok(v < (walled(villages(size)[i]) ? 0.18 : 0.14), `${size} villages: open lawn in the core ${shown}%`);
    assert.ok(shares.reduce((a, v) => a + v, 0) / shares.length < 0.1, `${size} villages: open lawn in the core ${shown}%`);
  }
});

test('every thing standing about in a village has a reason to be there, and people have places to stand', () => {
  for (const size of ['small', 'medium', 'large'] as const) {
    for (const [i, p] of villages(size).entries()) {
      const name = `${size} village ${i}`;
      const stands = p.stands ?? [];
      const reasons = propReasons(p.features, p.entrances, stands);
      const none = reasons.filter((r) => !r.why.length);
      const odd = reasons.filter((r) => r.odd);
      assert.ok(none.length <= reasons.length * 0.05, `${name}: ${none.length} of ${reasons.length} things with no reason: ${none.slice(0, 5).map((r) => r.kind).join(', ')}`);
      assert.ok(odd.length <= Math.max(2, reasons.length * 0.02), `${name}: out of place: ${odd.map((r) => r.odd).join('; ')}`);
      // Stands behind the stalls, at the doors, by the well and at the inn; townsfolk only on them.
      for (const why of ['stall', 'door', 'well'] as const) assert.ok(stands.some((s) => s.why === why), `${name}: no stands of kind ${why}`);
      const folk = of(p, 'furniture').filter((f) => f.kind === 'townsfolk');
      assert.ok(folk.length >= 3, `${name}: ${folk.length} townsfolk`);
      for (const f of folk) assert.ok(stands.some((s) => Math.hypot(s.x - f.x, s.y - f.y) < 0.2), `${name}: a townsfolk at ${f.x},${f.y} not on a stand`);
      // (never in a doorway, a street or the cart lane)
      const ways = of(p, 'road').filter((r) => r.w >= 2);
      for (const s of stands) {
        assert.ok(!p.entrances.some((e) => e.kind === 'building' && Math.hypot(e.x - s.x, e.y - s.y) < 1.3), `${name}: a stand in a doorway`);
        assert.ok(!ways.some((r) => distToPolyline(s, r.pts) < r.w / 2), `${name}: a stand in the street at ${s.x},${s.y}`);
      }
    }
  }
  // (the players' screens don't get them)
  const p = { ...villages('small')[0], id: 'x', parentId: null, parentEntranceId: null } as Place;
  assert.equal(publicPlace(p).stands, undefined);
});

test('things of a kind side by side look different: other pictures, turned and sized a little differently', () => {
  for (const p of villages('medium')) {
    const stuff = outdoors(p).filter((f) => f.w === 1 && f.h === 1 && f.kind !== 'townsfolk');
    let pairs = 0;
    let same = 0;
    for (const [i, f] of stuff.entries())
      for (const g of stuff.slice(i + 1))
        if (g.kind === f.kind && Math.hypot(f.x - g.x, f.y - g.y) < 1.6) {
          pairs++;
          if ((f.v ?? 0) === (g.v ?? 0) || Math.abs(f.a - g.a) < 0.01) same++;
        }
    assert.ok(same <= pairs * 0.1, `${same} of ${pairs} neighbouring pairs alike`);
    assert.ok(stuff.filter((f) => f.s !== undefined).length >= stuff.length * 0.3, 'some drawn a little bigger or smaller');
  }
});

test('a stream wanders wider and narrower, with a ford (or a footbridge) now and then, and what is in and along it has a reason', () => {
  const kinds = new Set<string>();
  let fords = 0;
  for (const seed of [11, 22, 33, 44, 55, 66]) {
    const p = generatePlace('village', seed, ctx('medium', 'a river village'));
    const water = of(p, 'water')[0];
    assert.ok(water?.ws && water.ws.length === water.pts.length, `${seed}: the stream's width along it`);
    assert.ok(Math.max(...water.ws) / Math.min(...water.ws) > 1.25, `${seed}: a stream of one width all along`);
    for (const b of water.bits ?? []) {
      kinds.add(b.k);
      // (each thing in or by the water: rocks, logs and stones in it, the rest at its edge)
      const d = distToPolyline(b, water.pts);
      assert.ok(d < water.w * 0.75 + 2.5, `${seed}: a ${b.k} (${b.why}) ${d.toFixed(1)} from the water`);
    }
    // (where a track crosses: a ford, or a footbridge of logs; see bridges.test.ts)
    if (water.bits?.some((b) => b.k === 'ford') || p.features.some((f) => f.t === 'bridge' && f.kind === 'log')) fords++;
  }
  for (const k of ['rock', 'reeds', 'bush', 'log', 'mud']) assert.ok(kinds.has(k), `no ${k} by any stream`);
  assert.ok(fords > 0, 'no ford or footbridge anywhere');
});

test("a DM's edit keeps a square's shape and edge, a fence's look and a stream's widths and bits, and drops nonsense", async () => {
  const { sanitizeFeatures } = await import('../../worker/room/clean.ts');
  const sq = [{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 6 }];
  const out = sanitizeFeatures(
    [
      { t: 'square', poly: sq, shape: 'oval', edge: 0.4 },
      { t: 'square', poly: sq, shape: 'blob', edge: 7 },
      { t: 'fence', pts: sq, look: 'hedge' },
      { t: 'fence', pts: sq, look: 'laser' },
      { t: 'fence', pts: sq, stone: true },
      { t: 'square', poly: sq, core: sq.slice(0, 3) },
      { t: 'road', pts: sq, w: 2, ws: [1, 2.5, 999], path: true },
      { t: 'road', pts: sq, w: 2, ws: [1, 2] },
      { t: 'water', pts: sq, w: 5, ws: [4, 6.5, 5], bits: [{ k: 'reeds', x: 3, y: 2, r: 1.5, a: 0.4, why: 'slow' }, { k: 'shark', x: 3, y: 2, r: 1, why: 'slow' }, { k: 'rock', x: 3, y: 2, r: 0.4, why: 'because' }] },
      { t: 'water', pts: sq, w: 5, ws: [4], bits: 'lots' },
    ],
    { w: 20, h: 20 },
  ) as Record<string, unknown>[];
  assert.equal(out[0].shape, 'oval');
  assert.equal(out[0].edge, 0.4);
  assert.equal(out[1].shape, undefined);
  assert.equal(out[1].edge, 1);
  assert.equal(out[2].look, 'hedge');
  assert.equal(out[3].look, undefined);
  assert.equal(out[4].stone, true);
  assert.equal((out[5].core as unknown[]).length, 3);
  assert.deepEqual(out[6].ws, [1, 2.5, 200]);
  assert.equal(out[6].path, true);
  assert.equal(out[7].ws, undefined);
  assert.deepEqual(out[8].ws, [4, 6.5, 5]);
  assert.deepEqual(out[8].bits, [{ k: 'reeds', x: 3, y: 2, r: 1.5, a: 0.4, why: 'slow' }]);
  assert.equal(out[9].ws, undefined);
  assert.equal(out[9].bits, undefined);
});

test('village squares come in many shapes, crisp or loose; back lanes are never rings; fences bend', () => {
  const shapes = new Set<string>();
  const edges: number[] = [];
  for (let i = 0; i < 14; i++) {
    const p = generatePlace('village', 5000 + i * 104729, ctx('small'));
    const sq = of(p, 'square')[0];
    shapes.add(sq.shape ?? '');
    edges.push(sq.edge ?? -1);
  }
  assert.ok(shapes.size >= 4, `square shapes: ${[...shapes].join(', ')}`);
  assert.ok(edges.some((e) => e > 0.6) && edges.some((e) => e >= 0 && e < 0.35), `edges ${edges.map((e) => e.toFixed(2)).join(' ')}`);
  let straight = 0;
  let total = 0;
  for (const p of villages('medium')) {
    const sq = of(p, 'square')[0].poly;
    const c = { x: sq.reduce((a, q) => a + q.x, 0) / sq.length, y: sq.reduce((a, q) => a + q.y, 0) / sq.length };
    // A lane that keeps one distance from the middle for more than a third of the way round is a ring.
    for (const r of of(p, 'road').filter((x) => x.w === 2)) {
      let span = 0;
      const rs = r.pts.map((q) => Math.hypot(q.x - c.x, q.y - c.y));
      for (let k = 0; k < r.pts.length - 1; k++) span += Math.abs(Math.atan2(Math.sin(Math.atan2(r.pts[k + 1].y - c.y, r.pts[k + 1].x - c.x) - Math.atan2(r.pts[k].y - c.y, r.pts[k].x - c.x)), Math.cos(Math.atan2(r.pts[k + 1].y - c.y, r.pts[k + 1].x - c.x) - Math.atan2(r.pts[k].y - c.y, r.pts[k].x - c.x))));
      const m = rs.reduce((a, b) => a + b, 0) / rs.length;
      const sd = Math.sqrt(rs.reduce((a, b) => a + (b - m) ** 2, 0) / rs.length);
      assert.ok(!(span > 2.2 && sd / m < 0.06), `a ring lane round the square (${((span * 180) / Math.PI).toFixed(0)} degrees)`);
    }
    // Fences: hardly any long stretch ruled straight.
    for (const f of of(p, 'fence').filter((x) => !x.stone)) {
      let run = 0;
      let dir: number | null = null;
      for (let i = 0; i < f.pts.length - 1; i++) {
        const L = Math.hypot(f.pts[i + 1].x - f.pts[i].x, f.pts[i + 1].y - f.pts[i].y);
        const d = Math.atan2(f.pts[i + 1].y - f.pts[i].y, f.pts[i + 1].x - f.pts[i].x);
        total += L;
        if (dir !== null && Math.abs(Math.atan2(Math.sin(d - dir), Math.cos(d - dir))) > 0.035) {
          if (run >= 5) straight += run;
          run = 0;
        }
        run += L;
        dir = d;
      }
      if (run >= 5) straight += run;
    }
  }
  assert.ok(straight < total * 0.4, `${((straight / total) * 100).toFixed(0)}% of the fences run ruler-straight`);
});

test('villages are worn in: roads vary in width and run straight between kinks, the square is the ground between its buildings, fences join something', () => {
  let ends = 0;
  let loose = 0;
  for (const p of villages('medium')) {
    const roads = of(p, 'road').filter((r) => r.w >= 2 && !r.path);
    // Width at each point, wider and narrower along the way (never a ruled band).
    for (const r of roads.filter((x) => walker(x.pts).length > 15).slice(0, 3)) {
      assert.equal(r.ws?.length, r.pts.length);
      assert.ok(Math.max(...r.ws!) / Math.min(...r.ws!) > 1.15, `a road of one width all along`);
    }
    // No sweeping arcs: along the main road, the heading stays put for long runs.
    const walk = walker(roads[0].pts);
    let steady = 0;
    let all = 0;
    for (let d = 0; d + 6 < walk.length; d += 2, all++) if (Math.abs(Math.sin(walk.at(d + 6).dir - walk.at(d).dir)) < 0.05) steady++;
    // (a wall's gates turn the road a little, to go squarely through)
    assert.ok(steady > all * (walled(p) ? 0.5 : 0.6), `the main road curves all along (${steady} of ${all} steady)`);
    // The square: an open outline with its worn middle inside it, not a drawn oval.
    const sq = of(p, 'square')[0];
    assert.ok(sq.core && sq.core.every((q) => pointInPoly(q, sq.poly) || distToPolyline(q, [...sq.poly, sq.poly[0]]) < 0.6), 'the worn middle lies in the square');
    // Fences: each end at a building, another fence or a field, or facing its gatepost.
    const fences = of(p, 'fence').filter((f) => !f.stone);
    const fields = of(p, 'field');
    const buildings = of(p, 'building').flatMap((b) => (b.parts?.length ? b.parts.map((q) => rect(q.x, q.y, q.w, q.h, q.a)) : [b.poly]));
    for (const f of fences)
      for (const e of [f.pts[0], f.pts[f.pts.length - 1]]) {
        ends++;
        const near = (pts: { x: number; y: number }[], m: number) => distToPolyline(e, pts) < m;
        const ok =
          buildings.some((b) => pointInPoly(e, b) || near([...b, b[0]], 0.8)) ||
          fields.some((g) => near([...g.poly, g.poly[0]], 0.8)) ||
          fences.some((o) => o !== f && (near(o.pts, 0.7) || [o.pts[0], o.pts[o.pts.length - 1]].some((q) => Math.hypot(q.x - e.x, q.y - e.y) < 2.6))) ||
          (f.pts.length > 2 && Math.hypot(f.pts[0].x - f.pts[f.pts.length - 1].x, f.pts[0].y - f.pts[f.pts.length - 1].y) < 2.6);
        if (!ok) loose++;
      }
  }
  assert.ok(loose <= ends * 0.03, `${loose} of ${ends} fence ends out in the open`);
});
