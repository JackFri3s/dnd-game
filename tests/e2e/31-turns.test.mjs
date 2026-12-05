// A turn on the phone: an area spell shows who is inside (friends as a warning) and goes away
// after it is cast; the phone shows your hit points and a notice when you are hurt or healed;
// only one spell slot a turn, one Action; at 0 HP only death saves, one a turn.
import { centre, check, startGame } from './helpers.mjs';

async function makeCharacter(p, name, cls, level, hp, extra) {
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill(name);
  await p.getByLabel('Class', { exact: true }).selectOption(cls);
  await p.getByLabel('Level', { exact: true }).fill(String(level));
  await p.getByLabel('Species', { exact: true }).selectOption('human');
  await p.getByLabel('Max HP').fill(String(hp));
  await extra();
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();
}

async function addSpell(p, query, name) {
  await p.getByLabel('Add spell').fill(query);
  await p.locator('.chip').filter({ hasText: new RegExp(`^\\+ ${name}`) }).click();
}

/** The DM drags a token next to another one (dx, dy in screen pixels). */
async function dragNear(dm, who, anchor, dx, dy) {
  const from = await centre(dm.getByTestId(`token-${who}`));
  const to = await centre(dm.getByTestId(`token-${anchor}`));
  await dm.mouse.move(from.x, from.y);
  await dm.mouse.down();
  await dm.mouse.move(to.x + dx, to.y + dy, { steps: 6 });
  await dm.mouse.up();
  await dm.waitForTimeout(400);
}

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
  const { table, dm, phones } = await startGame(t, { players: ['Ana', 'Ben'], start: false });
  const [ana, ben] = phones;
  await makeCharacter(ana, 'Ana', 'cleric', 3, 40, async () => {
    await ana.getByLabel('Wisdom', { exact: true }).fill('16');
    await ana.getByLabel('Add item').fill('mace');
    await ana.getByRole('button', { name: '+ Mace', exact: true }).click();
    await addSpell(ana, 'healing word', 'Healing Word');
    await addSpell(ana, 'guiding bolt', 'Guiding Bolt');
  });
  await makeCharacter(ben, 'Ben', 'wizard', 1, 30, async () => {
    await ben.getByLabel('Intelligence', { exact: true }).fill('16');
    await addSpell(ben, 'burning hands', 'Burning Hands');
  });
  await dm.getByTestId('start-campaign').click();
  await ana.getByTestId('player-game').waitFor();
  await ben.getByTestId('player-game').waitFor();
  await watchSocket(ana);

  // The phone shows her own hit points and AC.
  await ana.getByTestId('my-hp').filter({ hasText: '40/40' }).waitFor();
  check(/\d+/.test(await ana.getByTestId('my-ac').innerText()), 'AC on the phone');

  // A Goblin Boss next to Ben, and Ana just behind it: all in a line.
  await dm.getByTestId('tab-add').click();
  await dm.getByLabel('Search monsters').fill('goblin boss');
  await dm.locator('.list li').filter({ has: dm.locator('strong', { hasText: /^Goblin Boss$/ }) }).getByRole('button', { name: /^Add/ }).click();
  await table.getByTestId('token-Goblin Boss').waitFor();
  await dragNear(dm, 'Goblin Boss', 'Ben', 40, 0);
  await dragNear(dm, 'Ana', 'Ben', 80, 0);

  // Burning Hands: before casting, Ben sees who's in the cone, with Ana as a warning.
  await ben.waitForTimeout(500);
  await ben.getByTestId('card-Burning Hands').click();
  await ben.getByTestId('use-action').click();
  const at = await centre(ben.getByTestId('token-Ana'));
  await ben.mouse.click(at.x, at.y);
  await ben.getByTestId('area-preview').waitFor({ state: 'attached' });
  await ben.getByTestId('inside-Goblin Boss').waitFor();
  check((await ben.getByTestId('inside-Ana').innerText()).includes('your side'), 'Ana is marked as a friend in the cone');
  await ben.getByTestId('in-area-Ana').waitFor({ state: 'attached' });
  await ben.getByTestId('cast').click();
  // Afterwards the caster sees what happened.
  const result = ben.getByTestId('attack-result');
  await result.filter({ hasText: 'Goblin Boss' }).waitFor();
  check(/saved|failed/.test(await result.innerText()), 'the result says who saved');
  // Ana got burned: her phone says so.
  await ana.getByTestId('hp-notice').filter({ hasText: /You took \d+ damage/ }).waitFor();
  // The cone flares, then goes from every map.
  await table.getByTestId('area-Burning Hands').waitFor({ state: 'detached', timeout: 10000 });
  await ben.getByTestId('area-Burning Hands').waitFor({ state: 'detached', timeout: 5000 });

  // A fight. On Ana's turn: Healing Word (Bonus Action, a slot), then Guiding Bolt: refused, one slot a turn.
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await ana.getByTestId('roll-initiative').click();
  await ben.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  for (let i = 0; i < 6 && !(await ana.getByTestId('end-turn').count()); i++) {
    await dm.getByTestId('next-turn').click();
    await ana.waitForTimeout(600);
  }
  await ana.getByTestId('end-turn').waitFor();
  await ana.getByTestId('card-Healing Word').click();
  await ana.getByTestId('use-action').click();
  await ana.waitForTimeout(300);
  const me = await centre(ana.getByTestId('token-Ana'));
  await ana.mouse.click(me.x, me.y);
  await ana.getByTestId('attack-result').filter({ hasText: 'healed' }).waitFor();
  await ana.getByTestId('hp-notice').filter({ hasText: 'healed' }).waitFor();
  await ana.locator('.use-button', { hasText: 'Bonus' }).filter({ hasText: 'used' }).waitFor();
  await ana.getByTestId('attack-result').click();

  await ana.getByTestId('card-Guiding Bolt').click();
  await ana.getByTestId('use-action').click();
  await ana.waitForTimeout(300);
  let g = await centre(ana.getByTestId('token-Goblin Boss'));
  await ana.mouse.click(g.x, g.y);
  await ana.locator('.error', { hasText: 'only one spell slot' }).waitFor();
  await ana.getByRole('button', { name: 'Cancel' }).first().click();

  // The mace still works (her Action is free), but only once.
  await ana.getByTestId('card-Mace').click();
  await ana.getByTestId('use-action').click();
  await ana.waitForTimeout(300);
  g = await centre(ana.getByTestId('token-Goblin Boss'));
  await ana.mouse.click(g.x, g.y);
  await ana.getByTestId('attack-result').waitFor();
  await ana.locator('.use-button', { hasText: 'Action' }).filter({ hasText: 'used' }).waitFor();
  check(await ana.getByRole('button', { name: 'Action used' }).isDisabled(), 'a used action cannot be taken back by the player');
  await ana.getByTestId('attack-result').click();
  await ana.getByTestId('card-Mace').click();
  await ana.getByTestId('use-action').click();
  await ana.waitForTimeout(300);
  await ana.mouse.click(g.x, g.y);
  await ana.locator('.error', { hasText: 'already used your action' }).waitFor();
  await ana.getByRole('button', { name: 'Cancel' }).first().click();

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
