// Treasure and money: the DM fills a chest, a player searches it; buying, selling and haggling
// in a smithy (arrows come 20 for 1 gp and sell by the bundle); giving things to a friend and the party's gold pot; experience after a fight;
// the encounter builder.
import { centre, check, drag, startGame } from './helpers.mjs';

const coins = async (p) => {
  await p.getByTestId('open-character').click();
  const text = await p.getByTestId('coins').innerText();
  await p.getByRole('button', { name: 'Close', exact: true }).first().click();
  return text;
};

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana', 'Ben'], characters: [{ cls: 'rogue', gold: 50, items: [['ring of prot', 'Ring of Protection']] }, { gold: 5 }] });
  const [p, q] = phones;

  // The DM puts a chest next to Ana and a smithy around her.
  await dm.getByTestId('token-Ana').waitFor();
  const a = await centre(dm.getByTestId('token-Ana'));
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('edit-map').click();
  await dm.getByTestId('tool-add').click();
  await dm.getByRole('button', { name: 'Chest', exact: true }).click();
  await dm.mouse.click(a.x + 40, a.y);
  await dm.getByTestId('tool-draw').click();
  await dm.getByLabel('Kind of building').selectOption('smithy');
  await drag(dm, { x: a.x - 120, y: a.y - 90 }, { x: a.x + 120, y: a.y + 90 }, 6);
  // (drawn and sent: the editor can undo it now; later requests reach the server after it)
  await dm.locator('[data-testid="edit-undo"]:not([disabled])').waitFor();
  await dm.getByTestId('edit-done').click();

  // The DM decides what's in the chest.
  await dm.getByTestId('treasure-tool').click();
  await dm.mouse.click(a.x + 40, a.y);
  await dm.getByTestId('loot-bar').waitFor();
  await dm.getByTestId('loot-gold').fill('25');
  await dm.getByTestId('loot-items').fill('Garnet (100 gp), 2 Torch');
  await dm.getByTestId('loot-save').click();
  await dm.getByTestId('loot-bar').filter({ hasText: 'You chose' }).waitFor();
  await dm.getByTestId('treasure-tool').click();

  // Ana searches it.
  await p.getByTestId('search-chest').click();
  await p.getByTestId('attack-result').filter({ hasText: /Garnet \(100 gp\)/ }).waitFor();
  check(/25 gp/.test(await p.getByTestId('attack-result').innerText()), 'the coins are found too');
  await p.getByTestId('search-chest').waitFor({ state: 'detached' });
  check((await coins(p)) === '75 gp', 'Ana has 50 + 25 gp');

  // Ana attunes to her ring (the shop says why it can't be sold).
  await p.getByTestId('open-character').click();
  await p.getByTestId('item-Ring of Protection').getByRole('button', { name: 'Attune' }).click();
  await p.getByTestId('item-Ring of Protection').getByRole('button', { name: 'Attuned' }).waitFor();
  await p.getByRole('button', { name: 'Close', exact: true }).first().click();

  // The smithy: buy a dagger, sell the garnet, haggle.
  await p.getByTestId('open-shop').click();
  await p.getByTestId('shop').waitFor();
  // Weights are shown, so nobody buys more than they can carry.
  await p.locator('[data-testid="shop"] li', { hasText: 'Dagger' }).filter({ hasText: '1 lb' }).first().waitFor();
  await p.getByTestId('shop-carrying').waitFor();
  await p.getByTestId('buy-dagger').click();
  await p.getByTestId('shop-coins').filter({ hasText: /^73 gp$/ }).waitFor();
  await p.getByTestId('shop-said').filter({ hasText: 'Bought Dagger' }).waitFor();
  await p.locator('[data-testid="shop"] li', { hasText: 'Arrows (20)' }).getByLabel('How many Arrows').fill('2');
  await p.getByTestId('buy-arrows').click();
  await p.getByTestId('shop-coins').filter({ hasText: /^71 gp$/ }).waitFor();
  await p.getByTestId('shop-sell-tab').click();
  // "Bought …" was about the other list: it goes.
  await p.getByTestId('shop-said').waitFor({ state: 'detached' });
  await p.locator('[data-testid="shop"] li', { hasText: 'Ring of Protection' }).getByText('You’re attuned to it: end that first').waitFor();
  await p.locator('[data-testid="shop"] li', { hasText: 'Garnet' }).getByRole('button', { name: 'Sell 1' }).click();
  await p.getByTestId('shop-coins').filter({ hasText: /^171 gp$/ }).waitFor();
  // Half price for a bundle of 20: 5 sp, and 20 arrows are left.
  await p.locator('[data-testid="shop"] li', { hasText: '40 × Arrows' }).getByRole('button', { name: 'Sell a bundle' }).click();
  await p.getByTestId('shop-coins').filter({ hasText: /^171 gp 5 sp$/ }).waitFor();
  await p.locator('[data-testid="shop"] li', { hasText: '20 × Arrows' }).waitFor();
  await p.getByTestId('haggle').click();
  await p.getByTestId('haggle').waitFor({ state: 'detached' });
  check(/off|more|usual/.test(await p.getByTestId('shop').innerText()), 'the haggle result is shown');
  await p.getByText('Back to the map', { exact: true }).click();

  // Ana gives Ben a torch and 10 gp, and puts 20 gp in the party pot.
  await p.getByTestId('open-bag').click();
  await p.getByTestId('bag').waitFor();
  await p.getByTestId('give-to').selectOption({ label: 'Ben' });
  await p.locator('[data-testid="bag"] li', { hasText: 'Torch' }).getByRole('button', { name: 'Give' }).click();
  await p.getByTestId('bag-gold').fill('10');
  await p.getByTestId('gold-give').click();
  await p.waitForFunction(() => document.querySelector('[data-testid="bag-gold"]').value === '');
  await p.getByTestId('bag-gold').fill('20');
  await p.getByTestId('gold-to-party').click();
  await p.getByTestId('party-gold').filter({ hasText: /^20 gp$/ }).waitFor();
  await p.getByText('Back to the map', { exact: true }).click();
  await q.getByTestId('open-bag').click();
  await q.locator('[data-testid="bag"] li', { hasText: 'Torch' }).waitFor();
  check((await q.locator('[data-testid="bag"] .kv').first().innerText()).includes('15 gp'), 'Ben has 5 + 10 gp');
  await q.getByText('Back to the map', { exact: true }).click();

  // The DM shares the pot out: 10 gp each.
  await dm.getByTestId('tab-party').click();
  await dm.getByTestId('tab-loot').click();
  await dm.getByTestId('split-gold').click();
  await dm.getByTestId('party-gold').filter({ hasText: /^0 gp$/ }).waitFor();
  check((await coins(q)) === '25 gp', 'Ben got 10 gp from the pot');

  // The encounter builder: two goblins are a fight for two level 1 characters.
  await dm.getByTestId('tab-add').click();
  await dm.getByTestId('encounter-search').fill('goblin war');
  await dm.getByTestId('encounter-add-goblin-warrior').click();
  await dm.getByTestId('encounter-add-goblin-warrior').click();
  await dm.getByTestId('encounter-difficulty').filter({ hasText: '100 XP' }).waitFor();
  check(/Low|Moderate|High|Beyond/.test(await dm.getByTestId('encounter-difficulty').innerText()), 'the difficulty is shown');
  await dm.getByTestId('encounter-place').click();
  // (On the DM's map: one may be out of the party's sight, behind a house.)
  await dm.getByTestId('token-Goblin Warrior 1').waitFor();
  await dm.getByTestId('token-Goblin Warrior 2').waitFor();

  // A fight: both goblins fall; the DM shares the XP (50 each), and gives 250 more: Ana can level up.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await dm.getByTestId('begin-combat').click();
  for (const g of ['Goblin Warrior 1', 'Goblin Warrior 2']) {
    await dm.getByTestId(`token-${g}`).click();
    await dm.getByLabel('HP amount').fill('50');
    await dm.getByRole('button', { name: 'Damage', exact: true }).click();
    await dm.locator(`[data-testid="token-${g}"].down`).waitFor();
  }
  await dm.getByTestId('tab-combat').click();
  await dm.getByRole('button', { name: 'End fight' }).click();
  // No big "Roll for initiative!" right where "End fight" was tapped: a calm note first.
  await dm.getByTestId('fight-over').waitFor();
  check((await dm.getByTestId('start-combat').count()) === 0, 'no initiative button straight after a fight');
  await dm.getByTestId('xp-banner').filter({ hasText: '100 XP' }).click();
  await dm.getByTestId('award-xp').filter({ hasText: '50 XP each' }).click();
  await dm.getByTestId('xp-banner').waitFor({ state: 'detached' });
  await dm.getByTestId('xp-manual').fill('250');
  await dm.getByTestId('xp-manual-give').click();
  await p.getByTestId('open-character').click();
  await p.getByTestId('can-level-up').waitFor();
}
