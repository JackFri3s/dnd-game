// Drawing outdoor maps: a wall the DM draws in a village can be seen on the Main Screen
// and the DM's map; in daylight, the roof of a house right next to the party isn't
// blacked out by the fog; rain doesn't fall inside the house the party walked into.
import { centre, check, drag, makePlace, startGame, until } from './helpers.mjs';

/** How bright a page is (0-255) in a small square around a point. */
async function brightness(page, at) {
  const shot = await page.screenshot({ clip: { x: at.x - 6, y: at.y - 6, width: 12, height: 12 } });
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 3;
    return sum / (d.length / 4);
  }, 'data:image/png;base64,' + shot.toString('base64'));
}

/**
 * On a page: the roof nearest to Ana and a point on it a little in from its edge
 * (walking from Ana towards the roof's middle until well inside its outline).
 */
function roofNextTo(page) {
  return page.evaluate(() => {
    const t = document.querySelector('[data-testid="token-Ana"]').getBoundingClientRect();
    const ana = { x: t.x + t.width / 2, y: t.y + t.height / 2 };
    let best = null;
    for (const roof of document.querySelectorAll('[data-roof]')) {
      const outline = roof.querySelector('.v-building-outline');
      if (!outline) continue;
      const m = outline.getScreenCTM().inverse();
      const inside = (x, y) => outline.isPointInFill(new DOMPoint(x, y).matrixTransform(m));
      const b = roof.getBoundingClientRect();
      const mid = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      const len = Math.hypot(mid.x - ana.x, mid.y - ana.y);
      for (let d = 0; d < len; d += 2) {
        const x = ana.x + ((mid.x - ana.x) * d) / len;
        const y = ana.y + ((mid.y - ana.y) * d) / len;
        if (!inside(x, y)) continue;
        const k = Math.min(d + 24, len);
        if (!best || d < best.gap) best = { id: roof.getAttribute('data-roof'), gap: d, at: { x: ana.x + ((mid.x - ana.x) * k) / len, y: ana.y + ((mid.y - ana.y) * k) / len } };
        break;
      }
    }
    return best && { ...best, size: t.width };
  });
}

/** Where the first roof and Ana are on a page, and how many roofs there are. */
const mapSpot = (page) =>
  page.evaluate(() => {
    const r = document.querySelector('[data-roof]').getBoundingClientRect();
    const t = document.querySelector('[data-testid="token-Ana"]').getBoundingClientRect();
    return { roofs: document.querySelectorAll('[data-roof]').length, roof: { x: r.x, y: r.y }, ana: { x: t.x, y: t.y } };
  });

const roofCount = (page) => page.evaluate(() => document.querySelectorAll('[data-roof]').length);

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana'] });
  await makePlace(dm, { kind: 'Village' });
  await table.locator('.place-village').waitFor();
  await table.getByTestId('fog').waitFor();
  const roofs = await roofCount(table);
  // The DM's map comes to Ana (close enough to tap tokens); the DM zooms out a little, to see the houses around her.
  await until(async () => (await dm.getByTestId('token-Ana').boundingBox())?.width > 30, "the DM's map shows Ana up close");
  await centre(dm.getByTestId('token-Ana'));
  const board = await dm.locator('.game-board').boundingBox();
  // (The map may still be settling on the party: scroll again until the zoom holds.)
  await until(async () => {
    if ((await dm.getByTestId('token-Ana').boundingBox())?.width < 25) return true;
    await dm.mouse.move(board.x + board.width / 3, board.y + board.height / 2);
    await dm.mouse.wheel(0, 500);
    return false;
  }, "the DM's map zooms out");
  await centre(dm.getByTestId('token-Ana'));

  // Ana goes to stand just outside a house (the DM moves her below the nearest ones
  // until she's outside, next to one).
  // (the nearest houses are looked up again each time, as the DM's map can move)
  const tried = new Set();
  let next = null;
  for (let i = 0; i < 8 && !next; i++) {
    const from = await centre(dm.getByTestId('token-Ana'));
    const spot = await dm.evaluate(({ at, skip }) => {
      // The nearest house; the spot is just outside its real outline, straight below its middle.
      const all = [...document.querySelectorAll('[data-roof]')]
        .filter((r) => !skip.includes(r.getAttribute('data-roof')) && r.querySelector('.v-building-outline'))
        .map((r) => {
          const b = r.getBoundingClientRect();
          return { r, id: r.getAttribute('data-roof'), mx: b.x + b.width / 2, my: b.y + b.height / 2, bottom: b.y + b.height, d: Math.hypot(b.x + b.width / 2 - at.x, b.y + b.height / 2 - at.y) };
        })
        .filter((h) => h.mx > 40 && h.my > 40 && h.mx < innerWidth - 40 && h.my < innerHeight - 80)
        .sort((p, q) => p.d - q.d);
      const h = all[0];
      if (!h) return null;
      const outline = h.r.querySelector('.v-building-outline');
      const m = outline.getScreenCTM().inverse();
      let y = h.my;
      while (y < h.bottom + 2 && outline.isPointInFill(new DOMPoint(h.mx, y).matrixTransform(m))) y += 2;
      return { id: h.id, x: h.mx, y: Math.min(y + 14, innerHeight - 20) };
    }, { at: from, skip: [...tried] });
    if (!spot) break;
    tried.add(spot.id);
    const before = await mapSpot(table);
    await drag(dm, from, spot, 10);
    // (the Main Screen follows her: wait until its map has moved, or a roof lifted, and settled)
    await table.waitForFunction((was) => {
      const r = document.querySelector('[data-roof]')?.getBoundingClientRect();
      const t = document.querySelector('[data-testid="token-Ana"]')?.getBoundingClientRect();
      return !r || !t || document.querySelectorAll('[data-roof]').length !== was.roofs ||
        Math.hypot(r.x - was.roof.x, r.y - was.roof.y) > 2 || Math.hypot(t.x - was.ana.x, t.y - was.ana.y) > 2;
    }, before, { timeout: 5000 }).catch(() => {}); // (a refused move changes nothing)
    await centre(table.locator('[data-roof]').first());
    if ((await roofCount(table)) !== roofs) continue; // she ended up inside a building
    next = await roofNextTo(table);
    // (within about 15 ft of it)
    const onScreen = next && next.at.x > 8 && next.at.y > 8 && next.at.x < 1272 && next.at.y < 792;
    if (!(next && onScreen && next.gap < next.size * 3)) next = null;
  }
  check(!!next, 'Ana should be standing next to a house');
  // (the fog is drawn again around her new spot)
  let light = 0;
  await until(async () => (light = await brightness(table, next.at)) > 50, 'the roof next to the party should be seen, not fogged black', { timeout: 5000 }).catch((e) => {
    throw new Error(`${e.message} (brightness ${light.toFixed(0)})`);
  });

  // A wall the DM draws beside Ana, in the open: drawn on the DM's map and the Main Screen.
  check((await dm.locator('.v-lowwall').count()) === 0, 'no low walls before the DM draws one');
  // (first the DM brings Ana to the middle of their map, so there's room around her)
  const near = await centre(dm.getByTestId('token-Ana'));
  const mid = await dm.locator('.game-board').boundingBox();
  await drag(dm, { x: near.x - 50, y: near.y }, { x: mid.x + mid.width / 2 - 50, y: mid.y + mid.height / 2 }, 8);
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('edit-map').click();
  await dm.getByTestId('tool-wall').click();
  // (a wall drawn along a fence or a house belongs to it, so try a little further off if so)
  for (const dy of [25, 55, -90]) {
    const tok = await centre(dm.getByTestId('token-Ana'));
    // (kept on the visible map, clear of the side panel)
    const free = await dm.evaluate(() => {
      const b = document.querySelector('.game-board').getBoundingClientRect();
      const side = [...document.querySelectorAll('.side-panel, aside')].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.left > b.left + 100);
      return { left: b.left + 20, right: Math.min(b.right, ...side.map((r) => r.left)) - 20 };
    });
    const x0 = Math.max(free.left, Math.min(tok.x - 60, free.right - 120));
    await drag(dm, { x: x0, y: tok.y + dy }, { x: x0 + 120, y: tok.y + dy }, 5);
    const drawn = await dm.locator('.v-lowwall').first().waitFor({ state: 'attached', timeout: 3000 }).then(() => true, () => false);
    if (drawn) break;
  }
  await dm.locator('.v-lowwall').first().waitFor({ state: 'attached' });
  await dm.getByTestId('edit-done').click();
  await table.locator('.v-lowwall').first().waitFor({ state: 'attached' });
  const wall = await table.locator('.v-lowwall').first().boundingBox();
  check(!!wall && Math.max(wall.width, wall.height) > 20, 'the wall should be drawn on the Main Screen');

  // Rain: everywhere while the party is outside; not inside the house they walk into.
  await dm.getByTestId('tab-world').click();
  await dm.locator('select').filter({ hasText: 'Clear' }).selectOption({ label: 'Rain' });
  await table.locator('.weather-rain').waitFor({ state: 'attached' });
  check(!((await table.locator('.weather-rain').getAttribute('style')) ?? '').includes('mask'), 'outside, rain falls everywhere');
  await dm.getByRole('button', { name: 'Walk in' }).first().click();
  await table
    .waitForFunction(() => (document.querySelector('.weather-rain')?.getAttribute('style') ?? '').includes('mask'), null, { timeout: 5000 })
    .catch(() => check(false, 'the rain should leave out the house the party is in'));
}
