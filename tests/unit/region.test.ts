// The regional (travel) map: made from a seed, the same every time; land where places are
// pinned; rivers that reach the sea; names on the map; roads between places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BIOMES } from '../../shared/biomes.ts';
import { REGION_BIOMES, biomeAt, generateRegion, isLand, regionNetwork, regionRoads, suggestBiome } from '../../shared/region.ts';
import { REGION, defaultPin } from '../../shared/travel.ts';

const SEEDS = [1, 2, 3, 42, 999, 12345, 777777, 2 ** 31 - 2];

test('same seed, same map', () => {
  const a = generateRegion(4242);
  const b = generateRegion(4243);
  const c = generateRegion(4242);
  assert.equal(a, c);
  // Not from the cache: worked out again from scratch.
  for (let i = 0; i < 6; i++) generateRegion(9000 + i);
  const d = generateRegion(4242);
  assert.notEqual(a, d);
  assert.deepEqual(d.coasts, a.coasts);
  assert.deepEqual(d.stamps, a.stamps);
  assert.deepEqual(d.labels, a.labels);
  assert.deepEqual([...d.biome], [...a.biome]);
  assert.notDeepEqual(b.coasts, a.coasts);
});

test('places pinned where they start are on dry land', () => {
  for (const seed of SEEDS) {
    const r = generateRegion(seed);
    for (let k = 0; k < 8; k++) {
      const p = defaultPin(k);
      assert.ok(r.biome[Math.floor(p.y * 2) * REGION.w * 2 + Math.floor(p.x * 2)] > 0, `seed ${seed}: pin ${k} on land`);
    }
  }
});

test('a map has sea and land, and different maps have different country', () => {
  const seen = new Set<string>();
  for (const seed of SEEDS) {
    const r = generateRegion(seed);
    let sea = 0;
    for (const b of r.biome) if (!b) sea++;
    const share = sea / r.biome.length;
    assert.ok(share > 0.05 && share < 0.85, `seed ${seed}: sea is ${share}`);
    assert.ok(r.coasts.length > 0);
    for (let y = 1; y < REGION.h; y += 3) for (let x = 1; x < REGION.w; x += 3) seen.add(biomeAt(r, x, y));
  }
  const names = new Set(BIOMES.map((b) => b.biome));
  for (const b of seen) assert.ok(names.has(b as never), `${b} is a biome`);
  for (const b of ['woodland', 'grassland', 'coast', 'mountain', 'desert', 'snow'] as const) assert.ok(seen.has(b), `some map has ${b}`);
  assert.ok(REGION_BIOMES.every((b) => names.has(b)));
});

test('biomeAt: sea and lakes count as coast; outside the map it takes the nearest edge', () => {
  const r = generateRegion(3);
  for (let y = 0.25; y < REGION.h; y += 2) for (let x = 0.25; x < REGION.w; x += 2) if (!isLand(r, x, y)) assert.equal(biomeAt(r, x, y), 'coast');
  assert.equal(typeof biomeAt(r, -10, 500), 'string');
});

test('rivers run downhill to the sea or into another river', () => {
  for (const seed of SEEDS) {
    const r = generateRegion(seed);
    for (const river of r.rivers) {
      assert.ok(river.length >= 2);
      const end = river[river.length - 1];
      const others = r.rivers.filter((o) => o !== river).flat();
      const atSea = !isLand(r, end.x, end.y) || r.seaDist[Math.floor(end.y * 2) * REGION.w * 2 + Math.floor(end.x * 2)] === 0;
      const joins = others.some((p) => Math.hypot(p.x - end.x, p.y - end.y) < 1.5);
      assert.ok(atSea || joins, `seed ${seed}: a river ends at the sea or a river`);
    }
  }
});

test('names are on the map', () => {
  for (const seed of SEEDS) {
    const r = generateRegion(seed);
    assert.ok(r.name.length > 2);
    assert.ok(r.labels.some((l) => !l.sea), `seed ${seed} names its lands`);
    for (const l of r.labels) for (const p of l.pts) assert.ok(p.x >= 0 && p.x <= REGION.w && p.y >= 0 && p.y <= REGION.h, `${l.name} on the map`);
  }
});

test('roads join the places on land', () => {
  const r = generateRegion(42);
  const pins = [0, 1, 2, 3].map(defaultPin);
  const roads = regionRoads(r, pins);
  assert.equal(roads.length, 3);
  for (const road of roads) {
    const ends = [road[0], road[road.length - 1]];
    for (const e of ends) assert.ok(pins.some((p) => p.x === e.x && p.y === e.y), 'a road ends at a place');
  }
  assert.deepEqual(regionRoads(r, [pins[0]]), []);
});

const cell = (x: number, y: number) => Math.min(REGION.h * 2 - 1, Math.floor(y * 2)) * REGION.w * 2 + Math.min(REGION.w * 2 - 1, Math.floor(x * 2));

test('places pinned where they start are not on a lake or river', () => {
  for (let seed = 0; seed < 40; seed++) {
    const r = generateRegion(seed * 7919 + 13);
    for (let k = 0; k < 8; k++) {
      const p = defaultPin(k);
      assert.ok(isLand(r, p.x, p.y), `seed ${seed}: pin ${k} on dry land`);
    }
  }
});

test('places out at sea get no road; roads over rivers get bridges', () => {
  let bridges = 0;
  for (const seed of SEEDS) {
    const r = generateRegion(seed);
    const pins = [0, 1, 2, 3, 4, 5].map(defaultPin);
    const net = regionNetwork(r, pins);
    // (places on an island of their own get no road over the sea)
    assert.ok(net.roads.length <= pins.length - 1 && net.roads.length >= 1);
    bridges += net.bridges.length;
    for (const b of net.bridges) assert.equal(r.water[cell(b.x, b.y)], 2, 'a bridge is over a river');
    // A place dragged out to sea.
    let sea: { x: number; y: number } | null = null;
    for (let y = 1; y < REGION.h && !sea; y += 2) for (let x = 1; x < REGION.w && !sea; x += 2) if (!r.biome[cell(x, y)]) sea = { x, y };
    if (sea) assert.equal(regionNetwork(r, [...pins, sea]).roads.length, net.roads.length);
  }
  assert.ok(bridges > 0, 'some roads cross rivers on bridges');
});

test('borders run between the lands, inland', () => {
  let n = 0;
  for (const seed of SEEDS) {
    const r = generateRegion(seed);
    for (const line of r.borders) for (const p of line) assert.ok(r.biome[cell(p.x, p.y)] > 0, 'a border is on land');
    n += r.borders.length;
  }
  assert.ok(n > 0);
});

test('suggestBiome: the country where a new place is pinned', () => {
  const r = generateRegion(12345);
  for (let k = 0; k < 8; k++) {
    const p = defaultPin(k);
    assert.equal(suggestBiome(r, p), biomeAt(r, p.x, p.y));
  }
  // On a river: the country beside it.
  for (const river of r.rivers) {
    const p = river[Math.floor(river.length / 3)];
    if (isLand(r, p.x, p.y) || !r.biome[cell(p.x, p.y)]) continue;
    const b = suggestBiome(r, p);
    const near = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => ({ x: p.x + dx * 2, y: p.y + dy * 2 }))).filter((q) => isLand(r, q.x, q.y));
    if (near.length) assert.ok(REGION_BIOMES.includes(b));
  }
  // Out at sea: coast.
  for (let y = 1; y < REGION.h; y += 4) for (let x = 1; x < REGION.w; x += 4) if (r.seaDist[cell(x, y)] > 3) assert.equal(suggestBiome(r, { x, y }), 'coast');
});
