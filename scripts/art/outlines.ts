// The outline of every picture of furniture, as numbers only (its size and a few points round
// what is drawn, its shadow and dark edge included): tests/unit/interiors.test.ts checks with them
// that nothing shows over a wall, a window or the thing beside it. No picture goes in.
//
//   node --experimental-strip-types scripts/art/outlines.ts
//
// Run it after scripts/art/rooms.ts, whenever furniture's pictures change.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp, { type OutputInfo } from 'sharp';
import { ART_INDEX, type ArtIndex } from '../../shared/art.ts';
import { OUT_DIR } from './build.ts';

const OUT = resolve(import.meta.dirname, '../../tests/unit/fixtures/pictures.json');
/** What counts as drawn: nearly clear pixels don't show. */
const SEEN = 90;

const index = JSON.parse(readFileSync(join(OUT_DIR, ART_INDEX), 'utf8')) as ArtIndex;
type P = [number, number];
const cross = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function hull(pts: P[]): P[] {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: P[]) => {
    const out: P[] = [];
    for (const p of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(pts), ...half([...pts].reverse())];
}

const things: Record<string, number[]> = {};
const sprites: object[] = [];
const sheets = new Map<number, Promise<{ data: Buffer; info: OutputInfo }>>();
for (const [key, list] of Object.entries(index.things)) {
  if (!/^(furniture:|set-|lie-|hang-)|^wall-rack$/.test(key)) continue;
  things[key] = [];
  for (const n of list) {
    const s = index.sprites[n];
    if (!sheets.has(s.a)) sheets.set(s.a, sharp(join(OUT_DIR, index.atlases[s.a])).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));
    const { data, info } = await sheets.get(s.a)!;
    const edge: P[] = [];
    for (let y = 0; y < s.h; y += 2) {
      let [first, last] = [-1, -1];
      for (let x = 0; x < s.w; x++) if (data[((s.y + y) * info.width + s.x + x) * 4 + 3] > SEEN) [first, last] = [first < 0 ? x : first, x];
      if (first >= 0) edge.push([first / s.w, y / s.h], [(last + 1) / s.w, y / s.h], [first / s.w, Math.min(1, (y + 2) / s.h)], [(last + 1) / s.w, Math.min(1, (y + 2) / s.h)]);
    }
    // (as shares of the picture, to a hundredth: a dozen points or so)
    const seen = new Set<string>();
    const line = hull(edge.map(([x, y]): P => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])).filter((p) => !seen.has(String(p)) && seen.add(String(p)));
    things[key].push(sprites.length);
    sprites.push({ w: s.w, h: s.h, u: s.u, fw: s.fw, fh: s.fh, cx: Math.round(s.cx), cy: Math.round(s.cy), line });
  }
}
writeFileSync(OUT, `{"index":${JSON.stringify(ART_INDEX)},"things":${JSON.stringify(things)},"sprites":[\n${sprites.map((s) => JSON.stringify(s)).join(',\n')}\n]}\n`);
console.log(`${sprites.length} outlines of ${Object.keys(things).length} things: ${OUT}`);
