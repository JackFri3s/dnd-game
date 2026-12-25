// Several of the same monster take their turn together: one initiative, suggested targets, a row
// changed by tapping the map, one button for all attacks, the results at a glance, one undo.
import { addMonster, check, dragNear, nextTurnUntil, startGame, until } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana', 'Ben'], characters: [{ hp: 90 }, { hp: 90 }] });
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  // Three goblins: two by Ana, one a few squares off.
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await dragNear(dm, 'Goblin Warrior', 'Ana', 0, unit);
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await dragNear(dm, 'Goblin Warrior 2', 'Ana', -unit, unit);
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await dragNear(dm, 'Goblin Warrior 3', 'Ana', 0, 4 * unit);
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  for (const p of phones) await p.getByTestId('roll-initiative').click();
  // They take one place in the order; opened, each has its own row.
  await dm.getByTestId('pack-Goblin Warrior').click();
  const inits = await dm.locator('.turn-order li', { hasText: 'Goblin Warrior' }).locator('.init-input').evaluateAll((all) => all.map((x) => x.value));
  check(inits.length === 3 && new Set(inits).size === 1, `the goblins share one initiative: ${inits}`);
  await dm.getByTestId('begin-combat').click();
  const group = dm.getByTestId('group-turn');
  await nextTurnUntil(dm, async () => (await group.count()) > 0, "it should become the goblins' turn");

  // Every one has somebody to attack; the third is sent at Ben with a tap on the map.
  await dm.getByTestId('group-Goblin Warrior').filter({ hasText: /Ana|Ben/ }).waitFor();
  await dm.getByTestId('group-Goblin Warrior 3').click();
  await dm.getByTestId('token-Ben').click();
  await dm.getByTestId('group-Goblin Warrior 3').filter({ hasText: 'Ben' }).waitFor();
  check((await dm.locator('.aim-lines line').count()) === 3, 'a line from each goblin to its target');

  // All at once: three results, and one line on the Main Screen.
  await dm.getByTestId('group-attack').click();
  await until(async () => (await dm.getByTestId('group-result').count()) === 3, 'three rows of results');
  const results = await dm.getByTestId('group-result').allInnerTexts();
  check(results.every((r) => /hits|misses|Critical/.test(r)), `every row says how it went: ${results.join(' | ')}`);
  await table.getByTestId('strike-line').filter({ hasText: 'Goblin Warriors: 3 attacks' }).waitFor();

  // One undo takes all of it back; then again, and their turn ends for all three.
  await dm.getByTestId('group-undo').click();
  await dm.getByTestId('group-attack').waitFor();
  await dm.getByTestId('pack-Goblin Warrior').filter({ hasText: 'now' }).waitFor();
  check((await table.getByTestId('initiative-bar').first().locator('.turn-card').count()) === 3, 'three places on the Main Screen: Ana, Ben and the goblins');
  const hp = await dm.locator('.turn-order li', { hasText: /Ana|Ben/ }).locator('.init-hp').allInnerTexts();
  check(hp.every((x) => x.includes('90/90')), `everyone has their hit points back: ${hp}`);
  await dm.getByTestId('group-attack').click();
  await until(async () => (await dm.getByTestId('group-result').count()) === 3, 'three rows again');
  await dm.getByTestId('group-end').click();
  await group.waitFor({ state: 'detached' });
  check(!/Goblin/.test(await dm.getByTestId('fight-now').innerText()), 'all three have had their turn');

  // Next round, one by one: the first ends its turn alone, and the next goblin is up.
  await nextTurnUntil(dm, async () => (await group.count()) > 0, 'the goblins again');
  await dm.getByTestId('group-alone').click();
  await dm.getByTestId('monster-helper').waitFor();
  await dm.getByTestId('next-turn').click();
  await dm.getByTestId('fight-now').filter({ hasText: 'Goblin Warrior 2' }).waitFor();
  check((await dm.getByTestId('pack-Goblin Warrior').count()) === 0, 'played one by one they stand apart');
  check((await table.getByTestId('initiative-bar').first().locator('.turn-card').count()) === 5, 'and on the Main Screen too');
}
