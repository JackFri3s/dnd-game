// Drawing outdoor maps: a wall the DM draws in a village can be seen on the Main Screen
// and the DM's map; in daylight, the roof of a house right next to the party isn't
// blacked out by the fog; rain doesn't fall inside the house the party walked into.
import { centre, check, drag, drawnShapes, makePlace, startGame, until } from './helpers.mjs';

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

const OUTLINE = '[data-roof] .v-building-outline';
const roofsOf = (page, points = []) => drawnShapes(page, OUTLINE, { group: '[data-roof]', attr: 'data-roof', points });

/**
 * On a page: the roof nearest to Ana and a point on it a little in from its edge
 * (walking from Ana towards the roof's middle until well inside its outline).
 */
async function roofNextTo(page) {
  const t = await page.getByTestId('token-Ana').boundingBox();
  if (!t) return null;
  const ana = { x: t.x + t.width / 2, y: t.y + t.height / 2 };
  const lines = (await roofsOf(page)).map((roof) => {
    const mid = { x: roof.box.x + roof.box.width / 2, y: roof.box.y + roof.box.height / 2 };
    const len = Math.hypot(mid.x - ana.x, mid.y - ana.y);
    const pts = [];
    for (let d = 0; d < len; d += 2) pts.push({ x: ana.x + ((mid.x - ana.x) * d) / len, y: ana.y + ((mid.y - ana.y) * d) / len });
    return { roof, mid, len, pts };
  });
  const tested = await roofsOf(page, lines.flatMap((l) => l.pts));
  let best = null;
  let offset = 0;
  lines.forEach((l, i) => {
    const k = tested[i].inside.slice(offset, offset + l.pts.length).findIndex(Boolean);
    offset += l.pts.length;
    if (k < 0) return;
    const d = k * 2;
    const far = Math.min(d + 24, l.len);
    if (!best || d < best.gap) best = { id: l.roof.id, gap: d, at: { x: ana.x + ((l.mid.x - ana.x) * far) / l.len, y: ana.y + ((l.mid.y - ana.y) * far) / l.len } };
  });
  return best && { ...best, size: t.width };
}

/** Where the first roof and Ana are on a page, and how many roofs there are. */
async function mapSpot(page) {
  const roofs = await roofsOf(page);
  const t = await page.getByTestId('token-Ana').boundingBox();
  return { roofs: roofs.length, roof: roofs[0] ? { x: roofs[0].box.x, y: roofs[0].box.y } : null, ana: t ? { x: t.x, y: t.y } : null };
}

/** Waits until a page's map holds still (the first roof and Ana stay put). */
async function settled(page) {
  let last = null;
  let still = 0;
  await until(async () => {
    const now = JSON.stringify(await mapSpot(page));
    still = now === last ? still + 1 : 0;
    last = now;
    return still >= 2;
  }, 'the map should stop moving', { every: 80 });
}

const roofCount = (page) => page.evaluate(() => document.querySelectorAll('[data-roof]').length);

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana'] });
  await makePlace(dm, { kind: 'Village' });
  await table.locator('[data-place="village"]').waitFor();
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
    // The nearest house; the spot is just outside its real outline, straight below its middle.
    const vw = dm.viewportSize();
    const houses = (await roofsOf(dm))
      .filter((h) => h.id && !tried.has(h.id))
      .map((h) => ({ id: h.id, mx: h.box.x + h.box.width / 2, my: h.box.y + h.box.height / 2, bottom: h.box.y + h.box.height }))
      .filter((h) => h.mx > 40 && h.my > 40 && h.mx < vw.width - 40 && h.my < vw.height - 80)
      .map((h) => ({ ...h, d: Math.hypot(h.mx - from.x, h.my - from.y) }))
      .sort((p, q) => p.d - q.d);
    let spot = null;
    if (houses[0]) {
      const h = houses[0];
      const pts = [];
      for (let y = h.my; y < h.bottom + 2; y += 2) pts.push({ x: h.mx, y });
      const shape = (await roofsOf(dm, pts)).find((r) => r.id === h.id);
      const out = shape.inside.findIndex((v) => !v);
      const y = out < 0 ? h.bottom + 2 : h.my + out * 2;
      spot = { id: h.id, x: h.mx, y: Math.min(y + 14, vw.height - 20) };
    }
    if (!spot) break;
    tried.add(spot.id);
    const before = await mapSpot(table);
    await drag(dm, from, spot, 10);
    // (the Main Screen follows her: wait until its map has moved, or a roof lifted, and settled)
    await until(async () => {
      const now = await mapSpot(table);
      return !now.roof || !now.ana || now.roofs !== before.roofs || Math.hypot(now.roof.x - before.roof.x, now.roof.y - before.roof.y) > 2 || Math.hypot(now.ana.x - before.ana.x, now.ana.y - before.ana.y) > 2;
    }, 'the Main Screen follows', { timeout: 5000 }).catch(() => {}); // (a refused move changes nothing)
    await settled(table);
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
  const wall = (await drawnShapes(table, '.v-lowwall'))[0]?.box;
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
