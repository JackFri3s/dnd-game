// How quickly the map answers a tap, on the DM's phone, a player's phone and the Main Screen,
// all three with the processor slowed 4x (a mid-range phone).
//
//   node scripts/tap-speed.mjs --base http://localhost:4199 [--place village|inn] [--json FILE] [--budget]
//
// For each kind of tap (selecting a character, a monster, an NPC or someone in the scenery,
// moving a token, doors, chests, ways in) it gives:
//   answer  ms from the tap until its answer shows on the device that tapped (a card, the token
//           where it was dropped, the door opening on the Main Screen)
//   frozen  the longest stretch each device was busy (no frames, no taps) in the 1.5 s after it
// --budget fails (exit 1) when an answer takes longer than its budget (ANSWER ms) or a device
// freezes for over FROZEN ms. --profile NAME saves CPU profiles of that tap.
// Needs `npm run build` and a server running.
import { chromium, devices } from 'playwright';
import { writeFileSync } from 'node:fs';
import { addMonster, centre, makePlace, startGame } from '../tests/e2e/helpers.mjs';

// The budget, for a phone 4x slower than this computer. (In a headless browser every frame that
// draws the map costs about 50-150 ms by itself: graphics are done without a graphics card.)
const ANSWER = 300;
const FROZEN = 250;
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const base = opt('base', process.env.BASE || 'http://localhost:4173');
const where = opt('place', 'village');
const json = opt('json', null);
const budget = args.includes('--budget');
// --profile NAME: CPU profiles of every device during that tap, saved as PROFILE-<device>.cpuprofile
const profileName = opt('profile', null);

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
/** Every page keeps its long tasks (the browser's own measure of "busy, can't answer"). */
function probe() {
  const P = (window.__taps = { long: [] });
  addEventListener('DOMContentLoaded', () => {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => P.long.push({ at: e.startTime, ms: e.duration }))).observe({ type: 'longtask' });
  });
}
const t = { base, errors: [], seed: 777, log: () => {}, browser: { newContext: async (o) => { const c = await browser.newContext(o); await c.addInitScript(probe); return c; } } };
let { table, dm, phones } = await startGame(t, { players: ['Ana'] });
const [ana] = phones;
await makePlace(dm, { kind: where === 'inn' ? 'Building' : 'Village' });
await dm.getByTestId('place-name').waitFor();
await addMonster(dm, 'goblin warrior', 'Goblin Warrior');
await dm.getByLabel('Token name').fill('Torva');
await dm.locator('.segmented button', { hasText: 'NPC' }).click();
await dm.getByRole('button', { name: 'Add to the map' }).click();
await dm.getByTestId('token-Torva').waitFor();

// The DM picks the game up on a phone (the same device id: it rejoins).
const url = dm.url();
const saved = await dm.context().storageState();
await dm.context().close();
const dmCtx = await t.browser.newContext({ ...devices['Pixel 7'], storageState: saved });
dm = await dmCtx.newPage();
dm.on('pageerror', (e) => t.errors.push(e.message));
await dm.goto(url);
await dm.getByTestId('dm-game').waitFor();
await dm.getByTestId('tab-world').click();

const pages = { dm, phone: ana, main: table };
for (const p of Object.values(pages)) {
  await p.waitForFunction(() => document.querySelector('[data-painted="yes"]'), null, { timeout: 60000 }).catch(() => {});
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  p.cdp = cdp;
}
await dm.waitForTimeout(2000);

/** A finger on the screen: a tap, or a drag (touch events, as a phone sends them). */
async function touch(p, from, to = null) {
  const send = (type, pts) => p.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  await send('touchStart', [{ x: from.x, y: from.y }]);
  if (to) for (let i = 1; i <= 8; i++) await send('touchMove', [{ x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }]);
  await send('touchEnd', []);
}
/** Taps an element on the map: a real tap where it is on screen and on top, else its events. */
async function tapEl(p, loc) {
  const at = await centre(loc).catch(() => null);
  const vp = p.viewportSize();
  const onTop = at && at.x > 0 && at.y > 0 && at.x < vp.width && at.y < vp.height && (await p.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid]')?.getAttribute('data-testid'), at)) === (await loc.getAttribute('data-testid'));
  if (onTop) await touch(p, at);
  else {
    await loc.dispatchEvent('pointerdown');
    await loc.dispatchEvent('pointerup');
    await loc.dispatchEvent('click');
  }
  return onTop ? 'tap' : 'events';
}
/** The element of `selector` nearest to a token on that page. */
async function nearest(p, selector, token) {
  const i = await p.evaluate(({ selector, token }) => {
    const t = document.querySelector(`[data-testid="token-${token}"]`)?.getBoundingClientRect();
    let best = -1;
    let bestD = Infinity;
    document.querySelectorAll(selector).forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const d = t ? Math.hypot(r.x - t.x, r.y - t.y) : i;
      if (d < bestD) [best, bestD] = [i, d];
    });
    return best;
  }, { selector, token });
  return i < 0 ? null : p.locator(selector).nth(i);
}

const rows = [];
/**
 * Runs one tap. `answers` are [page, JS condition] pairs: the answer has shown when every
 * condition holds (checked on each frame of that page). The time is from the finger touching
 * the screen to the frame the last answer showed in (the clocks of the pages are the same).
 */
async function measure(who, name, act, answers, { from = 'start', budget: allowed = ANSWER } = {}) {
  const p = pages[who];
  await p.waitForTimeout(500);
  const starts = {};
  for (const [k, q] of Object.entries(pages)) starts[k] = await q.evaluate(() => performance.now());
  for (const q of Object.values(pages)) await q.evaluate(() => { window.__ansAt = null; });
  // (from the finger touching the screen; for a drag, from lifting it)
  await p.evaluate((types) => {
    window.__inAt = null;
    const first = () => { window.__inAt ??= Date.now(); };
    for (const type of types) addEventListener(type, first, { capture: true, once: true });
  }, from === 'end' ? ['touchend', 'pointerup', 'mouseup'] : ['touchstart', 'pointerdown', 'mousedown']);
  const profiling = profileName && name === profileName;
  if (profiling) for (const q of Object.values(pages)) { await q.cdp.send('Profiler.enable'); await q.cdp.send('Profiler.setSamplingInterval', { interval: 250 }); await q.cdp.send('Profiler.start'); }
  let how = '';
  let answer = null;
  try {
    const waits = answers.map(([q, cond]) => q.waitForFunction(`(() => { if (${cond}) return (window.__ansAt ??= Date.now()); })()`, null, { polling: 'raf', timeout: 10000 }));
    for (const w of waits) w.catch(() => {});
    how = (await act()) || '';
    const at = await Promise.all(waits.map((w) => w.then((h) => h.jsonValue())));
    answer = Math.max(...at) - (await p.evaluate(() => window.__inAt));
  } catch (e) {
    how = `failed: ${e.message.split('\n')[0]}`;
  }
  await p.waitForTimeout(1500);
  if (profiling) for (const [k, q] of Object.entries(pages)) writeFileSync(`PROFILE-${k}.cpuprofile`, JSON.stringify((await q.cdp.send('Profiler.stop')).profile));
  const frozen = {};
  for (const [k, q] of Object.entries(pages)) frozen[k] = Math.round(await q.evaluate((s) => Math.max(0, ...window.__taps.long.filter((l) => l.at >= s).map((l) => l.ms)), starts[k]));
  const row = { who, name, answer, allowed, ...Object.fromEntries(Object.entries(frozen).map(([k, v]) => [`frozen_${k}`, v])), how };
  rows.push(row);
  console.log(`${who.padEnd(6)} ${name.padEnd(26)} answer ${String(answer ?? '-').padStart(5)} ms   frozen: dm ${String(frozen.dm).padStart(4)}  phone ${String(frozen.phone).padStart(4)}  main ${String(frozen.main).padStart(4)}   ${how}`);
}
const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
/** The token's centre on that page, now (to see it move). */
const at = (p, name) => centre(p.getByTestId(`token-${name}`));
const movedFrom = (name, from) => `(() => { const r = ${q(`[data-testid="token-${name}"]`)}?.getBoundingClientRect(); return r && Math.hypot(r.x + r.width / 2 - ${from.x}, r.y + r.height / 2 - ${from.y}) > 8; })()`;
const deselect = async () => { if (await dm.locator('.selected-head').count()) await dm.getByRole('button', { name: 'Back to all creatures' }).click(); };

// ---- the DM's phone ----
for (const name of ['Ana', 'Goblin Warrior', 'Torva']) {
  await deselect();
  await measure('dm', `select ${name === 'Ana' ? 'character' : name === 'Torva' ? 'NPC' : 'monster'}`, () => tapEl(dm, dm.getByTestId(`token-${name}`)), [[dm, `${q('.selected-head')}?.textContent.includes(${JSON.stringify(name)})`]]);
}
await deselect();
{
  const from = await at(dm, 'Goblin Warrior');
  const size = (await dm.getByTestId('token-Goblin Warrior').boundingBox()).width;
  const mainFrom = await at(table, 'Goblin Warrior').catch(() => null);
  await measure('dm', 'move monster', () => touch(dm, from, { x: from.x + size * 1.2, y: from.y }), [[dm, movedFrom('Goblin Warrior', from)], ...(mainFrom ? [[table, movedFrom('Goblin Warrior', mainFrom)]] : [])], { from: 'end' });
}
{
  const from = await at(dm, 'Ana');
  const size = (await dm.getByTestId('token-Ana').boundingBox()).width;
  const tableFrom = await at(table, 'Ana');
  await measure('dm', 'move character', () => touch(dm, from, { x: from.x, y: from.y + size * 1.2 }), [[dm, movedFrom('Ana', from)], [table, movedFrom('Ana', tableFrom)]], { from: 'end' });
}
await deselect();
if (where === 'village' && (await dm.getByTestId('folk').count())) {
  const folk = await nearest(dm, '[data-testid="folk"]', 'Ana');
  await measure('dm', 'bring someone to life', () => tapEl(dm, folk), [[dm, q('.selected-head')]], { budget: 800 }); // (the server makes the person, and sends the whole place again)
  await deselect();
}
const door = await nearest(dm, '.door', 'Ana');
if (door) {
  const id = await door.getAttribute('data-testid');
  await measure('dm', 'tap a door', () => tapEl(dm, door), [[dm, q('[data-testid="door-card"]')]]);
  const was = id ? await table.getByTestId(id).getAttribute('class').catch(() => '') : '';
  if (id && (await dm.getByTestId('door-card').count())) await measure('dm', 'open/close a door', () => dm.getByTestId('door-open').click(), [[table, `${q(`[data-testid="${id}"]`)}?.getAttribute('class') !== ${JSON.stringify(was)}`]]);
}
{
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('treasure-tool').click();
  // (a chest, barrel, crate or desk drawn on the map, the one nearest the middle of the screen)
  const spot = await dm.evaluate(() => {
    const board = document.querySelector('.map-board');
    const [cx, cy, s, mx, my] = (board?.getAttribute('data-camera') ?? '0,0,1,0,0').split(',').map(Number);
    const r = board.getBoundingClientRect();
    let best = null;
    for (const g of document.querySelectorAll('.map-source .fu-chest, .map-source .fu-barrel, .map-source .fu-crate, .map-source .fu-desk')) {
      const m = /translate\(([-\d.]+)[ ,]([-\d.]+)\)/.exec(g.getAttribute('transform') ?? '');
      if (!m) continue;
      const x = r.left + mx + (Number(m[1]) - cx) * s;
      const y = r.top + my + (Number(m[2]) - cy) * s;
      const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
      if (x > r.left && y > r.top && x < r.right && y < r.bottom && (!best || d < best.d)) best = { x, y, d };
    }
    return best;
  });
  if (spot) await measure('dm', 'tap a chest (treasure)', () => touch(dm, spot), [[dm, q('[data-testid="loot-bar"], .error')]]);
  await dm.getByTestId('treasure-tool').click();
}
const way = await nearest(dm, '.entrance', 'Ana');
if (way) await measure('dm', 'tap a way in', () => tapEl(dm, way), [[dm, q('[data-testid="entrance-card"]')]]);

// ---- the player's phone ----
{
  const from = await at(ana, 'Ana');
  const size = (await ana.getByTestId('token-Ana').boundingBox()).width;
  const tableFrom = await at(table, 'Ana');
  await measure('phone', 'move own token', () => touch(ana, from, { x: from.x + size * 1.2, y: from.y }), [[ana, movedFrom('Ana', from)], [table, movedFrom('Ana', tableFrom)]], { from: 'end' });
}
const pdoor = await nearest(ana, '.door', 'Ana');
if (pdoor) {
  const id = await pdoor.getAttribute('data-testid');
  const was = id ? await ana.getByTestId(id).getAttribute('class').catch(() => '') : '';
  const errors = await ana.locator('.error').count();
  if (id) await measure('phone', 'tap a door', () => tapEl(ana, pdoor), [[ana, `${q(`[data-testid="${id}"]`)}?.getAttribute('class') !== ${JSON.stringify(was)} || document.querySelectorAll('.error').length !== ${errors}`]]);
}
const pway = await nearest(ana, '.entrance', 'Ana');
if (pway) await measure('phone', 'tap a way in', () => tapEl(ana, pway), [[ana, q('[data-testid="entrance-bar"], .error')]]);

if (json) writeFileSync(json, JSON.stringify({ place: where, rows }, null, 1));
if (t.errors.length) console.log('errors on a page:', t.errors.join(' | '));
await browser.close();
const over = rows.filter((r) => (r.answer !== null && r.answer > r.allowed) || Math.max(r.frozen_dm, r.frozen_phone, r.frozen_main) > FROZEN);
if (budget && over.length) {
  console.log(`over the budget (answer ${ANSWER} ms, frozen ${FROZEN} ms): ${over.map((r) => `${r.who} ${r.name}`).join(', ')}`);
  process.exit(1);
}
