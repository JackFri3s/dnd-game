// The player's phone: results show the dice and the total (a death save too); Spirit Guardians
// goes around the caster without a tap and spares the caster's side; a spell with no slot
// left says so before aiming; Cleave says it only works in a fight; one off-hand card per
// weapon; a card picked low in the actions card scrolls its use button into view; Settings
// goes back to the game.
import { addMonster, check, dragNear, makeCharacter, startGame, tapToken, until } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, { players: ['Ana', 'Ben', 'Cy'], start: false });
  const [ana, ben, cy] = phones;
  await makeCharacter(ana, 'Ana', { cls: 'cleric', level: 5, hp: 30, abilities: { Wisdom: 16 }, spells: [['spirit guardians', 'Spirit Guardians'], ['guiding bolt', 'Guiding Bolt']] });
  await makeCharacter(ben, 'Ben', {
    hp: 20,
    abilities: { Strength: 16 },
    items: [['greataxe', 'Greataxe']],
    extra: async () => {
      const mastery = ben.getByTestId('weapon-mastery');
      await mastery.getByRole('button', { name: /^Greataxe/ }).click();
      // A partly made choice says how many are left.
      await ben.getByTestId('mastery-left').filter({ hasText: '2' }).waitFor();
    },
  });
  await makeCharacter(cy, 'Cy', { cls: 'rogue', hp: 10, abilities: { Dexterity: 16 }, items: [['scimitar', 'Scimitar'], ['shortsword', 'Shortsword']] });
  await dm.getByTestId('start-campaign').click();
  await dm.getByTestId('dm-game').waitFor();
  for (const p of phones) await p.getByTestId('player-game').waitFor();

  // One off-hand card for each light weapon.
  await cy.getByTestId('card-Scimitar (off-hand)').waitFor();
  const offhand = await cy.locator('[data-testid*="(off-hand"]').count();
  check(offhand === 2, `one off-hand card per weapon, got ${offhand}`);

  // Outside a fight Cleave does nothing: no ticked box, a plain note instead.
  await addMonster(dm, 'goblin war', 'Goblin Warrior');
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  // (Ben may stand on Ana's right: the goblin goes just below her, Ben to her left)
  await dragNear(dm, 'Ben', 'Ana', -unit, 0);
  await dragNear(dm, 'Goblin Warrior', 'Ana', 0, unit);
  await ben.getByTestId('card-Greataxe').click();
  await ben.getByTestId('use-action').click();
  await ben.getByTestId('mastery-fight-only').filter({ hasText: 'Cleave (only in a fight)' }).waitFor();
  check((await ben.getByTestId('use-mastery').count()) === 0, 'no Weapon Mastery box for Cleave outside a fight');
  // The result shows the d20 and the numbers.
  await tapToken(ben, 'Goblin Warrior');
  const hit = ben.getByTestId('attack-result');
  await hit.waitFor();
  check(/d20 \d+/.test(await hit.innerText()), `the attack shows its d20: ${await hit.innerText()}`);
  await hit.click();

  // Spirit Guardians: around Ana at once, no tap; Ben is spared, no warning about him.
  await ana.getByTestId('card-Spirit Guardians').click();
  await ana.getByTestId('use-action').click();
  await ana.getByTestId('area-inside').waitFor();
  check(await ana.getByTestId('cast').isEnabled(), 'it can be cast without tapping the map');
  await ana.getByTestId('inside-Goblin Warrior').waitFor();
  await ana.getByTestId('area-spared').filter({ hasText: 'Ben' }).waitFor();
  check(!/your own side too/.test(await ana.getByTestId('aim-bar').innerText()), 'no warning about allies it spares');
  await ana.getByRole('button', { name: 'Cancel' }).click();

  // A card picked low down in the short actions card: the card scrolls back up so what it
  // does, and the button to use it, are in view (no help from the test scrolling to it).
  const card = ana.locator('.game-controls');
  await card.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await ana.getByTestId('card-Guiding Bolt').dispatchEvent('click');
  await until(async () => {
    const use = await ana.getByTestId('use-action').boundingBox();
    const box = await card.boundingBox();
    const handle = await ana.getByTestId('sheet-toggle').boundingBox();
    return use && use.y >= handle.y + handle.height - 1 && use.y + use.height <= box.y + box.height + 1;
  }, 'the use button should be inside the visible actions card');

  // No slot left: Guiding Bolt says so before aiming.
  await ana.getByTestId('open-character').click();
  const slots = ana.locator('button.diamond.spell-slot');
  const total = await slots.count();
  for (let i = 0; i < total; i++) {
    await ana.locator('button.diamond.spell-slot:not(.on)').first().dispatchEvent('click');
    await until(async () => (await ana.locator('button.diamond.spell-slot.on').count()) === i + 1, 'the slot is marked used');
  }
  await ana.locator('button.diamond.spell-slot:not(.on)').first().waitFor({ state: 'detached' });
  await ana.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await ana.getByTestId('card-Guiding Bolt').click();
  await ana.getByTestId('no-slot').waitFor();
  await ana.getByTestId('use-action').click();
  await ana.getByTestId('action-bar').locator('.error', { hasText: 'No level 1 spell slot left' }).waitFor();
  check((await ana.locator('.map-board.aiming').count()) === 0, 'no aiming without a slot');

  // A death save shows the d20 and the total on the player's phone.
  await dm.getByTestId('token-Cy').click();
  await dm.getByLabel('HP amount').fill('10');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await cy.getByTestId('death-save').click();
  await cy.getByTestId('attack-result').getByTestId('roll-dice').filter({ hasText: /d20 \d+/ }).waitFor();

  // Settings from the game go back to the game.
  await ben.getByRole('button', { name: 'Menu' }).click();
  await ben.getByTestId('open-settings').click();
  await ben.getByTestId('settings-back').filter({ hasText: 'Back to the game' }).click();
  await ben.getByTestId('player-game').waitFor();
}
