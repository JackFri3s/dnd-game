// The village square with its well, where the party arrives, and (towns) the gates and the docks.

import { dist, type Point } from '../geometry.ts';
import { type Rng } from '../random.ts';
import type { SquareShape } from '../places.ts';
import { boxOf, distToPolyline, edges, overlaps, pointInPoly, r2, segmentGap, segmentIntersection, walker } from '../shapes.ts';
import { simplifyLine } from '../settle.ts';
import type { Bridged } from './river.ts';

export function laySquare(village: Bridged) {
  const { R, bridges, c, crisp, features, forkSide, grid, ring, ringLine, river, riverW, rng, roads, shapeRng, sqD, sqL, sqR, sqShape, town, walls } = village;
  // The square's lie: along the main road where it passes the middle.
  let axis = 0;
  {
    const near = walker(roads[0].pts);
    let best = Infinity;
    for (let d = 0; d < near.length; d += 1) {
      const q = near.at(d);
      if (dist(q.p, c) < best) {
        best = dist(q.p, c);
        axis = q.dir;
      }
    }
  }
  const au = { x: Math.cos(axis), y: Math.sin(axis) };
  const an = { x: -au.y, y: au.x };
  const onSq = (t: number, o: number) => ({ x: c.x + au.x * t + an.x * o, y: c.y + au.y * t + an.y * o });
  // (the main road runs straight across it, easing back into its bends beyond)
  roads[0].pts = roads[0].pts.map((p) => {
    const t = (p.x - c.x) * au.x + (p.y - c.y) * au.y;
    const o = (p.x - c.x) * an.x + (p.y - c.y) * an.y;
    const k = Math.max(0, Math.min(1, (sqL + 6 - Math.abs(t)) / 6));
    return Math.abs(o) > 8 ? p : onSq(t, o * (1 - k));
  });
  // (saved with fewer points: the screens draw them smooth anyway)
  for (const r of roads) features.push({ t: 'road', pts: simplifyLine(r.pts, 0.06).map((p) => ({ x: r2(p.x), y: r2(p.y) })), w: r.w });
  for (const b of bridges) features.push({ t: 'bridge', ...b });
  for (const r of roads) grid.markLine(r.pts, r.w / 2 + 0.5, 1);

  // The party arrives along the main road, a little way in (towns: outside the gate), on open ground with the first houses ahead: no building
  // is put up right round that spot.
  const arrive = (() => {
    const way = walker(roads[0].pts);
    let along = Math.min(14, way.length / 3);
    if (town) for (along = 4; along < way.length / 2 && dist(way.at(along).p, c) > R * 1.6; ) along += 1;
    return way.at(along).p;
  })();
  const ARRIVAL_CLEAR = 9;

  // ---- the square, with a well (and market stalls): long, along the main road, its corners
  // rounded off ----
  const square: Point[] = town
    ? Array.from({ length: 16 }, (_, i) => {
        const a = ((i + 0.5) / 16) * Math.PI * 2;
        const k = (v: number) => Math.sign(v) * Math.abs(v) ** 0.45;
        const p = onSq(k(Math.cos(a)) * sqL * rng.range(0.96, 1.04), k(Math.sin(a)) * sqD * rng.range(0.94, 1.06));
        return { x: r2(p.x), y: r2(p.y) };
      })
    : villageSquare(shapeRng, sqShape, crisp, sqL, sqD, roads[0].w / 2, forkSide).map(([t, o]) => {
        const p = onSq(t, o);
        return { x: r2(p.x), y: r2(p.y) };
      });
  features.push({ t: 'square', poly: square, ...(town ? {} : { shape: sqShape, edge: r2(crisp) }) });
  grid.markPoly(square, 4, 0.5);
  // The well: about a square and a half across, to one side of the way through.
  const wellSide = rng.chance(0.5) ? 1 : -1;
  // (villages: towards one end, out of the way of the stall rows)
  const wellP = town
    ? onSq(rng.range(-0.3, 0.3) * sqL, wellSide * (roads[0].w / 2 + 2.2))
    : (() => {
        // (whatever the square's shape: well inside it, off the way through)
        const sqLine = [...square, square[0]];
        const okAt = (p: Point) => pointInPoly(p, square) && distToPolyline(p, sqLine) > 2.6 && distToPolyline(p, roads[0].pts) > roads[0].w / 2 + 2;
        const first = onSq((rng.chance(0.5) ? 1 : -1) * sqL * rng.range(0.55, 0.65), wellSide * (roads[0].w / 2 + 2.4));
        if (okAt(first)) return first;
        // (else the roomiest spot off the way)
        let best = first;
        let room = -Infinity;
        for (let k = 0; k < 80; k++) {
          const p = onSq(shapeRng.range(-1, 1) * sqR, shapeRng.range(-1, 1) * sqR);
          if (okAt(p)) return p;
          const r = Math.min(distToPolyline(p, sqLine), distToPolyline(p, roads[0].pts) - roads[0].w / 2);
          if (pointInPoly(p, square) && r > room) [best, room] = [p, r];
        }
        return best;
      })();
  const wellAt = { x: r2(wellP.x), y: r2(wellP.y) };
  features.push({ t: 'well', x: wellAt.x, y: wellAt.y });
  walls.push(...edges(Array.from({ length: 8 }, (_, k) => ({ x: r2(wellAt.x + Math.cos(((k + 0.5) / 8) * Math.PI * 2) * 0.75), y: r2(wellAt.y + Math.sin(((k + 0.5) / 8) * Math.PI * 2) * 0.75) }))));
  // Whether a short stretch a-b crosses one of `ways` or comes within `margin` of its side
  // (each way in pieces with a box round it, so only the pieces nearby are looked at).
  const pieceCache = new Map<{ pts: Point[]; w: number }[], { pts: Point[]; w: number; box: number[] }[]>();
  const crossing = (list: { pts: Point[]; w: number }[], a: Point, b: Point, margin: number) => {
    let pieces = pieceCache.get(list);
    if (!pieces) {
      pieces = list.flatMap((r) => {
        const out: { pts: Point[]; w: number; box: number[] }[] = [];
        for (let i = 0; i < r.pts.length - 1; i += 6) {
          const pts = r.pts.slice(i, i + 7);
          out.push({ pts, w: r.w, box: boxOf(pts, r.w / 2 + 2) });
        }
        return out;
      });
      pieceCache.set(list, pieces);
    }
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const box = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
    return pieces.some((r) => overlaps(r.box, box) && (r.pts.some((p, j) => j < r.pts.length - 1 && !!segmentIntersection(a, b, p, r.pts[j + 1])) || (margin > 0 && distToPolyline(m, r.pts) < r.w / 2 + margin)));
  };
  // ---- towns: gates are where roads and the river go through the wall; docks ----
  const gates: Point[] = [];
  if (town) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (crossing(roads, a, b, 0)) gates.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }
  }
  const piers: Point[][] = [];
  if (town && river) {
    const walk = walker(river);
    for (let tries = 0; tries < 60 && piers.length < 4; tries++) {
      const s = walk.at(rng.range(0, walk.length));
      if (dist(s.p, c) > R * 1.15) continue;
      const side = rng.chance(0.5) ? 1 : -1;
      const nx = -Math.sin(s.dir) * side;
      const ny = Math.cos(s.dir) * side;
      const a = { x: s.p.x + nx * (riverW / 2 + 1.5), y: s.p.y + ny * (riverW / 2 + 1.5) };
      const b = { x: s.p.x + nx * riverW * 0.05, y: s.p.y + ny * riverW * 0.05 };
      if (piers.some((q) => dist(q[0], a) < 7 || segmentGap(q[0], q[1], a, b) < 4) || roads.some((r) => distToPolyline(a, r.pts) < r.w / 2 + 2.5)) continue;
      if (bridges.some((o) => segmentGap(o.a, o.b, a, b) < (o.w + 2) / 2 + 2)) continue;
      piers.push([a, b]);
      bridges.push({ a, b, w: 2 });
      features.push({ t: 'bridge', a, b, w: 2 });
    }
    if (piers.length) features.push({ t: 'label', x: piers[0][0].x, y: piers[0][0].y + 3, text: 'The Docks' });
  }
  if (ringLine.length) grid.markLine(ringLine, 2.5, 1);

  return { ARRIVAL_CLEAR, arrive, gates, piers, square, an, au, axis, onSq, wellAt, crossing };
}

export type Squared = Bridged & ReturnType<typeof laySquare>;

/**
 * A village square's outline in its own frame: t along the main road, o across it (o > 0 on the
 * fork's side), about 2.5 squares between points. Crisp ones keep a clean edge; loose ones wander.
 */
function villageSquare(rng: Rng, shape: SquareShape, crisp: number, L: number, D: number, road: number, side: number): [number, number][] {
  const superellipse = (e: number) =>
    Array.from({ length: 28 }, (_, i) => {
      const a = ((i + 0.5) / 28) * Math.PI * 2;
      const k = (v: number) => Math.sign(v) * Math.abs(v) ** e;
      return [k(Math.cos(a)) * L, k(Math.sin(a)) * D] as [number, number];
    });
  let pts: [number, number][];
  if (shape === 'long') pts = superellipse(0.1 + (1 - crisp) * 0.2);
  else if (shape === 'oval') pts = superellipse(1);
  else if (shape === 'rounded') pts = superellipse(0.3 + (1 - crisp) * 0.2);
  else if (shape === 'wedge') {
    const apex = rng.range(-0.3, 0.3) * L;
    pts = [[-L, -side * D * 0.9], [L, -side * D * 0.9], [apex + L * 0.2, side * D * 1.9], [apex - L * 0.2, side * D * 1.9]];
  } else if (shape === 'L') {
    const armW = rng.range(6, 7.5);
    const a0 = rng.range(-L, L - armW);
    const d = D * 0.85;
    pts = [[-L, -side * d], [L, -side * d], [L, side * d], [a0 + armW, side * d], [a0 + armW, side * D * 1.7], [a0, side * D * 1.7], [a0, side * d], [-L, side * d]];
  } else {
    // (widening: the road swells into a long lens and narrows again)
    const top: [number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const t = -1.3 * L + (2.6 * L * i) / 12;
      top.push([t, road + 0.6 + (D * 0.8 - road) * Math.max(0, 1 - (t / (1.3 * L)) ** 2) ** 0.8]);
    }
    pts = [...top, ...top.slice(1, -1).reverse().map(([t, o]) => [t, -o] as [number, number])];
  }
  // (corners rounded off: more for a loose one)
  const rounds = shape === 'wedge' || shape === 'L' ? (crisp > 0.6 ? 1 : 2) : 0;
  for (let r = 0; r < rounds; r++)
    pts = pts.flatMap((p, i) => {
      const q = pts[(i + 1) % pts.length];
      return [
        [p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25],
        [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75],
      ] as [number, number][];
    });
  // (points about 2.5 apart, so the edge can wander)
  const fine: [number, number][] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2.5));
    for (let k = 0; k < n; k++) fine.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  }
  // A gentle wobble outwards and in, bigger the looser it is (never across the road through it).
  const amp = 0.15 + (1 - crisp) * 0.9;
  const [f1, f2] = [rng.range(0, Math.PI * 2), rng.range(0, Math.PI * 2)];
  const cx = fine.reduce((a, p) => a + p[0], 0) / fine.length;
  const cy = fine.reduce((a, p) => a + p[1], 0) / fine.length;
  return fine.map(([t, o], i) => {
    const u = i / fine.length;
    const d = Math.hypot(t - cx, o - cy) || 1;
    const k = amp * (0.6 * Math.sin(Math.PI * 2 * 3 * u + f1) + 0.4 * Math.sin(Math.PI * 2 * 7 * u + f2)) + rng.range(-0.1, 0.1) * amp;
    const o2 = o + ((o - cy) / d) * k;
    return [t + ((t - cx) / d) * k, Math.sign(o) * Math.max(Math.abs(o2), Math.abs(o) > road ? road + 0.6 : 0)] as [number, number];
  });
}
