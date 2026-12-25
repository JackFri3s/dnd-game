// Snow and desert country: the pictures made over (coat.ts) and what grows there (climate.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { coatPixels } from '../../client/src/board/coat.ts';
import { climateOf, dressDecor, dressLayers, dressTexture, dressTree, snowCaps, spriteCoat } from '../../client/src/map/climate.ts';
import { roofSnowOf, roofSnowPixels, roofSnowSrc } from '../../client/src/board/roof-snow.ts';
import { desertColour, dyeAt } from '../../client/src/map/desert-colour.ts';
import { generatePlace } from '../../shared/generate.ts';
import { pointInPoly } from '../../shared/shapes.ts';
import type { Layer, Spot } from '../../client/src/map/art.ts';

/** A green picture: dark on the left, light on the right, see-through in its first row. */
function leafy(n: number) {
  const p = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = 0.15 + (0.85 * x) / n;
      p.set([70 * k, 130 * k, 50 * k, y ? 255 : 0], (y * n + x) * 4);
    }
  return p;
}
type Pt = { x: number; y: number };
const spot = (key: string, x: number, y: number): Spot => ({ group: 'decor', keys: [key], x, y, w: 1, h: 1, a: 0 });

test('snow lies on the light side of a picture and leaves its outline, its gaps and its shape', () => {
  const n = 64;
  const p = leafy(n);
  coatPixels(p, n, n, 'snow', 3, 3);
  const mean = (x0: number, x1: number, c: number) => {
    let t = 0;
    for (let y = 1; y < n; y++) for (let x = x0; x < x1; x++) t += p[(y * n + x) * 4 + c];
    return t / ((n - 1) * (x1 - x0));
  };
  assert.ok(mean(48, 64, 0) > 130, 'light parts are snowy');
  assert.ok(mean(0, 8, 0) < mean(48, 64, 0) - 50, 'dark parts stay darker');
  assert.ok(mean(48, 64, 2) >= mean(48, 64, 1) - 1, 'nothing green is left where the snow lies');
  assert.equal(p[3], 0, 'see-through stays see-through');
});

test('coats are the same every time (every screen shows the same map)', () => {
  for (const coat of ['snow', 'dusted', 'snowroof', 'snowfield', 'frost', 'withered', 'dry', 'sandy', 'clay', 'furrow', 'faded', 'fir', 'rime', 'sunlit', 'trodden', 'crop', 'ripe', 'icy', 'meadow', 'tilled', 'leafy', 'daylit', 'cloth-linen', 'fir~3'] as const) {
    const [a, b] = [leafy(32), leafy(32)];
    coatPixels(a, 32, 32, coat, 5, 5);
    coatPixels(b, 32, 32, coat, 5, 5);
    assert.deepEqual(a, b, coat);
    assert.notDeepEqual(a, leafy(32), coat);
  }
});

test('a coated tile still joins up with itself', () => {
  const n = 128;
  const p = new Uint8ClampedArray(n * n * 4).fill(140);
  for (let i = 3; i < p.length; i += 4) p[i] = 255;
  coatPixels(p, n, n, 'frost', 5, 5);
  const jump = (x0: number, x1: number) => {
    let t = 0;
    for (let y = 0; y < n; y++) t += Math.abs(p[(y * n + x0) * 4] - p[(y * n + x1) * 4]);
    return t / n;
  };
  assert.ok(jump(n - 1, 0) < 3 * Math.max(1, jump(63, 64), jump(30, 31)), 'no seam between one tile and the next');
});

test('only what is out of doors is dressed for its country', () => {
  assert.equal(climateOf({ kind: 'village', context: { biome: 'snow' } }), 'snow');
  assert.equal(climateOf({ kind: 'wild', context: { biome: 'desert' } }), 'desert');
  assert.equal(climateOf({ kind: 'building', context: { biome: 'snow' } }), null);
  assert.equal(climateOf({ kind: 'village', context: { biome: 'woodland' } }), 'green');
  assert.equal(climateOf({ kind: 'wild' }), 'green', 'older places are woodland');
  assert.equal(climateOf({ kind: 'cave', context: { biome: 'woodland' } }), null);
  assert.equal(climateOf({ kind: 'village', context: { biome: 'volcanic' } }), null);
  const spots = [spot('flowers', 1, 1), spot('bush', 2, 2)];
  const layers: Layer[] = [{ d: 'M0,0', className: 'v-porch', tex: 'floor:planks' }];
  assert.equal(dressDecor(null, 1, spots), spots);
  assert.equal(dressLayers(null, layers), layers);
  assert.deepEqual(dressTexture(null, 'ground:grass'), ['ground:grass']);
  assert.equal(spriteCoat(null, 'tree'), undefined);
});

test('nothing green grows in the snow or the desert', () => {
  const spots = ['flowers', 'flower-small', 'leaves', 'crop', 'fern', 'tuft', 'grass', 'bush'].flatMap((k) => Array.from({ length: 40 }, (_, i) => spot(k, i * 1.7, i * 0.9)));
  for (const climate of ['snow', 'desert'] as const) {
    const left = dressDecor(climate, 7, spots);
    assert.ok(left.length > 20 && left.length < spots.length);
    for (const s of left) {
      assert.ok(!['flowers', 'flower-small', 'leaves', 'fern'].includes(s.keys[0]), `${s.keys[0]} in the ${climate}`);
      assert.ok(spriteCoat(climate, s.keys[0]), `${s.keys[0]} keeps its green in the ${climate}`);
    }
    assert.deepEqual(dressDecor(climate, 7, spots), left);
  }
});

test('snow lies along fences and walls, in the snow only', () => {
  const layers: Layer[] = [{ d: 'M0,0L4,0', className: 'w-outline w-fence', width: 0.24, when: 'tex' }, { d: 'M0,0', className: 'w-outline w-wood', width: 1 }];
  assert.equal(snowCaps('snow', layers).length, 2);
  assert.equal(snowCaps('desert', layers).length, 0);
});

test('a coat asked for with the sun is brighter on the sunny side', () => {
  const n = 64;
  const p = new Uint8ClampedArray(n * n * 4).fill(120);
  coatPixels(p, n, n, 'faded~0', 3, 3);
  assert.ok(p[(32 * n + 54) * 4] > p[(32 * n + 10) * 4] + 20);
});

test('leafy trees stand bare in the snow, and nowhere else', () => {
  const tree = { ...spot('tree', 3, 4), group: 'tree' as const };
  assert.equal(dressTree(null, 1, tree), tree);
  assert.equal(dressTree('green', 1, tree), tree);
  assert.ok(['tree', 'tree-palm'].includes(dressTree('desert', 1, tree).keys[0]));
  assert.deepEqual(dressTree('snow', 1, tree).keys, ['tree-dead']);
});

test('snow on a roof is told to the painter in words, and is the same every time', () => {
  const roof = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 0, y: 4 }];
  const spec = { seed: 5, x: 0, y: 0, w: 6, h: 4, faces: [{ poly: roof, eave: [roof[3], roof[2]] as [Pt, Pt], dir: { x: 0, y: 1 } }], warm: [], sun: { x: 0, y: 1 } };
  const told = roofSnowOf(roofSnowSrc(spec));
  assert.deepEqual(told, spec);
  assert.equal(roofSnowOf('/art/a.webp'), null);
  const made = roofSnowPixels(told!);
  assert.ok(made.data.some((v, i) => i % 4 === 3 && v > 200), 'there is snow');
  assert.deepEqual(made, roofSnowPixels(told!));
});

test('a desert town gets a few cloths, clear of roofs and roads, the same on every screen', () => {
  const at = (seed: number) => generatePlace('village', seed, { description: '', mood: 'peaceful', size: 'medium', level: 1, biome: 'desert' }) as never as Parameters<typeof desertColour>[0];
  let all = 0;
  for (const seed of [3, 42, 77]) {
    const place = at(seed);
    const made = desertColour(place);
    assert.deepEqual(made, desertColour(at(seed)));
    const houses = place.features.filter((f) => f.t === 'building').length;
    assert.ok(made.shapes.length <= houses, 'a little colour, not a carnival');
    all += made.shapes.length;
    for (const q of made.shapes) {
      const mid = { x: (q[0].x + q[2].x) / 2, y: (q[0].y + q[2].y) / 2 };
      for (const f of place.features) if (f.t === 'building' && !f.parts?.some((p) => p.round)) assert.ok(!pointInPoly(mid, f.poly), `cloth on a roof (seed ${seed})`);
    }
  }
  assert.ok(all > 6, 'there is some colour');
});

test('the secret door of a desert house gives nothing away', () => {
  const place = generatePlace('village', 42, { description: '', mood: 'peaceful', size: 'medium', level: 1, biome: 'desert' }) as never as Parameters<typeof desertColour>[0];
  const wall = place.features.find((f) => f.t === 'door')!;
  const more = { ...place, features: [...place.features, { ...wall, x: 30, y: 30, secret: true } as typeof wall] };
  assert.deepEqual(desertColour(more), desertColour(place));
});

test('a dye colours pale cloth and nothing else', () => {
  const green = leafy(32);
  coatPixels(green, 32, 32, 'dye-red', 2, 2);
  assert.deepEqual(green, leafy(32));
  const linen = new Uint8ClampedArray(32 * 32 * 4).map((_, i) => [170, 160, 145, 255][i % 4]);
  coatPixels(linen, 32, 32, 'dye-red', 2, 2);
  assert.ok(linen[0] > linen[1] * 1.6);
});

test('dyes: several in one town', () => {
  const seen = new Set(Array.from({ length: 60 }, (_, i) => dyeAt(9, i * 1.3, i * 2.1)));
  assert.ok(seen.size >= 4);
});

test('dark things out in the open are lifted, their ink and light ones left alone', () => {
  const flat = (v: number) => new Uint8ClampedArray(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : i < 16 * 4 ? 4 : v));
  const [cloak, sheet] = [flat(45), flat(150)];
  coatPixels(cloak, 16, 16, 'daylit', 1, 1);
  coatPixels(sheet, 16, 16, 'daylit', 1, 1);
  assert.ok(cloak[16 * 4] > 70, 'a dark cloak shows');
  assert.ok(cloak[0] < 12, 'its outline stays');
  assert.deepEqual(sheet, flat(150));
  assert.equal(spriteCoat('green', 'furniture:townsfolk'), 'daylit');
  assert.equal(spriteCoat('snow', 'furniture:townsfolk'), 'daylit');
  assert.equal(spriteCoat(null, 'furniture:barrel'), undefined, 'indoors keeps its own light');
  assert.equal(spriteCoat('green', 'furniture:campfire'), undefined);
});
