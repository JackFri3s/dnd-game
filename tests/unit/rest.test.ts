// Resting and recovery (2024 rules): Hit Point Dice, Short and Long Rests, Second Wind,
// Breath Weapon uses, death saves with Bless, and when a character may level up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { derive, emptyCharacter, type Character, type RulesData } from '../../shared/rules.ts';
import {
  afterShortRest, deathSaveOutcome, hitDicePools, hitDieHealing, levelUpProblem, longRest, pactSpent, restProblem, secondWindHealing, shortRest, spendHitDie, spendSlot, usesLeft,
} from '../../shared/rest.ts';
import { useBonusAction } from '../../shared/turns.ts';

const rules = JSON.parse(readFileSync(new URL('../../client/src/rules/srd-2024.json', import.meta.url), 'utf8')) as RulesData;

const make = (over: Partial<Character>): Character => ({
  ...emptyCharacter('c1'),
  name: 'Ana',
  classIndex: 'fighter',
  speciesIndex: 'human',
  abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
  ...over,
});

test('Hit Dice by size, biggest first; each size is spent on its own', () => {
  const c = make({ level: 5, multiclass: [{ classIndex: 'wizard', subclassIndex: null, level: 2 }] });
  const d = derive(c, rules);
  let pools = hitDicePools(d.hitDice, c);
  assert.deepEqual(pools, [{ sides: 10, total: 3, spent: 0 }, { sides: 6, total: 2, spent: 0 }]);
  // A multiclass character chooses: spend a d6, the d10s stay.
  const after = spendHitDie(pools, 6);
  assert.ok(typeof after === 'object');
  assert.equal(after.hitDiceSpent, 1);
  pools = hitDicePools(d.hitDice, { ...c, ...after });
  assert.deepEqual(pools.map((p) => p.spent), [0, 1]);
  const again = spendHitDie(pools, 6);
  assert.ok(typeof again === 'object');
  pools = hitDicePools(d.hitDice, { ...c, ...again });
  assert.match(String(spendHitDie(pools, 6)), /All your d6 Hit Dice are spent/);
  assert.match(String(spendHitDie(pools, 8)), /no d8/);
});

test('older characters only know how many dice they spent: the biggest count first', () => {
  const pools = hitDicePools([{ sides: 6, count: 2 }, { sides: 10, count: 3 }], { hitDiceSpent: 4 });
  assert.deepEqual(pools.map((p) => [p.sides, p.spent]), [[10, 3], [6, 1]]);
  // Two fighter-like classes with the same die are one pool.
  assert.deepEqual(hitDicePools([{ sides: 10, count: 2 }, { sides: 10, count: 1 }], { hitDiceSpent: 0 }), [{ sides: 10, total: 3, spent: 0 }]);
});

test('a Hit Die heals its roll plus the Constitution modifier, at least 1', () => {
  assert.equal(hitDieHealing(7, 2), 9);
  assert.equal(hitDieHealing(1, -3), 1);
});

test('no resting in a fight or at 0 hit points', () => {
  const c = make({ hp: { max: 12, current: 5, temp: 0 } });
  assert.equal(restProblem(c, false), null);
  assert.match(String(restProblem(c, true)), /fight/);
  assert.match(String(restProblem({ ...c, hp: { ...c.hp, current: 0 } }, false)), /at least 1 Hit Point/);
});

test('Second Wind: uses per the Fighter table, 1d10 + Fighter level, one back on a Short Rest, all on a Long Rest', () => {
  const at = (level: number) => derive(make({ level }), rules).trackers.find((t) => t.key === 'second-wind')!;
  assert.equal(at(1).max, 2);
  assert.equal(at(4).max, 3);
  assert.equal(at(10).max, 4);
  assert.equal(at(1).recharge, 'long');
  assert.equal(at(1).shortRegain, 1);
  assert.equal(secondWindHealing(6, 3), 9);
  const trackers = derive(make({ level: 5 }), rules).trackers;
  const used = { 'second-wind': 3, 'action-surge': 1 };
  assert.equal(usesLeft(trackers, used, 'second-wind'), 0);
  const short = afterShortRest(trackers, used);
  assert.equal(short['second-wind'], 2, 'one use back');
  assert.equal(short['action-surge'], 0, 'Action Surge: all back');
  const c = make({ level: 5, autoUsed: used, hitDiceSpent: 3, hp: { max: 44, current: 10, temp: 4 } });
  const rested = longRest(c);
  assert.equal(rested.autoUsed['second-wind'], 0);
  assert.equal(rested.hp.current, 44);
  assert.equal(rested.hp.temp, 0);
  assert.equal(rested.hitDiceSpent, 0);
});

test('Rage, Channel Divinity and Wild Shape: one use back on a Short Rest, all on a Long Rest; Focus and Action Surge all on a Short Rest', () => {
  const tracker = (classIndex: string, level: number, key: string) => derive(make({ classIndex, level }), rules).trackers.find((t) => t.key === key);
  for (const [cls, key] of [['barbarian', 'rage'], ['cleric', 'channel-divinity'], ['paladin', 'channel-divinity'], ['druid', 'wild-shape']]) {
    const t = tracker(cls, 5, key);
    assert.ok(t, `${cls} has ${key}`);
    assert.equal(t.recharge, 'long', key);
    assert.equal(t.shortRegain, 1, key);
  }
  assert.equal(tracker('monk', 5, 'focus')?.recharge, 'short');
  assert.equal(tracker('fighter', 2, 'action-surge')?.recharge, 'short');
  assert.equal(tracker('sorcerer', 5, 'sorcery')?.recharge, 'long');
  assert.equal(tracker('sorcerer', 5, 'sorcery')?.shortRegain, undefined);
});

test('a Short Rest gives a lone Warlock their Pact Magic slots, not a Wizard', () => {
  const rested = (over: Parameters<typeof make>[0]) => {
    const c = make(over);
    return shortRest(c, [], derive(c, rules).spellcasting).spellSlotsUsed;
  };
  assert.equal(rested({ classIndex: 'warlock', spellSlotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0] })[0], 0);
  // (a slot spent before the pact slots grew to level 2 is no slot any more)
  assert.deepEqual(rested({ classIndex: 'warlock', level: 3, spellSlotsUsed: [1, 2, 0, 0, 0, 0, 0, 0, 0] }).slice(0, 2), [0, 0]);
  assert.equal(rested({ classIndex: 'wizard', spellSlotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0] })[0], 1);
});

test('a multiclass Warlock gets only the Pact Magic slots back on a Short Rest', () => {
  // Wizard 3 (four level 1, two level 2) and Warlock 2 (two level 1 pact slots).
  let c = make({ classIndex: 'wizard', level: 5, multiclass: [{ classIndex: 'warlock', subclassIndex: null, level: 2 }], spellSlotsUsed: [0, 1, 0, 0, 0, 0, 0, 0, 0] });
  const table = derive(c, rules).spellcasting!;
  assert.deepEqual(table.slots.slice(0, 2), [6, 2]);
  assert.deepEqual(table.pact, { level: 1, count: 2 });
  const spend = (times: number) => { for (let i = 0; i < times; i++) c = { ...c, ...spendSlot(c, 1, table) }; };
  // Pact slots go first: the third one spent is the wizard's.
  spend(3);
  assert.equal(pactSpent(c, table), 2);
  c = shortRest(c, [], table);
  assert.deepEqual(c.spellSlotsUsed.slice(0, 2), [1, 1], "the wizard's slots stay spent");
  // One more, and another rest: the wizard's slot from before is still not given back.
  spend(1);
  c = shortRest(c, [], table);
  assert.deepEqual(c.spellSlotsUsed.slice(0, 2), [1, 1]);
  spend(1);
  assert.deepEqual([longRest(c).spellSlotsUsed[0], longRest(c).pactUsed], [0, 0]);
  // A character saved before this was counted: pact slots are taken to have gone first.
  assert.equal(pactSpent({ spellSlotsUsed: [3, 0, 0, 0, 0, 0, 0, 0, 0] }, table), 2);
  // Edited by hand to more than the wizard has: the rest must be pact slots.
  assert.equal(pactSpent({ spellSlotsUsed: [6, 0, 0, 0, 0, 0, 0, 0, 0], pactUsed: 0 }, table), 2);
});

test('a Long Rest brings back everything: HP, all Hit Dice, slots, features; death saves reset', () => {
  const c = make({ level: 3, hp: { max: 28, current: 3, temp: 0 }, hitDiceSpent: 2, hitDiceSpentBy: { '10': 2 }, spellSlotsUsed: [2, 1, 0, 0, 0, 0, 0, 0, 0], trackers: [{ name: 'Luck', max: 3, used: 2 }], deathSaves: { successes: 1, failures: 2 } });
  const r = longRest(c);
  assert.equal(r.hp.current, 28);
  assert.equal(r.hitDiceSpent, 0);
  assert.deepEqual(r.hitDiceSpentBy, {});
  assert.ok(r.spellSlotsUsed.every((n) => n === 0));
  assert.equal(r.trackers[0].used, 0);
  assert.deepEqual(r.deathSaves, { successes: 0, failures: 0 });
});

test('Dragonborn Breath Weapon: Proficiency Bonus uses per Long Rest', () => {
  const c = make({ level: 5, speciesIndex: 'dragonborn', subspeciesIndex: rules.species.find((s) => s.index === 'dragonborn')?.subspecies[0]?.index ?? null });
  const d = derive(c, rules);
  const breath = d.trackers.find((t) => t.key === 'breath-weapon');
  assert.ok(breath, 'tracked');
  assert.equal(breath.max, 3);
  assert.equal(breath.recharge, 'long');
  assert.equal(breath.shortRegain, undefined);
  assert.ok(d.attacks.some((a) => a.name === 'Breath Weapon' && /^2d10/.test(a.damage)));
});

test('a potion or Second Wind takes the Bonus Action, only on your own turn', () => {
  assert.deepEqual(useBonusAction({}, { myTurn: true }), { bonus: true });
  assert.equal(typeof useBonusAction({ bonus: true }, { myTurn: true }), 'string');
  assert.equal(typeof useBonusAction({}, { myTurn: false }), 'string');
});

test('death saves: Bless can turn a 9 into a success; natural 20 and 1 are as rolled', () => {
  const none = { successes: 0, failures: 0 };
  assert.equal(deathSaveOutcome(9, 0, none).saved, false);
  const blessed = deathSaveOutcome(9, 2, none);
  assert.equal(blessed.saved, true);
  assert.deepEqual(blessed.saves, { successes: 1, failures: 0 });
  // Bane can make a 10 a failure.
  assert.equal(deathSaveOutcome(10, -1, none).saved, false);
  const one = deathSaveOutcome(1, 4, none);
  assert.equal(one.saves.failures, 2);
  assert.equal(one.saved, false);
  const twenty = deathSaveOutcome(20, 0, { successes: 2, failures: 2 });
  assert.equal(twenty.revived, true);
  assert.equal(twenty.stable, false);
  assert.equal(deathSaveOutcome(12, 0, { successes: 2, failures: 0 }).stable, true);
  assert.equal(deathSaveOutcome(3, 0, { successes: 0, failures: 2 }).dead, true);
});

test('levelling up in a game: with the XP for it, or when the DM grants it', () => {
  assert.equal(levelUpProblem({ level: 1, xp: 0 }, false), null, 'before the game: set up freely');
  assert.match(String(levelUpProblem({ level: 1, xp: 0 }, true)), /DM/);
  assert.equal(levelUpProblem({ level: 1, xp: 300 }, true), null);
  assert.equal(levelUpProblem({ level: 2, xp: 300, levelGranted: 3 }, true), null);
  assert.match(String(levelUpProblem({ level: 3, xp: 300, levelGranted: 3 }, true)), /DM/, 'a grant is used up by the level');
  assert.ok(levelUpProblem({ level: 20, xp: 999999 }, true));
});
