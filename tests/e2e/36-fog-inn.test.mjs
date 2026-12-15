// Fog of war inside a building drawn on the village map (a playtest: goblins right next to
// the party in the inn never showed on the phones). At night the inn is lit, so monsters
// in plain view show on the phones and the Main Screen; ones behind a wall stay off them,
// and the DM's map says why the party can't see them.
import { addMonster, check, dragNear, makePlace, quietFor, startGame, until } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana', 'Ben'] });
  const [ana, ben] = phones;
  await makePlace(dm, { kind: 'Village' });
  await table.locator('[data-place="village"]').waitFor();
  await ana.getByTestId('fog').waitFor();

  // Night falls; the party walks into the inn.
  await dm.getByTestId('scene-menu').click();
  await dm.getByTestId('time-night').click();
  await dm.getByTestId('time-night').and(dm.locator('.on')).waitFor();
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('find-way').fill('inn');
  const inn = dm.locator('.ways-list li').filter({ hasText: /^The / }).filter({ has: dm.getByRole('button', { name: 'Walk in' }) }).first();
  const roofs = await table.locator('.roof').count();
  await inn.getByRole('button', { name: 'Walk in' }).click();
  await table.waitForFunction((n) => document.querySelectorAll('.roof').length === n - 1, roofs);

  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await addMonster(dm, 'goblin boss', 'Goblin Boss');
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;

  // The DM tries spots around Ana, close by and further off: each one is either seen by the
  // party (on the phones), or behind a wall (off them, and the DM's map says so). Never dark.
  const spots = [[0, 2], [2, 2], [0, 3], [-2, 2], [3, 0], [0, -2], [-2, 0], [6, 0], [-6, 0], [0, 6], [0, -6], [5, 5], [-5, -5]];
  let seen = 0;
  let walled = 0;
  for (const [dx, dy] of spots) {
    const moved = await dragNear(dm, 'Goblin Boss', 'Ana', dx * unit, dy * unit).then(() => true, () => false);
    if (!moved) continue; // someone else stands there
    await quietFor(dm, 400);
    const mark = dm.getByTestId('unseen-Goblin Boss');
    const why = (await mark.count()) ? await mark.getAttribute('data-why') : null;
    check(why === null || why === 'wall', `at ${dx},${dy} in the lit inn, a goblin should be seen or behind a wall, not "${why}"`);
    if (why === null) {
      // (a phone shows what its own character sees: Ben by the kitchen door may see what Ana doesn't)
      await until(async () => (await ana.getByTestId('token-Goblin Boss').count()) + (await ben.getByTestId('token-Goblin Boss').count()) >= 1, `a phone should show the goblin at ${dx},${dy} (in plain view in the lit inn)`);
      await until(async () => (await table.getByTestId('token-Goblin Boss').count()) === 1, `the Main Screen should show the goblin at ${dx},${dy}`);
      seen++;
    } else {
      // Behind a wall: on no player's screen, and the DM is told why.
      await quietFor(table, 400);
      for (const [name, page] of [['Ana', ana], ['Ben', ben], ['the Main Screen', table]]) {
        check((await page.getByTestId('token-Goblin Boss').count()) === 0, `${name} should not see the goblin behind a wall at ${dx},${dy}`);
      }
      if (!walled) {
        const title = await mark.getAttribute('title');
        check(/wall or closed door/.test(title), `the DM's map should say a wall is in the way, got "${title}"`);
      }
      walled++;
    }
  }
  check(seen >= 3, `the goblin should be seen at several spots in the inn, was seen at ${seen}`);
  check(walled >= 1, 'some spot should be behind a wall');
}
