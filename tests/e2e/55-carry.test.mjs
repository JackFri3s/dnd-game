// Installing on a player's phone, and staying the same player there: the invitation (a button
// where the browser offers one, the steps on an iPhone), putting it away for good, and the
// one-time code that carries a player over to the app or another phone.
import { devices } from 'playwright';
import { check, device, makeCharacter, joinAsPlayer, phone, startGame } from './helpers.mjs';

export default async function (t) {
  const { dm, phones, code } = await startGame(t, { players: ['Ana'], start: false });
  const [ana] = phones; // (an iPhone)

  // ---- the invitation ----
  await ana.getByTestId('install-steps').getByText('Add to Home Screen').waitFor();
  const android = await device(t, { ...devices['Pixel 7'] });
  await android.goto(t.base + '/');
  check((await android.getByTestId('install-invite').count()) === 0, 'no invitation before the browser offers it');
  await android.evaluate(() => {
    const offer = new Event('beforeinstallprompt', { cancelable: true });
    window.asked = 0;
    Object.assign(offer, { prompt: async () => void window.asked++, userChoice: Promise.resolve({ outcome: 'dismissed' }) });
    window.dispatchEvent(offer);
  });
  await android.getByTestId('install').click();
  check((await android.evaluate(() => window.asked)) === 1, 'the button opens the browser\'s own question');
  await ana.getByTestId('install-hide').click();
  await ana.reload();
  await ana.getByTestId('player-lobby').waitFor();
  check((await ana.getByTestId('install-invite').count()) === 0, 'put away for good');

  // ---- carrying over, during the game ----
  await makeCharacter(ana, 'Ana');
  await dm.getByTestId('start-campaign').click();
  await ana.getByTestId('player-game').waitFor();
  await ana.getByTestId('menu').click();
  await ana.getByTestId('carry-menu').click();
  await ana.getByTestId('carry-get').click();
  const secret = (await ana.getByTestId('carry-code').innerText()).trim();
  check(secret.replace(/ /g, '').startsWith(code) && secret.replace(/ /g, '').length === 10, `the code: ${secret}`);

  const app = await device(t, phone());
  await app.goto(t.base + '/join');
  await app.getByTestId('carry-open').click();
  await app.getByTestId('carry-input').fill(code + 'QQQQQQ');
  await app.getByTestId('carry-go').click();
  await app.getByTestId('carry-error').filter({ hasText: 'work' }).waitFor();
  await app.getByTestId('carry-input').fill(secret.toLowerCase());
  await app.getByTestId('carry-go').click();
  await app.getByTestId('player-game').waitFor();
  await app.getByTestId('bar-name').filter({ hasText: 'Ana' }).waitFor();
  // The phone she came from stops, and says why.
  await ana.getByRole('button', { name: 'Use this device instead' }).waitFor();

  // ---- it can't be used to become someone else ----
  const thief = await device(t, phone());
  await thief.goto(t.base + '/join');
  await thief.getByTestId('carry-open').click();
  await thief.getByTestId('carry-input').fill(secret);
  await thief.getByTestId('carry-go').click();
  await thief.getByTestId('carry-error').waitFor();
  // Once someone plays on a device, it isn't offered there any more.
  await joinAsPlayer(t, thief, code, 'Cid');
  await thief.getByTestId('player-game').waitFor();
  await thief.goto(t.base + '/join?code=ABCD');
  await thief.locator('.code-input').waitFor();
  check((await thief.getByTestId('carry-open').count()) === 0, 'a device with a player of its own is not offered it');

  // ---- a next phone: the app that was carried over to before is no longer her ----
  await app.close();
  await ana.getByRole('button', { name: 'Use this device instead' }).click();
  await ana.getByTestId('player-game').waitFor();
  const context = app.context();
  await ana.getByTestId('menu').click();
  await ana.getByTestId('carry-menu').click();
  await ana.getByTestId('carry-get').click();
  const next = (await ana.getByTestId('carry-code').innerText()).trim();
  const phone3 = await device(t, phone());
  await phone3.goto(t.base + '/join');
  await phone3.getByTestId('carry-open').click();
  await phone3.getByTestId('carry-input').fill(next);
  await phone3.getByTestId('carry-go').click();
  await phone3.getByTestId('player-game').waitFor();
  const again = await context.newPage();
  await again.goto(t.base + '/join');
  await again.getByText('You are no longer in this game.').waitFor();
  check((await phone3.getByTestId('player-game').count()) === 1, 'the new phone plays on');
}
