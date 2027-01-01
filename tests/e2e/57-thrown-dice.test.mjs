// Dice are thrown over the Main Screen: a player's roll ends on the number the phone shows and
// goes away soon; a die is thrown for an attack, but nothing for a monster nobody sees. And the
// Main Screen says when the browser keeps the sound back, until somebody taps it.
import { addMonster, check, quietFor, startGame, until } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;
  // (this browser allows sound at once; a TV's waits for a tap)
  await table.addInitScript(() => {
    const real = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state').get;
    let tapped = false;
    window.addEventListener('pointerdown', () => (tapped = true), true);
    Object.defineProperty(BaseAudioContext.prototype, 'state', { get() { return tapped ? real.call(this) : 'suspended'; } });
  });
  await table.reload();
  await table.getByTestId('sound-hint').waitFor();
  await table.mouse.click(640, 300);
  await table.getByTestId('sound-hint').waitFor({ state: 'detached' });
  await table.getByTestId('sound-playing').waitFor({ state: 'attached' });

  const canvas = table.locator('.dice-layer canvas');
  check(!(await canvas.isVisible()), 'no picture of dice while none are out');
  await ana.getByRole('button', { name: 'Character', exact: true }).click();
  await ana.getByRole('button', { name: 'Strength check' }).click();
  const total = (await ana.getByTestId('roll-result').locator('strong').first().innerText()).trim();
  await canvas.waitFor({ state: 'visible' });
  await table.getByTestId('table-roll').filter({ hasText: 'Ana' }).locator('.roll-total strong', { hasText: new RegExp(`^${total}$`) }).waitFor();
  await until(async () => (await table.getByTestId('table-roll').count()) === 0, 'what it says goes again', { timeout: 6500 });
  await canvas.waitFor({ state: 'hidden' });
  // (the numbers at the creatures are painted over the dice)
  const z = (selector) => table.locator(selector).evaluate((el) => Number(getComputedStyle(el).zIndex));
  check((await z('.map-hits')) > (await z('.dice-layer')), 'dice lie under the numbers');

  // The DM's switch: no dice, the card instead.
  await dm.getByTestId('open-main-screen').click();
  await dm.getByTestId('rolling-dice').uncheck();
  await table.locator('.dice-layer').waitFor({ state: 'detached' });
  await ana.getByRole('button', { name: 'Strength check' }).click();
  await table.locator('.roll-toast').filter({ hasText: 'Ana' }).first().waitFor();
  await dm.getByTestId('rolling-dice').check();
  await table.locator('.dice-layer').waitFor({ state: 'attached' });

  // A monster the players see, and one they don't.
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await table.getByTestId('token-Goblin Warrior').waitFor();
  await dm.getByTestId('token-Goblin Warrior').click();
  await dm.getByTestId('token-hidden').click();
  await table.getByTestId('token-Goblin Warrior').waitFor({ state: 'detached' });
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await dm.getByTestId('combat-panel').waitFor();
  await quietFor(table, 1200);
  check(!(await canvas.isVisible()), 'no die for a hidden goblin');
}
