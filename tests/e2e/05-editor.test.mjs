// The DM's map editor: draw, select, move, turn, undo and remove a building; add a
// tree; inside, draw a room, cut a door, add a bed, draw a wall that stops a player.
import { centre, check, makePlace, startGame } from './helpers.mjs';

const count = (page, cls) => page.evaluate((c) => (document.querySelector('.' + c)?.getAttribute('d') ?? '').split('M').length - 1, cls);

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [p] = phones;
  await makePlace(dm, { kind: 'Village' });
  await table.locator('.place-village').waitFor();
  const before = await count(table, 'v-building-outline');

  await dm.getByTestId('edit-map').click();
  const b = await dm.locator('.game-board').boundingBox();
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  await dm.getByTestId('tool-draw').click();
  await dm.mouse.move(cx + 120, cy + 40);
  await dm.mouse.down();
  await dm.mouse.move(cx + 260, cy + 150, { steps: 6 });
  await dm.mouse.up();
  await table.waitForFunction((n) => (document.querySelector('.v-building-outline')?.getAttribute('d') ?? '').split('M').length - 1 === n, before + 1);

  await dm.getByTestId('tool-select').click();
  await dm.mouse.click(cx + 190, cy + 95);
  await dm.getByTestId('edit-selected').waitFor();
  check((await dm.getByTestId('edit-selected').locator('strong').textContent()) === 'House', 'the new house should be selected');
  await dm.mouse.move(cx + 190, cy + 95);
  await dm.mouse.down();
  await dm.mouse.move(cx + 230, cy + 140, { steps: 6 });
  await dm.mouse.up();
  await dm.mouse.move(cx + 230, cy + 85 - 26);
  await dm.mouse.down();
  await dm.mouse.move(cx + 310, cy + 105, { steps: 8 });
  await dm.mouse.up();
  await dm.getByTestId('edit-undo').click();
  await dm.mouse.click(cx + 230, cy + 140);
  await dm.getByTestId('edit-delete').click();
  await table.waitForFunction((n) => (document.querySelector('.v-building-outline')?.getAttribute('d') ?? '').split('M').length - 1 === n, before);

  await dm.getByTestId('tool-add').click();
  await dm.getByRole('button', { name: 'Tree', exact: true }).click();
  await dm.mouse.click(cx + 100, cy - 100);
  await dm.getByTestId('edit-done').click();

  // Inside the inn.
  await dm.getByTestId('tab-world').click();
  const inn = dm.locator('.list li').filter({ hasText: /^The .*· door/ }).first();
  await inn.getByRole('button', { name: 'Make' }).click();
  await dm.getByTestId('preview-use').click();
  await table.locator('.place-building').waitFor();
  await dm.getByTestId('edit-map').click();
  check((await dm.getByTestId('tool-draw').textContent()) === 'Room', 'inside, the drawing tool makes rooms');
  const floors = await table.locator('.i-floor').count();
  await dm.getByTestId('tool-draw').click();
  await dm.mouse.move(b.x + b.width - 260, cy - 120);
  await dm.mouse.down();
  await dm.mouse.move(b.x + b.width - 60, cy + 60, { steps: 6 });
  await dm.mouse.up();
  await table.waitForFunction((n) => document.querySelectorAll('.i-floor').length === n, floors + 1);
  const beds = await table.locator('.fu-bed').count();
  await dm.getByTestId('tool-add').click();
  await dm.getByRole('button', { name: 'Bed', exact: true }).click();
  await dm.mouse.click(b.x + b.width - 160, cy - 30);
  await table.waitForFunction((n) => document.querySelectorAll('.fu-bed').length === n, beds + 1);

  // A wall next to the player stops them.
  await dm.getByTestId('tool-wall').click();
  const tok = await centre(dm.getByTestId('token-Ana'));
  await dm.mouse.move(tok.x + 30, tok.y - 60);
  await dm.mouse.down();
  await dm.mouse.move(tok.x + 30, tok.y + 60, { steps: 5 });
  await dm.mouse.up();
  await dm.waitForTimeout(500);
  await dm.getByTestId('edit-done').click();
  const pt = await centre(p.getByTestId('token-Ana'));
  await p.mouse.move(pt.x, pt.y);
  await p.mouse.down();
  await p.mouse.move(pt.x + 170, pt.y, { steps: 8 });
  await p.mouse.up();
  await p.locator('.error', { hasText: 'A wall is in the way.' }).waitFor();
}
