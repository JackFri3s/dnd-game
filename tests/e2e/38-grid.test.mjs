// The square grid: a token dragged on a phone lands in the middle of a square on every screen
// (the DM's map, the phone and the Main Screen), the drag shows feet and squares, and the DM's
// "Show the grid" setting reaches every screen.
import { centre, check, startGame, until } from './helpers.mjs';

/**
 * Where a token is in map units on one screen, worked out from what is drawn: the grid's
 * rectangle starts at the map's corner and is a whole number of squares across.
 */
async function mapSpot(page, name) {
  // (the token first: that waits until the map has stopped moving)
  const at = await centre(page.getByTestId(`token-${name}`));
  const grid = page.getByTestId('grid');
  const squares = Number(await grid.getAttribute('data-squares'));
  const box = await grid.boundingBox();
  const unit = box.width / squares; // pixels per square
  return { x: (at.x - box.x) / unit, y: (at.y - box.y) / unit, unit };
}

/** How far a number is from the middle of a square (x.5). */
const offCentre = (v) => Math.abs(v - Math.floor(v) - 0.5);

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;
  for (const page of [table, dm, ana]) {
    await page.getByTestId('token-Ana').waitFor();
    await page.getByTestId('grid').waitFor({ state: 'attached' });
  }

  // Drag Ana on her phone by an awkward amount: 2.3 squares right, 1.4 down.
  const before = await mapSpot(ana, 'Ana');
  const from = await centre(ana.getByTestId('token-Ana'));
  const to = { x: from.x + 2.3 * before.unit, y: from.y + 1.4 * before.unit };
  await ana.mouse.move(from.x, from.y);
  await ana.mouse.down();
  await ana.mouse.move(to.x, to.y, { steps: 8 });
  // While dragging: the way square by square, and how far in feet and squares.
  await ana.getByTestId('move-path').waitFor();
  const tag = await ana.getByTestId('move-distance').textContent();
  check(/^10 ft · 2 squares$/.test(tag), `the drag says "10 ft · 2 squares" (2 squares across, 1 down: diagonals cost 5 ft), got "${tag}"`);
  await ana.mouse.up();

  // On every screen it stands in the middle of a square, the same square, 2 right and 1 down.
  const want = { x: Math.floor(before.x) + 2.5, y: Math.floor(before.y) + 1.5 };
  for (const [page, who] of [[ana, 'phone'], [dm, 'DM'], [table, 'Main Screen']]) {
    const spot = await until(async () => {
      const s = await mapSpot(page, 'Ana');
      return Math.abs(s.x - want.x) < 0.1 && Math.abs(s.y - want.y) < 0.1 && s;
    }, `Ana should be at square (${want.x}, ${want.y}) on the ${who}`);
    check(offCentre(spot.x) < 0.06 && offCentre(spot.y) < 0.06, `on the ${who} Ana is in the middle of a square (${spot.x.toFixed(2)}, ${spot.y.toFixed(2)})`);
  }

  // The DM hides the grid: gone from every screen; shown again: back everywhere.
  await dm.getByTestId('scene-menu').click();
  // (the box follows the game: it changes once the server has it)
  await dm.getByTestId('grid-toggle').click();
  for (const page of [table, dm, ana]) await page.getByTestId('grid').waitFor({ state: 'detached' });
  check(!(await dm.getByTestId('grid-toggle').isChecked()), 'the box shows the grid is hidden');
  await dm.getByTestId('grid-toggle').click();
  for (const page of [table, dm, ana]) await page.getByTestId('grid').waitFor({ state: 'attached' });
}
