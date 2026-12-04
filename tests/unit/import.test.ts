import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sheetFromFields } from '../../client/src/characters/importPdf.ts';
import type { RulesData } from '../../shared/rules.ts';

const rules = JSON.parse(readFileSync(new URL('../../client/src/rules/srd-2024.json', import.meta.url), 'utf8')) as RulesData;

test('a filled-in sheet becomes a character', () => {
  const { character: c, notes } = sheetFromFields(
    {
      CharacterName: 'Mira Thorn',
      ClassLevel: 'Fighter 3 / Wizard 2',
      Race: 'Dwarf',
      Background: 'Soldier',
      Alignment: 'Lawful Good',
      STR: '16', DEX: '12', CON: '14', INT: '13', WIS: '10', CHA: '8',
      HPMax: '38', HPCurrent: '30',
      Athletics: '+6', // +3 STR, +3 proficiency
      Perception: '+0',
      GP: '57',
      Equipment: 'Chain Mail, Shield, 2 Daggers, Longsword, Rope',
      'Spells 1014': 'Fire Bolt',
      'Spells 1015': 'Magic Missile',
      ProficienciesLang: 'Common, Dwarvish',
    },
    rules,
  );
  assert.equal(c.name, 'Mira Thorn');
  assert.equal(c.classIndex, 'fighter');
  assert.equal(c.level, 5);
  assert.deepEqual(c.multiclass, [{ classIndex: 'wizard', subclassIndex: null, level: 2 }]);
  assert.equal(c.speciesIndex, 'dwarf');
  assert.equal(c.backgroundIndex, 'soldier');
  assert.equal(c.abilities.str, 16);
  assert.equal(c.abilities.cha, 8);
  assert.deepEqual(c.hp, { max: 38, current: 30, temp: 0 });
  assert.ok(c.skills.includes('athletics'));
  assert.ok(!c.skills.includes('perception'));
  assert.equal(c.gold, 57);
  assert.equal(c.items.find((i) => i.index === 'dagger')?.qty, 2);
  assert.ok(c.items.some((i) => i.index === 'chain-mail' && i.equipped));
  assert.ok(c.items.some((i) => i.index === 'longsword'));
  assert.deepEqual(c.cantrips, ['fire-bolt']);
  assert.deepEqual(c.spells, ['magic-missile']);
  assert.ok(c.languages.includes('Dwarvish'));
  assert.deepEqual(notes, []);
});

test('it says what it couldn\'t read', () => {
  const { notes } = sheetFromFields({ CharacterName: 'X', ClassLevel: 'Gunslinger 3' }, rules);
  assert.ok(notes.some((n) => /class/i.test(n)));
  assert.ok(notes.some((n) => /STR/.test(n)));
});
