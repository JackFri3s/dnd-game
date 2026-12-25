import assert from 'node:assert/strict';
import test from 'node:test';
import { spareSpot } from '../../shared/aim.ts';
import { areaSquares, inAreaSquares } from '../../shared/geometry.ts';

const at = (x: number, y: number) => ({ x: x + 0.5, y: y + 0.5 });
const ball = { shape: 'sphere' as const, sizeFt: 20 };

test('a Fireball moves just enough to spare a friend and still catch everyone else', () => {
  const caster = at(0, 0);
  const mira = at(6, 0);
  const goblins = [at(10, 0), at(11, 1), at(12, 0)];
  const better = spareSpot(ball, caster, { x: 10, y: 0 }, 150, 1, [mira], goblins);
  assert.ok(better && better.move !== 'turn');
  assert.equal(better.foes, 3);
  assert.equal(better.move.way, 'right');
  const squares = areaSquares(ball, caster, better.target, 150);
  assert.ok(!inAreaSquares(squares, mira));
  assert.ok(goblins.every((g) => inAreaSquares(squares, g)));
});

test('when not everyone can be caught, the most enemies win', () => {
  const better = spareSpot(ball, at(0, 0), { x: 10, y: 0 }, 150, 1, [at(10, 0)], [at(9, 0), at(13, 0), at(14, 1)]);
  assert.equal(better?.foes, 2);
});

test('no way around: a friend in the middle of the only enemy, or out of range', () => {
  assert.equal(spareSpot(ball, at(0, 0), { x: 10, y: 0 }, 150, 1, [at(10, 0)], [at(10, 0)]), null);
  assert.equal(spareSpot(ball, at(0, 0), { x: 6, y: 0 }, 30, 1, [at(6, 0)], [at(10, 0)]), null);
});

test('a cone is turned, never moved', () => {
  const better = spareSpot({ shape: 'cone', sizeFt: 15 }, at(0, 0), at(3, 0), 0, 1, [at(2, 1)], [at(2, 0)]);
  assert.equal(better?.move, 'turn');
  assert.equal(better?.foes, 1);
});
