// Summons: a wizard casts Find Familiar as a ritual and picks an owl; she can switch to it.
import { check, startGame, tapToken } from './helpers.mjs';

export default async function (t) {
  const { table, phones } = await startGame(t, {
    players: ['Ana'],
    characters: [{ cls: 'wizard', level: 5, hp: 30, abilities: { Intelligence: 16 }, spells: [['find familiar', 'Find Familiar'], ['animate dead', 'Animate Dead']] }],
  });
  const [p] = phones;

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
  await tapToken(p, 'Owl');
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
