// The screens stay quick while the game goes on: a change that has nothing to do with what the
// party sees (a player's setting, a monster walking in the dark) doesn't paint the fog of war
// again on the DM's map or the phones; a torch does.
import { addMonster, check, dragToken, makePlace, quietFor, startGame, until } from './helpers.mjs';

const paints = (page) => page.locator('.map-board').first().evaluate((b) => Number(b.dataset.fogPaints ?? 0));

export default async function (t) {
  const { dm, phones } = await startGame(t, { players: ['Ana'] });
  const [p] = phones;
  await makePlace(dm, { kind: 'Village' });
  await dm.getByTestId('place-name').waitFor();
  await addMonster(dm, 'goblin warrior', 'Goblin Warrior');
  await until(async () => (await paints(dm)) > 0 && (await paints(p)) > 0, 'the fog should be painted on the DM’s map and the phone');
  await quietFor(dm, 800);
  const dmBefore = await paints(dm);
  const phoneBefore = await paints(p);

  // A player's own setting, and the DM moving a monster: the fog stays as it is.
  await p.getByTestId('menu').last().click();
  await p.getByTestId('real-dice-toggle').click();
  await p.getByTestId('real-dice-toggle').and(p.locator('[aria-pressed="true"]')).waitFor();
  await p.getByTestId('real-dice-toggle').click();
  await p.getByTestId('menu').last().click();
  await dragToken(dm, 'Goblin Warrior', 80, 0);
  await quietFor(dm, 800);
  check((await paints(dm)) === dmBefore, `the DM's fog should not be painted again, it was ${(await paints(dm)) - dmBefore} times`);
  check((await paints(p)) === phoneBefore, `the phone's fog should not be painted again, it was ${(await paints(p)) - phoneBefore} times`);

  // A torch changes what the party sees: painted again.
  await p.getByTestId('torch').click();
  await p.getByTestId('torch').and(p.locator('[aria-pressed="true"]')).waitFor();
  await until(async () => (await paints(dm)) > dmBefore, 'a torch should paint the fog again');
}
