import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visibility } from '../../shared/vision.ts';

type Seg = [number, number, number, number];

/** What visibility() gave before it learnt to stop early: every ray tried against every wall. */
function everyWall(o: { x: number; y: number }, segs: Seg[], radius: number) {
  const hit = (dx: number, dy: number, [x1, y1, x2, y2]: Seg) => {
    const sx = x2 - x1;
    const sy = y2 - y1;
    const den = dx * sy - dy * sx;
    if (Math.abs(den) < 1e-12) return Infinity;
    const t = ((x1 - o.x) * sy - (y1 - o.y) * sx) / den;
    const u = ((x1 - o.x) * dy - (y1 - o.y) * dx) / den;
    return t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9 ? t : Infinity;
  };
  const close = segs.filter(([x1, y1, x2, y2]) => Math.max(x1, x2) >= o.x - radius && Math.min(x1, x2) <= o.x + radius && Math.max(y1, y2) >= o.y - radius && Math.min(y1, y2) <= o.y + radius);
  const angles: number[] = [];
  for (let k = 0; k < 64; k++) angles.push((k / 64) * Math.PI * 2 - Math.PI);
  for (const [x1, y1, x2, y2] of close)
    for (const [x, y] of [[x1, y1], [x2, y2]]) {
      if (Math.hypot(x - o.x, y - o.y) > radius * 1.5) continue;
      const a = Math.atan2(y - o.y, x - o.x);
      angles.push(a - 1e-4, a, a + 1e-4);
    }
  angles.sort((a, b) => a - b);
  const out: { x: number; y: number }[] = [];
  let last = NaN;
  for (const a of angles) {
    if (a - last < 1e-7) continue;
    last = a;
    let t = radius;
    for (const s of close) t = Math.min(t, hit(Math.cos(a), Math.sin(a), s));
    out.push({ x: Math.round((o.x + Math.cos(a) * t) * 100) / 100, y: Math.round((o.y + Math.sin(a) * t) * 100) / 100 });
  }
  return out;
}

test('visibility gives the same shape as trying every wall', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 12; n++) {
    const segs: Seg[] = [];
    for (let i = 0; i < 400; i++) {
      const x = rnd() * 80;
      const y = rnd() * 80;
      const a = rnd() * Math.PI * 2;
      const l = rnd() * 6;
      segs.push([Math.round(x), Math.round(y), Math.round(x + Math.cos(a) * l), Math.round(y + Math.sin(a) * l)]);
    }
    const o = { x: rnd() * 80, y: rnd() * 80 };
    assert.deepEqual(visibility(o, segs, 40), everyWall(o, segs, 40));
  }
});
