// Something that isn't on any list: a player says what they try, the DM picks a check and a
// number (never sent to the players), and everyone sees how it went. The DM can also ask for
// a roll with nothing typed, outside a fight too, or roll in secret.
import { addMonster, check, dragNear, startGame, toTurnOf, openMore } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana', 'Ben'], characters: [{ hp: 40 }, { hp: 40 }] });
  const [ana, ben] = phones;

  // Outside a fight: the DM asks both for Perception, without a number.
  await dm.getByTestId('ask-roll').click();
  await dm.getByTestId('who-all').click();
  await dm.getByTestId('check-perception').click();
  await dm.getByTestId('card-more').click();
  await dm.getByLabel('What they read').fill('Something moves in the dark');
  await dm.getByTestId('ask-send').click();
  await ana.getByTestId('roll-ask').filter({ hasText: 'Something moves in the dark' }).filter({ hasText: 'Together with Ben' }).waitFor();
  await ana.getByTestId('roll-ask-roll').click();
  await ana.getByTestId('roll-ask').waitFor({ state: 'detached' });
  check((await table.getByTestId('attempt-result').count()) === 0, 'nothing shows until Ben has rolled');
  // The DM can roll for someone who doesn't answer.
  // (once the DM's screen has Ana's roll too)
  await dm.getByTestId('attempt-wait').filter({ hasText: /Ana\s*\d+/ }).getByRole('button', { name: 'Roll for them' }).click();
  for (const p of [table, dm, ana, ben]) await p.getByTestId('attempt-result').filter({ hasText: /Ana\s*\d+/ }).filter({ hasText: /Ben\s*\d+/ }).waitFor();

  // In secret: only the DM knows.
  await dm.getByTestId('ask-roll').click();
  await dm.getByTestId('who-Ana').click();
  await dm.getByTestId('check-insight').click();
  await dm.getByTestId('ask-secret').click();
  await dm.getByTestId('secret-rolls').filter({ hasText: /Ana\s*\d+/ }).waitFor();
  check((await ana.getByTestId('roll-ask').count()) === 0, 'Ana is asked nothing');
  await dm.keyboard.press('Escape');

  // In a fight: an idea about the goblin.
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  await addMonster(dm, 'goblin boss', 'Goblin Boss');
  await dragNear(dm, 'Goblin Boss', 'Ana', 0, unit);
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  for (const p of phones) await p.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await toTurnOf(dm, ana);
  await openMore(ana);
  await ana.getByTestId('near-Goblin Boss').click();
  await openMore(ana);
  await ana.getByTestId('something-else').click();
  await ana.getByLabel('What do you want to try?').fill('I kick the table over at him');
  await ana.getByTestId('idea-send').click();
  await ana.getByTestId('idea-waiting').waitFor();
  const card = dm.getByTestId('decide-card');
  await card.filter({ hasText: 'I kick the table over at him' }).waitFor();
  await card.getByTestId('check-athletics').click();
  await card.getByTestId('hard-10').click();
  await card.getByTestId('card-more').click();
  await card.getByTestId('effect-prone').click();
  await card.getByTestId('decide-roll').click();
  const ask = ana.getByTestId('roll-ask');
  await ask.filter({ hasText: 'The DM says: try it!' }).filter({ hasText: 'Athletics' }).waitFor();
  check(!/You need/.test(await ask.innerText()), 'the number to beat is not shown');
  await ana.locator('.use-sign', { hasText: 'Action' }).filter({ hasText: 'used' }).waitFor();
  await ana.getByTestId('roll-ask-roll').click();
  const result = table.getByTestId('attempt-result');
  await result.filter({ hasText: /It works!|It fails/ }).filter({ hasText: 'I kick the table over at him' }).waitFor();
  if (/It works/.test(await result.innerText())) await result.filter({ hasText: 'Goblin Boss is Prone' }).waitFor();

  // Another one: the DM simply says no.
  await openMore(ana);
  await ana.getByTestId('something-else').click();
  await ana.getByLabel('What do you want to try?').fill('I fly away');
  await ana.getByTestId('idea-send').click();
  await dm.getByTestId('decide-no').click();
  await ana.getByTestId('attempt-result').filter({ hasText: 'The DM says no' }).waitFor();
}
