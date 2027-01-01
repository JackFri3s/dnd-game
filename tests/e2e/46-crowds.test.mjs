// Crowds and areas on the phone: a tap where several creatures stand close asks which one.
import { addMonster, centre, check, drag, dragNear, startGame, toTurnOf, until, openMore } from './helpers.mjs';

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
  // (the crowd lies half under the sheet at the bottom: push the map up until all of it shows.
  // By the left edge, on bare ground: pushed by one of the crowd, the map stays and asks which.)
  await drag(ana, { x: map.x + 40, y: map.y + 320 }, { x: map.x + 40, y: map.y + 210 });
  await ana.waitForTimeout(500);
  // (measured again until nothing lies over the spot: the sheet may still be moving)
  const tap = await until(async () => {
    const [bandit, cultist] = [await centre(ana.getByTestId('token-Bandit')), await centre(ana.getByTestId('token-Cultist'))];
    const at = { x: (bandit.x + cultist.x) / 2, y: (bandit.y + cultist.y) / 2 };
    return (await ana.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.map-board'), at)) && at;
  }, 'the crowd is clear of the sheet', { timeout: 30000 });
  await ana.mouse.click(tap.x, tap.y);
  await ana
    .getByTestId('which-one')
    .waitFor()
    .catch(async (e) => {
      const sheet = await ana.locator('.game-controls').evaluate((el) => `${el.className}, ${el.offsetHeight}px high`);
      throw new Error(`${e.message}\nthe sheet: ${sheet}; tapped ${Math.round(tap.x)},${Math.round(tap.y)}`);
    });
  await ana.getByTestId('which-Commoner').waitFor();
  check((await ana.locator('.token.chosen').count()) >= 2, 'all that the tap could mean glow');
  await ana.getByTestId('which-Guard').click();
  await ana.getByTestId('pick-title').filter({ hasText: 'Guard' }).waitFor();
  await ana.getByTestId('do-Fire Bolt').waitFor();

  // Fireball, from a tap on the ground between them: it goes there at once, and Ben is in it too.
  await ana.getByTestId('pick-back').click();
  await openMore(ana);
  await ana.getByTestId('near-Ben').click();
  await ana.getByTestId('pick-back').click();
  const at = await centre(ana.getByTestId('token-Ana'));
  const square = (await ana.getByTestId('token-Ana').boundingBox()).width / 0.94;
  await ana.mouse.click(at.x + square * 2, at.y + square);
  await ana.getByTestId('pick-title').filter({ hasText: 'This spot' }).waitFor();
  await ana.getByTestId('do-Fireball').click();
  await ana.getByTestId('area-warning').filter({ hasText: 'Your own side is in it too' }).waitFor();
  check((await ana.getByTestId('inside-Ana').innerText()).includes('your side'), 'she would hit herself');

  // Dragged a little: it goes along with the finger, and the list follows.
  const spot = async () => ana.getByTestId('area-preview').getAttribute('data-target');
  const before = await spot();
  // (the map moves to show the whole area: where to press is measured once it rests)
  await ana.waitForTimeout(500);
  const now = await centre(ana.getByTestId('token-Ana'));
  const wide = (await ana.getByTestId('token-Ana').boundingBox()).width / 0.94;
  const hold = { x: now.x + wide * 2, y: now.y + wide };
  await ana.mouse.move(hold.x, hold.y);
  await ana.mouse.down();
  await ana.mouse.move(hold.x + wide, hold.y, { steps: 4 });
  await ana.mouse.up();
  await until(async () => (await spot()) !== before, 'the area goes along with the finger');

  // "Move it for me": nobody of her side in it any more, still someone to hit.
  await ana.getByTestId('move-area').click();
  await ana.getByTestId('area-warning').waitFor({ state: 'detached' });
  check((await ana.locator('[data-testid^="inside-"]').count()) > 0, 'enemies are still in it');
  await ana.getByTestId('cast').click();
  await ana.getByTestId('attack-result').waitFor();
}
