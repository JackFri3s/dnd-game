// Open land: a map of the country with edges, in three sizes, made once from the seed. A road
// runs through it from edge to edge (on to other places); each biome has its own trees, patches
// of ground and sites; a coast has a sea with no road or building in it; marsh, scree, dunes,
// water and ridges are difficult terrain, sinkholes are walled; the DM's description is heard;
// a large one stays small enough to send and quick to make.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BIOMES, type Biome } from '../../shared/biomes.ts';
import { NATURE } from '../../shared/biome-land.ts';
import { generatePlace } from '../../shared/generate.ts';
import { WILD_SIZES } from '../../shared/land.ts';
import { HARD_PATCHES, allWalls, goodFooting, inBuilding, lowWalls, type Feature, type Place, type PlaceContext } from '../../shared/places.ts';
import { SITES, makeSite, type SiteKind } from '../../shared/sites.ts';
import { difficultAt } from '../../shared/terrain.ts';
import { makeRng } from '../../shared/random.ts';
import { pointInPoly } from '../../shared/shapes.ts';
import { drawPlace } from '../../client/src/map/art.ts';

const ctx = (biome?: Biome, extra: Partial<PlaceContext> = {}): PlaceContext => ({ description: '', mood: 'peaceful', size: 'medium', level: 3, ...(biome ? { biome } : {}), ...extra });
const wild = (seed: number, c: PlaceContext): Place => ({ ...generatePlace('wild', seed, c), id: 'p', parentId: null, parentEntranceId: null }) as Place;
const roundTrip = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'number' && !Number.isInteger(x) ? Math.round(x * 100) / 100 : x));
const of = <T extends Feature['t']>(p: Place, t: T) => p.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
const seeds = [1, 2, 3, 4, 5, 6, 7, 8];

test('the same seed makes the same open land, in every biome and size', () => {
  for (const { biome } of BIOMES)
    for (const size of ['small', 'medium', 'large'] as const) {
      const a = JSON.stringify(generatePlace('wild', 11, ctx(biome, { size })));
      assert.equal(JSON.stringify(generatePlace('wild', 11, ctx(biome, { size }))), a, `${biome} ${size}`);
    }
});

test('it has edges: its size by the size asked for, and everything on the map', () => {
  for (const size of ['small', 'medium', 'large'] as const)
    for (const seed of seeds.slice(0, 4)) {
      const p = wild(seed, ctx('woodland', { size, description: 'ruins, a cave and a farm' }));
      assert.deepEqual(p.size, WILD_SIZES[size]);
      assert.equal(p.kind, 'wild');
      const { w, h } = p.size;
      const on = (q: { x: number; y: number }, m = 0) => q.x >= -m && q.y >= -m && q.x <= w + m && q.y <= h + m;
      for (const f of p.features) {
        const pts = 'pts' in f ? f.pts : 'poly' in f ? f.poly : 'x' in f ? [f as { x: number; y: number }] : [];
        // (roads run on over the edge: that's where they lead on)
        assert.ok(pts.every((q) => on(q, f.t === 'road' ? 2.5 : 0.5)), `${size} ${seed}: ${f.t} off the map`);
      }
      for (const e of p.entrances) assert.ok(on(e, -1), `${size} ${seed}: ${e.name} on the map`);
      for (const e of p.encounters ?? []) assert.ok(on(e, -1), `${size} ${seed}: monsters on the map`);
      assert.ok(on(p.start, -1) && goodFooting(p, p.start), `${size} ${seed}: the party arrives on open ground`);
    }
});

test('roads lead somewhere: from one edge of the map to another', () => {
  let withRoad = 0;
  for (const seed of seeds)
    for (const { biome } of BIOMES) {
      const p = wild(seed, ctx(biome));
      const roads = of(p, 'road');
      if (!roads.length) continue;
      withRoad++;
      const { w, h } = p.size;
      const atEdge = (q: { x: number; y: number }) => q.x < 1 || q.y < 1 || q.x > w - 1 || q.y > h - 1;
      const main = roads[0].pts;
      assert.ok(atEdge(main[0]) && atEdge(main[main.length - 1]), `${biome} ${seed}: the road runs off the map at both ends`);
      // A second road joins the first at a crossroads (narrow farm tracks lead into the fields).
      for (const r of roads.slice(1).filter((x) => x.w > 1)) assert.ok(atEdge(r.pts[r.pts.length - 1]), `${biome} ${seed}: a side road leads off the map`);
      // The party arrives on the road.
      assert.ok(main.some((q) => Math.hypot(q.x - p.start.x, q.y - p.start.y) < 2.5), `${biome} ${seed}: the party arrives on the road`);
    }
  assert.ok(withRoad >= BIOMES.length * seeds.length * 0.7, `most open land has a road (${withRoad})`);
  // Asked for none: no road.
  assert.equal(of(wild(1, ctx('woodland', { description: 'deep in the forest, no road' })), 'road').length, 0);
});

test('each biome has its own trees, ground and sites', () => {
  const kinds = (b: Biome) => {
    const trees = new Set<string>();
    const patches = new Set<string>();
    for (const seed of seeds.slice(0, 4)) {
      const p = wild(seed, ctx(b, { size: 'large' }));
      for (const t of of(p, 'tree')) trees.add(t.kind ?? 'leafy');
      for (const q of of(p, 'patch')) patches.add(q.kind);
    }
    return { trees, patches };
  };
  const swamp = kinds('swamp');
  assert.ok(swamp.patches.has('marsh') && swamp.patches.has('water'), 'a swamp has marsh and pools');
  assert.ok(swamp.trees.has('willow') || swamp.trees.has('dead'));
  const snow = kinds('snow');
  assert.ok(snow.trees.has('snowy') && snow.patches.has('drift'));
  const desert = kinds('desert');
  assert.ok(desert.trees.has('cactus') && desert.patches.has('dune'));
  assert.ok(!desert.trees.has('leafy') || desert.trees.size > 1);
  const volcanic = kinds('volcanic');
  assert.ok(volcanic.trees.has('charred') && volcanic.patches.has('lava'));
  assert.ok(kinds('jungle').trees.has('jungle'));
  const fey = kinds('feywild');
  assert.ok(fey.trees.has('fey') || fey.trees.has('mushroom'));
  for (const { biome } of BIOMES) assert.ok(SITES[biome].length >= 4, `${biome} has sites`);
});

test('a coast has a sea and a beach along one side, with no road, building or arrival in the sea', () => {
  for (const seed of seeds) {
    const p = wild(seed, ctx('coast'));
    const sea = of(p, 'patch').filter((q) => q.kind === 'sea');
    assert.ok(sea.length, `${seed}: there is sea`);
    assert.ok(of(p, 'patch').some((q) => q.kind === 'sand'), `${seed}: and a beach`);
    const wet = (q: { x: number; y: number }) => sea.some((s) => pointInPoly(q, s.poly));
    for (const b of of(p, 'building')) assert.ok(!wet(b.poly[0]), `${seed}: no building in the sea`);
    for (const r of of(p, 'road')) assert.ok(r.pts.filter(wet).length <= 2, `${seed}: roads keep out of the sea`);
    assert.ok(!wet(p.start), `${seed}: the party arrives on dry land`);
    for (const e of p.entrances) assert.ok(!wet(e), `${seed}: ${e.name} on dry land`);
  }
});

test('hard ground is difficult terrain; sinkholes and cliffs are walls one sees over', () => {
  const lands = (b: Biome) => seeds.map((seed) => wild(seed, ctx(b, { size: 'large' })));
  const swamp = lands('swamp').find((p) => of(p, 'patch').some((q) => q.kind === 'marsh'))!;
  assert.ok(swamp, 'a swamp has marsh');
  const marsh = of(swamp, 'patch').find((q) => q.kind === 'marsh')!;
  const inside = { x: marsh.poly.reduce((s, q) => s + q.x, 0) / marsh.poly.length, y: marsh.poly.reduce((s, q) => s + q.y, 0) / marsh.poly.length };
  if (pointInPoly(inside, marsh.poly)) assert.ok(difficultAt(swamp)(inside), 'marsh is hard going');
  // Where the party arrives isn't (it's on the road or open ground).
  assert.ok(!difficultAt(swamp)(swamp.start) || swamp.features.some((f) => f.t === 'patch' && HARD_PATCHES.has(f.kind) && pointInPoly(swamp.start, f.poly)));

  // A ridge is hard to climb.
  const hilly = lands('mountain');
  const withRidge = hilly.find((p) => of(p, 'cliff').some((c) => !c.high))!;
  assert.ok(withRidge, 'mountains have ridges');
  const ridge = of(withRidge, 'cliff').find((c) => !c.high)!;
  assert.ok(difficultAt(withRidge)(ridge.pts[1]));
  // A high cliff blocks, but one sees over it (like the rim of a sinkhole).
  const withCliff = hilly.find((p) => of(p, 'cliff').some((c) => c.high));
  if (withCliff) {
    const cliff = of(withCliff, 'cliff').find((c) => c.high)!;
    const along = allWalls(withCliff).filter((w) => Math.hypot(w[0] - cliff.pts[0].x, w[1] - cliff.pts[0].y) < 0.05);
    assert.ok(along.length, 'a cliff has walls');
    const low = lowWalls(withCliff);
    assert.ok(along.every((w) => low.has(w)), 'one sees over a cliff edge');
  }
  const under = lands('underdark').find((p) => of(p, 'patch').some((q) => q.kind === 'pit'));
  if (under) {
    const pit = of(under, 'patch').find((q) => q.kind === 'pit')!;
    const low = lowWalls(under);
    const rim = allWalls(under).filter((w) => pit.poly.some((q) => Math.hypot(w[0] - q.x, w[1] - q.y) < 0.05));
    assert.ok(rim.length && rim.every((w) => low.has(w)), 'a sinkhole has a low rim');
  }
});

test('the description is heard: a cave, ruins, a stream, a farm', () => {
  const all = (description: string, test: (p: Place) => boolean) => seeds.slice(0, 5).filter((seed) => test(wild(seed, ctx('woodland', { description })))).length;
  assert.ok(all('an old cave in the hills', (p) => p.entrances.some((e) => e.kind === 'cave')) >= 4, 'a cave');
  assert.ok(all('haunted ruins', (p) => of(p, 'building').some((b) => b.ruined)) >= 4, 'a ruin');
  assert.ok(all('a stream through the woods', (p) => of(p, 'water').length > 0 || of(p, 'patch').some((q) => q.kind === 'water')) >= 4, 'a stream');
  assert.ok(all('farms along the road', (p) => of(p, 'building').some((b) => b.type === 'farm' && !b.ruined)) >= 3, 'a farm');
  // A ruin's people and a farm's farmer: ways in to walk into, on the map, with a building.
  for (const seed of seeds.slice(0, 4)) {
    const p = wild(seed, ctx('woodland', { description: 'a farm and ruins', size: 'large' }));
    for (const e of p.entrances.filter((x) => x.embedded)) {
      const b = of(p, 'building').find((f) => f.id === e.bid);
      assert.ok(b, `${seed}: ${e.name} has its building`);
      assert.ok(!inBuilding(b, e), `${seed}: ${e.name}: the way in is outside`);
    }
  }
});

test('every site can be made, with things that belong to it', () => {
  const kinds = new Set(Object.values(SITES).flatMap((l) => l.map(([k]) => k)));
  for (const kind of kinds as Set<SiteKind>) {
    for (const biome of ['woodland', 'desert', 'snow'] as Biome[]) {
      const rng = makeRng(42);
      const site = makeSite({ rng, kind, biome, at: { x: 100, y: 100 }, id: '1', ctx: ctx(biome, { mood: 'haunted', level: 5 }), road: { p: { x: 100, y: 100 }, dir: 0.3 }, free: () => true });
      assert.ok(site, `${kind} in ${biome}`);
      assert.ok(site.features.length > 0, kind);
      assert.ok(site.clearing.r > 0, kind);
      for (const e of site.encounters) assert.ok(e.count >= 1 && e.count <= 6, `${kind}: ${e.monster} × ${e.count}`);
      // Never on top of each other: the site is free to fail when there's no room.
      assert.equal(makeSite({ rng: makeRng(1), kind, biome, at: { x: 100, y: 100 }, id: '1', ctx: ctx(biome), free: () => false }), null, `${kind} needs room`);
    }
  }
});

test('monsters suit the party: stronger parties meet stronger or more of them', () => {
  const low = makeSite({ rng: makeRng(7), kind: 'graves', biome: 'woodland', at: { x: 50, y: 50 }, id: 'a', ctx: ctx('woodland', { mood: 'haunted', level: 1 }), free: () => true })!;
  const high = makeSite({ rng: makeRng(7), kind: 'graves', biome: 'woodland', at: { x: 50, y: 50 }, id: 'a', ctx: ctx('woodland', { mood: 'haunted', level: 12 }), free: () => true })!;
  assert.ok(low.encounters.length && high.encounters.length);
  assert.notDeepEqual(low.encounters[0], high.encounters[0]);
  for (const seed of seeds)
    for (const level of [1, 5, 12]) for (const e of wild(seed, ctx('woodland', { level, mood: 'dangerous' })).encounters ?? []) assert.ok(e.count >= 1 && e.count <= 8, `${seed}: ${e.monster} × ${e.count}`);
});

test('a large open land stays small enough to send, and quick to make', () => {
  let slowest = 0;
  let biggest = 0;
  for (const { biome } of BIOMES)
    for (const seed of [1, 2]) {
      const t = performance.now();
      const p = wild(seed, ctx(biome, { size: 'large', description: 'ruins, a cave, a farm and a stream' }));
      slowest = Math.max(slowest, performance.now() - t);
      biggest = Math.max(biggest, roundTrip(p).length / 1024);
    }
  console.log(`open land, large: at most ${Math.round(biggest)} KB, ${Math.round(slowest)} ms`);
  assert.ok(biggest < 400, `${Math.round(biggest)} KB`);
  assert.ok(slowest < 1000, `${Math.round(slowest)} ms`);
});

test('villages and towns lie in their biome', () => {
  const asPlace = (p: ReturnType<typeof generatePlace>) => ({ ...p, id: 'p', parentId: null, parentEntranceId: null }) as Place;
  const swamp = asPlace(generatePlace('village', 8, ctx('swamp')));
  assert.ok(of(swamp, 'patch').some((p) => p.kind === 'marsh' || p.kind === 'water'), 'pools and marsh round a swamp village');
  assert.ok(of(swamp, 'tree').some((t) => t.kind === 'willow' || t.kind === 'dead'));
  const desert = asPlace(generatePlace('town', 8, ctx('desert')));
  assert.ok(of(desert, 'patch').some((p) => p.kind === 'dune'));
  assert.ok(!of(desert, 'tree').some((t) => !t.kind && t.r > 1.6), 'no big leafy woods in the desert');
  // Without a biome: as before (leafy trees, no patches).
  const old = asPlace(generatePlace('village', 8, ctx()));
  assert.ok(!old.features.some((f) => f.t === 'patch' || (f.t === 'tree' && f.kind)));
});

test('every biome draws (painted map) with its patches, cliffs and trees', () => {
  for (const { biome } of BIOMES) {
    const land = wild(2, ctx(biome, { size: 'large' }));
    const d = drawPlace(land);
    const classes = new Set(d.layers.map((l) => l.className));
    assert.ok(d.layers.some((l) => l.d.includes('NaN')) === false, `${biome}: no broken paths`);
    assert.ok([...classes].some((c) => c.includes('b-tree') || c.includes('v-tree') || c.includes('b-palm') || c.includes('b-cactus') || c.includes('b-mush')), `${biome}: trees drawn`);
    for (const k of new Set(of(land, 'patch').map((p) => p.kind))) {
      const cls = k === 'deep' ? 'b-sea-deep' : k === 'water' ? 'b-pond' : `b-${k}`;
      assert.ok([...classes].some((c) => c.split(' ').includes(cls)), `${biome}: ${k} drawn`);
    }
  }
  assert.ok(NATURE.desert.woods >= 1, 'no woods in the desert');
});
