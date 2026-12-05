// Languages: a phone switched to Spanish in Settings shows the game in Spanish, while
// the DM's device stays in English; names typed by people are left alone.
import { check, startGame } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, { players: ['Ana'] });
  const [p] = phones;
  const back = p.url();
  await p.goto(t.base + '/settings');
  await p.getByTestId('language').waitFor();
  await Promise.all([p.waitForEvent('load'), p.getByTestId('lang-es').click()]);
  await p.getByTestId('language').locator('h2', { hasText: 'Idioma' }).waitFor();
  check((await p.getByTestId('lang-en').innerText()).trim() === 'English', 'the language names are not translated');
  await p.goto(back);
  await p.getByTestId('player-game').waitFor();
  await p.waitForFunction(() => /Movimiento/.test(document.body.innerText) && /Empujar/.test(document.body.innerText), null, { timeout: 8000 });
  check((await p.getByTestId('player-game').innerText()).includes('Ana'), 'the character name stays as it is');
  // The DM's device is still in English.
  check(/World/.test(await dm.getByTestId('tab-world').innerText()), 'the DM device stays in English');
  // And back to English.
  await p.goto(t.base + '/settings');
  await Promise.all([p.waitForEvent('load'), p.getByTestId('lang-en').click()]);
  await p.getByTestId('language').locator('h2', { hasText: 'Language' }).waitFor();
}
