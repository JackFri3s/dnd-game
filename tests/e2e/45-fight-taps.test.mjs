// Your turn on the phone: tap who, then what. An enemy shows attacks (what can't be used is
// greyed with the reason), a friend shows help, the ground shows walking and area spells;
// an attack is two taps and its result stands in the same card; End turn and what's used stay
// in view; the row of creatures does the same as a tap on the map.
import { addMonster, centre, check, dragNear, startGame, tapToken, toTurnOf, until, openMore } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, {
    players: ['Ana', 'Ben'],
    characters: [
      { cls: 'cleric', level: 5, hp: 40, abilities: { Wisdom: 16, Strength: 14 }, items: [['mace', 'Mace']], spells: [['sacred flame', 'Sacred Flame'], ['cure', 'Cure Wounds'], ['hold person', 'Hold Person'], ['bless', 'Bless']] },
      { hp: 30 },
    ],
  });
  const [ana] = phones;
  await addMonster(dm, 'ogre', 'Ogre');
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  await dragNear(dm, 'Ogre', 'Ana', 0, 3 * unit);
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await ana.getByTestId('roll-initiative').click();
  await phones[1].getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await toTurnOf(dm, ana);

  // Nothing picked yet: the creatures around her, as an alternative to the map.
  await openMore(ana);
  await ana.getByTestId('near-Ogre').waitFor();
  await ana.getByTestId('near-Ben').waitFor();

  // The ogre, three squares away: a spell first, the mace greyed with the reason.
  await tapToken(ana, 'Ogre');
  await ana.getByTestId('pick-title').filter({ hasText: 'Ogre' }).waitFor();
  await ana.locator('[data-testid="token-Ogre"].chosen').waitFor();
  check((await ana.getByTestId('move-list').locator('.move-card').first().getAttribute('data-testid')) === 'do-Sacred Flame', 'the best thing that works comes first');
  if (!(await ana.getByTestId('do-weapon-Mace').count())) await ana.getByTestId('more-moves').click();
  await ana.getByTestId('do-weapon-Mace').filter({ hasText: 'Too far: get within 5 ft first' }).waitFor();
  check(await ana.getByTestId('do-weapon-Mace').isDisabled(), 'what cannot reach is greyed');
  await ana.getByTestId('do-Hold Person').filter({ hasText: 'Only works on Humanoids' }).waitFor();

  // Walking closer is one tap, and the feet left count down.
  await ana.getByTestId('feet-left').filter({ hasText: '30 ft left' }).waitFor();
  await ana.getByTestId('walk-here').click();
  await ana.getByTestId('feet-left').filter({ hasText: /^(20|15|10) ft left/ }).waitFor();

  // Two taps for an attack; the result stands in the same card, End turn still in view.
  await ana.getByTestId('pick-title').filter({ hasText: 'Ogre' }).waitFor();
  await ana.getByTestId('do-weapon-Mace').click();
  await ana.getByTestId('fight-sheet').getByTestId('attack-result').filter({ hasText: /vs AC/ }).waitFor();
  check(await ana.getByTestId('end-turn').isVisible(), 'End turn stays in view');
  await ana.locator('.use-sign', { hasText: 'Action' }).filter({ hasText: 'used' }).waitFor();
  await ana.getByTestId('do-weapon-Mace').filter({ hasText: 'Your attacks are used' }).waitFor();

  // A friend: ways to help; the Action is gone, so they say so.
  await ana.getByTestId('fight-sheet').getByTestId('attack-result').click();
  await ana.getByTestId('pick-back').click();
  await openMore(ana);
  await ana.getByTestId('near-Ben').click();
  await ana.getByTestId('pick-title').filter({ hasText: 'Ben' }).waitFor();
  await ana.getByTestId('do-Bless').filter({ hasText: 'Your Action is used' }).waitFor();
  check((await ana.getByTestId('do-weapon-Mace').count()) === 0, 'no attacks on a friend');

  // Empty ground: walk there.
  const me = () => centre(ana.getByTestId('token-Ana'));
  await ana.waitForTimeout(500); // (the map glides so both show)
  const cell = (await ana.getByTestId('token-Ana').boundingBox()).width;
  const at = await me();
  await ana.mouse.click(at.x - cell, at.y);
  await ana.getByTestId('pick-title').filter({ hasText: 'This spot' }).waitFor();
  await ana.getByTestId('chosen-spot').waitFor({ state: 'attached' });
  await ana.getByTestId('walk-here').filter({ hasText: 'Walk here' }).waitFor();

  // Everything a finger touches is at least 40 px.
  await ana.waitForTimeout(500);
  await tapToken(ana, 'Ogre');
  await until(async () => (await ana.getByTestId('move-list').locator('.move-card').count()) > 2, 'the cards for the ogre');
  const small = await ana.evaluate(() => [...document.querySelectorAll('.fight-sheet button')].filter((b) => b.getBoundingClientRect().height < 39.5).map((b) => b.textContent));
  check(!small.length, `too small to tap: ${small.join(', ')}`);

  // The next turn starts afresh.
  await ana.getByTestId('end-turn').click();
  await ana.getByTestId('pick-title').waitFor({ state: 'detached' });
}
