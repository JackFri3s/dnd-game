// Weapon Mastery: a fighter masters the warhammer (Push) and the mace (Sap). A hit with the
// warhammer pushes the mimic away; in a fight a hit with the mace saps it, so its next
// attack roll has disadvantage.
import { addMonster, aim, allActions, check, dragNear, makeCharacter, nextTurnUntil, startGame, tapToken, toTurnOf } from './helpers.mjs';

/** Attacks the mimic with a weapon card and returns the result's text (closing it). */
async function attack(p, card) {
  await p.getByTestId(`card-${card}`).click();
  await aim(p);
  // The mastery can be switched off for one attack; it's on by default.
  check(await p.getByTestId('use-mastery').isChecked(), 'weapon mastery is used by default');
  await tapToken(p, 'Mimic');
  const result = p.getByTestId('attack-result');
  await result.waitFor();
  const text = await result.innerText();
  await result.click();
  await result.waitFor({ state: 'detached' });
  return text;
}

export default async function (t) {
  const { dm, phones } = await startGame(t, { players: ['Ana'], start: false });
  const [ana] = phones;
  await makeCharacter(ana, 'Ana', {
    hp: 60,
    abilities: { Strength: 18 },
    items: [['warhammer', 'Warhammer'], ['mace', 'Mace']],
    extra: async () => {
      // Weapon Mastery is one of the rule choices (a level 1 fighter has three).
      const mastery = ana.getByTestId('weapon-mastery');
      await mastery.getByRole('button', { name: /^Warhammer/ }).click();
      await mastery.getByRole('button', { name: /^Mace/ }).click();
      await mastery.locator('legend', { hasText: '(2/3)' }).waitFor();
    },
  });
  await dm.getByTestId('start-campaign').click();
  await dm.getByTestId('dm-game').waitFor();
  await ana.getByTestId('player-game').waitFor();

  // The cards show the mastery.
  await ana.getByTestId('card-Warhammer').filter({ hasText: 'Push' }).waitFor();
  await ana.getByTestId('card-Mace').filter({ hasText: 'Sap' }).waitFor();

  // A mimic right next to Ana.
  await addMonster(dm, 'mimic', 'Mimic');
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  await dragNear(dm, 'Mimic', 'Ana', unit, 0);

  // Outside a fight there's no limit on attacks: hit until the warhammer pushes it.
  let pushed = false;
  for (let i = 0; i < 25 && !pushed; i++) {
    const text = await attack(ana, 'Warhammer');
    if (/hit/.test(text) && !/miss/.test(text)) {
      check(/Push: Mimic is pushed 10 ft away|Push: something is in the way/.test(text), `a hit should push: ${text}`);
      pushed = true;
    }
  }
  check(pushed, 'the warhammer should hit within 25 tries');
  await dragNear(dm, 'Mimic', 'Ana', unit, 0);

  // A fight: on Ana's turns she attacks with the mace until it hits and saps the mimic.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await ana.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  let sapped = false;
  for (let round = 0; round < 12 && !sapped; round++) {
    await toTurnOf(dm, ana);
    await allActions(ana);
    const text = await attack(ana, 'Mace');
    sapped = /Sap: Mimic has disadvantage/.test(text);
    await ana.getByTestId('end-turn').click();
    await ana.getByTestId('end-turn').waitFor({ state: 'detached' });
  }
  check(sapped, 'the mace should hit and sap within 12 rounds');

  // The mimic's turn: its attack on Ana has disadvantage.
  await nextTurnUntil(dm, async () => (await dm.getByTestId('monster-helper').count()) > 0, "it should become the mimic's turn", 3);
  await dm.getByTestId('helper-do').click();
  await dm.getByTestId('attack-result').filter({ hasText: 'sapped' }).waitFor();
}
