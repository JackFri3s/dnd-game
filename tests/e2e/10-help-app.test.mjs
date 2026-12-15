// Rules help on the phone, and the game installable as an app.
import { check, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, phones } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;

  await ana.getByRole('button', { name: 'Menu' }).click();
  await ana.getByTestId('open-rules-help').click();
  await ana.getByTestId('rules-help').waitFor();
  await ana.getByLabel('Search the rules').fill('poison');
  await ana.getByRole('button', { name: 'Poisoned', exact: true }).click();
  check(/Disadvantage/.test(await ana.getByTestId('rules-entry').innerText()), 'Poisoned explains its disadvantage');
  await ana.getByRole('button', { name: 'All rules', exact: true }).click();
  await ana.getByLabel('Search the rules').fill('fire bolt');
  await ana.getByRole('button', { name: 'Fire Bolt', exact: true }).click();
  check(/Cantrip/.test(await ana.getByTestId('rules-entry').innerText()), 'spells are explained too');
  await ana.getByRole('button', { name: 'Close rules help' }).click();
  await ana.getByTestId('rules-help').waitFor({ state: 'detached' });

  // Installable: a manifest with icons.
  const manifest = await table.evaluate(async () => {
    const href = document.querySelector('link[rel="manifest"]')?.getAttribute('href');
    const m = href ? await fetch(href).then((r) => r.json()) : null;
    const icon = m ? await fetch(m.icons[0].src).then((r) => r.headers.get('content-type')) : null;
    return { name: m?.name, display: m?.display, icon };
  });
  check(manifest.name === 'dnd' && manifest.display === 'fullscreen' && /png/.test(manifest.icon ?? ''), `app manifest: ${JSON.stringify(manifest)}`);
}
