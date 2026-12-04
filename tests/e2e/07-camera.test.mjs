// Who looks where: the Main Screen follows the party or what the DM points at;
// miniatures mode; phones follow their own character.
import { centre, check, startGame } from './helpers.mjs';

/** Whether a token is inside the visible part of a page. */
async function visible(page, name) {
  const box = await page.getByTestId(`token-${name}`).boundingBox();
  const vp = page.viewportSize();
  return !!box && box.x > 0 && box.y > 0 && box.x + box.width < vp.width && box.y + box.height < vp.height;
}

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana', 'Bram'] });
  const [ana] = phones;
  await table.getByTestId('token-Ana').waitFor();
  check((await visible(table, 'Ana')) && (await visible(table, 'Bram')), 'the Main Screen should frame the whole party');

  // The DM looks far away and shows that on the Main Screen.
  const board = await dm.locator('.game-board').boundingBox();
  await dm.mouse.move(board.x + 100, board.y + board.height - 100);
  await dm.mouse.down();
  await dm.mouse.move(board.x + board.width - 100, board.y + 100, { steps: 10 });
  await dm.mouse.up();
  await dm.getByTestId('tab-table').click();
  await dm.getByTestId('table-show-mine').click();
  await table.waitForFunction(() => {
    const box = document.querySelector('[data-testid="token-Ana"]')?.getBoundingClientRect();
    return !box || box.right < 0 || box.left > innerWidth || box.bottom < 0 || box.top > innerHeight;
  });
  check((await dm.getByTestId('table-directed').getAttribute('class')).includes('on'), 'pointing the Main Screen switches it to "I choose"');

  // Back to following the party.
  await dm.getByTestId('table-auto').click();
  await table.waitForFunction(() => {
    const box = document.querySelector('[data-testid="token-Ana"]')?.getBoundingClientRect();
    return box && box.left > 0 && box.right < innerWidth && box.top > 0 && box.bottom < innerHeight;
  });

  // Miniatures mode: true size and calibration.
  await dm.getByTestId('mode-miniatures').click();
  await dm.getByTestId('calibrate').waitFor();
  await dm.getByTestId('mode-digital').click();
  await dm.getByTestId('calibrate').waitFor({ state: 'detached' });

  // A phone follows its own character: looking around, then "Find me".
  await ana.waitForTimeout(500);
  const before = await centre(ana.getByTestId('token-Ana'));
  const pb = await ana.locator('.game-board').boundingBox();
  await ana.mouse.move(pb.x + 40, pb.y + 60);
  await ana.mouse.down();
  await ana.mouse.move(pb.x + 300, pb.y + 300, { steps: 8 });
  await ana.mouse.up();
  const moved = await centre(ana.getByTestId('token-Ana'));
  check(Math.hypot(moved.x - before.x, moved.y - before.y) > 100, 'looking around moves the view');
  await ana.getByRole('button', { name: 'Find me' }).click();
  await ana.waitForTimeout(700);
  const back = await centre(ana.getByTestId('token-Ana'));
  check(Math.hypot(back.x - before.x, back.y - before.y) < 6, 'Find me brings the character back to the middle');
}
