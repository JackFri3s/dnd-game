// Travel: the DM picks a place on the regional map, sees how long the trip takes and what
// may happen on the way, stops for a fight on the road, then carries on and arrives.
// A trip of several days: the night in camp is a Long Rest.
import { check, makePlace, startGame } from './helpers.mjs';

export default async function (t) {
  const { dm, phones: [ana] } = await startGame(t, { players: ['Ana'] });
  await makePlace(dm, { kind: 'Village' });
  const village = (await dm.getByTestId('place-name').innerText()).trim();
  await makePlace(dm, { kind: 'Cave' });
  await dm.getByTestId('place-name').filter({ hasNotText: village }).waitFor();

  await dm.getByTestId('world-travel').click();
  await dm.getByTestId('pin-' + village).waitFor();
  await dm.getByTestId('travel-to').selectOption({ label: village });
  await dm.getByTestId('travel-pace-fast').click();
  const plan = dm.getByTestId('travel-plan');
  check(/miles/.test(await plan.innerText()), 'the trip says how far it is');

  // Roll the way until something happens on it, and play that fight.
  for (let i = 0; i < 60 && !(await dm.getByTestId('travel-fight-0').count()); i++) await dm.getByRole('button', { name: 'Roll the way again' }).click();
  await dm.getByTestId('travel-fight-0').click();
  await dm.getByTestId('travel-paused').waitFor();
  // The Travel tab stays open on the road (with "Carry on"); what's here is one tap away.
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('world-back').click();
  check((await dm.getByTestId('place-name').innerText()).includes('On the road to ' + village), 'the party is on the road');
  await dm.getByTestId('place-monsters').first().click();
  await dm.locator('.token.monster').first().waitFor();

  // Carry on: the party arrives.
  await dm.getByTestId('world-travel').click();
  await dm.getByTestId('travel-resume').click();
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('place-name').filter({ hasText: new RegExp('^' + village + '$') }).waitFor();
  await dm.getByTestId('world-all').click();
  check(!(await dm.getByTestId('all-places').innerText()).includes('On the road'), 'the stretch of road is forgotten');

  // Hurt, then two days through rough country: Ana arrives rested.
  await dm.getByTestId('token-Ana').click();
  await dm.getByLabel('HP amount').fill('7');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await ana.getByTestId('my-hp').filter({ hasText: '5/12' }).waitFor();
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('world-travel').click();
  await dm.getByTestId('travel-to').selectOption({ index: 1 });
  await dm.getByTestId('travel-pace-slow').click();
  await dm.getByLabel('Ground', { exact: true }).selectOption('rough');
  await plan.filter({ hasText: /camping .*Each night in camp is a Long Rest/s }).waitFor();
  await dm.getByTestId('travel-go').click();
  await ana.getByTestId('my-hp').filter({ hasText: '12/12' }).waitFor();
}
