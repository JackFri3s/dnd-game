// Reactions: a wizard with Shield is asked, when a hit would miss with +5 AC, whether to cast it.
import { centre, check, startGame } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, { players: ['Ana'], start: false });
  const [p] = phones;
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill('Ana');
  await p.getByLabel('Class', { exact: true }).selectOption('wizard');
  await p.getByLabel('Level', { exact: true }).fill('3');
  await p.getByLabel('Species', { exact: true }).selectOption('human');
  await p.getByLabel('Intelligence', { exact: true }).fill('16');
  await p.getByLabel('Max HP').fill('200');
  await p.getByLabel('Add spell').fill('shield');
  await p.getByRole('button', { name: '+ Shield L1', exact: true }).click();
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();
  await dm.getByTestId('start-campaign').click();
  await p.getByTestId('player-game').waitFor();

  await dm.getByTestId('tab-add').click();
  await dm.getByLabel('Search monsters').fill('goblin war');
  await dm.locator('.list li').filter({ has: dm.locator('strong', { hasText: /^Goblin Warrior$/ }) }).getByRole('button', { name: /^Add/ }).click();
  await dm.getByTestId('token-Goblin Warrior').click();

  // The goblin attacks until a hit lands that Shield would turn into a miss.
  let asked = false;
  for (let i = 0; i < 40 && !asked; i++) {
    await dm.getByRole('button', { name: 'Attack with Scimitar' }).click();
    const a = await centre(dm.getByTestId('token-Ana'));
    await dm.mouse.click(a.x, a.y);
    const which = await Promise.race([
      p.getByTestId('react-ask').waitFor().then(() => 'ask'),
      dm.getByTestId('attack-result').waitFor().then(() => 'done'),
    ]);
    if (which === 'ask') {
      asked = true;
      await p.getByTestId('react-shield').click();
      await dm.getByTestId('attack-result').filter({ hasText: 'casts Shield' }).waitFor();
    } else {
      await dm.getByTestId('attack-result').click();
    }
  }
  check(asked, 'Ana was offered Shield');
}
