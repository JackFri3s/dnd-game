// Spells in play, checked against the 2024 rules: attacks per spell, darts, Spiritual Weapon's
// dice, durations, time running down effects, and the lines shown with the dice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageEffects, attackRollsOf, concentrationQuestion, damageLine, minutesToRounds, missileDarts, rollLine, roundsText, sameSide, spellRounds, spellsOn, spiritualWeaponDice } from '../../shared/spells.ts';
import { spellDiceAt, type RulesSpell } from '../../shared/rules.ts';
import type { Area, Token } from '../../shared/protocol.ts';

const token = (id: string, more: Partial<Token> = {}): Token => ({ id, x: 0, y: 0, name: id, label: id, color: '#000', kind: 'player', ownerId: 'p', speedFt: 30, ...more });

test('Eldritch Blast: more beams at levels 5, 11 and 17, each 1d10 (the dice do not grow)', () => {
  assert.deepEqual([1, 4, 5, 10, 11, 16, 17].map((l) => attackRollsOf('eldritch-blast', 0, l)), [1, 1, 2, 2, 3, 3, 4]);
  const blast = { index: 'eldritch-blast', level: 0, damage: '1d10 Force', cantripScales: true } as RulesSpell;
  assert.equal(spellDiceAt(blast, 0, 11), '1d10 Force');
  const bolt = { index: 'fire-bolt', level: 0, damage: '1d10 Fire', cantripScales: true } as RulesSpell;
  assert.equal(spellDiceAt(bolt, 0, 11), '3d10 Fire');
});

test('Scorching Ray: three rays, one more per slot above 2; other spells one attack', () => {
  assert.equal(attackRollsOf('scorching-ray', 2, 3), 3);
  assert.equal(attackRollsOf('scorching-ray', 4, 7), 5);
  assert.equal(attackRollsOf('guiding-bolt', 3, 5), 1);
});

test('Magic Missile: three darts, one more per slot above 1', () => {
  assert.equal(missileDarts(1), 3);
  assert.equal(missileDarts(3), 5);
});

test('Spiritual Weapon: 1d8, one more d8 per slot above 2', () => {
  assert.equal(spiritualWeaponDice(2), '1d8');
  assert.equal(spiritualWeaponDice(4), '3d8');
});

test('durations in rounds: a minute is 10, Hunter\'s Mark lasts longer with higher slots', () => {
  assert.equal(spellRounds({ duration: 'up to 1 minute' }), 10);
  assert.equal(spellRounds({ duration: 'up to 10 minutes' }), 100);
  assert.equal(spellRounds({ duration: '8 hours' }), 4800);
  assert.equal(spellRounds({ duration: 'Instantaneous' }), null);
  assert.equal(spellRounds({ index: 'hunters-mark', duration: 'up to 1 hour' }, 1), 600);
  assert.equal(spellRounds({ index: 'hunters-mark', duration: 'up to 1 hour' }, 3), 4800);
  assert.equal(spellRounds({ index: 'hunters-mark', duration: 'up to 1 hour' }, 5), 14400);
  assert.equal(minutesToRounds(10), 100);
  assert.equal(roundsText(8), '8 rounds');
  assert.equal(roundsText(100), '10 minutes');
  assert.equal(roundsText(600), '1 hour');
});

test('a new concentration spell asks first', () => {
  assert.equal(concentrationQuestion(undefined, 'Bless'), null);
  assert.equal(concentrationQuestion('Bless', 'Hold Person'), 'This ends Bless. Cast anyway?');
  assert.match(concentrationQuestion('Bless', 'Bless')!, /starts it over/);
});

test('time passing ends concentration, spells, timed conditions and areas that run out', () => {
  const cleric = token('cleric', { concentration: { spell: 'Bless', rounds: 10 } });
  const fighter = token('fighter', {
    buffs: [{ spell: 'Longstrider', by: 'cleric', speed: 10, rounds: 600 }, { spell: 'Guiding Bolt', by: 'cleric', exposed: 2 }],
    conditions: ['prone', 'frightened'],
    timed: [{ condition: 'frightened', label: 'Cause Fear', rounds: 10 }],
  });
  const areas: Area[] = [{ id: 'a', tokenId: 'cleric', placedBy: 'p', label: 'Grease', shape: 'cube', sizeFt: 10, rangeFt: 60, origin: { x: 0, y: 0 }, target: { x: 1, y: 1 }, at: 0, rounds: 10 }];
  const one = ageEffects([cleric, fighter], areas, 5);
  assert.deepEqual(one.concentrationEnds, []);
  assert.equal(cleric.concentration?.rounds, 5);
  assert.equal(one.areas[0].rounds, 5);
  assert.ok(!fighter.buffs?.some((b) => b.exposed), 'Guiding Bolt glow ends with time');
  // A minute later: Bless and the fear end; Longstrider (an hour) goes on.
  const two = ageEffects([cleric, fighter], one.areas, minutesToRounds(1));
  assert.deepEqual(two.concentrationEnds, ['cleric']);
  assert.deepEqual(two.areas, []);
  assert.deepEqual(fighter.conditions, ['prone']);
  assert.equal(fighter.timed, undefined);
  assert.equal(fighter.buffs?.[0].spell, 'Longstrider');
  // An hour: Longstrider too.
  ageEffects([cleric, fighter], [], minutesToRounds(60));
  assert.equal(fighter.buffs, undefined);
});

test('the dead count the rounds since they died (Revivify: a minute)', () => {
  const t = token('t', { conditions: ['dead'], deadFor: 0 });
  ageEffects([t], [], 3);
  assert.equal(t.deadFor, 3);
});

test('spells on a creature show once each, Hunter\'s Mark on the creature marked', () => {
  const a = token('a', { name: 'Ana', concentration: { spell: 'Bless', rounds: 8 } });
  const b = token('b', { name: 'Bo', concentration: { spell: 'Bless', rounds: 3 }, buffs: [{ spell: 'Bless', by: 'a', attack: '1d4' }, { spell: 'Bless', by: 'b', attack: '1d4' }] });
  const r = token('r', { name: 'Ranger', concentration: { spell: "Hunter's Mark", rounds: 600 }, buffs: [{ spell: "Hunter's Mark", by: 'r', mark: { targetId: 'g', dice: '1d6', type: 'force' } }] });
  const g = token('g', { name: 'Goblin', kind: 'monster', ownerId: null });
  const all = [a, b, r, g];
  assert.deepEqual(spellsOn(b, all), [{ spell: 'Bless', by: 'Ana', rounds: 8 }]);
  assert.deepEqual(spellsOn(g, all), [{ spell: "Hunter's Mark", by: 'Ranger', rounds: 600 }]);
  assert.deepEqual(spellsOn(r, all), []);
});

test('sides: the party and what it controls, or the DM\'s creatures', () => {
  const pc = token('pc');
  const familiar = token('f', { kind: 'npc', ownerId: 'p' });
  const goblin = token('g', { kind: 'monster', ownerId: null });
  assert.ok(sameSide(pc, familiar));
  assert.ok(!sameSide(pc, goblin));
  assert.ok(!sameSide(goblin, pc));
});

test('the numbers on the result card', () => {
  assert.equal(rollLine({ d20: 14, bonus: 5, total: 19, against: 'AC 15' }), 'd20 14 + 5 = 19 vs AC 15');
  assert.equal(rollLine({ d20: 14, both: [14, 3], bonus: 5, extras: ['Bless +3'], total: 22, against: 'AC 15' }), 'd20 14 (14, 3) + 5 + Bless 3 = 22 vs AC 15');
  assert.equal(rollLine({ d20: 8, bonus: -1, extras: ['Bane -2'], total: 5, against: 'DC 13' }), 'd20 8 − 1 − Bane 2 = 5 vs DC 13');
  assert.equal(damageLine([4, 2], 3, 9), '4 + 2 + 3 = 9');
  assert.equal(damageLine([6], 0, 6), '6');
});

test('Hex lasts longer with higher slots: 1 hour, 4 hours at level 2, 8 at 3–4, 24 at 5+', () => {
  const hex = { index: 'hex', duration: 'Up to 1 hour', level: 1 };
  assert.deepEqual([1, 2, 3, 4, 5].map((l) => spellRounds(hex, l)! / 600), [1, 4, 8, 8, 24]);
});
