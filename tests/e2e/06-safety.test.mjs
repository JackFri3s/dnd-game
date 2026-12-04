// The safety net: the DM's undo, error reports, limits on guessing game codes,
// and nightly backups that open as a copy.
import { check, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana'] });

  // Undo adding a monster, then undo damage to it.
  const addOgre = async () => {
    await dm.getByTestId('tab-add').click();
    await dm.getByLabel('Search monsters').fill('ogre');
    await dm.locator('.list li').filter({ has: dm.locator('strong', { hasText: /^Ogre$/ }) }).getByRole('button', { name: /^Add/ }).click();
    await table.getByTestId('token-Ogre').waitFor();
  };
  await addOgre();
  await dm.getByTestId('dm-undo').filter({ hasText: 'Added Ogre' }).waitFor();
  await dm.getByTestId('dm-undo').click();
  await table.getByTestId('token-Ogre').waitFor({ state: 'detached' });
  await addOgre();
  await dm.getByTestId('token-Ogre').click();
  const hp = () => dm.locator('.token-status').first().innerText();
  const hpBefore = await hp();
  await dm.getByLabel('HP amount').fill('3');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await dm.getByTestId('dm-undo').filter({ hasText: 'Damage to Ogre' }).waitFor();
  check((await hp()) !== hpBefore, 'damage should change the hit points');
  await dm.getByTestId('dm-undo').click();
  await dm.waitForTimeout(500);
  check((await hp()) === hpBefore, 'undoing damage should restore the hit points');

  // A screen can report an error.
  const reported = await dm.evaluate(() => fetch('/api/errors', { method: 'POST', body: JSON.stringify({ message: 'test error from the test suite' }) }).then((r) => r.status));
  check(reported === 200, `error report answered ${reported}`);
  const errorsHidden = await dm.evaluate(() => fetch('/api/errors').then((r) => r.status));
  check(errorsHidden === 404, 'the error log is not readable without its token');

  // Someone guessing game codes is stopped (using a pretend address of their own).
  let status = 0;
  for (let i = 0; i < 45 && status !== 429; i++) {
    status = await dm.evaluate(() => fetch('/api/rooms/QQQQ', { headers: { 'cf-connecting-ip': '10.9.9.9' } }).then((r) => r.status));
  }
  check(status === 429, `guessing codes should be stopped, last answer ${status}`);
  const others = await dm.evaluate(() => fetch('/api/rooms/QQQQ').then((r) => r.status));
  check(others === 404, 'other visitors are not affected');

  // The nightly backup runs, and a backup opens as a copy of the campaign.
  const ran = await dm.evaluate(() =>
    fetch('/cdn-cgi/local/explorer/api/local/scheduled?worker=dnd', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cron: '17 3 * * *' }) }).then((r) => r.json()),
  );
  check(ran.success, 'the nightly job should run');
  await dm.getByTestId('tab-campaign').click();
  await dm.locator('details.more summary').click();
  const backups = dm.getByTestId('nightly-backups');
  await backups.getByRole('button', { name: 'Open as a copy' }).first().waitFor({ timeout: 15000 });
  await backups.getByRole('button', { name: 'Open as a copy' }).first().click();
  await dm.getByTestId('campaign-name').filter({ hasText: '(backup' }).waitFor();
}
