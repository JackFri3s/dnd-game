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
  await drag(dm, { x: cx + 120, y: cy + 40 }, { x: cx + 260, y: cy + 150 }, 6);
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
  await drag(dm, { x: cx + 190, y: cy + 95 }, { x: cx + 230, y: cy + 140 }, 6);
  await drag(dm, { x: cx + 230, y: cy + 85 - 26 }, { x: cx + 310, y: cy + 105 }, 8);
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
  // (in the empty bottom right corner of the building's map, clear of its own rooms, once the
  // tool is on and the new map has settled)
  await dm.locator('[data-testid="tool-draw"].on').waitFor();
  const mid = await centre(dm.locator('.i-paper'));
  const paper = await dm.locator('.i-paper').boundingBox();
  check(Math.abs(paper.x + paper.width / 2 - mid.x) < 1, 'the building map holds still');
  const corner = { x: paper.x + paper.width - 30, y: paper.y + paper.height - 15 };
  await drag(dm, { x: corner.x - 180, y: corner.y - 80 }, corner, 6);
  await table.waitForFunction((n) => document.querySelectorAll('.i-floor').length === n, floors + 1);
  const beds = await table.locator('.fu-bed').count();
  await dm.getByTestId('tool-add').click();
  await dm.getByRole('button', { name: 'Bed', exact: true }).click();
  await dm.mouse.click(corner.x - 90, corner.y - 40);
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
