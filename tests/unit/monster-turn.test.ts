// What a monster can still do on its turn, from the words of its stat block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import data from '../../client/src/rules/monsters-2024.json' with { type: 'json' };
import { attacksLeft, monsterAttacks, multiattackNames, rechargesOn, useMonster } from '../../shared/monster-turn.ts';
import type { TurnUse } from '../../shared/protocol.ts';
import type { RulesMonster } from '../../shared/rules.ts';

const get = (index: string) => (data as unknown as { monsters: RulesMonster[] }).monsters.find((m) => m.index === index)!;
const names = (index: string, prefer?: string) => multiattackNames(get(index), prefer).join(', ');
const mine = { myTurn: true };
/** Does these things one after another; what is used, or why the last one can't be done. */
const turn = (index: string, ...what: (string | undefined)[]) => what.reduce<TurnUse | string>((use, name) => (typeof use === 'string' ? use : useMonster(use, get(index), { ...mine, name })), {});

test('the attacks of a Multiattack are read from its words', () => {
  assert.equal(names('goblin-boss'), 'Scimitar, Scimitar');
  assert.equal(names('scout', 'Longbow'), 'Longbow, Longbow');
  assert.equal(names('medusa'), 'Claw, Claw, Snake Hair');
  assert.equal(names('tarrasque'), 'Bite, Claw, Claw, Claw');
  assert.equal(names('oni'), 'Claw, Claw');
  assert.deepEqual(['ogre', 'marilith', 'hydra', 'planetar'].map((m) => monsterAttacks(get(m))), [1, 6, 5, 3]);
  // (one of the players' own creatures without a stat block has one attack)
  assert.equal(monsterAttacks(undefined), 1);
});

test('one Action: one attack, or all of the Multiattack', () => {
  assert.equal(turn('ogre', undefined, undefined), 'Attacked this turn');
  assert.deepEqual(turn('goblin-boss', undefined, undefined), { action: true, attacks: 2 });
  assert.equal(turn('goblin-boss', undefined, undefined, undefined), 'Attacked this turn');
  assert.equal(attacksLeft({ action: true, attacks: 1 }, get('goblin-boss')), 1);
  // Its Action went on something else (Dash): nothing left to attack with.
  assert.equal(attacksLeft({ action: true, dash: true }, get('goblin-boss')), 0);
  assert.equal(useMonster({ action: true }, get('goblin-boss'), mine), 'Action used this turn');
});

test('what a Multiattack does besides, and what takes the place of an attack', () => {
  // "one Bite attack and uses Constrict", in either order, each once
  assert.deepEqual(turn('behir', 'Constrict', undefined), { action: true, extras: 1, attacks: 1 });
  assert.equal(typeof turn('behir', undefined, 'Constrict', 'Constrict'), 'string');
  // "It can replace one attack with a use of Roar"
  assert.deepEqual(turn('lion', 'Roar', undefined), { action: true, attacks: 2 });
  assert.equal(typeof turn('lion', undefined, undefined, 'Roar'), 'string');
  // A breath is the whole Action; a Bonus Action comes on top.
  assert.equal(turn('young-red-dragon', undefined, 'Fire Breath'), 'Attacked this turn');
  assert.equal(turn('young-red-dragon', 'Fire Breath', undefined), 'Action used this turn');
  assert.deepEqual(turn('elephant', undefined, undefined, 'Trample'), { action: true, attacks: 2, bonus: true });
});

test("somebody else's turn: one Reaction, for an attack only", () => {
  const away = { myTurn: false };
  assert.deepEqual(useMonster({}, get('goblin-boss'), away), { reaction: true });
  assert.equal(useMonster({ reaction: true }, get('goblin-boss'), away), 'Reaction used this round');
  assert.equal(useMonster({}, get('young-red-dragon'), { ...away, name: 'Fire Breath' }), 'Only on its own turn');
});

test('a breath that does damage has to come back', () => {
  assert.deepEqual([rechargesOn(get('young-red-dragon'), 'Fire Breath'), rechargesOn(get('iron-golem'), 'Poison Breath'), rechargesOn(get('young-brass-dragon'), 'Sleep Breath'), rechargesOn(get('lion'), 'Roar')], [5, 6, null, null]);
  assert.equal(useMonster({}, get('young-red-dragon'), { ...mine, name: 'Fire Breath', spent: ['Fire Breath'] }), 'Not back yet');
});
