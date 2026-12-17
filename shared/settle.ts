// Life in a settlement: what stands round the buildings and in the streets (benches by the inn's
// door, a trough by the smithy, washing lines and woodpiles in the yards, stalls and carts on the
// market square, mud round the well), yards behind the houses, and farmland: fields of uneven
// size along the roads, following them round their bends, with tracks between them.
// Everything comes from the seed (the caller's random numbers), in map units (1 = 5 ft).
// Things put here are furniture outdoors, tied to the building they belong to (or to the square),
// so the DM can move or remove them with it; they never stand in a road, a doorway or a wall.

import { dist, type Point } from './geometry.ts';
import type { BuildingType, Feature } from './places.ts';
import { makeNoise, type Rng } from './random.ts';
import type { Laid } from './pieces.ts';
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
  /** Whether `poly` lies wholly inside one lot tagged `tag` (a yard, say). */
  holds(poly: Point[], tag: number): boolean {
    const box = boxOf(poly, 0);
    const [x0, y0] = this.span(box);
    for (const lot of this.cells.get(x0 * 4099 + y0) ?? []) {
      if (lot.tag !== tag || lot.box[0] > box[0] || lot.box[2] < box[2] || lot.box[1] > box[1] || lot.box[3] < box[3]) continue;
      if (poly.every((p) => pointInPoly(p, lot.poly))) return true;
    }
    return false;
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
  heap(p: Point, a: number, bid: string, n = 3, kinds = ['barrel', 'crate', 'sack'], open = this.open) {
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
      if (this.put(this.rng.chance(0.7) ? kind : this.rng.pick(kinds), q, 1, 1, a + this.rng.range(-0.25, 0.25), bid, 0.02, open)) put++;
    }
    return put;
  }
  /**
   * Puts down a laid-out piece (shared/pieces.ts) whole: false (and nothing put) if one of its
   * needed things doesn't fit; its optional things only where they fit.
   */
  piece(laid: Laid[], bid: string, open = this.open, margin = 0.02): boolean {
    const keep: { l: Laid; poly: Point[] }[] = [];
    // (small things in a heap may overlap a little, a sack leaning on a crate: only their
    // middles must stay apart)
    type Thing = Extract<Laid, { t: 'thing' }>;
    const small = (l: Thing) => l.w === 1 && l.h === 1;
    const middle = (l: Thing) => rect(l.x, l.y, 0.6, 0.6, l.a);
    const clash = (l: Thing, poly: Point[]) => keep.some((k) => k.l.t === 'thing' && (small(k.l) && small(l) ? polysOverlap(middle(k.l), middle(l), 0) : polysOverlap(k.poly, poly, 0)));
    for (const l of laid) {
      if (l.t === 'thing') {
        const poly = rect(l.x, l.y, l.w * 0.92, l.h * 0.92, l.a);
        const ok = !this.doors.some((d) => Math.abs(d.x - l.x) < 2.6 && Math.abs(d.y - l.y) < 2.6 && dist(d, l) < 1.3 + Math.max(l.w, l.h) / 2) && open(poly) && !this.lots.hits(poly, margin) && !clash(l, poly);
        if (ok) keep.push({ l, poly });
        else if (l.need) return false;
      } else if (l.t === 'bed' || l.t === 'pen') {
        if (!open(l.poly) || this.lots.hits(l.poly, 0.1, [LOT.building, LOT.prop, LOT.yard, LOT.field])) return false;
        keep.push({ l, poly: l.poly });
      } else {
        const strip = rect((l.pts[0].x + l.pts[1].x) / 2, (l.pts[0].y + l.pts[1].y) / 2, dist(l.pts[0], l.pts[1]), 1, Math.atan2(l.pts[1].y - l.pts[0].y, l.pts[1].x - l.pts[0].x));
        if (this.lots.hits(strip, 0.1, [LOT.building, LOT.prop, LOT.yard])) return false;
        keep.push({ l, poly: strip });
      }
    }
    const P = (p: Point) => ({ x: r2(p.x), y: r2(p.y) });
    for (const { l, poly } of keep) {
      if (l.t === 'thing') {
        this.lots.add(poly, LOT.prop);
        this.features.push({ t: 'furniture', kind: l.kind, x: r1(l.x), y: r1(l.y), w: l.w, h: l.h, a: r2(l.a), bid });
      } else if (l.t === 'bed') {
        this.lots.add(poly, LOT.yard);
        const e0 = dist(poly[0], poly[1]) >= dist(poly[1], poly[2]);
        const [p, q] = e0 ? [poly[0], poly[1]] : [poly[1], poly[2]];
        this.features.push({ t: 'field', poly: poly.map(P), a: r2(Math.atan2(q.y - p.y, q.x - p.x)), crop: l.crop });
      } else if (l.t === 'pen') {
        this.lots.add(poly, LOT.yard);
        // (all round but for a gap in one side)
        const k = l.gate;
        const pts = [...poly.slice(k + 1), ...poly.slice(0, k + 1)];
        const a = pts[pts.length - 1];
        const b = pts[0];
        const L = dist(a, b);
        const gate = { x: a.x + ((b.x - a.x) * (L - 1.2)) / L, y: a.y + ((b.y - a.y) * (L - 1.2)) / L };
        this.features.push({ t: 'fence', pts: [b, ...pts.slice(1), gate].map(P), bid });
      } else {
        this.features.push({ t: 'road', pts: l.pts.map(P), w: 1 });
      }
    }
    return true;
  }
}

/** A building's own frame: x along its front (0 at the middle), y back from the front wall. */
export interface Frame {
  c: Point;
  u: Point;
  n: Point;
  W: number;
  D: number;
  /** How far back the whole building reaches (wings and all), from its front; D if not given. */
  back?: number;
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
      for (const side of [-1, 1]) if (rng.chance(0.85)) props.heap(front(beside(side, 1.9), 0.6), a, bid, rng.int(1, 3), ['barrel', 'crate', 'sack', 'goods']);
      props.put('sign', front(beside(s0, 1.6), 1.4), 1, 1, a, bid);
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
      // Something by most doors: a bench, a barrel or two, a crate, goods, a stack of wood.
      if (rng.chance(rich ? 0.45 : 0.3)) props.put('bench', front(beside(s0, 2.1), 0.6), 2, 1, a, bid);
      if (rng.chance(0.75)) props.heap(front(beside(-s0, 1.8), 0.6), a, bid, rng.int(1, 2), ['barrel', 'barrel', 'crate', 'goods', 'bucket']);
      if (rng.chance(0.3)) props.put('firewood', sideWall(rng.chance(0.5) ? 1 : -1, f.D * 0.5, 0.6), 2, 1, a + Math.PI / 2, bid);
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
  // (a little narrower than the house: its neighbours stand close)
  const tries: [number, number][] = [
    [0, f.W - 0.3],
    [-f.W / 4, f.W / 2 - 0.3],
    [f.W / 4, f.W / 2 - 0.3],
  ];
  for (const [mid, wd] of tries) {
    for (let d = depth; d >= 2.5; d -= 1) {
      const y0 = (f.back ?? f.D) + 0.15;
      const p0 = local(f, mid - wd / 2, y0);
      const p1 = local(f, mid + wd / 2, y0);
      const p2 = local(f, mid + wd / 2, y0 + d);
      const p3 = local(f, mid - wd / 2, y0 + d);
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
      // (corner to corner, broken where the gate is)
      const run: Point[] = [P(sides[0][0])];
      const runs: Point[][] = [];
      sides.forEach(([a, b], k) => {
        if (k === gate && dist(a, b) > 3) {
          const t1 = 0.5 - 0.8 / dist(a, b);
          const t2 = 0.5 + 0.8 / dist(a, b);
          run.push(P({ x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 }));
          runs.push(run.splice(0));
          run.push(P({ x: a.x + (b.x - a.x) * t2, y: a.y + (b.y - a.y) * t2 }));
        }
        run.push(P(b));
      });
      if (run.length > 1) runs.push(run);
      // (a hedge instead of a fence now and then: a few bushes along the back)
      for (const r of runs) if (r.length > 1) out.features.push({ t: 'fence', pts: r, bid });
      // What's in it, against the house's back wall and in the corners.
      const ya = along(f);
      const inner = (x: number, y: number) => local(f, mid + x, y0 + y);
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
 * Fields along a stretch of road (from `d0` to `d1` along it, on one side), as on old maps: in
 * furlongs, each a block of long strips or a few broader fields laid side by side, square to a
 * straight stretch of the road (so each block lies a little differently as the road bends), one
 * or two deep; a grass verge between neighbours, now and then a track between blocks. Mostly
 * rectangles, all fitting together. `ok` says whether ground is free for a field.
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
  for (let d = d0; d < d1 - 8; ) {
    const len = Math.min(d1 - d, rng.range(16, 32));
    // The block's frame: along the chord of this stretch, square off it (give or take a little).
    const p0 = at(d).p;
    const p1 = at(d + len).p;
    const L = dist(p0, p1) || 1;
    const u = { x: (p1.x - p0.x) / L, y: (p1.y - p0.y) / L };
    const tilt = rng.range(-0.06, 0.06);
    const n0 = { x: -u.y * side, y: u.x * side };
    const n = { x: n0.x * Math.cos(tilt) - n0.y * Math.sin(tilt) * side, y: n0.y * Math.cos(tilt) + n0.x * Math.sin(tilt) * side };
    // (clear of the road where it bows out towards this side)
    let bow = 0;
    for (let k = 0; k <= 8; k++) {
      const q = at(d + (len * k) / 8).p;
      bow = Math.max(bow, (q.x - p0.x) * n.x + (q.y - p0.y) * n.y);
    }
    const base = bow + roadW / 2 + 1.2;
    const P = (x: number, y: number) => ({ x: p0.x + u.x * x + n.x * y, y: p0.y + u.y * x + n.y * y });
    // Long strips (most), or a few broad fields.
    const strips = rng.chance(0.6);
    const depths: number[] = [];
    for (let t = 0, back = base; t < tiers; t++) {
      back += strips ? rng.range(dmin + 3, dmax + 3) : rng.range(dmin, dmax);
      depths.push(back);
    }
    // (divided over the years, not with a ruler: the back of each tier runs a little askew, and
    // the boundaries between neighbours lean and drift, so corners are seldom quite square;
    // neighbours still share their boundaries)
    const slopes = depths.map(() => rng.range(-0.09, 0.09));
    const backAt = (t: number, x: number) => (t < 0 ? base : depths[t] + slopes[t] * (x - L / 2));
    for (let t = 0; t < tiers; t++) {
      let lean = rng.range(-1.2, 1.2);
      for (let x = 0; x < L - 3; ) {
        const wd = Math.min(L - x, strips ? rng.range(wmin * 0.6, wmin * 1.1) : rng.range(wmin * 1.2, wmax));
        if (wd < 3.5) break;
        // (the boundary on the far side leans its own way, a little more or less than this one)
        const next = x + wd >= L - 3 ? 0 : Math.max(-2.2, Math.min(2.2, lean + rng.range(-1.1, 1.1)));
        const x0 = x;
        const x1 = x + wd;
        const l0 = x0 === 0 ? 0 : lean;
        const ya0 = backAt(t - 1, x0) + 0.3;
        const yb0 = backAt(t - 1, x1) + 0.3;
        const ya1 = backAt(t, x0 + l0) - 0.3;
        const yb1 = backAt(t, x1 + next) - 0.3;
        const poly = [P(x0 + 0.3, ya0), P(x1 - 0.3, yb0), P(x1 + next - 0.3, yb1), P(x0 + l0 + 0.3, ya1)];
        if (area(poly) >= 24 && ok(poly)) out.fields.push(poly.map((p) => ({ x: r2(p.x), y: r2(p.y) })));
        x += wd;
        lean = next;
      }
    }
    // Between blocks: a track back to the furthest fields, or just a strip of grass.
    const track = rng.chance(0.45);
    if (track) {
      const t0 = P(L + 0.8, base - 1.2 - roadW / 2 + 0.2);
      const t1 = P(L + 0.8, depths[tiers - 1] - 0.5);
      out.tracks.push([t0, t1].map((p) => ({ x: r2(p.x), y: r2(p.y) })));
    }
    d += len + (track ? 1.6 : 0.6);
  }
}

/**
 * A gentle warp of the ground: moves a point up to about `amp` squares, smoothly (points close
 * together move alike), so lines through it bend a little and neighbours' shared edges bend alike.
 */
export function groundWarp(seed: number, amp: number, scale = 10) {
  const nx = makeNoise(seed ^ 0x51f1);
  const ny = makeNoise(seed ^ 0x2b7c);
  return (p: Point, k = 1): Point => ({ x: p.x + (nx(p.x, p.y, scale) - 0.5) * 2.6 * amp * k, y: p.y + (ny(p.x, p.y, scale) - 0.5) * 2.6 * amp * k });
}
export type Warp = ReturnType<typeof groundWarp>;

/**
 * A line (or a closed outline) as hand-made: points about `step` apart, each moved by the warp
 * (by `k(p)` of it: 0 where it must stay put), rounded to hundredths.
 */
export function wobbly(pts: Point[], closed: boolean, warp: Warp, step = 2.4, k: (p: Point) => number = () => 1): Point[] {
  const out: Point[] = [];
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const m = Math.max(1, Math.round(dist(a, b) / step));
    for (let j = 0; j < m; j++) out.push({ x: a.x + ((b.x - a.x) * j) / m, y: a.y + ((b.y - a.y) * j) / m });
  }
  if (!closed) out.push(pts[pts.length - 1]);
  return out.map((p) => {
    const q = warp(p, k(p));
    return { x: r2(q.x), y: r2(q.y) };
  });
}

/** What grows in a field: tilled soil, green crops, ripe grain, or left fallow (grass in a fence). */
export function pickCrop(rng: Rng): Crop {
  const r = rng();
  return r < 0.3 ? 'soil' : r < 0.58 ? 'green' : r < 0.8 ? 'gold' : 'fallow';
}

/**
 * The field (or the fenced pasture of a fallow one), its furrows along its longer sides. With a
 * `warp` its edges bend a little as hand-made ones do, and it is bounded as fields are, a side at
 * a time: a low stone wall along some sides, a hedgerow, open grass (else the screens give it a
 * wall or a fence all round, or nothing).
 */
export function fieldFeatures(rng: Rng, poly: Point[], crop: Crop, out: Farmland, warp?: Warp) {
  const e0 = dist(poly[0], poly[1]);
  const e1 = dist(poly[1], poly[2]);
  const [p, q] = e0 > e1 ? [poly[0], poly[1]] : [poly[1], poly[2]];
  const a = r2(Math.atan2(q.y - p.y, q.x - p.x));
  const n = poly.length;
  // (each side bent by the warp; neighbouring sides share their corner)
  const sides = poly.map((v, i) => (warp ? wobbly([v, poly[(i + 1) % n]], false, warp) : [v, poly[(i + 1) % n]].map((w) => ({ x: r2(w.x), y: r2(w.y) }))));
  const shape = sides.flatMap((l) => l.slice(0, -1));
  const c = poly.reduce((m, v) => ({ x: m.x + v.x / n, y: m.y + v.y / n }), { x: 0, y: 0 });
  /** A run of sides from k on, as one line. */
  const run = (k: number, m: number) => Array.from({ length: m }, (_, j) => sides[(k + j) % n]).flatMap((l, j) => (j ? l.slice(1) : l));
  /** The line cut short by `cut` squares at its end (a gateway). */
  const short = (line: Point[], cut: number) => {
    const pts = [...line];
    let left = cut;
    while (pts.length > 2 && left > 0) {
      const L = dist(pts[pts.length - 2], pts[pts.length - 1]);
      if (L > left + 0.3) {
        const e = pts[pts.length - 1];
        const s0 = pts[pts.length - 2];
        pts[pts.length - 1] = { x: r2(e.x + ((s0.x - e.x) * left) / L), y: r2(e.y + ((s0.y - e.y) * left) / L) };
        return pts;
      }
      pts.pop();
      left -= L;
    }
    return pts;
  };
  const hedgeAlong = (k: number) => {
    const line = sides[k];
    for (let i = 0; i < line.length - 1; i++) {
      const s = line[i];
      const e = line[i + 1];
      const L = dist(s, e);
      const mid = { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 };
      const md = dist(c, mid) || 1;
      for (let t = i ? 0 : 0.6; t < L - (i === line.length - 2 ? 0.4 : 0); t += 1.3) out.hedges.push({ x: s.x + ((e.x - s.x) * t) / L - ((c.x - mid.x) / md) * 0.7, y: s.y + ((e.y - s.y) * t) / L - ((c.y - mid.y) / md) * 0.7 });
    }
  };
  if (crop === 'fallow') {
    // A pasture: a fence round it with a gateway, grass inside (one side now and then a hedgerow
    // instead).
    const k = rng.int(0, n - 1);
    if (warp && rng.chance(0.3)) {
      // (the fence round three sides, the fourth a hedge)
      out.features.push({ t: 'fence', pts: short(run(k + 1, n - 1), 1.6), look: 'rail' }, { t: 'fence', pts: sides[k], look: 'hedge' });
      return;
    }
    const line = run(k + 1, n);
    out.features.push({ t: 'fence', pts: short(line, 1.4), ...(warp ? { look: 'rail' as const } : {}) });
    return;
  }
  out.features.push({ t: 'field', poly: shape, a, crop });
  // Its bounds: walled along some sides only, with open grass or a hedgerow along the others.
  let hedge = rng.chance(0.22);
  if (warp && rng.chance(0.6)) {
    const k = rng.int(0, n - 1);
    const m = rng.int(1, 3);
    const line = run(k, m);
    const r = rng();
    out.features.push({ t: 'fence', pts: m === 3 ? short(line, 1.6) : line, look: r < 0.5 ? 'drystone' : r < 0.75 ? 'rail' : 'hedge' });
    // (another side a hedge now and then; the rest open to the grass)
    if (rng.chance(0.4)) out.features.push({ t: 'fence', pts: sides[(k + m + rng.int(0, n - m - 1)) % n], look: 'hedge' });
    hedge = false;
  }
  // A hedgerow along one edge, now and then.
  if (hedge) hedgeAlong(rng.int(0, n - 1));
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
