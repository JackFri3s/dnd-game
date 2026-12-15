// The map speed test (/speedtest): the same town on every device, and the numbers it shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameStats, percentile, resultsText, shortAgent, verdict, type RoundResult } from '../../client/src/speedtest/stats.ts';
import { marketMiddle, speedTestPlace, speedTestState, TOWN_SEED } from '../../client/src/speedtest/town.ts';
import { cappedResolution, splitPath, stepFor } from '../../client/src/speedtest/tilePaint.ts';

const round = (map: RoundResult['map'], more: Partial<RoundResult> = {}): RoundResult => ({
  map,
  supported: true,
  firstDrawMs: 1500,
  fps: 50,
  p95Ms: 30,
  worstMs: 80,
  freezeMs: 200,
  heapMb: 60,
  ...more,
});

test('the speed test town is the Large Town from seed 424242, the same every time', () => {
  const a = speedTestPlace();
  assert.equal(a.seed, TOWN_SEED);
  assert.deepEqual(a.size, { w: 300, h: 215 });
  assert.equal(a.features.filter((f) => f.t === 'building').length, 89);
  assert.ok(a.features.every((f) => f.t !== 'door' || f.id), 'every door has an id, as on the server');
  assert.equal(JSON.stringify(speedTestPlace()), JSON.stringify(a));
});

test('the four tokens stand together in the market square', () => {
  const place = speedTestPlace();
  const state = speedTestState(place);
  const mid = marketMiddle(place);
  assert.equal(state.tokens.length, 4);
  for (const t of state.tokens) assert.ok(Math.abs(t.x - mid.x) <= 1 && Math.abs(t.y - mid.y) <= 1);
  assert.equal(new Set(state.tokens.map((t) => `${t.x},${t.y}`)).size, 4, 'each on a square of its own');
  assert.equal(state.settings.fog, false);
});

test('frame stats: frames a second, the 95th percentile and the worst frame', () => {
  // 95 frames of 16 ms and 5 of 50 ms: 100 frames in 1770 ms.
  const gaps = [...Array(95).fill(16), ...Array(5).fill(50)];
  const s = frameStats(gaps);
  assert.ok(Math.abs(s.fps - 100 / 1.77) < 0.01);
  assert.equal(s.p95Ms, 16);
  assert.equal(s.worstMs, 50);
  assert.equal(frameStats([...Array(94).fill(16), ...Array(6).fill(50)]).p95Ms, 50);
  assert.deepEqual(frameStats([]), { fps: 0, p95Ms: 0, worstMs: 0 });
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2);
  assert.equal(percentile([7], 0.95), 7);
});

test('the verdict needs a clear difference', () => {
  assert.equal(verdict(round('svg'), round('pixi')), 'same');
  assert.equal(verdict(round('svg'), round('pixi', { fps: 52, p95Ms: 28, freezeMs: 190 })), 'same', 'small wobbles do not count');
  assert.equal(verdict(round('svg'), round('pixi', { fps: 59, freezeMs: 40 })), 'pixi');
  assert.equal(verdict(round('svg'), round('pixi', { fps: 30, p95Ms: 60 })), 'svg');
  // Smoother while moving but a much longer pause after: one point each way.
  assert.equal(verdict(round('svg'), round('pixi', { fps: 60, freezeMs: 400 })), 'same');
  assert.equal(verdict(round('svg'), round('pixi', { supported: false })), 'only-svg');
});

test('with three maps, the verdict names the one clearly smoother than both others', () => {
  const svg = round('svg', { fps: 27, p95Ms: 22, freezeMs: 1790 });
  const pixi = round('pixi', { fps: 13, p95Ms: 100, freezeMs: 111 });
  assert.equal(verdict(svg, pixi, round('tiles', { fps: 58, p95Ms: 18, freezeMs: 30 })), 'tiles');
  // Smoother than one but not the other: no clear winner.
  assert.equal(verdict(svg, pixi, round('tiles', { fps: 28, p95Ms: 21, freezeMs: 1700 })), 'same');
  assert.equal(verdict(round('svg'), round('pixi', { fps: 59, freezeMs: 40 }), round('tiles')), 'pixi');
  assert.equal(verdict(round('svg', { fps: 60, freezeMs: 20 }), round('pixi'), round('tiles')), 'svg');
  // Without WebGL neither PixiJS map runs.
  assert.equal(verdict(round('svg'), round('pixi', { supported: false }), round('tiles', { supported: false })), 'only-svg');
  assert.equal(verdict(round('svg'), round('pixi', { supported: false }), round('tiles', { fps: 59, freezeMs: 40 })), 'tiles');
});

test('the tiled map draws at a pixel ratio of at most 2 (1.5 with little memory) and picks tiles near the screen\'s sharpness', () => {
  assert.equal(cappedResolution(2.81, 4), 2);
  assert.equal(cappedResolution(2.81, 2), 1.5);
  assert.equal(cappedResolution(1, 2), 1);
  assert.equal(cappedResolution(3, undefined), 2);
  assert.equal(cappedResolution(2.81, 4, '1.5'), 1.5, 'asked for on the address');
  assert.equal(cappedResolution(2, 4, '3'), 2, 'never above the screen');
  assert.equal(cappedResolution(2.81, 4, 'x'), 2);
  // 40 pixels a square at 2x: 80 screen pixels a square, nearest step 64 (2^6).
  assert.equal(stepFor(40, 2), 6);
  assert.equal(stepFor(8, 1), 4, 'never below 16 pixels a square');
  assert.equal(stepFor(220, 2), 9, 'never above 512');
});

test('paths are cut into shapes with their boxes, holes kept with their shape', () => {
  const d = 'M0,0L10,0L10,10L0,10ZM2,2L4,2L4,4L2,4ZM20,20A1,1 0 0 1 22,20l0,3Z';
  const parts = splitPath(d, 0.5);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].d, 'M0,0L10,0L10,10L0,10ZM2,2L4,2L4,4L2,4Z');
  assert.ok(parts[0].holes);
  assert.deepEqual([parts[0].x0, parts[0].y0, parts[0].x1, parts[0].y1], [-0.5, -0.5, 10.5, 10.5]);
  assert.equal(parts[1].d, 'M20,20A1,1 0 0 1 22,20l0,3Z');
  assert.ok(!parts[1].holes);
  // (an arc may bulge out by its radius; the relative line ends at 22,23)
  assert.deepEqual([parts[1].x0, parts[1].y0, parts[1].x1, parts[1].y1], [18.5, 18.5, 23.5, 23.5]);
  // A shape inside another's box but not inside the shape itself stays a shape of its own.
  assert.equal(splitPath(d, 0, () => false).length, 3);
  assert.equal(splitPath(d, 0, () => false).map((p) => p.d).join(''), d, 'nothing lost');
});

test('short browser names from the user agent', () => {
  assert.equal(
    shortAgent('Mozilla/5.0 (Linux; Android 13; Pixel 6a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'),
    'Chrome 131, Android 13, Pixel 6a',
  );
  assert.equal(shortAgent('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'), 'Chrome 131, Android 10');
  assert.equal(
    shortAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'),
    'Safari 17.5, iPhone iOS 17.5',
  );
  assert.equal(shortAgent('Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36'), 'Samsung Internet 25, Android 14, SM-A146B');
  assert.equal(shortAgent('something else'), 'Browser');
});

test('the copied results have a line per map, the device and the verdict', () => {
  const device = { screen: '390 × 844', dpr: 3, memoryGb: 4, cores: 6, agent: 'Safari 17.5, iPhone iOS 17.5', gpu: 'Apple GPU' };
  const text = resultsText([round('svg'), round('pixi', { supported: false, note: 'Not supported on this device' })], device, 'only-svg');
  assert.match(text, /^Map speed test: PixiJS doesn't work on this device/);
  assert.match(text, /Today's map: ready 1\.5 s, 50 fps moving, 95% of frames under 30 ms, worst 80 ms, pause after a gesture 200 ms, memory 60 MB/);
  assert.match(text, /PixiJS map: Not supported on this device/);
  const three = resultsText(
    [round('svg'), round('pixi', { resolution: 2.81 }), round('tiles', { resolution: 2, tiles: '30 made (40 ms each), up to 20 kept, 24 MB' })],
    device,
    'tiles',
  );
  assert.match(three, /^Map speed test: PixiJS, tiled was smoothest/);
  assert.match(three, /PixiJS map: ready 1\.5 s, .*memory 60 MB, drawn at 2\.81x\n/);
  assert.match(three, /PixiJS, tiled: ready 1\.5 s, .*drawn at 2x, tiles: 30 made \(40 ms each\), up to 20 kept, 24 MB\n/);
  assert.match(text, /Screen 390 × 844 at 3x, memory 4 GB, 6 cores/);
  assert.match(text, /Graphics: Apple GPU/);
});
