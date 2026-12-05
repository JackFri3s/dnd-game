// Character creation (2024 rules, SRD 5.2.1): class skill lists, what a background gives,
// what a class taken by multiclassing gives, and taking a character back on a new phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { derive, emptyCharacter, multiclassBlock, toolProficiencies, type Character, type RulesData } from '../../shared/rules.ts';
import {
  averageHpFor,
  backgroundBonusValid,
  maxHpFor,
  multiclassMissing,
  multiclassNeeds,
  setMulticlassPick,
  swapAbilityBonus,
  switchBackground,
} from '../../shared/creation.ts';
import { claimCheck } from '../../shared/party.ts';
import { neededChoices, openChoices } from '../../client/src/characters/choices.ts';
import { sanitizeCharacter } from '../../worker/room/clean.ts';

const rules = JSON.parse(readFileSync(new URL('../../client/src/rules/srd-2024.json', import.meta.url), 'utf8')) as RulesData;

const make = (over: Partial<Character>): Character => ({
  ...emptyCharacter('c1'),
  name: 'Ana',
  speciesIndex: 'human',
  abilities: { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 },
  ...over,
});

test('every class has the skill choices of SRD 5.2.1', () => {
  const all = rules.skills.map((s) => s.index);
  const srd: Record<string, [number, string[]]> = {
    barbarian: [2, ['animal-handling', 'athletics', 'intimidation', 'nature', 'perception', 'survival']],
    bard: [3, all],
    cleric: [2, ['history', 'insight', 'medicine', 'persuasion', 'religion']],
    druid: [2, ['animal-handling', 'arcana', 'insight', 'medicine', 'nature', 'perception', 'religion', 'survival']],
    fighter: [2, ['acrobatics', 'animal-handling', 'athletics', 'history', 'insight', 'intimidation', 'perception', 'persuasion', 'survival']],
    monk: [2, ['acrobatics', 'athletics', 'history', 'insight', 'religion', 'stealth']],
    paladin: [2, ['athletics', 'insight', 'intimidation', 'medicine', 'persuasion', 'religion']],
    ranger: [3, ['animal-handling', 'athletics', 'insight', 'investigation', 'nature', 'perception', 'stealth', 'survival']],
    rogue: [4, ['acrobatics', 'athletics', 'deception', 'insight', 'intimidation', 'investigation', 'perception', 'persuasion', 'sleight-of-hand', 'stealth']],
    sorcerer: [2, ['arcana', 'deception', 'insight', 'intimidation', 'persuasion', 'religion']],
    warlock: [2, ['arcana', 'deception', 'history', 'intimidation', 'investigation', 'nature', 'religion']],
    wizard: [2, ['arcana', 'history', 'insight', 'investigation', 'medicine', 'nature', 'religion']],
  };
  assert.equal(rules.classes.length, 12);
  for (const cls of rules.classes) {
    const [choose, from] = srd[cls.index];
    assert.equal(cls.skillChoice.choose, choose, `${cls.name}: how many skills`);
    assert.deepEqual([...cls.skillChoice.from].sort(), [...from].sort(), `${cls.name}: which skills`);
  }
});

test('every background gives two skills, a feat and three abilities to raise', () => {
  for (const b of rules.backgrounds) {
    assert.equal(b.skills.length, 2, b.name);
    assert.equal(b.abilities.length, 3, b.name);
    assert.ok(rules.feats.some((f) => f.index === b.feat.index), `${b.name}: its feat is in the rules`);
  }
});

test('a background bonus is +2/+1 or +1/+1/+1 among its three abilities', () => {
  const sage = rules.backgrounds.find((b) => b.index === 'sage')!; // con, int, wis
  assert.equal(backgroundBonusValid({ int: 2, wis: 1 }, sage), true);
  assert.equal(backgroundBonusValid({ con: 1, int: 1, wis: 1 }, sage), true);
  assert.equal(backgroundBonusValid({ str: 2, int: 1 }, sage), false);
  assert.equal(backgroundBonusValid({ int: 2, wis: 2 }, sage), false);
  assert.equal(backgroundBonusValid({ int: 2 }, sage), false);
  assert.equal(backgroundBonusValid({ int: 1, wis: 1 }, sage), false);
});

test('hand entry: choosing a background adds its skills and feat; changing it swaps them and takes off its bonus', () => {
  let c = make({ classIndex: 'fighter', skills: ['athletics', 'perception'] });
  c = switchBackground(c, rules, 'criminal');
  assert.deepEqual(c.skills.sort(), ['athletics', 'perception', 'sleight-of-hand', 'stealth']);
  assert.ok(c.feats.includes('alert'));
  assert.deepEqual(toolProficiencies(c, rules), ["Thieves' Tools"]);
  // The bonus as the editor applies it.
  c = { ...c, abilities: swapAbilityBonus(c.abilities, undefined, { dex: 2, con: 1 }), choices: { backgroundBonus: { dex: 2, con: 1 } } };
  assert.equal(c.abilities.dex, 16);
  assert.equal(c.abilities.con, 15);
  c = switchBackground(c, rules, 'acolyte');
  assert.deepEqual(c.skills.sort(), ['athletics', 'insight', 'perception', 'religion']);
  assert.deepEqual(c.feats, ['magic-initiate']);
  assert.equal(c.abilities.dex, 14);
  assert.equal(c.abilities.con, 14);
  assert.equal(c.choices.backgroundBonus, undefined);
  // Its own skills stay when the background gave the same one.
  const soldier = switchBackground(make({ skills: ['athletics'] }), rules, 'soldier');
  assert.deepEqual(soldier.skills.sort(), ['athletics', 'intimidation']);
});

test('multiclass into Rogue: a skill from the Rogue list and Thieves\' Tools', () => {
  let c = make({ classIndex: 'fighter', level: 2, skills: ['athletics', 'perception'], multiclass: [{ classIndex: 'rogue', subclassIndex: null, level: 1 }] });
  const [need] = multiclassNeeds(c, rules);
  assert.equal(need.classIndex, 'rogue');
  assert.equal(need.tool, "Thieves' Tools");
  assert.ok(need.skillOptions!.includes('stealth'));
  assert.ok(!need.skillOptions!.includes('perception'), 'skills already known are left out');
  assert.ok(!need.skillOptions!.includes('arcana'), 'only the Rogue list');
  assert.deepEqual(multiclassMissing(c, rules).map((m) => m.kind), ['skill']);
  assert.ok(toolProficiencies(c, rules).includes("Thieves' Tools"));
  c = { ...c, choices: setMulticlassPick(c, 'rogue', { skill: 'stealth' }) };
  assert.deepEqual(multiclassMissing(c, rules), []);
  assert.equal(derive(c, rules).skills.find((s) => s.index === 'stealth')!.proficient, true);
  assert.match(derive(c, rules).classLine, /^Fighter 1 \/ Rogue 1/);
});

test('multiclass into Bard: any skill and an instrument; Ranger: a Ranger skill; Cleric: no skill or tool', () => {
  const bard = make({ classIndex: 'fighter', level: 2, multiclass: [{ classIndex: 'bard', subclassIndex: null, level: 1 }] });
  assert.equal(multiclassNeeds(bard, rules)[0].skillOptions!.length, 18);
  assert.deepEqual(multiclassMissing(bard, rules).map((m) => m.kind), ['skill', 'instrument']);
  const played = { ...bard, choices: setMulticlassPick(bard, 'bard', { skill: 'arcana', tool: 'Lute' }) };
  assert.deepEqual(multiclassMissing(played, rules), []);
  assert.ok(toolProficiencies(played, rules).includes('Lute'));
  const ranger = make({ classIndex: 'fighter', level: 2, multiclass: [{ classIndex: 'ranger', subclassIndex: null, level: 1 }] });
  assert.ok(multiclassNeeds(ranger, rules)[0].skillOptions!.every((s) => rules.classes.find((k) => k.index === 'ranger')!.skillChoice.from.includes(s)));
  assert.equal(multiclassNeeds(ranger, rules)[0].tool, null);
  const cleric = make({ classIndex: 'fighter', level: 2, multiclass: [{ classIndex: 'cleric', subclassIndex: null, level: 1 }] });
  assert.deepEqual(multiclassNeeds(cleric, rules), []);
  // The first class's own tools still count (a druid's Herbalism Kit), multiclass picks don't without the class.
  assert.deepEqual(toolProficiencies(make({ classIndex: 'druid', choices: { multiclassPicks: [{ classIndex: 'bard', tool: 'Lute' }] } }), rules), ['Herbalism Kit']);
});

test('why a class can\'t be taken is said in plain words', () => {
  const c = make({ classIndex: 'fighter', level: 3, abilities: { str: 15, dex: 10, con: 14, int: 10, wis: 10, cha: 10 } });
  assert.equal(multiclassBlock(c, rules, 'monk'), 'Needs Dexterity 13 and Wisdom 13');
  assert.equal(multiclassBlock(c, rules, 'rogue'), 'Needs Dexterity 13');
  // The class you have counts too.
  const weak = make({ classIndex: 'wizard', level: 3, abilities: { str: 15, dex: 10, con: 14, int: 10, wis: 10, cha: 10 } });
  assert.equal(multiclassBlock(weak, rules, 'barbarian'), 'Needs Intelligence 13 (for your Wizard levels)');
});

test('hit points for several classes', () => {
  // Fighter 1 (d10) + Wizard 1 (d6), Constitution +2: 10 + 2 + (4 + 2) average, 10 + 2 + (6 + 2) at most.
  const c = make({ classIndex: 'fighter', level: 2, multiclass: [{ classIndex: 'wizard', subclassIndex: null, level: 1 }] });
  assert.equal(averageHpFor(c, rules, 2), 18);
  assert.equal(maxHpFor(c, rules, 2), 20);
});

test('the server keeps only well-formed background bonuses and multiclass picks', () => {
  const ok = sanitizeCharacter(make({ classIndex: 'fighter', choices: { backgroundBonus: { dex: 2, con: 1 }, multiclassPicks: [{ classIndex: 'rogue', skill: 'stealth' }] } }));
  assert.deepEqual(ok.choices.backgroundBonus, { dex: 2, con: 1 });
  assert.deepEqual(ok.choices.multiclassPicks, [{ classIndex: 'rogue', skill: 'stealth' }]);
  const greedy = sanitizeCharacter(make({ classIndex: 'fighter', choices: { backgroundBonus: { dex: 2, con: 2 } } }));
  assert.equal(greedy.choices.backgroundBonus, undefined);
  const odd = sanitizeCharacter(make({ classIndex: 'fighter', choices: { backgroundBonus: { dex: 5 } as never } }));
  assert.equal(odd.choices.backgroundBonus, undefined);
});

test('Soldier: one kind of Gaming Set, chosen at creation', () => {
  const soldier = make({ classIndex: 'fighter', backgroundIndex: 'soldier' });
  const need = neededChoices(soldier, rules).find((n) => n.kind === 'backgroundTool');
  assert.ok(need, 'the Soldier has a Gaming Set to choose');
  assert.ok(openChoices(soldier, rules).includes(need.label), 'it is required');
  const chosen = make({ classIndex: 'fighter', backgroundIndex: 'soldier', choices: { backgroundTool: 'Dragonchess' } });
  assert.ok(!openChoices(chosen, rules).includes(need.label));
  assert.ok(toolProficiencies(chosen, rules).includes('Dragonchess'));
  // Another background doesn't get it (a tool left over from switching), and the server drops made-up tools.
  assert.ok(!toolProficiencies({ ...chosen, backgroundIndex: 'sage' }, rules).includes('Dragonchess'));
  assert.equal(switchBackground(chosen, rules, 'sage').choices?.backgroundTool, undefined);
  assert.equal(sanitizeCharacter(make({ choices: { backgroundTool: 'Lute' } })).choices.backgroundTool, undefined);
  assert.equal(sanitizeCharacter(chosen).choices.backgroundTool, 'Dragonchess');
});

test('taking a character back on a new phone', () => {
  const me = { id: 'new-phone', name: 'Ana' };
  const thorin = { name: 'Thorin', ownerId: 'old-phone' };
  // Same player name, old phone gone quiet: taken.
  assert.deepEqual(claimCheck(thorin, me, { name: 'ana ', connected: false }, false), { result: 'take' });
  // The old phone's player left the game, but the character has the player's name.
  assert.deepEqual(claimCheck({ name: 'Ana', ownerId: 'old-phone' }, me, undefined, false), { result: 'take' });
  // Another name: the DM is asked.
  assert.deepEqual(claimCheck(thorin, me, { name: 'Bo', connected: false }, false), { result: 'ask' });
  // Nobody's character (pre-made, retired): the DM is asked.
  assert.deepEqual(claimCheck({ name: 'Ana', ownerId: null }, me, undefined, false), { result: 'ask' });
  // Someone is playing it: no.
  assert.ok('error' in claimCheck(thorin, me, { name: 'Ana', connected: true }, false));
  // One character per player.
  assert.ok('error' in claimCheck(thorin, me, { name: 'Ana', connected: false }, true));
  assert.ok('error' in claimCheck({ name: 'Thorin', ownerId: 'new-phone' }, me, undefined, false));
});
