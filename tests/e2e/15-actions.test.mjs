// Other actions: Hide (refused in plain sight), Grapple, Shove, Help, Ready, and surprise.
import { addMonster, allActions, check, dragNear, nextTurn, nextTurnUntil, startGame, tapToken, toTurnOf, until } from './helpers.mjs';

export default async function (t) {
  // (enough Hit Points that no luck of the goblin's puts her down)
  const { table, dm, phones } = await startGame(t, { players: ['Ana'], characters: [{ hp: 60 }] });
  const [ana] = phones;

  // A goblin right next to Ana.
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await table.getByTestId('token-Goblin Warrior').waitFor();
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  await dragNear(dm, 'Goblin Warrior', 'Ana', unit, 0);

  // Hiding in plain sight doesn't work.
  await ana.getByTestId('action-hide').click();
  await ana.locator('.error', { hasText: 'can see you' }).waitFor();

  // Grapple: the goblin saves or is grappled.
  await ana.getByTestId('action-grapple').click();
  await ana.getByTestId('target-bar').waitFor();
  // (the map points out who can be grabbed: the goblin, not once it stands further off)
  const can = ana.locator('[data-testid="target-Goblin Warrior"]');
  await until(async () => (await can.getAttribute('data-reach')) === 'in', 'the goblin beside her is circled');
  await dragNear(dm, 'Goblin Warrior', 'Ana', 3 * unit, 0);
  await until(async () => (await can.getAttribute('data-reach')) === 'no', 'three squares off it is out of reach');
  await dragNear(dm, 'Goblin Warrior', 'Ana', unit, 0);
  await until(async () => (await can.getAttribute('data-reach')) === 'in', 'back beside her it is circled again');
  await tapToken(ana, 'Goblin Warrior');
  await ana.getByTestId('attack-result').filter({ hasText: 'grapple' }).waitFor();
  await ana.getByTestId('attack-result').click();
  await ana.getByTestId('attack-result').waitFor({ state: 'detached' });

  // Shove it prone.
  await ana.getByTestId('action-trip').click();
  await ana.getByTestId('target-bar').waitFor();
  await tapToken(ana, 'Goblin Warrior');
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
  await toTurnOf(dm, ana);
  await allActions(ana);
  await ana.getByTestId('action-help').click();
  await ana.getByTestId('target-bar').waitFor();
  await tapToken(ana, 'Goblin Warrior');
  await dm.locator('p.status', { hasText: 'helps' }).waitFor();

  // On the goblin's turn the monster helper suggests attacking Ana, and does it in one tap.
  await nextTurnUntil(dm, async () => (await dm.getByTestId('monster-helper').count()) > 0, "it should become the goblin's turn", 3);
  await dm.getByTestId('monster-helper').filter({ hasText: 'Ana' }).waitFor();
  await dm.getByTestId('helper-do').click();
  await dm.getByTestId('attack-result').filter({ hasText: 'Ana' }).waitFor();
  // It has attacked: its buttons say so and do nothing, until the DM taps "Attack anyway" (for one more).
  const panel = dm.getByTestId('combat-panel');
  await panel.getByTestId('spent-note').filter({ hasText: 'Attacked this turn' }).waitFor();
  const scimitar = panel.getByRole('button', { name: 'Attack with Scimitar' });
  check(await scimitar.isDisabled(), 'a goblin that has attacked cannot attack by accident');
  await panel.getByTestId('attack-anyway').click();
  await scimitar.click();
  await dm.locator('.map-board.aiming').waitFor();
  await tapToken(dm, 'Ana');
  await panel.getByTestId('attack-anyway').waitFor();
  check(await scimitar.isDisabled(), 'that was one more, not a free turn');

  // Ana's next turn: Ready an action (it takes her action for the turn) and use it.
  await toTurnOf(dm, ana);
  await allActions(ana);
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
  for (let i = 0; i < 2; i++) await nextTurn(dm);
  await dm.getByTestId('token-Goblin Warrior').click();
  await dm.locator('.conditions .pill', { hasText: 'Blinded' }).waitFor();
  check((await dm.locator('.conditions .pill.condition-on', { hasText: 'Blinded' }).count()) === 0, 'blinded wore off after a round');

  // A legendary monster: three legendary actions a round, and Legendary Resistance.
  await addMonster(dm, 'adult red', 'Adult Red Dragon');
  await dm.getByTestId('token-Adult Red Dragon').click();
  await dm.getByTestId('legendary-actions').waitFor();
  await dm.getByTestId('legendary-Pounce').click();
  await dm.getByTestId('target-bar').waitFor();
  await dm.getByTestId('target-bar').getByRole('button', { name: 'Cancel' }).click();
  // (thought better of it: nothing is used up)
  await dm.locator('[data-testid="legendary-actions"] .pips[aria-label="3 of 3 left this round"]').waitFor();
  await dm.getByTestId('legendary-resistance').getByRole('button', { name: 'Use one' }).click();
  await dm.getByTestId('legendary-resistance').filter({ hasText: '2 of 3 left' }).waitFor();
}
