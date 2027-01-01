// Accounts and co-DMs: the DM signs in with the code from an email, or the link in it (the test
// server hands both back instead of emailing them); on a second device, signed in to the same account, the
// campaign is there and the DM joins the game as co-DM without typing its key. A third
// device needs the campaign key; the main DM can remove a co-DM.
import { check, device, startGame } from './helpers.mjs';

async function signIn(t, page, email) {
  await page.goto(t.base + '/signin');
  await page.getByTestId('account-email-input').fill(email);
  await page.getByTestId('send-sign-in').click();
  await page.getByTestId('test-sign-in-link').click();
  await page.getByTestId('use-sign-in-link').click();
  await page.getByTestId('signed-in').waitFor();
  check((await page.getByTestId('signed-in').innerText()).includes(email), 'signed in with that address');
}

/** With the code, as on an installed app: closed and opened again while its owner looks for it. */
async function signInWithCode(t, page, email) {
  await page.goto(t.base + '/signin');
  await page.getByTestId('account-email-input').fill(email);
  await page.getByTestId('send-sign-in').click();
  const code = (await page.getByTestId('test-sign-in-code').innerText()).trim();
  await page.goto(t.base + '/');
  await page.goto(t.base + '/signin');
  await page.getByText(email).waitFor();
  await page.getByTestId('sign-in-code').fill(code === '00000000' ? '11111111' : '00000000');
  await page.getByTestId('use-sign-in-code').click();
  await page.getByTestId('sign-in-error').filter({ hasText: "That code isn't right" }).waitFor();
  await page.getByTestId('sign-in-code').fill(code);
  await page.getByTestId('use-sign-in-code').click();
  await page.getByTestId('signed-in').filter({ hasText: email }).waitFor();
}

export default async function (t) {
  const { dm, code } = await startGame(t, { players: [], start: false });
  const email = `dm-${Date.now()}@example.com`;

  // The DM signs in on their own device: the campaign goes to the account.
  const dmSettings = await dm.context().newPage();
  await signInWithCode(t, dmSettings, email);
  await dmSettings.goto(t.base + '/settings');
  await dmSettings.getByTestId('account-email').filter({ hasText: email }).waitFor();
  await dmSettings.close();

  // A second device, signed in to the same account, joins as co-DM without the key.
  const laptop = await device(t, { viewport: { width: 1400, height: 900 } });
  await signIn(t, laptop, email);
  await laptop.goto(t.base + '/join?code=' + code);
  await laptop.getByTestId('switch-role').click();
  await laptop.getByLabel('Your name').fill('Bea');
  await laptop.getByTestId('co-dm').waitFor();
  await laptop.getByRole('button', { name: 'Join as co-DM' }).click();
  await laptop.getByTestId('dm-lobby').waitFor();
  await laptop.getByTestId('campaign-name').filter({ hasText: 'Test campaign' }).waitFor();

  // The main DM sees the co-DM; the co-DM can start the game too.
  await dm.locator('details.more summary').first().click();
  await dm.getByTestId('co-dms').getByText('Bea').waitFor();
  const key = (await dm.getByTestId('campaign-key').innerText()).trim();

  // A third device needs the key.
  const tablet = await device(t, { viewport: { width: 1024, height: 768 } });
  await tablet.goto(t.base + '/join?code=' + code);
  await tablet.getByTestId('switch-role').click();
  await tablet.getByLabel('Your name').fill('Cid');
  await tablet.getByRole('button', { name: 'Join as co-DM' }).click();
  await tablet.locator('.error', { hasText: 'campaign key' }).waitFor();
  await tablet.getByTestId('co-dm-key').fill('WRONGKEY99');
  await tablet.getByRole('button', { name: 'Join as co-DM' }).click();
  await tablet.locator('.error', { hasText: 'not the key' }).waitFor();
  await tablet.getByTestId('co-dm-key').fill(key);
  await tablet.getByRole('button', { name: 'Join as co-DM' }).click();
  await tablet.getByTestId('dm-lobby').waitFor();

  // The main DM removes Cid.
  await dm.getByTestId('co-dms').getByText('Cid').waitFor();
  await dm.getByTestId('co-dms').locator('li', { hasText: 'Cid' }).getByRole('button', { name: 'Remove' }).click();
  await dm.getByTestId('co-dms').getByText('Cid').waitFor({ state: 'detached' });

  // The co-DM starts the game.
  await laptop.getByTestId('start-campaign').click();
  await laptop.getByTestId('dm-game').waitFor();
  await dm.getByTestId('dm-game').waitFor();

  // Signing out on the laptop.
  await laptop.goto(t.base + '/settings');
  await laptop.getByTestId('sign-out').click();
  await laptop.getByTestId('open-sign-in').waitFor();

  // Deleting the account: the device keeps its campaigns.
  await signIn(t, laptop, email);
  await laptop.goto(t.base + '/settings');
  laptop.once('dialog', (d) => d.accept());
  await laptop.getByTestId('delete-account').click();
  await laptop.getByTestId('open-sign-in').waitFor();
}
