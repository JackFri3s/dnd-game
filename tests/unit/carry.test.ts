import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carryCode, giveCarry, takeCarry } from '../../worker/room/carry.ts';

const MIN = 60_000;

test('a code works once', () => {
  const first = takeCarry(giveCarry(undefined, { memberId: 'ana', from: 'ana-phone' }, 'ABCDEF', 0), 'ABCDEF', MIN);
  assert.equal(first.who?.memberId, 'ana');
  assert.equal(takeCarry(first.left, 'ABCDEF', MIN).who, null);
});

test('a code is good for ten minutes', () => {
  const carry = giveCarry(undefined, { memberId: 'ana', from: 'ana-phone' }, 'ABCDEF', 0);
  assert.equal(takeCarry(carry, 'ABCDEF', 10 * MIN - 1).who?.memberId, 'ana');
  assert.equal(takeCarry(carry, 'ABCDEF', 10 * MIN).who, null);
});

test('a new code replaces your older one, not someone else\'s', () => {
  let carry = giveCarry(undefined, { memberId: 'ana', from: 'ana-phone' }, 'AAAAAA', 0);
  carry = giveCarry(carry, { memberId: 'bo', from: 'bo-phone' }, 'BBBBBB', 0);
  carry = giveCarry(carry, { memberId: 'ana', from: 'ana-phone' }, 'CCCCCC', 0);
  assert.equal(takeCarry(carry, 'AAAAAA', 1).who, null);
  assert.equal(takeCarry(carry, 'BBBBBB', 1).who?.memberId, 'bo');
  assert.equal(takeCarry(carry, 'CCCCCC', 1).who?.memberId, 'ana');
});

test('someone else\'s wrong tries leave a code alone (they are counted per visitor)', () => {
  let carry = giveCarry(undefined, { memberId: 'ana', from: 'ana-phone' }, 'ABCDEF', 0);
  for (let i = 0; i < 50; i++) carry = takeCarry(carry, 'QQQQQQ', 1).left;
  assert.deepEqual(takeCarry(carry, 'ABCDEF', 1).who, { memberId: 'ana', from: 'ana-phone' });
});

test('codes are six readable letters and differ', () => {
  const codes = Array.from({ length: 200 }, carryCode);
  for (const c of codes) assert.match(c, /^[A-HJ-NP-Z]{6}$/);
  assert.equal(new Set(codes).size, 200);
});
