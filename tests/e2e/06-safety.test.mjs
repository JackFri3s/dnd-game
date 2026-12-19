// The safety net: the DM's undo, error reports, limits on guessing game codes,
// and nightly backups that open as a copy.
import { addMonster, check, startGame, until } from './helpers.mjs';

/**
 * Runs the nightly backup job on the local test server, as the scheduler would. (This is
 * the local server's own way in; the Local Explorer's "scheduled" call answers "ok" without
 * running the job's backups here.)
 */
const nightlyJob = (t) => fetch(t.base + '/cdn-cgi/handler/scheduled?cron=' + encodeURIComponent('17 3 * * *')).then((r) => r.ok);

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana'] });

  // Undo adding a monster, then undo damage to it.
  const addOgre = async () => {
    await addMonster(dm, 'ogre', 'Ogre');
    await table.getByTestId('token-Ogre').waitFor();
  };
  await addOgre();
  await dm.locator('[data-testid="dm-undo"][aria-label="Undo: adding Ogre"]').waitFor();
  // (after a quiet while the game sleeps on the server and wakes for the next request: Undo still works)
  await dm.waitForTimeout(15000);
  await dm.getByTestId('dm-undo').click();
  await table.getByTestId('token-Ogre').waitFor({ state: 'detached' });
  await addOgre();
  await dm.getByTestId('token-Ogre').click();
  const hp = () => dm.locator('.token-status').first().innerText();
  const hpBefore = await hp();
  await dm.getByLabel('HP amount').fill('3');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await dm.locator('[data-testid="dm-undo"][aria-label="Undo: damage to Ogre"]').waitFor();
  check((await hp()) !== hpBefore, 'damage should change the hit points');
  await dm.getByTestId('dm-undo').click();
  await until(async () => (await hp()) === hpBefore, 'undoing damage should restore the hit points');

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
  check(await nightlyJob(t), 'the nightly job should run');
  // The job carries on after it answered, and the list is read when the Campaign tab
  // opens: open it again until ours is there.
  // (a CSS locator: the list sits in the closed "More" section, which role queries skip)
  const open = dm.getByTestId('nightly-backups').locator('button', { hasText: 'Open as a copy' }).first();
  await until(async () => {
    await dm.getByTestId('tab-party').click();
    await dm.getByTestId('dm-menu').click();
    await dm.getByTestId('tab-campaign').click();
    await dm.getByTestId('nightly-backups').getByText('Loading…').waitFor({ state: 'detached' });
    return (await open.count()) > 0;
  }, 'a nightly backup of the campaign should be listed', { timeout: 30000, every: 500 });
  await dm.locator('details.more summary').first().click();
  await open.click();
  await dm.getByTestId('campaign-name').filter({ hasText: '(backup' }).waitFor();
}
