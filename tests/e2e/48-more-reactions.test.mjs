// Reactions with one kind of card: an Opportunity Attack (a player's and the DM's) and
// Counterspell. The fight waits for the answer; the DM can go on with one tap.
import { addMonster, centre, drag, dragNear, nextTurnUntil, startGame, toTurnOf, until } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, {
    players: ['Ana', 'Ben'],
    characters: [
      { cls: 'fighter', hp: 60, abilities: { Strength: 16 }, items: [['longsword', 'Longsword']] },
      { cls: 'wizard', level: 5, hp: 60, abilities: { Intelligence: 16 }, spells: [['counterspell', 'Counterspell']] },
    ],
  });
  const [ana, ben] = phones;
  const square = async () => (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  let unit = await square();
  await addMonster(dm, 'mage', 'Mage');
  // (on Ana's far side from Ben: only she can reach it)
  await dragNear(dm, 'Mage', 'Ana', -unit, 0);
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  for (const p of phones) await p.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();

  // The DM's map glides to whose turn it is, and can start a moment after the panel says so: a spot
  // read for a drag is good only once the view has stayed put.
  const stillView = async () => {
    let last;
    let same = 0;
    await until(async () => {
      const now = await dm.locator('.map-board').getAttribute('data-camera');
      same = now === last ? same + 1 : 0;
      last = now;
      return same >= 6;
    }, "the DM's view should stay put", { every: 100, timeout: 30000 });
  };
  // How far below the other one stands, in squares (both read together: the view may move).
  const below = async (low, high) => ((await centre(dm.getByTestId(`token-${low}`))).y - (await centre(dm.getByTestId(`token-${high}`))).y) / unit;

  // (the DM's map shows the whole fight now, closer than before: a square measured on the way there is too small)
  await dm.getByTestId('show-fight').waitFor();
  await stillView();
  unit = await square();

  const mageTurn = async () => {
    await dm.getByTestId('tab-combat').click();
    await nextTurnUntil(dm, async () => (await dm.getByTestId('fight-now').innerText()) === 'Mage', "it should be the mage's turn");
    await stillView();
  };
  const mageMoves = async (dx, dy) => {
    const at = await centre(dm.getByTestId('token-Mage'));
    await drag(dm, at, { x: at.x + dx * unit, y: at.y + dy * unit }, 6);
  };

  // The mage walks away from Ana: she is asked, and strikes before it is gone.
  await mageTurn();
  await mageMoves(0, 3);
  await ana.getByTestId('react-ask').filter({ hasText: /Mage walks out of your reach/ }).waitFor();
  await dm.getByTestId('waiting-bar').filter({ hasText: 'Waiting for Ana' }).waitFor();
  await table.getByTestId('waiting-bar').filter({ hasText: 'Waiting for Ana' }).waitFor();
  // Meanwhile the turn can't move on.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('next-turn').click();
  await dm.locator('.error', { hasText: 'deciding on a Reaction' }).waitFor();
  await ana.getByTestId('react-yes').filter({ hasText: 'Strike with Longsword' }).click();
  await table.getByTestId('strike-line').filter({ hasText: /Ana (hits|misses) Mage with Longsword/ }).waitFor();
  await dm.getByTestId('waiting-bar').waitFor({ state: 'detached' });

  // It says it casts a spell: Ben may stop it, without knowing which one.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('casts-spell').click();
  await ben.getByTestId('react-ask').filter({ hasText: 'Mage is casting a spell' }).filter({ hasText: "You don't know yet which spell it is" }).waitFor();
  await ben.getByTestId('react-yes').click();
  await dm.locator('.hint', { hasText: /Stopped by Counterspell|Nobody stops it/ }).waitFor();

  // Ana walks away from the mage in turn: now the DM is asked. Said no: she simply goes.
  await toTurnOf(dm, ana);
  await stillView();
  const a = await centre(dm.getByTestId('token-Ana'));
  const m = await centre(dm.getByTestId('token-Mage'));
  await drag(dm, a, { x: m.x, y: m.y - unit }, 6);
  await until(async () => Math.abs((await below('Mage', 'Ana')) - 1) < 0.8, 'Ana stands next to the mage');
  await dm.getByTestId('go-on').waitFor({ state: 'detached' });
  // (nobody stands exactly in the middle of a square: from where she is drawn)
  await drag(dm, await centre(dm.getByTestId('token-Ana')), { x: m.x, y: m.y - 4 * unit }, 6);
  await dm.getByTestId('react-ask').filter({ hasText: "Ana walks out of Mage's reach" }).waitFor();
  await dm.getByTestId('react-no').click();
  await until(async () => Math.abs((await centre(table.getByTestId('token-Ana'))).y - (await centre(table.getByTestId('token-Mage'))).y) > 0, 'Ana has gone');

  // Next round: the mage leaves Ana again, she doesn't answer, and the DM goes on.
  await mageTurn();
  const a2 = await centre(dm.getByTestId('token-Ana'));
  const m2 = await centre(dm.getByTestId('token-Mage'));
  await drag(dm, m2, { x: a2.x, y: a2.y + unit }, 6);
  await until(async () => Math.abs((await below('Mage', 'Ana')) - 1) < 0.8, 'the mage stands next to Ana');
  await drag(dm, await centre(dm.getByTestId('token-Mage')), { x: a2.x, y: a2.y + 4 * unit }, 6);
  await ana.getByTestId('react-ask').waitFor();
  await dm.getByTestId('go-on').click();
  await ana.getByTestId('react-ask').waitFor({ state: 'detached' });
  // (the Main Screen hears it a moment after Ana's phone)
  await table.getByTestId('waiting-bar').waitFor({ state: 'detached' });
}
