// Open land in biomes: each biome has its own trees, patches of ground and sites; the land drifts
// between neighbouring biomes away from the start; a coast has a sea with no roads or villages
// in it; marsh, scree, dunes, water and ridges are difficult terrain, sinkholes are walled;
// everything comes from the seed; a big land stays small enough to send; places made before
// biomes (no biome) are made as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BIOMES, type Biome } from '../../shared/biomes.ts';
import { LAND_HOME, NATURE, biomeAt, seaDepth } from '../../shared/biome-land.ts';
import { generatePlace } from '../../shared/generate.ts';
import { growLand } from '../../shared/land.ts';
import { HARD_PATCHES, allWalls, lowWalls, type Feature, type Place, type PlaceContext } from '../../shared/places.ts';
import { SITES, makeSite, type SiteKind } from '../../shared/sites.ts';
import { difficultAt } from '../../shared/terrain.ts';
import { makeRng } from '../../shared/random.ts';
import { pointInPoly } from '../../shared/shapes.ts';
import { drawPlace } from '../../client/src/map/art.ts';

const ctx = (biome?: Biome, extra: Partial<PlaceContext> = {}): PlaceContext => ({ description: '', mood: 'peaceful', size: 'medium', level: 3, ...(biome ? { biome } : {}), ...extra });
const asPlace = (p: ReturnType<typeof generatePlace>): Place => ({ ...p, id: 'p', parentId: null, parentEntranceId: null }) as Place;
const roundTrip = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'number' && !Number.isInteger(x) ? Math.round(x * 100) / 100 : x));

/** A land grown out to the most chunks a land can have. */
function bigLand(seed: number, biome?: Biome) {
  const land = asPlace(generatePlace('land', seed, ctx(biome)));
  const pts = [];
  for (let y = 0; y < 2000; y += 50) for (let x = 0; x < 2000; x += 50) pts.push({ x: 1100 + (x - 1000) * 0.35, y: 1100 + (y - 1000) * 0.35 });
  growLand(land, pts, 0);
  return land;
}

const of = <T extends Feature['t']>(p: Place, t: T) => p.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);

test('every biome makes the same land from the same seed', () => {
  for (const { biome } of BIOMES) {
    const a = asPlace(generatePlace('land', 11, ctx(biome)));
    const b = asPlace(generatePlace('land', 11, ctx(biome)));
    growLand(a, [{ x: 1300, y: 1100 }], 2);
    growLand(b, [{ x: 1300, y: 1100 }], 2);
    assert.equal(JSON.stringify(a), JSON.stringify(b), biome);
  }
});

test('land made before biomes is woodland, with no new kinds of things in it', () => {
  const land = bigLand(5);
  assert.ok(!land.features.some((f) => f.t === 'patch' || f.t === 'cliff' || (f.t === 'tree' && f.kind)));
  assert.equal(biomeAt(5, land.context, 0, 0), 'woodland');
  assert.equal(biomeAt(5, land.context, 1900, 300), 'woodland');
});

test('each biome has its own trees, ground and sites', () => {
  const kinds = (b: Biome) => {
    const land = asPlace(generatePlace('land', 3, ctx(b)));
    growLand(land, [{ x: 1100, y: 1100 }], 3);
    return { trees: new Set(of(land, 'tree').map((t) => t.kind ?? 'leafy')), patches: new Set(of(land, 'patch').map((p) => p.kind)) };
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
  const jungle = kinds('jungle');
  assert.ok(jungle.trees.has('jungle'));
  const fey = kinds('feywild');
  assert.ok(fey.trees.has('fey') || fey.trees.has('mushroom'));
  for (const { biome } of BIOMES) assert.ok(SITES[biome].length >= 4, `${biome} has sites`);
});

test('the land drifts into neighbouring biomes away from the start, but not round it', () => {
  for (const { biome } of BIOMES) {
    const c = ctx(biome);
    // Around the start: the chosen biome (a coast's start is by the sea, its inland can drift).
    for (let a = 0; a < 6; a++) {
      const p = { x: LAND_HOME.x + Math.cos(a) * 120, y: LAND_HOME.y + Math.sin(a) * 120 };
      if (biome !== 'coast') assert.equal(biomeAt(9, c, p.x, p.y), biome, `${biome} round the start`);
    }
    const seen = new Set<Biome>();
    for (let y = 0; y < 2000; y += 40) for (let x = 0; x < 2000; x += 40) seen.add(biomeAt(9, c, x, y));
    if (biome === 'underdark') assert.deepEqual([...seen], ['underdark']);
    else assert.ok(seen.size >= 2, `${biome} drifts (${[...seen]})`);
  }
});

test('a coast has a sea and a beach, with no road or village in the sea', () => {
  for (const seed of [1, 2, 3]) {
    const land = bigLand(seed, 'coast');
    const c = land.context;
    assert.ok(seaDepth(seed, c, LAND_HOME.x, LAND_HOME.y) < -100, 'the start is inland');
    assert.ok(of(land, 'patch').some((p) => p.kind === 'sea'), 'there is sea');
    assert.ok(of(land, 'patch').some((p) => p.kind === 'sand'), 'and a beach');
    for (const b of of(land, 'building')) assert.ok(seaDepth(seed, c, b.poly[0].x, b.poly[0].y) < 0, 'no building in the sea');
    for (const r of of(land, 'road')) {
      const wet = r.pts.filter((p) => seaDepth(seed, c, p.x, p.y) > 0).length;
      assert.ok(wet <= 2, `roads keep out of the sea (${wet} points in it)`);
    }
  }
});

test('hard ground is difficult terrain; sinkholes and cliffs are walls one sees over', () => {
  const land = bigLand(4, 'swamp');
  const hard = difficultAt(land);
  const marsh = of(land, 'patch').find((p) => p.kind === 'marsh')!;
  assert.ok(marsh);
  const inside = { x: marsh.poly.reduce((s, p) => s + p.x, 0) / marsh.poly.length, y: marsh.poly.reduce((s, p) => s + p.y, 0) / marsh.poly.length };
  if (pointInPoly(inside, marsh.poly)) assert.ok(hard(inside), 'marsh is hard going');
  // Open ground isn't.
  assert.ok(!hard({ x: LAND_HOME.x + 0.5, y: LAND_HOME.y + 0.5 }) || land.features.some((f) => f.t === 'patch' && HARD_PATCHES.has(f.kind) && pointInPoly({ x: LAND_HOME.x + 0.5, y: LAND_HOME.y + 0.5 }, f.poly)));

  // A ridge is hard to climb.
  const hilly = bigLand(4, 'mountain');
  const ridge = of(hilly, 'cliff').find((c) => !c.high);
  assert.ok(ridge, 'mountains have ridges');
  assert.ok(difficultAt(hilly)(ridge.pts[1]));
  // A high cliff blocks, but one sees over it (like the rim of a sinkhole).
  const cliff = of(hilly, 'cliff').find((c) => c.high);
  if (cliff) {
    const walls = allWalls(hilly);
    const low = lowWalls(hilly);
    const along = walls.filter((w) => Math.hypot(w[0] - cliff.pts[0].x, w[1] - cliff.pts[0].y) < 0.05);
    assert.ok(along.length, 'a cliff has walls');
    assert.ok(along.every((w) => low.has(w)), 'one sees over a cliff edge');
  }
  const under = bigLand(4, 'underdark');
  const pit = of(under, 'patch').find((p) => p.kind === 'pit');
  if (pit) {
    const low = lowWalls(under);
    const rim = allWalls(under).filter((w) => pit.poly.some((q) => Math.hypot(w[0] - q.x, w[1] - q.y) < 0.05));
    assert.ok(rim.length && rim.every((w) => low.has(w)), 'a sinkhole has a low rim');
  }
});

test('every site can be made, with things that belong to it', () => {
  const kinds = new Set(Object.values(SITES).flatMap((l) => l.map(([k]) => k)));
  for (const kind of kinds as Set<SiteKind>) {
    for (const biome of ['woodland', 'desert', 'snow'] as Biome[]) {
      const rng = makeRng(42);
      const site = makeSite({ rng, kind, biome, at: { x: 100, y: 100 }, id: '1.1', ctx: ctx(biome, { mood: 'haunted', level: 5 }), road: { p: { x: 100, y: 100 }, dir: 0.3 }, free: () => true });
      assert.ok(site, `${kind} in ${biome}`);
      assert.ok(site.features.length > 0, kind);
      assert.ok(site.clearing.r > 0, kind);
      for (const e of site.encounters) assert.ok(e.count >= 1 && e.count <= 6, `${kind}: ${e.monster} × ${e.count}`);
      // Never on top of each other: the site is free to fail when there's no room.
      assert.equal(makeSite({ rng: makeRng(1), kind, biome, at: { x: 100, y: 100 }, id: '1.1', ctx: ctx(biome), free: () => false }), null, `${kind} needs room`);
    }
  }
});

test('monsters at sites suit the party: stronger parties meet stronger or more of them', () => {
  const low = makeSite({ rng: makeRng(7), kind: 'graves', biome: 'woodland', at: { x: 50, y: 50 }, id: 'a', ctx: ctx('woodland', { mood: 'haunted', level: 1 }), free: () => true })!;
  const high = makeSite({ rng: makeRng(7), kind: 'graves', biome: 'woodland', at: { x: 50, y: 50 }, id: 'a', ctx: ctx('woodland', { mood: 'haunted', level: 12 }), free: () => true })!;
  assert.ok(low.encounters.length && high.encounters.length);
  assert.notDeepEqual(low.encounters[0], high.encounters[0]);
});

test('a big land stays small enough to send, and quick to make', () => {
  for (const { biome } of BIOMES) {
    const t = performance.now();
    const land = bigLand(1, biome);
    const ms = performance.now() - t;
    const kb = roundTrip(land).length / 1024;
    assert.ok(kb < 950, `${biome}: ${Math.round(kb)} KB`);
    assert.ok(ms < 2500, `${biome}: ${Math.round(ms)} ms`);
    assert.ok(land.features.length < 40000);
  }
});

test('villages and towns lie in their biome', () => {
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
    const land = asPlace(generatePlace('land', 2, ctx(biome)));
    growLand(land, [{ x: 1150, y: 1150 }], 1);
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
