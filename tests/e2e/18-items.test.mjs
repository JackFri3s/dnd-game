// Magic items: attuning a Ring of Protection raises AC, a +1 sword hits harder, a potion
// heals (and says so when there's nothing to heal), a spell scroll is read and used up, a
// scroll typed in by name ("Scroll of Fire Bolt") can be read too; and the DM's house rules.
import { aim, check, makeCharacter, startGame, tapToken } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, { players: ['Ana'], start: false });
  const [p] = phones;
  await makeCharacter(p, 'Ana', {
    hp: 40,
    abilities: { Strength: 16 },
    items: [['longsword', 'Longsword'], ['potion of healing', 'Potion of Healing'], ['ring of prot', 'Ring of Protection'], ['scroll, level 1', 'Spell Scroll, Level 1']],
    extra: async () => {
      await p.getByLabel('Potion of Healing quantity').fill('2');
      await p.getByLabel('Add item').fill('Scroll of Fire Bolt');
      await p.locator('.inline-form', { has: p.getByLabel('Add item') }).getByRole('button', { name: 'Add', exact: true }).click();
    },
  });

  // The sheet: attune to the ring (+1 AC), make the sword +1, put Cure Wounds on the scroll.
  await p.getByRole('button', { name: 'Open', exact: true }).click();
  const ac = Number(await p.getByTestId('ac').innerText());
  await p.getByTestId('item-Ring of Protection').getByRole('button', { name: 'Attune' }).click();
  await p.getByTestId('ac').filter({ hasText: String(ac + 1) }).waitFor();
  await p.getByLabel('Magic bonus of Longsword').selectOption('1');
  await p.getByTestId('item-Longsword').filter({ hasText: 'Longsword +1' }).waitFor();
  await p.getByLabel('Spell on Spell Scroll, Level 1').selectOption({ label: 'Cure Wounds' });
  await p.getByTestId('item-Spell Scroll, Level 1').filter({ hasText: ': Cure Wounds' }).waitFor();
  await p.getByTestId('carrying').waitFor();
  await p.getByRole('button', { name: 'Close', exact: true }).first().click();
  await dm.getByTestId('start-campaign').click();
  await p.getByTestId('player-game').waitFor();

  // +1 longsword: STR +3, proficiency +2, magic +1.
  await p.getByTestId('card-Longsword').filter({ hasText: '+6' }).waitFor();

  // The typed-in scroll is a real spell scroll now.
  await p.getByTestId('card-scroll-Fire Bolt').waitFor();

  // A potion at full health heals nothing, and says so.
  await p.getByTestId('card-Potion of Healing').click();
  await p.getByTestId('drink').click();
  await p.getByTestId('attack-result').filter({ hasText: 'already at full HP' }).waitFor();

  // Hurt, then drink the other potion.
  await dm.getByTestId('token-Ana').click();
  await dm.getByLabel('HP amount').fill('30');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await p.getByTestId('card-Potion of Healing').click();
  await p.getByTestId('drink').click();
  await p.getByTestId('attack-result').filter({ hasText: /Ana regains \d+ HP/ }).waitFor();
  check(!(await p.getByTestId('card-Potion of Healing').count()), 'the potion is used up');

  // Read the scroll of Cure Wounds on herself: it's gone afterwards.
  await p.getByTestId('card-scroll-Cure Wounds').click();
  await aim(p);
  await tapToken(p, 'Ana');
  await p.getByTestId('card-scroll-Cure Wounds').waitFor({ state: 'detached' });

  // House rules: the DM switches crits to "max" and flanking on.
  await dm.getByTestId('dm-menu').click();
  await dm.getByTestId('tab-campaign').click();
  await dm.getByTestId('tab-house-rules').click();
  await dm.getByTestId('crits-max').click();
  await dm.getByTestId('crits-max').and(dm.locator('.on')).waitFor();
  await dm.getByTestId('flanking-toggle').click();
  await dm.waitForFunction(() => document.querySelector('[data-testid="flanking-toggle"]')?.checked === true);
}
