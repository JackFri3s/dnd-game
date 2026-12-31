// Resting and recovery: Second Wind on the play screen, a Hit Die spent on the sheet, a
// Short Rest brings a multiclass Warlock only the Pact Magic slots back, a
// player's Long Rest waits for the DM's yes, levelling up needs XP or the DM, the DM rolls a
// death save outside a fight, a Dragonborn's Breath Weapon counts its uses, and a potion
// can't be drunk on someone else's turn.
import { allActions, addMonster, aim, check, dragNear, makeCharacter, nextTurnUntil, startGame, tapToken, toTurnOf, until, openMore } from './helpers.mjs';

/** The hit points shown on a phone's play screen ("8/20 HP" gives 8). */
async function hpOf(p) {
  return Number((await p.getByTestId('my-hp').innerText()).match(/(\d+)\/\d+/)[1]);
}

async function damage(dm, name, amount) {
  await dm.getByTestId(`token-${name}`).click();
  await dm.getByLabel('HP amount').fill(String(amount));
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
}

export default async function (t) {
  const { dm, phones } = await startGame(t, { players: ['Ana', 'Ben'], start: false });
  const [ana, ben] = phones;
  await makeCharacter(ana, 'Ana', { level: 2, hp: 20, abilities: { Constitution: 14 } });
  await makeCharacter(ben, 'Ben', {
    cls: 'wizard',
    level: 2,
    species: 'dragonborn',
    hp: 30,
    items: [['potion of healing', 'Potion of Healing']],
    spells: [['mage armor', 'Mage Armor']],
    extra: async () => {
      await ben.locator('label', { hasText: 'Draconic Ancestor' }).locator('select').selectOption('draconic-ancestor-red');
      await ben.getByTestId('multiclass').getByRole('button', { name: /Another class/ }).click();
      await ben.getByTestId('multiclass').locator('select').first().selectOption('warlock');
    },
  });
  await dm.getByTestId('start-campaign').click();
  await dm.getByTestId('dm-game').waitFor();
  for (const p of phones) await p.getByTestId('player-game').waitFor();

  // Second Wind on the play screen: it heals and counts its uses (two at Fighter level 2).
  await damage(dm, 'Ana', 12);
  await ana.getByTestId('my-hp').filter({ hasText: '8/20' }).waitFor();
  await ana.getByTestId('card-second-wind').filter({ hasText: '2/2 left' }).click();
  await ana.getByTestId('attack-result').filter({ hasText: /Ana regains \d+ HP/ }).waitFor();
  await ana.getByTestId('card-second-wind').filter({ hasText: '1/2 left' }).waitFor();
  await until(async () => (await hpOf(ana)) >= 11, 'Second Wind heals 1d10 + 2');
  await ana.getByTestId('attack-result').click();

  // A Hit Die on the sheet heals its roll + CON modifier (at least 1).
  await damage(dm, 'Ana', 10);
  await until(async () => (await hpOf(ana)) <= 10, 'Ana is hurt again');
  const before = await hpOf(ana);
  await ana.getByTestId('open-character').click();
  await ana.getByTestId('hit-dice-left').filter({ hasText: '2' }).waitFor();
  await ana.getByTestId('spend-d10').click();
  await ana.getByTestId('hit-dice-left').filter({ hasText: '1' }).waitFor();
  await until(async () => Number(await ana.getByTestId('hp').locator('strong').innerText()) > before, 'the Hit Die heals');

  // Ben, a wizard and warlock, casts a spell: the Pact Magic slot goes first. He ticks off a
  // wizard's slot too; a Short Rest brings back the first, not the second.
  await ben.getByTestId('card-Mage Armor').click();
  await ben.getByTestId('use-action').click();
  await ben.getByTestId('open-character').click();
  await ben.getByRole('button', { name: 'Level 1 Pact Magic slot 1 (used)' }).waitFor();
  await ben.getByRole('button', { name: 'Level 1 slot 1', exact: true }).dispatchEvent('click');
  await ben.getByRole('button', { name: 'Level 1 slot 1 (used)' }).waitFor();
  await ben.getByTestId('short-rest').click();
  await ben.getByRole('button', { name: 'Level 1 Pact Magic slot 1', exact: true }).waitFor();
  check((await ben.getByRole('button', { name: 'Level 1 slot 1 (used)' }).count()) === 1, "the wizard's slot stays spent");

  // A Long Rest: both players ask, the DM gets one question and says yes for the whole party.
  await ana.getByTestId('long-rest').click();
  await ana.getByTestId('long-rest-asked').waitFor();
  await ben.getByTestId('long-rest').click();
  await ben.getByTestId('long-rest-asked').waitFor();
  await ben.getByRole('button', { name: 'Close', exact: true }).first().click();
  await dm.getByTestId('rest-ask').filter({ hasText: 'Ana and Ben would like a Long Rest' }).waitFor();
  check((await dm.getByTestId('rest-party').count()) === 1, 'one "whole party rests" button for two asks');
  await dm.getByTestId('rest-party').click();
  await dm.getByTestId('rest-ask').waitFor({ state: 'detached' });
  await ana.getByTestId('hit-dice-left').filter({ hasText: '2' }).waitFor();
  await ana.getByTestId('hp').locator('strong', { hasText: /^20$/ }).waitFor();
  await ana.getByTestId('long-rest').waitFor();

  // Levelling up in a game: not without XP, until the DM allows it.
  await ana.getByTestId('level-up-blocked').waitFor();
  check((await ana.getByTestId('level-up-button').count()) === 0, 'no level up without XP or the DM');
  await dm.getByTestId('tab-party').click();
  await dm.getByTestId('grant-level-Ana').click();
  await ana.getByTestId('level-up-button').waitFor();
  await ana.getByRole('button', { name: 'Close', exact: true }).first().click();

  // Down to 0 HP outside a fight: the DM rolls her death save.
  await damage(dm, 'Ana', 20);
  await ana.getByTestId('death-state').waitFor();
  await dm.getByTestId('dm-dying').filter({ hasText: '0 saved, 0 failed' }).waitFor();
  await dm.getByTestId('dm-death-save').click();
  await until(async () => (await dm.getByTestId('dm-dying').count()) === 0 || !/0 saved, 0 failed/.test(await dm.getByTestId('dm-dying').innerText()), 'the death save is counted');

  // Ben's Breath Weapon at a goblin: Proficiency Bonus (2) uses, one gone.
  await addMonster(dm, 'goblin warrior', 'Goblin Warrior');
  await dragNear(dm, 'Goblin Warrior', 'Ben', 40, 0);
  await ben.getByTestId('card-Breath Weapon').filter({ hasText: '2/2 left' }).click();
  await aim(ben);
  await tapToken(ben, 'Goblin Warrior');
  await ben.getByTestId('cast').click();
  await ben.getByTestId('attack-result').filter({ hasText: 'Goblin Warrior' }).waitFor();
  await ben.getByTestId('card-Breath Weapon').filter({ hasText: '1/2 left' }).waitFor();
  await ben.getByTestId('attack-result').click();

  // A fight: a potion is a Bonus Action, so not on someone else's turn.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await ben.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  // Wait until Ben's phone knows the fight has begun (a new turn clears old errors).
  await until(async () => !(await ben.getByTestId('combat-bar').innerText()).includes('Roll for initiative'), "Ben's phone should see the fight begin");
  await nextTurnUntil(dm, async () => (await ben.getByTestId('end-turn').count()) === 0, "it should be someone else's turn");
  await allActions(ben);
  await ben.getByTestId('card-Potion of Healing').click();
  await ben.getByTestId('drink').click();
  await ben.locator('.error', { hasText: 'on your own turn' }).waitFor();
  // On his turn: tap himself, then drink it.
  await toTurnOf(dm, ben);
  await openMore(ben);
  await ben.getByTestId('near-Ben').click();
  await ben.getByTestId('do-potion-Potion of Healing').click();
  await ben.getByTestId('attack-result').filter({ hasText: /drinks a Potion of Healing/ }).waitFor();
}
