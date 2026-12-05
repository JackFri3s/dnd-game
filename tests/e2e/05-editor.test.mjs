// The DM's map editor: draw, select, move, turn, undo and remove a building; add a
// tree; in a building, draw a room, cut a door, add a bed, draw a wall that stops a player.
import { centre, check, drag, makePlace, startGame } from './helpers.mjs';

const count = (page) => page.evaluate(() => document.querySelectorAll('.roof').length);

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [p] = phones;
  await makePlace(dm, { kind: 'Village' });
  await table.locator('.place-village').waitFor();
  const before = await count(table);

  await dm.getByTestId('edit-map').click();
  const b = await dm.locator('.game-board').boundingBox();
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  await dm.getByTestId('tool-draw').click();
  await dm.mouse.move(cx + 120, cy + 40);
  await dm.mouse.down();
  await dm.mouse.move(cx + 260, cy + 150, { steps: 6 });
  await dm.mouse.up();
  await table.waitForFunction((n) => document.querySelectorAll('.roof').length === n, before + 1);

  await dm.getByTestId('tool-select').click();
  await dm.mouse.click(cx + 190, cy + 95);
  await dm.getByTestId('edit-selected').waitFor();
  // (the panel can still show what was selected a moment ago)
  await dm.getByTestId('edit-selected').locator('strong', { hasText: /^House$/ }).waitFor({ timeout: 5000 }).catch(() => check(false, 'the new house should be selected'));
  // A wing: the house is made again with a wing at the back (more roof), then undone.
  const roofSize = () => table.evaluate(() => [...document.querySelectorAll('.roof path')].reduce((n, e) => n + (e.getAttribute('d') ?? '').length, 0));
  const plain = await roofSize();
  await dm.getByTestId('add-wing').click();
  await table.waitForFunction((n) => [...document.querySelectorAll('.roof path')].reduce((m, e) => m + (e.getAttribute('d') ?? '').length, 0) > n, plain);
  await dm.getByTestId('edit-undo').click();
  await table.waitForFunction((n) => [...document.querySelectorAll('.roof path')].reduce((m, e) => m + (e.getAttribute('d') ?? '').length, 0) === n, plain);
  await dm.mouse.click(cx + 190, cy + 95);
  await dm.getByTestId('edit-selected').locator('strong', { hasText: /^House$/ }).waitFor();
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
  await table.waitForFunction((n) => document.querySelectorAll('.roof').length === n, before);

  await dm.getByTestId('tool-add').click();
  await dm.getByRole('button', { name: 'Tree', exact: true }).click();
  await dm.mouse.click(cx + 100, cy - 100);
  await dm.getByTestId('edit-done').click();

  // Inside a building of its own.
  await makePlace(dm, { kind: 'Building' });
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
  const walls = await table.evaluate(() => [...document.querySelectorAll('.i-wall')].map((e) => e.getAttribute('d')).join());
  const tok = await centre(dm.getByTestId('token-Ana'));
  await drag(dm, { x: tok.x + 30, y: tok.y - 60 }, { x: tok.x + 30, y: tok.y + 60 }, 5);
  await dm.getByTestId('edit-done').click();
  // (the new wall reaches the Main Screen; the phone gets the same update)
  await table.waitForFunction((before) => ([...document.querySelectorAll('.i-wall')].map((e) => e.getAttribute('d')).join()) !== before, walls);
  const pt = await centre(p.getByTestId('token-Ana'));
  await drag(p, pt, { x: pt.x + 170, y: pt.y });
  await p.locator('.error', { hasText: /(wall|door|is) in the way/ }).waitFor();
}
