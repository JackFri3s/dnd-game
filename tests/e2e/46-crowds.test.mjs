// Crowds and areas on the phone: a tap where several creatures stand close asks which one.
import { addMonster, centre, check, dragNear, startGame, toTurnOf } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, {
    players: ['Ana', 'Ben'],
    characters: [
      { cls: 'wizard', level: 5, hp: 40, abilities: { Intelligence: 16 }, spells: [['fire bolt', 'Fire Bolt'], ['fireball', 'Fireball']] },
      { hp: 60 },
    ],
  });
  const [ana] = phones;
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  for (const [i, name] of ['Bandit', 'Commoner', 'Guard', 'Cultist'].entries()) {
    await addMonster(dm, name.toLowerCase(), name);
    await dragNear(dm, name, 'Ana', (i % 2) * unit, (4 + Math.floor(i / 2)) * unit);
  }
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  for (const p of phones) await p.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await toTurnOf(dm, ana);

  // Zoomed out, a fingertip covers several of them: the phone asks.
  const map = await ana.locator('.map-board').boundingBox();
  await ana.mouse.move(map.x + 150, map.y + 250);
  await ana.mouse.wheel(0, 700);
  await ana.waitForTimeout(700);
  const bandit = await centre(ana.getByTestId('token-Bandit'));
  await ana.mouse.click(bandit.x, bandit.y);
  await ana.getByTestId('which-one').waitFor();
  await ana.getByTestId('which-Commoner').waitFor();
  check((await ana.locator('.token.chosen').count()) >= 2, 'all that the tap could mean glow');
  await ana.getByTestId('which-Guard').click();
  await ana.getByTestId('pick-title').filter({ hasText: 'Guard' }).waitFor();
  await ana.getByTestId('do-Fire Bolt').waitFor();
}
