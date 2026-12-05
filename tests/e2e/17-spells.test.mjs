// Spells that change rolls: Bless shows on the map, adds to attack rolls, and ends with concentration.
import { addMonster, aim, startGame, tapToken } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, {
    players: ['Ana'],
    characters: [{ cls: 'cleric', hp: 10, abilities: { Wisdom: 16 }, items: [['mace', 'Mace']], spells: [['bless', 'Bless']] }],
  });
  const [p] = phones;

  // Bless on herself.
  await p.getByTestId('card-Bless').click();
  await aim(p);
  await tapToken(p, 'Ana');
  await p.getByTestId('cast-buff').filter({ hasText: 'Cast on 1' }).click();
  await table.getByTestId('token-Ana').locator('.condition-label', { hasText: 'Bless' }).waitFor();

  // Her mace attack gets the d4.
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await p.getByTestId('attack-result').click(); // (closes what Bless did)
  await p.getByTestId('card-Mace').click();
  await aim(p);
  await tapToken(p, 'Goblin Warrior');
  await p.getByTestId('attack-result').filter({ hasText: /Bless [+-]\d/ }).waitFor();

  // Stopping concentration ends it.
  await p.locator('.concentration-row').getByRole('button', { name: 'Stop' }).click();
  await table.getByTestId('token-Ana').locator('.condition-label', { hasText: 'Bless' }).waitFor({ state: 'detached' });
}
