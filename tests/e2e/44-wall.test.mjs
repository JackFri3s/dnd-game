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

  // The DM brings Ana to the foot of the stairs nearest her (from the DM's map, zoomed to fit;
  // she stands where she is put, not in the middle of a square).
  const me = await until(() => tokenOf(onDm, 'Ana'), 'Ana should be in the town');
  const up = [...wall.ups].sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0];
  const foot = up.path[0];
  await until(async () => {
    const ana0 = await centre(dm.getByTestId('token-Ana'));
    const to = await toScreen(dm, foot);
    await drag(dm, ana0, to);
    return until(() => Math.hypot(tokenOf(onDm, 'Ana').x - foot.x, tokenOf(onDm, 'Ana').y - foot.y) < 0.6, 'moved', { timeout: 1500 }).catch(() => false);
  }, 'the DM should put Ana at the foot of the stairs', { timeout: 20000, every: 500 });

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
  await until(async () => {
    await drag(dm, await centre(dm.getByTestId('token-Goblin Warrior')), await toScreen(dm, top));
    return until(() => tokenOf(onDm, 'Goblin Warrior').up === wall.high, 'up', { timeout: 1500 }).catch(() => false);
  }, 'the goblin should stand on the wall', { timeout: 20000, every: 500 });
  await dm.getByTestId('on-wall-Goblin Warrior').waitFor();
}
