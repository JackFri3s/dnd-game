// How quickly the map answers a tap, on the DM's phone, a player's phone and the Main Screen,
// all three with the processor slowed 4x (a mid-range phone).
//
//   node scripts/tap-speed.mjs --base http://localhost:4199 [--place village|inn] [--json FILE] [--budget]
//   node scripts/tap-speed.mjs --base http://localhost:4199 --compare http://localhost:4198 [--pairs N]
//
// For each kind of tap (selecting a character, a monster, an NPC or someone in the scenery,
// moving a token, doors, chests, ways in) it gives:
//   answer  ms from the tap until its answer shows on the device that tapped (a card, the token
//           where it was dropped, the door opening on the Main Screen)
//   frozen  the longest stretch each device was busy (no frames, no taps) in the 1.5 s after it
// --compare URL is the check: N runs of that build (main) and N of this one, taking turns, judged
// on their medians (scripts/tap-judge.ts). What looks slower gets a second look before it fails (exit 1).
// About 4 minutes a run. The medians of both are printed, so a slow creep over releases shows.
// --budget fails (exit 1) when, in one run, an answer never comes or takes over ANSWER ms, or a
// device freezes for over FROZEN ms: a single run swings too much to be the check.
// --profile NAME saves CPU profiles of that tap.
// Needs `npm run build` and a server running (with the packs' art in art-build/ the map has it, as
// on the live site: the taps start once it is loaded and painted).
import { chromium, devices } from 'playwright';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addMonster, centre, makePlace, openMore, startGame } from '../tests/e2e/helpers.mjs';
import { medians, slower } from './tap-judge.ts';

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
// --only TEXT: just the taps with TEXT in their name (a quick look at one of them)
const only = opt('only', '');

const other = opt('compare', null);
if (other) process.exit(compare(other, Number(opt('pairs', 5))));

/** Runs this script against both builds, taking turns, and judges. The exit code. */
function compare(main, pairs) {
  const dir = mkdtempSync(join(tmpdir(), 'taps-'));
  const all = { main: [], this: [] };
  const look = (n) => {
    const got = { main: [], this: [] };
    for (let i = 0; i < n; i++)
      for (const [which, url] of [['main', main], ['this', base]]) {
        const file = join(dir, `${which}-${all[which].length}.json`);
        const done = spawnSync(process.execPath, [import.meta.filename, '--base', url, '--place', where, '--json', file], { encoding: 'utf8' });
        if (done.status !== 0) throw new Error(`a run against ${url} failed:\n${done.stdout}${done.stderr}`);
        const run = JSON.parse(readFileSync(file, 'utf8'));
        got[which].push(run);
        all[which].push(run);
        console.log(`run ${all[which].length} of ${which} done`);
      }
    return got;
  };
  const first = look(pairs);
  let failed = slower(first.main, first.this);
  if (failed.length) {
    console.log(`looks slower: ${failed.join(', ')}. A second look, 3 more runs each.`);
    const second = look(3);
    const again = slower(second.main, second.this);
    failed = failed.filter((k) => again.includes(k));
  }
  const [was, is] = [medians(all.main), medians(all.this)];
  console.log(`\nmedians (ms)${' '.repeat(34)}main  this`);
  for (const [key, ms] of was) console.log(`${key.padEnd(44)} ${String(Math.round(ms)).padStart(5)} ${String(Math.round(is.get(key) ?? NaN)).padStart(5)}`);
  if (json) writeFileSync(json, JSON.stringify(all, null, 1));
  console.log(failed.length ? `\nSLOWER than main: ${failed.join(', ')}` : '\nNot slower than main.');
  return failed.length ? 1 : 0;
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
/** Every page keeps its long tasks (the browser's own measure of "busy, can't answer"). */
function probe() {
  const P = (window.__taps = { long: [] });
  addEventListener('DOMContentLoaded', () => {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => P.long.push({ at: e.startTime, ms: e.duration }))).observe({ type: 'longtask' });
  });
  // What the answers are looked for with, on every frame: everywhere but in the map's hidden drawing.
  // (Looking through that too, twenty thousand shapes in a town, slowed the page down more than the game did.)
  let board = null;
  window.__all = (sel) => {
    if (!board?.isConnected) board = document.querySelector('.map-board');
    if (!board) return [...document.querySelectorAll(sel)];
    const found = [...board.querySelector(':scope > .map-hits').querySelectorAll(sel)];
    for (let n = board; n !== document.body; n = n.parentElement)
      for (const c of n.parentElement.children) if (c !== n) found.push(...(c.matches(sel) ? [c] : []), ...c.querySelectorAll(sel));
    return found;
  };
}
const t = { base, errors: [], seed: 777, log: () => {}, browser: { newContext: async (o) => { const c = await browser.newContext(o); await c.addInitScript(probe); return c; } } };
let { table, dm, phones } = await startGame(t, { players: ['Ana'] });
const [ana] = phones;
await makePlace(dm, where === 'town' ? { kind: 'Town', description: 'a walled town', size: 'Small' } : { kind: where === 'inn' ? 'Building' : 'Village' });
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
  await p.getByTestId('art-credit').first().waitFor({ state: 'attached', timeout: 15000 }).catch(() => {});
}
/** Painted, and nothing being worked out any more, as the hour's shadows, for a few seconds. */
const quiet = (p) => p.waitForFunction(() => document.querySelector('[data-painted="yes"]') && performance.now() - Math.max(0, ...window.__taps.long.map((l) => l.at + l.ms)) > 3000, null, { timeout: 60000, polling: 200 }).catch(() => {});
for (const p of Object.values(pages)) {
  await quiet(p);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  p.cdp = cdp;
}
await dm.waitForTimeout(2000);
// (from here on every device's longest freeze counts, whenever it comes)
const began = {};
for (const [k, p] of Object.entries(pages)) began[k] = await p.evaluate(() => performance.now());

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

/** The doors on the hit layer (the drawing's own doors have no id and take no taps). */
const DOOR = '[data-testid^="door-d"].tappable';
const rows = [];
/**
 * Runs one tap. `answers` are [page, JS condition] pairs: the answer has shown when every
 * condition holds (checked on each frame of that page). The time is from the finger touching
 * the screen to the frame the last answer showed in (the clocks of the pages are the same).
 */
async function measure(who, name, act, answers, { from = 'start' } = {}) {
  if (!name.includes(only)) return;
  const p = pages[who];
  // (the fight has just begun: its camera and panels would be timed with the tap)
  if (name.startsWith('fight:')) for (const q of Object.values(pages)) await quiet(q);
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
  const row = { who, name, answer, ...Object.fromEntries(Object.entries(frozen).map(([k, v]) => [`frozen_${k}`, v])), how };
  rows.push(row);
  console.log(`${who.padEnd(6)} ${name.padEnd(26)} answer ${String(answer ?? '-').padStart(5)} ms   frozen: dm ${String(frozen.dm).padStart(4)}  phone ${String(frozen.phone).padStart(4)}  main ${String(frozen.main).padStart(4)}   ${how}`);
}
const q = (sel) => `window.__all(${JSON.stringify(sel)})[0]`;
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
  const first = await nearest(dm, '[data-testid="folk"]', 'Ana');
  await measure('dm', 'ring someone tapped', () => tapEl(dm, first), [[dm, q('.folk.waking, .selected-head')]]);
  await deselect();
  const folk = await nearest(dm, '[data-testid="folk"]', 'Ana');
  await measure('dm', 'bring someone to life', () => tapEl(dm, folk), [[dm, q('.selected-head')]]);
  await deselect();
}
// (a door the Main Screen shows too, where opening it is seen: not one under a roof)
const shown = new Set(await table.locator('[data-testid^="door-d"]').evaluateAll((els) => els.map((e) => e.dataset.testid)));
const nearDoor = await nearest(dm, [...shown].map((id) => `[data-testid="${id}"].tappable`).join(',') || DOOR, 'Ana');
if (nearDoor) {
  // (from here on by its own id: looking through that long list costs the page a second by itself)
  const id = await nearDoor.getAttribute('data-testid');
  const door = dm.locator(`[data-testid="${id}"].tappable`);
  await measure('dm', 'tap a door', () => tapEl(dm, door), [[dm, q('[data-testid="door-card"]')]]);
  const was = id ? await table.getByTestId(id).getAttribute('class').catch(() => '') : '';
  if (id && (await dm.getByTestId('door-card').count())) await measure('dm', 'open/close a door', () => dm.getByTestId('door-open').click(), [[table, `${q(`[data-testid="${id}"]`)}?.getAttribute('class') !== ${JSON.stringify(was)}`]]);
}
const chest = await nearest(dm, '.container-hit', 'Ana');
if (chest) await measure('dm', 'tap a chest', () => tapEl(dm, chest), [[dm, q('[data-testid="loot-bar"]')]]);
const way = await nearest(dm, '.entrance', 'Ana');
if (way) await measure('dm', 'tap a way in', () => tapEl(dm, way), [[dm, q('[data-testid="entrance-card"]')]]);

// ---- the player's phone ----
{
  const from = await at(ana, 'Ana');
  const size = (await ana.getByTestId('token-Ana').boundingBox()).width;
  const tableFrom = await at(table, 'Ana');
  await measure('phone', 'move own token', () => touch(ana, from, { x: from.x + size * 1.2, y: from.y }), [[ana, movedFrom('Ana', from)], [table, movedFrom('Ana', tableFrom)]], { from: 'end' });
}
const pdoor = await nearest(ana, DOOR, 'Ana');
if (pdoor) {
  const id = await pdoor.getAttribute('data-testid');
  const was = id ? await ana.getByTestId(id).getAttribute('class').catch(() => '') : '';
  const errors = await ana.locator('.error').count();
  if (id) await measure('phone', 'tap a door', () => tapEl(ana, pdoor), [[ana, `${q(`[data-testid="${id}"]`)}?.getAttribute('class') !== ${JSON.stringify(was)} || window.__all('.error').length !== ${errors}`]]);
}
const pway = await nearest(ana, '.entrance', 'Ana');
if (pway) {
  // (the refusal of the door before this goes first: it would look like an answer)
  await ana.locator('.error').first().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
  const errors = await ana.locator('.error').count();
  await measure('phone', 'tap a way in', () => tapEl(ana, pway), [[ana, `${q('[data-testid="entrance-bar"]')} || window.__all('.error').length > ${errors}`]]);
}

// ---- a turn in a fight, on the player's phone: tap an enemy, attack it, tap the ground ----
await dm.getByRole('button', { name: 'Back to all creatures' }).click({ timeout: 2000 }).catch(() => {});
await dm.getByTestId('tab-combat').dispatchEvent('click');
await dm.getByTestId('start-combat').dispatchEvent('click');
await ana.getByTestId('roll-initiative').dispatchEvent('click');
await dm.waitForTimeout(1500);
await dm.getByTestId('begin-combat').dispatchEvent('click');
for (let i = 0; i < 8 && !(await ana.getByTestId('end-turn').count()); i++) {
  await dm.getByTestId('next-turn').dispatchEvent('click');
  await dm.waitForTimeout(1500);
}
if (await ana.getByTestId('end-turn').count()) {
  // (off the screen or under a button after all the moving above: the row of faces instead)
  const free = await ana.evaluate(() => { const e = document.querySelector('[data-testid="token-Goblin Warrior"]'); const r = e?.getBoundingClientRect(); return !!r && !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[data-testid="token-Goblin Warrior"]'); });
  if (!free && (await ana.getByTestId('fight-more').count())) await openMore(ana);
  const foe = ana.getByTestId(free ? 'token-Goblin Warrior' : 'near-Goblin Warrior');
  if (await foe.count()) {
    await measure('phone', 'fight: tap an enemy', () => tapEl(ana, foe), [[ana, q('[data-testid="move-list"] .move-card')]]);
    await ana.getByTestId('pick-back').dispatchEvent('click');
  }
  const size = (await ana.getByTestId('token-Ana').boundingBox()).width;
  // (bare ground beside her, and the furthest in sight, where she mostly can't get to: not a door,
  // a chest, a creature or a way out, which answer in their own way)
  const ground = async (far) => ana.evaluate(({ own, size, far }) => {
    const spots = [];
    for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) if (dx || dy) spots.push({ x: own.x + dx * size * 1.1, y: own.y + dy * size * 1.1, d: Math.hypot(dx, dy) });
    const bare = (p) => { const e = document.elementFromPoint(p.x, p.y); return !!e?.closest('.map-board') && !e.closest('.map-hits'); };
    return spots.filter(bare).sort((a, b) => (far ? b.d - a.d : a.d - b.d))[0];
  }, { own: await at(ana, 'Ana'), size, far });
  for (const [name, far] of [['tap the ground', false], ['tap far ground', true]]) {
    const spot = await ground(far);
    await measure('phone', `fight: ${name}`, () => touch(ana, spot), [[ana, q('[data-testid="pick-title"]')]]);
    await ana.getByTestId('pick-back').dispatchEvent('click', {}, { timeout: 2000 }).catch(() => {});
  }
  // (how far she reaches, painted round her, and who can be chosen)
  if (await ana.getByTestId('fight-more').count()) await openMore(ana);
  await ana.getByTestId('all-actions').dispatchEvent('click');
  await measure('phone', 'fight: choose Shove', () => ana.getByTestId('action-shove').dispatchEvent('pointerdown').then(() => ana.getByTestId('action-shove').dispatchEvent('click')), [[ana, q('[data-testid="local-highlight"]')]]);
}

const longest = {};
for (const [k, p] of Object.entries(pages)) longest[k] = Math.round(await p.evaluate((s) => Math.max(0, ...window.__taps.long.filter((l) => l.at >= s).map((l) => l.ms)), began[k]));
console.log(`longest freeze: ${Object.entries(longest).map(([k, ms]) => `${k} ${ms}`).join('  ')}`);
if (json) writeFileSync(json, JSON.stringify({ place: where, rows, longest }, null, 1));
if (t.errors.length) console.log('errors on a page:', t.errors.join(' | '));
await browser.close();
const over = rows.filter((r) => r.answer === null || r.answer > ANSWER || Math.max(r.frozen_dm, r.frozen_phone, r.frozen_main) > FROZEN);
if (budget && over.length) {
  console.log(`over the budget (answer ${ANSWER} ms, frozen ${FROZEN} ms): ${over.map((r) => `${r.who} ${r.name}`).join(', ')}`);
  process.exit(1);
}
