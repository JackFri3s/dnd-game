// Doors: closed doors stop players; players open doors next to them; the DM locks doors.
import { centre, check, drag, makePlace, quietFor, startGame, until } from './helpers.mjs';

/** The door nearest to something on that page (a token, the way out). */
async function nearestDoor(page, testId) {
  return page.evaluate((id) => {
    const t = document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect();
    let best = null;
    for (const d of document.querySelectorAll('.door')) {
      const r = d.getBoundingClientRect();
      const dist = Math.hypot(r.x + r.width / 2 - (t.x + t.width / 2), r.y + r.height / 2 - (t.y + t.height / 2));
      if (!best || dist < best.dist) best = { id: d.getAttribute('data-testid'), dist };
    }
    return best.id;
  }, testId);
}

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;
  await makePlace(dm, { kind: 'Building' });
  await table.locator('[data-place="building"]').waitFor();
  await ana.locator('[data-place="building"]').waitFor();

  // The front door: the one by the way out.
  const doorId = await nearestDoor(ana, 'entrance-Outside');
  const door = ana.getByTestId(doorId);
  check((await door.getAttribute('class')).includes('closed'), 'the front door starts closed');

  // Walking out through the closed front door is refused.
  // (in the new place the phone first has to look at Ana: asked sooner, she is still off the screen)
  const tok = await until(async () => {
    const at = await centre(ana.getByTestId('token-Ana'));
    const [, , square, x, y] = (await ana.locator('[data-camera]').getAttribute('data-camera')).split(',').map(Number);
    return Math.hypot(at.x - x, at.y - y) < square && at;
  }, 'the phone looks at Ana');
  const d = await centre(door);
  const out = { x: tok.x + (d.x - tok.x) * 2.2, y: tok.y + (d.y - tok.y) * 2.2 };
  const walkOut = () => drag(ana, tok, out, 6);
  await walkOut();
  await ana.locator('.error', { hasText: 'A closed door is in the way.' }).waitFor();

  // Opening it (Ana is next to it), then walking out (watched on the DM's map: the phone follows Ana).
  await door.dispatchEvent('pointerdown');
  await table.locator(`[data-testid="${doorId}"].open`).waitFor();
  const before = await centre(dm.getByTestId('token-Ana'));
  await walkOut();
  await until(async () => {
    const after = await centre(dm.getByTestId('token-Ana'));
    return Math.hypot(after.x - before.x, after.y - before.y) > 10;
  }, 'Ana walks out through the open door');

  // The DM closes and locks it; Ana can't open it.
  await dm.getByTestId(doorId).dispatchEvent('pointerdown');
  await dm.getByTestId('door-card').waitFor();
  await dm.getByTestId('door-lock').click();
  await dm.getByTestId('door-card').filter({ hasText: 'locked' }).waitFor();
  await table.locator(`[data-testid="${doorId}"].closed`).waitFor();
  await ana.getByTestId(doorId).dispatchEvent('pointerdown');
  await ana.locator('.error', { hasText: "It's locked." }).waitFor();
  await dm.locator('p.status', { hasText: 'tried a locked door' }).waitFor();
  await forceIt(ana, dm, table, doorId);

  // A secret door: players see only wall until it's found (or the DM shows it).
  const other = await nearestDoor(dm, 'token-Ana');
  await dm.getByTestId(other).dispatchEvent('pointerdown');
  await dm.getByTestId('door-secret').click();
  await dm.getByTestId('door-card').filter({ hasText: 'secret' }).waitFor();
  await ana.getByTestId(other).waitFor({ state: 'detached' });
  await table.getByTestId(other).waitFor({ state: 'detached' });
  await dm.getByTestId('door-secret').click();
  await ana.getByTestId(other).waitFor();

  await villageDoor(dm, table);
}

// In a village too: the DM clicks a door where it is drawn, gets its card and opens it.
async function villageDoor(dm, table) {
  await makePlace(dm, { kind: 'Village' });
  await table.locator('[data-place="village"]').waitFor();
  await quietFor(dm, 800);
  const spot = await until(
    () =>
      dm.evaluate(() => {
        for (const el of document.querySelectorAll('[data-testid^="door-d"].tappable.closed')) {
          const r = el.getBoundingClientRect();
          const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
          if (document.elementFromPoint(x, y) === el) return { id: el.dataset.testid, x, y };
        }
        return null;
      }),
    'a closed door in the village that can be clicked',
  );
  await dm.mouse.click(spot.x, spot.y);
  await dm.getByTestId('door-card').waitFor();
  // It shows open on the DM's screen at once, before any answer can have come from the server.
  const atOnce = await dm.evaluate(async (id) => {
    document.querySelector('[data-testid="door-open"]').click();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    return document.querySelector(`[data-testid="${id}"]`).classList.contains('open');
  }, spot.id);
  check(atOnce, 'the door shows open the moment the DM opens it');
  // Many quick taps: once the answers are in, it is as the server has it (as after a reload).
  for (let i = 0; i < 5; i++) await dm.getByTestId('door-open').click();
  await quietFor(dm, 800);
  check((await dm.getByTestId(spot.id).getAttribute('class')).includes('closed'), 'after six taps the door is closed again');
  await dm.reload();
  await dm.locator(`[data-testid="${spot.id}"].closed`).waitFor();
}

// Ana can force the locked door (Athletics; a few tries at most) — it breaks open for good.
export async function forceIt(ana, dm, table, doorId) {
  await ana.getByTestId('stuck-door').waitFor();
  for (let i = 0; i < 25; i++) {
    await ana.getByTestId('door-force').click();
    await ana.getByTestId('attack-result').waitFor();
    if ((await ana.getByTestId('stuck-door').count()) === 0) break;
    await ana.getByTestId('attack-result').click();
  }
  await table.locator(`[data-testid="${doorId}"].broken`).waitFor();
  await dm.getByTestId('door-card').filter({ hasText: 'broken' }).waitFor();
  await dm.getByTestId('door-repair').click();
  await table.locator(`[data-testid="${doorId}"].open`).waitFor();
}
