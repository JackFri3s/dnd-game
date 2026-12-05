// Other actions: Hide (refused in plain sight), Grapple, Shove, Help, Ready, and surprise.
import { centre, check, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;

  // A goblin right next to Ana.
  await dm.getByTestId('tab-add').click();
  await dm.getByLabel('Search monsters').fill('goblin war');
  await dm.locator('.list li').filter({ has: dm.locator('strong', { hasText: /^Goblin Warrior$/ }) }).getByRole('button', { name: /^Add/ }).click();
  await table.getByTestId('token-Goblin Warrior').waitFor();
  const box = await dm.getByTestId('token-Ana').boundingBox();
  const unit = box.width / 0.94;
  const a = await centre(dm.getByTestId('token-Ana'));
  const g = await centre(dm.getByTestId('token-Goblin Warrior'));
  await dm.mouse.move(g.x, g.y);
  await dm.mouse.down();
  await dm.mouse.move(a.x + unit, a.y, { steps: 6 });
  await dm.mouse.up();
  await ana.waitForTimeout(500);

  // Hiding in plain sight doesn't work.
  await ana.getByTestId('action-hide').click();
  await ana.locator('.error', { hasText: 'can see you' }).waitFor();

  // Grapple: the goblin saves or is grappled.
  await ana.getByTestId('action-grapple').click();
  await ana.getByTestId('target-bar').waitFor();
  let gob = await centre(ana.getByTestId('token-Goblin Warrior'));
  await ana.mouse.click(gob.x, gob.y);
  await ana.getByTestId('attack-result').filter({ hasText: 'grapple' }).waitFor();
  await ana.getByTestId('attack-result').click();
  await ana.getByTestId('attack-result').waitFor({ state: 'detached' });

  // Shove it prone.
  await ana.getByTestId('action-trip').click();
  await ana.getByTestId('target-bar').waitFor();
  gob = await centre(ana.getByTestId('token-Goblin Warrior'));
  await ana.mouse.click(gob.x, gob.y);
  await ana.getByTestId('attack-result').filter({ hasText: 'shove' }).waitFor();
  await ana.getByTestId('attack-result').click();

  // A fight where the goblin is surprised: it rolls initiative with disadvantage.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('surprised').getByRole('button', { name: 'Goblin Warrior' }).click();
  await dm.getByTestId('start-combat').click();
  await table.locator('[data-testid="table-roll"]', { hasText: 'surprised' }).first().waitFor();
  await ana.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();

  // Ana's turn: Help against the goblin (that takes her action).
  const toAnasTurn = async () => {
    await dm.getByTestId('tab-combat').click();
    for (let i = 0; i < 4 && !(await ana.getByTestId('end-turn').count()); i++) {
      await dm.getByTestId('next-turn').click();
      await ana.waitForTimeout(500);
    }
    await ana.getByTestId('end-turn').waitFor();
  };
  await toAnasTurn();
  await ana.getByTestId('action-help').click();
  gob = await centre(ana.getByTestId('token-Goblin Warrior'));
  await ana.mouse.click(gob.x, gob.y);
  await dm.locator('p.status', { hasText: 'helps' }).waitFor();

  // On the goblin's turn the monster helper suggests attacking Ana, and does it in one tap.
  await dm.getByTestId('tab-combat').click();
  for (let i = 0; i < 3 && !(await dm.getByTestId('monster-helper').count()); i++) {
    await dm.getByTestId('next-turn').click();
    await dm.waitForTimeout(400);
  }
  await dm.getByTestId('monster-helper').filter({ hasText: 'Ana' }).waitFor();
  await dm.getByTestId('helper-do').click();
  await dm.getByTestId('attack-result').filter({ hasText: 'Ana' }).waitFor();

  // Ana's next turn: Ready an action (it takes her action for the turn) and use it.
  await toAnasTurn();
  await ana.getByTestId('action-ready').click();
  await ana.getByLabel("What you're waiting for").fill('When it moves, I hit it');
  await ana.getByTestId('ready-confirm').click();
  await ana.getByTestId('action-readied').click();
  await dm.locator('p.status', { hasText: 'When it moves, I hit it' }).first().waitFor();
  // The readied action is used up.
  await ana.getByTestId('action-readied').waitFor({ state: 'detached' });

  // A condition for 1 round wears off at the end of the goblin's turn.
  await dm.getByTestId('token-Goblin Warrior').click();
  await dm.locator('.conditions .pill', { hasText: 'Blinded' }).click();
  await dm.getByLabel('How long blinded lasts').selectOption('1');
  await dm.locator('.conditions .pill.condition-on', { hasText: '1 rd' }).waitFor();
  for (let i = 0; i < 2; i++) {
    await dm.getByTestId('tab-combat').click();
    await dm.getByTestId('next-turn').click();
    await dm.waitForTimeout(400);
  }
  await dm.getByTestId('token-Goblin Warrior').click();
  await dm.locator('.conditions .pill', { hasText: 'Blinded' }).waitFor();
  check((await dm.locator('.conditions .pill.condition-on', { hasText: 'Blinded' }).count()) === 0, 'blinded wore off after a round');

  // A legendary monster: three legendary actions a round, and Legendary Resistance.
  await dm.getByTestId('tab-add').click();
  await dm.getByLabel('Search monsters').fill('adult red');
  await dm.locator('.list li').filter({ has: dm.locator('strong', { hasText: /^Adult Red Dragon$/ }) }).getByRole('button', { name: /^Add/ }).click();
  await dm.getByTestId('token-Adult Red Dragon').click();
  await dm.getByTestId('legendary-actions').waitFor();
  await dm.getByTestId('legendary-Pounce').click();
  await dm.getByTestId('target-bar').waitFor();
  await dm.getByTestId('target-bar').getByRole('button', { name: 'Cancel' }).click();
  await dm.locator('[data-testid="legendary-actions"] .pips[aria-label="2 of 3 left this round"]').waitFor();
  await dm.getByTestId('legendary-resistance').getByRole('button', { name: 'Use one' }).click();
  await dm.getByTestId('legendary-resistance').filter({ hasText: '2 of 3 left' }).waitFor();
}
