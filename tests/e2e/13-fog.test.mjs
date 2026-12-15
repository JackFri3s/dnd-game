// Fog of war: players' screens only get the monsters their characters can see;
// the dark hides what's beyond a torch; the DM sees everything and can turn the fog off.
import { check, makePlace, quietFor, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [p] = phones;
  await makePlace(dm, { kind: 'Cave' });
  await table.locator('[data-place="cave"]').waitFor();
  await table.getByTestId('fog').waitFor();
  await p.getByTestId('fog').waitFor();
  // Ana didn't choose a seat: her letters on the Main Screen face the bottom edge, not upside down.
  const turn = await table.locator('[data-testid="token-Ana"] .token-label').getAttribute('data-rotation');
  check(turn === '0', `an unseated player's token should be upright, got ${turn}`);

  // Monsters deep in the cave: the DM sees them, the party doesn't.
  await dm.getByTestId('place-monsters').first().click();
  await dm.locator('.token.monster').first().waitFor();
  await quietFor(table);
  check((await table.locator('.token.monster').count()) === 0, 'the Main Screen should not show monsters out of sight');
  check((await p.locator('.token.monster').count()) === 0, 'a phone should not show monsters out of sight');

  // Pitch dark with no light: the DM and the Main Screen say why, until someone lights a torch.
  await dm.getByTestId('dark-hint').waitFor();
  await table.getByTestId('table-dark-hint').waitFor();

  // A torch: the player's token carries light.
  await p.getByTestId('torch').click();
  await p.getByTestId('torch').and(p.locator('[aria-pressed="true"]')).waitFor();
  await dm.getByTestId('dark-hint').waitFor({ state: 'detached' });
  await table.getByTestId('table-dark-hint').waitFor({ state: 'detached' });

  // Without fog, everyone sees everything.
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('fog-toggle').click();
  await table.locator('.token.monster').first().waitFor();
  check((await table.getByTestId('fog').count()) === 0, 'no fog when it is off');
}
