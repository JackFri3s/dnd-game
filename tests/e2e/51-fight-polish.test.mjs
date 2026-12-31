// The fight on small screens: aiming a big area on a 360x740 phone, ideas above the keyboard,
// the DM's windows beside the creatures and never over them, and the DM's map showing the fight.
import { addMonster, centre, check, dragNear, nextTurnUntil, startGame, toTurnOf, until, openMore } from './helpers.mjs';

export default async function (t) {
  const { dm, phones } = await startGame(t, {
    players: ['Ana', 'Ben'],
    characters: [{ cls: 'wizard', level: 5, hp: 60, abilities: { Intelligence: 16 }, spells: [['fireball', 'Fireball']] }, { hp: 60 }],
  });
  const [ana] = phones;
  await ana.setViewportSize({ width: 360, height: 740 });
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  for (let i = 0; i < 3; i++) {
    await addMonster(dm, 'goblin war', 'Goblin Warrior');
    await dragNear(dm, i ? `Goblin Warrior ${i + 1}` : 'Goblin Warrior', 'Ana', (i - 1) * unit, 2 * unit);
  }
  // The DM's map is zoomed far out when the fight begins: it shows the fight, once.
  const board = await dm.locator('.map-board').boundingBox();
  const scale = async () => (await dm.getByTestId('token-Ana').boundingBox()).width;
  await dm.mouse.move(board.x + board.width / 2, board.y + board.height / 2);
  for (let i = 0; i < 6; i++) await dm.mouse.wheel(0, 400);
  await until(async () => (await scale()) < unit * 0.7, 'zoomed out');
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  for (const p of phones) await p.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await until(async () => (await scale()) > 40, 'the fight is shown close enough to tap');
  // From then on it stays where the DM puts it, until the DM asks.
  await dm.mouse.move(board.x + board.width / 2, board.y + board.height / 2);
  for (let i = 0; i < 6; i++) await dm.mouse.wheel(0, 400);
  await until(async () => (await scale()) < 30, 'zoomed out again');
  await toTurnOf(dm, ana);
  check((await scale()) < 30, 'the next turns leave it alone');
  await dm.getByTestId('show-fight').click();
  await until(async () => (await scale()) > 40, 'back to the fight');

  // Fireball on the goblins with Ana in it: all of it shows, without scrolling.
  await openMore(ana);
  await ana.getByTestId('near-Goblin Warrior').click();
  await ana.getByTestId('do-Fireball').click();
  await ana.getByTestId('area-warning').waitFor();
  await ana.getByTestId('inside-Goblin Warrior').filter({ hasText: /Goblin Warriors\s*3/ }).waitFor();
  const sheet = async () => ana.locator('.game-controls').boundingBox();
  for (const id of ['inside-Ana', 'area-warning', 'cast']) {
    const [box, card] = [await ana.getByTestId(id).boundingBox(), await sheet()];
    check(box.y >= card.y && box.y + box.height <= Math.min(740, card.y + card.height) + 1, `${id} shows without scrolling`);
  }
  // (20 ft around the spot: four squares each way, clear of the sheet)
  await until(async () => {
    const [a, one] = [await centre(ana.getByTestId('token-Goblin Warrior')), (await ana.getByTestId('token-Ana').boundingBox()).width / 0.94];
    return a.y - 4.5 * one > 0 && a.y + 4.5 * one < (await sheet()).y && one * 8 < 360;
  }, 'the whole area is in view above the sheet');
  await ana.getByRole('button', { name: 'Cancel' }).click();

  // Something else: the ideas, the words and the button stand above where the keyboard comes.
  await openMore(ana);
  await ana.getByTestId('something-else').click();
  for (const el of [ana.locator('.idea-card .pill').last(), ana.getByLabel('What do you want to try?'), ana.getByTestId('idea-send')]) {
    const box = await el.boundingBox();
    check(box.y >= 0 && box.y + box.height <= 420, `in view above the keyboard: ${JSON.stringify(box)}`);
  }
  await ana.locator('.idea-card .pill').first().click();
  await ana.getByTestId('idea-send').click();

  // The DM's window for it, and the one to ask for a roll, are over neither Ana nor the goblin.
  const clear = async (id, names) => {
    const card = await dm.getByTestId(id).boundingBox();
    for (const name of names) {
      const at = await centre(dm.getByTestId(`token-${name}`));
      check(at.x < card.x || at.x > card.x + card.width || at.y < card.y || at.y > card.y + card.height, `${id} isn't over ${name}`);
    }
  };
  await dm.getByTestId('decide-card').waitFor();
  await clear('decide-card', ['Ana', 'Ben', 'Goblin Warrior']);
  // Opened further it still leaves them free.
  await dm.getByTestId('card-more').click();
  await dm.getByTestId('effect-prone').waitFor();
  await dm.waitForTimeout(700);
  await clear('decide-card', ['Ana', 'Ben', 'Goblin Warrior']);
  await dm.getByTestId('card-more').click();
  // Dragged under it, the map gets the window out of the way once it rests.
  const [card, me] = [await dm.getByTestId('decide-card').boundingBox(), await centre(dm.getByTestId('token-Ana'))];
  const from = { x: board.x + board.width / 2, y: board.y + board.height - 60 };
  await dm.mouse.move(from.x, from.y);
  await dm.mouse.down();
  await dm.mouse.move(from.x + (card.x + card.width / 2 - me.x), from.y + (card.y + card.height / 2 - me.y), { steps: 5 });
  await dm.mouse.up();
  await until(async () => {
    const [now, at] = [await dm.getByTestId('decide-card').boundingBox(), await centre(dm.getByTestId('token-Ana'))];
    return at.x < now.x || at.x > now.x + now.width || at.y < now.y || at.y > now.y + now.height;
  }, 'the window moves aside');
  await dm.getByTestId('decide-no').click();
  await dm.getByTestId('show-fight').click();
  await dm.getByTestId('ask-roll').click();
  await clear('ask-for-roll', ['Ana', 'Ben']);
  await dm.keyboard.press('Escape');

  // The goblins strike her together: her numbers stand beside or above each other.
  await dm.getByTestId('tab-combat').click();
  await nextTurnUntil(dm, async () => (await dm.getByTestId('group-turn').count()) > 0, "it should become the goblins' turn");
  await dm.getByTestId('group-attack').click();
  await until(async () => {
    const all = await ana.locator('.strike-number:not(.gone)').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom]));
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) check(a[2] <= b[0] + 3 || b[2] <= a[0] + 3 || a[3] <= b[1] + 6 || b[3] <= a[1] + 6, `numbers overlap: ${a} and ${b}`);
    return all.length > 1;
  }, 'several numbers at once');
}
