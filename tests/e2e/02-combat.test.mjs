// Combat: a character made by hand, monsters, attacks with conditions, concentration,
// multiattack, and death saves.
import { centre, check, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'], start: false });
  const [p] = phones;
  // A level 5 cleric with Hold Person, entered by hand.
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill('Ana');
  await p.getByLabel('Class', { exact: true }).selectOption('cleric');
  await p.getByLabel('Level', { exact: true }).fill('5');
  await p.getByLabel('Species', { exact: true }).selectOption('human');
  await p.getByLabel('Wisdom', { exact: true }).fill('18');
  await p.getByLabel('Max HP').fill('30');
  await p.getByLabel('Add item').fill('mace');
  await p.getByRole('button', { name: '+ Mace', exact: true }).click();
  await p.getByLabel('Add spell').fill('hold person');
  await p.locator('.chip').filter({ hasText: /^\+ Hold Person/ }).click();
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();
  await dm.getByTestId('start-campaign').click();
  await p.getByTestId('player-game').waitFor();

  // Monsters from the rules.
  await dm.getByTestId('tab-add').click();
  for (const [query, name] of [['goblin boss', 'Goblin Boss'], ['goblin war', 'Goblin Warrior']]) {
    await dm.getByLabel('Search monsters').fill(query);
    await dm.locator('.list li').filter({ has: dm.locator('strong', { hasText: new RegExp(`^${name}$`) }) }).getByRole('button', { name: /^Add/ }).click();
    await table.getByTestId(`token-${name}`).waitFor();
  }

  // Poisoned: the mace attack has disadvantage.
  await dm.getByTestId('token-Ana').click();
  await dm.locator('.conditions .pill', { hasText: 'Poisoned' }).click();
  await p.getByTestId('card-Mace').click();
  await p.getByTestId('use-action').click();
  await p.waitForTimeout(300);
  let g = await centre(p.getByTestId('token-Goblin Warrior'));
  await p.mouse.click(g.x, g.y);
  await p.getByTestId('attack-result').waitFor();
  check(/disadvantage/i.test(await p.getByTestId('attack-result').innerText()), 'poisoned attack should have disadvantage');
  await p.getByRole('button', { name: /close/i }).first().click().catch(() => {});
  await dm.locator('.conditions .pill', { hasText: 'Poisoned' }).click();

  // Hold Person with a level 3 slot: concentration.
  await p.getByTestId('card-Hold Person').click();
  await p.getByLabel('Spell slot level').selectOption('3');
  await p.getByTestId('use-action').click();
  await p.waitForTimeout(300);
  g = await centre(p.getByTestId('token-Goblin Warrior'));
  await p.mouse.click(g.x, g.y);
  await p.locator('.concentration-row').waitFor();

  // The Goblin Boss's Multiattack.
  await dm.getByTestId('token-Goblin Boss').click();
  await dm.getByTestId('multiattack').click();
  await dm.waitForTimeout(300);
  const a = await centre(dm.getByTestId('token-Ana'));
  await dm.mouse.click(a.x, a.y);
  await dm.getByTestId('attack-result').waitFor();
  check(/Multiattack/.test(await dm.getByTestId('attack-result').innerText()), 'multiattack result missing');

  // Combat; Ana drops to 0 HP and makes a death save on her turn.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await p.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await dm.getByTestId('token-Ana').click();
  await dm.getByLabel('HP amount').fill('35'); // to 0 HP, not enough left over to kill outright
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  for (let i = 0; i < 8 && !(await p.getByTestId('death-save').count()); i++) {
    await dm.getByTestId('tab-combat').click();
    await dm.getByTestId('next-turn').click();
    await p.waitForTimeout(800);
  }
  await p.getByTestId('death-save').click();
  await table.locator('[data-testid="table-roll"]', { hasText: 'Death saving throw' }).first().waitFor();
}
