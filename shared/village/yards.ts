// What stands by each house and in its yard: pieces by the door and the walls, fences, gardens,
// orchards and paddocks; lamp posts along the streets.

import { dist, type Point } from '../geometry.ts';
import type { Feature } from '../places.ts';
import { centreOf, distToPolyline, pointInPoly, r2, rect, walker } from '../shapes.ts';
import { backPart, inPlot } from '../plots.ts';
import { layPiece, pickPiece, type Spot as PieceSpot } from '../pieces.ts';
import { LOT, frontOf, local, wobbly, yardBehind } from '../settle.ts';
import type { Dressed } from './market.ts';

export function dressYards(village: Dressed) {
  const { R, arrive, built, c, grid, hedges, lots, openGround, props, ringDist, river, riverW, rng, roads, square, town, vplots, yardWarp } = village;
  // ---- what stands outside each building, then its yard behind ----
  if (town) for (const b of built) frontOf(props, b.frame, b.barn ? 'stable' : b.type, b.door, b.bid, b.rich);
  // ---- villages: each plot dressed from its spots, with pieces (shared/pieces.ts): by the door,
  // against a side wall, against the back wall and in the yard behind (fenced, or a hedge at
  // the back out at the edge); plots without a house are gardens, orchards or paddocks ----
  // Fences and garden beds bend a little, as hand-made ones do (never into a house, and not
  // where they meet one).
  const nearHouse = (p: Point, m: number) => lots.hits([{ x: p.x - 0.05, y: p.y - 0.05 }, { x: p.x + 0.05, y: p.y - 0.05 }, { x: p.x + 0.05, y: p.y + 0.05 }, { x: p.x - 0.05, y: p.y + 0.05 }], m, [LOT.building]);
  const bendK = (p: Point) => (nearHouse(p, 0.45) ? 0 : nearHouse(p, 1.1) ? 0.5 : 1);
  const bent = (pts: Point[]) => wobbly(pts, false, yardWarp, 2.2, (p) => Math.min(bendK(p), dist(p, pts[0]) / 2, dist(p, pts[pts.length - 1]) / 2));
  /** A garden's outline bent a little, and a fence all round it but a gateway (in side 0, `gateAt` of the way along). */
  const bentPlot = (poly: Point[], gateAt: number) => {
    const sides = poly.map((v, i) => wobbly([v, poly[(i + 1) % poly.length]], false, yardWarp, 2.2, bendK));
    const shape = sides.flatMap((l) => l.slice(0, -1));
    const s0 = sides[0];
    const total = s0.slice(1).reduce((t, q, i) => t + dist(s0[i], q), 0);
    // (side 0 cut at a distance along it: the part before and the part after)
    const cut = (at: number): [Point[], Point[]] => {
      for (let i = 1, gone = 0; i < s0.length; i++) {
        const L = dist(s0[i - 1], s0[i]);
        if (gone + L >= at) {
          const k = (at - gone) / (L || 1);
          const q = { x: r2(s0[i - 1].x + (s0[i].x - s0[i - 1].x) * k), y: r2(s0[i - 1].y + (s0[i].y - s0[i - 1].y) * k) };
          return [[...s0.slice(0, i), q], [q, ...s0.slice(i)]];
        }
        gone += L;
      }
      return [s0, [s0[s0.length - 1]]];
    };
    // (a gateway about a square and a half wide, the fence round from one post to the other)
    const g = Math.max(0.8, Math.min(total - 0.8, total * gateAt));
    const [head] = cut(g - 0.7);
    const [, tail] = cut(g + 0.7);
    const fence = [...tail, ...sides.slice(1).flatMap((l) => l.slice(1)), ...head.slice(1)];
    return { shape, fence };
  };
  const yardOut = { features: [] as Feature[], trees: [] as Point[] };
  if (!town) {
    // (the houses round the square have their benches and barrels out on its paving)
    const plotOpen = (poly: Point[]) => openGround(poly, 0.15, true);
    // (fishing gear only by the water)
    const byWater = (p: Point) => !!river && distToPolyline(p, river) < riverW / 2 + 10;
    const lay = (spot: PieceSpot, at: Point, u: Point, n: Point, bid: string, open: (poly: Point[]) => boolean, room: [number, number] = [99, 99]) => {
      const wet = byWater(at);
      const piece = pickPiece(rng, spot, (p) => p.size[0] <= room[0] && p.size[1] <= room[1] && (wet || !/net|fish/.test(p.name)));
      return !!piece && props.piece(layPiece(rng, piece, at, u, n, rng.chance(0.5)), bid, open);
    };
    const P = (p: Point) => ({ x: r2(p.x), y: r2(p.y) });
    /** A fence along a run of corners, with a gate (a gap) in the side `gate` (from corner gate to gate + 1). */
    const fenceRun = (pts: Point[], gate: number, bid: string) => {
      const first = yardOut.features.length;
      const run: Point[] = [P(pts[0])];
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        const L = dist(a, b);
        if (k === gate && L > 3) {
          const t = rng.range(0.25, 0.75);
          const t1 = t - 0.7 / L;
          const t2 = t + 0.7 / L;
          run.push(P({ x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 }));
          if (run.length > 1) yardOut.features.push({ t: 'fence', pts: run.splice(0), bid });
          else run.splice(0);
          run.push(P({ x: a.x + (b.x - a.x) * t2, y: a.y + (b.y - a.y) * t2 }));
        }
        run.push(P(b));
      }
      if (run.length > 1) yardOut.features.push({ t: 'fence', pts: run, bid });
      // (none of it ruler-straight: each run bends a little, but not into a house, and not where it
      // meets one)
      for (const f of yardOut.features.slice(first)) if (f.t === 'fence') Object.assign(f, { pts: bent(f.pts), look: 'rail' });
    };
    const hedgeAlong = (a: Point, b: Point, inward: Point) => {
      const L = dist(a, b);
      for (let t = 0.6; t < L - 0.4; t += 1.25) hedges.push({ x: a.x + ((b.x - a.x) * t) / L + inward.x * 0.6, y: a.y + ((b.y - a.y) * t) / L + inward.y * 0.6 });
    };
    const inside = (poly: Point[], m: number) => (q: Point[]) => q.every((p) => pointInPoly(p, poly) && distToPolyline(p, [...poly, poly[0]]) > m) && plotOpen(q);
    for (const v of vplots) {
      const { plot, b } = v;
      if (b) {
        const fr = b.frame;
        const out = { x: -fr.n.x, y: -fr.n.y };
        // By the door: a piece on one side or both (shops their sign and wares, the smithy its anvil).
        const first = rng.chance(0.5) ? 1 : -1;
        for (const [i, sd] of [first, -first].entries()) {
          const spot: PieceSpot = b.type === 'smithy' && i === 0 ? 'smithy' : b.type === 'shop' && i === 0 ? 'shop door' : 'door';
          if (b.type === 'temple' || !rng.chance(i === 0 ? 1 : b.type === 'house' ? 0.45 : 0.7)) continue;
          for (const x0 of [1.3, 2.2]) {
            const piece = pickPiece(rng, spot, (p) => p.size[1] <= v.setback + (spot === 'smithy' ? 0.9 : -0.05));
            if (!piece) break;
            const x = b.door + sd * (x0 + piece.size[0] / 2);
            if (Math.abs(x) + piece.size[0] / 2 > Math.max(fr.W, plot.W) / 2 + 0.3) continue;
            if (props.piece(layPiece(rng, piece, local(fr, x, -0.02), fr.u, out, rng.chance(0.5)), b.bid, plotOpen)) break;
          }
        }
        // Against a side wall, where there's room between the houses.
        if (rng.chance(0.45)) {
          const sd = rng.chance(0.5) ? 1 : -1;
          lay('side wall', local(fr, sd * (fr.W / 2 + 0.02), fr.D * rng.range(0.35, 0.65)), fr.n, { x: fr.u.x * sd, y: fr.u.y * sd }, b.bid, plotOpen);
        }
        if (b.type === 'temple') continue;
        // The yard behind, from the back of the house to the back of the plot.
        const back = fr.back ?? fr.D;
        // (from the back of the house: a lean-to stands in the yard)
        const behind = b.backMain ?? back;
        const yHouse = (local(fr, 0, behind).x - plot.mid.x) * plot.n.x + (local(fr, 0, behind).y - plot.mid.y) * plot.n.y;
        let yard: Point[] | null = null;
        for (let y0 = yHouse + 0.25; y0 < plot.D - 3 && !yard; y0 += 1) {
          const q = backPart(plot, y0);
          // (cut short where something stands at the back: a barn, the next road)
          for (let k = 1; q && k >= 0.35 && !yard; k -= 0.15) {
            const t = [q[0], q[1], { x: q[1].x + (q[2].x - q[1].x) * k, y: q[1].y + (q[2].y - q[1].y) * k }, { x: q[0].x + (q[3].x - q[0].x) * k, y: q[0].y + (q[3].y - q[0].y) * k }];
            if (dist(t[0], t[3]) >= 2.5 && (v.kind === 'farm' || !lots.hits(t, 0.05, [LOT.building], b.leans)) && !lots.hits(t, -0.1, [LOT.yard]) && plotOpen(t)) yard = t;
          }
        }
        if (!yard) continue;
        const [l, r, b1, b0] = yard;
        const hedge = v.zone === 2 && rng.chance(0.4);
        const inward = { x: -plot.n.x, y: -plot.n.y };
        if (hedge) {
          hedgeAlong(b0, b1, inward);
          fenceRun([l, b0], -1, b.bid);
          fenceRun([b1, r], -1, b.bid);
        } else {
          // (down the plot's sides from beside the house where there's a gap beside it, so the
          // yard wraps round it; else from the house's back corners)
          const sideAt = (sd: number) => {
            const edge = sd < 0 ? [plot.poly[0], plot.poly[3]] : [plot.poly[1], plot.poly[2]];
            const wall = local(fr, sd * fr.W / 2, fr.D * 0.5);
            const gapW = distToPolyline(wall, edge);
            if (gapW < 1.2) return null;
            const yAt = v.setback + 1;
            const k = yAt / (dist(edge[0], edge[1]) || 1);
            return { x: edge[0].x + (edge[1].x - edge[0].x) * k, y: edge[0].y + (edge[1].y - edge[0].y) * k };
          };
          const sl = sideAt(-1);
          const sr = sideAt(1);
          fenceRun([...(sl ? [sl] : []), l, b0, b1, r, ...(sr ? [sr] : [])], (sl ? 1 : 0) + rng.int(1, 2), b.bid);
        }
        const open = inside(yard, 0.25);
        // Against the back wall: firewood, a heap of goods.
        if (rng.chance(0.7)) lay('back wall', local(fr, rng.range(-0.25, 0.25) * fr.W, back + 0.02), { x: fr.u.x, y: fr.u.y }, fr.n, b.bid, open);
        // The back of a long yard: vegetables in rows, fruit trees, or a paddock.
        let deep = dist(l, b0);
        if (deep > 9) {
          const cut = Math.max(4.5, deep * rng.range(0.4, 0.55));
          const k = (deep - cut) / deep;
          const m0 = { x: l.x + (b0.x - l.x) * k, y: l.y + (b0.y - l.y) * k };
          const m1 = { x: r.x + (b1.x - r.x) * k, y: r.y + (b1.y - r.y) * k };
          const backYard = [m0, m1, b1, b0];
          const what = v.kind === 'farm' ? 'paddock' : rng.chance(0.55) ? 'veg' : rng.chance(0.6) ? 'orchard' : 'paddock';
          if (what === 'veg') {
            const cc = centreOf(backYard);
            const bed = rect(cc.x, cc.y, Math.min(dist(m0, m1), dist(b0, b1)) - 1.6, cut - 1.6, Math.atan2(plot.u.y, plot.u.x));
            if (!lots.hits(bed, 0.1, [LOT.building, LOT.prop])) {
              const long = dist(bed[0], bed[1]) >= dist(bed[1], bed[2]);
              const [p, q] = long ? [bed[0], bed[1]] : [bed[1], bed[2]];
              yardOut.features.push({ t: 'field', poly: wobbly(bed, true, yardWarp, 2.2, bendK), a: r2(Math.atan2(q.y - p.y, q.x - p.x)), crop: rng.chance(0.8) ? 'green' : 'soil' });
              lots.add(bed, LOT.yard);
              fenceRun([m0, m1], -1, b.bid);
              deep -= cut;
            }
          } else if (what === 'orchard') {
            for (let y = 1.6; y < cut - 1; y += 3) for (let x = -plot.W / 2 + 1.6; x < plot.W / 2 - 1.2; x += 3) yardOut.trees.push({ x: m0.x + (m1.x - m0.x) * ((x + plot.W / 2) / plot.W) + plot.n.x * (y + rng.range(-0.3, 0.3)), y: m0.y + (m1.y - m0.y) * ((x + plot.W / 2) / plot.W) + plot.n.y * (y + rng.range(-0.3, 0.3)) });
            deep -= cut;
          } else {
            fenceRun([m0, m1], 0, b.bid);
            lay('farmyard', centreOf(backYard), plot.u, plot.n, b.bid, inside(backYard, 0.3));
            deep -= cut;
          }
        }
        // In it: a washing line, vegetables in rows, a pen; a farm's farmyard.
        const spots = Math.min(3, Math.floor(deep / 4.5) + (plot.W > 9 ? 1 : 0));
        for (let k = 0, put = 0; k < spots * 4 && put < spots; k++) {
          const at = { x: (l.x + r.x) / 2 + plot.u.x * rng.range(-0.3, 0.3) * plot.W + plot.n.x * rng.range(2.4, Math.max(2.5, deep - 2.2)), y: (l.y + r.y) / 2 + plot.u.y * rng.range(-0.3, 0.3) * plot.W + plot.n.y * rng.range(2.4, Math.max(2.5, deep - 2.2)) };
          const q = rng.int(0, 1) * Math.PI / 2;
          const ang = Math.atan2(plot.u.y, plot.u.x) + q;
          if (lay(v.kind === 'farm' ? 'farmyard' : 'yard', at, { x: Math.cos(ang), y: Math.sin(ang) }, { x: -Math.sin(ang), y: Math.cos(ang) }, b.bid, open)) put++;
        }
        // (a fruit tree or two at the back of a long yard)
        if (deep > 8 && rng.chance(0.4)) for (let k = 0; k < rng.int(1, 2); k++) yardOut.trees.push({ x: (b0.x + b1.x) / 2 + plot.u.x * rng.range(-0.3, 0.3) * plot.W + inward.x * 1.8, y: (b0.y + b1.y) / 2 + plot.u.y * rng.range(-0.3, 0.3) * plot.W + inward.y * 1.8 });
        lots.add(yard, LOT.yard);
        grid.markPoly(yard, 7);
        continue;
      }
      // A plot with no house: a vegetable garden in rows, an orchard or a paddock, fenced all
      // round with a gate on the street.
      const g = plot.poly;
      const what = rng.chance(0.5) ? 'veg' : rng.chance(0.55) ? 'orchard' : 'paddock';
      if (lots.hits(g, 0.05, [LOT.building, LOT.yard, LOT.prop])) continue;
      if (what === 'veg') {
        const cg = centreOf(g);
        const bed = rect(cg.x, cg.y, Math.min(dist(g[0], g[1]), dist(g[2], g[3])) - 1.6, plot.D - 1.6, Math.atan2(plot.u.y, plot.u.x));
        const long = dist(bed[0], bed[1]) >= dist(bed[1], bed[2]);
        const [p, q] = long ? [bed[0], bed[1]] : [bed[1], bed[2]];
        yardOut.features.push({ t: 'field', poly: wobbly(bed, true, yardWarp, 2.2, bendK), a: r2(Math.atan2(q.y - p.y, q.x - p.x)), crop: rng.chance(0.75) ? 'green' : 'soil' });
      } else if (what === 'orchard') {
        for (let y = 2.2; y < plot.D - 1.5; y += 3.2) for (let x = -plot.W / 2 + 1.8; x < plot.W / 2 - 1.5; x += 3.2) yardOut.trees.push(inPlot(plot, x + rng.range(-0.3, 0.3), y + rng.range(-0.3, 0.3)));
      } else {
        lay('farmyard', inPlot(plot, 0, plot.D / 2), plot.u, plot.n, v.bid, inside(g, 0.3));
      }
      fenceRun([g[0], g[3], g[2], g[1], g[0]], 3, v.bid);
      lots.add(g, LOT.yard);
      grid.markPoly(g, 7);
    }
  }
  // Lamp posts along the main streets, now on one side, now the other.
  for (const r of roads) {
    if (r.lane) continue;
    const walk = walker(r.pts);
    let side = rng.chance(0.5) ? 1 : -1;
    for (let d = rng.range(2, 6); d < walk.length; d += rng.range(9, 12)) {
      const s = walk.at(d);
      if (town ? ringDist(s.p) > R - 2 : dist(s.p, c) > R * 1.1 || pointInPoly(s.p, square)) continue;
      const off = r.w / 2 + 0.7;
      for (const sd of [side, -side]) {
        if (props.put('lamp post', { x: s.p.x - Math.sin(s.dir) * sd * off, y: s.p.y + Math.cos(s.dir) * sd * off }, 1, 1, s.dir, 'st')) {
          side = -sd;
          break;
        }
      }
    }
  }
  const yardFits = (poly: Point[]) => !lots.hits(poly, 0.1, [LOT.building]) && !lots.hits(poly, 0.05, [LOT.yard, LOT.prop]) && openGround(poly, 0.3) && dist(centreOf(poly), arrive) > 4;
  if (town) for (const b of built) {
    if (b.type === 'temple' || b.type === 'keep' || b.type === 'tower' || b.type === 'mill') continue;
    // (as deep as there's room for, back to the next row of houses: no bare ground behind them)
    const deep = town ? rng.range(7, 11) : dist(b.frame.c, c) < R * 1.2 ? rng.range(7, 11) : rng.range(4, 7);
    const yard = yardBehind(props, b.frame, deep, b.bid, b.type === 'farm' || !!b.barn || b.type === 'stable', yardFits, yardOut);
    if (yard) grid.markPoly(yard, 7);
  }

  return { bendK, bentPlot, yardFits, yardOut };
}

export type Yarded = Dressed & ReturnType<typeof dressYards>;
