// Villages: the street fronts cut into plots, each with its house at the front and its yard behind.

import { dist, type Point } from '../geometry.ts';
import type { Way } from './roads.ts';
import { footprint, type Built } from './builders.ts';
import type { BuildingType } from '../places.ts';
import { angleDiff, boxOf, centreOf, distToPolyline, overlaps, pointInPoly, rect, walker } from '../shapes.ts';
import { inPlot, plotAt, type Plot } from '../plots.ts';
import { LOT, Lots, convex, probesOf } from '../settle.ts';
import { nearWall } from './walls.ts';
import type { Builders } from './builders.ts';

export function linePlots(village: Builders) {
  const { R, arrive, build, c, crisp, ctx, cutsAcross, f, h, important, lots, max, river, riverW, rng, roadBoxes, roads, sqR, square, squareLoop, squareSpots, town, tryAt, w, wallKeep } = village;
  // ---- villages: the street fronts cut into plots (shared/plots.ts), round the square first,
  // then along the main road, the other roads and the lanes; each plot with its house at the
  // front facing the street and its yard behind, neighbours sharing their boundaries. The plots
  // grow wider and deeper, and the houses fewer, out towards the fields. The important
  // buildings take the plots that suit them (temple, hall and shops on the square, the inn on
  // the main road near the middle, the smithy where the main road comes in) ----
  type VPlot = { plot: Plot; b: Built | null; kind: 'house' | 'garden' | 'farm'; bid: string; zone: number; joined: boolean; setback: number };
  const vplots: VPlot[] = [];
  const leftover: BuildingType[] = [];
  const plotLots = new Lots();
  if (!town) {
    const queue: BuildingType[] = [...important];
    const take = (ok: (t: BuildingType) => boolean) => {
      const i = queue.findIndex(ok);
      return i < 0 ? null : queue.splice(i, 1)[0];
    };
    // (off every road, and not crossed by any but its own street, which may bow a little into
    // its front on a bend)
    const plotFree = (poly: Point[], own: Way) => {
      if (!convex(poly) || plotLots.hits(poly, -0.12) || lots.hits(poly, 0.1, [LOT.building]) || pointInPoly(arrive, poly) || dist(centreOf(poly), arrive) < 5) return false;
      const probes = probesOf(poly);
      if (probes.some((p) => p.x < 1.5 || p.y < 1.5 || p.x > w - 1.5 || p.y > h - 1.5 || pointInPoly(p, square))) return false;
      const box = boxOf(poly, 3);
      const ob = boxOf(poly, 0);
      if (roadBoxes.some((r) => overlaps(r.box, box) && (probes.some((p) => distToPolyline(p, r.pts) < r.w / 2 + (r.of === own ? -0.2 : 0.1)) || (r.of !== own && cutsAcross(poly, ob, r.pts))))) return false;
      if (nearWall(wallKeep, poly, 0)) return false;
      return !(river && probes.some((p) => distToPolyline(p, river!) < riverW / 2 + 1.2));
    };
    const pointFree = (q: Point) => {
      if (q.x < 2 || q.y < 2 || q.x > w - 2 || q.y > h - 2 || pointInPoly(q, square)) return false;
      const box = [q.x - 3, q.y - 3, q.x + 3, q.y + 3];
      if (roadBoxes.some((r) => overlaps(r.box, box) && distToPolyline(q, r.pts) < r.w / 2 + 0.15)) return false;
      if (river && distToPolyline(q, river) < riverW / 2 + 1.3) return false;
      if (nearWall(wallKeep, [q], 0)) return false;
      return !plotLots.hits([{ x: q.x - 0.05, y: q.y - 0.05 }, { x: q.x + 0.05, y: q.y - 0.05 }, { x: q.x + 0.05, y: q.y + 0.05 }, { x: q.x - 0.05, y: q.y + 0.05 }], -0.02) && !lots.hits([{ x: q.x - 0.3, y: q.y - 0.3 }, { x: q.x + 0.3, y: q.y - 0.3 }, { x: q.x + 0.3, y: q.y + 0.3 }, { x: q.x - 0.3, y: q.y + 0.3 }], 0.1, [LOT.building]);
    };
    // First the square, lined all round: house fronts in a row along each side, facing in, a
    // hand's width apart or joined, only broken where a street comes in (the temple, the hall and
    // the shops among them); each with its yard behind.
    // How tight they stand goes with how crisp the square is: a loose one has gaps, houses set
    // back, and no second round.
    {
      // (its sides: runs of the outline that keep roughly one direction)
      const sides: { p: Point; u: Point; o: Point; len: number }[] = [];
      {
        const n = square.length;
        // (start at a sharp turn, so a side isn't cut in two)
        let start = 0;
        let sharpest = -1;
        for (let i = 0; i < n; i++) {
          const a = square[(i + n - 1) % n];
          const b = square[i];
          const q = square[(i + 1) % n];
          const turn = Math.abs(angleDiff(Math.atan2(b.y - a.y, b.x - a.x), Math.atan2(q.y - b.y, q.x - b.x)));
          if (turn > sharpest) [sharpest, start] = [turn, i];
        }
        let i0 = start;
        for (let k = 1; k <= n; k++) {
          const a = square[i0 % n];
          const b = square[(start + k) % n];
          const nx = square[(start + k + 1) % n];
          const dir0 = Math.atan2(square[(i0 + 1) % n].y - a.y, square[(i0 + 1) % n].x - a.x);
          const next = Math.atan2(nx.y - b.y, nx.x - b.x);
          if (k === n || Math.abs(angleDiff(dir0, next)) > 0.5) {
            const len = dist(a, b);
            if (len > 3) {
              const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
              let o = { x: -u.y, y: u.x };
              const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
              if ((mid.x - c.x) * o.x + (mid.y - c.y) * o.y < 0) o = { x: -o.x, y: -o.y };
              sides.push({ p: a, u, o, len });
            }
            i0 = (start + k) % n;
          }
        }
      }
      const k0 = rng.int(0, Math.max(0, sides.length - 1));
      const rounds = crisp > 0.7 ? 3 : crisp > 0.45 ? 2 : 1;
      // (a second time round with small houses, into the gaps left at the corners)
      for (let kk = 0; kk < sides.length * rounds; kk++) {
        const side = sides[(k0 + kk) % sides.length];
        const second = kk >= sides.length;
        const o = side.o;
        const u = side.u;
        const half = side.len / 2;
        // (the side's own middle as its origin)
        const sc = { x: side.p.x + u.x * half, y: side.p.y + u.y * half };
        for (let t = -half - 2.5 + rng.range(0, 1); t < half + 1 && village.count < max; ) {
          // (a loose square: gaps along its edge)
          if (!second && rng.chance((1 - crisp) * 0.45)) {
            t += rng.range(3, 6);
            continue;
          }
          // (a small village's inn faces its square: there's little main road to spare)
          const type: BuildingType = (second ? null : take((x) => x === 'temple' || x === 'hall' || x === 'shop' || (x === 'inn' && ctx.size === 'small'))) ?? 'house';
          const big = type !== 'house' ? footprint(type, village.seed, town ? 'town' : ctx.size, village.count).map((v) => Math.round(v * 0.85 * rng.range(0.95, 1.05))) : null;
          let put: Built | null = null;
          let W = 0;
          let D = 0;
          let front = 0;
          const sizes: [number, number, BuildingType][] = big
            ? [[big[0], big[1], type], [Math.max(5, Math.round(big[0] * 0.75)), Math.max(5, Math.round(big[1] * 0.75)), type], [rng.int(5, 7), 5, 'house']]
            : second
              ? crisp > 0.6
                ? [[4, 4, 'house'], [3, 4, 'house']]
                : [[4, 4, 'house']]
              : [[rng.int(5, 8), rng.int(5, 6), 'house'], [rng.int(4, 5), 5, 'house']];
          for (const [w0, d0, t0] of sizes) {
            if (t + w0 > half + 3) continue;
            // (out from the square's edge just far enough to clear it; a loose square's houses
            // stand back a little, unevenly)
            const back = (1 - crisp) * rng.range(0, 1.6);
            for (let off = -0.8; off < 3 + crisp * 1.5 && !put; off += 0.25) {
              const cc = { x: sc.x + u.x * (t + w0 / 2) + o.x * (off + 0.4 + d0 / 2), y: sc.y + u.y * (t + w0 / 2) + o.y * (off + 0.4 + d0 / 2) };
              const probe = rect(cc.x, cc.y, w0 + 0.2, d0 + 0.8, Math.atan2(u.y, u.x));
              if (probesOf(probe).some((p) => pointInPoly(p, square))) continue;
              const at = { x: cc.x + o.x * back, y: cc.y + o.y * back };
              put = build(at, u, o, w0, d0, t0, { tight: true, snug: true, rich: true });
              if (put) [W, D, front] = [w0, d0, off + 0.4 + back];
              break;
            }
            if (put) break;
          }
          if (!put) {
            if (type !== 'house') queue.unshift(type);
            t += second || crisp > 0.7 ? 0.5 : 1;
            continue;
          }
          if (put.type !== type && type !== 'house') queue.unshift(type);
          // (its yard: back from the house, as deep as there's room)
          const f0 = { x: sc.x + u.x * (t - 0.05) + o.x * (front - 0.4), y: sc.y + u.y * (t - 0.05) + o.y * (front - 0.4) };
          const f1 = { x: f0.x + u.x * (W + 0.1), y: f0.y + u.y * (W + 0.1) };
          const mk = (dep: number): Plot => ({ poly: [f0, f1, { x: f1.x + o.x * dep, y: f1.y + o.y * dep }, { x: f0.x + o.x * dep, y: f0.y + o.y * dep }], f0, f1, mid: { x: (f0.x + f1.x) / 2, y: (f0.y + f1.y) / 2 }, u, n: o, W: W + 0.1, D: dep });
          let plot: Plot | null = null;
          for (let dep = rng.range(13, 17); dep >= D + 1 && !plot; dep -= 1) {
            const pl = mk(dep);
            const [a0, a1, , b0] = pl.poly;
            if ([0.1, 0.5, 0.9].every((q) => [0.3, 0.6, 0.95].every((y) => pointFree({ x: a0.x + (a1.x - a0.x) * q + (b0.x - a0.x) * y, y: a0.y + (a1.y - a0.y) * q + (b0.y - a0.y) * y }))) && !plotLots.hits(pl.poly, -0.12)) plot = pl;
          }
          plot ??= mk(D + 0.6);
          plotLots.add(plot.poly, LOT.yard);
          vplots.push({ plot, b: put, kind: 'house', bid: put.bid, zone: 0, joined: true, setback: 0.4 });
          t += W + (rng.chance(0.5) ? 0.06 : rng.range(0.2, 0.7));
        }
      }
      // (a crisp square: small houses into what gaps are left round its edge, at the corners
      // and beside the streets, each facing the middle)
      if (crisp > 0.55) {
        const mid = { x: square.reduce((a, q) => a + q.x, 0) / square.length, y: square.reduce((a, q) => a + q.y, 0) / square.length };
        const edge = walker([...square, square[0]]);
        for (let d = rng.range(0, 1); d < edge.length && village.count < max; d += 1) {
          const q = edge.at(d).p;
          const r0 = dist(q, mid) || 1;
          const o = { x: (q.x - mid.x) / r0, y: (q.y - mid.y) / r0 };
          const u = { x: -o.y, y: o.x };
          const ahead = { x: q.x + o.x * 2, y: q.y + o.y * 2 };
          if (roadBoxes.some((r) => distToPolyline(ahead, r.pts) < r.w / 2 + 1.2)) continue;
          if (lots.hits(rect(ahead.x, ahead.y, 1.5, 1.5, Math.atan2(u.y, u.x)), 1.2, [LOT.building])) continue;
          let put: Built | null = null;
          for (const [w0, d0] of [[4, 4], [3, 4]] as const) {
            for (let off = -0.5; off < 3.5 && !put; off += 0.25) {
              const cc = { x: q.x + o.x * (off + 0.4 + d0 / 2), y: q.y + o.y * (off + 0.4 + d0 / 2) };
              if (probesOf(rect(cc.x, cc.y, w0 + 0.2, d0 + 0.8, Math.atan2(u.y, u.x))).some((p) => pointInPoly(p, square))) continue;
              put = build(cc, u, o, w0, d0, 'house', { tight: true, snug: true, rich: true });
              if (put) {
                const f0 = { x: cc.x - u.x * (w0 / 2 + 0.05) - o.x * (d0 / 2), y: cc.y - u.y * (w0 / 2 + 0.05) - o.y * (d0 / 2) };
                const f1 = { x: f0.x + u.x * (w0 + 0.1), y: f0.y + u.y * (w0 + 0.1) };
                const dep = d0 + 0.6;
                const plot: Plot = { poly: [f0, f1, { x: f1.x + o.x * dep, y: f1.y + o.y * dep }, { x: f0.x + o.x * dep, y: f0.y + o.y * dep }], f0, f1, mid: { x: (f0.x + f1.x) / 2, y: (f0.y + f1.y) / 2 }, u, n: o, W: w0 + 0.1, D: dep };
                plotLots.add(plot.poly, LOT.yard);
                vplots.push({ plot, b: put, kind: 'house', bid: put.bid, zone: 0, joined: true, setback: 0.4 });
                d += w0;
              }
              break;
            }
            if (put) break;
          }
        }
      }
    }
    const loopWalk = walker(squareLoop);
    const s0 = loopWalk.at(0.5);
    const outSide = -Math.sin(s0.dir) * (s0.p.x - c.x) + Math.cos(s0.dir) * (s0.p.y - c.y) > 0 ? 1 : -1;
    const fronts: { r: Way; sq: boolean; side: number }[] = [
      { r: { pts: squareLoop, w: 0 }, sq: true, side: outSide },
      ...roads.flatMap((r) => [1, -1].map((side) => ({ r, sq: false, side }))),
    ];
    for (const { r, sq, side } of fronts) {
      const walk = walker(r.pts);
      const off = sq ? 0.9 : r.w / 2 + 0.4;
      let joined = false;
      for (let d = sq ? 0 : 1; d < walk.length - (sq ? 1 : 3) && village.count < max; ) {
        const s = walk.at(d);
        const dc = dist(s.p, c);
        if (dc > R * 2.6) {
          d += 2;
          joined = false;
          continue;
        }
        const zone = dc < R * 1.2 ? 0 : dc < R * 1.8 ? 1 : 2;
        const main = r === roads[0];
        let type: BuildingType | 'garden' =
          (sq ? take((t) => t === 'temple' || t === 'hall' || t === 'shop') : null) ??
          ((main && dc < R * 1.3) || (!main && !sq && dc < R * 1.3) ? take((t) => t === 'inn') : null) ??
          (main && zone === 0 && !sq && dc > sqR ? take((t) => t === 'shop') : null) ??
          (main && dc > sqR + 6 && dc > R * 0.55 ? take((t) => t === 'smithy') : null) ??
          (!sq && !r.lane && dc > R * 0.6 && village.innAt ? take((t) => t === 'stable') : null) ??
          'house';
        if (type === 'house' && zone === 2 && f.farming && rng.chance(0.45)) type = 'farm';
        else if (type === 'house' && zone >= 1 && rng.chance(zone === 2 ? 0.08 : 0.02)) type = 'garden';
        const big = type !== 'garden' && type !== 'house' && type !== 'farm' ? footprint(type, village.seed, town ? 'town' : ctx.size, village.count).map((v) => v * 0.85) : null;
        const W = big ? Math.round(big[0] * rng.range(0.92, 1.05)) : type === 'farm' ? rng.int(8, 10) : type === 'garden' ? rng.int(6, 9) : zone === 0 ? rng.int(6, 9) : zone === 1 ? rng.int(5, 8) : rng.int(5, 6);
        const D = big ? Math.round(big[1] * rng.range(0.92, 1.05)) : type === 'farm' ? rng.int(6, 7) : zone <= 1 ? rng.int(5, 6) : 5;
        const joinedRow = zone === 0 ? rng.chance(0.45) : zone === 1 && rng.chance(0.2);
        const gap = joinedRow ? 0.06 : zone === 0 ? rng.range(0.3, 0.9) : zone === 1 ? rng.range(0.4, 1.3) : rng.range(0.9, 2.4);
        const pw = W + gap;
        const setback = sq ? rng.range(0.3, 0.6) : zone === 0 ? rng.range(1.2, 1.6) : zone === 1 ? rng.range(1.3, 1.8) : rng.range(1.5, 2.4);
        const deep = big ? D + setback + rng.range(5, 8) : type === 'farm' ? rng.range(20, 26) : zone === 0 ? rng.range(14, 20) : zone === 1 ? rng.range(16, 22) : rng.range(16, 22);
        // (as deep as there's room for: back to the next road, the river or another plot)
        let plot: Plot | null = null;
        const probe = plotAt(walk.at, d, d + pw, side, off, deep);
        if (probe) {
          const [a0, a1, b1, b0] = probe.poly;
          let room = deep;
          for (const t of [0.04, 0.5, 0.96]) {
            const f0 = { x: a0.x + (a1.x - a0.x) * t, y: a0.y + (a1.y - a0.y) * t };
            const g0 = { x: b0.x + (b1.x - b0.x) * t, y: b0.y + (b1.y - b0.y) * t };
            for (let y = 0.5; y < room; y += 0.5) {
              const k = y / deep;
              if (!pointFree({ x: f0.x + (g0.x - f0.x) * k, y: f0.y + (g0.y - f0.y) * k })) {
                room = y - 0.4;
                break;
              }
            }
          }
          for (let dep = room; dep >= (type === 'garden' ? 5 : D + setback + 0.6) && !plot; dep -= 1) {
            const p = plotAt(walk.at, d, d + pw, side, off, dep);
            if (p && plotFree(p.poly, r)) plot = p;
          }
        }
        if (!plot) {
          if (big) queue.unshift(type as BuildingType);
          d += 1;
          joined = false;
          continue;
        }
        // The house at the front of it, square to the street (a little to one side in a wide plot).
        let b: Built | null = null;
        let kind: VPlot['kind'] = type === 'garden' ? 'garden' : type === 'farm' ? 'farm' : 'house';
        if (type !== 'garden') {
          const u = { x: plot.n.y, y: -plot.n.x };
          const slack = Math.max(0, plot.W - W - 0.6);
          const at = (w0: number, d0: number) => inPlot(plot!, (zone === 0 ? rng.range(-0.3, 0.3) : rng.range(-0.5, 0.5)) * slack * (w0 === W ? 1 : 0), setback + d0 / 2);
          const rich = dc < R * 0.45;
          const poor = zone === 2;
          b = build(at(W, D), u, plot.n, W, D, type as BuildingType, { tight: true, rich, poor, snug: zone <= 1 });
          if (!b && big) {
            queue.unshift(type as BuildingType);
            const w2 = Math.min(rng.int(5, 7), Math.floor(plot.W - 0.6));
            if (w2 >= 4) b = build(at(w2, 5), u, plot.n, w2, 5, 'house', { tight: true });
          }
          if (!b) kind = 'garden';
          else if (type === 'inn') village.innAt = b.frame.c;
          // (a shed at the back of a long yard, now and then)
          if (b && type === 'house' && zone >= 1 && plot.D - setback - D > 9 && rng.chance(0.4) && village.count < max) {
            const sw = rng.int(3, 4);
            build(inPlot(plot, (rng.chance(0.5) ? 1 : -1) * Math.max(0, plot.W / 2 - sw / 2 - 0.4), plot.D - 2.2), u, plot.n, sw, 3, 'stable', { barn: true });
          }
          // (a farm's barn at the back of its yard)
          if (b && type === 'farm' && village.count < max) {
            const bw = Math.min(rng.int(7, 9), Math.floor(plot.W - 1));
            build(inPlot(plot, rng.range(-0.5, 0.5) * Math.max(0, plot.W - bw - 1), plot.D - 3.4), u, plot.n, bw, 5, 'stable', { barn: true });
          }
        }
        plotLots.add(plot.poly, LOT.yard);
        vplots.push({ plot, b, kind, bid: b?.bid ?? `g${vplots.length}`, zone, joined, setback });
        joined = true;
        d += pw;
      }
    }
    // (the square lined all round: where a plot didn't fit, a house fronting it all the same)
    for (const sp of squareSpots) if (village.count < max) tryAt(sp, sp.side, 0.4, rng.int(5, 8), rng.int(5, 6), 'house', { snug: true, turn: 0 });
    // (then smaller ones into the gaps left round it, so house fronts line the square)
    for (const sp of squareSpots) if (village.count < max) tryAt(sp, sp.side, 0.3, rng.int(4, 5), 4, 'house', { snug: true, turn: 0 });
    leftover.push(...queue);
  }
  return { leftover, vplots };
}

export type Fronted = Builders & ReturnType<typeof linePlots>;
