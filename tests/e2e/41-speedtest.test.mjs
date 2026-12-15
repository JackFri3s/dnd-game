// The hidden map speed test: a phone opens /speedtest (no game, no sign-in), presses Start, the
// game's map runs its gestures on the Large Town (quick run: about 2 s) and the results card
// shows the numbers, the device and a verdict. The art packs are never asked for.
import { check, device, phone } from './helpers.mjs';

export default async function (t) {
  const page = await device(t, phone());
  const asked = [];
  page.on('request', (r) => asked.push(r.url()));
  await page.goto(t.base + '/speedtest?quick=1');
  await page.getByText('Tests how fast this device draws the map').waitFor();
  await page.getByTestId('speedtest-start').click();
  // It is the game's own map component.
  await page.locator('.map-board [data-place]').waitFor({ timeout: 60000 });
  const card = page.getByTestId('speedtest-results');
  await card.waitFor({ timeout: 180000 });
  const row = await page.getByTestId('speedtest-row').textContent();
  // Where the browser has no WebGL the map can't be drawn, and the row says so.
  const ran = /\d+ ms/.test(row);
  check(ran || /Not supported on this device/.test(row), `the numbers: ${row}`);
  // Where it ran: the pixel ratio it drew at (at most 2) and its tiles.
  if (ran) check(/Drawn at pixel ratio\s*(1(\.\d+)?|2)x/.test(row) && /Map tiles\s*\d+ made/.test(row), `the pixel ratio and tiles: ${row}`);
  t.log('results:', row.replace(/\s+/g, ' '));
  check(/Smooth|Fine|Slow|can't draw/.test(await page.getByTestId('speedtest-verdict').textContent()), 'a verdict');
  check((await card.textContent()).includes('Graphics'), 'the device info');
  // Copy results puts the same numbers on the clipboard as text.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: t.base });
  await page.getByTestId('speedtest-copy').click();
  await page.getByTestId('speedtest-copy').getByText('Copied').waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check(/^Map speed test \(quick run\): /.test(copied) && (!ran || /\nReady [\d.]+ s, \d+ fps moving/.test(copied)), `copied text: ${copied}`);
  check(!asked.some((u) => u.includes('/api/art') || u.includes('/ws/')), 'no art and no game connection');

  // A phone without WebGL: the card says the map can't be drawn, the rest still works.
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
  check((await old.getByTestId('speedtest-row').textContent()).includes('Not supported on this device'), 'no WebGL: not supported');
  check((await old.getByTestId('speedtest-verdict').textContent()).includes("This device can't draw the map"), 'the verdict says so');
  check((await old.getByTestId('speedtest-results').textContent()).includes('No WebGL'), 'the graphics line says so');
}
