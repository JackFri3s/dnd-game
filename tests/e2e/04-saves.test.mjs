// Saving: an old (version 1) backup imports, save points restore and can be undone,
// and a backup exported now imports again with its places.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, device } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export default async function (t) {
  const table = await device(t, { viewport: { width: 1280, height: 800 } });
  await table.goto(t.base + '/table');
  const code = (await table.getByTestId('room-code').textContent()).trim();
  const dm = await device(t, { viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  await dm.goto(t.base + '/join?code=' + code);
  await dm.getByRole('radio', { name: 'Dungeon Master' }).click();
  await dm.getByLabel('Your name').fill('DM');
  await dm.getByRole('button', { name: 'Join as Dungeon Master' }).click();

  await dm.locator('input[type=file]').setInputFiles(join(here, 'fixtures/backup-v1.json'));
  await dm.getByTestId('campaign-name').filter({ hasText: 'Lost Mine' }).waitFor();
  await dm.getByTestId('start-campaign').click();
  await dm.getByTestId('dm-game').waitFor();
  await dm.getByTestId('token-Mira').waitFor();
  await dm.getByTestId('tab-world').click();
  check((await dm.getByTestId('place-name').textContent()) === 'Open ground', 'an old campaign gets one place');

  // A village kept for later.
  await dm.getByTestId('world-new').click();
  await dm.getByTestId('preview-place').click();
  await dm.getByRole('button', { name: 'Keep it for later' }).click();
  await dm.locator('.segmented button', { hasText: 'All places (2)' }).waitFor();

  // Going back to an old save point, then undoing that.
  await dm.getByTestId('tab-campaign').click();
  await dm.getByRole('button', { name: 'Go back' }).last().click();
  await dm.getByTestId('tab-world').click();
  await dm.locator('.segmented button', { hasText: 'All places (1)' }).waitFor();
  await dm.getByTestId('tab-campaign').click();
  await dm.getByRole('button', { name: 'Go back' }).first().click();
  await dm.getByTestId('tab-world').click();
  await dm.locator('.segmented button', { hasText: 'All places (2)' }).waitFor();

  // Export and import again.
  await dm.getByTestId('tab-campaign').click();
  await dm.locator('details.more summary').click();
  const [download] = await Promise.all([dm.waitForEvent('download'), dm.getByRole('button', { name: /Download/ }).click()]);
  const file = join(here, 'output', 'export.json');
  await download.saveAs(file);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  check(data.version === 2 && Object.keys(data.world.places).length === 2, 'export should be version 2 with both places');
  writeFileSync(file, JSON.stringify(data));
  await dm.getByRole('button', { name: 'Change' }).click();
  await dm.locator('input[type=file]').setInputFiles(file);
  await dm.getByTestId('tab-world').click();
  await dm.locator('.segmented button', { hasText: 'All places (2)' }).waitFor();
}
