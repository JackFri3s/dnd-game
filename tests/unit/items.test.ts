import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asSpellScroll, scrollSpellName, withMagic } from '../../shared/magic.ts';
import { carriedWeight, itemWeight, type CharacterItem, type RulesData } from '../../shared/rules.ts';
import { boughtItems, bundleOf, sellPrice, stockFor } from '../../shared/shops.ts';
import { priceGp } from '../../shared/treasure.ts';

// Items, prices and weights: checked against the SRD 5.2.1 equipment tables.

const raw = JSON.parse(readFileSync(new URL('../../client/src/rules/srd-2024.json', import.meta.url), 'utf8')) as RulesData;
const items = withMagic(raw.items);
const item = (index: string) => {
  const found = items.find((i) => i.index === index);
  assert.ok(found, `${index} is in the rules`);
  return found;
};

test('prices and weights match the SRD 5.2.1 tables', () => {
  // [index, price in gp, weight in lb (undefined: none)]
  const table: [string, number, number | undefined][] = [
    ['dart', 0.05, 0.25], ['javelin', 0.5, 2], ['mace', 5, 4], ['spear', 1, 3], ['pike', 5, 18], ['hand-crossbow', 75, 3], ['longbow', 50, 2],
    ['chain-shirt', 50, 20], ['alchemists-fire', 50, 1], ['antitoxin', 50, undefined], ['basket', 0.4, 2], ['bedroll', 1, 7], ['bell', 1, undefined],
    ['blanket', 0.5, 3], ['caltrops', 1, 2], ['chain', 5, 10], ['chest', 5, 25], ['climbers-kit', 25, 12], ['clothes-fine', 15, 6],
    ['clothes-travelers', 2, 4], ['component-pouch', 25, 2], ['parchment', 0.1, undefined], ['robe', 1, 4], ['sack', 0.01, 0.5],
    ['spikes-iron', 1, 5], ['spellbook', 25, 3], ['poisoners-kit', 50, 2], ['viol', 30, 1], ['oil', 0.1, 1],
    ['arrows', 1, 1], ['bolts', 1, 1.5], ['bullets-firearm', 3, 2], ['bullets-sling', 0.04, 1.5], ['needles', 1, 1],
  ];
  for (const [index, price, weight] of table) {
    assert.equal(priceGp(item(index).cost), price, `${index} costs ${price} gp`);
    assert.equal(item(index).weight, weight, `${index} weighs ${weight} lb`);
  }
});

test('weapon damage matches the SRD 5.2.1 weapon table', () => {
  const dmg = (index: string) => `${item(index).weapon?.damage} ${item(index).weapon?.type}`;
  assert.equal(dmg('sling'), '1d4 Bludgeoning');
  assert.equal(dmg('trident'), '1d8 Piercing');
  assert.equal(dmg('morningstar'), '1d8 Piercing');
  assert.deepEqual(item('war-pick').weapon?.properties, ['Versatile']);
});

test('ammunition and iron spikes come in bundles', () => {
  assert.equal(item('arrows').bundle, 20);
  assert.equal(item('bolts').bundle, 20);
  assert.equal(item('bullets-firearm').bundle, 10);
  assert.equal(item('bullets-sling').bundle, 20);
  assert.equal(item('needles').bundle, 50);
  assert.equal(item('spikes-iron').bundle, 10);
  assert.equal(bundleOf({ index: 'dagger' }, items), 1);
  // 1 gp buys 20 arrows; 2 × buys 40.
  const line = stockFor('smith', items, 1).find((l) => l.index === 'arrows')!;
  assert.deepEqual([line.price, line.bundle], [1, 20]);
  assert.deepEqual(boughtItems(item('arrows'), 2), [{ index: 'arrows', name: 'Arrows', qty: 40 }]);
  // They sell by the bundle: half of 1 gp for 20.
  assert.equal(sellPrice({ index: 'arrows', name: 'Arrows', qty: 20 }, items), 0.5);
  // 20 arrows weigh 1 lb, and one arrow a twentieth of that.
  assert.equal(itemWeight({ index: 'arrows', name: 'Arrows', qty: 20 }, items), 1);
  assert.equal(itemWeight({ index: 'arrows', name: 'Arrows', qty: 1 }, items), 0.05);
});

test('Oil comes in its own flask: packs list no empty Flasks beside it, but a Flask is still sold', () => {
  assert.deepEqual([priceGp(item('flask').cost), item('flask').weight, item('flask').kind], [0.02, 1, 'gear']);
  assert.ok(stockFor('general', items, 1).some((l) => l.index === 'flask'));
  for (const pack of items.filter((i) => i.kind === 'pack')) {
    assert.ok(!pack.contents?.some((c) => c.index === 'flask'), `${pack.name} has no empty flasks`);
  }
  assert.equal(item('explorers-pack').contents?.find((c) => c.index === 'oil')?.qty, 2);
  assert.equal(item('burglars-pack').contents?.find((c) => c.index === 'oil')?.qty, 7);
  // A Flask in an old saved character weighs and sells again.
  assert.equal(itemWeight({ index: 'flask', name: 'Flask', qty: 3 }, items), 3);
  assert.equal(sellPrice({ index: 'flask', name: 'Flask', qty: 1 }, items), 0.01);
});

test('a pack weighs what is in it, counted once', () => {
  for (const pack of items.filter((i) => i.kind === 'pack')) {
    const inside = carriedWeight(pack.contents ?? [], 0, items);
    assert.equal(inside, pack.weight, `${pack.name}: contents weigh ${inside} lb, the table says ${pack.weight} lb`);
    // A character holding the pack and its contents carries the contents' weight only.
    const carried: CharacterItem[] = [{ index: pack.index, name: pack.name, qty: 1 }, ...(pack.contents ?? [])];
    assert.equal(carriedWeight(carried, 0, items), pack.weight);
  }
  // Buying one hands over the contents, and the pack's name alone is worth nothing to a shop.
  assert.deepEqual(boughtItems(item('explorers-pack'), 1), item('explorers-pack').contents);
  assert.equal(sellPrice({ index: 'explorers-pack', name: "Explorer's Pack", qty: 1 }, items), 0);
  // Coins: 50 to a pound.
  assert.equal(carriedWeight([], 100, items), 2);
});

test('scrolls typed by hand are recognised by the spell name', () => {
  assert.equal(scrollSpellName('Scroll of Fire Bolt'), 'Fire Bolt');
  assert.equal(scrollSpellName('Spell Scroll (Cure Wounds)'), 'Cure Wounds');
  assert.equal(scrollSpellName('Spell scroll: Bless'), 'Bless');
  assert.equal(scrollSpellName('Fireball scroll'), 'Fireball');
  assert.equal(scrollSpellName('Spell Scroll (Level 1: Magic Missile)'), 'Magic Missile');
  assert.equal(scrollSpellName('Longsword'), null);

  const typed = (name: string): CharacterItem => asSpellScroll({ index: null, name, qty: 1 }, raw.spells);
  assert.deepEqual(typed('Scroll of Fire Bolt'), { index: 'spell-scroll-cantrip', name: 'Scroll of Fire Bolt', qty: 1, spell: 'fire-bolt' });
  assert.deepEqual(typed('Spell Scroll (Cure Wounds)'), { index: 'spell-scroll-level-1', name: 'Spell Scroll (Cure Wounds)', qty: 1, spell: 'cure-wounds' });
  assert.equal(typed('scroll of fireball').index, 'spell-scroll-level-3');
  // Not a spell, or not a scroll: left alone.
  assert.deepEqual(typed('Scroll of Unknown Wonders'), { index: null, name: 'Scroll of Unknown Wonders', qty: 1 });
  const caseItem: CharacterItem = { index: 'case-map-or-scroll', name: 'Case, Map or Scroll', qty: 1 };
  assert.equal(asSpellScroll(caseItem, raw.spells), caseItem);
  // A scroll that already has its spell keeps it.
  const shop: CharacterItem = { index: 'spell-scroll-level-1', name: 'Spell Scroll, Level 1', qty: 1, spell: 'bless' };
  assert.equal(asSpellScroll(shop, raw.spells), shop);
});
