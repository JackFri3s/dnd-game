// Treasure and money: the DM fills a chest, a player searches it; buying, selling and haggling
// in a smithy; giving things to a friend and the party's gold pot; experience after a fight;
// the encounter builder.
import { centre, check, startGame } from './helpers.mjs';

async function makeCharacter(p, name, cls, gold) {
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill(name);
  await p.getByLabel('Class', { exact: true }).selectOption(cls);
  await p.getByLabel('Level', { exact: true }).fill('1');
  await p.getByLabel('Species', { exact: true }).selectOption('human');
  await p.getByLabel('Max HP').fill('12');
  await p.getByLabel('Gold', { exact: true }).fill(String(gold));
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();
}

const coins = async (p) => {
  await p.getByTestId('open-character').click();
  const text = await p.getByTestId('coins').innerText();
  await p.getByText('← Close').first().click();
  return text;
};

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana', 'Ben'], start: false });
  const [p, q] = phones;
  await makeCharacter(p, 'Ana', 'rogue', 50);
  await makeCharacter(q, 'Ben', 'fighter', 5);
  await dm.getByTestId('start-campaign').click();
  await p.getByTestId('player-game').waitFor();
  await q.getByTestId('player-game').waitFor();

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
  await dm.mouse.move(a.x - 120, a.y - 90);
  await dm.mouse.down();
  await dm.mouse.move(a.x + 120, a.y + 90, { steps: 6 });
  await dm.mouse.up();
  await dm.waitForTimeout(500);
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

  // The smithy: buy a dagger, sell the garnet, haggle.
  await p.getByTestId('open-shop').click();
  await p.getByTestId('shop').waitFor();
  await p.getByTestId('buy-dagger').click();
  await p.getByTestId('shop-coins').filter({ hasText: /^73 gp$/ }).waitFor();
  await p.getByTestId('shop-sell-tab').click();
  await p.locator('[data-testid="shop"] li', { hasText: 'Garnet' }).getByRole('button', { name: 'Sell 1' }).click();
  await p.getByTestId('shop-coins').filter({ hasText: /^173 gp$/ }).waitFor();
  await p.getByTestId('haggle').click();
  await p.getByTestId('haggle').waitFor({ state: 'detached' });
  check(/off|more|usual/.test(await p.getByTestId('shop').innerText()), 'the haggle result is shown');
  await p.getByText('← Back to the map').click();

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
  await p.getByText('← Back to the map').click();
  await q.getByTestId('open-bag').click();
  await q.locator('[data-testid="bag"] li', { hasText: 'Torch' }).waitFor();
  check((await q.locator('[data-testid="bag"] .kv').first().innerText()).includes('15 gp'), 'Ben has 5 + 10 gp');
  await q.getByText('← Back to the map').click();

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
    await dm.waitForTimeout(300);
  }
  await dm.getByTestId('tab-combat').click();
  await dm.getByRole('button', { name: 'End fight' }).click();
  await dm.getByTestId('xp-banner').filter({ hasText: '100 XP' }).click();
  await dm.getByTestId('award-xp').filter({ hasText: '50 XP each' }).click();
  await dm.getByTestId('xp-banner').waitFor({ state: 'detached' });
  await dm.getByTestId('xp-manual').fill('250');
  await dm.getByTestId('xp-manual-give').click();
  await p.getByTestId('open-character').click();
  await p.getByTestId('can-level-up').waitFor();
}
