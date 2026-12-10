// The regional map on the Main Screen: the DM shows it, and it holds only the places the
// party knows (where they have been, or what the DM says they know).
import { check, makePlace, quietFor, startGame } from './helpers.mjs';

export default async function (t) {
  const { dm, table, phones } = await startGame(t, { players: ['Ana'] });
  await makePlace(dm, { kind: 'Village' });
  const village = (await dm.getByTestId('place-name').innerText()).trim();
  await makePlace(dm, { kind: 'Cave' });
  await dm.getByTestId('place-name').filter({ hasNotText: village }).waitFor();
  const cave = (await dm.getByTestId('place-name').innerText()).trim();

  await dm.getByTestId('world-travel').click();
  await dm.getByTestId('pin-' + village).waitFor();
  // The DM says the party doesn't know the village (after all), and shows the map.
  await dm.getByTestId('travel-to').selectOption({ label: village });
  await dm.getByTestId('travel-known').click();
  await dm.locator(`.travel-pin.unknown[data-testid="pin-${village}"]`).waitFor();
  await dm.getByTestId('travel-show').click();
  await table.getByTestId('table-region').waitFor();
  await table.getByTestId('region-place-' + cave).waitFor();
  await quietFor(table);
  check(!(await table.getByTestId('region-place-' + village).count()), 'a place the party does not know stays off the Main Screen');
  // Nor does it reach the players' phones.
  const leaked = await phones[0].evaluate((name) => document.documentElement.innerHTML.includes(name), village);
  check(!leaked, 'the unknown place is not on a phone');

  // Now they know it.
  await dm.getByTestId('travel-known').click();
  await table.getByTestId('region-place-' + village).waitFor();

  // Taken off the Main Screen.
  await dm.getByTestId('travel-show').click();
  await table.getByTestId('table-region').waitFor({ state: 'detached' });
}
