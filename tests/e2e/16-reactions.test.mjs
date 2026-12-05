// Reactions: a wizard with Shield is asked, when a hit would miss with +5 AC, whether to cast it.
import { addMonster, check, startGame, tapToken, whichFirst } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, {
    players: ['Ana'],
    characters: [{ cls: 'wizard', level: 3, hp: 200, abilities: { Intelligence: 16 }, spells: [['shield', 'Shield']] }],
  });
  const [p] = phones;

  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await dm.getByTestId('token-Goblin Warrior').click();

  // The goblin attacks until a hit lands that Shield would turn into a miss.
  let asked = false;
  for (let i = 0; i < 40 && !asked; i++) {
    await dm.getByRole('button', { name: 'Attack with Scimitar' }).click();
    await dm.locator('.map-board.aiming').waitFor();
    await tapToken(dm, 'Ana');
    const which = await whichFirst({ ask: p.getByTestId('react-ask').waitFor(), done: dm.getByTestId('attack-result').waitFor() });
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
