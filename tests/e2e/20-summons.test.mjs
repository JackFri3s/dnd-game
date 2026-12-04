// Summons: a wizard casts Find Familiar as a ritual and picks an owl; she can switch to it.
import { centre, check, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'], start: false });
  const [p] = phones;
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill('Ana');
  await p.getByLabel('Class', { exact: true }).selectOption('wizard');
  await p.getByLabel('Level', { exact: true }).fill('5');
  await p.getByLabel('Species', { exact: true }).selectOption('human');
  await p.getByLabel('Intelligence', { exact: true }).fill('16');
  await p.getByLabel('Max HP').fill('30');
  for (const name of ['Find Familiar', 'Animate Dead']) {
    await p.getByLabel('Add spell').fill(name.toLowerCase());
    await p.locator('.chip').filter({ hasText: new RegExp(`^\\+ ${name}`) }).click();
  }
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();
  await dm.getByTestId('start-campaign').click();
  await p.getByTestId('player-game').waitFor();

  // Find Familiar as a ritual: no slot used.
  await p.getByTestId('card-Find Familiar').click();
  await p.getByTestId('as-ritual').check();
  await p.getByTestId('summon-pick').selectOption({ label: 'Owl' });
  await p.getByTestId('summon').click();
  await table.getByTestId('token-Owl').waitFor();

  // Animate Dead with a level 3 slot: one skeleton.
  await p.getByTestId('card-Animate Dead').click();
  await p.getByTestId('summon-pick').selectOption({ label: 'Skeleton' });
  await p.getByTestId('summon').click();
  await table.getByTestId('token-Skeleton').waitFor();

  // Tap the owl to control it, then go back.
  await p.waitForTimeout(300);
  const o = await centre(p.getByTestId('token-Owl'));
  await p.mouse.click(o.x, o.y);
  await p.getByTestId('summon-controls').waitFor();
  check(await p.getByTestId('monster-block').count() === 1, 'the owl\'s stat block is shown');
  await p.getByTestId('back-to-character').click();
  await p.getByTestId('card-Find Familiar').waitFor();

  // A second familiar replaces the first.
  await p.getByTestId('card-Find Familiar').click();
  await p.getByTestId('as-ritual').check();
  await p.getByTestId('summon-pick').selectOption({ label: 'Cat' });
  await p.getByTestId('summon').click();
  await table.getByTestId('token-Cat').waitFor();
  await table.getByTestId('token-Owl').waitFor({ state: 'detached' });
}
