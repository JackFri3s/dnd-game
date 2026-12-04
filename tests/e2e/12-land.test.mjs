// Open land: a village in the middle of land that grows as the DM looks around
// (and as the party walks); buildings to walk into; a cave to make and come back from.
import { check, makePlace, startGame } from './helpers.mjs';

const chunks = (page) => page.evaluate(() => (document.querySelector('.v-grass')?.getAttribute('d') ?? '').split('M').length - 1);

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana'] });
  await makePlace(dm, { kind: 'Open land' });
  await table.locator('.place-land').waitFor();
  const before = await chunks(dm);
  check(before >= 9, `some land around the village, got ${before} chunks`);
  // Village buildings to walk into.
  await dm.getByRole('button', { name: 'Walk in' }).first().waitFor();

  // The DM looks east: more land is made there.
  const b = await dm.locator('.game-board').boundingBox();
  for (let k = 0; k < 4; k++) {
    await dm.mouse.move(b.x + b.width - 40, b.y + b.height / 2);
    await dm.mouse.down();
    await dm.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 8 });
    await dm.mouse.up();
    await dm.waitForTimeout(900);
  }
  await dm.waitForFunction((n) => (document.querySelector('.v-grass')?.getAttribute('d') ?? '').split('M').length - 1 > n, before);

  // A cave out in the land (if there's none near, make one with the editor's "Way in").
  const cave = dm.locator('.list li').filter({ hasText: '· cave' }).first();
  if (await cave.count()) {
    await cave.getByRole('button', { name: 'Make' }).click();
    await dm.getByTestId('place-preview').waitFor();
    await dm.getByTestId('preview-use').click();
    await table.locator('.place-cave').waitFor();
    await dm.getByTestId('go-parent').click();
    await table.locator('.place-land').waitFor();
  }
}
