import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bonusHp, classLevels, derive, emptyCharacter, spellbookNeed, weaponProficiency, type Character, type RulesData } from '../../shared/rules.ts';
import { WEAPON_MASTERY, masteredWeapons, masteryCount, masteryOptions, weaponAbility } from '../../shared/mastery.ts';
import { critRange, discipleOfLife, featureSpells, spellbookSize } from '../../shared/features.ts';
import { useNick } from '../../shared/turns.ts';

const rules = JSON.parse(readFileSync(new URL('../../client/src/rules/srd-2024.json', import.meta.url), 'utf8')) as RulesData;

const make = (over: Partial<Character>): Character => ({
  ...emptyCharacter('c1'),
  name: 'Ana',
  speciesIndex: 'human',
  abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 14, cha: 10 },
  ...over,
});
const item = (index: string) => ({ index, name: rules.items.find((r) => r.index === index)!.name, qty: 1 });

test('every weapon in the rules has a mastery property', () => {
  const weapons = rules.items.filter((r) => r.weapon && !r.magic);
  for (const w of weapons) assert.ok(WEAPON_MASTERY[w.index], `${w.index} has a mastery`);
  assert.equal(WEAPON_MASTERY.greataxe, 'cleave');
  assert.equal(WEAPON_MASTERY.dagger, 'nick');
  assert.equal(WEAPON_MASTERY.longbow, 'slow');
});

test('weapon mastery counts follow the class tables', () => {
  const count = (classIndex: string, level: number) => masteryCount([{ classIndex, level }]);
  assert.equal(count('barbarian', 1), 2);
  assert.equal(count('barbarian', 4), 3);
  assert.equal(count('barbarian', 10), 4);
  assert.equal(count('fighter', 1), 3);
  assert.equal(count('fighter', 4), 4);
  assert.equal(count('fighter', 10), 5);
  assert.equal(count('fighter', 16), 6);
  for (const k of ['paladin', 'ranger', 'rogue']) assert.equal(count(k, 1), 2);
  assert.equal(count('wizard', 5), 0);
  // Multiclassing: the best one counts.
  assert.equal(masteryCount([{ classIndex: 'rogue', level: 3 }, { classIndex: 'fighter', level: 1 }]), 3);
  // Extra choices beyond the count don't count.
  assert.deepEqual(masteredWeapons(['greataxe', 'handaxe', 'maul'], [{ classIndex: 'barbarian', level: 1 }]), ['greataxe', 'handaxe']);
});

test('barbarians master melee weapons, rogues only weapons they can use', () => {
  const barbarian = make({ classIndex: 'barbarian' });
  const b = masteryOptions(classLevels(barbarian), rules.items, weaponProficiency(barbarian, rules));
  assert.ok(b.includes('greataxe'));
  assert.ok(!b.includes('longbow'));
  const rogue = make({ classIndex: 'rogue' });
  const r = masteryOptions(classLevels(rogue), rules.items, weaponProficiency(rogue, rules));
  assert.ok(r.includes('rapier') && r.includes('shortbow') && r.includes('dagger'));
  assert.ok(!r.includes('greataxe'), 'rogues are not trained with greataxes');
});

test('a mastered weapon shows its property on the attack', () => {
  const c = make({ classIndex: 'fighter', items: [item('greataxe'), item('longsword')], choices: { weaponMasteries: ['greataxe'] } });
  const d = derive(c, rules);
  const axe = d.attacks.find((a) => a.weapon === 'greataxe')!;
  assert.equal(axe.mastery, 'cleave');
  // Cleave's second hit: no Strength bonus.
  assert.equal(axe.cleaveDamage, '1d12 slashing');
  assert.equal(d.attacks.find((a) => a.weapon === 'longsword')!.mastery, undefined);
  // Ability used by mastery (Topple's DC, Graze's damage).
  const rapier = rules.items.find((r) => r.index === 'rapier')!;
  assert.equal(weaponAbility(rapier, { str: 0, dex: 3, con: 0, int: 0, wis: 0, cha: 0 }), 'dex');
});

test('Nick: the extra Light attack joins the Attack action once a turn', () => {
  assert.match(String(useNick({}, true)), /Attack first/);
  const after = useNick({ action: true, attacks: 1, light: true }, true);
  assert.deepEqual(after, { action: true, attacks: 1, light: true, nick: true });
  assert.match(String(useNick(after as object, true)), /already used Nick/);
  assert.match(String(useNick({ attacks: 1 }, false)), /own turn/);
  assert.match(String(useNick({ action: true, attacks: 1 }, true)), /Light weapon/);
});

test('Divine Order and Primal Order', () => {
  const protector = derive(make({ classIndex: 'cleric', items: [item('longsword')], choices: { divineOrder: 'protector' } }), rules);
  assert.ok(protector.attacks.find((a) => a.weapon === 'longsword')!.proficient, 'Protector: martial weapons');
  const plain = derive(make({ classIndex: 'cleric', items: [item('longsword')] }), rules);
  assert.ok(!plain.attacks.find((a) => a.weapon === 'longsword')!.proficient);
  const thaum = derive(make({ classIndex: 'cleric', choices: { divineOrder: 'thaumaturge' } }), rules);
  assert.equal(thaum.spellcasting?.cantrips, 4, 'one extra cantrip');
  const arcana = (d: ReturnType<typeof derive>) => d.skills.find((s) => s.index === 'arcana')!.bonus;
  assert.equal(arcana(thaum), arcana(plain) + 2, 'Wisdom 14 adds +2 to Arcana');
  const magician = derive(make({ classIndex: 'druid', choices: { primalOrder: 'magician' } }), rules);
  assert.equal(magician.spellcasting?.cantrips, 3);
  assert.equal(magician.skills.find((s) => s.index === 'nature')!.bonus, 0 + 2);
  const warden = derive(make({ classIndex: 'druid', items: [item('greataxe')], choices: { primalOrder: 'warden' } }), rules);
  assert.ok(warden.attacks.find((a) => a.weapon === 'greataxe')!.proficient);
});

test('a wizard spellbook: six spells at level 1, two more each level', () => {
  assert.equal(spellbookSize(1), 6);
  assert.equal(spellbookSize(3), 10);
  const need = spellbookNeed(make({ classIndex: 'wizard', level: 3 }), rules)!;
  assert.equal(need.count, 10);
  // Level 3 wizards have level 2 slots: level 2 spells can go in the book, not level 3.
  assert.ok(need.options.includes('misty-step'));
  assert.ok(!need.options.includes('fireball'));
  assert.equal(spellbookNeed(make({ classIndex: 'fighter' }), rules), null);
});

test('Life Domain: domain spells and Disciple of Life', () => {
  const levels = (level: number) => [{ classIndex: 'cleric', subclassIndex: 'life-domain', level }];
  assert.deepEqual(featureSpells(levels(2)), []);
  assert.deepEqual(featureSpells(levels(3)).map((s) => s.index), ['aid', 'bless', 'cure-wounds', 'lesser-restoration']);
  assert.equal(featureSpells(levels(5)).length, 6);
  const d = derive(make({ classIndex: 'cleric', subclassIndex: 'life-domain', level: 3 }), rules);
  assert.ok(d.bonusSpells.some((b) => b.index === 'cure-wounds' && b.source === 'Life Domain' && b.ability === 'wis'));
  assert.equal(discipleOfLife(levels(3), 1), 3);
  assert.equal(discipleOfLife(levels(3), 2), 4);
  assert.equal(discipleOfLife(levels(3), 0), 0, 'not without a slot');
  assert.equal(discipleOfLife(levels(2), 1), 0);
});

test('class features keep spells prepared and give their uses', () => {
  const ranger = derive(make({ classIndex: 'ranger' }), rules);
  assert.ok(ranger.bonusSpells.some((b) => b.index === 'hunters-mark'));
  assert.equal(ranger.trackers.find((t) => t.key === 'favored-enemy')?.max, 2);
  const paladin = derive(make({ classIndex: 'paladin', level: 2 }), rules);
  assert.ok(paladin.bonusSpells.some((b) => b.index === 'divine-smite'));
  assert.ok(paladin.trackers.some((t) => t.key === 'paladins-smite'));
  assert.ok(derive(make({ classIndex: 'druid' }), rules).bonusSpells.some((b) => b.index === 'speak-with-animals'));
  assert.equal(derive(make({ classIndex: 'sorcerer' }), rules).trackers.find((t) => t.key === 'innate-sorcery')?.max, 2);
  assert.ok(derive(make({ classIndex: 'warlock', level: 2 }), rules).trackers.some((t) => t.key === 'magical-cunning'));
  assert.ok(derive(make({ classIndex: 'monk', level: 2 }), rules).trackers.some((t) => t.key === 'uncanny-metabolism'));
});

test('Jack of All Trades, Improved Critical, Draconic Resilience, Danger Sense', () => {
  const bard = derive(make({ classIndex: 'bard', level: 2, skills: ['performance'] }), rules);
  // Not proficient in Athletics: Strength +3 and half of +2.
  assert.equal(bard.skills.find((s) => s.index === 'athletics')!.bonus, 3 + 1);
  // Initiative uses no skill: Jack of All Trades (2024) doesn't add to it.
  assert.equal(bard.initiative, 2);
  assert.equal(critRange([{ classIndex: 'fighter', subclassIndex: 'champion', level: 3 }]), 19);
  assert.equal(critRange([{ classIndex: 'fighter', subclassIndex: 'champion', level: 2 }]), 20);
  const sorc = make({ classIndex: 'sorcerer', subclassIndex: 'draconic-sorcery', level: 4, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 10, cha: 16 } });
  assert.equal(derive(sorc, rules).ac, 10 + 2 + 3);
  assert.equal(bonusHp(sorc), 4);
  assert.deepEqual(derive(make({ classIndex: 'barbarian', level: 2 }), rules).saveAdvantage, ['dex']);
});

test('species spells: High Elf, Wood Elf, gnomes and Tieflings', () => {
  const spells = (speciesIndex: string, subspeciesIndex: string, level = 1, choices = {}) =>
    derive(make({ classIndex: 'fighter', speciesIndex, subspeciesIndex, level, choices }), rules).bonusSpells.map((b) => b.index);
  assert.ok(spells('elf', 'elven-lineage-high-elf').includes('prestidigitation'));
  assert.ok(spells('elf', 'elven-lineage-high-elf', 1, { highElfCantrip: 'fire-bolt' }).includes('fire-bolt'));
  assert.ok(!spells('elf', 'elven-lineage-high-elf').includes('detect-magic'), 'Detect Magic comes at level 3');
  assert.ok(spells('elf', 'elven-lineage-high-elf', 3).includes('detect-magic'));
  assert.ok(spells('elf', 'elven-lineage-high-elf', 5).includes('misty-step'));
  assert.ok(spells('elf', 'elven-lineage-wood-elf').includes('druidcraft'));
  assert.ok(spells('gnome', 'gnomish-lineage-forest-gnome').includes('speak-with-animals'));
  assert.ok(spells('gnome', 'gnomish-lineage-rock-gnome').includes('prestidigitation'));
  assert.ok(spells('gnome', 'gnomish-lineage-rock-gnome').includes('mending'));
  const tiefling = spells('tiefling', 'fiendish-legacy-infernal', 3);
  assert.ok(tiefling.includes('thaumaturgy') && tiefling.includes('fire-bolt') && tiefling.includes('hellish-rebuke'));
  // A level 1+ species spell can be cast once a day for free.
  const elf = derive(make({ classIndex: 'fighter', speciesIndex: 'elf', subspeciesIndex: 'elven-lineage-high-elf', level: 3 }), rules);
  assert.ok(elf.trackers.some((t) => t.key === 'lineage-detect-magic'));
  assert.deepEqual(derive(make({ classIndex: 'fighter', speciesIndex: 'gnome', subspeciesIndex: 'gnomish-lineage-rock-gnome' }), rules).saveAdvantage, ['int', 'wis', 'cha']);
});

test('weapon training: no Longswords for Rogues, none from multiclassing into Rogue or Monk', () => {
  const item = (index: string) => rules.items.find((r) => r.index === index)!;
  const rogue = weaponProficiency(make({ classIndex: 'rogue', level: 1 }), rules);
  assert.equal(rogue(item('longsword')), false);
  assert.equal(rogue(item('rapier')), true);
  const wizardRogue = weaponProficiency(make({ classIndex: 'wizard', level: 2, multiclass: [{ classIndex: 'rogue', subclassIndex: null, level: 1 }] }), rules);
  assert.equal(wizardRogue(item('rapier')), false);
  assert.equal(item('hide-armor').armor?.category, 'medium');
});
