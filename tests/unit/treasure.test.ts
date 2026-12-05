import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withMagic } from '../../shared/magic.ts';
import type { RulesData } from '../../shared/rules.ts';
import { addItems, coinsText, priceGp, rollCarried, rollLoot } from '../../shared/treasure.ts';
import { haggleResult, sellPrice, shopKindOf, stockFor, withDeal } from '../../shared/shops.ts';
import { difficultyOf, levelForXp, partyBudget, shareXp, xpForCr } from '../../shared/encounters.ts';
import { makeRng } from '../../shared/random.ts';

const raw = JSON.parse(readFileSync(new URL('../../client/src/rules/srd-2024.json', import.meta.url), 'utf8')) as RulesData;
const items = withMagic(raw.items);

test('coins and prices', () => {
  assert.equal(coinsText(12.53), '12 gp 5 sp 3 cp');
  assert.equal(coinsText(0), '0 gp');
  assert.equal(coinsText(1500), '1,500 gp');
  assert.equal(priceGp('1,500 gp'), 1500);
  assert.equal(priceGp('5 sp'), 0.5);
  assert.equal(priceGp('2 cp'), 0.02);
  assert.equal(priceGp(undefined), 0);
});

test('treasure is rolled the same for the same seed, and richer at higher levels', () => {
  assert.deepEqual(rollLoot(makeRng(7), 'chest', 3), rollLoot(makeRng(7), 'chest', 3));
  const avg = (level: number) => Array.from({ length: 200 }, (_, i) => rollLoot(makeRng(i + 1), 'chest', level).gold).reduce((a, b) => a + b, 0) / 200;
  assert.ok(avg(12) > avg(2) * 5);
  // Beasts carry nothing.
  assert.deepEqual(rollCarried(makeRng(1), 2, 'Beast'), { gold: 0, items: [] });
  assert.ok(rollCarried(makeRng(1), 0.25, 'Humanoid').gold > 0);
});

test('items stack', () => {
  const list = [{ index: 'torch', name: 'Torch', qty: 2 }];
  addItems(list, [{ index: 'torch', name: 'Torch', qty: 3 }, { index: 'dagger', name: 'Dagger', qty: 1 }]);
  assert.deepEqual(list.map((i) => [i.name, i.qty]), [['Torch', 5], ['Dagger', 1]]);
});

test('new loot can go to the top of a list', () => {
  const list = [{ index: 'rope', name: 'Rope', qty: 1 }, { index: 'torch', name: 'Torch', qty: 2 }];
  addItems(list, [{ index: 'garnet', name: 'Garnet', qty: 1 }, { index: 'torch', name: 'Torch', qty: 1 }], true);
  assert.deepEqual(list.map((i) => [i.name, i.qty]), [['Garnet', 1], ['Torch', 3], ['Rope', 1]]);
});

test('shops: what they sell, prices and haggling', () => {
  assert.equal(shopKindOf('smithy', 'Hal’s Smithy'), 'smith');
  assert.equal(shopKindOf('shop', 'Mara’s Apothecary'), 'apothecary');
  assert.equal(shopKindOf('shop', 'Ulric’s General Store'), 'general');
  assert.equal(shopKindOf('house', 'Fenn house'), null);
  const smith = stockFor('smith', items, 1);
  assert.ok(smith.some((l) => l.index === 'longsword' && l.price === 15));
  assert.ok(!smith.some((l) => l.index === 'potion-of-healing'));
  const potions = stockFor('apothecary', items, 1, { 'potion-of-healing': 3 });
  assert.equal(potions.find((l) => l.index === 'potion-of-healing')?.left, 1);
  assert.ok(!potions.some((l) => l.index === 'potion-of-greater-healing'), 'greater healing only from level 5');
  assert.ok(stockFor('apothecary', items, 5).some((l) => l.index === 'potion-of-greater-healing'));
  assert.equal(withDeal(15, -0.1), 13.5);
  assert.equal(sellPrice({ index: 'longsword', name: 'Longsword', qty: 1 }, items), 7.5);
  assert.equal(sellPrice({ index: null, name: 'Garnet (100 gp)', qty: 1, value: 100 }, items), 100);
  assert.equal(sellPrice({ index: null, name: 'A rock', qty: 1 }, items), 0);
  assert.equal(haggleResult(21).deal, -0.2);
  assert.equal(haggleResult(5).deal, 0.1);
});

test('encounters and experience', () => {
  const b = partyBudget([1, 1, 1, 1]);
  assert.deepEqual(b, { low: 200, moderate: 300, high: 400 });
  assert.equal(difficultyOf(250, b), 'moderate');
  assert.equal(difficultyOf(900, b), 'deadly');
  assert.equal(xpForCr(0.25), 50);
  assert.equal(levelForXp(299), 1);
  assert.equal(levelForXp(300), 2);
  assert.equal(levelForXp(400000), 20);
  assert.equal(shareXp(100, 3), 33);
});
