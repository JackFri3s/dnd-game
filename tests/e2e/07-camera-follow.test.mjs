// Following the party on the Main Screen: a tap on its frame keeps following, a drag points it,
// one tap follows again; a leftover token doesn't widen the view; miniatures with a split party.
import { centre, check, drag, dragToken, quietFor, startGame, until, visible } from './helpers.mjs';

/** How many pixels 5 feet is on the Main Screen (its scale bar shows 10 feet). */
const tableScale = async (table) => (await table.locator('.scale-line').boundingBox()).width / 2;

const label = (dm) => dm.getByTestId('table-frame-label');
// (the Main Screen button over the DM's map says what it does)
const following = async (dm) => (await dm.getByTestId('tab-table').textContent()).includes('Following the party');

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana', 'Bram'] });
  await table.getByTestId('token-Ana').waitFor();
  await label(dm).waitFor();
  check(await following(dm), 'the Main Screen follows the party at the start');
  check((await label(dm).textContent()).includes('Following the party'), 'the frame says it follows the party');

  // A tap on the frame's handle, without moving: still following.
  await dm.getByTestId('table-frame-handle').click();
  await quietFor(dm, 800);
  check(await following(dm), 'a tap on the frame must not stop following');
  check((await label(dm).textContent()).includes('Following the party'), 'the frame still says following');

  // A real drag points the Main Screen: "you choose".
  const h = await centre(dm.getByTestId('table-frame-handle'));
  await drag(dm, h, { x: h.x + 250, y: h.y + 150 }, 10);
  await dm.locator('[data-testid="table-frame-label"]', { hasText: 'Main Screen: you choose' }).waitFor();
  check(!(await following(dm)), 'the toolbar shows it no longer follows');

  // One tap on the frame follows again.
  await dm.getByTestId('frame-follow').click();
  await dm.locator('[data-testid="table-frame-label"]', { hasText: 'Following the party' }).waitFor();
  check(await following(dm), 'following again');

  // And from the Main Screen menu: off and on.
  await dm.getByTestId('tab-table').click();
  await dm.getByTestId('table-directed').click();
  await dm.locator('[data-testid="table-frame-label"]', { hasText: 'Main Screen: you choose' }).waitFor();
  await dm.getByTestId('table-auto').click();
  await dm.locator('[data-testid="table-frame-label"]', { hasText: 'Following the party' }).waitFor();
  await dm.getByTestId('tab-table').click();

  // Bram walks off (the DM drags his token far away).
  // (the Main Screen zooms out to keep both in view: wait until it has, and is still)
  const together = await tableScale(table);
  const bram = await centre(dm.getByTestId('token-Bram'));
  const board = await dm.locator('.game-board').boundingBox();
  // (far enough that both don't fit as close as the Main Screen goes: across and down)
  await dragToken(dm, 'Bram', Math.min(board.x + board.width - 40, bram.x + 460) - bram.x, Math.min(board.y + board.height - 40, bram.y + 320) - bram.y);
  let last = 0;
  const apart = await until(async () => {
    const now = await tableScale(table);
    const settled = now < together - 1 && Math.abs(now - last) < 0.1;
    last = now;
    return settled && now;
  }, 'the Main Screen zooms out to keep the split party in view', { every: 200 });

  // Real miniatures, party split: someone is always on the Main Screen.
  await dm.getByTestId('tab-table').click();
  await dm.getByTestId('mode-miniatures').click();
  await dm.getByTestId('calibrate').waitFor();
  // (the Main Screen glides there)
  await until(async () => (await visible(table, 'Ana')) || (await visible(table, 'Bram')), 'with miniatures and a split party, a token is on the Main Screen');
  await dm.getByTestId('mode-digital').click();
  await dm.getByTestId('calibrate').waitFor({ state: 'detached' });

  // Zooming out while following keeps following.
  await dm.getByTestId('table-zoom-out').click();
  await dm.getByTestId('table-zoom-reset').waitFor();
  check(await following(dm), 'zooming keeps following');
  await dm.getByTestId('table-zoom-reset').click();
  await dm.getByTestId('table-zoom-reset').waitFor({ state: 'detached' });

  // Bram is removed from the game; his token is put away out of sight and no longer counts.
  await dm.getByTestId('tab-party').click();
  await dm.getByRole('button', { name: /^Players/ }).click();
  await dm.locator('.list li', { hasText: 'Bram' }).getByRole('button', { name: 'Remove' }).click();
  await table.waitForFunction((before) => {
    const line = document.querySelector('.scale-line');
    return line && line.getBoundingClientRect().width / 2 > before + 5;
  }, apart);
  await until(() => visible(table, 'Ana'), 'Ana is framed'); // (after a short glide)
  check(!(await visible(table, 'Bram')), 'the leftover token does not widen the view');
}
