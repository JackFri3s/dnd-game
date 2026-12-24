// The river through a village: lanes stop at it, roads cross it square on, each on its own bridge.

import { dist, type Point } from '../geometry.ts';
import { distToPolyline, distToSegment, segmentGap, segmentIntersection } from '../shapes.ts';
import type { Walled } from './walls.ts';

export function bridgeRiver(village: Walled) {
  const { features, grid, river, riverW, roads } = village;
  // ---- the river, with bridges where roads cross it ----
  if (river) {
    features.push({ t: 'water', pts: river, w: riverW });
    grid.markLine(river, riverW / 2 + 1.6, 3);
  }
  // Lanes stop at the river rather than each getting a bridge.
  if (river) {
    for (let i = roads.length - 1; i >= 0; i--) {
      const r = roads[i];
      if (!r.lane) continue;
      const k = r.pts.findIndex((p, j) => j < r.pts.length - 1 && distToPolyline(p, river!) < riverW / 2 + 1.5);
      if (k < 0) continue;
      if (k < 4) roads.splice(i, 1);
      else r.pts = r.pts.slice(0, k);
    }
  }
  // Roads cross the river square on, each crossing with its own bridge: a road that would cross
  // and soon come back keeps to its own bank instead, and one meeting the river at a shallow
  // angle turns to cross straight over. (Bridges never touch: a road crossing right by another
  // road's bridge uses that one.) They carry roads, so they are plank bridges (no `kind`).
  const bridges: { a: Point; b: Point; w: number }[] = [];
  if (river) {
    const water = river;
    const reach = riverW / 2 + 2;
    // The nearest point of the river, and the way across it there (a unit normal).
    const across = (p: Point) => {
      let best = { d: Infinity, q: p, nx: 0, ny: 0 };
      for (let j = 0; j < water.length - 1; j++) {
        const a = water[j];
        const vx = water[j + 1].x - a.x;
        const vy = water[j + 1].y - a.y;
        const len = Math.hypot(vx, vy) || 1;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (len * len)));
        const q = { x: a.x + vx * t, y: a.y + vy * t };
        const d = dist(p, q);
        if (d < best.d) best = { d, q, nx: -vy / len, ny: vx / len };
      }
      return best;
    };
    const bank = (p: Point, side: number) => {
      const s = across(p);
      return { x: s.q.x + s.nx * side * reach, y: s.q.y + s.ny * side * reach };
    };
    const sideOf = (p: Point) => {
      const s = across(p);
      return Math.sign((p.x - s.q.x) * s.nx + (p.y - s.q.y) * s.ny) || 1;
    };
    type Crossing = { i: number; p: Point; sin: number; along: number };
    const crossingsOf = (pts: Point[]) => {
      const out: Crossing[] = [];
      let along = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        for (let j = 0; j < water.length - 1; j++) {
          const x = segmentIntersection(pts[i], pts[i + 1], water[j], water[j + 1]);
          if (!x) continue;
          const ra = Math.atan2(pts[i + 1].y - pts[i].y, pts[i + 1].x - pts[i].x);
          const wa = Math.atan2(water[j + 1].y - water[j].y, water[j + 1].x - water[j].x);
          out.push({ i, p: x, sin: Math.abs(Math.sin(ra - wa)), along: along + dist(pts[i], x) });
        }
        along += dist(pts[i], pts[i + 1]);
      }
      return out;
    };
    // The last point before and the first point after a stretch that is clear of the water.
    const before = (pts: Point[], i: number) => {
      let k = i;
      while (k > 0 && across(pts[k]).d < reach) k--;
      return k;
    };
    const after = (pts: Point[], i: number) => {
      let k = i;
      while (k < pts.length - 1 && across(pts[k]).d < reach) k++;
      return k;
    };
    for (const r of roads) {
      if (r.lane) continue;
      for (let pass = 0; pass < 6; pass++) {
        const pts = r.pts;
        const xs = crossingsOf(pts);
        const k = xs.findIndex((x, n) => n < xs.length - 1 && xs[n + 1].along - x.along < 40);
        if (k >= 0) {
          // Over and straight back: along the near bank instead.
          const from = before(pts, xs[k].i);
          const to = after(pts, xs[k + 1].i + 1);
          const side = sideOf(pts[from]);
          r.pts = [...pts.slice(0, from + 1), ...pts.slice(from + 1, to).map((p) => bank(p, side)), ...pts.slice(to)];
          continue;
        }
        const x = xs.find((q) => q.sin < 0.8);
        if (!x) break;
        // Across at a slant: to the bank, then straight over.
        const from = before(pts, x.i);
        const to = after(pts, x.i + 1);
        const side = sideOf(pts[from]);
        r.pts = [...pts.slice(0, from + 1), bank(x.p, side), bank(x.p, -side), ...pts.slice(to)];
      }
      for (let pass = 0; pass < 8; pass++) {
        let joined = false;
        for (const x of crossingsOf(r.pts)) {
          if (bridges.some((o) => distToSegment(x.p, o.a, o.b) < o.w / 2)) continue;
          const dir = Math.atan2(r.pts[x.i + 1].y - r.pts[x.i].y, r.pts[x.i + 1].x - r.pts[x.i].x);
          const half = riverW / 2 + 1.6;
          const b = { a: { x: x.p.x - Math.cos(dir) * half, y: x.p.y - Math.sin(dir) * half }, b: { x: x.p.x + Math.cos(dir) * half, y: x.p.y + Math.sin(dir) * half }, w: r.w + 1 };
          const o = bridges.find((o) => segmentGap(o.a, o.b, b.a, b.b) < (o.w + b.w) / 2 + 2);
          if (!o) {
            bridges.push(b);
            continue;
          }
          // Right by another bridge: this road goes over that one.
          const from = before(r.pts, x.i);
          const to = after(r.pts, x.i + 1);
          const side = sideOf(r.pts[from]);
          const [near, far] = sideOf(o.a) === side ? [o.a, o.b] : [o.b, o.a];
          r.pts = [...r.pts.slice(0, from + 1), near, far, ...r.pts.slice(to)];
          joined = true;
          break;
        }
        if (!joined) break;
      }
    }
  }
  return { bridges };
}

export type Bridged = Walled & ReturnType<typeof bridgeRiver>;
