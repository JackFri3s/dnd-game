// The curtain, preparing mode and hidden tokens.
import { addMonster, check, quietFor, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;

  // The curtain hides the Main Screen (in the Main Screen menu).
  await dm.getByTestId('tab-table').click();
  await dm.getByTestId('curtain-toggle').click();
  await table.getByTestId('curtain').waitFor();
  await dm.getByTestId('curtain-toggle').click();
  await table.getByTestId('curtain').waitFor({ state: 'detached' });

  // Preparing: everyone waits, and what the DM adds stays hidden.
  await dm.getByTestId('prep-toggle').click();
  await table.getByTestId('curtain').waitFor();
  await ana.getByTestId('prep-wait').waitFor();
  await addMonster(dm, 'ogre', 'Ogre');
  await dm.locator('.token.hidden-token[data-testid="token-Ogre"]').waitFor();
  await dm.getByTestId('tab-table').click();
  await dm.getByTestId('prep-toggle').click();
  await table.getByTestId('curtain').waitFor({ state: 'detached' });
  await ana.getByTestId('prep-wait').waitFor({ state: 'detached' });
  await quietFor(table);
  check((await table.getByTestId('token-Ogre').count()) === 0, 'a prepared monster stays hidden from the Main Screen');
  check((await ana.getByTestId('token-Ogre').count()) === 0, 'a prepared monster stays hidden from phones');
  const peek = await ana.evaluate(async () => {
    const code = new URLSearchParams(location.search).get('code') ?? JSON.parse(localStorage.getItem('dnd.session.player') ?? '{}').code;
    return code ? (await fetch('/api/rooms/' + code).then((r) => r.text())).includes('Ogre') : false;
  });
  check(!peek, 'the game code page does not give hidden monsters away');

  // Showing it.
  await dm.getByTestId('reveal-all').click();
  await table.getByTestId('token-Ogre').waitFor();
  await ana.getByTestId('token-Ogre').waitFor();

  // Hiding one token again.
  await dm.getByTestId('token-Ogre').click();
  await dm.getByTestId('token-hidden').click();
  await table.getByTestId('token-Ogre').waitFor({ state: 'detached' });
}
