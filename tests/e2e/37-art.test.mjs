// Map art (client/src/art.ts): with art available, the map draws pictures for trees and tokens and
// shows the packs' credit; a screen without art keeps the drawn map. No pack files here: a tiny
// made-up atlas (one green square) is made in a browser and served in place of /api/art/.
import { check, makePlace, startGame, until } from './helpers.mjs';

/** A 64 × 64 WebP with a green disc, drawn by a browser. */
async function fakeAtlas(t) {
  const context = await t.browser.newContext();
  const page = await context.newPage();
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#3a8a3a';
    g.beginPath();
    g.arc(32, 32, 30, 0, Math.PI * 2);
    g.fill();
    return c.toDataURL('image/webp');
  });
  await context.close();
  check(data.startsWith('data:image/webp;base64,'), 'the browser made a WebP');
  return Buffer.from(data.split(',')[1], 'base64');
}

const sprite = { a: 0, x: 0, y: 0, w: 64, h: 64, u: 64, fw: 1, fh: 1, cx: 32, cy: 32 };
const index = {
  version: 1,
  credit: 'Map art and tokens from Forgotten Adventures, www.forgotten-adventures.net',
  ppu: 64,
  atlases: ['atlas-0-test.webp'],
  sprites: [sprite],
  things: { tree: [0], 'tree-small': [0], 'player:human:*': [0], 'monster:goblin-warrior': [0] },
  fx: { file: 'fx-test.webp', w: 64, h: 64, at: {} },
};

export default async function (t) {
  const atlas = await fakeAtlas(t);
  const asked = [];
  // Every window asks for the art as with `?art=local`, and gets the made-up files. Except the
  // DM's (the only one opened with downloads on): it stays without art, to compare.
  const browser = {
    newContext: async (opts) => {
      const context = await t.browser.newContext(opts);
      if (opts?.acceptDownloads) {
        // (a computer with the real art in art-build/ would give it to the DM too)
        await context.route('**/api/art/**', (route) => route.fulfill({ status: 404, body: '' }));
        return context;
      }
      await context.addInitScript(() => localStorage.setItem('dnd.art', 'local'));
      await context.route('**/api/art/**', (route) => {
        const file = new URL(route.request().url()).pathname.split('/').pop();
        asked.push(file);
        if (/^index(-\d+)?\.json$/.test(file)) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(index) });
        if (/^atlas-0-test(\.(sd|hi|lo))?\.webp$/.test(file)) return route.fulfill({ contentType: 'image/webp', body: atlas });
        // (the sheet of the fight's effects fails the first time each device asks for it)
        if (/^fx-/.test(file) && asked.filter((f) => f === file).length > 1) return route.fulfill({ contentType: 'image/webp', body: atlas });
        return route.fulfill({ status: 404, body: '' });
      });
      return context;
    },
  };
  const { table, dm, phones } = await startGame({ ...t, browser }, { players: ['Ana'] });
  const [ana] = phones;
  await makePlace(dm, { kind: 'Village' });
  await table.getByTestId('token-Ana').waitFor();

  // The Main Screen gets the sharpest atlas; the phone (left on Automatic) a lighter level.
  await until(() => asked.includes('atlas-0-test.webp') && asked.some((f) => /^atlas-0-test\.(sd|hi|lo)\.webp$/.test(f)), 'the Main Screen and the phone got their levels');

  // Pictures on the Main Screen: Ana's token and the village's trees, and the credit.
  await table.getByTestId('token-Ana').locator('.token-pic').waitFor();
  await until(async () => (await table.locator('.art-spots use').count()) > 0, 'the trees are pictures');
  check((await table.getByTestId('art-credit').textContent()).includes('Forgotten Adventures'), 'the Main Screen shows the credit');
  // The owner's colour ring and the short name stay on top of the picture.
  check((await table.getByTestId('token-Ana').locator('.token-ring-top').count()) === 1, 'the ring is drawn over the picture');
  check((await table.getByTestId('token-Ana').locator('.token-tag').textContent()).trim().length > 0, 'the token keeps its short name');

  // The phone too.
  await ana.getByTestId('token-Ana').locator('.token-pic').waitFor();
  await ana.getByTestId('art-credit').waitFor();

  // Map quality in Settings: Automatic says what this device gets; Low is used once the map loads again.
  const url = ana.url();
  await ana.goto(t.base + '/settings');
  check((await ana.getByTestId('graphics').textContent()).includes('· now '), 'Automatic says what it picked');
  await ana.getByTestId('graphics-low').click();
  check((await ana.getByTestId('graphics-low').getAttribute('aria-checked')) === 'true', 'Low is chosen');
  check(!(await ana.getByTestId('graphics').textContent()).includes('· now '), 'no Automatic note once a level is chosen');
  await ana.goto(url);
  await ana.getByTestId('token-Ana').locator('.token-pic').waitFor();
  check(asked.includes('atlas-0-test.lo.webp'), 'the phone downloads the low level');

  // The DM's device has no art: the drawn map, exactly as before.
  await dm.getByTestId('token-Ana').waitFor();
  check((await dm.getByTestId('token-Ana').locator('.token-pic').count()) === 0, "the DM's token is the drawn disc");
  check((await dm.locator('.art-spots').count()) === 0, "the DM's trees are drawn");
  check((await dm.getByTestId('art-credit').count()) === 0, 'no credit without art');

  // The effects' pictures are asked for when a fight begins, and again at the next one if that failed.
  const sheets = () => asked.filter((f) => f === 'fx-test.webp').length;
  for (const [n, what] of [[1, 'the first fight asks for the sheet'], [2, 'after a failed download the next fight asks again'], [2, 'once it is there nobody asks any more']]) {
    await dm.getByTestId('tab-combat').click();
    await dm.getByTestId('start-combat').click();
    await table.getByTestId('initiative-bar').waitFor();
    await until(() => sheets() >= n, what);
    await table.waitForTimeout(500);
    check(sheets() === n, `${what} (${sheets()})`);
    await dm.getByTestId('end-fight').click();
    await table.getByTestId('initiative-bar').waitFor({ state: 'detached' });
  }
}
