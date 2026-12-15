// Upper floors: an inn has stairs up; the DM makes the floor above (same outline,
// guest rooms, no front door), the party goes up and comes back down the stairs.
import { check, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana'] });
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('world-new').click();
  await dm.locator('[data-testid="new-place-form"] .segmented button', { hasText: 'Building' }).first().click();
  await dm.getByLabel('Kind of building').selectOption('inn');
  await dm.getByLabel('Name').fill('The Wet Dog');
  await dm.getByTestId('preview-place').click();
  await dm.getByTestId('preview-use').click();
  await table.locator('[data-place="building"]').waitFor();

  // Stairs up: make the floor above.
  const stairs = dm.locator('.ways-list li').filter({ hasText: /Stairs up/ });
  await stairs.getByRole('button', { name: 'Make' }).click();
  await dm.getByTestId('place-preview').waitFor();
  await dm.getByTestId('preview-use').click();
  await dm.getByTestId('place-name').filter({ hasText: 'The Wet Dog: upstairs' }).waitFor();
  check((await dm.locator('.ways-list li').filter({ hasText: 'Outside' }).count()) === 0, 'no front door upstairs');

  // Back down the stairs.
  await dm.locator('.ways-list li').filter({ hasText: 'Stairs down' }).getByRole('button', { name: 'Go out' }).click();
  await dm.getByTestId('place-name').filter({ hasText: /^The Wet Dog$/ }).waitFor();
  // The stairs now lead to the floor that was made.
  await dm.locator('.ways-list li').filter({ hasText: /Stairs up/ }).getByRole('button', { name: 'Go in' }).waitFor();
}
