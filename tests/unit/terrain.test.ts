// Difficult terrain: rubble, mud, rivers (not bridges) and spells like Web cost double.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveCostFt } from '../../shared/terrain.ts';
import type { Feature } from '../../shared/places.ts';
import type { Area } from '../../shared/protocol.ts';

const place = (features: Feature[]) => ({ features });
const a = { x: 0, y: 0 };
const b = { x: 6, y: 0 }; // 30 ft

test('open ground: feet as walked', () => assert.equal(Math.round(moveCostFt(place([]), [], a, b).feet), 30));
test('through rubble: the rough part costs double', () => {
  const c = moveCostFt(place([{ t: 'debris', x: 3, y: 0, r: 1 }]), [], a, b);
  assert.equal(Math.round(c.feet), 40);
  assert.ok(c.difficult);
});
test('wading a river is difficult, a bridge is not', () => {
  const river: Feature = { t: 'water', pts: [{ x: 3, y: -10 }, { x: 3, y: 10 }], w: 2 };
  assert.equal(Math.round(moveCostFt(place([river]), [], a, b).feet), 40);
  const bridge: Feature = { t: 'bridge', a: { x: 1, y: 0 }, b: { x: 5, y: 0 }, w: 1.5 };
  assert.equal(Math.round(moveCostFt(place([river, bridge]), [], a, b).feet), 30);
});
test('a Web spell makes its area difficult', () => {
  const web = { id: 'w', tokenId: null, placedBy: 'x', label: 'Web', shape: 'cube', sizeFt: 20, rangeFt: 60, origin: { x: -20, y: 0 }, target: { x: 6, y: 0 }, at: 0 } as Area;
  assert.ok(moveCostFt(place([]), [web], a, b).difficult);
  assert.ok(!moveCostFt(place([]), [{ ...web, label: 'Fireball' }], a, b).difficult);
});
