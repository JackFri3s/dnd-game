// Spells in play: Bless shows as a small marker and adds to attack rolls; the result shows the
// dice and totals; a new concentration spell asks first; Spiritual Weapon appears and strikes;
// healing reads "Ana regains N HP"; letting time pass ends what has run out.
import { addMonster, aim, check, startGame, tapToken } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, {
    players: ['Ana'],
    characters: [{ cls: 'cleric', level: 3, hp: 20, abilities: { Wisdom: 16 }, items: [['mace', 'Mace']], spells: [['bless', 'Bless'], ['spiritual', 'Spiritual Weapon'], ['cure', 'Cure Wounds']] }],
  });
  const [p] = phones;

  // Bless on herself: one small marker on the token, the name on her phone.
  await p.getByTestId('card-Bless').click();
  await aim(p);
  await tapToken(p, 'Ana');
  await p.getByTestId('cast-buff').filter({ hasText: 'Cast on 1' }).click();
  await table.getByTestId('spells-Ana').waitFor();
  check((await table.getByTestId('token-Ana').locator('.condition-label').count()) === 0, 'spells are not written out on the token');
  await p.getByTestId('spells-on').filter({ hasText: 'Bless' }).waitFor();
  check((await p.getByTestId('spells-on').locator('.spell-pill').count()) === 1, 'Bless shows once');

  // Her mace attack gets the d4, and the card shows the dice and the total against the AC.
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  await p.getByTestId('attack-result').click(); // (closes what Bless did)
  await p.getByTestId('card-Mace').click();
  await aim(p);
  await tapToken(p, 'Goblin Warrior');
  await p.getByTestId('attack-result').filter({ hasText: /[+−] Bless \d/ }).waitFor();
  const card = await p.getByTestId('attack-result').filter({ hasText: /[+−] Bless \d/ }).first().innerText();
  check(card.match(/Bless/g).length === 1, `Bless should show once on the result, got "${card}"`);
  const detail = await p.getByTestId('roll-detail').first().innerText();
  check(/^d20 \d+.* = \d+ vs AC \d+.*: (hit|miss|critical hit!)$/.test(detail), `the dice and total should show, got "${detail}"`);
  await p.getByTestId('attack-result').click();

  // Spiritual Weapon needs concentration too: she is asked before Bless ends.
  let asked = '';
  // (every test page accepts questions by itself; this only listens)
  p.once('dialog', (d) => {
    asked = d.message();
  });
  await p.getByTestId('card-Spiritual Weapon').click();
  await aim(p);
  check(asked === 'This ends Bless. Cast anyway?', `should ask before ending Bless, asked "${asked}"`);
  await tapToken(p, 'Goblin Warrior');
  await p.getByTestId('attack-result').filter({ hasText: 'Spiritual Weapon' }).waitFor();
  check(/vs AC/.test(await p.getByTestId('roll-detail').first().innerText()), 'the weapon makes a spell attack');
  await table.getByTestId('token-Spiritual Weapon').waitFor();
  await table.getByTestId('spells-Ana').waitFor({ state: 'detached' });
  await p.getByTestId('attack-result').click();

  // Healing: "Ana regains N HP".
  await dm.getByTestId('token-Ana').click();
  await dm.getByLabel('HP amount').fill('8');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await p.getByTestId('card-Cure Wounds').click();
  await aim(p);
  await tapToken(p, 'Ana');
  await p.getByTestId('attack-result').filter({ hasText: /Ana regains \d+ HP/ }).waitFor();
  await p.getByTestId('attack-result').click();

  // Ten minutes later the weapon (it lasts a minute) is gone, and so is her concentration.
  await dm.getByTestId('scene-menu').click();
  await dm.getByTestId('time-pass-10').click();
  await table.getByTestId('token-Spiritual Weapon').waitFor({ state: 'detached' });
  await p.locator('.concentration-row').waitFor({ state: 'detached' });
}
