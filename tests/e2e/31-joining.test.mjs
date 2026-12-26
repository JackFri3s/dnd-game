// Joining: a late joiner without a character has no token (no initiative, no travel);
// a player back on another phone gets their character's token, not a second one; a wrong
// code says there's no such game; next session's link wins over the game a device was in;
// after a longer time away a device asks before it goes back into its game.
import { awayFor, check, device, joinAsPlayer, mainScreen, phone, quietFor, startGame } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones, code } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;
  await table.getByTestId('token-Ana').waitFor();

  // A late joiner with no character yet: no token, and not offered for a fight.
  const cid = await device(t, phone());
  await joinAsPlayer(t, cid, code, 'Cid');
  await cid.getByTestId('player-game').waitFor();
  await quietFor(dm);
  check((await table.getByTestId('token-Cid').count()) === 0, 'no token on the Main Screen for a player without a character');
  check((await dm.getByTestId('token-Cid').count()) === 0, 'no token on the DM map for a player without a character');
  await dm.getByTestId('tab-combat').click();
  const fighters = await dm.getByTestId('combat-panel').locator('.pill-grid').first().innerText();
  check(fighters.includes('Ana') && !fighters.includes('Cid'), `who can fight: ${fighters}`);

  // Ana leaves: her character's token is put away (out of sight), not left in the party.
  await ana.getByRole('button', { name: 'Menu' }).click();
  await ana.getByRole('button', { name: 'Leave game' }).click();
  await table.getByTestId('token-Ana').waitFor({ state: 'detached' });

  // ...and comes back on another phone: no second token; the DM hands her the character
  // and she gets its token back.
  const ana2 = await device(t, phone());
  await joinAsPlayer(t, ana2, code, 'Ana');
  await ana2.getByTestId('player-game').waitFor();
  await quietFor(dm);
  check((await table.getByTestId('token-Ana').count()) === 0, 'no new token for Ana before she has her character');
  check((await dm.getByTestId('token-Ana').count()) === 1, 'only the parked token on the DM map');
  await dm.getByTestId('tab-party').click();
  await dm.getByRole('button', { name: /^Characters/ }).click();
  await dm.getByLabel('Who plays Ana').selectOption({ label: 'Ana' });
  await table.getByTestId('token-Ana').waitFor();
  await ana2.getByTestId('token-Ana').waitFor();
  await quietFor(dm, 300);
  check((await dm.getByTestId('token-Ana').count()) === 1, 'still one Ana token');
  check((await table.getByTestId('token-Ana').count()) === 1, 'one Ana token on the Main Screen');
  // The DM sees who plays it (a seat only when the Main Screen lies flat).
  await dm.getByTestId('token-Ana').click();
  const owner = await dm.getByTestId('selected-owner').innerText();
  check(/played by Ana/.test(owner), `selected token says who plays it: ${owner}`);

  // A wrong code: the page says there's no such game, also after pressing Join.
  const lost = await device(t, phone());
  await lost.goto(t.base + '/join?code=QZQZ');
  await lost.getByTestId('join-error').filter({ hasText: "There's no game with that code" }).waitFor();
  await lost.getByLabel('Your name').fill('Lost');
  await lost.getByRole('button', { name: 'Join as a player' }).click();
  // (it must not turn into a connection error a moment later)
  await quietFor(lost, 1000);
  const said = await lost.getByTestId('join-error').innerText();
  check(said.includes("There's no game with that code"), `wrong code message: ${said}`);
  // Fixing the code takes the old message away.
  await lost.getByLabel('Game code').fill('QZ');
  await lost.getByTestId('join-error').waitFor({ state: 'detached' });

  // Next session: a new game on a new Main Screen. The DM's device, still in the old game,
  // opens the new link and lands in the new game (going back is only offered).
  const { code: code2 } = await mainScreen(t);
  await dm.goto(t.base + '/join?code=' + code2);
  await dm.getByTestId('go-back-old-game').filter({ hasText: 'Test campaign' }).waitFor();
  check((await dm.locator('.code-input').inputValue()) === code2, 'the code from the link is filled in');
  check((await dm.getByTestId('switch-role').innerText()).includes('I am a player'), 'the DM joins as DM again');
  await dm.getByLabel('Your name').fill('DM');
  await dm.getByRole('button', { name: 'Join as Dungeon Master' }).click();
  await dm.getByTestId('dm-lobby').filter({ hasText: code2 }).waitFor();
  await dm.reload();
  await dm.getByTestId('dm-lobby').filter({ hasText: code2 }).waitFor();

  // A player can choose to go back to the old game instead.
  await ana2.goto(t.base + '/join?code=' + code2);
  await ana2.getByTestId('go-back-old-game').click();
  await ana2.getByTestId('player-game').waitFor();
  await ana2.getByTestId('token-Ana').waitFor();

  await goingBack(t, { ana: ana2, dm, code, code2 });
}

async function goingBack(t, { ana, dm, code, code2 }) {
  const card = ana.getByTestId('go-back-card');
  check(!ana.url().includes('code='), `the address no longer names a game: ${ana.url()}`);

  // Not away for long: straight back, also in the app.
  await awayFor(t, ana, 5);
  await ana.goto(t.base + '/join');
  await ana.getByTestId('player-game').waitFor();
  await ana.goto(t.base + '/?app');
  await ana.getByTestId('player-game').waitFor();
  await ana.reload();
  await ana.getByTestId('player-game').waitFor();

  // A long time away: the question comes first, and nothing is joined before the answer.
  await awayFor(t, ana, 60);
  let sockets = 0;
  ana.on('websocket', () => sockets++);
  await ana.goto(t.base + '/?app');
  await card.getByRole('heading', { name: 'Go back to Test campaign?' }).waitFor();
  check((await card.innerText()).includes('as Ana'), `who she is: ${await card.innerText()}`);
  check(await ana.evaluate(() => document.activeElement?.dataset.testid === 'go-back-card'), 'the focus is on the question');
  await ana.keyboard.press('Tab');
  check(await ana.evaluate(() => document.activeElement?.dataset.testid === 'go-back'), 'and "Go back" comes first');
  await quietFor(ana, 1500);
  check(sockets === 0, 'no connection to the game before the answer');

  // Not now: the first page, still offering it, and it does not ask again on this visit.
  await ana.getByTestId('not-now').click();
  await card.waitFor({ state: 'detached' });
  await ana.getByTestId('home-back').filter({ hasText: 'Test campaign' }).waitFor();
  await ana.getByTestId('home-player').click();
  await ana.getByTestId('go-back-old-game').filter({ hasText: 'Test campaign' }).waitFor();
  check((await card.count()) === 0 && sockets === 0, 'not asked twice, and still not in the game');
  await ana.getByTestId('go-back-old-game').click();
  await ana.getByTestId('player-game').waitFor();

  // Escape is "Not now" too; the link of the same game is an answer in itself.
  await awayFor(t, ana, 60);
  await ana.goto(t.base + '/');
  await card.waitFor();
  await ana.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  await ana.goto(t.base + '/join?code=' + code);
  await ana.getByTestId('player-game').waitFor();

  // Yes: back in, and a reload stays in. In Spanish.
  await ana.evaluate(() => localStorage.setItem('dnd.lang', 'es'));
  await awayFor(t, ana, 60);
  await ana.goto(t.base + '/');
  await card.filter({ hasText: /¿Volver a Test campaign\?\s*como Ana/ }).waitFor();
  await ana.getByTestId('go-back').click();
  await ana.getByTestId('player-game').waitFor();
  await ana.reload();
  await ana.getByTestId('player-game').waitFor();
  await ana.evaluate(() => localStorage.setItem('dnd.lang', 'en'));

  // The DM, whose new game has no campaign yet.
  await awayFor(t, dm, 60);
  await dm.goto(t.base + '/dm');
  await dm.getByRole('dialog', { name: 'Go back to your last game?' }).filter({ hasText: 'as the Dungeon Master' }).waitFor();
  await dm.getByTestId('go-back').click();
  await dm.getByTestId('dm-lobby').filter({ hasText: code2 }).waitFor();

  // No longer in the game: it says so, and shows the page for joining.
  await ana.goto(t.base + '/settings');
  await ana.evaluate(() => localStorage.setItem('dnd.key', 'a'.repeat(48)));
  await awayFor(t, ana, 60);
  await ana.goto(t.base + '/');
  await ana.getByTestId('go-back').click();
  await ana.getByText('You are no longer in this game.').waitFor();
  await ana.locator('.code-input').waitFor();
  check((await card.count()) === 0, 'and the question is gone');
}
