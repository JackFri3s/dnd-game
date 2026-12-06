// Difficult terrain: rubble, mud, rivers (not bridges) and spells like Web cost double,
// square by square (a square is difficult when its centre is).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { difficultSquare } from '../../shared/terrain.ts';
import { findRoute } from '../../shared/grid.ts';
import type { Feature } from '../../shared/places.ts';
import type { Area } from '../../shared/protocol.ts';

const place = (features: Feature[]) => ({ features });
// A lane one square wide, so there is no way round.
const lane = { w: 10, h: 1 };
const a = { x: 0.5, y: 0.5 };
const b = { x: 6.5, y: 0.5 }; // 6 squares, 30 ft
const feet = (features: Feature[], areas: Area[] = []) => findRoute({ board: lane, difficult: difficultSquare(place(features), areas) }, a, b)!.squares * 5;

test('open ground: 5 ft a square', () => assert.equal(feet([]), 30));
test('through rubble: its squares cost double', () => {
  assert.equal(feet([{ t: 'debris', x: 3, y: 0.5, r: 1 }]), 40);
});
test('wading a river is difficult, a bridge is not', () => {
  const river: Feature = { t: 'water', pts: [{ x: 3, y: -10 }, { x: 3, y: 10 }], w: 2 };
  assert.equal(feet([river]), 40);
  const bridge: Feature = { t: 'bridge', a: { x: 1, y: 0.5 }, b: { x: 5, y: 0.5 }, w: 1.5 };
  assert.equal(feet([river, bridge]), 30);
});
test('a Web spell makes its squares difficult', () => {
  const web = { id: 'w', tokenId: null, placedBy: 'x', label: 'Web', shape: 'cube', sizeFt: 20, rangeFt: 60, origin: { x: -20, y: 0 }, target: { x: 6, y: 0 }, at: 0 } as Area;
  // The cube covers squares 4 to 7: 4, 5 and 6 are on the way.
  assert.equal(feet([], [web]), 45);
  assert.equal(feet([], [{ ...web, label: 'Fireball' }]), 30);
});
