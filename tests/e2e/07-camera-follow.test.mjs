// Following the party on the Main Screen: a tap on its frame keeps following, a drag points it,
// one tap follows again; a leftover token doesn't widen the view; miniatures with a split party.
import { centre, check, startGame } from './helpers.mjs';

/** Whether a token is inside the visible part of a page. */
async function visible(page, name) {
  if (!(await page.getByTestId(`token-${name}`).count())) return false;
  const box = await page.getByTestId(`token-${name}`).boundingBox();
  const vp = page.viewportSize();
  return !!box && box.x > 0 && box.y > 0 && box.x + box.width < vp.width && box.y + box.height < vp.height;
}

/** How many pixels 5 feet is on the Main Screen (its scale bar shows 10 feet). */
const tableScale = async (table) => (await table.locator('.scale-line').boundingBox()).width / 2;

const label = (dm) => dm.getByTestId('table-frame-label');
const following = async (dm) => (await dm.getByTestId('header-follow').getAttribute('aria-pressed')) === 'true';

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana', 'Bram'] });
  await table.getByTestId('token-Ana').waitFor();
  await label(dm).waitFor();
  check(await following(dm), 'the Main Screen follows the party at the start');
  check((await label(dm).textContent()).includes('Following the party'), 'the frame says it follows the party');

  // A tap on the frame's handle, without moving: still following.
  await dm.getByTestId('table-frame-handle').click();
  await dm.waitForTimeout(800);
  check(await following(dm), 'a tap on the frame must not stop following');
  check((await label(dm).textContent()).includes('Following the party'), 'the frame still says following');

  // A real drag points the Main Screen: "you choose".
  const h = await centre(dm.getByTestId('table-frame-handle'));
  await dm.mouse.move(h.x, h.y);
  await dm.mouse.down();
  await dm.mouse.move(h.x + 250, h.y + 150, { steps: 10 });
  await dm.mouse.up();
  await dm.locator('[data-testid="table-frame-label"]', { hasText: 'Main Screen: you choose' }).waitFor();
  check(!(await following(dm)), 'the top bar shows it no longer follows');

  // One tap on the frame follows again.
  await dm.getByTestId('frame-follow').click();
  await dm.locator('[data-testid="table-frame-label"]', { hasText: 'Following the party' }).waitFor();
  check(await following(dm), 'following again');

  // And from the top bar: off and on.
  await dm.getByTestId('header-follow').click();
  await dm.locator('[data-testid="table-frame-label"]', { hasText: 'Main Screen: you choose' }).waitFor();
  await dm.getByTestId('header-follow').click();
  await dm.locator('[data-testid="table-frame-label"]', { hasText: 'Following the party' }).waitFor();

  // Bram walks off (the DM drags his token far away).
  const bram = await centre(dm.getByTestId('token-Bram'));
  const board = await dm.locator('.game-board').boundingBox();
  await dm.mouse.move(bram.x, bram.y);
  await dm.mouse.down();
  const to = { x: Math.min(board.x + board.width - 40, bram.x + 520), y: bram.y };
  await dm.mouse.move(to.x, to.y, { steps: 12 });
  await dm.mouse.up();
  await table.waitForTimeout(1200);
  const apart = await tableScale(table);

  // Real miniatures, party split: someone is always on the Main Screen.
  await dm.getByTestId('tab-table').click();
  await dm.getByTestId('mode-miniatures').click();
  await dm.getByTestId('calibrate').waitFor();
  let someone = false;
  for (let i = 0; i < 12 && !someone; i++) {
    await table.waitForTimeout(500); // (the Main Screen glides there)
    someone = (await visible(table, 'Ana')) || (await visible(table, 'Bram'));
  }
  check(someone, 'with miniatures and a split party, a token is on the Main Screen');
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
    return line && line.getBoundingClientRect().width / 2 > before + 10;
  }, apart);
  await table.waitForTimeout(800); // the short glide there
  check(await visible(table, 'Ana'), 'Ana is framed');
  check(!(await visible(table, 'Bram')), 'the leftover token does not widen the view');
}
