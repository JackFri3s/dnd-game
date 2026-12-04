// Real dice: a player who rolls their own dice types in the result when the game asks.
import { check, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;
  await ana.getByRole('button', { name: 'Menu' }).click();
  await ana.getByTestId('real-dice-toggle').click();
  await ana.getByTestId('real-dice-toggle').filter({ hasText: 'Rolling real dice' }).waitFor();
  await ana.getByRole('button', { name: 'Menu' }).click();

  // Initiative: the phone asks for the d20.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await ana.getByTestId('roll-initiative').click();
  await ana.getByTestId('dice-ask').waitFor();
  check(/Initiative/.test(await ana.getByTestId('dice-ask').innerText()), 'the dialog says what the roll is for');
  await ana.getByLabel('d20 number 1').fill('25');
  check(await ana.getByTestId('dice-ask-done').isDisabled(), 'a d20 can not show 25');
  await ana.getByLabel('d20 number 1').fill('17');
  await ana.getByTestId('dice-ask-done').click();
  await ana.getByTestId('dice-ask').waitFor({ state: 'detached' });
  await table.locator('[data-testid="table-roll"]', { hasText: 'Initiative' }).first().waitFor();
  // The dice tumble for a moment, then show the 17 that was rolled.
  await table.locator('[data-testid="table-roll"]', { hasText: 'Initiative' }).locator('.roll-total strong', { hasText: /^17$/ }).first().waitFor();

  // Back to rolling on screen: no dialog.
  await ana.getByRole('button', { name: 'Menu' }).click();
  await ana.getByTestId('real-dice-toggle').click();
  await ana.getByTestId('real-dice-toggle').filter({ hasText: 'Roll real dice' }).waitFor();
}
