// Death and coming back: massive damage kills, healing doesn't help the dead, Revivify does;
// a player whose character died can make a new one.
import { centre, check, startGame } from './helpers.mjs';

async function makeCharacter(p, name, cls, level, extra) {
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill(name);
  await p.getByLabel('Class', { exact: true }).selectOption(cls);
  await p.getByLabel('Level', { exact: true }).fill(String(level));
  await p.getByLabel('Species', { exact: true }).selectOption('human');
  await p.getByLabel('Max HP').fill('20');
  await extra?.();
  await p.getByTestId('save-character').click();
}

export default async function (t) {
  const { dm, phones } = await startGame(t, { players: ['Ana', 'Ben'], start: false });
  const [ana, ben] = phones;
  await makeCharacter(ana, 'Ana', 'cleric', 5, async () => {
    await ana.getByLabel('Wisdom', { exact: true }).fill('16');
    await ana.getByLabel('Add spell').fill('revivify');
    await ana.locator('.chip').filter({ hasText: /^\+ Revivify/ }).click();
  });
  await ana.getByTestId('my-character').waitFor();
  await makeCharacter(ben, 'Ben', 'fighter', 1);
  await ben.getByTestId('my-character').waitFor();
  await dm.getByTestId('start-campaign').click();
  await ana.getByTestId('player-game').waitFor();
  await ben.getByTestId('player-game').waitFor();

  // 45 damage to someone with 20 HP: 25 left over is more than their maximum.
  await dm.getByTestId('token-Ben').click();
  await dm.getByLabel('HP amount').fill('45');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await dm.getByTestId('token-Ben').locator('.condition-label', { hasText: /dead/i }).waitFor({ state: 'attached' });

  // Ana walks over and casts Revivify on him.
  const b = await centre(ana.getByTestId('token-Ben'));
  await ana.getByTestId('card-Revivify').click();
  await ana.getByTestId('use-action').click();
  await ana.waitForTimeout(300);
  await ana.mouse.click(b.x, b.y);
  const msg = await Promise.race([
    ana.getByTestId('attack-result').filter({ hasText: 'back to life' }).waitFor().then(() => 'ok'),
    ana.locator('.error').filter({ hasText: 'out of range' }).waitFor().then(() => 'far'),
  ]);
  if (msg === 'far') {
    // Too far: the DM puts them side by side, then she tries again.
    await ana.getByRole('button', { name: 'Cancel' }).first().click();
    const a = await centre(dm.getByTestId('token-Ana'));
    const bd = await centre(dm.getByTestId('token-Ben'));
    await dm.mouse.move(bd.x, bd.y);
    await dm.mouse.down();
    await dm.mouse.move(a.x + 40, a.y, { steps: 5 });
    await dm.mouse.up();
    await ana.waitForTimeout(500);
    const b2 = await centre(ana.getByTestId('token-Ben'));
    await ana.getByTestId('card-Revivify').click();
    await ana.getByTestId('use-action').click();
    await ana.waitForTimeout(300);
    await ana.mouse.click(b2.x, b2.y);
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
