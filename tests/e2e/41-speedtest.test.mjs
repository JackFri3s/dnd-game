// The hidden map speed test: a phone opens /speedtest (no game, no sign-in), presses Start,
// the three maps (today's, PixiJS, PixiJS tiled) run their gestures (quick run: about 2 s each)
// and the results card shows a row for each map, the device and a verdict. The art packs are
// never asked for.
import { check, device, phone } from './helpers.mjs';

export default async function (t) {
  const page = await device(t, phone());
  const asked = [];
  page.on('request', (r) => asked.push(r.url()));
  await page.goto(t.base + '/speedtest?quick=1');
  await page.getByText('Tests how fast this device draws the map').waitFor();
  await page.getByTestId('speedtest-start').click();
  // Today's map is the game's own map component.
  await page.locator('.map-board [data-place]').waitFor({ timeout: 60000 });
  const card = page.getByTestId('speedtest-results');
  await card.waitFor({ timeout: 180000 });
  const svg = page.getByTestId('speedtest-row-svg');
  const pixi = page.getByTestId('speedtest-row-pixi');
  const tiles = page.getByTestId('speedtest-row-tiles');
  check((await svg.textContent()).includes("Today's map"), 'a row for today\'s map');
  check(/\d+ ms/.test(await svg.textContent()), `today's map has its numbers: ${await svg.textContent()}`);
  // Where the browser has no WebGL, the PixiJS row says so instead of failing.
  const pixiText = await pixi.textContent();
  check(/PixiJS map/.test(pixiText) && (/\d+ ms/.test(pixiText) || /Not supported on this device/.test(pixiText)), `the PixiJS row: ${pixiText}`);
  const tilesText = await tiles.textContent();
  check(/PixiJS, tiled/.test(tilesText) && (/\d+ ms/.test(tilesText) || /Not supported on this device/.test(tilesText)), `the tiled row: ${tilesText}`);
  // Where it ran: the pixel ratio it drew at (at most 2) and its tiles.
  if (/\d+ ms/.test(tilesText)) check(/Drawn at pixel ratio\s*(1(\.\d+)?|2)x/.test(tilesText) && /Map tiles\s*\d+ made/.test(tilesText), `the tiled row's pixel ratio and tiles: ${tilesText}`);
  t.log('results:', (await svg.textContent()).replace(/\s+/g, ' '), '|', pixiText.replace(/\s+/g, ' '), '|', tilesText.replace(/\s+/g, ' '));
  check(/smoothest|About the same|doesn't work/.test(await page.getByTestId('speedtest-verdict').textContent()), 'a verdict');
  check((await card.textContent()).includes('Graphics'), 'the device info');
  // Copy results puts the same numbers on the clipboard as text.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: t.base });
  await page.getByTestId('speedtest-copy').click();
  await page.getByTestId('speedtest-copy').getByText('Copied').waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check(/^Map speed test \(quick run\): /.test(copied) && copied.includes("Today's map: ready") && copied.includes('PixiJS map:') && copied.includes('PixiJS, tiled:'), `copied text: ${copied}`);
  check(!asked.some((u) => u.includes('/api/art') || u.includes('/ws/')), 'no art and no game connection');

  // A phone without WebGL: both PixiJS rows say they aren't supported, the rest still works.
  const old = await device(t, phone());
  await old.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      return /webgl/.test(kind) ? null : get.call(this, kind, ...rest);
    };
  });
  await old.goto(t.base + '/speedtest?quick=1');
  await old.getByTestId('speedtest-start').click();
  await old.getByTestId('speedtest-results').waitFor({ timeout: 120000 });
  check((await old.getByTestId('speedtest-row-pixi').textContent()).includes('Not supported on this device'), 'no WebGL: not supported');
  check((await old.getByTestId('speedtest-row-tiles').textContent()).includes('Not supported on this device'), 'no WebGL: tiled not supported');
  check(/\d+ ms/.test(await old.getByTestId('speedtest-row-svg').textContent()), "today's map still measured");
  check((await old.getByTestId('speedtest-verdict').textContent()).includes("PixiJS doesn't work on this device"), 'the verdict says so');
  check((await old.getByTestId('speedtest-results').textContent()).includes('No WebGL'), 'the graphics line says so');
}
