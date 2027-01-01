// The squares are there for the rules, but nobody sees them: outside a fight a token goes exactly
// where it is put, on every screen; a fight starts without anyone jumping; in it the light, the
// dotted way and the feet show on the phone, the DM's map and the Main Screen; the area being
// aimed shows there too; and the DM's "Show the grid" still draws the lines everywhere.
import { addMonster, centre, check, dragNear, startGame, toTurnOf, until, openMore } from './helpers.mjs';

/** Where a token is drawn, in map units, on one screen. */
async function mapSpot(page, name) {
  // (the token first: that waits until the map has stopped moving. Then both are read in one go:
  // on a busy machine the map can move between two looks.)
  await centre(page.getByTestId(`token-${name}`));
  const token = await page.getByTestId(`token-${name}`).elementHandle();
  return page.getByTestId('board').evaluate((board, token) => {
    const [t, b] = [token.getBoundingClientRect(), board.getBoundingClientRect()];
    const unit = b.width / Number(board.getAttribute('data-squares')); // pixels per square
    return { x: (t.x + t.width / 2 - b.x) / unit, y: (t.y + t.height / 2 - b.y) / unit, unit };
  }, token);
}
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export default async function (t) {
  const { table, dm, phones } = await startGame(t, {
    players: ['Ana', 'Ben'],
    characters: [{ cls: 'wizard', level: 5, hp: 60, abilities: { Intelligence: 16 }, spells: [['fireball', 'Fireball']] }, { hp: 60 }],
  });
  const [ana] = phones;
  const screens = [[ana, 'phone'], [dm, 'DM'], [table, 'Main Screen']];
  for (const [page] of screens) await page.getByTestId('token-Ana').waitFor();
  for (const [page, who] of screens) check((await page.getByTestId('grid').count()) === 0, `no grid lines on the ${who} unless the DM wants them`);

  // Ana walks by an awkward amount and stands exactly there, between the squares.
  const before = await mapSpot(ana, 'Ana');
  const from = await centre(ana.getByTestId('token-Ana'));
  await ana.mouse.move(from.x, from.y);
  await ana.mouse.down();
  await ana.mouse.move(from.x - 2.3 * before.unit, from.y + 1.4 * before.unit, { steps: 8 });
  check((await ana.getByTestId('move-path').count()) === 0, 'nobody counts feet outside a fight');
  await ana.mouse.up();
  const want = { x: before.x - 2.3, y: before.y + 1.4 };
  for (const [page, who] of screens) await until(async () => apart(await mapSpot(page, 'Ana'), want) < 0.12, `Ana stands where she was put on the ${who}`);

  // A fight: she gets a square for the rules, and is still drawn where she was.
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await dragNear(dm, 'Goblin Warrior', 'Ana', 4 * (await mapSpot(dm, 'Ana')).unit, 0);
  const stood = await mapSpot(dm, 'Ana');
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  for (const p of phones) await p.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await toTurnOf(dm, ana);
  for (const [page, who] of screens) check(apart(await mapSpot(page, 'Ana'), stood) < 0.12, `nobody jumps when the fight begins (${who})`);

  // Her turn: light over where she can get to; a tapped spot shows the way there on every screen.
  await ana.getByTestId('move-light').waitFor();
  const me = await centre(ana.getByTestId('token-Ana'));
  const unit = (await mapSpot(ana, 'Ana')).unit;
  await ana.touchscreen.tap(me.x + unit, me.y - 2 * unit);
  await ana.getByTestId('walk-here').waitFor();
  for (const [page, who] of screens) {
    await page.getByTestId('move-path').waitFor();
    const text = await page.getByTestId('move-distance').textContent();
    check(/^\d+ ft · \d+ ft left$/.test(text), `the ${who} says how far it is and what is left, got "${text}"`);
  }
  await ana.getByTestId('walk-here').click();
  for (const [page] of screens) await page.getByTestId('move-path').waitFor({ state: 'detached' });
  const now = await until(async () => {
    const s = await mapSpot(table, 'Ana');
    return apart(s, stood) > 1 && s;
  }, 'she walked');
  check(Math.max(Math.abs(now.x - Math.floor(now.x) - 0.5), Math.abs(now.y - Math.floor(now.y) - 0.5)) < 0.2, 'in the fight she stands about in the middle of a square');

  // The area she aims shows on the other screens too, with the goblin glowing in it.
  const zoom = async () => Number((await ana.locator('[data-camera]').getAttribute('data-camera')).split(',')[2]); // (pixels a square)
  const usual = await zoom();
  await openMore(ana);
  await ana.getByTestId('near-Goblin Warrior').click();
  await ana.getByTestId('do-Fireball').click();
  for (const page of [dm, table]) {
    await page.getByTestId('area-preview').waitFor({ state: 'attached' });
    await page.getByTestId('in-area-Goblin Warrior').waitFor({ state: 'attached' });
  }
  await ana.getByRole('button', { name: 'Cancel' }).click();
  for (const page of [dm, table]) await page.getByTestId('area-preview').waitFor({ state: 'detached' });

  // A spot is chosen, then she Dashes: what is left goes up at once.
  await ana.getByTestId('pick-back').click();
  // (the phone zoomed out to show the area, and goes back a moment after: a square is only `unit` pixels again then)
  await until(async () => Math.abs((await zoom()) - usual) < 0.5, 'the map is back from the area she aimed');
  const here = await centre(ana.getByTestId('token-Ana'));
  await ana.touchscreen.tap(here.x + unit, here.y);
  await ana.getByTestId('move-path').waitFor();
  const left = async () => Number(/(\d+) ft left/.exec(await ana.getByTestId('move-distance').textContent())?.[1]);
  const had = await left();
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('combat-panel').getByRole('button', { name: 'Dash' }).click();
  await until(async () => (await left()) === had + 30, 'the feet left go up after a Dash');

  // The DM wants to see the grid: lines on every screen, and gone again.
  await dm.getByTestId('scene-menu').click();
  await dm.getByTestId('grid-toggle').click();
  for (const [page] of screens) await page.getByTestId('grid').waitFor({ state: 'attached' });
  await dm.getByTestId('grid-toggle').click();
  for (const [page] of screens) await page.getByTestId('grid').waitFor({ state: 'detached' });
}
