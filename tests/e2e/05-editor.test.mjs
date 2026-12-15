// The DM's map editor: draw, select, move, turn, undo and remove a building; add a
// tree; in a building, draw a room, cut a door, add a bed, draw a wall that stops a player.
import { centre, check, drag, makePlace, startGame } from './helpers.mjs';

const count = (page) => page.evaluate(() => document.querySelectorAll('.roof').length);

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [p] = phones;
  await makePlace(dm, { kind: 'Village' });
  await table.locator('[data-place="village"]').waitFor();
  const before = await count(table);

  await dm.getByTestId('edit-map').click();
  check(await dm.getByTestId('edit-undo').isDisabled(), 'nothing to undo yet');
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
  await table.locator('[data-place="building"]').waitFor();
  await dm.getByTestId('edit-map').click();
  check((await dm.getByTestId('tool-draw').textContent()) === 'Room', 'inside, the drawing tool makes rooms');
  const floors = await table.locator('.i-floor').count();
  await dm.getByTestId('tool-draw').click();
  // (in the empty bottom right corner of the building's map, clear of its own rooms, once the
  // tool is on and the new map has settled)
  await dm.locator('[data-testid="tool-draw"].on').waitFor();
  const mid = await centre(dm.getByTestId('board'));
  const paper = await dm.getByTestId('board').boundingBox();
  check(Math.abs(paper.x + paper.width / 2 - mid.x) < 1, 'the building map holds still');
  const corner = { x: paper.x + paper.width - 30, y: paper.y + paper.height - 15 };
  await drag(dm, { x: corner.x - 180, y: corner.y - 80 }, corner, 6);
  await table.waitForFunction((n) => document.querySelectorAll('.i-floor').length === n, floors + 1);
  const beds = await table.locator('.fu-bed').count();
  await dm.getByTestId('tool-add').click();
  await dm.getByRole('button', { name: 'Bed', exact: true }).click();
  await dm.mouse.click(corner.x - 90, corner.y - 40);
  await table.waitForFunction((n) => document.querySelectorAll('.fu-bed').length === n, beds + 1);

  // Two walls drawn one straight after the other both reach the Main Screen; Undo takes
  // them away again one at a time (back to the map as it was, not to a half-drawn copy).
  await dm.getByTestId('tool-wall').click();
  const tableWalls = () => table.evaluate(() => [...document.querySelectorAll('.i-wall')].map((e) => e.getAttribute('d')).join());
  const w0 = await tableWalls();
  await drag(dm, { x: corner.x - 170, y: corner.y - 60 }, { x: corner.x - 100, y: corner.y - 60 }, 4);
  await drag(dm, { x: corner.x - 170, y: corner.y - 30 }, { x: corner.x - 100, y: corner.y - 30 }, 4);
  // (both walls: the path has two more segments, each "M…L…")
  const segs = (d) => (d.match(/M/g) ?? []).length;
  await table.waitForFunction((n) => ([...document.querySelectorAll('.i-wall')].map((e) => e.getAttribute('d')).join().match(/M/g) ?? []).length >= n + 2, segs(w0));
  const w2 = await tableWalls();
  await dm.getByTestId('edit-undo').click();
  await table.waitForFunction((was) => [...document.querySelectorAll('.i-wall')].map((e) => e.getAttribute('d')).join() !== was, w2);
  check((await tableWalls()) !== w0, 'one Undo takes away only the last wall');
  await dm.getByTestId('edit-undo').click();
  await table.waitForFunction((was) => [...document.querySelectorAll('.i-wall')].map((e) => e.getAttribute('d')).join() === was, w0);

  // Walls stop the player: a box of four walls beside them (drawn along the grid lines, each
  // end on a corner of squares) can't be walked into, there being no way round.
  await dm.getByTestId('tool-wall').click();
  const walls = await table.evaluate(() => [...document.querySelectorAll('.i-wall')].map((e) => e.getAttribute('d')).join());
  const tok = await centre(dm.getByTestId('token-Ana'));
  const square = (await dm.getByTestId('token-Ana').locator('.token-ring').first().boundingBox()).width / 0.94; // DM pixels per square
  // Ana stands in the middle of a square: 1.5 and 3.5 squares off are corners of squares.
  const box = [
    { x: tok.x + 1.5 * square, y: tok.y - 1.5 * square },
    { x: tok.x + 3.5 * square, y: tok.y - 1.5 * square },
    { x: tok.x + 3.5 * square, y: tok.y + 1.5 * square },
    { x: tok.x + 1.5 * square, y: tok.y + 1.5 * square },
  ];
  for (let i = 0; i < 4; i++) {
    const before = await dm.evaluate(() => [...document.querySelectorAll('.i-wall')].map((e) => e.getAttribute('d')).join());
    await drag(dm, box[i], box[(i + 1) % 4], 5);
    await dm.waitForFunction((was) => [...document.querySelectorAll('.i-wall')].map((e) => e.getAttribute('d')).join() !== was, before);
  }
  await dm.getByTestId('edit-done').click();
  // (the new walls reach the Main Screen; the phone gets the same update)
  await table.waitForFunction((before) => ([...document.querySelectorAll('.i-wall')].map((e) => e.getAttribute('d')).join()) !== before, walls);
  const pt = await centre(p.getByTestId('token-Ana'));
  const phoneSquare = (await p.getByTestId('token-Ana').locator('.token-ring').first().boundingBox()).width / 0.94;
  await drag(p, pt, { x: pt.x + 2 * phoneSquare, y: pt.y });
  await p.locator('.error', { hasText: /(wall|door|is) in the way/ }).waitFor();
}
