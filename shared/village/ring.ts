// The line a wall takes round a place: long straight stretches, north to south, east to west and
// slantwise between them, so its walk lies along the squares and every corner is a real corner.
// Of many such lines the one is taken that the roads and the river cross best: well clear of the
// corners, and square on.

import { dist, type Point } from '../geometry.ts';
import { makeRng } from '../random.ts';
import { distToPolyline, r2 } from '../shapes.ts';
import type { Way } from './roads.ts';

/** One straight stretch of the ring: from a corner to the next, the inside on the right hand (at (-u.y, u.x)). */
export interface Side {
  a: Point;
  b: Point;
  u: Point;
  len: number;
}

/** The sides between some corners (going round with the inside on the right hand). */
export const sidesOf = (corners: Point[]): Side[] =>
  corners.map((a, i) => {
    const b = corners[(i + 1) % corners.length];
    const len = dist(a, b) || 1;
    return { a, b, u: { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, len };
  });

/** How far inside the ring a point is (less than 0: outside), measured to its nearest side. */
export function depthIn(sides: Side[], p: Point): number {
  let near = Infinity;
  let inside = false;
  for (const { a, b, u, len } of sides) {
    const t = Math.max(0, Math.min(len, (p.x - a.x) * u.x + (p.y - a.y) * u.y));
    const d = (p.x - a.x - u.x * t) ** 2 + (p.y - a.y - u.y * t) ** 2;
    if (d < near) near = d;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return Math.sqrt(near) * (inside ? 1 : -1);
}

/** How sharply the ring turns at each side's start (more than 0: a corner pointing out; less: one pushed in). */
export const turnsOf = (sides: Side[]) =>
  sides.map((s, i) => {
    const o = sides[(i + sides.length - 1) % sides.length].u;
    return Math.atan2(o.x * s.u.y - o.y * s.u.x, o.x * s.u.x + o.y * s.u.y);
  });

/** The ring moved inwards by `d`, its corners kept. */
export function inset(corners: Point[], d: number): Point[] {
  const sides = sidesOf(corners);
  return corners.map((p, i) => {
    const [s, t] = [sides[(i + corners.length - 1) % corners.length].u, sides[i].u];
    const k = 1 + s.x * t.x + s.y * t.y;
    return { x: p.x - ((s.y + t.y) / k) * d, y: p.y + ((s.x + t.x) / k) * d };
  });
}

/** Where a line crosses the ring: on which side, how far along it, how square on (1: straight across), and which way. */
export function crossings(sides: Side[], line: Point[]) {
  const out: { side: number; t: number; square: number; out: boolean }[] = [];
  for (let i = 1; i < line.length; i++) {
    const [p, q] = [line[i - 1], line[i]];
    const L = dist(p, q) || 1;
    sides.forEach((s, side) => {
      const [d0, d1] = [(p.y - s.a.y) * s.u.x - (p.x - s.a.x) * s.u.y, (q.y - s.a.y) * s.u.x - (q.x - s.a.x) * s.u.y];
      if (d0 > 0 === d1 > 0) return;
      const k = d0 / (d0 - d1);
      const t = (p.x + (q.x - p.x) * k - s.a.x) * s.u.x + (p.y + (q.y - p.y) * k - s.a.y) * s.u.y;
      if (t < 0 || t > s.len) return;
      out.push({ side, t, square: Math.abs(((q.x - p.x) * s.u.y - (q.y - p.y) * s.u.x) / L), out: d1 <= 0 });
    });
  }
  return out;
}

export interface RingPlan {
  /** How much ground it holds, over that of the ellipse rx, ry. */
  hold: number;
  seed: number;
  c: Point;
  /** About how far it reaches from the middle, across and down. */
  rx: number;
  ry: number;
  /** How it leans to one side or the other: four numbers from the place's own (see start.ts). */
  lean: number[];
  w: number;
  h: number;
  /** How thick the wall is: its outer face lies half way through a square, so the walk fills whole ones. */
  thick: number;
  /** How far a gate wants to be from a corner, to its middle. */
  room: number;
  roads: Way[];
  river: Point[] | null;
  riverW: number;
}

const ground = (pts: Point[]) => Math.abs(pts.reduce((sum, p, i) => sum + p.x * pts[(i + 1) % pts.length].y - pts[(i + 1) % pts.length].x * p.y, 0)) / 2;
/** How a corner of the place is built: cut off slantwise, left square, or pushed in. */
type Corner = 'cut' | 'square' | 'in';

/**
 * The corners of the wall's middle line, clockwise. No two places alike: each has its own habit
 * (which corners are cut off and how far, which are square or pushed in, which long side runs
 * aslant), and of some dozens of lines of that habit the one the roads and the river cross best.
 */
export function planRing(o: RingPlan): Point[] {
  const { c, w, h } = o;
  const rng = makeRng((o.seed ^ 0x77a1) >>> 0);
  const thin = o.thick < 1;
  // (left and top: the face lies outwards, on the lower numbers; right and bottom the other way)
  const low = (v: number) => (thin ? Math.round(v) : Math.round(v - (o.thick / 2 - 0.5)) + o.thick / 2 - 0.5);
  const high = (v: number) => (thin ? Math.round(v) : Math.round(v + (o.thick / 2 - 0.5)) - o.thick / 2 + 0.5);
  const edge = 7;
  /** (a line thinned out: enough to see where it crosses) */
  const thinned = (pts: Point[]) => pts.filter((p, i, all) => i === all.length - 1 || i % Math.max(1, Math.floor(all.length / 45)) === 0);
  const roads = o.roads.filter((r) => !r.lane).slice(0, 5).map((r) => thinned(r.pts));
  const river = o.river ? thinned(o.river).filter((p) => Math.abs(p.y - c.y) < o.ry * 1.6 && Math.abs(p.x - c.x) < o.rx * 1.7) : null;

  // Its habit.
  const kinds: Corner[] = [];
  const cuts: number[] = [];
  for (let i = 0; i < 4; i++) {
    const r = rng();
    const kind: Corner = r < 0.2 && kinds.filter((k) => k === 'square').length < 2 ? 'square' : r > 0.84 && !kinds.includes('in') ? 'in' : 'cut';
    kinds.push(kind);
    cuts.push(kind === 'cut' ? rng.pick([0.24, 0.36, 0.5, 0.64, 0.82]) : 0.36);
  }
  const stretch = [0, 0, 0, 0].map((_, i) => 0.97 + o.lean[i] * 0.05 + rng.range(-0.1, 0.13));
  // (which of the long sides run aslant, and how much over their length: top, right, bottom, left)
  const slant = [0, 0, 0, 0].map(() => (rng.chance(0.42) ? rng.range(0.1, 0.3) * (rng.chance(0.5) ? 1 : -1) : 0));

  let best: Point[] = [];
  let least = Infinity;
  for (let tries = 0; tries < (river ? 70 : 40); tries++) {
    const [k1, k2, k3, k4] = stretch.map((v) => v + rng.range(-0.05, 0.05) - (river && rng.chance(0.6) ? rng.range(-0.22, 0.31) : 0));
    const tilt = slant.map((v) => (v || (river && rng.chance(0.25) ? rng.range(-0.3, 0.3) : 0)) * rng.range(0.7, 1.2));
    const bite = cuts.map((v) => v * rng.range(0.85, 1.15));
    const lay = (f: number) => {
      const [L, R] = [low(Math.max(edge, c.x - o.rx * k1 * f)), high(Math.min(w - edge, c.x + o.rx * k2 * f))];
      const [T, B] = [low(Math.max(edge, c.y - o.ry * k3 * f)), high(Math.min(h - edge, c.y + o.ry * k4 * f))];
      const box = [{ x: L, y: T }, { x: R, y: T }, { x: R, y: B }, { x: L, y: B }];
      const mid = { x: (L + R) / 2, y: (T + B) / 2 };
      tilt.forEach((k, i) => {
        if (!k) return;
        // (one end of the side drawn in: the place gets smaller there, never past the map's edge)
        const p = box[k > 0 ? i : (i + 1) % 4];
        const reach = Math.abs(k) * (i % 2 ? B - T : R - L) * 0.5;
        if (i % 2) p.x += Math.round(Math.sign(mid.x - p.x) * reach);
        else p.y += Math.round(Math.sign(mid.y - p.y) * reach);
      });
      const half = Math.min(R - L, B - T) / 2;
      return box
        .flatMap((p, i): Point[] => {
          if (kinds[i] === 'square') return [p];
          const cut = Math.round(half * bite[i]);
          const toward = (q: Point) => {
            const l = dist(p, q) || 1;
            return { x: p.x + ((q.x - p.x) / l) * cut, y: p.y + ((q.y - p.y) / l) * cut };
          };
          const [a, b] = [toward(box[(i + 3) % 4]), toward(box[(i + 1) % 4])];
          return kinds[i] === 'cut' ? [a, b] : [a, { x: a.x + b.x - p.x, y: a.y + b.y - p.y }, b];
        })
        .map((p) => ({ x: r2(p.x), y: r2(p.y) }));
    };
    // (as much ground inside as a round wall would have, whatever its corners take away)
    const first = lay(1);
    const corners = lay(Math.min(1.35, Math.max(0.95, Math.sqrt((Math.PI * o.rx * o.ry * o.hold) / ground(first)))));
    const sides = sidesOf(corners);
    let cost = sides.reduce((sum, s) => sum + Math.max(0, 15 - s.len) * 1.5, 0);
    const taken: { side: number; t: number; river: boolean }[] = [];
    const cross = (line: Point[], wet: boolean) => {
      for (const x of crossings(sides, line)) {
        const s = sides[x.side];
        const short = Math.max(0, o.room - Math.min(x.t, s.len - x.t));
        cost += short * (wet ? 3 : 0.6) + (1 - x.square) * (wet ? 30 : 10);
        for (const y of taken) if (wet !== y.river && y.side === x.side) cost += Math.max(0, o.room * 1.6 - Math.abs(x.t - y.t)) * 1.5;
        taken.push({ side: x.side, t: x.t, river: wet });
        // (no bridge right behind a gate, or before it)
        if (!wet && river) cost += Math.max(0, 15 - distToPolyline({ x: s.a.x + s.u.x * x.t, y: s.a.y + s.u.y * x.t }, river)) * 2;
      }
    };
    if (river) {
      cross(river, true);
      // (nor the river creeping along the foot of the wall)
      for (let i = 1; i < river.length; i++) {
        const m = { x: (river[i - 1].x + river[i].x) / 2, y: (river[i - 1].y + river[i].y) / 2 };
        if (Math.abs(depthIn(sides, m)) < o.riverW / 2 + 8) cost += dist(river[i - 1], river[i]) * 1.6;
      }
    }
    for (const r of roads) cross(r, false);
    if (cost < least) [best, least] = [corners, cost];
  }
  return best;
}
