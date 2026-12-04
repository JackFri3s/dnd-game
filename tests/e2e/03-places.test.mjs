// Places: a village, a player asking to go in, an inn with its people, walls,
// a cave with monsters, and the campaign remembering where the party is.
import { centre, check, makePlace, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [p] = phones;
  await makePlace(dm, { kind: 'Village', description: 'a fishing village by a river, near an old mine' });
  await table.locator('.place-village').waitFor();
  await p.locator('.place-village').waitFor();

  // A player asks to go into the inn; the DM gets a notice.
  const inn = dm.locator('.list li').filter({ hasText: /^The .*· door/ }).first();
  const innName = (await inn.locator('.text-button').textContent()).split('·')[0].trim();
  await p.getByTestId(`entrance-${innName}`).dispatchEvent('pointerdown');
  await p.getByTestId('ask-enter').click();
  await dm.locator('p.status', { hasText: `wants to go into ${innName}` }).waitFor();

  // The DM makes the inside and takes the party in.
  await inn.getByRole('button', { name: 'Make' }).click();
  await dm.getByTestId('place-preview').waitFor();
  await dm.getByTestId('preview-use').click();
  await table.locator('.place-building').waitFor();
  await dm.getByTestId('place-name').filter({ hasText: innName }).waitFor();
  check((await dm.locator('.expandable-head strong').count()) >= 1, 'the innkeeper should be inside');

  // Walls stop players: the party arrives just inside the front door; walking out
  // through the front wall beside the doorway is refused.
  await p.waitForTimeout(500);
  const tok = await centre(p.getByTestId('token-Ana'));
  await p.mouse.move(tok.x, tok.y);
  await p.mouse.down();
  await p.mouse.move(tok.x - 170, tok.y + 125, { steps: 8 });
  await p.mouse.up();
  await p.locator('.error', { hasText: 'A wall is in the way.' }).waitFor();
  const back = await centre(p.getByTestId('token-Ana'));
  check(Math.hypot(back.x - tok.x, back.y - tok.y) < 3, 'a refused move should put the token back');

  // People put on the map stay in their place when the party leaves.
  await dm.locator('.expandable-head').first().click();
  await dm.getByRole('button', { name: 'Put on the map' }).first().click();
  await table.waitForTimeout(300);
  const inside = await table.locator('.token.npc').count();
  check(inside === 1, `one NPC token inside, got ${inside}`);
  await dm.getByTestId('go-parent').click();
  await table.locator('.place-village').waitFor();
  check((await table.locator('.token.npc').count()) === 0, 'the NPC should stay in the inn');

  // A cave with monsters waiting.
  await makePlace(dm, { kind: 'Cave' });
  await table.locator('.place-cave').waitFor();
  await dm.getByTestId('place-monsters').first().click();
  await table.locator('.token.monster').first().waitFor();

  // After a reload the DM is still in the cave.
  await dm.reload();
  await dm.getByTestId('dm-game').waitFor();
  await dm.getByTestId('tab-world').click();
  const here = await dm.getByTestId('place-name').textContent();
  await dm.locator('.segmented button', { hasText: 'All places' }).click();
  const list = await dm.getByTestId('all-places').innerText();
  check(list.includes(here) && /Party is here/.test(list), 'the party should still be in the cave');
}
