// Dying looks different from dead. Death and coming back: massive damage kills, healing doesn't help the dead, Revivify does;
// a player whose character died can make a new one.
import { aim, check, dragNear, makeCharacter, startGame, tapToken, whichFirst } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, {
    players: ['Ana', 'Ben'],
    characters: [{ cls: 'cleric', level: 5, hp: 20, abilities: { Wisdom: 16 }, spells: [['revivify', 'Revivify']] }, { hp: 20 }],
  });
  const [ana, ben] = phones;

  // 25 damage to someone with 20 HP: down and dying, which looks different from dead (no cross).
  await dm.getByTestId('token-Ben').click();
  await dm.getByLabel('HP amount').fill('25');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await dm.getByTestId('dying-Ben').waitFor({ state: 'attached' });
  await dm.getByTestId('token-Ben').locator('.condition-label', { hasText: 'dying' }).waitFor({ state: 'attached' });
  check((await dm.getByTestId('token-Ben').locator('.down-cross').count()) === 0, 'a dying character has no cross');

  // 45 damage to someone with 20 HP: 25 left over is more than their maximum.
  await dm.getByTestId('token-Ben').click();
  await dm.getByLabel('HP amount').fill('45');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await dm.getByTestId('token-Ben').locator('.condition-label', { hasText: /dead/i }).waitFor({ state: 'attached' });

  // Ana walks over and casts Revivify on him.
  await ana.getByTestId('card-Revivify').click();
  await aim(ana);
  await tapToken(ana, 'Ben');
  const msg = await whichFirst({
    ok: ana.getByTestId('attack-result').filter({ hasText: 'back to life' }).waitFor(),
    far: ana.locator('.error').filter({ hasText: 'out of range' }).waitFor(),
  });
  if (msg === 'far') {
    // Too far: the DM puts them side by side, then she tries again.
    await ana.getByRole('button', { name: 'Cancel' }).first().click();
    await dragNear(dm, 'Ben', 'Ana', 40, 0);
    await ana.getByTestId('card-Revivify').click();
    await aim(ana);
    await tapToken(ana, 'Ben');
    await ana.getByTestId('attack-result').filter({ hasText: 'back to life' }).waitFor();
  }
  await dm.getByTestId('token-Ben').locator('.condition-label', { hasText: /dead/i }).waitFor({ state: 'detached' });

  // Ben dies again and makes a new character instead.
  await dm.getByTestId('token-Ben').click();
  await dm.getByLabel('HP amount').fill('45');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await dm.getByTestId('token-Ben').locator('.condition-label', { hasText: /dead/i }).waitFor({ state: 'attached' });
  await ben.getByTestId('open-character').click();
  await ben.getByTestId('retire-character').click();
  await ben.getByTestId('choose-editor').click();
  await ben.getByLabel('Name', { exact: true }).fill('Cora');
  await ben.getByLabel('Class', { exact: true }).selectOption('rogue');
  await ben.getByLabel('Level', { exact: true }).fill('1');
  await ben.getByLabel('Species', { exact: true }).selectOption('human');
  await ben.getByLabel('Max HP').fill('9');
  await ben.getByTestId('save-character').click();
  await dm.getByTestId('token-Cora').waitFor();
  check(await dm.getByTestId('token-Ben').count() === 1, 'Ben\'s body stays on the map');
}
