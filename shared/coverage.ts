// How full a settlement is: each square inside it is a building, a street, a yard or garden, or
// nothing (bare ground no one uses). Used by the tests and to tune the generators; the screens
// don't need it.
import type { Point } from './geometry.ts';
import type { Feature } from './places.ts';
import { pointInPoly } from './shapes.ts';

export interface Coverage {
  /** Squares inside the settlement (surrounded by buildings), water left out. */
  inside: number;
  building: number;
  street: number;
  yard: number;
  nothing: number;
  /** nothing / inside */
  empty: number;
}

type Box = [number, number, number, number];
const boxOf = (pts: Point[], m: number): Box => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return [x0 - m, y0 - m, x1 + m, y1 + m];
};

function hull(pts: Point[]): Point[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Point[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  const up: Point[] = [];
  for (const q of [...p].reverse()) {
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

const segDist = (p: Point, a: Point, b: Point) => {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(p.x - a.x - vx * t, p.y - a.y - vy * t);
};

/**
 * Every square of the map, sorted: inside the settlement is everything inside the town wall, or
 * without one, inside the outline round its houses (gaps of up to 18 squares bridged). Building: under a
 * roof or within half a square of its walls (eaves, doorsteps). Street: roads, squares,
 * bridges, with a square's verge along a street. Town walls count as building. Yard: fenced yards, gardens and fields, and within a square of things standing about
 * or trees. Water is left out.
 */
export function coverageOf(features: Feature[], size: { w: number; h: number }): Coverage & { grid: Uint8Array } {
  const { w, h } = size;
  const grid = new Uint8Array(w * h); // 0 outside, 1 nothing, 2 building, 3 street, 4 yard, 5 water
  const buildings = features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building');
  // (a town wall: in pieces between its gates; inside is inside all of them)
  const wallPts = features.flatMap((f) => (f.t === 'fence' && f.stone ? f.pts : []));
  const wall = wallPts.length > 8 ? { pts: hull(wallPts) } : null;
  const shrunk = wall ? null : settledMask(buildings.map((b) => b.poly), w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = { x: x + 0.5, y: y + 0.5 };
      if (wall ? pointInPoly(p, wall.pts) : shrunk![i]) grid[i] = 1;
    }
  // Paint shapes over the squares inside.
  const paint = (box: Box, v: number, hit: (p: Point) => boolean) => {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w - 1, Math.ceil(box[2]));
    const y1 = Math.min(h - 1, Math.ceil(box[3]));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        if (grid[i] === 0 || grid[i] === 5) continue;
        if (v !== 5 && grid[i] > 1 && grid[i] <= v) continue; // (the lower kind wins: building, street, yard)
        if (hit({ x: x + 0.5, y: y + 0.5 })) grid[i] = v;
      }
  };
  const line = (pts: Point[], r: number) => (p: Point) => {
    for (let i = 0; i < pts.length - 1; i++) if (segDist(p, pts[i], pts[i + 1]) < r) return true;
    return false;
  };
  const byBid = new Map<string, Point[]>();
  for (const f of features) {
    if (f.t === 'water') paint(boxOf(f.pts, f.w), 5, line(f.pts, f.w / 2));
  }
  for (const f of features) {
    switch (f.t) {
      case 'road':
        // (with its verge: the strip before the house fronts, where the doorsteps are)
        paint(boxOf(f.pts, f.w), 3, line(f.pts, f.w / 2 + 1));
        break;
      case 'square':
        paint(boxOf(f.poly, 1), 3, (p) => pointInPoly(p, f.poly));
        break;
      case 'bridge':
        paint(boxOf([f.a, f.b], f.w), 3, line([f.a, f.b], f.w / 2));
        break;
      case 'field':
        paint(boxOf(f.poly, 1), 4, (p) => pointInPoly(p, f.poly));
        break;
      case 'fence':
        // (a town wall: its walk and towers)
        if (f.stone) {
          paint(boxOf(f.pts, 2), 2, line(f.pts, 1.6));
          break;
        }
        if (f.bid) {
          if (!byBid.has(f.bid)) byBid.set(f.bid, []);
          byBid.get(f.bid)!.push(...f.pts);
        } else paint(boxOf(f.pts, 1), 4, line(f.pts, 1));
        break;
      case 'furniture':
        paint(boxOf([f], Math.max(f.w, f.h) / 2 + 1), 4, (p) => Math.hypot(p.x - f.x, p.y - f.y) < Math.max(f.w, f.h) / 2 + 1);
        break;
      case 'puddle':
        paint(boxOf(f.poly, 1), 4, (p) => pointInPoly(p, f.poly));
        break;
      case 'tree':
        paint(boxOf([f], f.r + 1), 4, (p) => Math.hypot(p.x - f.x, p.y - f.y) < f.r + 0.5);
        break;
      case 'well':
        paint(boxOf([f], 2), 4, (p) => Math.hypot(p.x - f.x, p.y - f.y) < 1.8);
        break;
    }
  }
  // Fenced yards and gardens: the ground the fence runs round.
  for (const pts of byBid.values()) {
    const hl = hull(pts);
    if (hl.length >= 3) paint(boxOf(hl, 0), 4, (p) => pointInPoly(p, hl));
  }
  for (const b of buildings) {
    const parts = b.parts?.length ? b.parts : null;
    paint(boxOf(b.poly, 1.2), 2, (p) =>
      parts
        ? parts.some((q) => {
            const dx = p.x - q.x;
            const dy = p.y - q.y;
            const c = Math.cos(q.a);
            const s = Math.sin(q.a);
            return Math.abs(dx * c + dy * s) < q.w / 2 + 0.5 && Math.abs(-dx * s + dy * c) < q.h / 2 + 0.5;
          })
        : pointInPoly(p, b.poly) || line([...b.poly, b.poly[0]], 0.5)(p),
    );
  }
  const count = [0, 0, 0, 0, 0, 0];
  for (const v of grid) count[v]++;
  const inside = count[1] + count[2] + count[3] + count[4];
  return { inside, nothing: count[1], building: count[2], street: count[3], yard: count[4], empty: inside ? count[1] / inside : 0, grid };
}

/**
 * The squares inside a settlement without a wall: inside the outline one would draw round its
 * houses, bridging gaps between them of up to 2R squares (each house's squares grown by R, then
 * the whole shrunk back by R). 1 inside, 0 outside, a square each.
 */
export function settledMask(houses: Point[][], w: number, h: number, R = 9): Uint8Array {
  const marked = new Uint8Array(w * h);
  for (const poly of houses) {
    const [x0, y0, x1, y1] = boxOf(poly, 0);
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(h - 1, Math.ceil(y1)); y++)
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(w - 1, Math.ceil(x1)); x++) if (pointInPoly({ x: x + 0.5, y: y + 0.5 }, poly)) marked[y * w + x] = 1;
  }
  const grown = distanceFrom(marked, w, h);
  const outside = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) outside[i] = grown[i] > R ? 1 : 0;
  const shrunk = distanceFrom(outside, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = shrunk[i] > R ? 1 : 0;
  return out;
}

/** How far each square is from the nearest marked one, in squares (roughly: 1 straight, 1.4 across). */
function distanceFrom(marked: Uint8Array, w: number, h: number): Float32Array {
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = marked[i] ? 0 : 1e9;
  const relax = (i: number, j: number, c: number) => {
    if (d[j] + c < d[i]) d[i] = d[j] + c;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x > 0) relax(i, i - 1, 1);
      if (y > 0) {
        relax(i, i - w, 1);
        if (x > 0) relax(i, i - w - 1, 1.41);
        if (x < w - 1) relax(i, i - w + 1, 1.41);
      }
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (x < w - 1) relax(i, i + 1, 1);
      if (y < h - 1) {
        relax(i, i + w, 1);
        if (x < w - 1) relax(i, i + w + 1, 1.41);
        if (x > 0) relax(i, i + w - 1, 1.41);
      }
    }
  return d;
}

/**
 * How much of a village's core is open grass nobody uses: the share of squares within `radius`
 * of `centre` (water left out) that are more than a step from anything: a building (with its
 * eaves), a street or the square (with its verge), a field or garden bed, a thing standing
 * about, a tree, a fence or the well. 0 = built up and busy everywhere.
 */
export function openGrassIn(features: Feature[], size: { w: number; h: number }, centre: Point, radius: number): { core: number; open: number; share: number; grid: Uint8Array } {
  const { w, h } = size;
  const grid = new Uint8Array(w * h); // 0 outside the core, 1 open grass, 2 used, 3 water
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) if (Math.hypot(x + 0.5 - centre.x, y + 0.5 - centre.y) < radius) grid[y * w + x] = 1;
  const paint = (box: Box, v: number, hit: (p: Point) => boolean) => {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w - 1, Math.ceil(box[2]));
    const y1 = Math.min(h - 1, Math.ceil(box[3]));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        if (grid[i] === 1 && hit({ x: x + 0.5, y: y + 0.5 })) grid[i] = v;
      }
  };
  const near = (pts: Point[], r: number) => (p: Point) => {
    if (pts.length === 1) return Math.hypot(p.x - pts[0].x, p.y - pts[0].y) < r;
    for (let i = 0; i < pts.length - 1; i++) if (segDist(p, pts[i], pts[i + 1]) < r) return true;
    return false;
  };
  const step = 1.5;
  for (const f of features) if (f.t === 'water') paint(boxOf(f.pts, f.w), 3, near(f.pts, f.w / 2 + 0.5));
  for (const f of features) {
    switch (f.t) {
      case 'road':
        paint(boxOf(f.pts, f.w + step), 2, near(f.pts, f.w / 2 + step));
        break;
      case 'square':
      case 'field':
        paint(boxOf(f.poly, step), 2, (p) => pointInPoly(p, f.poly) || near([...f.poly, f.poly[0]], step)(p));
        break;
      case 'building':
        paint(boxOf(f.poly, step + 1), 2, (p) => pointInPoly(p, f.poly) || near([...f.poly, f.poly[0]], step + 0.5)(p));
        break;
      case 'fence':
        paint(boxOf(f.pts, 1), 2, near(f.pts, 0.8));
        break;
      case 'furniture':
        paint(boxOf([f], Math.max(f.w, f.h) / 2 + step), 2, near([f], Math.max(f.w, f.h) / 2 + step));
        break;
      case 'tree':
        paint(boxOf([f], f.r + 1), 2, near([f], f.r + 0.5));
        break;
      case 'well':
        paint(boxOf([f], 3), 2, near([f], 2.5));
        break;
      case 'bridge':
        paint(boxOf([f.a, f.b], f.w + step), 2, near([f.a, f.b], f.w / 2 + step));
        break;
    }
  }
  let core = 0;
  let open = 0;
  for (const v of grid) {
    if (v === 1 || v === 2) core++;
    if (v === 1) open++;
  }
  return { core, open, share: core ? open / core : 0, grid };
}
