// Shape helpers shared by the generators: rectangles, lines and distances, outlines of filled
// cells, rounding staircase corners, simplifying outlines.

import type { Rng } from './random.ts';

export interface Point {
  x: number;
  y: number;
}

export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The corners of a w × h rectangle centred on (cx, cy), turned by angle a. */
export const rect = (cx: number, cy: number, w: number, h: number, a: number): Point[] => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ].map(([x, y]) => ({ x: cx + x * c - y * s, y: cy + x * s + y * c }));
};

/**
 * The outline of a building's piece: its rectangle (see `rect`) with any corners cut off at 45
 * degrees (`cut[i]`: how far along each wall from corner i, in rect's order; 0 or none: square).
 */
export function partOutline(p: { x: number; y: number; w: number; h: number; a: number; cut?: number[] }): Point[] {
  const c = rect(p.x, p.y, p.w, p.h, p.a);
  if (!p.cut?.some((k) => k > 0)) return c;
  return c.flatMap((q, i) => {
    const k = p.cut![i] ?? 0;
    if (!(k > 0)) return [q];
    const prev = c[(i + 3) % 4];
    const next = c[(i + 1) % 4];
    const toward = (o: Point) => {
      const l = dist(q, o) || 1;
      return { x: q.x + ((o.x - q.x) / l) * k, y: q.y + ((o.y - q.y) / l) * k };
    };
    return [toward(prev), toward(next)];
  });
}

export function pointInPoly(p: Point, poly: Point[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Shortest distance from p to the segment a-b. */
export function distToSegment(p: Point, a: Point, b: Point) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
  // (a square root by hand: this runs millions of times for a large map, and Math.hypot is slow)
  const dx = p.x - (a.x + t * vx);
  const dy = p.y - (a.y + t * vy);
  return Math.sqrt(dx * dx + dy * dy);
}

/** Shortest distance from p to a polyline (roads, rivers, fences). */
export function distToPolyline(p: Point, pts: Point[]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) best = Math.min(best, distToSegment(p, pts[i], pts[i + 1]));
  return best;
}

/** The nearest point to p on a polyline, and how far it is. */
export function nearestOnLine(p: Point, pts: Point[]) {
  let best = { d: Infinity, q: p };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
    const q = { x: a.x + vx * t, y: a.y + vy * t };
    const d = dist(p, q);
    if (d < best.d) best = { d, q };
  }
  return best;
}

/** Where segments a-b and c-d cross (null if they don't). */
export function segmentIntersection(a: Point, b: Point, c: Point, d: Point): Point | null {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } : null;
}

/** The shortest distance between two line segments (0 if they cross). */
export function segmentGap(a: Point, b: Point, c: Point, d: Point) {
  if (segmentIntersection(a, b, c, d)) return 0;
  return Math.min(distToSegment(a, c, d), distToSegment(b, c, d), distToSegment(c, a, b), distToSegment(d, a, b));
}

/** The box round some points, `pad` wider all round: [x0, y0, x1, y1]. */
export const boxOf = (pts: Point[], pad: number): [number, number, number, number] => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
};

/** Whether two boxes from `boxOf` overlap (touching counts). */
export const overlaps = (a: number[], b: number[]) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** The walls round an outline, one [x1, y1, x2, y2] per side. */
export const edges = (poly: Point[]): number[][] => poly.map((p, i) => [p.x, p.y, poly[(i + 1) % poly.length].x, poly[(i + 1) % poly.length].y]);

/** The same, rounded to a tenth (wild places' walls). */
export const roundEdges = (poly: Point[]): number[][] => poly.map((p, i) => [r1(p.x), r1(p.y), r1(poly[(i + 1) % poly.length].x), r1(poly[(i + 1) % poly.length].y)]);

/** How far apart two angles are (0 to π). */
export const angleDiff = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** The middle of an outline (the average of its corners). */
export const centreOf = (poly: Point[]) => poly.reduce((a, p) => ({ x: a.x + p.x / poly.length, y: a.y + p.y / poly.length }), { x: 0, y: 0 });

/** The convex hull of some points, going round (monotone chain). */
export function hull(pts: Point[]): Point[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half([...p].reverse())];
}

/** A wobbly path from a to b (roads, rivers). */
export function wobblyPath(rng: Rng, a: Point, b: Point, wobble: number, step = 6): Point[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const n = Math.max(2, Math.round(len / step));
  const px = -(b.y - a.y) / len;
  const py = (b.x - a.x) / len;
  let off = 0;
  const pts: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (i > 0 && i < n) off = Math.max(-wobble, Math.min(wobble, off + rng.range(-wobble / 2, wobble / 2)));
    else off = 0;
    pts.push({ x: a.x + (b.x - a.x) * t + px * off, y: a.y + (b.y - a.y) * t + py * off });
  }
  return pts;
}

/**
 * A worn track from a to b: fairly straight runs (about `run` squares, uneven) joined by small
 * kinks where it was trodden round something, never one sweeping arc; corners only just eased.
 */
export function kinkedPath(rng: Rng, a: Point, b: Point, wobble: number, run = 14): Point[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const px = -(b.y - a.y) / len;
  const py = (b.x - a.x) / len;
  const ts = [0];
  while (ts[ts.length - 1] < len - run * 0.6) ts.push(ts[ts.length - 1] + run * rng.range(0.6, 1.4));
  ts[ts.length - 1] = len;
  if (ts.length < 2) ts.push(len);
  let off = 0;
  const pts = ts.map((t, i) => {
    // (each bend a small step aside, now and then none: a long straight)
    if (i > 0 && i < ts.length - 1 && rng.chance(0.8)) off = Math.max(-wobble, Math.min(wobble, off + rng.range(-wobble * 0.7, wobble * 0.7)));
    const o = i === 0 || i === ts.length - 1 ? 0 : off;
    return { x: a.x + ((b.x - a.x) * t) / len + px * o, y: a.y + ((b.y - a.y) * t) / len + py * o };
  });
  return easeCorners(pts, 2.2);
}

/** Eases a polyline's corners over `r` squares each side (keeps its ends), points about 1.5 apart. */
export function easeCorners(pts: Point[], r: number): Point[] {
  const out: Point[] = [pts[0]];
  const line = (p: Point, q: Point) => {
    const n = Math.max(1, Math.round(Math.hypot(q.x - p.x, q.y - p.y) / 1.5));
    for (let k = 1; k <= n; k++) out.push({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n });
  };
  let from = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, p, b] = [pts[i - 1], pts[i], pts[i + 1]];
    const la = Math.hypot(a.x - p.x, a.y - p.y) || 1;
    const lb = Math.hypot(b.x - p.x, b.y - p.y) || 1;
    const ca = Math.min(r, la / 2.5) / la;
    const cb = Math.min(r, lb / 2.5) / lb;
    const s = { x: p.x + (a.x - p.x) * ca, y: p.y + (a.y - p.y) * ca };
    const e = { x: p.x + (b.x - p.x) * cb, y: p.y + (b.y - p.y) * cb };
    line(from, s);
    // (a short bend: three points on the curve from s round p to e)
    for (const t of [0.25, 0.5, 0.75]) out.push({ x: (1 - t) ** 2 * s.x + 2 * t * (1 - t) * p.x + t * t * e.x, y: (1 - t) ** 2 * s.y + 2 * t * (1 - t) * p.y + t * t * e.y });
    out.push(e);
    from = e;
  }
  line(from, pts[pts.length - 1]);
  return out;
}

/** Rounds a polyline's corners (keeps its two ends). */
export function chaikin(pts: Point[], iterations: number): Point[] {
  let out = pts;
  for (let k = 0; k < iterations; k++) {
    const next: Point[] = [out[0]];
    for (let i = 0; i < out.length - 1; i++) {
      const a = out[i];
      const b = out[i + 1];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

/** Walks along a polyline: the point and direction at a distance from its start. */
export function walker(pts: Point[]) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  const length = cum[cum.length - 1];
  const at = (d: number) => {
    let i = 1;
    while (i < pts.length - 1 && cum[i] < d) i++;
    const a = pts[i - 1];
    const b = pts[i];
    const t = Math.max(0, Math.min(1, (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)));
    return { p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, dir: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  return { length, at };
}

/** Where a ray from p (angle a) leaves a w × h map. */
export function toEdge(p: Point, a: number, w: number, h: number): Point {
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const ts = [dx > 1e-6 ? (w - p.x) / dx : Infinity, dx < -1e-6 ? -p.x / dx : Infinity, dy > 1e-6 ? (h - p.y) / dy : Infinity, dy < -1e-6 ? -p.y / dy : Infinity];
  const t = Math.min(...ts);
  return { x: p.x + dx * t, y: p.y + dy * t };
}

/** A rough blob (puddles, rock outcrops). */
export function blob(rng: Rng, c: Point, r: number, n = 9): Point[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const rad = r * rng.range(0.65, 1.15);
    return { x: c.x + Math.cos(a) * rad, y: c.y + Math.sin(a) * rad * rng.range(0.75, 1) };
  });
}

/** Outlines (closed loops of cell corners) around the open cells of a grid. */
export function traceOutlines(W: number, H: number, open: (x: number, y: number) => boolean): Point[][] {
  const next = new Map<string, [number, number][]>();
  const add = (ax: number, ay: number, bx: number, by: number) => {
    const k = `${ax},${ay}`;
    if (!next.has(k)) next.set(k, []);
    next.get(k)!.push([bx, by]);
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!open(x, y)) continue;
      if (!open(x, y - 1)) add(x, y, x + 1, y);
      if (!open(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!open(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!open(x - 1, y)) add(x, y + 1, x, y);
    }
  const loops: Point[][] = [];
  for (const [k, outs] of next) {
    while (outs.length) {
      const [sx, sy] = k.split(',').map(Number);
      const loop: Point[] = [{ x: sx, y: sy }];
      let [cx, cy] = outs.pop()!;
      let guard = 0;
      while ((cx !== sx || cy !== sy) && guard++ < 100000) {
        loop.push({ x: cx, y: cy });
        const o = next.get(`${cx},${cy}`);
        if (!o?.length) break;
        [cx, cy] = o.pop()!;
      }
      const corners = loop.filter((p, i) => {
        const a = loop[(i + loop.length - 1) % loop.length];
        const b = loop[(i + 1) % loop.length];
        return (b.x - p.x) * (p.y - a.y) !== (b.y - p.y) * (p.x - a.x);
      });
      if (corners.length >= 3) loops.push(corners);
    }
  }
  return loops;
}

/** Cuts corners (Chaikin-style). With `onlySteps`, only staircase corners are cut, so square rooms stay square. */
export function cutCorners(l: Point[], amount: number, onlySteps?: number): Point[] {
  return l.flatMap((p, i) => {
    const a = l[(i + l.length - 1) % l.length];
    const b = l[(i + 1) % l.length];
    const la = Math.hypot(a.x - p.x, a.y - p.y) || 1;
    const lb = Math.hypot(b.x - p.x, b.y - p.y) || 1;
    if (onlySteps !== undefined && Math.min(la, lb) > onlySteps * 1.01) return [p];
    const cut = onlySteps !== undefined ? Math.min(la, lb) / 2 : amount;
    const ta = Math.min(cut, la / 2) / la;
    const tb = Math.min(cut, lb / 2) / lb;
    return [
      { x: p.x + (a.x - p.x) * ta, y: p.y + (a.y - p.y) * ta },
      { x: p.x + (b.x - p.x) * tb, y: p.y + (b.y - p.y) * tb },
    ];
  });
}

/** Drops points that barely change the shape (keeps saves small). */
export function simplify(l: Point[], tolerance: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < l.length; i++) {
    const a = out.length ? out[out.length - 1] : l[l.length - 1];
    const p = l[i];
    const b = l[(i + 1) % l.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const off = Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len;
    if (off > tolerance && Math.hypot(p.x - a.x, p.y - a.y) > 1e-6) out.push(p);
  }
  return out.length >= 3 ? out : l;
}

export const r1 = (n: number) => Math.round(n * 10) / 10;
export const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// The square grid (1 square = 5 ft, squares are 1 × 1 with corners on whole numbers)
// ---------------------------------------------------------------------------

/** The centre of the square a point is in. */
export const onSquare = (p: Point): Point => ({ x: Math.floor(p.x) + 0.5, y: Math.floor(p.y) + 0.5 });

/** A rock: a rough outline about `d` squares across round `c`. */
export function rockOn(rng: Rng, c: Point, d: number, n = 9): Point[] {
  const size = Math.max(1, d);
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const rad = (size / 2) * rng.range(0.7, 0.98);
    return { x: r2(c.x + Math.cos(a) * rad), y: r2(c.y + Math.sin(a) * rad) };
  });
}
