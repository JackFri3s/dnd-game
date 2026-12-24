// Ammunition (SRD 5.2.1): one piece per attack roll, half of what a fight used found again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ammoFor, ammoLeft, ammoText, toPickUp, withoutOne } from '../../shared/ammo.ts';
import { derive, emptyCharacter, type RulesData, type RulesItem } from '../../shared/rules.ts';

const rules = JSON.parse(readFileSync(new URL('../../client/src/rules/srd-2024.json', import.meta.url), 'utf8')) as RulesData;
const item = (index: string) => rules.items.find((i) => i.index === index)!;

test('every weapon with the Ammunition property fires a kind of ammunition from the rules', () => {
  const kinds = Object.fromEntries(rules.items.filter((i) => i.weapon?.properties.includes('Ammunition')).map((i) => [i.index, ammoFor(i)?.index]));
  assert.deepEqual(kinds, {
    blowgun: 'needles', 'hand-crossbow': 'bolts', 'heavy-crossbow': 'bolts', 'light-crossbow': 'bolts', longbow: 'arrows', shortbow: 'arrows',
    musket: 'bullets-firearm', pistol: 'bullets-firearm', sling: 'bullets-sling',
  });
  for (const k of Object.values(kinds)) assert.ok(item(k!), k);
  assert.equal(ammoFor(item('dagger')), null, 'thrown weapons are not ammunition');
});

test("the table's own weapons are told by their name; one that doesn't say isn't counted", () => {
  const own = (name: string): RulesItem => ({ ...item('longbow'), index: 'hb-1', name });
  assert.equal(ammoFor(own('Elven Bow'))?.index, 'arrows');
  assert.equal(ammoFor(own('Star Thrower')), null);
});

test('a shot uses one piece, also of arrows typed in by hand; the last one leaves the bag', () => {
  const arrows = ammoFor(item('longbow'))!;
  let items = [{ index: 'longbow', name: 'Longbow', qty: 1 }, { index: 'arrows', name: 'Arrows', qty: 1 }, { index: null, name: 'arrows', qty: 2 }, { index: 'bolts', name: 'Bolts', qty: 5 }];
  assert.equal(ammoLeft(items, arrows), 3);
  items = withoutOne(items, arrows) as typeof items;
  assert.equal(ammoLeft(items, arrows), 2);
  assert.ok(!items.some((i) => i.index === 'arrows'));
  items = withoutOne(withoutOne(items, arrows), arrows) as typeof items;
  assert.deepEqual(items.map((i) => [i.name, i.qty]), [['Longbow', 1], ['Bolts', 5]]);
});

test('half of what was used is found, rounded down, each kind by itself', () => {
  assert.deepEqual(toPickUp({ arrows: 5, bolts: 1 }).map((x) => ammoText(x.qty, x.kind)), ['2 arrows']);
  assert.deepEqual(toPickUp({ arrows: 2 }).map((x) => ammoText(x.qty, x.kind)), ['1 arrow']);
  assert.deepEqual(toPickUp(undefined), []);
});

test('the sheet knows how much is left for each weapon', () => {
  const d = derive({ ...emptyCharacter('c1'), items: [{ index: 'longbow', name: 'Longbow', qty: 1 }, { index: 'mace', name: 'Mace', qty: 1 }] }, rules);
  assert.equal(d.attacks.find((a) => a.weapon === 'longbow')?.ammo?.left, 0);
  assert.equal(d.attacks.find((a) => a.weapon === 'mace')?.ammo, undefined);
});
