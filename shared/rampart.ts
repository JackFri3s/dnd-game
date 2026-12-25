// The wall round a village, a town or a city, as the rules see it: which squares one can stand on
// up there (the wall walk, the towers, the bridge over a gate, the steps of the stairs) and how
// high they are, which squares under it are solid, where the stairs and ladders go up, and the
// lines that stop a step and a look. All of it is worked out from the wall's own feature (its
// line, thickness, towers, gatehouses and ways up), so a saved map only carries that.
//
// There are two levels and no more: the ground, and up on the wall (a token's `up`, in feet). One
// spot can be both: a guard on the bridge over a gate stands right above whoever walks through.

import type { Point } from './geometry.ts';
import type { Feature } from './places.ts';
import { boxOf, distToSegment, edges, overlaps, pointInPoly, r2, rect, segmentIntersection } from './shapes.ts';

export type Rampart = Extract<Feature, { t: 'rampart' }>;

/** The battlements (a town's) or the logs (a palisade's) along the outside: this wide. */
export const parapetOf = (f: Rampart) => (f.kind === 'stone' ? 0.45 : 0.5);

/** What sort of place keeps this wall: it tells in what stands on it and up against it, and how it is looked after. */
export type Temper = 'kept' | 'patched' | 'garrison' | 'merchants';
export function wallTemper(seed: number, words: string): Temper {
  if (/war|siege|ruin|abandon|haunt|curs|desolat|burn|attack|undead|plague|poor|shabby/i.test(words)) return 'patched';
  if (/garrison|fort|soldier|army|border|frontier/i.test(words)) return 'garrison';
  if (/merchant|trade|trading|rich|wealthy|port\b/i.test(words)) return 'merchants';
  return (['kept', 'garrison', 'merchants', 'patched'] as const)[(((seed ^ (seed >>> 7)) % 4) + 4) % 4];
}

// ---------------------------------------------------------------------------
// Its shape, in pieces (for walls, for keeping clear of it, and for drawing it)
// ---------------------------------------------------------------------------

/** A line moved sideways by `d` squares (more than 0: inwards), its corners kept sharp. */
export function alongside(pts: Point[], d: number): Point[] {
  const normals = pts.slice(1).map((q, i) => {
    const p = pts[i];
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    return { x: -(q.y - p.y) / len, y: (q.x - p.x) / len };
  });
  return pts.map((p, i) => {
    const a = normals[Math.max(0, i - 1)];
    const b = normals[Math.min(normals.length - 1, i)];
    const k = 1 + a.x * b.x + a.y * b.y;
    return { x: p.x + ((a.x + b.x) / k) * d, y: p.y + ((a.y + b.y) / k) * d };
  });
}

/** The strip beside a line between two distances from it, one piece per stretch. */
export function strip(pts: Point[], from: number, to: number): Point[][] {
  const a = alongside(pts, from);
  const b = alongside(pts, to);
  return a.slice(1).map((q, i) => [a[i], q, b[i + 1], b[i]]);
}

type Gate = Rampart['gates'][number];

/** A point of a gatehouse: `along` the wall from its middle, `across` it (more than 0: inwards). */
export const gatePoint = (g: Pick<Gate, 'x' | 'y' | 'a'>, along: number, across: number): Point => ({
  x: g.x + Math.cos(g.a) * along - Math.sin(g.a) * across,
  y: g.y + Math.sin(g.a) * along + Math.cos(g.a) * across,
});

/** The two blocks beside a gate's passage. */
export function gateBlocks(g: Gate): Point[][] {
  const deep = (g.len - g.w) / 2;
  return [-1, 1].map((side) => {
    const c = gatePoint(g, side * (g.w / 2 + deep / 2), 0);
    return rect(c.x, c.y, deep, g.d, g.a);
  });
}

/** The bridge of boards over a wall's ditch, before its first road gate: from, to, and how wide. */
export function ditchBridge(f: Rampart): { a: Point; b: Point; w: number } | null {
  const g = f.gates.find((x) => x.over === 'road');
  if (!g || !f.ditch?.length) return null;
  // (the ditch passes right before it there)
  const under = f.ditch.flatMap((l) => [l[0], l[l.length - 1]]).find((p) => Math.abs((p.x - g.x) * Math.cos(g.a) + (p.y - g.y) * Math.sin(g.a)) < 0.1);
  if (!under) return null;
  const q = Math.hypot(under.x - g.x, under.y - g.y);
  return { a: gatePoint(g, 0, -q - 1.6), b: gatePoint(g, 0, -q + 1.6), w: g.w + 0.6 };
}

/** Everything of it that stands solid on the ground (a guard room's walls aren't: see `roomWalls`). */
export function rampartSolids(f: Rampart): Point[][] {
  return [
    ...f.lines.flatMap((pts) => strip(pts, -f.thick / 2, f.thick / 2)),
    ...f.towers.map((t) => rect(t.x, t.y, t.w, t.d, t.a)),
    ...f.gates.flatMap((g) => (g.rooms ? [] : gateBlocks(g))),
    ...f.ups.filter((u) => u.kind === 'stairs').map((u) => rect(u.x, u.y, u.w, u.d, u.a)),
  ];
}

/** The guard rooms of a gate, inside their walls. */
export const guardRooms = (g: Gate): Point[][] => {
  if (!g.rooms) return [];
  const [near, far, deep] = [g.w / 2 + 0.3, g.len / 2 - 0.3, g.d / 2 - 0.3];
  return [-1, 1].map((side) => [gatePoint(g, side * near, -deep), gatePoint(g, side * far, -deep), gatePoint(g, side * far, deep), gatePoint(g, side * near, deep)]);
};

/** A guard room beside a gate: its four walls, with a way in from the passage two squares wide. */
function roomWalls(g: Gate): number[][] {
  if (!g.rooms) return [];
  const deep = g.d / 2 - 0.3;
  return [-1, 1].flatMap((side) => {
    const at = (along: number, across: number) => gatePoint(g, side * along, across);
    const [near, far] = [g.w / 2 + 0.3, g.len / 2 - 0.3];
    const line = (a: Point, b: Point) => [a.x, a.y, b.x, b.y];
    return [
      line(at(near, -deep), at(far, -deep)),
      line(at(far, -deep), at(far, deep)),
      line(at(far, deep), at(near, deep)),
      line(at(near, -deep), at(near, -1)),
      line(at(near, 1), at(near, deep)),
    ];
  });
}

/** The bridge over a gate: straight over the way through, and its jutting front (its corners slanting). */
export function gateDeck(g: Gate): Point[][] {
  const deck = rect(g.x, g.y, g.len, g.d, g.a);
  if (!g.jut) return [deck];
  const [b, q, j] = [g.w / 2 + 0.7, -g.d / 2, g.jut];
  return [deck, [gatePoint(g, -b, 0), gatePoint(g, -b, q), gatePoint(g, j - b, q - j), gatePoint(g, b - j, q - j), gatePoint(g, b, q), gatePoint(g, b, 0)]];
}

/** Everything one can stand on up there, in pieces that touch or overlap: together they are one floor. */
export const rampartDeck = (f: Rampart): Point[][] => [
  ...(f.walk ? f.lines.flatMap((l) => strip(l, -f.thick / 2, f.thick / 2)) : []),
  ...f.towers.map((t) => rect(t.x, t.y, t.w, t.d, t.a)),
  ...f.gates.filter((g) => g.top).flatMap(gateDeck),
];

/** One side of the outline round the top: the floor on the right hand of a to b. */
export interface Rim {
  a: Point;
  b: Point;
  /** On the outside of the wall, where the battlements stand (else: on the side of the houses). */
  out: boolean;
}

const rims = new WeakMap<Rampart, Rim[][]>();

/** The outline round the whole top of a wall, as one building: loops of straight sides, each going on where the last ended. */
export function rampartRim(f: Rampart): Rim[][] {
  let known = rims.get(f);
  if (!known) {
    // Which side of the wall's middle line a point is on.
    const middles = [...f.lines.flatMap((l) => l.slice(1).map((q, i) => [l[i], q])), ...f.gates.map((g) => [gatePoint(g, -g.len / 2, 0), gatePoint(g, g.len / 2, 0)])];
    const across = (p: Point) => {
      let [best, side] = [Infinity, 0];
      for (const [a, b] of middles) {
        const d = distToSegment(p, a, b);
        const q = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / (Math.hypot(b.x - a.x, b.y - a.y) || 1);
        // (at a corner two of them are as near: the one it lies more to the side of tells)
        if (d < best - 0.001 || (d < best + 0.001 && Math.abs(q) > Math.abs(side))) [best, side] = [d, q];
      }
      return side;
    };
    known = around(rampartDeck(f)).map((loop) =>
      loop.map((a, i) => {
        const b = loop[(i + 1) % loop.length];
        return { a, b, out: across({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) < 0.02 };
      }),
    );
    rims.set(f, known);
  }
  return known;
}

/** The outline round some convex pieces that overlap or touch, as loops with the inside on the right hand. */
function around(pieces: Point[][]): Point[][] {
  const polys = pieces.map((p) => (p.reduce((a, q, i) => a + q.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * q.y, 0) < 0 ? [...p].reverse() : p));
  const boxes = polys.map((p) => boxOf(p, 0.05));
  const NEAR = 0.02;
  const parts: { a: Point; b: Point }[] = [];
  polys.forEach((poly, i) => {
    const others = polys.flatMap((q, j) => (j !== i && overlaps(boxes[i], boxes[j]) ? [{ q, j }] : []));
    poly.forEach((a, k) => {
      const b = poly[(k + 1) % poly.length];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < NEAR) return;
      const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
      const cuts = [0, L];
      for (const { q } of others)
        q.forEach((c, m) => {
          const d = q[(m + 1) % q.length];
          const x = segmentIntersection(a, b, c, d);
          if (x) cuts.push((x.x - a.x) * u.x + (x.y - a.y) * u.y);
          if (distToSegment(c, a, b) < NEAR) cuts.push((c.x - a.x) * u.x + (c.y - a.y) * u.y);
        });
      cuts.sort((x, y) => x - y);
      for (let n = 1; n < cuts.length; n++) {
        const [t0, t1] = [cuts[n - 1], cuts[n]];
        if (t1 - t0 < NEAR) continue;
        const m = { x: a.x + (u.x * (t0 + t1)) / 2, y: a.y + (u.y * (t0 + t1)) / 2 };
        const hidden = others.some(({ q, j }) => {
          let least = Infinity;
          let same = false;
          q.forEach((c, e) => {
            const d = q[(e + 1) % q.length];
            const l = Math.hypot(d.x - c.x, d.y - c.y) || 1;
            const deep = ((d.x - c.x) * (m.y - c.y) - (d.y - c.y) * (m.x - c.x)) / l;
            if (deep < least) [least, same] = [deep, (d.x - c.x) * u.x + (d.y - c.y) * u.y > 0];
          });
          // (on its very edge: two that face each other close up, of two alike one stays)
          return least > NEAR || (least > -NEAR && (!same || j < i));
        });
        if (!hidden) parts.push({ a: { x: a.x + u.x * t0, y: a.y + u.y * t0 }, b: { x: a.x + u.x * t1, y: a.y + u.y * t1 } });
      }
    });
  });
  // One after the other round, straight on where two make one side.
  const loops: Point[][] = [];
  const left = new Set(parts);
  for (const first of parts) {
    if (!left.delete(first)) continue;
    const pts = [first.a];
    let at = first;
    for (;;) {
      let next: (typeof parts)[number] | null = null;
      let near = 0.12;
      for (const p of left) {
        const d = Math.hypot(p.a.x - at.b.x, p.a.y - at.b.y);
        if (d < near) [next, near] = [p, d];
      }
      if (!next) break;
      left.delete(next);
      pts.push(next.a);
      at = next;
    }
    const loop = pts.filter((p, i) => {
      const [o, q] = [pts[(i + pts.length - 1) % pts.length], pts[(i + 1) % pts.length]];
      const turn = Math.atan2((p.x - o.x) * (q.y - p.y) - (p.y - o.y) * (q.x - p.x), (p.x - o.x) * (q.x - p.x) + (p.y - o.y) * (q.y - p.y));
      return Math.abs(turn) > 0.02;
    });
    if (loop.length > 2) loops.push(loop);
  }
  return loops;
}

/** The outside edge of the wall walk, where the battlements stand: cover from those below. */
function battlements(f: Rampart): number[][] {
  if (f.kind === 'stone') return rampartRim(f).flatMap((loop) => loop.filter((r) => r.out).map(({ a, b }) => [a.x, a.y, b.x, b.y]));
  const lines = (pts: Point[]) => pts.slice(1).map((q, i) => [pts[i].x, pts[i].y, q.x, q.y]);
  return [
    ...f.lines.flatMap((pts) => lines(alongside(pts, -f.thick / 2))),
    // (a lookout is open on the inside, where its ladder is)
    ...f.towers.flatMap((t) => edges(rect(t.x, t.y, t.w, t.d, t.a)).filter((_, i) => i !== 2)),
    ...f.gates.filter((g) => g.top).map((g) => {
      const [a, b] = [gatePoint(g, -g.len / 2, -g.d / 2), gatePoint(g, g.len / 2, -g.d / 2)];
      return [a.x, a.y, b.x, b.y];
    }),
  ];
}

// ---------------------------------------------------------------------------
// The squares up there
// ---------------------------------------------------------------------------

/** Squares by one number (as grid.ts counts them): the square a point is in. */
const WIDE = 65536;
export const squareKey = (x: number, y: number) => Math.floor(y) * WIDE + Math.floor(x);

/** A step from the ground to the wall or back: which square, and what it costs (in squares). */
interface Link {
  to: number;
  squares: number;
}

export interface WallTops {
  /** Squares one can stand on up there: how high, in feet. */
  tops: Map<number, number>;
  /** Squares filled by the wall on the ground: whoever is set down there stands on top. */
  solid: Set<number>;
  /** Steps of the stairs: slow going. */
  steps: Set<number>;
  /** From the square at the foot of the stairs or a ladder, up; and from up there back down. */
  up: Map<number, Link>;
  down: Map<number, Link>;
  /** What stops a look on the ground, and one from the ground to someone up there. */
  faces: number[][];
  facesUp: number[][];
  /** What stops a step on the ground. */
  walls: number[][];
  battlements: number[][];
}

/**
 * Climbing: "While you're climbing, each foot of movement costs 1 extra foot" (SRD 5.2.1). A ladder
 * goes straight up, so 10 feet of it cost 20 feet: 4 squares.
 */
const ladderSquares = (feet: number) => Math.ceil((feet * 2) / 5);

const cache = new WeakMap<Feature[], WallTops | null>();

/** The walls of a place one can go up on, worked out once per map (null: it has none). */
export function wallTops(features: Feature[] | undefined): WallTops | null {
  if (!features) return null;
  let out = cache.get(features);
  if (out === undefined) {
    const list = features.filter((f): f is Rampart => f.t === 'rampart');
    out = list.length ? workOut(list) : null;
    cache.set(features, out);
  }
  return out;
}

function workOut(list: Rampart[]): WallTops {
  const out: WallTops = { tops: new Map(), solid: new Set(), steps: new Set(), up: new Map(), down: new Map(), faces: [], facesUp: [], walls: [], battlements: [] };
  for (const f of list) {
    const solids = rampartSolids(f);
    for (const poly of solids) squaresIn(poly, (k) => out.solid.add(k));
    for (const k of standing(f)) out.tops.set(k, f.high);
    for (const u of f.ups) {
      const path = u.path.map((p) => squareKey(p.x, p.y));
      const n = path.length - 1;
      // (the steps between the ground and the walk, each a little higher)
      // (one more than it takes: the last is their landing, level with the walk)
      const steps = n - 2 >= Math.round(f.high / 5) ? n - 1 : n;
      for (let i = 1; i < n; i++) {
        out.tops.set(path[i], Math.round((f.high * i) / steps));
        if (i < steps) out.steps.add(path[i]);
      }
      const ladder = u.kind === 'ladder' ? ladderSquares(f.high) : 0;
      out.up.set(path[0], { to: path[1], squares: ladder || 2 });
      out.down.set(path[1], { to: path[0], squares: ladder || 1 });
    }
    const rooms = f.gates.flatMap(roomWalls);
    const faces = outlines(solids);
    out.faces.push(...faces, ...rooms);
    out.walls.push(...faces.map((s) => s.slice(0, 4)), ...rooms);
    // (seen from below, someone on the bridge over a gate stands on it as on the wall)
    out.facesUp.push(...outlines([...solids, ...f.gates.filter((g) => g.top).flatMap(gateDeck)]));
    out.battlements.push(...battlements(f));
  }
  return out;
}

/** The squares one can stand on: on the floor up there, clear of the battlements and not half over the inner edge. */
function standing(f: Rampart): Set<number> {
  const edge = parapetOf(f) + (f.kind === 'stone' ? 0.15 : 0.1);
  const out = new Set<number>();
  if (f.kind === 'stone') {
    const rim = rampartRim(f).flat().map((r) => ({ ...r, box: boxOf([r.a, r.b], 1) }));
    for (const poly of rampartDeck(f))
      squaresIn(poly, (k) => {
        const p = { x: (k % WIDE) + 0.5, y: Math.floor(k / WIDE) + 0.5 };
        if (!out.has(k) && !rim.some((r) => p.x > r.box[0] && p.x < r.box[2] && p.y > r.box[1] && p.y < r.box[3] && distToSegment(p, r.a, r.b) < (r.out ? edge : 0.35))) out.add(k);
      });
    return out;
  }
  for (const poly of [
    ...(f.walk ? f.lines.flatMap((pts) => strip(pts, -f.thick / 2 + edge, f.thick / 2 - 0.35)) : []),
    ...f.towers.map((t) => rect(t.x, t.y, t.w - edge * 2, t.d - edge * 2, t.a)),
    // (a little longer than the gatehouse, so the walk runs on over it)
    ...f.gates.filter((g) => g.top).map((g) => rect(g.x, g.y, g.len + 0.6, g.d - edge * 2, g.a)),
  ])
    squaresIn(poly, (k) => out.add(k));
  return out;
}

/** The squares whose middle lies in an outline. */
export function squaresOn(poly: Point[]): number[] {
  const out: number[] = [];
  squaresIn(poly, (k) => out.push(k));
  return out;
}

function squaresIn(poly: Point[], add: (k: number) => void) {
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.max(...ys); y++)
    for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.max(...xs); x++) if (pointInPoly({ x: x + 0.5, y: y + 0.5 }, poly)) add(squareKey(x, y));
}

/**
 * The outline round some pieces that overlap or touch, without the lines inside: each a line
 * [x1, y1, x2, y2, 1] that only stops a look going out through it (see `rayHit` in vision.ts), so
 * one sees the near side of the wall and whoever stands on it, but nothing behind it.
 */
function outlines(pieces: Point[][]): number[][] {
  // (all turned the same way round: the inside on the same hand)
  const polys = pieces.map((p) => (p.reduce((a, q, i) => a + q.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * q.y, 0) < 0 ? [...p].reverse() : p));
  const boxes = polys.map((p) => [Math.min(...p.map((q) => q.x)), Math.min(...p.map((q) => q.y)), Math.max(...p.map((q) => q.x)), Math.max(...p.map((q) => q.y))]);
  const out: number[][] = [];
  polys.forEach((poly, i) => {
    for (const [x1, y1, x2, y2] of edges(poly)) {
      // The parts of this side that lie in another piece.
      const inside: [number, number][] = [];
      polys.forEach((other, j) => {
        const b = boxes[j];
        if (i === j || Math.max(x1, x2) < b[0] || Math.min(x1, x2) > b[2] || Math.max(y1, y2) < b[1] || Math.min(y1, y2) > b[3]) return;
        const cut = within(x1, y1, x2, y2, other, i < j);
        if (cut) inside.push(cut);
      });
      inside.sort((a, b) => a[0] - b[0]);
      let at = 0;
      const add = (a: number, b: number) => {
        if ((b - a) * Math.hypot(x2 - x1, y2 - y1) > 0.05) out.push([r2(x1 + (x2 - x1) * a), r2(y1 + (y2 - y1) * a), r2(x1 + (x2 - x1) * b), r2(y1 + (y2 - y1) * b), 1]);
      };
      for (const [a, b] of inside) {
        if (a > at) add(at, a);
        at = Math.max(at, b);
      }
      if (at < 1) add(at, 1);
    }
  });
  return out;
}

/**
 * The part of a line (0 to 1 along it) inside a convex piece, sides that touch included (so where
 * two pieces join nothing is left), but its ends left a hair over: an outline without gaps.
 * `stays`: of two sides on top of each other that face the same way, this one is kept.
 */
function within(x1: number, y1: number, x2: number, y2: number, poly: Point[], stays: boolean): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const spare = 0.05 / (Math.hypot(x2 - x1, y2 - y1) || 1);
  for (const [ax, ay, bx, by] of edges(poly)) {
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const n = { x: -(by - ay) / len, y: (bx - ax) / len }; // (points inwards)
    const d0 = (x1 - ax) * n.x + (y1 - ay) * n.y + 0.02;
    const d1 = (x2 - ax) * n.x + (y2 - ay) * n.y + 0.02;
    if (d0 < 0 && d1 < 0) return null;
    if (stays && d0 < 0.04 && d1 < 0.04 && (x2 - x1) * (bx - ax) + (y2 - y1) * (by - ay) > 0) return null;
    if (d0 < 0) t0 = Math.max(t0, d0 / (d0 - d1));
    else if (d1 < 0) t1 = Math.min(t1, d0 / (d0 - d1));
  }
  if (t0 > 0) t0 += spare;
  if (t1 < 1) t1 -= spare;
  return t1 > t0 ? [t0, t1] : null;
}

// ---------------------------------------------------------------------------
// Who stands where
// ---------------------------------------------------------------------------

/**
 * How high someone at `p` stands (feet; 0: on the ground). On a square the wall fills they are on
 * top of it; on the bridge over a gate they are up there only if they were already (`isUp`).
 */
export function heightAt(features: Feature[] | undefined, p: Point, isUp: boolean, span = 1): number {
  const t = wallTops(features);
  if (!t) return 0;
  const k = squareKey(p.x - (span > 1 ? (span - 1) / 2 : 0), p.y - (span > 1 ? (span - 1) / 2 : 0));
  return isUp || t.solid.has(k) ? (t.tops.get(k) ?? 0) : 0;
}

/** Sets a creature's `up` right for where it stands (off the wall: gone). */
export function settleHeight(features: Feature[] | undefined, t: Point & { up?: number }, span = 1) {
  const up = heightAt(features, t, !!t.up, span);
  if (up) t.up = up;
  else delete t.up;
}

/** Whether the wall fills this square on the ground (nobody can be put down there but on top). */
export const inRampart = (features: Feature[] | undefined, p: Point) => !!wallTops(features)?.solid.has(squareKey(p.x, p.y));

/** Whether the battlements stand between two points up there (nobody is pushed over them). */
export const overBattlements = (features: Feature[] | undefined, a: Point, b: Point) =>
  !!wallTops(features)?.battlements.some(([x1, y1, x2, y2]) => !!segmentIntersection(a, b, { x: x1, y: y1 }, { x: x2, y: y2 }));

/** Whether someone on the ground stands right under the walk (in a gate, under the bridge over it). */
export function underWalk(t: WallTops, p: Point & { up?: number }): boolean {
  const k = squareKey(p.x, p.y);
  return !p.up && t.tops.has(k) && !t.solid.has(k);
}

export interface WayUp {
  kind: 'stairs' | 'ladder';
  /** Whether it leads up from where they are, or down. */
  going: 'up' | 'down';
  /** The squares of the way from where they are: the last is where it ends. */
  path: (Point & { up?: number })[];
}

/** The stairs or the ladder someone stands by (at their foot, on them or at their top), if any. */
export function wayBeside(features: Feature[] | undefined, t: Point & { up?: number }): WayUp | null {
  const tops = wallTops(features);
  if (!tops) return null;
  const beside = (p: Point) => Math.max(Math.abs(p.x - t.x), Math.abs(p.y - t.y)) < 1.6;
  for (const f of features!) {
    if (f.t !== 'rampart') continue;
    for (const u of f.ups) {
      const path = u.path.map((p, i) => (i ? { ...p, up: tops.tops.get(squareKey(p.x, p.y)) } : p));
      if (!t.up && beside(path[0])) return { kind: u.kind, going: 'up', path };
      if (t.up && beside(path[path.length - 1])) return { kind: u.kind, going: 'down', path: [...path].reverse() };
    }
  }
  return null;
}
