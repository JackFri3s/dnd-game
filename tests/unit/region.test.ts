// The regional (travel) map: made from a seed, the same every time; land where places are
// pinned; rivers that reach the sea; names on the map; roads between places.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BIOMES } from '../../shared/biomes.ts';
import { REGION_BIOMES, biomeAt, generateRegion, isLand, regionRoads } from '../../shared/region.ts';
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
