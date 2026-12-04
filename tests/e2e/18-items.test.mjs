// Magic items: attuning a Ring of Protection raises AC, a +1 sword hits harder, a potion
// heals, a spell scroll is read and used up; and the DM's house rules.
import { centre, check, startGame } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, { players: ['Ana'], start: false });
  const [p] = phones;
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill('Ana');
  await p.getByLabel('Class', { exact: true }).selectOption('fighter');
  await p.getByLabel('Level', { exact: true }).fill('1');
  await p.getByLabel('Species', { exact: true }).selectOption('human');
  await p.getByLabel('Strength', { exact: true }).fill('16');
  await p.getByLabel('Max HP').fill('40');
  for (const [query, name] of [['longsword', 'Longsword'], ['potion of healing', 'Potion of Healing'], ['ring of prot', 'Ring of Protection'], ['scroll, level 1', 'Spell Scroll, Level 1']]) {
    await p.getByLabel('Add item').fill(query);
    await p.getByRole('button', { name: `+ ${name}`, exact: true }).click();
  }
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();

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
  await p.getByText('← Close').first().click();
  await dm.getByTestId('start-campaign').click();
  await p.getByTestId('player-game').waitFor();

  // +1 longsword: STR +3, proficiency +2, magic +1.
  await p.getByTestId('card-Longsword').filter({ hasText: '+6' }).waitFor();

  // Hurt, then drink the potion.
  await dm.getByTestId('token-Ana').click();
  await dm.getByLabel('HP amount').fill('30');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await p.getByTestId('card-Potion of Healing').click();
  await p.getByTestId('drink').click();
  await p.getByTestId('attack-result').filter({ hasText: /drinks a Potion of Healing/ }).waitFor();
  check(!(await p.getByTestId('card-Potion of Healing').count()), 'the potion is used up');

  // Read the scroll of Cure Wounds on herself: it's gone afterwards.
  await p.getByTestId('card-scroll-Cure Wounds').click();
  await p.getByTestId('use-action').click();
  await p.waitForTimeout(300);
  const a = await centre(p.getByTestId('token-Ana'));
  await p.mouse.click(a.x, a.y);
  await p.getByTestId('card-scroll-Cure Wounds').waitFor({ state: 'detached' });

  // House rules: the DM switches crits to "max" and flanking on.
  await dm.getByTestId('tab-campaign').click();
  await dm.getByTestId('tab-house-rules').click();
  await dm.getByTestId('crits-max').click();
  await dm.getByTestId('crits-max').and(dm.locator('.on')).waitFor();
  await dm.getByTestId('flanking-toggle').click();
  await dm.waitForFunction(() => document.querySelector('[data-testid="flanking-toggle"]')?.checked === true);
}
