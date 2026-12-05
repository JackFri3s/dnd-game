// Who looks where: the Main Screen follows the party or what the DM points at;
// miniatures mode; phones follow their own character.
import { centre, check, drag, startGame, until, visible } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana', 'Bram'] });
  const [ana] = phones;
  await table.getByTestId('token-Ana').waitFor();
  await until(async () => (await visible(table, 'Ana')) && (await visible(table, 'Bram')), 'the Main Screen should frame the whole party');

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
  const before = await centre(ana.getByTestId('token-Ana'));
  const pb = await ana.locator('.game-board').boundingBox();
  await drag(ana, { x: pb.x + 40, y: pb.y + 60 }, { x: pb.x + 300, y: pb.y + 300 });
  const moved = await centre(ana.getByTestId('token-Ana'));
  check(Math.hypot(moved.x - before.x, moved.y - before.y) > 100, 'looking around moves the view');
  await ana.getByRole('button', { name: 'Find me' }).click();
  // (it glides back)
  await until(async () => {
    const back = await centre(ana.getByTestId('token-Ana'));
    return Math.hypot(back.x - before.x, back.y - before.y) < 6;
  }, 'Find me brings the character back to the middle');
}
