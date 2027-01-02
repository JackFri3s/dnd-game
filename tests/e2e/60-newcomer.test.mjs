// A new player: says so when joining, the DM is reminded and starts on the tutorial map, and they
// walk about without a class until they learn one at a place that teaches it.
import { check, device, phone, startGame, until } from './helpers.mjs';

/** Keeps the socket and the last view of the place on the DM's page, to move a token straight there. */
const listen = () => {
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(...a) {
      super(...a);
      window.__ws = this;
      this.addEventListener('message', (e) => {
        if (typeof e.data !== 'string') return;
        if (e.data.includes('"schools"')) window.__place = e.data;
        if (e.data.includes('"tokens"')) window.__tokens = e.data;
      });
    }
  };
};
const find = (o, k) => (!o || typeof o !== 'object' ? null : k(o) ? o : Object.values(o).reduce((r, v) => r ?? find(v, k), null));

export default async function (t) {
  const { dm, code } = await startGame(t, { players: [], start: false });
  await dm.addInitScript(listen);
  await dm.reload();
  const ana = await device(t, phone());
  await ana.goto(t.base + '/join?code=' + code);
  await ana.getByLabel('Your name').fill('Ana');
  await ana.getByTestId('im-new').check();
  await ana.getByRole('button', { name: 'Join as a player' }).click();
  await dm.getByTestId('new-players').getByRole('button', { name: 'Start on the tutorial map' }).click();
  await ana.getByTestId('player-game').waitFor();

  // Without a class, they are on the map all the same; the DM puts them in the training yard.
  const seen = await until(() => dm.evaluate(() => window.__place && window.__tokens && [window.__place, window.__tokens]), 'the DM should have the village');
  const place = find(JSON.parse(seen[0]), (o) => Array.isArray(o.schools));
  check(new Set(place.schools.map((s) => s.kind)).size === 6, 'the village should have all six places to learn');
  const moveTo = async (kind) => {
    const spot = place.schools.find((s) => s.kind === kind).poly;
    const at = { x: spot.reduce((a, p) => a + p.x, 0) / spot.length, y: spot.reduce((a, p) => a + p.y, 0) / spot.length };
    await dm.evaluate(({ at }) => {
      const find = (o) => (!o || typeof o !== 'object' ? null : o.tokens ? o.tokens : Object.values(o).reduce((r, v) => r ?? find(v), null));
      const me = Object.values(find(JSON.parse(window.__tokens))).find((x) => x.kind === 'player');
      window.__ws.send(JSON.stringify({ id: 9999 + Math.round(at.x), type: 'token:move', tokenId: me.id, x: at.x, y: at.y }));
    }, { at });
  };
  const learn = async (cls) => {
    await ana.getByTestId('learn-here').click();
    await ana.getByLabel('What class?').selectOption(cls);
    await ana.getByTestId('roll-character').click();
    await ana.getByTestId('keep-character').click();
    await ana.getByTestId('learn-here').waitFor();
  };
  await moveTo('training-yard');
  await learn('monk');
  // Until their first fight they can still change their mind.
  await moveTo('library');
  await learn('wizard');
  await dm.getByText('Ana learned a class', { exact: false }).first().waitFor();
}
