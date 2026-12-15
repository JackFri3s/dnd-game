// Open land: a map of the country with edges. The DM makes a small one with a cave; at the edge
// of the map the DM opens the travel map from there; the cave is made and left again.
import { check, drag, makePlace, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana'] });
  await makePlace(dm, { kind: 'Open land', size: 'Small', description: 'an old cave in the hills' });
  await table.locator('[data-place="wild"]').waitFor();
  check((await dm.getByTestId('place-name').innerText()).trim().length > 0, 'it has a name');

  // The party walks to the edge of the map (the road comes in from the west): on to somewhere
  // else, by the travel map.
  check(!(await dm.getByTestId('edge-travel').count()), 'no travel prompt in the middle of the map');
  const board = await dm.locator('.game-board').boundingBox();
  // (zoomed out a little, so the edge is in sight)
  await dm.mouse.move(board.x + board.width / 2, board.y + board.height / 2);
  for (let i = 0; i < 3; i++) await dm.mouse.wheel(0, 400);
  await dm.waitForTimeout(400);
  for (let i = 0; i < 6 && !(await dm.getByTestId('edge-travel').count()); i++) {
    const token = await dm.getByTestId('token-Ana').boundingBox();
    const at = { x: token.x + token.width / 2, y: token.y + token.height / 2 };
    await drag(dm, at, { x: at.x - 30, y: at.y });
    await dm.waitForTimeout(400);
  }
  await dm.getByTestId('edge-travel').click();
  await dm.getByTestId('travel-to').waitFor();

  // The cave out in the land: make it, go in and come back out.
  await dm.getByTestId('world-back').click();
  const find = dm.getByTestId('find-way');
  if (await find.count()) await find.fill('cave');
  const cave = dm.locator('.ways-list li').filter({ hasText: /Cave · nothing made/ }).first();
  await cave.getByRole('button', { name: 'Make' }).click();
  await dm.getByTestId('place-preview').waitFor();
  await dm.getByTestId('preview-use').click();
  await table.locator('[data-place="cave"]').waitFor();
  await dm.getByTestId('go-parent').click();
  await table.locator('[data-place="wild"]').waitFor();
}
