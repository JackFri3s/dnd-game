// Spells that change rolls: Bless shows on the map, adds to attack rolls, and ends with concentration.
import { centre, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'], start: false });
  const [p] = phones;
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill('Ana');
  await p.getByLabel('Class', { exact: true }).selectOption('cleric');
  await p.getByLabel('Level', { exact: true }).fill('1');
  await p.getByLabel('Species', { exact: true }).selectOption('human');
  await p.getByLabel('Wisdom', { exact: true }).fill('16');
  await p.getByLabel('Max HP').fill('10');
  await p.getByLabel('Add item').fill('mace');
  await p.getByRole('button', { name: '+ Mace', exact: true }).click();
  await p.getByLabel('Add spell').fill('bless');
  await p.getByRole('button', { name: '+ Bless L1', exact: true }).click();
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();
  await dm.getByTestId('start-campaign').click();
  await p.getByTestId('player-game').waitFor();

  // Bless on herself.
  await p.getByTestId('card-Bless').click();
  await p.getByTestId('use-action').click();
  let a = await centre(p.getByTestId('token-Ana'));
  await p.mouse.click(a.x, a.y);
  await p.getByTestId('cast-buff').filter({ hasText: 'Cast on 1' }).click();
  await table.getByTestId('token-Ana').locator('.condition-label', { hasText: 'Bless' }).waitFor();

  // Her mace attack gets the d4.
  await dm.getByTestId('tab-add').click();
  await dm.getByLabel('Search monsters').fill('goblin war');
  await dm.locator('.list li').filter({ has: dm.locator('strong', { hasText: /^Goblin Warrior$/ }) }).getByRole('button', { name: /^Add/ }).click();
  await p.getByTestId('attack-result').click().catch(() => {});
  await p.getByTestId('card-Mace').click();
  await p.getByTestId('use-action').click();
  await p.waitForTimeout(300);
  const g = await centre(p.getByTestId('token-Goblin Warrior'));
  await p.mouse.click(g.x, g.y);
  await p.getByTestId('attack-result').filter({ hasText: /Bless [+-]\d/ }).waitFor();

  // Stopping concentration ends it.
  await p.locator('.concentration-row').getByRole('button', { name: 'Stop' }).click();
  await table.getByTestId('token-Ana').locator('.condition-label', { hasText: 'Bless' }).waitFor({ state: 'detached' });
}
