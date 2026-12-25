// The snow lying on a roof, as a see-through picture over the building: worked out in the tile
// painter (off the page, so it never holds up a tap) from the roof's faces, which the map's
// drawing puts in the picture's address (map/roofs-climate.ts).

import type { Point } from '../../../shared/geometry.ts';
import { boxOf, pointInPoly } from '../../../shared/shapes.ts';
import { blur, clamp01, fieldNoise, onGrid, sstep } from '../map/raster.ts';

export interface RoofSnow {
  seed: number;
  /** The picture's box on the map. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The roof's faces: outline, the eave's ends, and the way down the slope. */
  faces: { poly: Point[]; eave: [Point, Point]; dir: Point }[];
  /** Chimneys that smoke: the snow is melted round them. */
  warm: Point[];
  /** The way to the sun: the snow is lit on that side and throws a little shadow on the other. */
  sun: Point;
}

const PREFIX = 'roofsnow:';
export const roofSnowSrc = (s: RoofSnow) => PREFIX + JSON.stringify(s);
export const roofSnowOf = (src: string): RoofSnow | null => (src.startsWith(PREFIX) ? (JSON.parse(src.slice(PREFIX.length)) as RoofSnow) : null);

/** Pixels a map unit (the snow is soft: it is stretched when drawn). */
const RES = 14;
/** How far the snow hangs over the eaves (map units). */
const OVER = 0.2;

/**
 * Thick on the lower slope and hanging a little over the eaves, blown thin along the ridges and
 * in patches, melted round a chimney that smokes. It has thickness: a rounded edge, bright
 * towards the sun and blue away from it, and a shadow on the tiles (or the ground) below.
 */
export function roofSnowPixels({ seed, x: bx0, y: by0, w, h, faces, warm, sun }: RoofSnow): { data: Uint8ClampedArray<ArrayBuffer>; w: number; h: number } {
  const cw = Math.max(1, Math.min(1400, Math.ceil(w * RES)));
  const ch = Math.max(1, Math.min(1400, Math.ceil(h * RES)));
  const N = fieldNoise(seed);
  const broad = onGrid((x, y) => N.fbm(x * 0.42, y * 0.42, 3), bx0, by0, w, h, 0.3);
  /** How thick the snow lies at each pixel. */
  const T = new Float32Array(cw * ch);
  for (const f of faces) {
    const [e0, e1] = f.eave;
    const L = Math.hypot(e1.x - e0.x, e1.y - e0.y) || 1;
    const along = { x: (e1.x - e0.x) / L, y: (e1.y - e0.y) / L };
    const [x0, y0, x1, y1] = boxOf(f.poly, OVER);
    const slope = Math.max(0.1, ...f.poly.map((q) => -((q.x - e0.x) * f.dir.x + (q.y - e0.y) * f.dir.y)));
    // (the side away from the sun keeps more)
    const lee = -(f.dir.x * sun.x + f.dir.y * sun.y) * 0.1;
    for (let j = Math.max(0, Math.floor((y0 - by0) * RES)); j < Math.min(ch, (y1 - by0) * RES); j++)
      for (let i = Math.max(0, Math.floor((x0 - bx0) * RES)); i < Math.min(cw, (x1 - bx0) * RES); i++) {
        const p = { x: bx0 + (i + 0.5) / RES, y: by0 + (j + 0.5) / RES };
        const above = -((p.x - e0.x) * f.dir.x + (p.y - e0.y) * f.dir.y);
        const inside = pointInPoly(p, f.poly);
        if (!inside) {
          const s = (p.x - e0.x) * along.x + (p.y - e0.y) * along.y;
          if (above > 0 || above < -OVER || s < -0.05 || s > L + 0.05) continue;
        }
        // 0 at the eave, 1 at the ridge.
        const up = clamp01(above / slope);
        let d = 0.74 + lee + (broad(p.x, p.y) - 0.5) * 1.5 + (N.value(p.x * 3.4, p.y * 3.4) - 0.5) * 0.16 - 0.24 * sstep(0.8, 1, up) + 0.08 * (1 - sstep(0.05, 0.3, up));
        for (const c of warm) d -= 0.9 * (1 - sstep(0.55, 1.5, Math.hypot(p.x - c.x, p.y - c.y)));
        // (past the eave: a wavy edge)
        if (!inside) d -= sstep(0.25, 1, -above / OVER + (N.value(p.x * 1.7 + 40, p.y * 1.7) - 0.5) * 0.9) * 0.6;
        const t = sstep(0.4, 0.62, d) * (0.62 + 0.5 * clamp01(d - 0.45));
        T[j * cw + i] = inside ? t : Math.max(t, T[j * cw + i]);
      }
  }
  const soft = T.slice();
  blur(soft, cw, ch, 2);
  const at = (v: Float32Array, i: number, j: number) => (i < 0 || j < 0 || i >= cw || j >= ch ? 0 : v[j * cw + i]);
  // (where the shadow at a pixel comes from: a little towards the sun)
  const [sx, sy] = [Math.round(sun.x * RES * 0.2), Math.round(sun.y * RES * 0.2)];
  const px = new Uint8ClampedArray(cw * ch * 4);
  for (let k = 0; k < T.length; k++) {
    const i = k % cw;
    const j = (k - i) / cw;
    const a = clamp01(T[k] * 2.6);
    const cast = clamp01(Math.max(at(soft, i + sx, j + sy), at(soft, i + (sx >> 1), j + (sy >> 1))) * 1.6) * 0.5;
    if (a <= 0 && cast <= 0.01) continue;
    const slope = (at(soft, i - 2, j) - at(soft, i + 2, j)) * sun.x + (at(soft, i, j - 2) - at(soft, i, j + 2)) * sun.y;
    // (and gentle humps where the wind left it uneven)
    const x = bx0 + i / RES;
    const y = by0 + j / RES;
    const hump = broad(x - sun.x * 0.45, y - sun.y * 0.45) - broad(x + sun.x * 0.45, y + sun.y * 0.45);
    const lit = clamp01(0.62 + hump * 1.5 + slope * 2.3 + (T[k] - 0.7) * 0.3);
    // (the snow over its own shadow)
    const cover = a * 0.96;
    const all = cover + cast * (1 - cover);
    const mix = cover / all;
    px[k * 4] = (90 + 140 * lit) * mix + 20 * (1 - mix);
    px[k * 4 + 1] = (106 + 128 * lit) * mix + 24 * (1 - mix);
    px[k * 4 + 2] = (138 + 100 * lit) * mix + 40 * (1 - mix);
    px[k * 4 + 3] = Math.round(all * 255);
  }
  return { data: px, w: cw, h: ch };
}
