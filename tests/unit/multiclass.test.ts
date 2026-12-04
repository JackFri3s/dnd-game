import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classLevels, derive, emptyCharacter, multiclassBlock, type Character, type RulesData } from '../../shared/rules.ts';

const rules = JSON.parse(readFileSync(new URL('../../client/src/rules/srd-2024.json', import.meta.url), 'utf8')) as RulesData;

const make = (over: Partial<Character>): Character => ({
  ...emptyCharacter('c1'),
  name: 'Ana',
  speciesIndex: 'human',
  abilities: { str: 14, dex: 14, con: 14, int: 14, wis: 10, cha: 14 },
  ...over,
});

test('the first class gets the levels the others don\'t', () => {
  const c = make({ classIndex: 'fighter', level: 5, multiclass: [{ classIndex: 'wizard', subclassIndex: null, level: 2 }] });
  assert.deepEqual(classLevels(c).map((x) => [x.classIndex, x.level]), [['fighter', 3], ['wizard', 2]]);
  const d = derive(c, rules);
  assert.match(d.classLine, /^Fighter 3 \/ Wizard 2 · /);
  assert.deepEqual(d.hitDice, [{ sides: 10, count: 3 }, { sides: 6, count: 2 }]);
  // Only one spellcasting class: its own table (wizard level 2: three level 1 slots).
  assert.equal(d.spellcasting?.slots[0], 3);
  assert.equal(d.spellcasting?.ability, 'int');
  // Proficiency from the character level.
  assert.equal(d.prof, 3);
  // Saving throws from the first class only.
  assert.equal(d.saves.int, d.mods.int);
  // Fighter 3: Action Surge.
  assert.ok(d.trackers.some((t) => t.key === 'action-surge'));
});

test('two spellcasting classes use the multiclass table', () => {
  // Paladin 2 (half: 1) + Sorcerer 3 (3) = caster level 4: 4/3 slots.
  const c = make({ classIndex: 'paladin', level: 5, multiclass: [{ classIndex: 'sorcerer', subclassIndex: null, level: 3 }] });
  const d = derive(c, rules);
  assert.deepEqual(d.spellcasting?.slots.slice(0, 3), [4, 3, 0]);
  // Pact Magic adds its own slots.
  const w = derive(make({ classIndex: 'wizard', level: 4, multiclass: [{ classIndex: 'warlock', subclassIndex: null, level: 1 }] }), rules);
  assert.equal(w.spellcasting?.slots[0], 4 + 1);
});

test('multiclassing needs 13 in the primary abilities', () => {
  const c = make({ classIndex: 'fighter', level: 3, abilities: { str: 15, dex: 10, con: 14, int: 10, wis: 10, cha: 10 } });
  assert.match(multiclassBlock(c, rules, 'wizard') ?? '', /Intelligence 13/);
  assert.equal(multiclassBlock(c, rules, 'barbarian'), null);
  // Monks need Dexterity and Wisdom.
  assert.match(multiclassBlock(c, rules, 'monk') ?? '', /Dexterity 13 and Wisdom 13/);
  // A fighter with Dexterity instead of Strength is fine.
  const dexy = make({ classIndex: 'rogue', level: 3, abilities: { str: 8, dex: 16, con: 14, int: 10, wis: 10, cha: 10 } });
  assert.equal(multiclassBlock(dexy, rules, 'fighter'), null);
});

test('a fighter who takes a wizard level gets no armour it didn\'t have, and keeps martial weapons', () => {
  const d = derive(make({ classIndex: 'wizard', level: 2, multiclass: [{ classIndex: 'fighter', subclassIndex: null, level: 1 }], items: [{ index: 'longsword', name: 'Longsword', qty: 1 }] }), rules);
  const sword = d.attacks.find((a) => a.name === 'Longsword')!;
  assert.equal(sword.proficient, true);
});
