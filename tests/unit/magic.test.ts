import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encumbrance, speedWithLoad, withMagic, scrollNumbers, itemActive, magicOf } from '../../shared/magic.ts';
import { derive, emptyCharacter, type RulesData } from '../../shared/rules.ts';

const raw = JSON.parse(readFileSync(new URL('../../client/src/rules/srd-2024.json', import.meta.url), 'utf8')) as RulesData;
const rules: RulesData = { ...raw, items: withMagic(raw.items) };

function fighter() {
  return { ...emptyCharacter('c1'), name: 'Ana', classIndex: 'fighter', speciesIndex: 'human', level: 1, abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 10, cha: 10 } };
}

test('encumbrance rules', () => {
  assert.equal(encumbrance('off', 999, 10).speed, null);
  assert.equal(encumbrance('capacity', 150, 10).speed, null);
  assert.equal(encumbrance('capacity', 151, 10).speed, 5);
  assert.equal(encumbrance('capacity', 301, 10).speed, 0);
  assert.equal(encumbrance('variant', 51, 10).minus, 10);
  assert.equal(encumbrance('variant', 101, 10).minus, 20);
  assert.equal(encumbrance('variant', 101, 10).heavy, true);
  assert.equal(encumbrance('capacity', 200, 10, 'Large').speed, null);
});

test('Speed after the load, under each rule', () => {
  const load = { carried: 160, str: 10 };
  assert.equal(speedWithLoad(30, 'off', load).speed, 30);
  assert.equal(speedWithLoad(30, undefined, load).speed, 30);
  assert.equal(speedWithLoad(30, 'capacity', load).speed, 5);
  assert.equal(speedWithLoad(30, 'capacity', { carried: 400, str: 10 }).speed, 0);
  assert.equal(speedWithLoad(30, 'variant', load).speed, 10);
  assert.equal(speedWithLoad(30, 'capacity', undefined).speed, 30);
});

test('scrolls and potions are known', () => {
  assert.deepEqual(scrollNumbers(1), { dc: 13, attack: 5 });
  assert.deepEqual(scrollNumbers(9), { dc: 19, attack: 11 });
  assert.equal(magicOf('potion-of-healing')?.potion?.heal, '2d4+2');
  assert.equal(magicOf('spell-scroll-level-3')?.scrollLevel, 3);
  assert.ok(rules.items.some((i) => i.index === 'spell-scroll-level-9'));
});

test('a ring works only while attuned', () => {
  const ring = magicOf('ring-of-protection');
  assert.equal(itemActive(ring, {}), false);
  assert.equal(itemActive(ring, { attuned: true }), true);
  const c = fighter();
  const base = derive(c, rules);
  const withRing = derive({ ...c, items: [{ index: 'ring-of-protection', name: 'Ring of Protection', qty: 1, attuned: true }] }, rules);
  assert.equal(withRing.ac, base.ac + 1);
  assert.equal(withRing.saves.str, base.saves.str + 1);
});

test('gauntlets set Strength; +1 weapons; carried weight', () => {
  const c = { ...fighter(), abilities: { ...fighter().abilities, str: 10 } };
  const d = derive({ ...c, items: [{ index: 'gauntlets-of-ogre-power', name: 'Gauntlets of Ogre Power', qty: 1, attuned: true }, { index: 'longsword', name: 'Longsword', qty: 1, plus: 1 }] }, rules);
  assert.equal(d.scores.str, 19);
  const sword = d.attacks.find((a) => a.name === 'Longsword')!;
  // STR 19 (+4), proficiency +2, magic +1.
  assert.equal(sword.toHit, 7);
  assert.match(sword.damage, /^1d8\+5 /);
  assert.equal(d.carried, 2 + 3);
  assert.equal(d.capacity, 15 * 19);
});
