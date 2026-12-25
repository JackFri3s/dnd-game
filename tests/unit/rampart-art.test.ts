// How a town's wall is drawn (client/src/map/rampart.ts): the same on every screen, whole in every
// kind, its pictures all known to the art, and nothing left lying under a tower.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openWallRoofs, rampartLayers, wallFires } from '../../client/src/map/rampart.ts';
import { MAP_THINGS, monsterKey } from '../../shared/art.ts';
import { generatePlace } from '../../shared/generate.ts';
import type { Rampart } from '../../shared/rampart.ts';
import { pointInPoly, rect } from '../../shared/shapes.ts';

const make = (kind: 'town' | 'village', size: 'small' | 'medium' | 'large', description: string, seed: number, biome?: 'snow' | 'desert') => {
  const place = generatePlace(kind, seed, { description, mood: '', size, level: 1, biome });
  const walls = place.features.filter((f): f is Rampart => f.t === 'rampart');
  assert.ok(walls.length, `${description} ${seed} should have a wall`);
  return { place, walls, drawn: rampartLayers(walls, place) };
};
const PLACES = [
  () => make('town', 'small', 'a walled town', 3),
  () => make('town', 'medium', 'a city', 7),
  () => make('village', 'large', 'palisade', 3),
  () => make('village', 'small', 'palisade', 5),
];

test('a wall is drawn the same every time', () => {
  for (const m of PLACES) assert.deepEqual(m().drawn, m().drawn);
});

test('its pictures are ones the art knows, each with a layer to go in', () => {
  const known = new Set<string>(MAP_THINGS);
  for (const m of PLACES) {
    const { drawn } = m();
    const groups = new Set([...drawn.layers, ...drawn.roofs.flatMap((r) => r.layers)].map((l) => l.art).filter(Boolean));
    for (const s of drawn.spots) {
      assert.ok(s.keys.some((k) => known.has(k) || k.startsWith('furniture:') || k === monsterKey('raven')), `${s.keys} is not in the art`);
      assert.ok(groups.has(s.group), `${s.group} has no layer`);
      assert.ok([s.x, s.y, s.w, s.h, s.a].every(Number.isFinite) && s.w > 0);
    }
    for (const l of drawn.layers) assert.ok(!/NaN|undefined/.test(l.d), l.className);
  }
});

test('nothing of the wall lies under a tower', () => {
  const { walls, drawn } = PLACES[0]();
  const towers = walls.flatMap((f) => f.towers.map((t) => rect(t.x, t.y, t.w, t.d, t.a)));
  for (const s of drawn.spots) if (/^rampart-(wall|gate)-/.test(s.group)) assert.ok(!towers.some((q) => pointInPoly(s, q)), s.group);
});

test('fires burn by the gates, and snow lies only where it snows', () => {
  for (const m of PLACES) {
    const { place, walls, drawn } = m();
    assert.ok(wallFires(place).length >= walls[0].gates.filter((g) => g.over === 'road').length);
    assert.ok(!drawn.layers.some((l) => l.className === 'v-rp-snow' && l.d));
  }
  const snowy = make('town', 'small', 'a walled town', 4, 'snow');
  // (the same wall in another country: drawn anew)
  const { place, walls } = snowy;
  const dry = rampartLayers(walls, { ...place, context: { ...place.context!, biome: 'desert' } });
  assert.ok(!dry.layers.some((l) => l.className === 'v-rp-snow' && l.d));
  assert.ok(snowy.drawn.layers.some((l) => l.className === 'v-rp-snow' && l.d));
});

test('a roof on the wall comes off for whoever stands under it, and only that one', () => {
  const { place, drawn } = make('town', 'small', 'a walled town', 1);
  assert.ok(drawn.roofs.length > 1);
  const [first] = drawn.roofs;
  const mid = { x: first.poly.reduce((s, p) => s + p.x, 0) / 4, y: first.poly.reduce((s, p) => s + p.y, 0) / 4 };
  assert.deepEqual(openWallRoofs(place, [{ ...mid, up: 15 }]), [first.id]);
  assert.deepEqual(openWallRoofs(place, [mid]), [], 'not for someone on the ground below');
  assert.equal(openWallRoofs(place, 'all').length, drawn.roofs.length);
});

test('a guard room by a city gate is shown to whoever is in it, not to those on the walk above', () => {
  const { place, drawn } = make('town', 'medium', 'a city', 7);
  const room = drawn.roofs.find((r) => r.inside)!;
  const mid = { x: room.poly.reduce((s, p) => s + p.x, 0) / 4, y: room.poly.reduce((s, p) => s + p.y, 0) / 4 };
  assert.deepEqual(openWallRoofs(place, [mid]), [room.id]);
  assert.deepEqual(openWallRoofs(place, [{ ...mid, up: 20 }]), []);
});
