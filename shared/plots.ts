// Plots: a street front cut into strips of land, narrow at the street and deep behind it, each
// with its house at the front and its yard or garden behind. Neighbouring plots share their side
// boundaries (no strips of nothing between them). Used by the village generator
// (shared/generate.ts); written to be reused for towns and other settlements later.
import { dist, type Point } from './geometry.ts';

export interface Plot {
  /** The plot's outline: front left, front right, back right, back left. */
  poly: Point[];
  /** Its front edge along the street (from f0 to f1), and the middle of it. */
  f0: Point;
  f1: Point;
  mid: Point;
  /** Along the front, and back from it (square to the front), both of length 1. */
  u: Point;
  n: Point;
  /** Width along the street, and depth (the shorter of its two sides). */
  W: number;
  D: number;
}

type At = (d: number) => { p: Point; dir: number };

/** The boundary at distance d along the street: where it starts (off the street) and which way it runs back. */
export function boundary(at: At, d: number, side: number, off: number) {
  const s = at(d);
  const m = { x: -Math.sin(s.dir) * side, y: Math.cos(s.dir) * side };
  return { p: { x: s.p.x + m.x * off, y: s.p.y + m.y * off }, m };
}

/**
 * The plot between d0 and d1 along a street on one side of it, its front `off` from the street's
 * middle, `depth` deep. Its side boundaries run square off the street where they start, so the
 * next plot along shares this one's side exactly.
 */
export function plotAt(at: At, d0: number, d1: number, side: number, off: number, depth: number): Plot | null {
  const a = boundary(at, d0, side, off);
  const b = boundary(at, d1, side, off);
  const W = dist(a.p, b.p);
  if (W < 1) return null;
  const u = { x: (b.p.x - a.p.x) / W, y: (b.p.y - a.p.y) / W };
  let n = { x: -u.y, y: u.x };
  if (n.x * a.m.x + n.y * a.m.y < 0) n = { x: -n.x, y: -n.y };
  // (the back corners along each boundary, kept square-ish: a boundary leaning far from the
  // plot's own frame would make a wedge)
  const lean = (m: Point) => m.x * n.x + m.y * n.y;
  if (lean(a.m) < 0.7 || lean(b.m) < 0.7) return null;
  const da = depth / lean(a.m);
  const db = depth / lean(b.m);
  const poly = [a.p, b.p, { x: b.p.x + b.m.x * db, y: b.p.y + b.m.y * db }, { x: a.p.x + a.m.x * da, y: a.p.y + a.m.y * da }];
  // (not twisted: the back edge runs the same way as the front)
  const back = { x: poly[2].x - poly[3].x, y: poly[2].y - poly[3].y };
  if (back.x * u.x + back.y * u.y < W * 0.5) return null;
  return { poly, f0: a.p, f1: b.p, mid: { x: (a.p.x + b.p.x) / 2, y: (a.p.y + b.p.y) / 2 }, u, n, W, D: depth };
}

/** A point in a plot's own frame: x along the front from its middle, y back from the front. */
export function inPlot(p: Plot, x: number, y: number): Point {
  return { x: p.mid.x + p.u.x * x + p.n.x * y, y: p.mid.y + p.u.y * x + p.n.y * y };
}

/** The part of a plot from y0 back to its back edge (a yard behind its house). */
export function backPart(p: Plot, y0: number): Point[] | null {
  const [f0, f1, b1, b0] = p.poly;
  const t = (a: Point, b: Point) => {
    // (where the side a→b is y0 back from the front)
    const ya = (a.x - p.mid.x) * p.n.x + (a.y - p.mid.y) * p.n.y;
    const yb = (b.x - p.mid.x) * p.n.x + (b.y - p.mid.y) * p.n.y;
    if (yb - ya < 0.5 || y0 <= ya || y0 >= yb - 1) return null;
    const k = (y0 - ya) / (yb - ya);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  };
  const l = t(f0, b0);
  const r = t(f1, b1);
  return l && r ? [l, r, b1, b0] : null;
}
