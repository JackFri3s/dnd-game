import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepSame } from '../../client/src/keepSame.ts';

test('keepSame keeps the parts that did not change', () => {
  const prev = { a: { x: 1 }, b: [{ id: 't1', x: 2 }, { id: 't2', x: 3 }], c: 'hi', d: { e: [1, 2] } };
  const next = JSON.parse(JSON.stringify(prev));
  next.b[1].x = 4;
  const out = keepSame(prev, next);
  assert.deepEqual(out, next);
  assert.equal(out.a, prev.a);
  assert.equal(out.d, prev.d);
  assert.notEqual(out.b, prev.b);
  assert.equal(out.b[0], prev.b[0]);
  assert.notEqual(out.b[1], prev.b[1]);
  assert.equal(keepSame(prev, JSON.parse(JSON.stringify(prev))), prev);
});

test('keepSame notices keys that come and go, and type changes', () => {
  const prev: Record<string, unknown> = { a: 1, b: { c: 2 } };
  const gone = keepSame(prev, { a: 1 });
  assert.notEqual(gone, prev);
  assert.deepEqual(gone, { a: 1 });
  const added = keepSame(prev, { a: 1, b: { c: 2 }, z: undefined });
  assert.notEqual(added, prev);
  assert.equal(added.b, prev.b);
  assert.deepEqual(keepSame([1, 2], { 0: 1, 1: 2 }), { 0: 1, 1: 2 });
  assert.deepEqual(keepSame({ a: [1] }, { a: null }), { a: null });
  assert.deepEqual(keepSame([1, 2, 3], [1, 2]), [1, 2]);
});

test('keepSame keeps the other items when one is taken out of or put into a list', () => {
  const prev = [{ a: 1 }, { a: 2 }, { a: 3 }, { a: 4 }];
  const out = keepSame(prev, JSON.parse(JSON.stringify([prev[0], prev[1], prev[3]])));
  assert.deepEqual(out, [{ a: 1 }, { a: 2 }, { a: 4 }]);
  assert.equal(out[0], prev[0]);
  assert.equal(out[1], prev[1]);
  assert.equal(out[2], prev[3]);
  const grown = keepSame(prev, JSON.parse(JSON.stringify([prev[0], { a: 9 }, ...prev.slice(1)])));
  assert.deepEqual(grown, [{ a: 1 }, { a: 9 }, { a: 2 }, { a: 3 }, { a: 4 }]);
  assert.equal(grown[0], prev[0]);
  assert.equal(grown[4], prev[3]);
  assert.equal(grown[2], prev[1]);
});
