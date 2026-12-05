// A turn's bookkeeping: Action, Bonus Action, Reaction, Extra Attack, one spell slot a turn, death saves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attacksPerAction, castingCost, deathSaveProblem, ONE_SLOT, useAttack, undoMoveAction, useMoveAction, useSpell } from '../../shared/turns.ts';
import type { TurnUse } from '../../shared/protocol.ts';

const ok = (r: TurnUse | string): TurnUse => {
  assert.equal(typeof r, 'object', `refused: ${r}`);
  return r as TurnUse;
};
const refused = (r: TurnUse | string) => assert.equal(typeof r, 'string', 'should be refused');

test('casting times: Action, Bonus Action, Reaction, longer ones take the action', () => {
  assert.equal(castingCost('Action'), 'action');
  assert.equal(castingCost('Bonus Action'), 'bonus');
  assert.equal(castingCost('Bonus Action, which you take immediately after hitting a target'), 'bonus');
  assert.equal(castingCost('Reaction, which you take when you are hit by an attack roll'), 'reaction');
  assert.equal(castingCost('1 minute'), 'action');
  assert.equal(castingCost(undefined), 'action');
});

test('Extra Attack: fighters 2/3/4, other martial classes 2 at level 5, the best class counts', () => {
  assert.equal(attacksPerAction([{ classIndex: 'wizard', level: 20 }]), 1);
  assert.equal(attacksPerAction([{ classIndex: 'fighter', level: 4 }]), 1);
  assert.equal(attacksPerAction([{ classIndex: 'fighter', level: 5 }]), 2);
  assert.equal(attacksPerAction([{ classIndex: 'fighter', level: 11 }]), 3);
  assert.equal(attacksPerAction([{ classIndex: 'fighter', level: 20 }]), 4);
  assert.equal(attacksPerAction([{ classIndex: 'paladin', level: 5 }]), 2);
  assert.equal(attacksPerAction([{ classIndex: 'ranger', level: 5 }, { classIndex: 'fighter', level: 5 }]), 2);
});

test('one attack uses the action; with Extra Attack the second is part of the same action', () => {
  const one = ok(useAttack({}, { myTurn: true, perAction: 1 }));
  assert.deepEqual(one, { action: true, attacks: 1 });
  refused(useAttack(one, { myTurn: true, perAction: 1 }));
  const two = ok(useAttack(one, { myTurn: true, perAction: 2 }));
  assert.equal(two.attacks, 2);
  refused(useAttack(two, { myTurn: true, perAction: 2 }));
});

test('no attack after the action went on something else; off-hand uses the Bonus Action', () => {
  refused(useAttack({ action: true }, { myTurn: true, perAction: 2 }));
  const off = ok(useAttack({ action: true, attacks: 1 }, { myTurn: true, perAction: 1, bonusAction: true }));
  assert.equal(off.bonus, true);
  refused(useAttack(off, { myTurn: true, perAction: 1, bonusAction: true }));
});

test("on someone else's turn an attack is a reaction (once a round)", () => {
  const r = ok(useAttack({}, { myTurn: false, perAction: 2 }));
  assert.deepEqual(r, { reaction: true });
  refused(useAttack(r, { myTurn: false, perAction: 2 }));
});

test('an action spell uses the action and the slot', () => {
  const r = ok(useSpell({}, { myTurn: true, cost: 'action', slot: true }));
  assert.deepEqual(r, { action: true, slot: true });
  refused(useSpell(r, { myTurn: true, cost: 'action', slot: false }));
});

test('only one spell slot a turn: no slot spell as a Bonus Action after a slot spell', () => {
  const first = ok(useSpell({}, { myTurn: true, cost: 'action', slot: true }));
  assert.equal(useSpell(first, { myTurn: true, cost: 'bonus', slot: true }), ONE_SLOT);
  // A cantrip with the Bonus Action is still fine… (and the other way round)
  ok(useSpell(first, { myTurn: true, cost: 'bonus', slot: false }));
  const bonusFirst = ok(useSpell({}, { myTurn: true, cost: 'bonus', slot: true }));
  assert.equal(useSpell(bonusFirst, { myTurn: true, cost: 'action', slot: true }), ONE_SLOT);
  ok(useSpell(bonusFirst, { myTurn: true, cost: 'action', slot: false }));
});

test('a Bonus Action spell twice is refused; a reaction spell off-turn uses the reaction', () => {
  const b = ok(useSpell({}, { myTurn: true, cost: 'bonus', slot: false }));
  refused(useSpell(b, { myTurn: true, cost: 'bonus', slot: false }));
  const shield = ok(useSpell({}, { myTurn: false, cost: 'reaction', slot: true }));
  assert.equal(shield.reaction, true);
  refused(useSpell(shield, { myTurn: false, cost: 'reaction', slot: true }));
});

test('casting after attacking: the action is gone', () => {
  refused(useSpell({ action: true, attacks: 1 }, { myTurn: true, cost: 'action', slot: false }));
});

test('death saves: one, on your own turn, in a fight; freely outside one', () => {
  assert.equal(deathSaveProblem({ inFight: true, myTurn: true, use: {} }), null);
  assert.ok(deathSaveProblem({ inFight: true, myTurn: true, use: { deathSave: true } }));
  assert.ok(deathSaveProblem({ inFight: true, myTurn: false, use: {} }));
  assert.equal(deathSaveProblem({ inFight: false, myTurn: false, use: { deathSave: true } }), null);
});

test('Dash, Disengage and Dodge take the Action; Cunning Action uses the Bonus Action for Dash and Disengage', () => {
  const dashed = ok(useMoveAction({}, 'dash', { myTurn: true }));
  assert.equal(dashed.action, true);
  assert.equal(dashed.dash, true);
  refused(useMoveAction(dashed, 'dodge', { myTurn: true }));
  refused(useMoveAction({ action: true, attacks: 1 }, 'disengage', { myTurn: true }));
  refused(useMoveAction({}, 'dash', { myTurn: false }));
  const rogue = ok(useMoveAction({ action: true, attacks: 1 }, 'disengage', { myTurn: true, cunningAction: true }));
  assert.equal(rogue.bonus, true);
  assert.equal(rogue.disengage, true);
  refused(useMoveAction(rogue, 'dash', { myTurn: true, cunningAction: true }));
  refused(useMoveAction({ action: true }, 'dodge', { myTurn: true, cunningAction: true }));
});

test('a Rogue Dashes with the Bonus Action first; switching Dash off gives back what it took', () => {
  const rogue = ok(useMoveAction({}, 'dash', { myTurn: true, cunningAction: true }));
  assert.equal(rogue.bonus, true);
  assert.ok(!rogue.action, 'the Action is kept for attacking');
  const back = undoMoveAction(rogue, 'dash');
  assert.ok(!back.bonus && !back.dash);
  const fighter = ok(useMoveAction({}, 'dodge', { myTurn: true }));
  assert.ok(!undoMoveAction(fighter, 'dodge').action, 'the Action comes back');
});
