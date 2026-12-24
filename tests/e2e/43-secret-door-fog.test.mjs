// A secret door nobody has found: the fog behind its wall is as dark as anywhere else (nothing of
// the passage shines through), and the room stays clear up to its own wall.
import { check, makePlace, startGame, until } from './helpers.mjs';

/** The brightest and darkest pixel (0-255) in a box of the map, given in squares. */
async function range(page, x, y, w, h) {
  const clip = await page.locator('.map-board').evaluate((board, [x, y, w, h]) => {
    const [cx, cy, s, mx, my] = board.getAttribute('data-camera').split(',').map(Number);
    const r = board.getBoundingClientRect();
    return { x: r.left + mx + (x - cx) * s, y: r.top + my + (y - cy) * s, width: w * s, height: h * s };
  }, [x, y, w, h]);
  const shot = await page.screenshot({ clip });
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
    let min = 255;
    let max = 0;
    for (let i = 0; i < d.length; i += 4) {
      const v = (d[i] + d[i + 1] + d[i + 2]) / 3;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    return { min, max };
  }, 'data:image/png;base64,' + shot.toString('base64'));
}

export default async function (t) {
  const { table, dm, phones } = await startGame(t, { players: ['Ana'] });
  // (requests of the test's own on the DM's connection: this very dungeon, and Ana in its first room)
  await dm.evaluate(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      window.__ws = this;
      return send.call(this, data);
    };
  });
  await makePlace(dm, { kind: 'Cave' });
  await table.locator('[data-place="cave"]').waitFor();
  let id = 90000;
  const ask = (type, args) => dm.evaluate((m) => window.__ws.send(JSON.stringify(m)), { id: id++, type, ...args });
  await ask('place:generate', { kind: 'dungeon', seed: 4, context: { description: '', mood: 'peaceful', size: 'medium', level: 1 }, go: true });
  await table.locator('[data-place="dungeon"]').waitFor();
  await ask('door:secret', { doorId: 'd1', secret: true });
  await ask('token:move', { tokenId: 't1', x: 6.5, y: 13.5 });
  // (light, so the room is seen; the wall with the secret door runs along x = 9)
  await phones[0].getByTestId('torch').click();
  await table.getByTestId('fog').waitFor();
  await until(async () => (await range(table, 7.2, 10.5, 1, 1)).max > 60, 'the room is clear near its wall');
  await table.waitForTimeout(1500);
  const behind = await range(table, 9.4, 10.5, 3.5, 4);
  check(behind.max - behind.min < 4, `something shows behind the wall: from ${behind.min.toFixed(1)} to ${behind.max.toFixed(1)}`);
}
