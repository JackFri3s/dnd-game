// The map speed test (/speedtest): the same town on every device, and the numbers it shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameStats, percentile, resultsText, shortAgent, verdict, type RoundResult } from '../../client/src/speedtest/stats.ts';
import { marketMiddle, speedTestPlace, speedTestState, TOWN_SEED } from '../../client/src/speedtest/town.ts';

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
  assert.match(text, /Screen 390 × 844 at 3x, memory 4 GB, 6 cores/);
  assert.match(text, /Graphics: Apple GPU/);
});
