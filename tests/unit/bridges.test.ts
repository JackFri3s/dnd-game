// Bridges in villages and towns: one for each place a road crosses the river, going straight
// over it (never lying along the water), and never two touching or on top of each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { distToSegment, segmentGap } from '../../shared/shapes.ts';
import type { Feature, Place } from '../../shared/places.ts';

type P = { x: number; y: number };
type Bridge = Extract<Feature, { t: 'bridge' }>;
const ctx = (size: Place['context']['size'], description: string): Place['context'] => ({ description, mood: '', size, level: 3 });

/** Where two segments cross, if they do. */
function crossAt(a: P, b: P, c: P, d: P): P | null {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (!den) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } : null;
}

function checkBridges(label: string, features: Feature[]) {
  const bridges = features.filter((f): f is Bridge => f.t === 'bridge');
  for (let i = 0; i < bridges.length; i++)
    for (let j = 0; j < i; j++) {
      const p = bridges[i];
      const q = bridges[j];
      const gap = segmentGap(p.a, p.b, q.a, q.b);
      assert.ok(gap > (p.w + q.w) / 2, `${label}: bridges ${j} and ${i} touch (gap ${gap.toFixed(2)})`);
    }
  const water = features.find((f) => f.t === 'water');
  if (!water || water.t !== 'water') return 0;
  const river = water.pts;
  const decks = bridges.filter((b) => b.w > 2); // (not the docks' piers)
  let crossings = 0;
  for (const road of features)
    if (road.t === 'road')
      for (let i = 0; i < road.pts.length - 1; i++)
        for (let j = 0; j < river.length - 1; j++) {
          const x = crossAt(road.pts[i], road.pts[i + 1], river[j], river[j + 1]);
          if (!x) continue;
          crossings++;
          assert.ok(decks.some((b) => distToSegment(x, b.a, b.b) < b.w / 2 + 0.05), `${label}: a road crosses the river at ${x.x.toFixed(1)},${x.y.toFixed(1)} without a bridge`);
        }
  for (const b of decks) {
    // Straight over: across the river where the bridge's middle is, not along it.
    const m = { x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 };
    let best = Infinity;
    let sin = 1;
    for (let j = 0; j < river.length - 1; j++) {
      const d = distToSegment(m, river[j], river[j + 1]);
      if (d >= best) continue;
      best = d;
      sin = Math.abs(Math.sin(Math.atan2(b.b.y - b.a.y, b.b.x - b.a.x) - Math.atan2(river[j + 1].y - river[j].y, river[j + 1].x - river[j].x)));
    }
    assert.ok(sin > 0.7, `${label}: a bridge lies along the river (sin ${sin.toFixed(2)})`);
  }
  return crossings;
}

test('bridges: one straight across at each crossing, never two touching (many villages and towns)', () => {
  let crossings = 0;
  const seeds = [12, 35, 53, ...Array.from({ length: 21 }, (_, i) => i * 7919 + 5)];
  for (const seed of seeds)
    for (const size of ['small', 'medium', 'large'] as const) {
      const place = generatePlace('village', seed, ctx(size, 'a fishing village by a river'));
      crossings += checkBridges(`village ${size} ${seed}`, place.features);
    }
  for (const seed of seeds.slice(0, 6)) {
    const place = generatePlace('town', seed, ctx('medium', 'a river town with docks'));
    crossings += checkBridges(`town ${seed}`, place.features);
  }
  assert.ok(crossings > 60, `roads should cross rivers often enough to test (${crossings})`);
});

test('bridges by what they carry: roads on planks, a footpath now and then on a narrow log bridge; the kind survives a save', async () => {
  let logs = 0;
  let fords = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const place = generatePlace('village', seed, ctx('medium', ''));
    const water = place.features.find((f) => f.t === 'water');
    if (!water || water.t !== 'water') continue;
    if (water.bits?.some((b) => b.k === 'ford')) fords++;
    for (const b of place.features.filter((f): f is Bridge => f.t === 'bridge')) {
      if (b.kind !== 'log') {
        assert.equal(b.kind, undefined, `village ${seed}: plank bridges keep the old shape`);
        continue;
      }
      logs++;
      assert.ok(b.w < 2, `village ${seed}: a footbridge ${b.w} wide`);
      // (from bank to bank, across the water)
      const m = { x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 };
      for (const p of [b.a, b.b]) assert.ok(distToSegmentOf(p, water.pts) > water.w / 2, `village ${seed}: a footbridge's end in the water`);
      assert.ok(distToSegmentOf(m, water.pts) < 1, `village ${seed}: a footbridge not over the water`);
      // (only footpaths come to it, never a road)
      for (const r of place.features) if (r.t === 'road' && !r.path) assert.ok(distToSegmentOf(m, r.pts) > 3, `village ${seed}: a road over a footbridge`);
    }
    // Generated the same each time.
    assert.deepEqual(generatePlace('village', seed, ctx('medium', '')).features.filter((f) => f.t === 'bridge'), place.features.filter((f) => f.t === 'bridge'));
  }
  assert.ok(logs > 0, 'no log footbridge anywhere');
  assert.ok(fords > 0, 'no ford left anywhere');
  const { sanitizeFeatures } = await import('../../worker/room/clean.ts');
  const a = { x: 1, y: 1 };
  const b = { x: 6, y: 1 };
  const out = sanitizeFeatures([{ t: 'bridge', a, b, w: 1.6, kind: 'log' }, { t: 'bridge', a, b, w: 3, kind: 'stone' }, { t: 'bridge', a, b, w: 3 }], { w: 20, h: 20 }) as Bridge[];
  assert.equal(out[0].kind, 'log');
  assert.equal(out[1].kind, undefined);
  assert.equal(out[2].kind, undefined);
});

function distToSegmentOf(p: P, pts: P[]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) best = Math.min(best, distToSegment(p, pts[i], pts[i + 1]));
  return best;
}
