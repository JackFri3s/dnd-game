// Removing a player: "Keep out" stops them joining again with the code until the DM lets them
// back in; a player whose connection dropped (a reload) still comes straight back.
import { check, joinAsPlayer, startGame } from './helpers.mjs';

export default async function (t) {
  const { dm, phones, code } = await startGame(t, { players: ['Ana', 'Ben'] });
  const [ana, ben] = phones;

  // A dropped connection: Ben is back in the game at once.
  await ben.reload();
  await ben.getByTestId('player-game').waitFor();

  await dm.getByTestId('tab-party').click();
  await dm.getByRole('button', { name: /^Players/ }).click();
  await dm.getByTestId('keep-out-Ana').click();
  await dm.getByTestId('kept-out').filter({ hasText: 'Ana' }).waitFor();
  check((await dm.getByTestId('keep-out-Ana').count()) === 0, 'Ana is no longer in the list of players');

  // Ana tries the same code again: refused, with the reason.
  await joinAsPlayer(t, ana, code, 'Ana');
  await ana.getByText('The Dungeon Master removed you from this game').waitFor();
  check((await ana.getByTestId('player-game').count()) === 0, 'Ana is not in the game');
  // The list of who is kept out is the DM's alone.
  check((await ben.getByTestId('kept-out').count()) === 0, 'players do not see who is kept out');

  // The DM lets her back in: now she can join.
  await dm.getByTestId('let-in-Ana').click();
  await dm.getByTestId('kept-out').waitFor({ state: 'detached' });
  await joinAsPlayer(t, ana, code, 'Ana');
  await ana.getByTestId('player-game').waitFor();
  await dm.getByTestId('keep-out-Ana').waitFor();

  // Plain "Remove" lets them come straight back, as before.
  await dm.getByTestId('remove-Ben').click();
  await dm.getByTestId('remove-Ben').waitFor({ state: 'detached' });
  check((await dm.getByTestId('kept-out').count()) === 0, 'Ben is not kept out');
  await joinAsPlayer(t, ben, code, 'Ben');
  await ben.getByTestId('player-game').waitFor();
}
