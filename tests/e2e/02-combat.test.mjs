// Combat: a character made by hand, monsters, attacks with conditions, concentration,
// multiattack, and death saves.
import { addMonster, aim, check, nextTurnUntil, startGame, tapToken } from './helpers.mjs';

export default async function (t) {
  // A level 5 cleric with Hold Person, entered by hand.
  const { table, dm, phones } = await startGame(t, {
    players: ['Ana'],
    characters: [{ cls: 'cleric', level: 5, hp: 30, abilities: { Wisdom: 18 }, items: [['mace', 'Mace']], spells: [['hold person', 'Hold Person']] }],
  });
  const [p] = phones;

  // Monsters from the rules.
  for (const [query, name] of [['goblin boss', 'Goblin Boss'], ['goblin war', 'Goblin Warrior'], ['bandit', 'Bandit']]) {
    await addMonster(dm, query, name);
    await table.getByTestId(`token-${name}`).waitFor();
  }

  // Poisoned: the mace attack has disadvantage.
  await dm.getByTestId('token-Ana').click();
  await dm.locator('.conditions .pill', { hasText: 'Poisoned' }).click();
  await p.getByTestId('card-Mace').click();
  await aim(p);
  await tapToken(p, 'Goblin Boss'); // (the first one put down stands beside her)
  await p.getByTestId('attack-result').waitFor();
  check(/disadvantage/i.test(await p.getByTestId('attack-result').innerText()), 'poisoned attack should have disadvantage');
  await p.getByTestId('attack-result').click(); // (a tap closes it)
  await p.getByTestId('attack-result').waitFor({ state: 'detached' });
  await dm.locator('.conditions .pill', { hasText: 'Poisoned' }).click();

  // Hold Person with a level 3 slot: concentration. Only on Humanoids (goblins are Fey).
  await p.getByTestId('card-Hold Person').click();
  await p.getByLabel('Spell slot level').selectOption('3');
  await aim(p);
  await tapToken(p, 'Goblin Boss');
  await p.locator('.error', { hasText: 'only works on Humanoids' }).waitFor();
  await tapToken(p, 'Bandit');
  await p.locator('.concentration-row').waitFor();

  // The Goblin Boss's Multiattack.
  await dm.getByTestId('token-Goblin Boss').click();
  await dm.getByTestId('multiattack').click();
  await dm.locator('.map-board.aiming').waitFor();
  await tapToken(dm, 'Ana');
  await dm.getByTestId('attack-result').waitFor();
  check(/Multiattack/.test(await dm.getByTestId('attack-result').innerText()), 'multiattack result missing');

  // Combat; Ana drops to 0 HP and makes a death save on her turn.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await p.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await dm.getByTestId('token-Ana').click();
  await dm.getByLabel('HP amount').fill('35'); // to 0 HP, not enough left over to kill outright
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await p.getByTestId('death-state').waitFor();
  await nextTurnUntil(dm, async () => (await p.getByTestId('death-save').count()) > 0, 'Ana gets a death save on her turn');
  await p.getByTestId('death-save').click();
  await table.locator('[data-testid="table-roll"]', { hasText: 'Death saving throw' }).first().waitFor();
}
