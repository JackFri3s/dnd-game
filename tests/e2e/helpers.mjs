// Helpers for the browser tests: start a game with a Main Screen, a DM and players.

import { devices } from 'playwright';

export class Check extends Error {}

/** Fails the test with a readable message when `ok` is false. */
export function check(ok, message) {
  if (!ok) throw new Check(message);
}

/** A new browser window (its own device: own storage, own player id). */
export async function device(t, opts) {
  // SHOT_SCALE: sharper windows for screenshots people will look at.
  const scale = process.env.SHOT_SCALE && !opts?.deviceScaleFactor && !opts?.isMobile ? { deviceScaleFactor: Number(process.env.SHOT_SCALE) } : {};
  const context = await t.browser.newContext({ ...opts, ...scale });
  const page = await context.newPage();
  page.on('pageerror', (e) => t.errors.push(`${e.message}`));
  page.on('dialog', (d) => d.accept());
  return page;
}

export const phone = () => ({ ...devices['iPhone 13'] });

/**
 * A Main Screen with a new game, a DM with a new campaign, and players who joined.
 * Returns once the DM has started the campaign (unless start is false).
 */
export async function startGame(t, { campaign = 'Test campaign', players = ['Ana'], start = true } = {}) {
  const table = await device(t, { viewport: { width: 1280, height: 800 } });
  await table.goto(t.base + '/table');
  const code = (await table.getByTestId('room-code').textContent()).trim();
  const dm = await device(t, { viewport: { width: 1400, height: 900 } });
  await dm.goto(t.base + '/join?code=' + code);
  await dm.getByRole('radio', { name: 'Dungeon Master' }).click();
  await dm.getByLabel('Your name').fill('DM');
  await dm.getByRole('button', { name: 'Join as Dungeon Master' }).click();
  await dm.getByLabel('New campaign name').fill(campaign);
  await dm.getByRole('button', { name: 'Create' }).click();
  await dm.getByTestId('campaign-name').waitFor();
  const phones = [];
  for (const name of players) {
    const p = await device(t, phone());
    await p.goto(t.base + '/join?code=' + code);
    await p.getByLabel('Your name').fill(name);
    await p.getByRole('button', { name: 'Join as player' }).click();
    phones.push(p);
  }
  if (start) {
    // A player is on the map only once they have a character: give each a simple one.
    for (const [i, p] of phones.entries()) await makeCharacter(p, players[i]);
    await dm.getByTestId('start-campaign').click();
    await dm.getByTestId('dm-game').waitFor();
    for (const p of phones) await p.getByTestId('player-game').waitFor();
  }
  return { table, dm, phones, code };
}

/** A player enters a simple character by hand in the lobby (a level 1 human fighter). */
export async function makeCharacter(p, name, { cls = 'fighter', level = 1, hp = 12 } = {}) {
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill(name);
  await p.getByLabel('Class', { exact: true }).selectOption(cls);
  await p.getByLabel('Level', { exact: true }).fill(String(level));
  await p.getByLabel('Species', { exact: true }).selectOption('human');
  await p.getByLabel('Max HP').fill(String(hp));
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();
}

/** Centre of an element on the page. */
export async function centre(locator) {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Makes a place from the DM's World tab and takes the party there. */
export async function makePlace(dm, { kind = 'Village', description = '', size } = {}) {
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('world-new').click();
  await dm.locator('[data-testid="new-place-form"] .segmented button', { hasText: kind }).first().click();
  if (size) await dm.locator('[data-testid="new-place-form"] .segmented button', { hasText: size }).click();
  if (description) await dm.getByLabel('Description').fill(description);
  await dm.getByTestId('preview-place').click();
  await dm.getByTestId('place-preview').waitFor();
  await dm.getByTestId('preview-use').click();
}
