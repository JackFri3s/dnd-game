import assert from 'node:assert/strict';
import { test } from 'node:test';
import { averageOf, bestMoves, isBloodied, rankMoves, whyNot, warningOf, type Move, type Situation } from '../../shared/options.ts';

const mace: Move = { id: 'mace', name: 'Mace', on: ['enemy'], cost: 'attack', rangeFt: 5, worth: 6 };
const bolt: Move = { id: 'fire-bolt', name: 'Fire Bolt', on: ['enemy'], cost: 'action', rangeFt: 120, worth: 11 };
const ray: Move = { id: 'ray', name: 'Scorching Ray', on: ['enemy'], cost: 'action', slot: { level: 2, free: [2] }, rangeFt: 120, worth: 13 };
const word: Move = { id: 'word', name: 'Healing Word', on: ['friend', 'self'], cost: 'bonus', slot: { level: 1, free: [1, 2] }, rangeFt: 60, worth: 7, heals: true };
const hold: Move = { id: 'hold', name: 'Hold Person', on: ['enemy'], cost: 'action', slot: { level: 2, free: [2] }, rangeFt: 60, worth: 9, onlyOn: { type: /humanoid/i, plural: 'Humanoids' } };
const bless: Move = { id: 'bless', name: 'Bless', on: ['friend', 'self'], cost: 'action', slot: { level: 1, free: [1] }, rangeFt: 30, worth: 6 };
const steady: Move = { id: 'stabilize', name: 'Stabilize', on: ['friend'], cost: 'action', rangeFt: 5, worth: 3, only: 'dying' };
const revive: Move = { id: 'revivify', name: 'Revivify', on: ['friend'], cost: 'action', slot: { level: 3, free: [3] }, rangeFt: 5, worth: 9, only: 'dead' };
const all = [mace, bolt, ray, word, hold, bless, steady, revive];
const at = (s: Partial<Situation>): Situation => ({ aimed: 'enemy', feet: 5, use: {}, perAction: 1, myTurn: true, target: { state: 'up' }, ...s });
const names = (s: Situation) => rankMoves(all, s).map((x) => x.move.name);

test('an enemy gets what hurts it, best first; what cannot reach comes last with the reason', () => {
  const r = rankMoves(all, at({ feet: 30, target: { state: 'up', creature: 'Fey' } }));
  assert.deepEqual(r.map((x) => x.move.name), ['Fire Bolt', 'Scorching Ray', 'Hold Person', 'Mace']);
  assert.equal(r[2].why, 'Only works on Humanoids');
  assert.equal(r[3].why, 'Too far: get within 5 ft first');
  assert.equal(r[0].why, null);
});

test('healing leads for someone hurt, a blessing for someone unhurt', () => {
  assert.deepEqual(names(at({ aimed: 'friend', target: { state: 'bloodied' } })), ['Healing Word', 'Bless']);
  assert.deepEqual(names(at({ aimed: 'friend', target: { state: 'up' } })), ['Bless', 'Healing Word']);
});

test('someone dying can be healed or steadied, the dead only brought back', () => {
  assert.deepEqual(names(at({ aimed: 'friend', target: { state: 'dying' } })), ['Healing Word', 'Stabilize']);
  assert.deepEqual(names(at({ aimed: 'friend', target: { state: 'dead' } })), ['Revivify']);
});

test('what is used this turn says so', () => {
  assert.equal(whyNot(bolt, at({ use: { action: true } })), 'Your Action is used');
  assert.equal(whyNot(mace, at({ use: { action: true, attacks: 1 } })), 'Your attacks are used');
  assert.equal(whyNot(mace, at({ use: { action: true, attacks: 1 }, perAction: 2 })), null);
  assert.equal(whyNot(word, at({ aimed: 'friend', use: { bonus: true } })), 'Your Bonus Action is used');
  assert.equal(whyNot(ray, at({ use: { slot: true } })), 'One spell slot a turn, and yours is used');
  assert.equal(whyNot({ ...ray, slot: { level: 2, free: [] } }, at({})), 'No level 2 spell slot left');
  assert.equal(whyNot({ ...mace, gone: 'No arrows left' }, at({})), 'No arrows left');
});

test("on someone else's turn only an attack with the Reaction is left", () => {
  assert.equal(whyNot(mace, at({ myTurn: false })), null);
  assert.equal(whyNot(mace, at({ myTurn: false, use: { reaction: true } })), 'Your Reaction is used');
  assert.equal(whyNot(bolt, at({ myTurn: false })), 'Only on your turn');
});

test('bloodied is half or less, and still standing', () => {
  assert.equal(isBloodied({ current: 6, max: 11 }), false);
  assert.equal(isBloodied({ current: 5, max: 10 }), true);
  assert.equal(isBloodied({ current: 0, max: 10 }), false);
  assert.equal(isBloodied(null), false);
});

test('a shot beyond normal range says so, and stands behind a surer one', () => {
  const bow: Move = { id: 'bow', name: 'Shortbow', on: ['enemy'], cost: 'attack', rangeFt: 320, normalFt: 80, worth: 7 };
  const cross: Move = { ...bow, id: 'cross', name: 'Crossbow', normalFt: 150, worth: 6 };
  assert.equal(warningOf(bow, at({ feet: 80 })), null);
  assert.equal(warningOf(bow, at({ feet: 85 })), 'Long range: Disadvantage');
  assert.deepEqual(rankMoves([bow, cross], at({ feet: 60 })).map((x) => x.move.id), ['bow', 'cross']);
  assert.deepEqual(rankMoves([bow, cross], at({ feet: 100 })).map((x) => x.move.id), ['cross', 'bow']);
});

test('averages of dice', () => {
  assert.equal(averageOf('2d6+3 fire'), 10);
  assert.equal(averageOf('1d8 − 1 piercing'), 3.5);
  assert.equal(averageOf(''), 0);
});

test('the few suggested moves: one of each kind, on whom it suits best, nothing that cannot be used', () => {
  const near = at({ target: { state: 'up', creature: 'Fey' } });
  const hurt = at({ aimed: 'friend', target: { state: 'bloodied' } });
  // (Scorching Ray and Bless are spells too: only the best spell is offered)
  assert.deepEqual(bestMoves(all, [near, hurt], 3).map((x) => [x.move.name, x.at]), [['Healing Word', 1], ['Fire Bolt', 0], ['Scorching Ray', 0]]);
  assert.deepEqual(bestMoves(all, [at({ use: { action: true } })], 3), []);
});
