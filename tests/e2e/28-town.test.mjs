// Towns: a bigger village map with a stone wall, gates and towers, a keep, a temple,
// a market, stables, a mill and a watchtower; the party walks into the keep.
import { check, makePlace, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana'] });
  await makePlace(dm, { kind: 'Town', description: 'a market town on a river' });
  await table.locator('.place-village').waitFor();
  await dm.getByTestId('place-name').waitFor();

  const all = dm.getByRole('button', { name: /^Show all/ });
  if (await all.count()) await all.click();
  const list = await dm.locator('.list').first().innerText();
  for (const want of [/ Keep/, /Temple of/, /Guildhall/, /Stables/, /Watchtower/, /Watermill|Windmill/]) check(want.test(list), `the town should have ${want}`);

  // The keep has a floor above.
  const keep = dm.locator('.list li').filter({ hasText: / Keep · door/ });
  await keep.getByRole('button', { name: 'Walk in' }).click();
  await dm.locator('.list li').filter({ hasText: / Keep: upstairs · stairs up/ }).waitFor();
}
