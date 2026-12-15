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
  await p.getByTestId('language').locator('.setting-name', { hasText: 'Idioma' }).waitFor();
  check((await p.getByTestId('lang-en').innerText()).trim() === 'English', 'the language names are not translated');
  // The two looks, with their names in Spanish; picking one changes the page at once.
  const looks = await p.getByRole('radiogroup', { name: 'Apariencia' }).innerText();
  check(/Pergamino/.test(looks) && /Luz de vela/.test(looks), `the two looks are named in Spanish, got "${looks}"`);
  await p.getByTestId('look-candlelight').click();
  check((await p.evaluate(() => document.documentElement.dataset.look)) === 'candlelight', 'Candlelight is on');
  await p.getByTestId('look-parchment').click();
  check((await p.evaluate(() => document.documentElement.dataset.look)) === undefined, 'back to Parchment');
  // Sentences with a part that changes are translated whole: "Lower loads faster · now High".
  const page = await p.locator('main').innerText();
  check(/Guardado en este dispositivo/.test(page) && /5 pies = 1,5 m/.test(page) && /Más bajo carga más rápido · ahora/.test(page), 'the Settings page is in Spanish');
  await p.goto(back);
  await p.getByTestId('player-game').waitFor();
  await p.waitForFunction(() => /Movimiento/.test(document.body.innerText) && /Empujar/.test(document.body.innerText), null, { timeout: 8000 });
  check((await p.getByTestId('player-game').innerText()).includes('Ana'), 'the character name stays as it is');
  // Distances use one unit: "30 ft" becomes "30 pies", never left as "ft" ("20 ft/60 ft", "5 ft radius", "60 ft.", "20/60ft").
  const game = await p.getByTestId('player-game').innerText();
  const left = game.match(/.{0,40}\d+ ?ft\b.{0,20}/g);
  check(!left, `no distance is left in "ft": ${left?.join(" | ")}`);
  // The DM's device is still in English.
  check(/Places/.test(await dm.getByTestId('tab-world').innerText()), 'the DM device stays in English');
  // And back to English.
  await p.goto(t.base + '/settings');
  await Promise.all([p.waitForEvent('load'), p.getByTestId('lang-en').click()]);
  await p.getByTestId('language').locator('.setting-name', { hasText: 'Language' }).waitFor();
}
