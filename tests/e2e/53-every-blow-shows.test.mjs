// Every blow is drawn, in the hand and from afar: also where the frames come very slowly, and
// before (or without) the sheet of the effects' pictures. That sheet is asked for again when a
// download failed, and who is felled stands in the turn order until the blow is there.
import { addMonster, check, dragNear, startGame, until } from './helpers.mjs';

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'], characters: [{ hp: 60 }] });
  const unit = (await dm.getByTestId('token-Ana').boundingBox()).width / 0.94;
  await addMonster(dm, 'ogre', 'Ogre');
  await dragNear(dm, 'Ogre', 'Ana', 2 * unit, 0);
  await dm.getByTestId('tab-combat').click();

  // The sheet never comes on this screen (the first time it fails, later it takes for ever), and it can be told to draw slowly; the server's word is given to it by hand.
  let asked = 0;
  await table.route(/fx-[^/]*\.webp/, (route) => void (asked++ ? 0 : route.abort()));
  await table.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.__every = 0;
    window.requestAnimationFrame = (f) => (window.__every ? setTimeout(() => raf(f), window.__every) : raf(f));
    const Socket = window.WebSocket;
    window.WebSocket = class extends Socket {
      constructor(...a) {
        super(...a);
        window.__socket = this;
        this.addEventListener('message', (e) => {
          const m = JSON.parse(e.data);
          if (m.type !== 'room:state') return;
          // (once the test tells it who is dead, the server's own word would bring them back)
          if (window.__told && e.isTrusted) return e.stopImmediatePropagation();
          window.__state = m;
          window.__ids = Object.fromEntries(m.state.tokens.map((k) => [k.name, k.id]));
        });
      }
    };
  });
  await table.reload();
  await until(() => table.evaluate(() => !!window.__ids?.Ogre), 'the Main Screen is back');
  await dm.getByTestId('start-combat').click();
  await phones[0].getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();

  const shown = () => table.evaluate(() => Number(document.querySelector('[data-effects]')?.dataset.effects.split(' ')[3] ?? -1));
  const strike = (list) =>
    table.evaluate((list) => {
      const strikes = list.map((s, i) => ({ id: `t${Math.random()}${i}`, by: window.__ids.Ana, to: window.__ids.Ogre, result: 'hit', damage: 5, ...s }));
      window.__socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'strikes', strikes }) }));
    }, list);
  const sword = { how: 'melee', weapon: 'longsword', with: 'Longsword' };
  const bow = { how: 'ranged', weapon: 'longbow', with: 'Longbow' };
  await until(async () => (await shown()) === 0, 'the map draws');

  for (const [every, what] of [[0, 'at full speed'], [450, 'with slow frames'], [1300, 'with frames slower than a whole blow']]) {
    await table.evaluate((ms) => { window.__every = ms; }, every);
    for (const [s, name] of [[sword, 'the sword'], [bow, 'the arrow']]) {
      const before = await shown();
      await strike([s]);
      await until(async () => (await shown()) === before + 1, `${name} is drawn ${what}`, { timeout: 15000 });
    }
  }
  // A whole crowd strikes at once: none of them is left out.
  await table.evaluate(() => { window.__every = 0; });
  const before = await shown();
  await strike(Array.from({ length: 12 }, () => ({ ...sword, together: 'crowd' })));
  await until(async () => (await shown()) === before + 12, 'all twelve are drawn', { timeout: 30000 });

  // Felled: the game says so at once, the turn order only when the blow is there.
  const card = table.getByTestId('turn-Ogre');
  check((await card.count()) === 1, 'the Ogre has its turns');
  await until(async () => (await table.evaluate(() => document.querySelector('[data-effects]')?.dataset.effects.split(' ')[0])) === '0', 'quiet again', { timeout: 20000 });
  const [during, gone] = await table.evaluate(async ({ bow }) => {
    const tell = (data) => window.__socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
    const here = () => !!document.querySelector('[data-testid="turn-Ogre"]');
    const { state } = window.__state;
    window.__told = true;
    tell({ type: 'strikes', strikes: [{ id: 'last', by: window.__ids.Ana, to: window.__ids.Ogre, result: 'hit', damage: 50, fell: true, ...bow }] });
    const combat = { ...state.combat, turn: state.combat.order.findIndex((o) => o.tokenId === window.__ids.Ana) };
    tell({ ...window.__state, state: { ...state, combat, tokens: state.tokens.map((t) => (t.name === 'Ogre' ? { ...t, conditions: ['dead'] } : t)) } });
    await new Promise((r) => setTimeout(r, 120));
    const during = here();
    for (let i = 0; i < 80 && here(); i++) await new Promise((r) => setTimeout(r, 100));
    const gone = !here();
    window.__told = false;
    return [during, gone];
  }, { bow });
  check(during && gone, `it stands there until the arrow lands (${during}), and then no more (${gone})`);

  // (without the packs' art, as in CI, there is no sheet to ask for)
  if (await table.evaluate(() => localStorage.getItem('dnd.art') === 'local')) {
    await dm.getByTestId('end-fight').click();
    await dm.getByTestId('start-combat').click();
    await until(() => asked > 1, 'the sheet is asked for again with the next fight');
  }
}
