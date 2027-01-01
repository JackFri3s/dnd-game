// Playing alone on the test table (/test): on one phone, the Main Screen, the DM and test players
// join by themselves as frames, play a fight, a roll, a handout and a rest, and what the real
// device keeps is left as it was.
import { addMonster, check, device, phone, until } from './helpers.mjs';

const realKeys = (page) => page.evaluate(() => JSON.stringify(Object.keys(localStorage).filter((k) => !k.startsWith('test.')).sort().map((k) => [k, localStorage.getItem(k)])));

export default async function (t) {
  const page = await device(t, phone());
  await page.goto(t.base + '/settings');
  await page.evaluate(() => {
    localStorage.setItem('dnd.key', 'a'.repeat(48));
    localStorage.setItem('dnd.name', 'Real me');
  });
  const before = await realKeys(page);
  await page.getByTestId('test-table-link').click();

  const frame = async (seat) => until(() => page.frame({ name: `dnd-test-${seat}` }), `the ${seat} frame should be there`, { timeout: 30000 });
  const show = (seat) => page.getByTestId(`test-seat-${seat}`).click();
  const table = await frame('table');
  const dm = await frame('dm');
  const ana = await frame('p1');
  const ben = await frame('p2');
  await dm.getByTestId('campaign-name').waitFor();
  for (const p of [ana, ben]) await p.getByTestId('my-character').waitFor();
  const code = (await table.getByTestId('room-code').textContent()).trim();

  await show('dm');
  await dm.getByTestId('start-campaign').click();
  await dm.getByTestId('dm-game').waitFor();
  for (const p of [ana, ben]) await p.getByTestId('player-game').waitFor();

  // A fight: a player who has to roll is marked on the bar.
  await addMonster(dm, 'goblin', 'Goblin Warrior');
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await page.getByTestId('test-seat-p1').locator('.test-dot').waitFor();
  for (const [seat, p] of [['p1', ana], ['p2', ben]]) {
    await show(seat);
    await p.getByTestId('roll-initiative').click();
    await page.getByTestId(`test-seat-${seat}`).locator('.test-dot').waitFor({ state: 'detached' });
  }
  await show('dm');
  await dm.getByTestId('begin-combat').click();
  const now = () => dm.getByTestId('combat-panel').getAttribute('data-now');
  const first = await now();
  await dm.getByTestId('next-turn').or(dm.getByTestId('group-end')).click();
  await until(async () => (await now()) !== first, 'the turn should move on');
  await dm.getByTestId('turn-strip').click();
  await dm.getByTestId('end-fight').click();

  // A roll the DM asks for.
  await dm.getByTestId('ask-roll').click();
  await dm.getByTestId('who-Ana').or(dm.locator('[data-testid^="who-"]').nth(1)).first().click();
  await dm.getByTestId('check-perception').click();
  await dm.getByTestId('ask-send').click();
  await page.locator('.test-bar .test-dot').first().waitFor();

  // A handout for everyone.
  await dm.getByTestId('tab-story').click();
  await dm.getByTestId('story-handouts').click();
  await dm.getByTestId('handout-new').click();
  await dm.getByTestId('handout-title').fill('A note');
  await dm.getByTestId('handout-text').fill('Meet me at the mill.');
  await dm.getByTestId('handout-save').click();
  await dm.getByTestId('dm-handout-A note').getByTestId('handout-show').click();
  await show('table');
  await table.getByTestId('table-handout').getByText('Meet me at the mill.').waitFor();

  // A third player, and a Long Rest asked for.
  await page.getByTestId('test-add').click();
  const cleo = await frame('p3');
  await cleo.getByTestId('player-game').waitFor();
  await show('p1');
  await ana.getByTestId('open-character').click();
  await ana.getByTestId('long-rest').click();
  await show('dm');
  await dm.getByTestId('rest-party').click();
  await dm.getByTestId('rest-ask').waitFor({ state: 'detached' });

  // The real device is as it was.
  check((await realKeys(page)) === before, `the real storage changed: ${await realKeys(page)}`);

  // Again later: on with the same game, or a new one.
  await page.reload();
  await page.getByTestId('test-continue').click();
  await (await frame('dm')).getByTestId('dm-game').waitFor();
  check((await (await frame('table')).evaluate(() => document.body.textContent)).length > 0, 'the Main Screen is back');
  await page.reload();
  await page.getByTestId('test-new').click();
  await (await frame('dm')).getByTestId('campaign-name').waitFor();
  const newCode = (await (await frame('table')).getByTestId('room-code').textContent()).trim();
  check(newCode !== code, 'a new test game has a new code');
  check((await realKeys(page)) === before, 'the real storage is still as it was');
}
