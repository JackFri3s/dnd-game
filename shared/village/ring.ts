// The line a wall takes round a place: long straight stretches, north to south, east to west and
// slantwise between them, so its walk lies along the squares and every corner is a real corner.
// Of many such lines the one is taken that the roads and the river cross best: well clear of the
// corners, and square on.

import { dist, type Point } from '../geometry.ts';
import { makeRng } from '../random.ts';
import { distToPolyline } from '../shapes.ts';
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

/** How far inside the ring a point is (less than 0: outside), measured to its nearest side's line. */
export const depthIn = (sides: Side[], p: Point) => Math.min(...sides.map((s) => (p.y - s.a.y) * s.u.x - (p.x - s.a.x) * s.u.y));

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
  const out: { side: number; t: number; square: number; at: number; out: boolean }[] = [];
  let was = line.length ? depthIn(sides, line[0]) : 0;
  for (let i = 1; i < line.length; i++) {
    const now = depthIn(sides, line[i]);
    if (was > 0 !== now > 0) {
      const k = was / (was - now);
      const [p, q] = [line[i - 1], line[i]];
      const m = { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k };
      const off = sides.map((s) => Math.abs((m.y - s.a.y) * s.u.x - (m.x - s.a.x) * s.u.y));
      const side = off.indexOf(Math.min(...off));
      const s = sides[side];
      const L = dist(p, q) || 1;
      out.push({ side, t: (m.x - s.a.x) * s.u.x + (m.y - s.a.y) * s.u.y, square: Math.abs(((q.x - p.x) * s.u.y - (q.y - p.y) * s.u.x) / L), at: i, out: now <= 0 });
    }
    was = now;
  }
  return out;
}

export interface RingPlan {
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

/** The corners of the wall's middle line, clockwise from the top left. */
export function planRing(o: RingPlan): Point[] {
  const { c, w, h } = o;
  const rng = makeRng((o.seed ^ 0x77a1) >>> 0);
  const thin = o.thick < 1;
  // (left and top: the face lies outwards, on the lower numbers; right and bottom the other way)
  const low = (v: number) => (thin ? Math.round(v) : Math.round(v - (o.thick / 2 - 0.5)) + o.thick / 2 - 0.5);
  const high = (v: number) => (thin ? Math.round(v) : Math.round(v + (o.thick / 2 - 0.5)) - o.thick / 2 + 0.5);
  const edge = 7;
  const roads = o.roads.filter((r) => !r.lane).map((r) => r.pts);
  const near = o.river?.filter((p) => distToPolyline(p, [{ x: c.x - 1, y: c.y - o.ry * 1.6 }, { x: c.x + 1, y: c.y + o.ry * 1.6 }]) < o.rx * 1.5) ?? null;
  let best: Point[] = [];
  let least = Infinity;
  for (let tries = 0; tries < 160; tries++) {
    const [k1, k2, k3, k4] = o.lean.map((v) => 0.97 + v * 0.05 + rng.range(-0.05, 0.05) - (near && rng.chance(0.5) ? rng.range(0, 0.22) : 0));
    const [L, R] = [low(Math.max(edge, c.x - o.rx * k1)), high(Math.min(w - edge, c.x + o.rx * k2))];
    const [T, B] = [low(Math.max(edge, c.y - o.ry * k3)), high(Math.min(h - edge, c.y + o.ry * k4))];
    const half = Math.min(R - L, B - T) / 2;
    const [tl, tr, br, bl] = [0, 0, 0, 0].map(() => Math.round(half * rng.range(0.38, 0.74)));
    const corners = [
      { x: L + tl, y: T }, { x: R - tr, y: T }, { x: R, y: T + tr }, { x: R, y: B - br },
      { x: R - br, y: B }, { x: L + bl, y: B }, { x: L, y: B - bl }, { x: L, y: T + tl },
    ];
    const sides = sidesOf(corners);
    let cost = sides.reduce((sum, s) => sum + Math.max(0, 16 - s.len) * 1.5, 0);
    const taken: { side: number; t: number; river: boolean }[] = [];
    const cross = (line: Point[], river: boolean) => {
      const at = crossings(sides, line).filter((x) => river || x.out === (depthIn(sides, line[0]) > 0));
      for (const x of at) {
        const short = Math.max(0, o.room - Math.min(x.t, sides[x.side].len - x.t));
        cost += short * (river ? 3 : 1) + (1 - x.square) * (river ? 30 : 10);
        for (const y of taken) if (y.side === x.side) cost += Math.max(0, o.room * 1.6 - Math.abs(x.t - y.t)) * (river !== y.river ? 1.5 : 0.7);
        taken.push({ side: x.side, t: x.t, river });
        // (no bridge right behind a gate, or before it)
        if (!river && near) {
          const s = sides[x.side];
          cost += Math.max(0, 15 - distToPolyline({ x: s.a.x + s.u.x * x.t, y: s.a.y + s.u.y * x.t }, near)) * 2;
        }
      }
    };
    if (near) {
      cross(near, true);
      // (nor the river creeping along the foot of the wall)
      cost += near.filter((p) => Math.abs(depthIn(sides, p)) < o.riverW / 2 + 7).length * 2;
    }
    for (const r of roads) cross(r, false);
    if (cost < least) [best, least] = [corners, cost];
  }
  return best;
}
