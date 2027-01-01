// The living map (board/living/): with art the village comes alive, and the switch in Settings
// stills it. A made-up atlas and ground stand in for the packs' art, as in 37-art. (A computer
// without a graphics card soon stills it by itself, so what it has been is kept, not only what it is.)
import { check, makePlace, startGame, until } from './helpers.mjs';

const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const index = {
  version: 1,
  credit: 'Art',
  ppu: 64,
  atlases: ['atlas-0-test.webp'],
  sprites: [{ a: 0, x: 0, y: 0, w: 1, h: 1, u: 1, fw: 1, fh: 1, cx: 0, cy: 0 }],
  things: { tree: [0], 'tree-small': [0] },
  textures: { grass: { file: 'tex-test.webp', w: 5, h: 5 } },
};

export default async function (t) {
  const browser = {
    newContext: async (opts) => {
      const context = await t.browser.newContext(opts);
      await context.addInitScript(() => {
        localStorage.setItem('dnd.art', 'local');
        window.__living = [];
        new MutationObserver((changes) => changes.forEach((c) => window.__living.push(c.target.dataset.living))).observe(document, { subtree: true, attributeFilter: ['data-living'] });
      });
      await context.route('**/api/art/**', (route) =>
        /index(-\d+)?\.json$/.test(route.request().url())
          ? route.fulfill({ contentType: 'application/json', body: JSON.stringify(index) })
          : route.fulfill({ contentType: 'image/png', body: Buffer.from(PICTURE, 'base64') }),
      );
      return context;
    },
  };
  const { table, dm } = await startGame({ ...t, browser }, { players: [] });
  await makePlace(dm, { kind: 'Village' });
  const lived = () => table.evaluate(() => window.__living.includes('yes'));
  await until(lived, 'the village comes alive');

  const url = table.url();
  const pick = async (choice) => {
    await table.goto(t.base + '/settings');
    await table.getByTestId(`living-${choice}`).click();
    check((await table.getByTestId(`living-${choice}`).getAttribute('aria-checked')) === 'true', `${choice} is chosen`);
    await table.goto(url);
    await table.locator('[data-painted="yes"]').waitFor();
    await until(async () => (await table.locator('.art-spots use').count()) > 0, 'the art is there');
  };
  await pick('off');
  await table.locator('[data-living="no"]').waitFor();
  check(!(await lived()), 'switched off, it stays still');
  await pick('on');
  await until(lived, 'switched on, it comes alive again');
}
