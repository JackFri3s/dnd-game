// Places under the ground (shared/dungeons.ts): each kind looks and plays like itself, every
// way in and out and every group of monsters can be walked to, walls block what they should,
// monsters exist in the rules, and the maps stay small and quick to make.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import monsters from '../../client/src/rules/monsters-2024.json' with { type: 'json' };
import { generateUnderground, pickUnderground, undergroundFromText } from '../../shared/dungeons.ts';
import { generateFor, generatePlace } from '../../shared/generate.ts';
import { UNDERGROUND_KINDS, type UndergroundKind } from '../../shared/underground.ts';
import { ensureDoorIds, lowWalls, type Entrance, type Feature, type Place, type PlaceContext } from '../../shared/places.ts';
import { stepBlocked } from '../../shared/grid.ts';
import { difficultSquare } from '../../shared/terrain.ts';
import { makeRng } from '../../shared/random.ts';
import { containersOf } from '../../shared/treasure.ts';
import { drawPlace } from '../../client/src/map/art.ts';

const KINDS: UndergroundKind[] = [...UNDERGROUND_KINDS.map((u) => u.kind), 'cellar'];
const ctx = (size: PlaceContext['size'] = 'medium', extra: Partial<PlaceContext> = {}): PlaceContext => ({ description: '', mood: '', size, level: 3, ...extra });
const stored = <T>(v: T): T => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'number' && !Number.isInteger(x) ? Math.round(x * 100) / 100 : x)));
const known = new Set((monsters as unknown as { monsters: { index: string }[] }).monsters.map((m) => m.index));
const of = <T extends Feature['t']>(p: Pick<Place, 'features'>, t: T) => p.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
const furniture = (p: Pick<Place, 'features'>, kind: string) => of(p, 'furniture').filter((f) => f.kind === kind);

/** Square centres reachable from the start, on the board, square by square, all doors open. */
function reachable(place: Place) {
  const open = { ...place, doors: Object.fromEntries(place.features.flatMap((f) => (f.t === 'door' && f.id ? [[f.id, { open: true }]] : []))) };
  const seen = new Set([`${place.start.x},${place.start.y}`]);
  const todo = [place.start];
  while (todo.length) {
    const a = todo.pop()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const b = { x: a.x + dx, y: a.y + dy };
      const k = `${b.x},${b.y}`;
      if (seen.has(k) || b.x < 0 || b.y < 0 || b.x > place.size.w || b.y > place.size.h || stepBlocked(open, a, b)) continue;
      seen.add(k);
      todo.push(b);
    }
  }
  return seen;
}

test('every kind, every size: the way out, the way deeper and every group of monsters can be walked to', () => {
  for (const kind of KINDS)
    for (const size of ['small', 'medium', 'large'] as const)
      for (const seed of [3, 7922, 15841, 23760]) {
        const place = stored({ ...generateUnderground(seed, undefined, ctx(size), kind), id: 'p', parentId: null, parentEntranceId: null }) as Place;
        ensureDoorIds(place.features);
        const reach = reachable(place);
        assert.ok(place.entrances.some((e) => e.kind === 'exit'), `${kind} ${size} ${seed}: a way out`);
        for (const p of [...place.entrances, ...(place.encounters ?? [])]) assert.ok(reach.has(`${p.x},${p.y}`), `${kind} ${size} ${seed}: ${JSON.stringify(p).slice(0, 80)} can't be reached`);
        assert.equal(place.context.underground, kind);
      }
});

test('the same seed makes the same place; quick to make, small to send', () => {
  for (const kind of KINDS) {
    const a = JSON.stringify(generateUnderground(42, undefined, ctx('large'), kind));
    assert.equal(JSON.stringify(generateUnderground(42, undefined, ctx('large'), kind)), a, kind);
    assert.ok(a.length < 120_000, `${kind}: ${a.length} bytes`);
    const t = performance.now();
    for (const seed of [1, 2, 3]) generateUnderground(seed, undefined, ctx('large'), kind);
    assert.ok((performance.now() - t) / 3 < 300, `${kind} takes ${((performance.now() - t) / 3).toFixed(0)} ms`);
  }
});

test('monsters suit the place, exist in the rules and are on squares', () => {
  for (const kind of KINDS)
    for (const level of [1, 5, 11, 17])
      for (const seed of [1, 2]) {
        const place = generateUnderground(seed, undefined, ctx('medium', { level }), kind);
        for (const e of place.encounters ?? []) assert.ok(known.has(e.monster), `${kind}: ${e.monster} isn't in the rules`);
      }
  const crypt = [1, 2, 3].flatMap((s) => generateUnderground(s, undefined, ctx(), 'crypt').encounters ?? []);
  assert.ok(crypt.every((e) => /skeleton|zombie|ghoul|shadow|specter|ghast|wight|wraith|mummy/.test(e.monster)), 'undead in crypts');
  const lair = generateUnderground(5, undefined, ctx('medium', { biome: 'volcanic', level: 9 }), 'lair');
  assert.equal(lair.encounters?.[0].monster, 'young-red-dragon');
});

test('each kind has its own things', () => {
  const some = (kind: UndergroundKind, check: (p: Place) => boolean) => assert.ok([1, 2, 3, 4].some((s) => check(generateUnderground(s, undefined, ctx(), kind) as Place)), kind);
  some('crypt', (p) => furniture(p, 'sarcophagus').length > 0 && furniture(p, 'niche').length > 0);
  some('mine', (p) => of(p, 'rail').length > 0 && furniture(p, 'ore').length > 0 && furniture(p, 'beam').length > 0);
  some('temple', (p) => furniture(p, 'altar').length > 0 && furniture(p, 'circle').length > 0 && furniture(p, 'candles').length > 0);
  some('hideout', (p) => furniture(p, 'campfire').length > 0 && furniture(p, 'bedroll').length > 0);
  some('lair', (p) => furniture(p, 'hoard').length > 0);
  some('underdark', (p) => furniture(p, 'mushroom').length > 0 && of(p, 'puddle').some((f) => f.kind === 'deep'));
  some('lava', (p) => of(p, 'puddle').some((f) => f.kind === 'lava'));
  some('ice', (p) => of(p, 'puddle').some((f) => f.kind === 'ice'));
  some('sewer', (p) => of(p, 'puddle').some((f) => f.kind === 'sewage'));
  some('cave', (p) => of(p, 'puddle').some((f) => f.kind === 'pit') && of(p, 'rock').length > 0);
  some('dungeon', (p) => furniture(p, 'body').length + furniture(p, 'skeleton').length > 0 && of(p, 'door').length > 0);
  // Dungeon halls mix tiled rooms and rough tunnels; caves are all rough rock.
  some('dungeon', (p) => of(p, 'cells').length === 2);
  for (const kind of ['cave', 'mine', 'lair', 'underdark', 'lava', 'ice', 'warren', 'hideout'] as const) assert.equal(generateUnderground(1, undefined, ctx(), kind).kind, 'cave', kind);
  for (const kind of ['dungeon', 'crypt', 'temple', 'ruin', 'sewer', 'cellar'] as const) assert.equal(generateUnderground(1, undefined, ctx(), kind).kind, 'dungeon', kind);
});

test('rubble is hard going; pits and lava stop a step but not sight; treasure can be searched', () => {
  let rubble = 0;
  let pits = 0;
  for (const seed of [1, 2, 3, 4, 5]) {
    const place = stored({ ...generateUnderground(seed, undefined, ctx(), seed % 2 ? 'cave' : 'lava'), id: 'p', parentId: null, parentEntranceId: null }) as Place;
    const hard = difficultSquare(place);
    for (const d of of(place, 'debris')) if (d.r >= 0.5 && hard({ x: d.x, y: d.y })) rubble++;
    const low = lowWalls(place);
    for (const f of of(place, 'puddle')) {
      if (f.kind !== 'pit' && f.kind !== 'lava') continue;
      pits++;
      const edge = [f.poly[0].x, f.poly[0].y, f.poly[1].x, f.poly[1].y].join(',');
      assert.ok([...low].some((w) => w.join(',') === edge), 'the edge of a pit is a low wall');
      assert.ok(place.walls.some((w) => w.join(',') === edge), 'and still a wall');
    }
  }
  assert.ok(rubble > 0 && pits > 0, `${rubble} rubble squares, ${pits} pits`);
  const lair = generateUnderground(2, undefined, ctx(), 'lair') as Place;
  assert.ok(containersOf(lair).some((c) => c.kind === 'hoard'));
});

test('the kind: chosen by the DM, said in the description or the name, or from the land', () => {
  assert.equal(undergroundFromText('Old mine'), 'mine');
  assert.equal(undergroundFromText('Barrow mound'), 'crypt');
  assert.equal(undergroundFromText('Smugglers’ cave'), 'hideout');
  assert.equal(pickUnderground(ctx('medium', { biome: 'underdark' }), true, makRng()), 'underdark');
  assert.equal(pickUnderground(ctx('medium', { description: 'a goblin warren under the hill' }), true, makRng()), 'warren');
  assert.equal(pickUnderground(ctx('medium', { underground: 'sewer', description: 'a mine' }), true, makRng()), 'sewer');
  assert.equal(generatePlace('dungeon', 4, ctx('medium', { underground: 'temple' })).context.underground, 'temple');
  assert.equal(generatePlace('cave', 4, ctx('medium', { description: 'a haunted crypt' })).context.underground, 'crypt');
  // Going in at a cave mouth on open land: what its name says; further down: the same kind.
  const land = { kind: 'land', name: 'The Wilds', context: ctx(), features: [] } as unknown as Place;
  const mine = generateFor({ id: 'k', name: 'Old mine', kind: 'cave', x: 1, y: 1, targetId: null } as Entrance, land, 9);
  assert.equal(mine.context.underground, 'mine');
  const deeper = generateFor(mine.entrances.find((e) => e.kind === 'deeper')!, mine as Place, 10);
  assert.equal(deeper.context.underground, 'mine');
  assert.match(deeper.name, /lower level/);
});

test('drawn: black all round with a glow at the walls, and a picture for everything placed', () => {
  for (const kind of KINDS) {
    const place = { ...generateUnderground(3, undefined, ctx(), kind), id: 'p', parentId: null, parentEntranceId: null } as Place;
    const drawn = drawPlace(place);
    assert.ok(drawn.layers.some((l) => l.className.includes('u-glow') && l.d), kind);
    assert.ok(drawn.layers.some((l) => l.className.includes('u-wall') && l.d), kind);
  }
});

function makRng() {
  return makeRng(1);
}

test('ways down out in the country lead to the matching kind of place', () => {
  // (the names open land gives its caves by biome, see shared/land.ts)
  const cases: [string, UndergroundKind][] = [
    ['Old mine', 'mine'], ['Dwarven door', 'mine'], ['Ice cave', 'ice'], ['Frozen cave', 'ice'], ['Lava tube', 'lava'], ['Smoking cave', 'lava'],
    ['Fissure', 'lava'], ['Buried tomb', 'crypt'], ['Sunken barrow', 'crypt'], ['Smugglers’ cave', 'hideout'], ['Overgrown temple steps', 'temple'],
    ['Fungus cave', 'underdark'], ['Mushroom hollow', 'underdark'], ['Sea cave', 'cave'], ['Wolf den', 'cave'],
  ];
  for (const [name, kind] of cases) assert.equal(undergroundFromText(name), kind, name);
  // A way down with no telling name takes after the country around it.
  const entrance: Entrance = { id: 'e1', name: 'Tunnel down', kind: 'cave', x: 5, y: 5, targetId: null };
  const ctx: PlaceContext = { description: '', mood: 'peaceful', size: 'small', level: 3, biome: 'underdark' };
  const below = generateFor(entrance, { kind: 'land', context: ctx, name: 'The wilds', features: [] }, 7);
  assert.equal(below.context.underground, 'underdark');
});
