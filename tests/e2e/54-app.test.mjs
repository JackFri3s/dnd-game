// The app on a player's phone: without a connection their own sheet, bag, quests and the rules
// are still there to read, and the game goes on by itself afterwards; a new version asks first,
// never in a fight, and then really is the new version. The "new version" is a second real build,
// put live halfway by a small server in front of the test server.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { awayFor, check, device, quietFor, startGame, until } from './helpers.mjs';

const NEXT = 'newvers';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

/** Passes everything on to the test server; once `live()` is called, the app's files come from the second build and every connection drops, as in a deploy. */
async function inFront(base, next) {
  const { hostname, port } = new URL(base);
  let live = false;
  const sockets = new Set();
  const server = createServer((req, res) => {
    const path = new URL(req.url, base).pathname;
    if (live && !path.startsWith('/api/')) {
      const file = join(next, path);
      const there = path !== '/' && existsSync(file);
      res.writeHead(200, { 'content-type': there ? TYPES[extname(file)] ?? 'application/octet-stream' : 'text/html' });
      return res.end(readFileSync(there ? file : join(next, 'index.html')));
    }
    const to = request({ hostname, port, path: req.url, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    to.on('error', () => res.destroy());
    req.pipe(to);
  });
  server.on('upgrade', (req, socket) => {
    const to = connect(Number(port), hostname, () => {
      // (uncompressed, so the version the server says can be changed on its way)
      const headers = Object.entries(req.headers).filter(([k]) => k !== 'sec-websocket-extensions');
      to.write(`GET ${req.url} HTTP/1.1\r\n${headers.map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    });
    for (const s of [socket, to]) {
      sockets.add(s);
      s.on('error', () => {});
      s.on('close', () => (sockets.delete(s), socket.destroy(), to.destroy()));
    }
    socket.pipe(to);
    to.on('data', (data) => {
      const said = live && data.toString('latin1').match(/"type":"version","version":"([^"]*)"/);
      socket.write(said ? Buffer.from(data.toString('latin1').replace(said[0], `"type":"version","version":"${NEXT}"`.padEnd(said[0].length)), 'latin1') : data);
    });
  });
  await new Promise((r) => server.listen(0, 'localhost', r));
  return {
    base: `http://localhost:${server.address().port}`,
    live: () => {
      live = true;
      for (const s of sockets) s.destroy();
    },
    close: () => (server.close(), server.closeAllConnections()),
  };
}

const script = (page) => page.evaluate(() => document.querySelector('script[type="module"]').src);

export default async function (t) {
  // The helper is being switched off (it doesn't say which version it is): that is no new version.
  const plain = await device(t);
  await plain.addInitScript(() => {
    const reg = Object.assign(new EventTarget(), { waiting: { postMessage: () => (window.askedVersion = true) }, update: async () => {} });
    Object.defineProperty(navigator, 'serviceWorker', { value: { register: async () => reg, getRegistration: async () => reg } });
  });
  await plain.goto(t.base + '/');
  await until(() => plain.evaluate(() => window.askedVersion), 'the page looks at the helper that waits');
  await quietFor(plain, 3500);
  check((await plain.getByTestId('update-card').count()) === 0, 'no question about a new version');
  await plain.close();

  const dir = mkdtempSync(join(tmpdir(), 'next-version-'));
  // (building points the local server's settings at the new build: put that back, or the next `serve:test` would start it)
  const settings = '.wrangler/deploy/config.json';
  const before = existsSync(settings) && readFileSync(settings);
  execFileSync('npx', ['vite', 'build', '--outDir', dir], { env: { ...process.env, WORKERS_CI_COMMIT_SHA: NEXT }, stdio: 'pipe' });
  if (before) writeFileSync(settings, before);
  const front = await inFront(t.base, join(dir, 'client'));
  try {
    await play({ ...t, base: front.base }, front);
  } finally {
    front.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function play(t, front) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'], characters: [{ hp: 23, gold: 15, items: [['longsword', 'Longsword']] }] });
  const [ana] = phones;

  // ---- what is kept: a player's own things, on the player's phone only ----
  await until(() => ana.evaluate(async () => !!localStorage.getItem('dnd.kept.at') && !!(await navigator.serviceWorker.getRegistration())?.active), 'the phone should keep the app and the character', { timeout: 20000 });
  for (const [who, page] of [['the DM', dm], ['the Main Screen', table]]) {
    const kept = await page.evaluate(async () => [localStorage.getItem('dnd.kept'), !!(await navigator.serviceWorker.getRegistration()), (await caches.keys()).length]);
    check(!kept[0] && !kept[1] && !kept[2], `nothing is kept for ${who}: ${kept}`);
  }
  const urls = await ana.evaluate(async () => (await Promise.all((await caches.keys()).map(async (n) => (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname)))).flat());
  check(urls.length > 10 && !urls.some((u) => /^\/(api|ws)/.test(u)), `only the app's own files are in the cache: ${urls.join(' ')}`);

  // ---- no connection: opened from the Home Screen ----
  await ana.context().setOffline(true);
  await ana.goto(t.base + '/?app');
  await ana.getByTestId('offline-line').filter({ hasText: /No connection: this is from \d/ }).waitFor();
  check((await ana.locator('.code-input').count()) === 0, 'no form for joining, which would need the server');
  await ana.getByTestId('offline-character').click();
  await ana.getByTestId('character-sheet').getByTestId('hp').filter({ hasText: '23' }).waitFor();
  await ana.getByTestId('character-sheet').getByText('Longsword').first().waitFor();
  const buttons = await ana.getByTestId('character-sheet').getByRole('button', { name: /^(damage|heal|temp|level up|edit character|spend .*|.* check|initiative.*|(short|long) rest.*)$/i, disabled: false }).allInnerTexts();
  check(!buttons.length, `nothing on the sheet pretends to work: ${buttons.join(', ')}`);
  await ana.getByTestId('offline-back').click();
  await ana.getByTestId('offline-bag').click();
  await ana.getByText('15 gp').waitFor();
  await ana.getByTestId('offline-back').click();
  await ana.getByTestId('offline-rules').click();
  await ana.getByText('Concentration').first().waitFor();
  await ana.getByRole('button', { name: 'Close' }).click();

  // ---- back: the game goes on by itself ----
  await ana.context().setOffline(false);
  await ana.getByTestId('player-game').waitFor({ timeout: 25000 });
  await ana.getByTestId('token-Ana').waitFor();

  // ---- the same after a long time away: to read at once, and back only after the question ----
  await awayFor(t, ana, 60);
  await ana.context().setOffline(true);
  await ana.goto(t.base + '/?app');
  await ana.getByTestId('offline-character').waitFor();
  check((await ana.getByTestId('go-back-card').count()) === 0, 'no question while there is no connection');
  await ana.context().setOffline(false);
  await ana.getByTestId('go-back').click();
  await ana.getByTestId('player-game').waitFor({ timeout: 25000 });

  // ---- a new version goes live in the middle of a fight: nobody is asked yet ----
  await dm.getByTestId('tab-combat').click();
  await dm.getByTestId('start-combat').click();
  await ana.getByTestId('roll-initiative').waitFor();
  const old = await script(ana);
  front.live();
  // (the new files are ready in the background, and everyone is connected again)
  await until(() => ana.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting), 'the new version should wait in the background', { timeout: 25000 });
  await ana.getByTestId('roll-initiative').click();
  await dm.getByTestId('begin-combat').click();
  await quietFor(ana);
  for (const page of [ana, dm, table]) check((await page.getByTestId('update-card').count()) + (await page.getByTestId('table-update').count()) === 0, 'no question during a fight');

  // ---- the fight is over: now it asks ----
  await dm.getByTestId('end-fight').click();
  await ana.getByTestId('update-card').waitFor();
  await table.getByTestId('table-update').waitFor();
  await dm.getByTestId('update-later').click();
  await dm.getByTestId('update-card').waitFor({ state: 'detached' });
  check((await script(ana)) === old, 'nothing changes until she says so');
  await ana.getByTestId('update-now').click();
  await until(() => script(ana).then((s) => s !== old, () => false), 'the page should open again in the new version');
  await ana.getByTestId('player-game').waitFor();
  await quietFor(ana, 1500);
  check((await ana.getByTestId('update-card').count()) === 0, 'it does not ask again');
  await until(() => ana.evaluate(async () => (await caches.keys()).join() === 'dnd-app-newvers'), 'only the new version should be kept');

  // The DM said "Later": opening the page again gives the new version by itself.
  await dm.reload();
  await dm.getByTestId('dm-game').waitFor();
  check((await script(dm)) !== old, 'opened again: the new version');

  // The new version opens without a connection too; leaving the game clears what was kept.
  await ana.context().setOffline(true);
  await ana.reload();
  await ana.getByTestId('offline-line').waitFor();
  await ana.context().setOffline(false);
  await ana.getByTestId('player-game').waitFor({ timeout: 25000 });
  await ana.getByTestId('menu').click();
  await ana.getByRole('button', { name: 'Leave game' }).click();
  await ana.locator('.code-input').waitFor();
  await quietFor(ana, 2500); // (longer than it waits before writing)
  check(await ana.evaluate(() => !localStorage.getItem('dnd.kept') && !localStorage.getItem('dnd.kept.at')), 'nothing is left of the game after leaving');
}
