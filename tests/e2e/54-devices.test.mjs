// Device ids stay private: nobody becomes another player or the Dungeon Master with what a game
// shows them; a device from before keys stays itself, also with its old page still open.
import { check, device, joinAsPlayer, phone, startGame, until } from './helpers.mjs';

/** Connects by hand with `query`, sends `ask` and gives the answer (and everything else that came). */
const byHand = (page, code, query, ask) =>
  page.evaluate(
    ([code, query, ask]) =>
      new Promise((done) => {
        const ws = new WebSocket(`${location.origin.replace('http', 'ws')}/ws/${code}?${new URLSearchParams(query)}`);
        const got = [];
        const end = (how) => (done({ ...how, got }), ws.close());
        ws.onopen = () => ws.send(JSON.stringify({ id: 1, ...ask }));
        ws.onclose = (e) => end({ closed: e.code });
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          got.push(msg);
          if (msg.type === 'reply') setTimeout(() => end({ ok: msg.ok, data: msg.data, error: msg.error }), 300);
        };
      }),
    [code, query, ask],
  );
const stored = (page, k) => page.evaluate((k) => localStorage.getItem(k), k);

export default async function (t) {
  const { table, dm, phones, code } = await startGame(t, { players: ['Ana'] });
  const [ana] = phones;
  const keys = await Promise.all([table, dm, ana].map((p) => stored(p, 'dnd.key')));
  const ids = await Promise.all([table, dm, ana].map((p) => stored(p, 'dnd.id')));
  check(keys.every(Boolean) && ids.every(Boolean), 'every device has a key and knows its id');

  // ---- what a game gives out opens nothing ----
  const eve = await device(t, phone());
  await eve.goto(t.base + '/');
  const peek = await eve.evaluate((c) => fetch('/api/rooms/' + c).then((r) => r.text()), code);
  check(!keys.some((k) => peek.includes(k)) && !peek.includes('"characters"'), 'the code alone shows no keys and nothing of the game');
  const joined = await byHand(eve, code, { key: 'e'.repeat(48) }, { type: 'join', role: 'player', name: 'Eve', seat: null });
  check(joined.ok, `Eve plays along: ${joined.error}`);
  check(!keys.some((k) => JSON.stringify(joined.got).includes(k)), 'no keys in what a player gets');
  for (const id of ids) {
    for (const query of [{ key: 'f'.repeat(48), id }, { key: id }, { key: 'f'.repeat(48), old: id }, { clientId: id }]) {
      const r = await byHand(eve, code, query, { type: 'rejoin' });
      check(!r.ok && !r.got.some((m) => m.type === 'room:state'), `not let in with ${Object.keys(query)}`);
    }
  }
  const asDm = await byHand(eve, code, { key: 'f'.repeat(48), id: ids[1] }, { type: 'join', role: 'dm', name: 'Eve', seat: null });
  check(!asDm.ok, 'and not as the Dungeon Master');

  // ---- a device from before keys: its page is still open, then it is opened again ----
  const old = 'c0ffee00-0000-4000-8000-' + String(Date.now()).slice(-12);
  const bo = await device(t, phone());
  await bo.goto(t.base + '/');
  const before = await byHand(bo, code, { clientId: old }, { type: 'join', role: 'player', name: 'Bo', seat: null });
  check(before.ok && before.data.member.id === old, 'an older page finds itself under the id it knows');
  check(before.got.some((m) => m.type === 'room:state' && m.state.members.some((x) => x.id === old && x.name === 'Bo')), 'also in the game it gets');
  await bo.evaluate(
    ([old, code]) => {
      localStorage.removeItem('dnd.key');
      localStorage.removeItem('dnd.id');
      localStorage.setItem('dnd.clientId', old);
      localStorage.setItem('dnd.session.player', JSON.stringify({ code }));
    },
    [old, code],
  );
  await bo.goto(t.base + '/join');
  await bo.getByTestId('player-game').waitFor();
  await until(async () => (await stored(bo, 'dnd.clientId')) === null, 'the older id is put away');
  const boId = await stored(bo, 'dnd.id');
  const inGame = await bo.evaluate((c) => fetch('/api/rooms/' + c).then((r) => r.json()), code);
  check(inGame.members.filter((m) => m.role === 'player').map((m) => m.id).includes(boId) && inGame.members.length === 4, 'the same player, not one more');
  await bo.reload();
  await bo.getByTestId('bar-name').filter({ hasText: 'Bo' }).waitFor();
  check((await stored(bo, 'dnd.id')) === boId, 'and stays the same after a reload');
  const late = await byHand(eve, code, { clientId: old }, { type: 'rejoin' });
  check(!late.ok, 'the older id is over');

  // ---- a lost connection: everyone comes back as themselves ----
  await ana.context().setOffline(true);
  await ana.context().setOffline(false);
  await ana.reload();
  await ana.getByTestId('bar-name').filter({ hasText: 'Ana' }).waitFor();
  await dm.reload();
  await dm.getByTestId('dm-game').waitFor();

  // ---- the DM has left: running their campaign on another device takes its key ----
  await dm.getByRole('button', { name: 'Menu' }).click();
  await dm.getByTestId('tab-campaign').click();
  await dm.locator('details.more summary').first().click();
  const campaign = (await dm.getByTestId('campaign-key').innerText()).trim();
  await dm.getByRole('button', { name: 'Menu' }).click();
  await dm.getByRole('button', { name: 'Leave game' }).click();
  const laptop = await device(t, {});
  await laptop.goto(t.base + '/dm?code=' + code);
  await laptop.getByLabel('Your name').fill('Dee');
  await laptop.getByRole('button', { name: 'Join as Dungeon Master' }).click();
  await laptop.getByTestId('join-error').filter({ hasText: 'needs its campaign key' }).waitFor();
  await laptop.getByTestId('co-dm-key').fill(campaign);
  await laptop.getByRole('button', { name: 'Join as Dungeon Master' }).click();
  await laptop.getByTestId('dm-game').waitFor();
}
