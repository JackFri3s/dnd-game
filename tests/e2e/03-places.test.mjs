// Places: a village whose buildings you walk into (the roof lifts on the Main
// Screen; the DM can take every roof off his own map), the innkeeper inside, walls, a cave with monsters, a player asking
// to leave, and the campaign remembering where the party is.
import { centre, check, drag, makePlace, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [p] = phones;
  await makePlace(dm, { kind: 'Village', description: 'a fishing village by a river, near an old mine' });
  await table.locator('[data-place="village"]').waitFor();
  await p.locator('[data-place="village"]').waitFor();

  // The inn is part of the village: no separate map to make, the party walks in.
  // (a building of the village: "The Golden Goose", "Inn · 40 ft"; a village has many, the search finds it)
  await dm.getByTestId('find-way').fill('inn');
  const inn = dm.locator('.ways-list li').filter({ hasText: /^The / }).filter({ has: dm.getByRole('button', { name: /^(Walk in|Make)$/ }) }).first();
  check((await inn.getByRole('button', { name: 'Make' }).count()) === 0, 'a village building needs no separate map');
  const roofs = await table.locator('.roof').count();
  check(roofs > 5, `the Main Screen should show roofs, got ${roofs}`);
  await inn.getByRole('button', { name: 'Walk in' }).click();
  await table.waitForFunction((n) => document.querySelectorAll('.roof').length === n - 1, roofs);
  check((await table.locator('[data-place="village"]').count()) === 1, 'still in the village');

  // The DM takes the roofs off his own map to see inside every building: only his screen changes.
  await dm.getByTestId('scene-menu').click();
  await dm.getByTestId('roofs-toggle').click();
  await dm.waitForFunction(() => document.querySelectorAll('.roof').length === 0);
  check((await table.locator('.roof').count()) === roofs - 1, 'the Main Screen keeps its roofs');
  await dm.getByTestId('roofs-toggle').click();
  await dm.waitForFunction((n) => document.querySelectorAll('.roof').length === n, roofs);
  await dm.getByTestId('scene-menu').click();

  // The innkeeper is found inside.
  const keeper = dm.locator('.expandable-head').filter({ hasText: /innkeeper/i }).first();
  await keeper.click();
  await dm.getByRole('button', { name: 'Put on the map' }).first().click();
  // (On the DM's map: the Main Screen may not see inside yet, with fog of war.)
  await dm.locator('.token.npc').first().waitFor();

  // Walls stop players: walking far in some direction from inside the inn hits one.
  let stopped = false;
  for (const [dx, dy] of [[-260, 0], [260, 0], [0, -260], [0, 260], [-420, -420], [420, 420], [-420, 420], [420, -420]]) {
    const tok = await centre(p.getByTestId('token-Ana'));
    await drag(p, tok, { x: tok.x + dx, y: tok.y + dy });
    const err = p.locator('.error', { hasText: /A wall is in the way|A closed door is in the way/ });
    if (await err.waitFor({ timeout: 1500 }).then(() => true, () => false)) {
      const back = await centre(p.getByTestId('token-Ana'));
      check(Math.hypot(back.x - tok.x, back.y - tok.y) < 3, 'a refused move should put the token back');
      stopped = true;
      break;
    }
  }
  check(stopped, 'the inn walls should stop the player somewhere');

  // A cave with monsters waiting; the innkeeper stays in the village.
  await makePlace(dm, { kind: 'Cave' });
  await table.locator('[data-place="cave"]').waitFor();
  check((await dm.locator('.token.npc').count()) === 0, 'the innkeeper should stay in the village');
  await dm.getByTestId('place-monsters').first().click();
  await dm.locator('.token.monster').first().waitFor();

  // A player asks to leave; the DM gets a notice.
  await p.locator('[data-testid^="entrance-"]').first().dispatchEvent('pointerdown');
  await p.getByTestId('ask-enter').click();
  await dm.locator('p.status', { hasText: 'wants to leave' }).waitFor();

  // After a reload the DM is still in the cave.
  await dm.reload();
  await dm.getByTestId('dm-game').waitFor();
  await dm.getByTestId('tab-world').click();
  const here = await dm.getByTestId('place-name').textContent();
  await dm.getByTestId('world-all').click();
  const list = await dm.getByTestId('all-places').innerText();
  check(list.includes(here) && /Party is here/.test(list), 'the party should still be in the cave');
}
