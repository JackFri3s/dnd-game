// Multiclassing: a fighter takes a level of wizard when levelling up.
import { check, makeCharacter, startGame } from './helpers.mjs';

export default async function (t) {
  const { phones } = await startGame(t, { players: ['Ana'], start: false });
  const [p] = phones;
  await makeCharacter(p, 'Ana', { level: 2, species: 'dwarf', hp: 20, abilities: { Strength: 15, Intelligence: 14, Wisdom: 10 } });
  await p.getByRole('button', { name: 'Open', exact: true }).click();

  await p.getByTestId('level-up-button').click();
  // Monk needs Dexterity and Wisdom 13: not offered.
  check(await p.locator('[data-testid="level-class"] option[value="monk"]').isDisabled(), 'monk needs 13s');
  await p.getByTestId('level-class').selectOption('wizard');
  // Wizard level 1: three cantrips and four spells.
  const cantrips = p.locator('fieldset', { hasText: 'New cantrips' }).locator('.pill');
  for (let i = 0; i < 3; i++) await cantrips.nth(i).click();
  // The wizard's spellbook (six spells), then four of them prepared.
  const book = p.getByTestId('spellbook').locator('.pill');
  for (let i = 0; i < 6; i++) await book.nth(i).click();
  // The fighter's Weapon Mastery (three kinds of weapons).
  const mastery = p.getByTestId('weapon-mastery').locator('.pill');
  for (let i = 0; i < 3; i++) await mastery.nth(i).click();
  const spells = p.locator('fieldset', { hasText: 'New prepared spells' }).locator('.pill');
  for (let i = 0; i < 4; i++) await spells.nth(i).click();
  // The fighter's Fighting Style, if it wasn't chosen yet.
  const style = p.locator('fieldset', { hasText: 'Other choices' }).getByRole('button', { name: /^Archery/ });
  if (await style.count()) await style.first().click();
  await p.getByTestId('confirm-level-up').click();
  await p.getByText('Fighter 2 / Wizard 1').first().waitFor();
  await p.getByText('2d10 + 1d6').waitFor();
}
