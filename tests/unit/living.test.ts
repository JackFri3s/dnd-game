// The living place (board/living/life.ts), minute by minute, without a screen: nothing shows where
// the party can't look, the night has its own life, and rain stays out of the houses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Texture } from 'pixi.js';
import type { Alive } from '../../client/src/board/living/ground.ts';

const brush = (): unknown =>
  new Proxy(() => undefined, {
    get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : brush()),
    set: () => true,
    apply: () => brush(),
  });
Object.assign(globalThis, { document: { createElement: () => ({ width: 0, height: 0, getContext: brush }) } });
const { Stage } = await import('../../client/src/board/fx/stage.ts');
const { Life } = await import('../../client/src/board/living/life.ts');
const { Pace } = await import('../../client/src/board/living/living.ts');
type Now = Parameters<InstanceType<typeof Life>['draw']>[0];

const pic = { width: 64, height: 64 } as Texture;
const at = (x: number, y: number) => ({ x, y });
const place = {
  chimneys: [{ ...at(10, 10), house: {}, busy: 1 }],
  lamps: [at(20, 10)],
  trees: [{ ...at(30, 10), r: 3 }, { ...at(34, 16), r: 2 }],
  hens: [{ ...at(12, 20), a: 0, pic: { w: 0.4, h: 0.6 }, spots: [at(12, 20), at(13, 20)] }],
  birds: [{ ground: at(22, 22), from: { ...at(30, 10), r: 3 }, to: { ...at(34, 16), r: 2 } }],
  dusk: [at(25, 6), at(27, 7), at(29, 15), at(14, 25)],
  cats: [{ ...at(6, 25), a: 0, pic: { w: 0.5, h: 0.7 }, spots: [at(6, 25), at(7, 25)] }],
  folk: [{ ...at(36, 25), a: 0, pic: { w: 1, h: 1 }, key: '36,25' }, { ...at(36, 5), a: 0, pic: { w: 1, h: 1 }, key: '36,5', anvil: at(37, 5) }],
  flames: [{ ...at(6, 5), kind: 'hearth', inside: true }, { ...at(8, 5), kind: 'candle', inside: true }],
  drift: null,
} as unknown as Alive;

/** Two minutes of it: everything that was put on the map, and where (squares). */
function live(o: Partial<Now> = {}, land: Partial<Alive> = {}) {
  const S = new Stage({ get: () => pic, light: pic });
  S.most = 5000;
  const put: { layer: string; x: number; y: number }[] = [];
  const s = S.s.bind(S);
  S.s = (layer, name, x, y, look) => {
    if ((look.a ?? 1) > 0.004 && layer !== 'shadow') put.push({ layer, x: x / 60, y: y / 60 });
    s(layer, name, x, y, look);
  };
  const life = new Life(S, { ...place, ...land });
  life.hens = [pic];
  life.cats = [pic];
  life.folk = [pic, pic];
  let lights = 0;
  for (let t = 100; t < 220; t += 0.25) {
    life.draw({ t, view: { x0: 0, y0: 0, x1: 40, y1: 30 }, lamps: 0, shadow: { dx: 0.5, dy: -0.3, alpha: 0.5 }, night: false, rain: 0, sees: () => true, light: () => 0xffffff, fires: [], panes: [], open: [], folk: [], gone: new Set<string>(), much: 1, smoke: null, ...o });
    lights += S.lights.length;
  }
  S.destroy();
  return { put, lights };
}

test('nothing lives where the party cannot look: no smoke, light, animal or leaf', () => {
  for (const o of [{}, { lamps: 1, night: true, panes: [at(15, 15)], fires: [{ ...at(16, 8), r: 6 }] }]) {
    assert.ok(live(o).put.length > 1000, 'it is lively when seen');
    const dark = live({ ...o, sees: () => false });
    assert.equal(dark.put.length, 0);
    assert.equal(dark.lights, 0);
  }
  // (seen one half only: nothing shows in the other)
  const half = live({ sees: (p) => p.x < 24 }).put;
  assert.ok(half.length > 0 && half.filter((p) => p.x > 24 + 6).length === 0, 'only smoke drifts a little past what is known');
});

test('animals show only while someone sees them, not from memory', () => {
  const remembered = live({ sees: (_, now) => !now }).put;
  assert.ok(remembered.length > 0);
  assert.ok(!remembered.some((p) => Math.hypot(p.x - 12.5, p.y - 20) < 1.2 && p.layer === 'low' && p.y > 19.5), 'no hen');
  assert.ok(!remembered.some((p) => p.layer === 'over'), 'no bird');
});

test('birds fly up from whoever comes near, and nobody is out at night but fireflies', () => {
  const down = (o: Partial<Now>) => live(o).put.filter((p) => p.layer === 'over' && Math.hypot(p.x - 22, p.y - 22) < 1.3).length;
  assert.ok(down({ folk: [at(23, 22)] }) < down({}) / 2);
  const night = live({ night: true, lamps: 1 }).put;
  assert.ok(!night.some((p) => p.layer === 'over'));
  assert.ok(night.some((p) => p.layer === 'fx' && Math.hypot(p.x - 14, p.y - 25) < 2));
});

test('no rain falls into a room one looks into', () => {
  const room = [at(5, 5), at(15, 5), at(15, 15), at(5, 15)];
  const inRoom = (o: Partial<Now>) => live({ rain: 1, night: true, ...o }).put.filter((p) => p.layer === 'over' && p.x > 5 && p.x < 15 && p.y > 5 && p.y < 15).length;
  assert.ok(inRoom({}) > 100);
  assert.equal(inRoom({ open: [room] }), 0);
});

test('a slow screen steps down, comes back up later each time, and one that cannot keep up ends still', () => {
  const pace = new Pace(1000 / 30);
  const spell = (cost: number, n = 1) => {
    let gone = false;
    for (let i = 0; i < 24 * n; i++) gone = pace.frame(cost) || gone;
    return gone;
  };
  const full = pace.every;
  spell(100);
  assert.ok(pace.every > full);
  spell(10, 9);
  assert.ok(pace.every > full, 'not back at once');
  spell(10);
  assert.equal(pace.every, full);
  spell(100);
  spell(10, 19);
  assert.ok(pace.every > full, 'the next try waits twice as long');
  spell(10);
  assert.equal(pace.every, full);
  assert.equal(spell(100, 4), false);
  assert.ok(pace.plain);
  assert.equal(spell(100), true);
});

const near = (put: { x: number; y: number }[], x: number, y: number, r = 1) => put.filter((p) => Math.hypot(p.x - x, p.y - y) < r).length;

test('what is under a roof shows only while one looks in', () => {
  assert.equal(near(live({ night: true }).put, 6, 5, 0.9), 0);
  const roof = [at(4, 3), at(10, 3), at(10, 7), at(4, 7)];
  assert.ok(near(live({ night: true, open: [roof] }).put, 6, 5, 0.9) > 100);
});

test('a villager works where they stand, holds still from memory, and is gone once brought to life', () => {
  const where = (o: Partial<Now>) => new Set(live(o).put.filter((p) => p.layer === 'low' && Math.hypot(p.x - 36, p.y - 25) < 0.5).map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`)).size;
  assert.ok(where({}) > 10, 'busy');
  assert.equal(where({ sees: (_, now) => !now }), 1, 'remembered: still');
  assert.equal(where({ gone: new Set(['36,25']) }), 0);
  assert.ok(near(live({}).put.filter((p) => p.layer === 'fx'), 37, 5) > 20, 'sparks at the anvil');
});

test('snow blows over open ground, and not where nobody has looked', () => {
  const snow = { drift: 'snow' } as const;
  assert.ok(live({ night: true }, snow).put.length - live({ night: true }).put.length > 500);
  assert.equal(live({ sees: () => false }, snow).put.length, 0);
});
