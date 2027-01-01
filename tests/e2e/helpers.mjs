// Helpers for the browser tests: start a game with a Main Screen, a DM and players, and
// wait for what is really on the screen instead of waiting a fixed time.

import { devices } from 'playwright';

export class Check extends Error {}

/** Fails the test with a readable message when `ok` is false. */
export function check(ok, message) {
  if (!ok) throw new Check(message);
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Asks `fn` again and again until it gives something truthy (and returns that), or fails
 * the test with `message` after `timeout` ms. For conditions a locator can't wait for.
 */
export async function until(fn, message, { timeout = 10000, every = 100 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Check(`${message} (waited ${timeout / 1000} s)`);
    await pause(every);
  }
}

/**
 * For checks that something does NOT show up: there's nothing to wait for, so give the
 * screens a moment in which it would (wrongly) have arrived.
 */
export const quietFor = (page, ms = 500) => page.waitForTimeout(ms);

/**
 * Math.random on every test page gives the same numbers each run (the seed comes from the
 * test's name), so random villages, travel rolls and made-up people are the same every
 * time and a test can't pass or fail on luck. Dice rolled by the server stay random.
 */
function seededRandom(seed) {
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** A new browser window (its own device: own storage, own player id). */
export async function device(t, opts) {
  // SHOT_SCALE: sharper windows for screenshots people will look at.
  const scale = process.env.SHOT_SCALE && !opts?.deviceScaleFactor && !opts?.isMobile ? { deviceScaleFactor: Number(process.env.SHOT_SCALE) } : {};
  const context = await t.browser.newContext({ ...opts, ...scale });
  if (t.seed !== undefined) await context.addInitScript(seededRandom, t.seed);
  const page = await context.newPage();
  page.on('pageerror', (e) => t.errors.push(`${e.message}`));
  page.on('dialog', (d) => d.accept());
  return page;
}

export const phone = () => ({ ...devices['iPhone 13'] });

/** A Main Screen showing a new game; returns it with the game's code. */
export async function mainScreen(t) {
  const table = await device(t, { viewport: { width: 1280, height: 800 } });
  await table.goto(t.base + '/table');
  const code = (await table.getByTestId('room-code').textContent()).trim();
  return { table, code };
}

/** A player's phone joins the game with that code (in the lobby, or the game if it started). */
export async function joinAsPlayer(t, page, code, name) {
  await page.goto(t.base + '/join?code=' + code);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join as a player' }).click();
}

/** This device was last in its game that long ago. Leaves it on the Settings page: open the game's page next. */
export async function awayFor(t, page, minutes) {
  // (leaving the game's page notes the time once more, so that comes first)
  await page.goto(t.base + '/settings');
  await page.evaluate((ms) => {
    for (const key of ['dnd.session.player', 'dnd.session.dm']) {
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved) localStorage.setItem(key, JSON.stringify({ ...saved, at: saved.at - ms }));
    }
  }, minutes * 60_000);
}

/**
 * A Main Screen with a new game, a DM with a new campaign (none if `campaign` is null), and
 * players who joined. Each player gets a simple character, or the one described in
 * `characters` (same order as `players`, see makeCharacter). Returns once the DM has
 * started the campaign (unless start is false: then nobody has a character yet).
 */
export async function startGame(t, { campaign = 'Test campaign', players = ['Ana'], characters = [], start = true } = {}) {
  const { table, code } = await mainScreen(t);
  const dm = await device(t, { viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  await dm.goto(t.base + '/dm?code=' + code);
  await dm.getByLabel('Your name').fill('DM');
  await dm.getByRole('button', { name: 'Join as Dungeon Master' }).click();
  if (campaign !== null) {
    await dm.getByLabel('New campaign name').fill(campaign);
    await dm.getByRole('button', { name: 'Create' }).click();
    await dm.getByTestId('campaign-name').waitFor();
  }
  const phones = [];
  for (const name of players) {
    const p = await device(t, phone());
    await joinAsPlayer(t, p, code, name);
    phones.push(p);
  }
  if (start) {
    // A player is on the map only once they have a character.
    for (const [i, p] of phones.entries()) await makeCharacter(p, players[i], characters[i]);
    await dm.getByTestId('start-campaign').click();
    await dm.getByTestId('dm-game').waitFor();
    for (const p of phones) await p.getByTestId('player-game').waitFor();
  }
  return { table, dm, phones, code };
}

/**
 * A player enters a character by hand in the lobby: by default a level 1 human fighter.
 * `abilities` are scores by name ({ Wisdom: 16 }), `items` and `spells` are [search, name]
 * pairs picked from the lists, `extra` fills in anything else before saving.
 */
export async function makeCharacter(p, name, { cls = 'fighter', level = 1, hp = 12, species = 'human', abilities = {}, items = [], spells = [], gold, extra } = {}) {
  await p.getByTestId('create-character').click();
  await p.getByTestId('choose-editor').click();
  await p.getByLabel('Name', { exact: true }).fill(name);
  await p.getByLabel('Class', { exact: true }).selectOption(cls);
  await p.getByLabel('Level', { exact: true }).fill(String(level));
  await p.getByLabel('Species', { exact: true }).selectOption(species);
  for (const [ability, score] of Object.entries(abilities)) await p.getByLabel(ability, { exact: true }).fill(String(score));
  await p.getByLabel('Max HP').fill(String(hp));
  if (gold !== undefined) await p.getByLabel('Gold', { exact: true }).fill(String(gold));
  for (const [query, item] of items) {
    await p.getByLabel('Add item').fill(query);
    await p.getByRole('button', { name: `+ ${item}`, exact: true }).click();
  }
  for (const [query, spell] of spells) {
    await p.getByLabel('Add spell').fill(query);
    // (the chip reads "+ Name L1" or "+ Name cantrip")
    await p.locator('.chip').filter({ hasText: new RegExp(`^\\+ ${spell} (L\\d|cantrip)$`) }).click();
  }
  await extra?.();
  await p.getByTestId('save-character').click();
  await p.getByTestId('my-character').waitFor();
}

/** The DM adds a monster from the rules by its exact name, and waits for it on the DM's map. */
export async function addMonster(dm, query, name) {
  await dm.getByTestId('tab-add').click();
  await dm.getByLabel('Search monsters').fill(query);
  await dm.locator('.list li').filter({ has: dm.locator('strong', { hasText: new RegExp(`^${name}$`) }) }).getByRole('button', { name: /^Add/ }).click();
  await dm.getByTestId(`token-${name}`).waitFor();
}

/**
 * Centre of an element on the page, once it has stopped moving: maps glide to a new view
 * (following a token, a new place), and a tap on a spot that's still sliding misses.
 * (It takes three looks, and on a busy machine one look can take seconds: hence the long wait.)
 */
export async function centre(locator) {
  let last = null;
  let still = 0;
  const b = await until(async () => {
    const box = await locator.boundingBox();
    if (box && last && Math.abs(box.x - last.x) < 0.5 && Math.abs(box.y - last.y) < 0.5 && Math.abs(box.width - last.width) < 0.5) still++;
    else still = 0;
    last = box;
    return still >= 2 && box;
  }, 'the element should be on screen and stop moving', { every: 60, timeout: 30000 });
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/**
 * Waits for whichever happens first, e.g. whichFirst({ ask: locatorA.waitFor(), done: locatorB.waitFor() }),
 * and returns its name. The others are left to time out quietly.
 */
export function whichFirst(waits) {
  const named = Object.entries(waits).map(([name, p]) => p.then(() => name));
  for (const p of named) p.catch(() => {});
  return Promise.race(named);
}

/** In a fight, on the phone with nothing tapped: opens "More" (who is around, Dash and Dodge, something else). */
export async function openMore(page) {
  const more = page.getByTestId('fight-more');
  await more.waitFor();
  if ((await more.getAttribute('aria-expanded')) === 'false') await more.click();
}

/** In a fight, on the phone: every card the character has ("All my actions and spells"). */
export async function allActions(page) {
  if (await page.getByTestId('fight-all').count()) return;
  if (await page.getByTestId('pick-back').count()) await page.getByTestId('pick-back').click();
  await openMore(page);
  await page.getByTestId('all-actions').click();
  await page.getByTestId('fight-all').waitFor();
}
/** Taps the middle of a token (once the map is still). */
export async function tapToken(page, name) {
  const token = page.getByTestId(`token-${name}`);
  // (a sheet growing over it a moment later moves the map: tapped only once it is free)
  const at = await until(async () => {
    const p = await centre(token);
    const free = await page.evaluate(({ x, y }) => !document.elementFromPoint(x, y)?.closest('.game-controls, .player-top'), p);
    return free && p;
  }, `${name} should be free to tap`);
  await page.mouse.click(at.x, at.y);
}

/** Presses with the mouse at one point and drags to another. */
export async function drag(page, from, to, steps = 8) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

/** Drags a token by (dx, dy) screen pixels, and waits until the map shows it there (snapped to the grid). */
export async function dragToken(page, name, dx, dy) {
  const token = page.getByTestId(`token-${name}`);
  const from = await centre(token);
  const to = { x: from.x + dx, y: from.y + dy };
  await drag(page, from, to, 6);
  const size = (await token.boundingBox()).width;
  return until(async () => {
    const now = await centre(token);
    return Math.hypot(now.x - to.x, now.y - to.y) < size && now;
  }, `${name} should be moved there`);
}

/** Drags one token next to another (dx, dy in screen pixels from it). */
export async function dragNear(page, who, anchor, dx, dy) {
  const from = await centre(page.getByTestId(`token-${who}`));
  const to = await centre(page.getByTestId(`token-${anchor}`));
  return dragToken(page, who, to.x + dx - from.x, to.y + dy - from.y);
}

/** Whether a token is inside the visible part of a page. */
export async function visible(page, name) {
  // (read in one go: a token can go between counting it and measuring it, and measuring would wait for it)
  const box = await page.getByTestId(`token-${name}`).evaluateAll(([e]) => e?.getBoundingClientRect().toJSON());
  const vp = page.viewportSize();
  return !!box && box.x > 0 && box.y > 0 && box.x + box.width < vp.width && box.y + box.height < vp.height;
}

/** On a phone: the chosen weapon or spell card's button, then wait until the map takes a target. */
export async function aim(page) {
  await page.getByTestId('use-action').click();
  await page.locator('.map-board.aiming').waitFor();
}

/** The DM's "Next turn", waiting until the turn really moved on. */
export async function nextTurn(dm) {
  await dm.getByTestId('tab-combat').click();
  const panel = dm.getByTestId('combat-panel');
  const before = await panel.getAttribute('data-turn');
  await dm.getByTestId('next-turn').or(dm.getByTestId('group-end')).click(); // (monsters of one kind end theirs together)
  await until(async () => (await panel.getAttribute('data-turn')) !== before, 'the turn should move on');
}

/** The DM moves the fight on, one turn at a time, until `ready()` is true. */
export async function nextTurnUntil(dm, ready, message, most = 8) {
  for (let i = 0; i < most && !(await ready()); i++) await nextTurn(dm);
  check(await ready(), message);
}

/**
 * On a player's phone: the fight moved on to their turn (the DM presses Next turn). Whose turn it
 * is, is read on the DM's side: the phone hears it a moment later, and asked too early the DM
 * would press on past it. Then the phone has to show it too.
 */
export async function toTurnOf(dm, p) {
  const mine = await p.getByTestId('combat-bar').getAttribute('data-token');
  await dm.getByTestId('tab-combat').click();
  await nextTurnUntil(dm, async () => (await dm.getByTestId('combat-panel').getAttribute('data-now')) === mine, "it should become the player's turn");
  await p.getByTestId('end-turn').waitFor();
}

/**
 * A player ends their turn, and the DM's side has it too: asked too early whose turn it is, it
 * would still be theirs.
 */
export async function endTurn(dm, p) {
  const mine = await p.getByTestId('combat-bar').getAttribute('data-token');
  await p.getByTestId('end-turn').click();
  await p.getByTestId('end-turn').waitFor({ state: 'detached' });
  await until(async () => (await dm.getByTestId('combat-panel').getAttribute('data-now')) !== mine, "the player's turn should be over for the DM too");
}

/** Makes a place from the DM's World tab and takes the party there. */
export async function makePlace(dm, { kind = 'Village', description = '', size } = {}) {
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('world-new').click();
  await dm.locator('[data-testid="new-place-form"] .segmented button', { hasText: kind }).first().click();
  if (size) await dm.locator('[data-testid="new-place-form"] .segmented button', { hasText: size }).click();
  if (description) await dm.getByLabel('Description').fill(description);
  await dm.getByTestId('preview-place').click();
  await dm.getByTestId('place-preview').waitFor();
  await dm.getByTestId('preview-use').click();
}

/**
 * Shapes of the map's drawing on screen. The map is painted on a canvas from a hidden SVG of
 * its drawing (see MapBoard); this finds the elements matching `selector` in that drawing and
 * gives each one's box on screen and, for points on screen, whether they're inside its shape.
 * `group` picks an ancestor to name each shape by (its `attr`), e.g. a roof's data-roof.
 */
export async function drawnShapes(page, selector, { group = null, attr = null, points = [] } = {}) {
  return page.evaluate(
    ({ selector, group, attr, points }) => {
      const board = document.querySelector('.map-board');
      const [cx, cy, s, mx, my] = (board?.getAttribute('data-camera') ?? '0,0,1,0,0').split(',').map(Number);
      const r = board.getBoundingClientRect();
      const toScreen = (x, y) => ({ x: r.left + mx + (x - cx) * s, y: r.top + my + (y - cy) * s });
      const toMap = (x, y) => ({ x: (x - r.left - mx) / s + cx, y: (y - r.top - my) / s + cy });
      const NS = 'http://www.w3.org/2000/svg';
      const tmp = document.createElementNS(NS, 'svg');
      tmp.style.cssText = 'position:absolute;left:0;top:0;width:1px;height:1px;visibility:hidden;overflow:visible';
      document.body.append(tmp);
      const out = [];
      for (const el of document.querySelectorAll(`.map-source ${selector}`)) {
        const copy = el.cloneNode(false);
        copy.removeAttribute('class');
        tmp.append(copy);
        const b = copy.getBBox();
        const a = toScreen(b.x, b.y);
        const z = toScreen(b.x + b.width, b.y + b.height);
        const inside = points.map((p) => {
          const m = toMap(p.x, p.y);
          return copy.isPointInFill ? copy.isPointInFill(new DOMPoint(m.x, m.y)) : false;
        });
        out.push({ id: group ? el.closest(group)?.getAttribute(attr) ?? null : null, box: { x: a.x, y: a.y, width: z.x - a.x, height: z.y - a.y }, inside });
      }
      tmp.remove();
      return out;
    },
    { selector, group, attr, points },
  );
}
