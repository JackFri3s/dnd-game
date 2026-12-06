// Shape helpers shared by the generators: rectangles, outlines of filled cells,
// rounding staircase corners, simplifying outlines.

import type { Point } from './geometry.ts';
import type { Rng } from './random.ts';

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
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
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

export const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// The square grid (1 square = 5 ft, squares are 1 × 1 with corners on whole numbers)
// ---------------------------------------------------------------------------

/** The centre of the square a point is in. */
export const onSquare = (p: Point): Point => ({ x: Math.floor(p.x) + 0.5, y: Math.floor(p.y) + 0.5 });

/**
 * A round thing (a tree, a tower) as whole squares: its size (diameter) in squares, centred
 * on a square when the size is odd, on a grid corner when it's even, so it covers whole squares.
 */
export function onGrid(p: Point, r: number, max = 6): { x: number; y: number; r: number } {
  const d = Math.max(1, Math.min(max, Math.round(r * 2)));
  const at = (v: number) => (d % 2 ? Math.floor(v) + 0.5 : Math.round(v));
  return { x: at(p.x), y: at(p.y), r: d / 2 };
}

/** A rock: a rough outline inside a square of `d` squares (d odd), centred on the square `c` is in. */
export function rockOn(rng: Rng, c: Point, d: number, n = 9): Point[] {
  const at = onSquare(c);
  const size = Math.max(1, d % 2 ? d : d + 1);
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const rad = (size / 2) * rng.range(0.7, 0.98);
    return { x: r2(at.x + Math.cos(a) * rad), y: r2(at.y + Math.sin(a) * rad) };
  });
}

/** Every grid corner along a closed outline of grid lines (for walking it a square at a time). */
export function unitSteps(loop: Point[]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const n = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    for (let k = 0; k < n; k++) out.push({ x: a.x + (Math.sign(b.x - a.x) * k), y: a.y + Math.sign(b.y - a.y) * k });
  }
  return out;
}

/** Drops the points in the middle of straight runs. */
export function corners(pts: Point[]): Point[] {
  return pts.filter((p, i) => i === 0 || i === pts.length - 1 || (pts[i + 1].x - p.x) * (p.y - pts[i - 1].y) !== (pts[i + 1].y - p.y) * (p.x - pts[i - 1].x));
}
