// Drawing outdoor maps: a wall the DM draws in a village can be seen on the Main Screen
// and the DM's map; in daylight, the roof of a house right next to the party isn't
// blacked out by the fog; rain doesn't fall inside the house the party walked into.
import { centre, check, makePlace, startGame } from './helpers.mjs';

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

const roofCount = (page) => page.evaluate(() => document.querySelectorAll('[data-roof]').length);

export default async function (t) {
  const { table, dm } = await startGame(t, { players: ['Ana'] });
  await makePlace(dm, { kind: 'Village' });
  await table.locator('.place-village').waitFor();
  await table.getByTestId('fog').waitFor();
  const roofs = await roofCount(table);

  // Ana goes to stand just outside a house (the DM moves her below the nearest ones
  // until she's outside, next to one).
  const houses = await dm.evaluate((at) => {
    const all = [...document.querySelectorAll('[data-roof]')].map((r) => {
      const b = r.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height + 10, d: Math.hypot(b.x + b.width / 2 - at.x, b.y + b.height / 2 - at.y) };
    });
    return all.sort((a, b) => a.d - b.d).slice(0, 6);
  }, await centre(dm.getByTestId('token-Ana')));
  let next = null;
  for (const spot of houses) {
    const from = await centre(dm.getByTestId('token-Ana'));
    await dm.mouse.move(from.x, from.y);
    await dm.mouse.down();
    await dm.mouse.move(spot.x, spot.y, { steps: 10 });
    await dm.mouse.up();
    await table.waitForTimeout(1500);
    if ((await roofCount(table)) !== roofs) continue; // she ended up inside a building
    next = await roofNextTo(table);
    // (within about 15 ft of it)
    if (next && next.gap < next.size * 3) break;
    next = null;
  }
  check(!!next, 'Ana should be standing next to a house');
  const light = await brightness(table, next.at);
  check(light > 50, `the roof next to the party should be seen, not fogged black (brightness ${light.toFixed(0)})`);

  // A wall the DM draws beside Ana, in the open: drawn on the DM's map and the Main Screen.
  check((await dm.locator('.v-lowwall').count()) === 0, 'no low walls before the DM draws one');
  await dm.getByTestId('tab-world').click();
  await dm.getByTestId('edit-map').click();
  await dm.getByTestId('tool-wall').click();
  await dm.waitForTimeout(600); // let the map settle before drawing
  const tok = await centre(dm.getByTestId('token-Ana'));
  await dm.mouse.move(tok.x - 60, tok.y + 25);
  await dm.mouse.down();
  await dm.mouse.move(tok.x + 60, tok.y + 25, { steps: 5 });
  await dm.mouse.up();
  await dm.locator('.v-lowwall').waitFor({ state: 'attached' });
  await dm.getByTestId('edit-done').click();
  await table.locator('.v-lowwall').waitFor({ state: 'attached' });
  const wall = await table.locator('.v-lowwall').boundingBox();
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
