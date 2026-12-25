import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carryCode, giveCarry, takeCarry } from '../../worker/room/carry.ts';

const MIN = 60_000;

test('a code works once', () => {
  const first = takeCarry(giveCarry(undefined, 'ana', 'ABCDEF', 0), 'ABCDEF', MIN);
  assert.equal(first.memberId, 'ana');
  assert.equal(takeCarry(first.left, 'ABCDEF', MIN).memberId, null);
});

test('a code is good for ten minutes', () => {
  const carry = giveCarry(undefined, 'ana', 'ABCDEF', 0);
  assert.equal(takeCarry(carry, 'ABCDEF', 10 * MIN - 1).memberId, 'ana');
  assert.equal(takeCarry(carry, 'ABCDEF', 10 * MIN).memberId, null);
});

test('a new code replaces your older one, not someone else\'s', () => {
  let carry = giveCarry(undefined, 'ana', 'AAAAAA', 0);
  carry = giveCarry(carry, 'bo', 'BBBBBB', 0);
  carry = giveCarry(carry, 'ana', 'CCCCCC', 0);
  assert.equal(takeCarry(carry, 'AAAAAA', 1).memberId, null);
  assert.equal(takeCarry(carry, 'BBBBBB', 1).memberId, 'bo');
  assert.equal(takeCarry(carry, 'CCCCCC', 1).memberId, 'ana');
});

test('guessing voids every code', () => {
  let carry = giveCarry(undefined, 'ana', 'ABCDEF', 0);
  for (let i = 0; i < 10; i++) carry = takeCarry(carry, 'QQQQQQ', 1).left;
  assert.equal(takeCarry(carry, 'ABCDEF', 1).memberId, null);
});

test('codes are six readable letters and differ', () => {
  const codes = Array.from({ length: 200 }, carryCode);
  for (const c of codes) assert.match(c, /^[A-HJ-NP-Z]{6}$/);
  assert.equal(new Set(codes).size, 200);
});
