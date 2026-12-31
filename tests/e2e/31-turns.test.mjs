// A turn on the phone: an area spell shows who is inside (friends as a warning) and goes away
// after it is cast; the phone shows your hit points and a notice when you are hurt or healed;
// only one spell slot a turn, one Action; at 0 HP only death saves, one a turn.
import { addMonster, aim, allActions, check, dragNear, startGame, tapToken, toTurnOf, openMore } from './helpers.mjs';

/** Lets the test send a request of its own on a phone's connection (to check the server refuses it). */
async function watchSocket(page) {
  await page.evaluate(() => {
    const send = WebSocket.prototype.send;
    window.__sent = [];
    WebSocket.prototype.send = function (data) {
      window.__ws = this;
      try { window.__sent.push(JSON.parse(data)); } catch { /* not ours */ }
      return send.call(this, data);
    };
  });
}
function rawRequest(page, type, args) {
  return page.evaluate(([type, args]) => new Promise((resolve) => {
    const ws = window.__ws;
    const id = 900000 + Math.floor(Math.random() * 1000);
    ws.addEventListener('message', function on(e) {
      const m = JSON.parse(e.data);
      if (m.type === 'reply' && m.id === id) {
        ws.removeEventListener('message', on);
        resolve(m);
      }
    });
    ws.send(JSON.stringify({ id, type, ...args }));
  }), [type, args]);
}

export default async function (t) {
  const { table, dm, phones } = await startGame(t, {
    players: ['Ana', 'Ben'],
    characters: [
      { cls: 'cleric', level: 3, hp: 40, abilities: { Wisdom: 16 }, items: [['mace', 'Mace']], spells: [['healing word', 'Healing Word'], ['guiding bolt', 'Guiding Bolt']] },
      { cls: 'wizard', hp: 30, abilities: { Intelligence: 16 }, spells: [['burning hands', 'Burning Hands']] },
    ],
  });
  const [ana, ben] = phones;
  await watchSocket(ana);

  // The phone shows her own hit points and AC.
  await ana.getByTestId('my-hp').filter({ hasText: '40/40' }).waitFor();
  check(/\d+/.test(await ana.getByTestId('my-ac').innerText()), 'AC on the phone');

  // A Goblin Boss next to Ben, and Ana just behind it: all in a line.
  await addMonster(dm, 'goblin boss', 'Goblin Boss');
  await table.getByTestId('token-Goblin Boss').waitFor();
  await dragNear(dm, 'Goblin Boss', 'Ben', 40, 0);
  await dragNear(dm, 'Ana', 'Ben', 80, 0);

  // Burning Hands: before casting, Ben sees who's in the cone, with Ana as a warning.
  await ben.getByTestId('card-Burning Hands').click();
  await aim(ben);
  await tapToken(ben, 'Ana');
  await ben.getByTestId('area-preview').waitFor({ state: 'attached' });
  await ben.getByTestId('inside-Goblin Boss').waitFor();
  check((await ben.getByTestId('inside-Ana').innerText()).includes('your side'), 'Ana is marked as a friend in the cone');
  await ben.getByTestId('in-area-Ana').waitFor({ state: 'attached' });
  const flares = Promise.all([table, ben].map((p) => p.getByTestId('area-Burning Hands').waitFor({ state: 'attached' })));
  await ben.getByTestId('cast').click();
  // Afterwards the caster sees what happened.
  const result = ben.getByTestId('attack-result');
  await result.filter({ hasText: 'Goblin Boss' }).waitFor();
  check(/saved|failed/.test(await result.innerText()), 'the result says who saved');
  // Ana got burned: her phone says so.
  await ana.getByTestId('hp-notice').filter({ hasText: /You took \d+ damage/ }).waitFor();
  // The cone flares on every map (seen there first: a map that has yet to show it has none
  // either), then goes from all of them.
  await flares;
  await Promise.all([table, ben].map((p) => p.getByTestId('area-Burning Hands').waitFor({ state: 'detached', timeout: 10000 })));

  // A fight. On Ana's turn: Healing Word (Bonus Action, a slot), then Guiding Bolt: refused, one slot a turn.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await ana.getByTestId('roll-initiative').click();
  await ben.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await toTurnOf(dm, ana);
  await allActions(ana);
  await ana.getByTestId('card-Healing Word').click();
  await aim(ana);
  await tapToken(ana, 'Ana');
  await ana.getByTestId('attack-result').filter({ hasText: /Ana regains \d+ HP/ }).waitFor();
  await ana.getByTestId('hp-notice').filter({ hasText: 'healed' }).waitFor();
  await ana.locator('.use-sign', { hasText: 'Bonus' }).filter({ hasText: 'used' }).waitFor();
  await ana.getByTestId('attack-result').click();

  await ana.getByTestId('card-Guiding Bolt').click();
  await aim(ana);
  await tapToken(ana, 'Goblin Boss');
  await ana.locator('.error', { hasText: 'only one spell slot' }).waitFor();
  await ana.getByRole('button', { name: 'Cancel' }).first().click();

  // The mace still works (her Action is free), but only once.
  await ana.getByTestId('card-Mace').click();
  await aim(ana);
  await tapToken(ana, 'Goblin Boss');
  await ana.getByTestId('attack-result').waitFor();
  await ana.locator('.use-sign', { hasText: 'Action' }).filter({ hasText: 'used' }).waitFor();
  // The signs only say what they are: a tap uses nothing up and gives nothing back.
  for (const [sign, used] of [['action', true], ['reaction', false]]) {
    await ana.getByTestId(`sign-${sign}`).click();
    await ana.getByTestId('use-means').waitFor();
    check(/used/.test(await ana.getByTestId(`sign-${sign}`).innerText()) === used, `a tap on the ${sign} sign changes nothing`);
  }
  const mine = await ana.getByTestId('combat-bar').getAttribute('data-token');
  const marked = await rawRequest(ana, 'combat:use', { tokenId: mine, what: 'reaction', value: true });
  check(marked.ok === false, 'a player cannot mark their Reaction used by hand');
  // The DM can, on purpose, both ways.
  await dm.getByTestId('mark-by-hand').click();
  for (const word of ['Used', 'Ready']) {
    await dm.getByTestId('mark-reaction').click();
    await dm.getByTestId('left-reaction').filter({ hasText: word }).waitFor();
  }
  await ana.getByTestId('attack-result').click();
  await ana.getByTestId('card-Mace').click();
  await aim(ana);
  await tapToken(ana, 'Goblin Boss');
  await ana.locator('.error', { hasText: 'already used your action' }).waitFor();
  await ana.getByRole('button', { name: 'Cancel' }).first().click();
  // Dash takes the Action too: with it gone, no Dash.
  // (Dash, Disengage and Dodge are with the creatures around you)
  await ana.getByTestId('pick-back').click();
  await openMore(ana);
  await ana.getByTestId('turn-options').getByRole('button', { name: 'Dash' }).click();
  await ana.getByTestId('turn-options').locator('.error', { hasText: 'already used your action' }).waitFor();
  check((await ana.getByTestId('turn-options').getByRole('button', { name: 'Dash' }).getAttribute('aria-pressed')) === 'false', 'Dash is not on');

  // Down to 0 HP on her turn: no movement or attacks, only the death save, once.
  await dm.getByTestId('token-Ana').click();
  await dm.getByLabel('HP amount').fill('45');
  await dm.getByRole('button', { name: 'Damage', exact: true }).click();
  await ana.getByTestId('death-state').waitFor();
  await ana.getByTestId('my-hp').filter({ hasText: '0/40' }).waitFor();
  check((await ana.getByTestId('card-Movement').count()) === 0 && (await ana.getByTestId('card-move').count()) === 0, 'no movement at 0 HP');
  check((await ana.getByTestId('card-Mace').count()) === 0, 'no attacks at 0 HP');
  await ana.getByTestId('death-save').click();
  await table.locator('[data-testid="table-roll"]', { hasText: 'Death saving throw' }).first().waitFor();
  await ana.getByTestId('death-save').waitFor({ state: 'detached' });
  // Asking again in the same turn (as a changed phone could): the server says no.
  const tokenId = (await ana.evaluate(() => window.__sent.find((m) => m.type === 'combat:deathsave')?.tokenId));
  check(!!tokenId, 'the death save request was sent');
  const again = await rawRequest(ana, 'combat:deathsave', { tokenId });
  check(again.ok === false && /already rolled|Only at 0/.test(again.error), `a second death save in one turn is refused (got ${JSON.stringify(again)})`);
}
