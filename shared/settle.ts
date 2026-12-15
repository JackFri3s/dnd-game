// Life in a settlement: what stands round the buildings and in the streets (benches by the inn's
// door, a trough by the smithy, washing lines and woodpiles in the yards, stalls and carts on the
// market square, mud round the well), yards behind the houses, and farmland: fields of uneven
// size along the roads, following them round their bends, with tracks between them.
// Everything comes from the seed (the caller's random numbers), in map units (1 = 5 ft).
// Things put here are furniture outdoors, tied to the building they belong to (or to the square),
// so the DM can move or remove them with it; they never stand in a road, a doorway or a wall.

import { dist, type Point } from './geometry.ts';
import type { BuildingType, Feature } from './places.ts';
import type { Rng } from './random.ts';
import { blob, pointInPoly, r2, rect } from './shapes.ts';

export const r1 = (n: number) => Math.round(n * 10) / 10;

// ---------------------------------------------------------------------------
// Outlines
// ---------------------------------------------------------------------------

/** Whether two convex polygons come closer than `margin` (separating axis test). */
export function polysOverlap(a: Point[], b: Point[], margin: number) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const nx = -(q.y - p.y);
      const ny = q.x - p.x;
      const len = Math.hypot(nx, ny) || 1;
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (const v of a) {
        const d = (v.x * nx + v.y * ny) / len;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      for (const v of b) {
        const d = (v.x * nx + v.y * ny) / len;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      if (minA - maxB > margin || minB - maxA > margin) return false;
    }
  }
  return true;
}

export const boxOf = (pts: Point[], pad: number) => {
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

/** Whether a polygon is convex (and not twisted), going either way round. */
export function convex(poly: Point[]) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const c = poly[(i + 2) % poly.length];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-9) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return sign !== 0;
}

export function area(poly: Point[]) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** A convex polygon with every edge moved `g` inwards (null if it vanishes). */
export function inset(poly: Point[], g: number): Point[] | null {
  const n = poly.length;
  const sgn = (() => {
    let s = 0;
    for (let i = 0; i < n; i++) s += poly[i].x * poly[(i + 1) % n].y - poly[(i + 1) % n].x * poly[i].y;
    return s > 0 ? 1 : -1;
  })();
  // Each edge as a point and a direction, moved inwards.
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const dx = (b.x - a.x) / len;
    const dy = (b.y - a.y) / len;
    // (inwards is to the left going anticlockwise in y-down screen terms: follow the winding)
    const nx = -dy * sgn;
    const ny = dx * sgn;
    return { p: { x: a.x + nx * g, y: a.y + ny * g }, d: { x: dx, y: dy } };
  });
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i + n - 1) % n];
    const l2 = lines[i];
    const den = l1.d.x * l2.d.y - l1.d.y * l2.d.x;
    if (Math.abs(den) < 1e-9) out.push(l2.p);
    else {
      const t = ((l2.p.x - l1.p.x) * l2.d.y - (l2.p.y - l1.p.y) * l2.d.x) / den;
      out.push({ x: l1.p.x + l1.d.x * t, y: l1.p.y + l1.d.y * t });
    }
  }
  return convex(out) && area(out) > 1 ? out : null;
}

/** Fewer points on a smooth line, none of the line moving more than `tol` (Douglas-Peucker). */
export function simplifyLine(pts: Point[], tol: number): Point[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = pts[i];
    const b = pts[j];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len = Math.hypot(vx, vy) || 1;
    let best = -1;
    let far = tol;
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs((pts[k].x - a.x) * vy - (pts[k].y - a.y) * vx) / len;
      if (d > far) {
        far = d;
        best = k;
      }
    }
    if (best > 0) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

// ---------------------------------------------------------------------------
// What's taken: outlines in buckets, so a new thing only looks at its neighbours
// ---------------------------------------------------------------------------

export const LOT = { building: 1, yard: 2, prop: 3, field: 4, square: 5 } as const;

interface Lot {
  poly: Point[];
  box: number[];
  tag: number;
}

export class Lots {
  private cells = new Map<number, Lot[]>();
  private readonly size = 8;
  private span(box: number[]) {
    const s = this.size;
    return [Math.floor(box[0] / s), Math.floor(box[1] / s), Math.floor(box[2] / s), Math.floor(box[3] / s)];
  }
  add(poly: Point[], tag: number) {
    const lot = { poly, box: boxOf(poly, 0), tag };
    const [x0, y0, x1, y1] = this.span(lot.box);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const k = x * 4099 + y;
        const list = this.cells.get(k);
        if (list) list.push(lot);
        else this.cells.set(k, [lot]);
      }
  }
  /** Whether `poly` comes within `margin` of something (of the tags `only`, if given). */
  hits(poly: Point[], margin: number, only?: number[]): boolean {
    const box = boxOf(poly, margin);
    const [x0, y0, x1, y1] = this.span(box);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        for (const lot of this.cells.get(x * 4099 + y) ?? []) {
          if (only && !only.includes(lot.tag)) continue;
          if (lot.box[0] > box[2] || lot.box[2] < box[0] || lot.box[1] > box[3] || lot.box[3] < box[1]) continue;
          if (polysOverlap(lot.poly, poly, margin)) return true;
        }
      }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Things standing about
// ---------------------------------------------------------------------------

/**
 * Puts things down where they fit: on open ground (`open` says where that is: not in a road, the
 * river or a field), clear of what's already there, and never in front of a doorway.
 */
export class Props {
  readonly features: Feature[] = [];
  readonly rng: Rng;
  readonly lots: Lots;
  private readonly open: (poly: Point[]) => boolean;
  private readonly doors: Point[];
  constructor(rng: Rng, lots: Lots, open: (poly: Point[]) => boolean, doors: Point[]) {
    this.rng = rng;
    this.lots = lots;
    this.open = open;
    this.doors = doors;
  }
  /** A thing `w` × `h` squares (w along angle a) at p; false if it doesn't fit. */
  put(kind: string, p: Point, w: number, h: number, a: number, bid: string, margin = 0.12, open = this.open): boolean {
    const poly = rect(p.x, p.y, w * 0.92, h * 0.92, a);
    if (this.doors.some((d) => Math.abs(d.x - p.x) < 2.6 && Math.abs(d.y - p.y) < 2.6 && dist(d, p) < 1.3 + Math.max(w, h) / 2)) return false;
    if (!open(poly) || this.lots.hits(poly, margin)) return false;
    this.lots.add(poly, LOT.prop);
    this.features.push({ t: 'furniture', kind, x: r1(p.x), y: r1(p.y), w, h, a: r2(a), bid });
    return true;
  }
  /** A puddle of water or mud (only a look: nobody is slowed by it). */
  puddle(p: Point, r: number, bid: string, kind: 'water' | 'mud' = 'mud') {
    const poly = blob(this.rng, p, r, 8).map((q) => ({ x: r1(q.x), y: r1(q.y) }));
    if (!this.open(poly)) return false;
    this.features.push({ t: 'puddle', poly, kind: kind === 'mud' ? 'mud' : 'water', bid });
    return true;
  }
  /** A small heap of goods: barrels, crates and sacks, in a huddle round p. */
  heap(p: Point, a: number, bid: string, n = 3, kinds = ['barrel', 'crate', 'sack']) {
    let put = 0;
    const steps = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [-1, 0],
      [2, 0],
    ];
    const c = Math.cos(a);
    const s = Math.sin(a);
    const kind = this.rng.pick(kinds);
    for (const [x, y] of steps) {
      if (put >= n) break;
      const q = { x: p.x + (x * c - y * s) * 1.02, y: p.y + (x * s + y * c) * 1.02 };
      // (mostly the same kind together, now and then another)
      if (this.put(this.rng.chance(0.7) ? kind : this.rng.pick(kinds), q, 1, 1, a + this.rng.range(-0.25, 0.25), bid, 0.02)) put++;
    }
    return put;
  }
}

/** A building's own frame: x along its front (0 at the middle), y back from the front wall. */
export interface Frame {
  c: Point;
  u: Point;
  n: Point;
  W: number;
  D: number;
}

export const local = (f: Frame, x: number, y: number): Point => ({ x: f.c.x + f.u.x * x + f.n.x * (y - f.D / 2), y: f.c.y + f.u.y * x + f.n.y * (y - f.D / 2) });
const along = (f: Frame) => Math.atan2(f.u.y, f.u.x);

/**
 * What stands outside a building of each kind, against its walls: benches and a table by an inn's
 * door, a trough and a woodpile at a smithy, hay and a cart at a stable, goods outside a shop.
 * `door`: where its front door is (along the front, from the middle).
 */
export function frontOf(props: Props, f: Frame, type: BuildingType, door: number, bid: string, rich: boolean) {
  const { rng } = props;
  const a = along(f);
  // Either side of the door, against the front wall (y < 0 is in front of it).
  const beside = (side: number, gap: number) => door + side * gap;
  const front = (x: number, depth: number) => local(f, x, -depth);
  const sideWall = (side: number, y: number, out: number) => local(f, side * (f.W / 2 + out), y);
  const s0 = rng.chance(0.5) ? 1 : -1;
  switch (type) {
    case 'inn': {
      for (const side of [-1, 1]) props.put('bench', front(beside(side, 2.6), 0.6), 2, 1, a, bid);
      props.put('table', front(beside(s0, 2.6), 2), 2, 1, a, bid);
      props.heap(sideWall(-s0, f.D * 0.3, 0.6), a + Math.PI / 2, bid, rng.int(2, 4), ['barrel']);
      props.put('sign', front(beside(-s0, 1.6), 1.4), 1, 1, a, bid);
      if (rng.chance(0.7)) props.put('farm cart', sideWall(s0, f.D * 0.5, 1.6), 2, 3, a + rng.range(-0.2, 0.2), bid);
      props.put('trough', sideWall(s0, 1, 0.7), 2, 1, a + Math.PI / 2, bid);
      break;
    }
    case 'smithy': {
      props.put('trough', front(beside(s0, 2.4), 0.6), 2, 1, a, bid);
      props.put('firewood', sideWall(-s0, f.D * 0.5, 0.6), 2, 1, a + Math.PI / 2, bid);
      props.heap(front(beside(-s0, 2.4), 0.6), a, bid, 2, ['crate', 'barrel']);
      if (rng.chance(0.6)) props.put('farm cart', sideWall(s0, f.D * 0.55, 1.7), 2, 3, a + rng.range(-0.3, 0.3), bid);
      props.puddle(front(beside(s0, 2.4), 1.6), 0.6, bid);
      break;
    }
    case 'stable': {
      props.put('trough', front(beside(s0, 2.4), 0.6), 2, 1, a, bid);
      props.put('hay', sideWall(-s0, f.D * 0.35, 0.6), 2, 1, a + Math.PI / 2, bid);
      props.put('hay', sideWall(-s0, f.D * 0.7, 0.6), 2, 1, a + Math.PI / 2, bid);
      props.put('farm cart', front(beside(-s0, 3.5), 2), 2, 3, a + rng.range(-0.4, 0.4), bid);
      if (rng.chance(0.5)) props.put('wheelbarrow', front(beside(s0, 4.5), 1), 1, 2, a + rng.range(0.6, 1.4), bid);
      props.puddle(front(beside(s0, 2.4), 1.5), 0.7, bid);
      break;
    }
    case 'shop': {
      // Goods out in front, either side of the door.
      for (const side of [-1, 1]) if (rng.chance(0.75)) props.heap(front(beside(side, 1.9), 0.6), a, bid, rng.int(1, 3));
      if (rng.chance(0.5)) props.put('bench', front(beside(s0, 3.6), 0.6), 2, 1, a, bid);
      break;
    }
    case 'mill': {
      props.heap(front(beside(s0, 2), 0.6), a, bid, 4, ['sack']);
      props.put('farm cart', front(beside(-s0, 3.5), 2), 2, 3, a + rng.range(-0.3, 0.3), bid);
      props.put('wheelbarrow', sideWall(s0, 1.5, 0.8), 1, 2, a + 0.4, bid);
      break;
    }
    case 'hall':
    case 'temple': {
      for (const side of [-1, 1]) props.put(type === 'temple' ? 'urn' : 'bench', front(beside(side, type === 'temple' ? 1.8 : 2.6), 0.6), type === 'temple' ? 1 : 2, 1, a, bid);
      if (type === 'hall') props.put('sign', front(beside(s0, 4), 1), 1, 1, a, bid);
      break;
    }
    case 'keep': {
      props.heap(sideWall(s0, 1.2, 0.6), a, bid, 3, ['barrel', 'crate']);
      props.put('farm cart', sideWall(-s0, f.D * 0.4, 1.7), 2, 3, a + rng.range(-0.2, 0.2), bid);
      props.put('rack', front(beside(s0, 2.6), 0.6), 2, 1, a, bid);
      break;
    }
    case 'farm': {
      props.put('hay', sideWall(s0, f.D * 0.5, 0.6), 2, 1, a + Math.PI / 2, bid);
      if (rng.chance(0.6)) props.put('wheelbarrow', front(beside(s0, 2.6), 0.9), 1, 2, a + rng.range(0.5, 1.2), bid);
      break;
    }
    case 'house': {
      if (rng.chance(rich ? 0.45 : 0.3)) props.put('bench', front(beside(s0, 2.1), 0.6), 2, 1, a, bid);
      if (rng.chance(0.3)) props.put(rng.pick(['barrel', 'barrel', 'crate']), front(beside(-s0, 1.8), 0.6), 1, 1, a, bid);
      break;
    }
    default:
      break;
  }
}

/**
 * A yard behind a building: a fence round it (open towards the house, with a gap for a gate) and
 * what's kept in it (a washing line, a woodpile, a barrow, barrels, a vegetable bed, a fruit tree).
 * `fits` says whether ground is free for it. Returns the yard's outline, or null.
 */
export function yardBehind(
  props: Props,
  f: Frame,
  depth: number,
  bid: string,
  farmy: boolean,
  fits: (poly: Point[]) => boolean,
  out: { features: Feature[]; trees: Point[] },
): Point[] | null {
  const { rng } = props;
  // The whole back, or the half that's free (a wing may stand there).
  const tries: [number, number][] = [
    [0, f.W + 0.4],
    [-f.W / 4, f.W / 2],
    [f.W / 4, f.W / 2],
  ];
  for (const [mid, wd] of tries) {
    for (let d = depth; d >= 2.5; d -= 1) {
      const p0 = local(f, mid - wd / 2, f.D + 0.15);
      const p1 = local(f, mid + wd / 2, f.D + 0.15);
      const p2 = local(f, mid + wd / 2, f.D + 0.15 + d);
      const p3 = local(f, mid - wd / 2, f.D + 0.15 + d);
      const poly = [p0, p1, p2, p3];
      if (!fits(poly)) continue;
      const P = (p: Point) => ({ x: r2(p.x), y: r2(p.y) });
      // Fence: the two sides and the back, with a gate in the back or a side.
      const gate = rng.int(0, 2);
      const sides: Point[][] = [
        [p0, p3],
        [p3, p2],
        [p2, p1],
      ];
      const run: Point[] = [];
      const runs: Point[][] = [];
      sides.forEach(([a, b], k) => {
        if (k === gate && dist(a, b) > 3) {
          const t1 = 0.5 - 0.8 / dist(a, b);
          const t2 = 0.5 + 0.8 / dist(a, b);
          run.push(P(a), P({ x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 }));
          runs.push(run.splice(0));
          run.push(P({ x: a.x + (b.x - a.x) * t2, y: a.y + (b.y - a.y) * t2 }));
        } else {
          if (!run.length) run.push(P(a));
        }
        if (k === 2) run.push(P(b));
      });
      if (run.length > 1) runs.push(run);
      // (a hedge instead of a fence now and then: a few bushes along the back)
      for (const r of runs) if (r.length > 1) out.features.push({ t: 'fence', pts: r, bid });
      // What's in it, against the house's back wall and in the corners.
      const ya = along(f);
      const inner = (x: number, y: number) => local(f, mid + x, f.D + 0.15 + y);
      const halfW = wd / 2 - 0.8;
      const things = farmy ? ['firewood', 'hay', 'wheelbarrow', 'barrels', 'line'] : ['line', 'line', 'firewood', 'firewood', 'barrels', 'wheelbarrow', 'garden', 'tree'];
      const n = d >= 4 ? rng.int(2, 3) : rng.int(1, 2);
      const used = new Set<string>();
      for (let k = 0; k < n * 2 && used.size < n; k++) {
        const what = rng.pick(things);
        if (used.has(what)) continue;
        used.add(what);
        const sx = rng.chance(0.5) ? 1 : -1;
        if (what === 'line' && halfW > 1) props.put('clothes line', inner(rng.range(-0.6, 0.6), Math.min(d - 1, 1.6 + rng.range(0, 0.8))), 3, 1, ya + rng.range(-0.15, 0.15), bid);
        else if (what === 'firewood') props.put('firewood', inner(sx * Math.max(0, halfW - 0.8), 0.55), 2, 1, ya, bid);
        else if (what === 'wheelbarrow') props.put('wheelbarrow', inner(sx * halfW, d - 1.2), 1, 2, ya + rng.range(-0.8, 0.8), bid);
        else if (what === 'hay') props.put('hay', inner(sx * Math.max(0, halfW - 0.8), d - 0.7), 2, 1, ya, bid);
        else if (what === 'barrels') props.heap(inner(sx * halfW, 0.6), ya, bid, rng.int(1, 3), ['barrel', 'barrel', 'crate']);
        else if (what === 'garden' && d >= 4 && wd >= 5) {
          const gw = Math.min(4, wd - 1.6);
          const x0 = sx < 0 ? -wd / 2 + 0.7 : wd / 2 - 0.7 - gw;
          const g = [inner(x0, d - 2.6), inner(x0 + gw, d - 2.6), inner(x0 + gw, d - 0.6), inner(x0, d - 0.6)].map(P);
          if (!props.lots.hits(g, 0.05, [LOT.prop])) {
            out.features.push({ t: 'field', poly: g, a: r2(ya + Math.PI / 2), crop: 'green' });
            props.lots.add(g, LOT.prop);
          }
        } else if (what === 'tree' && d >= 4) out.trees.push(inner(sx * (halfW - 0.5), d - 1.4));
      }
      // (taken only now: what's in it is in it)
      props.lots.add(poly, LOT.yard);
      return poly;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

export type Crop = 'soil' | 'green' | 'gold' | 'fallow';

export interface Farmland {
  features: Feature[];
  /** Hedgerows: where small trees go. */
  hedges: Point[];
  /** Farm tracks: narrow ways from the road between the fields. */
  tracks: Point[][];
  fields: Point[][];
}

/**
 * Fields along a stretch of road (from `d0` to `d1` along it, on one side): strips of uneven
 * width running back from the road, following its bends, one or two deep, the boundaries between
 * them shared (so they fit together like a patchwork) and a little skewed, with now and then a
 * track running back between them. `ok` says whether ground is free for a field.
 */
export function fieldsAlong(
  rng: Rng,
  at: (d: number) => { p: Point; dir: number },
  d0: number,
  d1: number,
  side: number,
  roadW: number,
  ok: (poly: Point[]) => boolean,
  out: Farmland,
  opts: { tiers?: number; depth?: [number, number]; width?: [number, number] } = {},
) {
  const tiers = opts.tiers ?? (rng.chance(0.6) ? 2 : 1);
  const [dmin, dmax] = opts.depth ?? [9, 17];
  const [wmin, wmax] = opts.width ?? [6, 13];
  // The boundaries: where along the road, how far back each tier reaches, and a slight skew.
  type Bound = { d: number; skew: number; depth: number[]; track: boolean };
  const bounds: Bound[] = [];
  let sinceTrack = 0;
  for (let d = d0; d < d1; ) {
    const track = sinceTrack >= 3 && rng.chance(0.35);
    sinceTrack = track ? 0 : sinceTrack + 1;
    const depth: number[] = [];
    let back = 0;
    for (let t = 0; t < tiers; t++) {
      back += rng.range(dmin, dmax);
      depth.push(back);
    }
    bounds.push({ d, skew: rng.range(-0.22, 0.22), depth, track });
    d += rng.range(wmin, wmax);
  }
  const off = roadW / 2 + 1.2;
  const point = (b: Bound, back: number) => {
    const s = at(b.d);
    const a = s.dir + side * (Math.PI / 2) + b.skew * side;
    const base = { x: s.p.x - Math.sin(s.dir) * side * off, y: s.p.y + Math.cos(s.dir) * side * off };
    // (normal: to the side of the road; skewed a little)
    return { x: base.x + Math.cos(a) * back, y: base.y + Math.sin(a) * back };
  };
  for (let i = 0; i < bounds.length - 1; i++) {
    // (a track runs back along A's line: the field starts a little past it)
    const A = bounds[i].track ? { ...bounds[i], d: bounds[i].d + 1.4 } : bounds[i];
    const B = bounds[i + 1];
    let backA = 0;
    let backB = 0;
    for (let t = 0; t < tiers; t++) {
      const poly = [point(A, backA), point(B, backB), point(B, B.depth[t]), point(A, A.depth[t])];
      backA = A.depth[t];
      backB = B.depth[t];
      const shape = inset(poly, 0.35);
      // (no slivers: a field is at least four squares across, on the whole)
      if (!shape || area(shape) < 24 || area(shape) / Math.max(...shape.map((p, k) => dist(p, shape[(k + 1) % shape.length]))) < 4 || !ok(shape)) continue;
      out.fields.push(shape.map((p) => ({ x: r2(p.x), y: r2(p.y) })));
    }
    if (A.track && tiers > 0) {
      const T = { ...bounds[i], d: bounds[i].d + 0.7 };
      const t0 = point(T, -off + roadW / 2);
      const t1 = point(T, T.depth[tiers - 1] - 1);
      out.tracks.push([t0, t1].map((p) => ({ x: r2(p.x), y: r2(p.y) })));
    }
  }
}

/** What grows in a field: tilled soil, green crops, ripe grain, or left fallow (grass in a fence). */
export function pickCrop(rng: Rng): Crop {
  const r = rng();
  return r < 0.3 ? 'soil' : r < 0.58 ? 'green' : r < 0.8 ? 'gold' : 'fallow';
}

/** The field (or the fenced pasture of a fallow one), its furrows along its longer sides. */
export function fieldFeatures(rng: Rng, poly: Point[], crop: Crop, out: Farmland) {
  const e0 = dist(poly[0], poly[1]);
  const e1 = dist(poly[1], poly[2]);
  const [p, q] = e0 > e1 ? [poly[0], poly[1]] : [poly[1], poly[2]];
  const a = r2(Math.atan2(q.y - p.y, q.x - p.x));
  if (crop === 'fallow') {
    // A pasture: a fence all round with a gate, grass inside.
    const k = rng.int(0, poly.length - 1);
    const pts = [...poly.slice(k + 1), ...poly.slice(0, k + 1)];
    const last = pts[pts.length - 1];
    const first = pts[0];
    const L = dist(last, first);
    const gate = L > 3 ? { x: last.x + (first.x - last.x) * (1 - 1.4 / L), y: last.y + (first.y - last.y) * (1 - 1.4 / L) } : last;
    out.features.push({ t: 'fence', pts: [first, ...pts.slice(1), gate].map((v) => ({ x: r2(v.x), y: r2(v.y) })) });
    return;
  }
  out.features.push({ t: 'field', poly, a, crop });
  // A hedgerow along one edge, now and then.
  if (rng.chance(0.22)) {
    const k = rng.int(0, poly.length - 1);
    const s = poly[k];
    const e = poly[(k + 1) % poly.length];
    const L = dist(s, e);
    const c = poly.reduce((m, v) => ({ x: m.x + v.x / poly.length, y: m.y + v.y / poly.length }), { x: 0, y: 0 });
    const mid = { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 };
    const md = dist(c, mid) || 1;
    for (let t = 0.6; t < L - 0.4; t += 1.3) out.hedges.push({ x: s.x + ((e.x - s.x) * t) / L - ((c.x - mid.x) / md) * 0.7, y: s.y + ((e.y - s.y) * t) / L - ((c.y - mid.y) / md) * 0.7 });
  }
}

/** Whether every probe of an outline (its corners, edge middles and centre) passes `free`. */
export function probesOf(poly: Point[]) {
  const c = poly.reduce((m, v) => ({ x: m.x + v.x / poly.length, y: m.y + v.y / poly.length }), { x: 0, y: 0 });
  const out = [c];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.ceil(dist(a, b) / 2));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  // (and a few inside, for big ones)
  for (const v of poly) out.push({ x: (v.x + c.x) / 2, y: (v.y + c.y) / 2 });
  return out;
}

export { pointInPoly };
