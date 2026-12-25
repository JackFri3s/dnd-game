// How the map looks at the table: the Main Screen shows only map (no grey edge) and not too
// close; the DM's map starts where tokens can be tapped; monsters added land a little apart
// from the party with letters that show they're the same kind; dice cards keep off the
// tokens; in a fight the DM's frame says it follows the fight.
import { addMonster, centre, check, makePlace, startGame, until } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;
  await makePlace(dm, { kind: 'Village' });
  await table.getByTestId('token-Ana').waitFor();

  // The DM's map, after the preview of the whole place: tokens big enough to tap.
  await until(async () => (await dm.getByTestId('token-Ana').boundingBox())?.width >= 24, "the DM's map shows tokens big enough to tap");

  // The Main Screen: the map fills it, and 5 ft is not huge.
  await until(async () => {
    const b = await table.getByTestId('board').boundingBox();
    return b && b.x <= 1 && b.y <= 1 && b.x + b.width >= 1279 && b.y + b.height >= 799;
  }, 'the map fills the Main Screen (no grey edge)');
  const scale = (await table.locator('.scale-line').boundingBox()).width / 2;
  check(scale <= 61, `the Main Screen is not too close in (${scale} px per 5 ft)`);

  // Two goblins by the party: apart from Ana, "GW" and "GW2".
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  // (the same one again: the game names it "Goblin Warrior 2")
  await dm.locator('.list li').filter({ has: dm.locator('strong', { hasText: /^Goblin Warrior$/ }) }).getByRole('button', { name: /^Add/ }).click();
  await table.getByTestId('token-Goblin Warrior 2').waitFor();
  check((await dm.getByTestId('token-Goblin Warrior').locator('.token-label').textContent()) === 'GW', 'the first goblin reads GW');
  check((await dm.getByTestId('token-Goblin Warrior 2').locator('.token-label').textContent()) === 'GW2', 'the second goblin reads GW2');
  // (in squares: the grid's rectangle is a whole number of squares across)
  const a = await centre(dm.getByTestId('token-Ana'));
  const unit = (await dm.getByTestId('board').boundingBox()).width / Number(await dm.getByTestId('board').getAttribute('data-squares'));
  for (const name of ['Goblin Warrior', 'Goblin Warrior 2']) {
    const g = await centre(dm.getByTestId(`token-${name}`));
    const dx = Math.round(Math.abs(g.x - a.x) / unit);
    const dy = Math.round(Math.abs(g.y - a.y) / unit);
    // Not on a square sharing a side with hers: at the closest, the square on the diagonal
    // (ground shows between the tokens, and the goblin is still within 5 ft).
    check((dx >= 1 && dy >= 1) || Math.max(dx, dy) >= 2, `${name} is not pressed against Ana (${dx} squares across, ${dy} down)`);
  }

  // A fight: the initiative cards on the Main Screen don't cover the tokens.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await ana.getByTestId('roll-initiative').click();
  await table.getByTestId('table-roll').first().waitFor();
  const tokens = [];
  for (const name of ['Ana', 'Goblin Warrior', 'Goblin Warrior 2']) tokens.push(await centre(table.getByTestId(`token-${name}`)));
  for (const card of await table.getByTestId('table-roll').all()) {
    const b = await card.boundingBox();
    if (!b) continue;
    check(!tokens.some((p) => p.x > b.x && p.x < b.x + b.width && p.y > b.y && p.y < b.y + b.height), 'a dice card covers a token');
  }
  await dm.getByTestId('begin-combat').click();
  await dm.locator('[data-testid="table-frame-label"]', { hasText: 'Following the fight' }).waitFor();
}
