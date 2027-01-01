// The wall round a town: a player goes up by the stairs, stands there for everybody to see (by a
// badge), and comes down again; the DM drags a monster up; both show on every screen.
import { addMonster, centre, check, drag, makePlace, startGame, until } from './helpers.mjs';

/** The map's camera on a page, to turn squares into screen points. */
const toScreen = (page, p) =>
  page.evaluate(({ x, y }) => {
    const board = document.querySelector('.map-board');
    const [cx, cy, s, mx, my] = board.getAttribute('data-camera').split(',').map(Number);
    const r = board.getBoundingClientRect();
    return { x: r.left + mx + (x - cx) * s, y: r.top + my + (y - cy) * s };
  }, p);

/** The DM's wheel turns until this square is in sight, beside the panel; where it is then. */
async function zoomTo(dm, p) {
  const board = await dm.locator('.game-board').boundingBox();
  const right = (await dm.locator('.dm-panel').boundingBox()).x;
  await dm.mouse.move(right / 2, board.height / 2);
  return until(async () => {
    const at = await toScreen(dm, p);
    if (at.x > 20 && at.x < right - 20 && at.y > 80 && at.y < board.height - 20) return at;
    await dm.mouse.wheel(0, 200);
  }, 'the spot should come in sight', { every: 300 });
}

/** The latest state this page got from the server. */
const watch = (page) => {
  const seen = { state: null, place: null };
  page.on('websocket', (ws) =>
    ws.on('framereceived', ({ payload }) => {
      try {
        const m = JSON.parse(String(payload));
        if (m.type !== 'room:state') return;
        seen.state = m.state;
        if (m.state.place) seen.place = m.state.place;
      } catch { /* not ours */ }
    }),
  );
  return seen;
};

export default async function (t) {
  const { table, dm, phones: [ana] } = await startGame(t);
  const onPhone = watch(ana);
  const onDm = watch(dm);
  // (the socket was already open: a reload opens it again, now watched)
  await Promise.all([ana.reload(), dm.reload()]);
  await ana.getByTestId('player-game').waitFor();
  await makePlace(dm, { kind: 'Town', description: 'a walled town', size: 'Small' });
  const wall = await until(() => onDm.place?.features.find((f) => f.t === 'rampart'), 'the town should have a wall');
  check(wall.kind === 'stone' && wall.walk && wall.ups.length > 0, 'a stone wall to walk on, with stairs');
  await until(() => onPhone.place?.id === onDm.place.id, "the phone should show the town", { timeout: 45000 });
  const tokenOf = (seen, name) => seen.state?.tokens.find((x) => x.name === name);

  // The DM brings Ana to the foot of the stairs nearest her (she stands where she is put, not
  // in the middle of a square).
  const me = await until(() => tokenOf(onDm, 'Ana'), 'Ana should be in the town');
  const up = [...wall.ups].sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0];
  const foot = up.path[0];
  await zoomTo(dm, foot);
  const ana0 = await centre(dm.getByTestId('token-Ana'));
  // (all in one go, as a busy device hands it over: the lift must not count as a tap just because
  // the screen hasn't caught up with the move)
  await dm.getByTestId('token-Ana').evaluate((el, [from, to]) => {
    const say = (type, at) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0, clientX: at.x, clientY: at.y }));
    say('pointerdown', from);
    // (the token is held from here on: the rest follows in a later task, together)
    return new Promise((done) => setTimeout(() => {
      say('pointermove', to);
      say('pointerup', to);
      done();
    }, 100));
  }, [ana0, await toScreen(dm, foot)]);
  await until(() => Math.hypot(tokenOf(onDm, 'Ana').x - foot.x, tokenOf(onDm, 'Ana').y - foot.y) < 0.6, 'the DM should put Ana at the foot of the stairs', { timeout: 45000 }); // (a town is slow to answer on the test machines)

  await ana.getByTestId('wall-go').filter({ hasText: 'Go up on the wall' }).click();
  await until(() => tokenOf(onPhone, 'Ana').up === wall.high, 'Ana should stand on the wall');
  for (const page of [ana, dm, table]) await page.getByTestId('on-wall-Ana').waitFor();

  await ana.getByTestId('wall-go').filter({ hasText: 'Come down from the wall' }).click();
  await until(() => !tokenOf(onPhone, 'Ana').up, 'Ana should be on the ground again');
  await ana.getByTestId('wall-go').filter({ hasText: 'Go up on the wall' }).waitFor();
  await until(async () => (await table.getByTestId('on-wall-Ana').count()) === 0, 'the badge should go');

  // A goblin the DM sets down on the wall is up there too.
  await addMonster(dm, 'goblin', 'Goblin Warrior');
  const top = up.path[up.path.length - 1];
  await zoomTo(dm, top);
  const goblin0 = await centre(dm.getByTestId('token-Goblin Warrior'));
  await drag(dm, goblin0, await toScreen(dm, top));
  await until(() => tokenOf(onDm, 'Goblin Warrior').up === wall.high, 'the goblin should stand on the wall');
  await dm.getByTestId('on-wall-Goblin Warrior').waitFor();
}
