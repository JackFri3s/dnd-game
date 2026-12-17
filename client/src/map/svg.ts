// Helpers for the map drawings: SVG path data (points rounded to hundredths: smaller pictures,
// no visible difference), little vector sums, hatching and offset lines.

import type { Point } from '../../../shared/geometry.ts';

export const n2 = (v: number) => Math.round(v * 100) / 100;
export const P = (p: Point) => `${n2(p.x)},${n2(p.y)}`;
/** An outline through the points (closed unless `close` is false). */
export const polyD = (pts: Point[], close = true) => (pts.length ? `M${pts.map(P).join('L')}${close ? 'Z' : ''}` : '');
export const lineD = (a: Point, b: Point) => `M${P(a)}L${P(b)}`;
export const circleD = (x: number, y: number, r: number) => `M${n2(x - r)},${n2(y)}a${n2(r)},${n2(r)} 0 1 0 ${n2(2 * r)},0a${n2(r)},${n2(r)} 0 1 0 ${n2(-2 * r)},0Z`;

/** A closed blob with rounded edges through the middles of its sides (puddles, pools, scree). */
export function smoothBlob(pts: Point[]) {
  if (pts.length < 3) return '';
  const mids = pts.map((p, i) => ({ x: (p.x + pts[(i + 1) % pts.length].x) / 2, y: (p.y + pts[(i + 1) % pts.length].y) / 2 }));
  return `M${P(mids[mids.length - 1])}${pts.map((p, i) => `Q${P(p)} ${P(mids[i])}`).join('')}Z`;
}

export const add = (a: Point, b: Point, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k });
export const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
export const len = (v: Point) => Math.hypot(v.x, v.y);
export const norm = (v: Point) => {
  const l = len(v) || 1;
  return { x: v.x / l, y: v.y / l };
};
/** The box around a shape (centre and size). */
export function boxOf(pts: Point[]) {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

/** Parallel lines at `angle`, `spacing` apart, clipped to a convex polygon. */
export function hatchConvex(poly: Point[], angle: number, spacing: number, inset = 0): [Point, Point][] {
  const u = { x: Math.cos(angle), y: Math.sin(angle) };
  const n = { x: -u.y, y: u.x };
  const proj = poly.map((p) => p.x * n.x + p.y * n.y);
  const lo = Math.min(...proj);
  const hi = Math.max(...proj);
  const out: [Point, Point][] = [];
  for (let k = lo + spacing / 2; k < hi; k += spacing) {
    let tMin = Infinity;
    let tMax = -Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const da = a.x * n.x + a.y * n.y - k;
      const db = b.x * n.x + b.y * n.y - k;
      if ((da < 0) === (db < 0)) continue;
      const t = da / (da - db);
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const along = p.x * u.x + p.y * u.y;
      tMin = Math.min(tMin, along);
      tMax = Math.max(tMax, along);
    }
    if (tMax - tMin <= inset * 2) continue;
    const base = { x: n.x * k, y: n.y * k };
    out.push([add(base, u, tMin + inset), add(base, u, tMax - inset)]);
  }
  return out;
}

/** A polyline moved sideways (river highlights). */
export function offsetLine(pts: Point[], d: number): Point[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const t = norm(sub(b, a));
    return { x: p.x - t.y * d, y: p.y + t.x * d };
  });
}

/** Where the light comes from on the painted maps: the top left. */
export const LIGHT = norm({ x: -1, y: -1.3 });
